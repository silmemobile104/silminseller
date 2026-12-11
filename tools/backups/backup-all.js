// สำรองฐานข้อมูลทั้งหมด (อ่านอย่างเดียว)
const fs = require('fs');
const path = require('path');
const root = path.resolve(__dirname, '..', '..');
const mongoose = require(path.join(root, 'node_modules', 'mongoose'));
require(path.join(root, 'node_modules', 'dotenv')).config({ path: path.join(root, '.env'), quiet: true });
const { EJSON } = mongoose.mongo.BSON;

(async () => {
    await mongoose.connect(process.env.MONGO_URI);
    const db = mongoose.connection.db;
    const names = (await db.listCollections({ type: 'collection' }).toArray())
        .map(c => c.name).filter(n => !n.startsWith('system.')).sort();
    const dir = path.join(root, '..', 'db-backups-private', 'full-' + new Date().toISOString().replace(/[:.]/g, '-'));
    fs.mkdirSync(dir);
    const counts = {};
    for (const n of names) {
        const docs = await db.collection(n).find({}).toArray();
        const file = path.join(dir, n + '.json');
        fs.writeFileSync(file, EJSON.stringify(docs, { relaxed: false }));
        const back = EJSON.parse(fs.readFileSync(file, 'utf8'), { relaxed: false });
        if (back.length !== docs.length) throw new Error('สำรองไม่ครบ: ' + n);
        if (docs.length) counts[n] = docs.length;
    }
    console.log('สำรองครบ:', dir);
    console.log(JSON.stringify(counts));
    await mongoose.disconnect();
})().catch(async e => { console.error(e.message); await mongoose.disconnect(); process.exit(1); });
