// ทดสอบตัวคำนวณยอดบัญชี (ฟังก์ชันล้วน ไม่แตะฐานข้อมูล)
const a = require('../../utils/accountEntries');
const show = (n, r) => console.log(n, r.events.map(e => `${e.item_key}:${e.flow}:${e.amount}`).join(' | ') || '(ว่าง)');
show('deposit รับ', a.buildDepositEvents({ deposit_amount: 1000 }));
show('deposit ยกเลิก', a.buildDepositEvents({ deposit_amount: 1000, status: 'ยกเลิก' }));
show('po สั่ง10000', a.buildPurchaseOrderEvents({ items: [{ cost_price: 5000, ordered_qty: 2, imported_qty: 0 }] }));
show('po จ่ายครบ ของยังไม่เข้า', a.buildPurchaseOrderEvents({ items: [{ cost_price: 5000, ordered_qty: 2 }], paid_amount: 10000, payment_status: 'ชำระเงินแล้ว' }));
show('po ยกเลิก', a.buildPurchaseOrderEvents({ status: 'ยกเลิก', paid_amount: 5 }));
show('claim ส่ง', a.buildClaimEvents({ total_cost: 3000, status: 'ส่งเคลมแล้ว' }));
show('ปรับสต็อก', a.buildStockAdjustmentEvents({ kind: 'edit', qty_before: 5, qty_after: 3, cost_before: 100, cost_after: 120 }));
process.exit(0);
