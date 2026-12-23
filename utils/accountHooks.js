// ตัวดักที่ฐานข้อมูล: เอกสารต้นทางของระบบบัญชีถูกสร้าง/แก้/ลบทางไหนก็ตาม (save, updateOne, updateMany, findOneAndUpdate, deleteOne, deleteMany, insertMany ...)
// ให้จดสำเนายอด (AccountItemEvent) ใหม่ทันทีและ "รอผล" ก่อนที่คำสั่งนั้นจะเสร็จ — ไม่ต้องพึ่งให้คนเขียนโค้ดจำเรียก queueRefresh ทุกจุด
//
//  - ล้มเหลวจะไม่ throw: เอกสารถูกบันทึกไปแล้ว (Mongo ที่นี่ไม่มี transaction) ถ้า throw ฝั่งขายจะเห็น error ทั้งที่บิลเข้าแล้ว แล้วกดขายซ้ำจนบิลซ้ำ/สต็อกตัดสองรอบ
//    จึงลองซ้ำอีกรอบ แล้วบันทึก error ลง log · ส่วนความผิดพลาดที่หลุดจริง ๆ จะถูกจับโดยแถบเตือนสีแดงในหน้ายอดเข้า-ออก (checkSync ใน accountEntries.js)
//  - ไม่ require models/accountEntries ตอนโหลดไฟล์ (วนกัน: models/index.js เรียกไฟล์นี้ก่อนสร้างโมเดล) — require ตอนทำงานจริงเท่านั้น
//  - เอกสารที่ยอดขึ้นกับเอกสารอื่น: ใบสถานะไฟแนนซ์/ใบมัดจำ → บิลขาย, ใบเคลม → ใบจ่ายออก

// ชื่อโมเดล -> ชนิดเอกสารต้นทางใน SOURCES (utils/accountEntries.js)
const SOURCE_BY_MODEL = {
    Transaction: 'transaction',
    Deposit: 'deposit',
    Claim: 'claim',
    StockIssue: 'stock_issue',
    StockAdjustment: 'stock_adjustment',
    PurchaseOrder: 'purchase_order',
    ImportNotification: 'import_notification',
    Expense: 'expense',
    CashMovement: 'cash_movement',
    DisbursementVoucher: 'voucher',
    OtherEntry: 'other_entry'
};
const DEPENDENT_MODELS = new Set(['FinanceReceivable']); // ไม่ใช่ต้นทางเอง แต่แก้แล้วยอดบิลขายเปลี่ยน
const WATCHED = new Set([...Object.keys(SOURCE_BY_MODEL), ...DEPENDENT_MODELS]);
const DEP_FIELDS = '_id transaction_id bill_number issue_id'; // ฟิลด์ที่ใช้หาเอกสารที่ต้องคำนวณตามกัน

const log = (msg) => console.error(`[accountHooks] ${msg}`);

// เอกสารหนึ่งใบ (มี _id และฟิลด์ผูก) -> รายการ [ชนิดต้นทาง, id] ที่ต้องคำนวณยอดใหม่
async function targetsFor(modelName, d) {
    const out = [];
    const own = SOURCE_BY_MODEL[modelName];
    if (own && d._id) {
        out.push([own, d._id]);
        if (own === 'deposit') out.push(['deposit_refund', d._id]); // ใบมัดจำใบเดียวกัน ขาคืนเงิน
    }
    if (modelName === 'FinanceReceivable' && d.transaction_id) out.push(['transaction', d.transaction_id]);
    if (modelName === 'Claim' && d.issue_id) out.push(['stock_issue', d.issue_id]);
    if (modelName === 'Deposit' && d.bill_number) {
        // ยอดเงินมัดจำที่หักในบิลขายอ่านจากใบมัดจำตามเลขที่บิล
        const { Transaction } = require('../models');
        const t = await Transaction.findOne({ receipt_number: d.bill_number }).select('_id').lean();
        if (t) out.push(['transaction', t._id]);
    }
    return out;
}

