// งบกำไรขาดทุน — สูตรกลางที่เดียว ใช้ทั้งหน้า "งบกำไรขาดทุน" (routes/accounting.js GET /acct/pnl-report)
// และการ์ดกำไรสุทธิบนแดชบอร์ด (routes/api.js GET /dashboard-stats) ให้ตัวเลขสองหน้าตรงกันทุกบาท
// คิดจากผังบัญชีโดยตรง: หมวดรายได้ = รายได้, หมวดค่าใช้จ่าย = ค่าใช้จ่าย; ยอดของบัญชี = ผลรวมใบสำคัญจ่ายที่ลงเดบิตบัญชีนั้น
// + ยอดจากตัวเชื่อมบัญชี (AccountItemEvent) ที่ใช้ต้นทุนจริงของเครื่องที่ขาย
const mongoose = require('mongoose');
const { AccountCategory, AccountGroup, AccountChart, DisbursementVoucher, AccountItemEvent } = require('../models');
const { ACCOUNT_ITEMS } = require('./accountItems');

// รายการที่เข้ารายงานกำไรขาดทุน (key ตาม utils/accountItems.js)
const PNL_SALES = ['sale_device_cash', 'sale_device_finance', 'sale_accessory', 'sale_contract_fee', 'sale_icloud_fee'];
const PNL_REVENUE = ['deposit_forfeit', 'deposit_excess_income'];
// รายได้อื่นๆ (บันทึกเองที่เมนู "รายได้และรายจ่ายอื่นๆ") แสดงเป็นบรรทัดของตัวเองในงบ
const PNL_OTHER_INCOME = 'other_income';
// รายได้จากการขายสินค้าและบริการ 4 บรรทัดที่แสดงในงบ (ค่าคอมไฟแนนซ์แยกเป็นบรรทัดต่างหาก)
const PNL_SALES_LINES = [
    { name: 'รายได้จากการขายสินค้า - iPhone', keys: ['sale_device_cash', 'sale_device_finance'] },
    { name: 'รายได้จากการขาย - Accessories', keys: ['sale_accessory'] },
    { name: 'รายได้จากค่าทำใบสัญญา', keys: ['sale_contract_fee'] },
    { name: 'รายได้ค่าสมัคร iCloud', keys: ['sale_icloud_fee'] }
];
const PNL_EXPENSE = ['sale_cogs', 'sale_gift', 'stock_loss', 'stock_issue_untyped', 'claim_reject_writeoff',
    'exp_rent', 'exp_utilities', 'exp_salary', 'exp_other_accounting', 'exp_contract_prep', 'exp_other_order', 'other_expense'];

// แปลงค่าสาขาจาก query: ไม่ส่ง / 'ALL' = ทุกสาขา · 'NONE' = เฉพาะยอดที่ไม่มีสาขา · id = สาขานั้น · ค่าผิดรูปแบบ = null
function pnlBranchMatch(branchId) {
    const q = branchId == null || branchId === '' ? 'ALL' : String(branchId);
    if (q === 'ALL') return {};
    if (q === 'NONE') return { branch_id: null };
    if (!mongoose.isValidObjectId(q)) return null;
    return { branch_id: new mongoose.Types.ObjectId(q) }; // aggregate ไม่ cast ให้เอง
}

