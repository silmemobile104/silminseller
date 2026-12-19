// ล็อกเรตค่าคอมให้บิลจัดไฟแนนซ์เก่าที่ยังไม่มี commission_snapshot ด้วยเรตปัจจุบันของไฟแนนซ์เจ้านั้น
// ใช้: node tools/freeze-commission-rates.js          (ดูเฉยๆ ไม่เขียน)
//      node tools/freeze-commission-rates.js --apply  (เขียนจริง)
// ปลอดภัยที่จะรันซ้ำ — แตะเฉพาะบิลที่ยังไม่ถูกล็อก
require('dotenv').config({ quiet: true });
const mongoose = require('mongoose');
const { Transaction, FinanceCompany } = require('../models');

(async () => {
    const apply = process.argv.includes('--apply');
    await mongoose.connect(process.env.MONGO_URI);
    const fcs = await FinanceCompany.find({}).lean();
    const byKey = new Map();
    fcs.forEach(c => { byKey.set(String(c._id), c); byKey.set(c.name, c); });
    const snap = (fc) => ({
        commission_rate: Number.isFinite(Number(fc.commission_rate)) ? Number(fc.commission_rate) : 10,
        commission_rates: (fc.commission_rates || []).map(r => ({ type_id: r.type_id, rate: Number(r.rate) }))
    });
    const bills = await Transaction.find({
        $or: [{ payment_type: 'จัดไฟแนนซ์' }, { payment_method: 'จัดไฟแนนซ์' }],
        commission_snapshot: null
    }, 'finance_company').lean();
    let ok = 0, skip = 0;
    for (const b of bills) {
        const fc = byKey.get(String(b.finance_company));
        if (!fc) { skip++; continue; }
        if (apply) await Transaction.updateOne({ _id: b._id, commission_snapshot: null }, { $set: { commission_snapshot: snap(fc) } });
        ok++;
    }
    console.log(`${apply ? 'ล็อกแล้ว' : 'จะล็อก'} ${ok} บิล, ข้าม ${skip} บิล (หาไฟแนนซ์ไม่เจอ)`);
    process.exit(0);
})();
