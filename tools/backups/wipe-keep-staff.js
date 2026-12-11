// สำรองฐานข้อมูลทั้งหมด ตรวจความครบ แล้วลบข้อมูลทุกหมวดยกเว้นพนักงาน สาขา และสิทธิ์
const fs = require('fs');
const path = require('path');
const root = path.resolve(__dirname, '..', '..');
const mongoose = require(path.join(root, 'node_modules', 'mongoose'));
require(path.join(root, 'node_modules', 'dotenv')).config({ path: path.join(root, '.env'), quiet: true });

const KEEP = ['employee', 'employees', 'branch', 'role'];
const { EJSON } = mongoose.mongo.BSON;

(async () => {
    await mongoose.connect(process.env.MONGO_URI);
    const db = mongoose.connection.db;
    const names = (await db.listCollections({ type: 'collection' }).toArray())
        .map(c => c.name).filter(n => !n.startsWith('system.')).sort();

    const dir = path.join(__dirname, 'full-' + new Date().toISOString().replace(/[:.]/g, '-'));
    fs.mkdirSync(dir);

    // 1) สำรองและอ่านไฟล์กลับมาตรวจ ถ้าไม่ครบจะหยุดก่อนลบ
    const saved = {};
    for (const n of names) {
        const docs = await db.collection(n).find({}).toArray();
        const file = path.join(dir, n + '.json');
        fs.writeFileSync(file, EJSON.stringify(docs, { relaxed: false }));
        const back = EJSON.parse(fs.readFileSync(file, 'utf8'), { relaxed: false });
        const live = await db.collection(n).countDocuments();
        if (back.length !== live) throw new Error(`สำรองไม่ครบ: ${n} ไฟล์ ${back.length} ฐานข้อมูล ${live} (ยังไม่ได้ลบอะไร)`);
        saved[n] = back.length;
    }
    console.log('สำรองครบ:', dir);

    // 2) ลบเฉพาะข้อมูลข้างใน (คงโครงสร้างและดัชนีไว้)
    for (const n of names.filter(n => !KEEP.includes(n))) {
        const r = await db.collection(n).deleteMany({});
        console.log(`ลบ ${n}: ${r.deletedCount}/${saved[n]}`);
    }

    // 3) ตรวจผลหลังลบ
    console.log('--- คงเหลือ ---');
    for (const n of names) {
        const c = await db.collection(n).countDocuments();
        if (c || KEEP.includes(n)) console.log(n, c, KEEP.includes(n) ? `(เดิม ${saved[n]})` : '(ไม่ควรเหลือ)');
    }
    await mongoose.disconnect();
})().catch(async e => { console.error(e.message); await mongoose.disconnect(); process.exit(1); });
