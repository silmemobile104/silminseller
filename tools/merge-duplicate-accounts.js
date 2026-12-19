// รวมรหัสบัญชีค่าใช้จ่ายที่ความหมายซ้ำกัน (ปิดการใช้งานตัวซ้ำ ไม่ลบ) และย้ายรายการที่เชื่อมผิดรหัส
//   ค่าทำใบสัญญา      ใช้ 52300 · ปิด 52001 (ไม่ได้เชื่อมกับอะไร)
//   ค่าใช้จ่ายอื่นๆ    ใช้ 52900 · ปิด 52910 (เมนูรายได้และรายจ่ายอื่นๆ เลือกรหัสตอนบันทึกเอง จึงเลือก 52900 ได้ ไม่ต้องมีรหัสแยก)
//   ส่วนลดลูกค้า      ใช้ 41600 · ปิด 52003 · "ค่าใช้จ่ายอื่นๆ (หน้าตรวจสอบออเดอร์)" ที่เคยเชื่อม 52003 ย้ายไปรหัสใหม่ 52920
//
// node tools/merge-duplicate-accounts.js                    ดูตัวอย่าง ไม่เขียนอะไร
// node tools/merge-duplicate-accounts.js --apply            สำรองของเดิมลง tools/backups แล้วเขียนจริง
// node tools/merge-duplicate-accounts.js --restore <ไฟล์>    ย้อนกลับตามไฟล์สำรอง
require('dotenv').config({ quiet: true });
const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');
const { AccountChart, AccountGroup, AccountItemLink, OtherEntry, DisbursementVoucher, AccountItemEvent } = require('../models');

const CLOSE = ['52001', '52003', '52910'];
const NEW = { code: '52920', name: 'ค่าใช้จ่ายอื่นๆ (หน้าตรวจสอบออเดอร์)', group: '530', item: 'exp_other_order' };

(async () => {
    const apply = process.argv.includes('--apply');
    const restoreAt = process.argv.indexOf('--restore');
    await mongoose.connect(process.env.MONGO_URI);

    if (restoreAt > 0) {
        const saved = JSON.parse(fs.readFileSync(process.argv[restoreAt + 1], 'utf8'));
        for (const a of saved.accounts) await AccountChart.updateOne({ _id: a._id }, { $set: { is_active: a.is_active !== false } });
        for (const l of saved.links) {
            await AccountItemLink.updateOne({ account_id: l.account_id, item_key: l.item_key }, { $setOnInsert: { account_id: l.account_id, item_key: l.item_key, created_by: l.created_by || null } }, { upsert: true });
        }
        const added = await AccountChart.findOne({ account_code: NEW.code });
        if (added) {
            await AccountItemLink.deleteMany({ account_id: added._id });
            await AccountChart.updateOne({ _id: added._id }, { $set: { is_active: false } }); // ปิดไว้ ไม่ลบ เผื่อมีเอกสารลงรหัสนี้แล้ว
        }
        console.log('ย้อนกลับแล้ว');
        return mongoose.disconnect();
    }

    console.log(apply ? '== เขียนจริง ==' : '== ดูตัวอย่าง (ใส่ --apply เพื่อเขียนจริง) ==');
    const closing = await AccountChart.find({ account_code: { $in: CLOSE } }).lean();
    if (closing.length !== CLOSE.length) throw new Error('หารหัสที่จะปิดไม่ครบ');
    const ids = closing.map(a => a._id);
    const used = (await OtherEntry.countDocuments({ account_id: { $in: ids } }))
        + (await DisbursementVoucher.countDocuments({ $or: [{ debit_account_id: { $in: ids } }, { credit_account_id: { $in: ids } }] }))
        + (await AccountItemEvent.countDocuments({ account_id: { $in: ids } }));
    if (used) throw new Error(`มีเอกสาร ${used} รายการลงรหัสที่จะปิด — หยุดไว้ก่อน`);
    if (await AccountChart.exists({ account_code: NEW.code })) throw new Error(`รหัส ${NEW.code} มีอยู่แล้ว`);
    const group = await AccountGroup.findOne({ group_code: NEW.group }).lean();
    if (!group) throw new Error(`ไม่พบกลุ่ม ${NEW.group}`);
    const links = await AccountItemLink.find({ account_id: { $in: ids } }).lean();

    console.log(`+ รหัสใหม่ ${NEW.code} ${NEW.name} (กลุ่ม ${group.group_code} ${group.group_name}) ← ${NEW.item}`);
    closing.forEach(a => console.log(`- ปิดการใช้งาน ${a.account_code} ${a.account_name} · เอาการเชื่อมออก: ${links.filter(l => String(l.account_id) === String(a._id)).map(l => l.item_key).join(', ') || 'ไม่มี'}`));
    if (apply) {
        const dir = path.join(__dirname, 'backups');
        fs.mkdirSync(dir, { recursive: true });
        const file = path.join(dir, `merge-duplicate-accounts-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
        fs.writeFileSync(file, JSON.stringify({ accounts: closing, links }, null, 2));
        console.log('สำรองของเดิมไว้ที่', file);
        const doc = await AccountChart.create({ account_code: NEW.code, account_name: NEW.name, category_id: group.category_id, group_id: group._id, level: 3 });
        await AccountItemLink.create({ account_id: doc._id, item_key: NEW.item }); // เพิ่มก่อนลบ — รายการไม่หลุดระหว่างทาง
        await AccountItemLink.deleteMany({ _id: { $in: links.map(l => l._id) } });
        await AccountChart.updateMany({ _id: { $in: ids } }, { $set: { is_active: false } });
        console.log('เสร็จแล้ว');
    }
    await mongoose.disconnect();
})().catch(async e => { console.error('ผิดพลาด:', e.message); try { await mongoose.disconnect(); } catch (_) { /* ปิดไม่ได้ก็จบโปรเซสอยู่ดี */ } process.exit(1); });