// startDate / endDate เป็น Date · branchMatch มาจาก pnlBranchMatch → { reportLines, summary }
async function computePnl({ startDate, endDate, branchMatch = {} }) {
    // ยอดจากตัวเชื่อมบัญชี (AccountItemEvent) — ขอบวันตามเวลาไทย
    const eventDate = { $gte: startDate, $lte: endDate };
    const [categories, groups, accounts, vouchers, itemTotals] = await Promise.all([
        AccountCategory.find().lean(),
        AccountGroup.find().sort({ group_code: 1 }).lean(),
        AccountChart.find().sort({ account_code: 1 }).lean(),
        DisbursementVoucher.find({ payment_date: { $gte: startDate, $lte: endDate }, ...branchMatch }, 'debit_account_id amount').lean(),
        AccountItemEvent.aggregate([
            // ค่าคอมที่ไฟแนนซ์ยังไม่โอน (flow = receivable) ยังไม่ใช่รายได้ — เป็นลูกหนี้ไฟแนนซ์
            { $match: { ...branchMatch, event_date: eventDate, item_key: { $in: [...PNL_SALES, ...PNL_REVENUE, ...PNL_EXPENSE, 'sale_discount', 'finance_commission', PNL_OTHER_INCOME] }, $nor: [{ item_key: 'finance_commission', flow: 'receivable' }] } },
            { $group: { _id: '$item_key', amount: { $sum: '$amount' } } }
        ])
    ]);

    const voucherByAccount = {};
    vouchers.forEach(v => {
        const accId = v.debit_account_id && v.debit_account_id.toString();
        if (accId) voucherByAccount[accId] = (voucherByAccount[accId] || 0) + (v.amount || 0);
    });

    const sectionOfCat = {};
    categories.forEach(c => {
        if (c.category_name === 'รายได้') sectionOfCat[String(c._id)] = 'revenue';
        else if (c.category_name === 'ค่าใช้จ่าย') sectionOfCat[String(c._id)] = 'expense';
    });

    const reportLines = [];
    let totalRevenue = 0;
    let totalExpense = 0;
    let order = 0;
    const itemAmount = new Map(itemTotals.map(r => [r._id, Math.round(r.amount * 100) / 100]));
    const amountOf = (key) => itemAmount.get(key) || 0;
    // ยอดขายสุทธิ = ราคาสินค้าและค่าธรรมเนียมในบิล หักส่วนลดท้ายบิล (บิลยกเลิกไม่มียอดอยู่แล้ว)
    const salesRevenue = Math.round((PNL_SALES.reduce((n, k) => n + amountOf(k), 0) - amountOf('sale_discount')) * 100) / 100;
    const commission = amountOf('finance_commission');
    const otherIncome = amountOf(PNL_OTHER_INCOME);
    const salesBreakdown = PNL_SALES_LINES.map(l => ({ name: l.name, amount: Math.round(l.keys.reduce((n, k) => n + amountOf(k), 0) * 100) / 100 }));
    const discount = amountOf('sale_discount');
    // รายได้/ค่าใช้จ่ายอื่นจากเอกสารของระบบ — ใบสำคัญจ่ายไม่อยู่ในชุดนี้ เพราะนับตามรหัสบัญชีด้านล่างแล้ว (กันนับซ้ำ)
    for (const [section, keys] of [['revenue', PNL_REVENUE], ['expense', PNL_EXPENSE]]) {
        const lines = keys.filter(k => amountOf(k) !== 0);
        if (!lines.length) continue;
        const total = lines.reduce((n, k) => n + amountOf(k), 0);
        reportLines.push({ sort_order: ++order, display_name: 'ยอดจากรายการในระบบ', section, amount: total, is_bold: true, is_total_line: false, group_code: '' });
        lines.forEach(k => reportLines.push({ sort_order: ++order, display_name: ACCOUNT_ITEMS.find(i => i.key === k).name, section, amount: amountOf(k), is_bold: false, is_total_line: false, group_code: '' }));
        if (section === 'revenue') totalRevenue += total; else totalExpense += total;
    }

    for (const section of ['revenue', 'expense']) {
        for (const group of groups) {
            if (sectionOfCat[String(group.category_id)] !== section) continue;
            const accs = accounts.filter(a => String(a.group_id) === String(group._id));
            const lines = accs
                .map(a => ({ acc: a, amount: voucherByAccount[String(a._id)] || 0 }))
                .filter(x => x.amount !== 0);
            const groupTotal = lines.reduce((n, x) => n + x.amount, 0);
            if (!lines.length) continue;
            reportLines.push({
                sort_order: ++order, display_name: group.group_name, section, amount: groupTotal,
                is_bold: true, is_total_line: false, group_code: group.group_code
            });
            lines.forEach(x => reportLines.push({
                sort_order: ++order, display_name: x.acc.account_name, section, amount: x.amount,
                is_bold: false, is_total_line: false, group_code: group.group_code, account_code: x.acc.account_code
            }));
            if (section === 'revenue') totalRevenue += groupTotal; else totalExpense += groupTotal;
        }
        // บัญชีของหมวดนี้ที่ยังไม่มีกลุ่ม — ยอดต้องไม่หาย จึงรวมไว้ในกลุ่มสมมติ
        const loose = accounts
            .filter(a => !a.group_id && sectionOfCat[String(a.category_id)] === section)
            .map(a => ({ acc: a, amount: voucherByAccount[String(a._id)] || 0 }))
            .filter(x => x.amount !== 0);
        if (loose.length) {
            const looseTotal = loose.reduce((n, x) => n + x.amount, 0);
            reportLines.push({ sort_order: ++order, display_name: 'ยังไม่จัดกลุ่ม', section, amount: looseTotal, is_bold: true, is_total_line: false, group_code: '' });
            loose.forEach(x => reportLines.push({ sort_order: ++order, display_name: x.acc.account_name, section, amount: x.amount, is_bold: false, is_total_line: false, group_code: '', account_code: x.acc.account_code }));
            if (section === 'revenue') totalRevenue += looseTotal; else totalExpense += looseTotal;
        }
    }

    const salesVat = Math.round((salesRevenue * 7 / 107) * 100) / 100;
    const salesGroupTotal = salesRevenue + commission; // ขายสุทธิหลังส่วนลด + ค่าคอม (ใช้รวมยอด)
    const netProfit = totalRevenue + salesGroupTotal + otherIncome - totalExpense;

    return {
        reportLines,
        summary: {
            salesRevenue,
            salesBreakdown,
            commission,
            otherIncome,
            salesDiscount: discount,
            salesGroupTotal,
            totalRevenue: totalRevenue + salesGroupTotal + otherIncome,
            totalExpense,
            salesVat,
            netProfit
        }
    };
}

module.exports = { computePnl, pnlBranchMatch };
