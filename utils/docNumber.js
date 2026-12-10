// ออกเลขที่เอกสารแบบรันนิ่ง (เช่น TXN-20261203-0001) โดยจองเลขทีละคำขอ
// เดิมใช้ countDocuments()+1 ซึ่งคำขอที่เข้ามาพร้อมกันได้เลขเดียวกันแล้วชน unique index
const mongoose = require('mongoose');

const escapeRx = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

async function nextDocNo(Model, field, prefix, width = 4) {
    const counters = mongoose.connection.collection('counter');
    // ตั้งต้นจากเลขสูงสุดที่มีจริง (ข้อมูลเก่าก่อนมีตัวนับ / ตัวนับถูกล้าง) — $max ไม่มีทางทำให้เลขถอยหลัง
    const last = await Model.find({ [field]: new RegExp(`^${escapeRx(prefix)}\\d+$`) })
        .select(field).sort({ [field]: -1 }).limit(1).lean();
    const max = last.length ? parseInt(last[0][field].slice(prefix.length), 10) : 0;
    try {
        await counters.updateOne({ _id: prefix }, { $max: { seq: max } }, { upsert: true });
    } catch (err) {
        if (err.code !== 11000) throw err; // สองคำขอสร้างตัวนับพร้อมกัน
        await counters.updateOne({ _id: prefix }, { $max: { seq: max } });
    }
    const res = await counters.findOneAndUpdate({ _id: prefix }, { $inc: { seq: 1 } }, { returnDocument: 'after' });
    const doc = res && res.seq === undefined ? res.value : res;
    return `${prefix}${String(doc.seq).padStart(width, '0')}`;
}

module.exports = { nextDocNo };
