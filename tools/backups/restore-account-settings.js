// กู้เฉพาะข้อมูลตั้งค่าบัญชีจากไฟล์สำรอง — ไม่แตะบิล สินค้า หรือประวัติ
// รันเฉยๆ = ตรวจอย่างเดียว, ใส่ --apply = เขียนจริง
const fs = require('fs');
const path = require('path');
const root = path.resolve(__dirname, '..', '..');
const mongoose = require(path.join(root, 'node_modules', 'mongoose'));
require(path.join(root, 'node_modules', 'dotenv')).config({ path: path.join(root, '.env'), quiet: true });
const { EJSON } = mongoose.mongo.BSON;

const DIR = path.join(__dirname, 'full-2026-12-03T07-29-12-819Z');
const SETTINGS = ['accountgroup', 'accountbook', 'accountchart', 'accountdocument', 'accountbooklink', 'accountitemlink', 'pnlconfig', 'balancesheetitem'];
const load = n => EJSON.parse(fs.readFileSync(path.join(DIR, n + '.json'), 'utf8'), { relaxed: false });

(async () => {
    const apply = process.argv.includes('--apply');
    await mongoose.connect(process.env.MONGO_URI);
    const db = mongoose.connection.db;

    // จับคู่หมวดบัญชีเดิม -> หมวดปัจจุบัน ด้วยรหัสหมวด
    const current = await db.collection('accountcategory').find({}).toArray();
    const byCode = new Map(current.map(c => [c.category_code, c]));
    const map = new Map();
    for (const old of load('accountcategory')) {
        const now = byCode.get(old.category_code);
        if (!now || now.category_name !== old.category_name) throw new Error(`หมวด ${old.category_code} ${old.category_name} ไม่ตรงกับปัจจุบัน`);
        map.set(String(old._id), now._id);
    }

    const data = {};
    for (const n of SETTINGS) {
        data[n] = load(n);
        for (const d of data[n]) {
            if (!d.category_id) continue;
            const id = map.get(String(d.category_id));
            if (!id) throw new Error(`${n}: หาหมวดของ ${d._id} ไม่เจอ`);
            d.category_id = id;
        }
        const live = await db.collection(n).countDocuments();
        console.log(`${n}: สำรอง ${data[n].length}, ปัจจุบัน ${live}`);
        if (live) throw new Error(`${n} มีข้อมูลอยู่แล้ว หยุดโดยยังไม่เขียนอะไร`);
    }

    // ตรวจว่าการอ้างอิงภายในชุดตั้งค่าครบ
    const ids = n => new Set(data[n].map(d => String(d._id)));
    const sets = { group_id: ids('accountgroup'), book_id: ids('accountbook'), account_id: ids('accountchart'), document_id: ids('accountdocument') };
    let broken = 0;
    for (const n of SETTINGS) for (const d of data[n]) {
        for (const [f, s] of Object.entries(sets)) if (d[f] && !s.has(String(d[f]))) { broken++; console.log(`อ้างอิงขาด ${n}.${f} ${d._id}`); }
        for (const a of d.account_ids || []) if (!sets.account_id.has(String(a))) { broken++; console.log(`อ้างอิงขาด ${n}.account_ids ${d._id}`); }
    }
    console.log('อ้างอิงขาด:', broken);

    if (apply) {
        for (const n of SETTINGS) {
            if (data[n].length) await db.collection(n).insertMany(data[n]);
            console.log(`กู้ ${n}: ${await db.collection(n).countDocuments()}/${data[n].length}`);
        }
    }
    await mongoose.disconnect();
})().catch(async e => { console.error(e.message); await mongoose.disconnect(); process.exit(1); });