async function refreshTargets(modelName, docs) {
    const { refreshSource } = require('./accountEntries');
    const seen = new Set();
    for (const d of docs) {
        if (!d || !d._id) continue;
        let targets;
        try { targets = await targetsFor(modelName, d); } catch (e) { log(`หาเอกสารที่ต้องคำนวณตาม ${modelName}/${d._id} ไม่สำเร็จ: ${e.message}`); continue; }
        for (const [type, id] of targets) {
            const k = `${type}:${id}`;
            if (seen.has(k)) continue;
            seen.add(k);
            let r = await refreshSource(type, id);
            if (!r.ok) r = await refreshSource(type, id); // ลองซ้ำอีกรอบ
            if (!r.ok) log(`จดสำเนายอด ${type}/${id} ไม่สำเร็จหลังลองซ้ำ (${r.reason || ''} ${r.message || ''}) — แถบเตือนหน้ายอดเข้า-ออกจะแจ้ง`);
        }
    }
}

const asPlain = (doc) => (doc && typeof doc.toObject === 'function' ? doc.toObject() : doc);

// ชุดเอกสารที่ query นี้จะกระทบ (อ่านก่อนสั่งเขียน — ใช้ filter เดียวกับตัวคำสั่ง)
async function affectedBefore(query) {
    const many = query.op === 'updateMany' || query.op === 'deleteMany';
    let q = query.model.find(query.getFilter()).select(DEP_FIELDS).lean();
    if (!many) {
        const sort = query.getOptions().sort;
        if (sort) q = q.sort(sort);
        q = q.limit(1);
    }
    return q;
}

function plugin(schema) {
    // บันทึกเอกสาร (doc.save / Model.create)
    schema.post('save', async function (doc) {
        const name = this.constructor && this.constructor.modelName;
        if (!WATCHED.has(name)) return;
        await refreshTargets(name, [asPlain(doc)]);
    });

    // doc.deleteOne()
    schema.pre('deleteOne', { document: true, query: false }, async function () {
        const name = this.constructor && this.constructor.modelName;
        if (WATCHED.has(name)) this.$locals._acctDocs = [asPlain(this)];
    });
    schema.post('deleteOne', { document: true, query: false }, async function () {
        const name = this.constructor && this.constructor.modelName;
        if (WATCHED.has(name)) await refreshTargets(name, this.$locals._acctDocs || []);
    });

    // Model.insertMany
    schema.post('insertMany', async function (docs) {
        const name = this.modelName;
        if (!WATCHED.has(name)) return;
        await refreshTargets(name, (docs || []).map(asPlain));
    });

    // คำสั่งระดับ query: แก้/ลบ ทีละใบหรือหลายใบ
    const queryOps = ['updateOne', 'updateMany', 'replaceOne', 'findOneAndUpdate', 'findOneAndReplace', 'deleteOne', 'deleteMany', 'findOneAndDelete'];
    schema.pre(queryOps, { document: false, query: true }, async function () {
        const name = this.model && this.model.modelName;
        if (!WATCHED.has(name)) return;
        this._acctBefore = await affectedBefore(this);
    });
    schema.post(queryOps, { document: false, query: true }, async function (res) {
        const name = this.model && this.model.modelName;
        if (!WATCHED.has(name)) return;
        const docs = [...(this._acctBefore || [])];
        const ids = docs.map(d => d._id);
        // เอกสารที่เพิ่งสร้างจาก upsert (ไม่มีใน "ก่อน")
        const extra = [];
        if (res && res.upsertedId) extra.push(res.upsertedId);
        const one = res && (res.value || res); // findOneAndUpdate คืนเอกสาร (หรือ {value} เมื่อขอ metadata)
        if (one && one._id) extra.push(one._id);
        extra.forEach(id => { if (!ids.some(x => String(x) === String(id))) ids.push(id); });
        // อ่านหลังเขียนอีกรอบ เผื่อฟิลด์ผูก (เช่น transaction_id) ถูกแก้ แล้วรวมกับค่าก่อนเขียน
        const after = ids.length ? await this.model.find({ _id: { $in: ids } }).select(DEP_FIELDS).lean() : [];
        const merged = new Map();
        [...docs, ...after].forEach(d => merged.set(`${d._id}:${d.transaction_id || ''}:${d.bill_number || ''}:${d.issue_id || ''}`, d));
        // id ที่ถูกลบไปแล้วยังต้องถูกส่งต่อ เพื่อให้ยอดค้างของมันหาย
        ids.forEach(id => { if (![...merged.values()].some(d => String(d._id) === String(id))) merged.set(String(id), { _id: id }); });
        await refreshTargets(name, [...merged.values()]);
    });
}

module.exports = { plugin, WATCHED, SOURCE_BY_MODEL };
