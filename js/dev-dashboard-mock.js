/* ==========================================================================
   ตัวจำลองข้อมูลแดชบอร์ด — ใช้ดูหน้าตาเท่านั้น ไม่แตะฐานข้อมูล ไม่ส่งอะไรไปเซิร์ฟเวอร์
   เปิดใช้: ใส่ ?mock=1 ท้าย URL เช่น http://localhost:5000/?mock=1#dashboard
   ปิดใช้: เปิด http://localhost:5000/#dashboard ตามปกติ (หน้านี้ไม่โหลดไฟล์นี้เลยถ้าไม่มี ?mock=1)
   ========================================================================== */
(() => {
    const iso = (d) => d.toISOString();
    const now = new Date();
    const daysAgo = (n) => new Date(now.getTime() - n * 86400000);

    const device = [182000, 205000, 168000, 231000, 254000, 219000, 276000, 301000, 288000, 334000, 362000, 415000];
    const accessory = [24000, 31000, 22000, 38000, 41000, 35000, 47000, 52000, 49000, 58000, 63000, 76000];
    const sumDev = device.reduce((a, b) => a + b, 0);
    const sumAcc = accessory.reduce((a, b) => a + b, 0);

    const base = {
        success: true,
        data: {
            period: {
                start: iso(new Date(now.getFullYear(), now.getMonth(), 1)),
                end: iso(now),
                isSingleDay: false,
                comparisonLabel: 'เทียบเดือนก่อน',
                generatedAt: iso(now)
            },
            branches: [
                { _id: 'b1', name: 'สำนักงานใหญ่' },
                { _id: 'b2', name: 'สาขาหาดใหญ่' },
                { _id: 'b3', name: 'สาขาสงขลา' },
                { _id: 'b4', name: 'สาขาปัตตานี' },
                { _id: 'b5', name: 'สาขานราธิวาส' },
                { _id: 'b6', name: 'สาขายะลา' }
            ],
            kpi: {
                sales: { value: 491000, changePct: 18.2 },
                grossProfit: { value: 86400, changePct: 9.4 },
                orders: { value: 128, changePct: -3.1 },
                newMembers: { value: 36, changePct: 12.5 },
                stockQty: 842,
                stockValue: 14826500
            },
            monthlySales: device.map((v, i) => ({ device: v, accessory: accessory[i], unknown: 0 })),
            categoryMix: { device: sumDev, accessory: sumAcc, unknown: 18000, total: sumDev + sumAcc + 18000 },
            cashflow: {
                income: {
                    total: 512400,
                    breakdown: [
                        { label: 'ขายสินค้า', amount: 491000 },
                        { label: 'ค่าบริการ', amount: 15400 },
                        { label: 'รายได้อื่นๆ', amount: 6000 }
                    ]
                },
                expense: {
                    total: 318900,
                    breakdown: [
                        { label: 'ค่าเช่า', amount: 120000 },
                        { label: 'เงินเดือน', amount: 148000 },
                        { label: 'ค่าน้ำไฟ', amount: 22900 },
                        { label: 'ค่าโฆษณา', amount: 28000 }
                    ]
                },
                netProfit: 193500
            },
            branchPerformance: [
                { branch_id: 'b1', branch: 'สำนักงานใหญ่', sales: 238000, profit: 43100, orders: 61, devices: 38, monthSales: 238000, monthDevices: 38, target: 200000, targetUnits: 30 },
                { branch_id: 'b2', branch: 'สาขาหาดใหญ่', sales: 142500, profit: 24800, orders: 38, devices: 24, monthSales: 142500, monthDevices: 24, target: 150000, targetUnits: 25 },
                { branch_id: 'b3', branch: 'สาขาสงขลา', sales: 78000, profit: 12900, orders: 21, devices: 13, monthSales: 78000, monthDevices: 13, target: 120000, targetUnits: 20 },
                { branch_id: 'b4', branch: 'สาขาปัตตานี', sales: 32500, profit: 5600, orders: 8, devices: 6, monthSales: 32500, monthDevices: 6, target: 0, targetUnits: 0 },
                { branch_id: 'b5', branch: 'สาขานราธิวาส', sales: 61000, profit: 9800, orders: 17, devices: 12, monthSales: 61000, monthDevices: 12, target: 60000, targetUnits: 12 },
                { branch_id: 'b6', branch: 'สาขายะลา', sales: 18200, profit: 2400, orders: 5, devices: 4, monthSales: 18200, monthDevices: 4, target: 90000, targetUnits: 18 }
            ],
            topProducts: [
                { name: 'iPhone 16 Pro Max 256GB', qty: 14, amount: 616000 },
                { name: 'iPhone 15 128GB', qty: 22, amount: 539000 },
                { name: 'iPad 2025 A-16 128GB', qty: 17, amount: 425000 },
                { name: 'Samsung Galaxy S25', qty: 9, amount: 288000 },
                { name: 'AirPods Pro 2', qty: 31, amount: 232500 }
            ],
            recentPurchaseOrders: [
                { po_number: 'PO-20261224-0003', supplier_name: 'บริษัท ไอที ซัพพลาย จำกัด', amount: 482000, status: 'รอจัดส่ง', created_at: iso(daysAgo(1)) },
                { po_number: 'PO-20261222-0002', supplier_name: 'หจก. มือถือไทย', amount: 215500, status: 'กำลังตรวจรับ', created_at: iso(daysAgo(3)) },
                { po_number: 'PO-20261219-0001', supplier_name: 'บริษัท แอปเปิ้ล รีเซลเลอร์', amount: 936000, status: 'นำเข้าสำเร็จ', created_at: iso(daysAgo(6)) },
                { po_number: 'PO-20261215-0004', supplier_name: 'ร้านอุปกรณ์เสริมพลัส', amount: 48200, status: 'นำเข้าสำเร็จ', created_at: iso(daysAgo(10)) },
                { po_number: 'PO-20261210-0002', supplier_name: 'บริษัท ไอที ซัพพลาย จำกัด', amount: 154000, status: 'ยกเลิก', created_at: iso(daysAgo(15)) }
            ]
        }
    };

    // ตัวกรองมีผลกับข้อมูลจำลอง: ช่วงวันที่ · สาขา · สถานะบิล (สัดส่วนประมาณ ไม่ใช่ตัวเลขจริง)
    const SHARE = { b1: 0.4, b2: 0.24, b3: 0.13, b4: 0.055, b5: 0.1, b6: 0.03 };
    const build = (qs) => {
        const q = new URLSearchParams(qs || '');
        const start = q.get('start'), end = q.get('end') || q.get('start');
        const branch = q.get('branch_id');
        const status = q.get('status');
        const dayMs = 86400000;
        let days = 30;
        if (start && end) days = Math.max(1, Math.round((new Date(end) - new Date(start)) / dayMs) + 1);
        const timeF = Math.min(days / 30, 3);
        const branchF = branch && SHARE[branch] ? SHARE[branch] : 1;
        const statusF = status === 'ยกเลิกแล้ว' ? 0.06 : 1;
        const f = timeF * branchF * statusF;
        const r = (v) => Math.round(v * f);
        const sc = (o) => ({ ...o });

        const d = JSON.parse(JSON.stringify(base.data));
        if (start && end) {
            d.period.start = new Date(start).toISOString();
            d.period.end = new Date(end).toISOString();
            d.period.isSingleDay = start === end;
            d.period.comparisonLabel = d.period.isSingleDay ? 'เทียบเมื่อวาน' : 'เทียบช่วงก่อนหน้า';
        }
        const k = d.kpi;
        k.sales.value = r(k.sales.value);
        k.grossProfit.value = r(k.grossProfit.value);
        k.orders.value = Math.max(0, Math.round(k.orders.value * f));
        k.newMembers.value = Math.max(0, Math.round(k.newMembers.value * f));
        if (k.sales.value === 0) { k.sales.changePct = null; k.grossProfit.changePct = null; k.orders.changePct = null; k.newMembers.changePct = null; }
        k.stockQty = Math.round(k.stockQty * branchF);
        k.stockValue = Math.round(k.stockValue * branchF);

        d.monthlySales = d.monthlySales.map(m => ({
            device: Math.round(m.device * branchF * statusF), accessory: Math.round(m.accessory * branchF * statusF), unknown: 0 }));
        const mix = d.categoryMix;
        mix.device = r(mix.device); mix.accessory = r(mix.accessory); mix.unknown = r(mix.unknown);
        mix.total = mix.device + mix.accessory + mix.unknown;

        const cf = d.cashflow;
        for (const side of [cf.income, cf.expense]) {
            side.total = r(side.total);
            side.breakdown = side.breakdown.map(b => ({ ...b, amount: r(b.amount) }));
        }
        cf.netProfit = cf.income.total - cf.expense.total;

        d.targetMonth = new Date((q.get('end') || new Date().toISOString().slice(0, 10)).slice(0, 7) + '-01T00:00:00').toISOString();
        d.branchPerformance = (branch ? d.branchPerformance.filter(b => b.branch_id === branch) : d.branchPerformance)
            .map(b => ({ ...b, sales: Math.round(b.sales * timeF * statusF), profit: Math.round(b.profit * timeF * statusF),
                orders: Math.round(b.orders * timeF * statusF), devices: Math.round(b.devices * timeF * statusF),
                monthSales: Math.round(b.monthSales * statusF), monthDevices: Math.round(b.monthDevices * statusF) }));
        d.topProducts = d.topProducts.map(t => ({ ...t, qty: Math.max(1, Math.round(t.qty * f)), amount: Math.max(r(t.amount), 1000) }));
        if (k.sales.value === 0) { d.topProducts = []; }
        return { success: true, data: d };
    };

    // ----- สรุปยอดขายรายวัน (/api/sales/daily-summary) -----
    const at = (h, m) => { const d = new Date(); d.setHours(h, m, 0, 0); return d.toISOString(); };
    const bill = (id, h, m, no, amt, pay, dev, emp, mem) => ({
        _id: id, created_at: at(h, m), receipt_number: no, total_amount: amt, payment_type: pay,
        devices_count: dev, employee_id: { name: emp }, member_id: mem ? { first_name: mem[0], last_name: mem[1] } : null
    });
    const dailyBills = [
        bill('t1', 9, 42, 'RC-20261225-0001', 41900, 'ซื้อสด', 1, 'สมชาย ใจดี', ['ขาฟาวาตี', 'สุขสวัสดิ์']),
        bill('t2', 10, 15, 'RC-20261225-0002', 8900, 'ซื้อสด', 0, 'วิภา รักงาน', null),
        bill('t3', 11, 3, 'RC-20261225-0003', 32900, 'จัดไฟแนนซ์', 1, 'สมชาย ใจดี', ['นภา', 'แสงทอง']),
        bill('t4', 12, 28, 'RC-20261225-0004', 1590, 'ซื้อสด', 0, 'วิภา รักงาน', null),
        bill('t5', 13, 51, 'RC-20261225-0005', 25900, 'จัดไฟแนนซ์', 1, 'ประเสริฐ มั่นคง', ['มานะ', 'ตั้งใจ']),
        bill('t6', 14, 20, 'RC-20261225-0006', 5490, 'โอนเงิน', 0, 'วิภา รักงาน', null),
        bill('t7', 15, 36, 'RC-20261225-0007', 37900, 'ซื้อสด', 1, 'ประเสริฐ มั่นคง', ['ชัย', 'พัฒนา']),
        bill('t8', 16, 12, 'RC-20261225-0008', 2790, 'ซื้อสด', 0, 'สมชาย ใจดี', null)
    ];
    // ข้อมูลจำลองตอบตามตัวกรอง: สาขา (แบ่งบิลตามลำดับ) · สถานะ "ยกเลิกแล้ว" · ช่วงวันที่ (ปรับป้ายช่วงเวลาเท่านั้น)
    const cancelledBills = [
        bill('c1', 11, 40, 'RC-20261225-0003X', 12900, 'ซื้อสด', 1, 'วิภา รักงาน', null),
        bill('c2', 15, 5, 'RC-20261225-0006X', 3290, 'โอนเงิน', 0, 'สมชาย ใจดี', null)
    ];
    const dailyData = (qs) => {
        const q = new URLSearchParams(qs || '');
        const branch = q.get('branch_id');
        const cancelled = q.get('status') === 'ยกเลิกแล้ว';
        let list = cancelled ? cancelledBills : dailyBills;
        if (branch && branch !== 'ALL' && branch !== 'b1') {
            const k = ['b2', 'b3', 'b4'].indexOf(branch);
            list = list.filter((_, i) => i % 3 === k);
        }
        const sumBy = (fn) => list.reduce((a, b) => a + fn(b), 0);
        const cash = cancelled ? 0 : Math.round(sumBy(b => b.payment_type === 'ซื้อสด' ? b.total_amount : 0) * 0.75);
        const start = q.get('start') ? new Date(q.get('start')) : new Date();
        const end = q.get('end') ? new Date(q.get('end')) : start;
        return {
            success: true,
            data: {
                total_sales: sumBy(b => b.total_amount),
                cash_received: cash, cash_disbursed: cancelled ? 0 : Math.round(cash * 0.18),
                transfer_received: cancelled ? 0 : sumBy(b => b.payment_type === 'โอนเงิน' ? b.total_amount : 0),
                finance_downpayment: cancelled ? 0 : Math.round(sumBy(b => b.payment_type === 'จัดไฟแนนซ์' ? b.total_amount : 0) * 0.42),
                devices_sold: sumBy(b => b.devices_count), bills: list,
                period: { start: start.toISOString(), end: end.toISOString(), isSingleDay: start.toDateString() === end.toDateString() },
                cancelled_view: cancelled,
                branches: [
                    { _id: 'b1', name: 'สำนักงานใหญ่' }, { _id: 'b2', name: 'สาขาหาดใหญ่' },
                    { _id: 'b3', name: 'สาขาสงขลา' }, { _id: 'b4', name: 'สาขาปัตตานี' }
                ],
                scope: { branchId: 'b1', canFilter: true }
            }
        };
    };

    // ----- ประวัติการมัดจำ (/api/deposits/history + /api/branches) -----
    // 130 ใบ (เกิน 100 เพื่อดูปุ่ม "แสดงเพิ่ม") ครอบคลุม: รับเครื่อง/ส่วนเกิน/อุปกรณ์เสริม/ยึด/คืนเงิน/ไม่คืน/รอ/บิลถูกยกเลิก
    const dhBranches = [
        { _id: 'b1', name: 'สำนักงานใหญ่' }, { _id: 'b2', name: 'สาขาหาดใหญ่' },
        { _id: 'b3', name: 'สาขาสงขลา' }, { _id: 'b4', name: 'สาขาปัตตานี' }
    ];
    const dhNames = ['ขาฟาวาตี สุขสวัสดิ์', 'นภา แสงทอง', 'มานะ ตั้งใจ', 'ชัย พัฒนา', 'ปราณี ใจเย็น', 'อนุชา รุ่งเรือง', 'สุดา มีสุข', 'วีระ กล้าหาญ'];
    const dhProducts = ['iPhone 15 256GB ดำ', 'Samsung S24 Ultra 512GB', 'OPPO Reno11 5G 256GB', 'iPad Gen10 64GB', 'vivo V30 256GB', 'เคส + ฟิล์ม iPhone 15', 'Xiaomi 14T 256GB'];
    const dhAmounts = [500, 1000, 2000, 3000, 5000, 10000, 1500, 20000];
    const dhRowsAll = Array.from({ length: 130 }, (_, i) => {
        const kind = i % 8;
        const amount = i === 17 ? 0 : dhAmounts[(i * 3) % dhAmounts.length];
        const br = dhBranches[i % 4];
        const created = daysAgo(2 + i);
        const closed = new Date(created.getTime() + 86400000 * (1 + (i % 5)));
        const r = {
            deposit_number: 'DEP-' + created.toISOString().slice(0, 10).replace(/-/g, '') + '-' + String(i + 1).padStart(4, '0'),
            created_at: iso(created), branch_id: br._id, branch_name: br.name,
            customer_name: dhNames[i % dhNames.length], customer_phone: '08' + String(10000000 + i * 7919).slice(0, 8),
            product_name: dhProducts[i % dhProducts.length], deposit_amount: amount,
            outcome: 'รับเครื่อง', reason: '', bill_number: '', bill_cancelled: false,
            applied_amount: 0, excess_amount: 0, forfeited_amount: 0, refunded_amount: 0,
            closed_at: iso(closed), closed_by_name: ['สมชาย ใจดี', 'วิภา รักงาน', 'Administrator'][i % 3], created_by_name: 'วิภา รักงาน'
        };
        const billNo = 'INV-' + closed.toISOString().slice(0, 10).replace(/-/g, '') + '-' + (1000 + i);
        if (kind === 0) { Object.assign(r, { bill_number: billNo, applied_amount: amount }); }
        else if (kind === 1) { Object.assign(r, { bill_number: billNo, applied_amount: Math.round(amount * 0.6), excess_amount: Math.round(amount * 0.4) }); }
        else if (kind === 2) { Object.assign(r, { outcome: 'เปลี่ยนเป็นอุปกรณ์เสริม', bill_number: billNo, applied_amount: amount }); }
        else if (kind === 3) { Object.assign(r, { outcome: 'ยึดมัดจำ', forfeited_amount: amount, reason: 'ลูกค้าไม่มารับเครื่องภายในกำหนด ติดต่อไม่ได้เกิน 30 วัน' }); }
        else if (kind === 4) { Object.assign(r, { outcome: 'ยกเลิก (คืนเงิน)', refunded_amount: amount, reason: 'ลูกค้าเปลี่ยนใจ' }); }
        else if (kind === 5) { Object.assign(r, { outcome: 'ยกเลิก (ไม่คืนเงิน)', reason: 'เกินกำหนดตามเงื่อนไข' }); }
        else if (kind === 6) { Object.assign(r, { outcome: 'รอดำเนินการ', closed_at: null, closed_by_name: '' }); }
        else { Object.assign(r, { bill_number: billNo, bill_cancelled: true, applied_amount: amount }); }
        return r;
    });
    const dhData = (qs) => {
        const q = new URLSearchParams(qs || '');
        const s = (q.get('search') || '').trim().toLowerCase();
        const start = q.get('startDate') ? new Date(q.get('startDate') + 'T00:00:00') : null;
        const end = q.get('endDate') ? new Date(q.get('endDate') + 'T23:59:59') : null;
        const branch = q.get('branch_id');
        const outcome = q.get('outcome');
        const all = q.get('scope') === 'all';
        const list = dhRowsAll.filter(r => {
            if (!all && !r.closed_at) return false;
            if (branch && r.branch_id !== branch) return false;
            if (outcome && r.outcome !== outcome) return false;
            const t = new Date(r.created_at);
            if (start && t < start) return false;
            if (end && t > end) return false;
            if (s && ![r.customer_name, r.customer_phone, r.deposit_number, r.bill_number, r.product_name].some(v => String(v || '').toLowerCase().includes(s))) return false;
            return true;
        });
        const sum = (k) => list.reduce((a, r) => a + (Number(r[k]) || 0), 0);
        return { success: true, data: list, truncated: false, summary: {
            received: sum('deposit_amount'), applied: sum('applied_amount'), excess: sum('excess_amount'),
            forfeited: sum('forfeited_amount'), refunded: sum('refunded_amount') } };
    };

    // ---- หน้า "ผลการตรวจนับ" (#stock-audit-review): รอบตรวจนับ 21 วัน × 4 สาขา + รายการสแกนของแต่ละรอบ ----
    // ครอบคลุม: รออนุมัติ (มี/ไม่มีรายการค้างตรวจ), กำลังนับ, อนุมัติแล้ว, ปิดอัตโนมัติ, นับเกิน, ไม่มีของให้นับ (0/0)
    const saDay = (n) => { const d = new Date(now); d.setHours(9, 0, 0, 0); d.setDate(d.getDate() - n); return d; };
    const saKey = (d) => d.toLocaleDateString('en-CA');
    const saSessions = [];
    for (let day = 0; day < 21; day++) {
        dhBranches.forEach((b, bi) => {
            const expected = bi === 3 && day % 5 === 0 ? 0 : 18 + ((day * 7 + bi * 11) % 37);
            let status = 'อนุมัติแล้ว';
            let scanned = expected;
            if (day === 0) {
                status = ['รอการอนุมัติ', 'กำลังตรวจนับ', 'รอการอนุมัติ', 'กำลังตรวจนับ'][bi];
                scanned = [expected, Math.round(expected * 0.42), expected + 3, 0][bi];
            } else if (day === 1 && bi === 1) {
                status = 'รอการอนุมัติ';
            } else if (day % 6 === 3 && bi === 2) {
                status = 'ปิดโดยอัตโนมัติ'; scanned = Math.round(expected * 0.7);
            }
            saSessions.push({
                _id: `sa-${day}-${b._id}`,
                session_date: iso(saDay(day)),
                branch_id: { _id: b._id, name: b.name },
                status,
                created_by: (day + bi) % 4 === 0 ? null : { name: dhNames[(day + bi) % dhNames.length], emp_id: 'E00' + bi },
                total_items_expected: expected,
                total_items_scanned: scanned
            });
        });
    }
    const saItems = (s) => {
        const n = Math.min(s.total_items_scanned, 60);
        const [, day, bid] = s._id.split('-');
        return Array.from({ length: n }, (_, i) => {
            let st = 'ผ่าน';
            if (s.status === 'รอการอนุมัติ') {
                // วันนี้สำนักงานใหญ่: ยังมีรายการค้างตรวจ · รอบอื่น: ตรวจครบแล้ว มีไม่ผ่านบ้าง (โชว์ปุ่มปิดรอบ + ตีกลับ)
                if (day === '0' && bid === 'b1') st = i % 3 === 0 ? 'รอตรวจสอบ' : (i % 7 === 0 ? 'ไม่ผ่าน' : (i % 11 === 0 ? 'ตรวจใหม่' : 'ผ่าน'));
                else st = i % 6 === 0 ? 'ไม่ผ่าน' : 'ผ่าน';
            } else if (s.status === 'กำลังตรวจนับ') st = 'รอตรวจสอบ';
            else if (s.status === 'ปิดโดยอัตโนมัติ') st = i % 4 === 0 ? 'รอตรวจสอบ' : 'ผ่าน';
            return {
                _id: `${s._id}-i${i}`,
                session_id: s._id,
                product_name: dhProducts[(i + Number(day)) % dhProducts.length],
                imei: String(350000000000000 + (Number(day) * 1000 + i) * 7919).slice(0, 15),
                box_photo_url: '',
                scanned_by: { name: dhNames[i % dhNames.length] },
                scanned_at: iso(new Date(saDay(Number(day)).getTime() + i * 60000)),
                scan_notes: i % 9 === 4 ? 'กล่องบุบเล็กน้อย ซีลยังอยู่ครบ' : '',
                scan_status: st,
                review_notes: st === 'ไม่ผ่าน' ? 'IMEI บนกล่องไม่ตรงกับเครื่อง' : ''
            };
        });
    };
    const saList = (qs) => {
        const q = new URLSearchParams(qs || '');
        const status = q.get('status') || '';
        const branch = q.get('branch_id') || '';
        const start = q.get('startDate') || '';
        const end = q.get('endDate') || '';
        const data = saSessions.filter(s => {
            const k = saKey(new Date(s.session_date));
            if (status && s.status !== status) return false;
            if (branch && s.branch_id._id !== branch) return false;
            if (start && k < start) return false;
            if (end && k > end) return false;
            return true;
        });
        return { success: true, data, total: data.length };
    };
    const saDetail = (id) => {
        const s = saSessions.find(x => x._id === id);
        if (!s) return { success: false, message: 'ไม่พบรอบตรวจนับสต็อกที่ระบุ' };
        const items = saItems(s);
        const c = (st) => items.filter(i => i.scan_status === st).length;
        return { success: true, data: { session: s, items, summary: {
            total: items.length, passed: c('ผ่าน'), failed: c('ไม่ผ่าน'), recheck: c('ตรวจใหม่'), pending: c('รอตรวจสอบ') } } };
    };

    // ----- สินค้าในสาขา (/api/products, /api/products/global-stock) -----
    // ครอบคลุม: เครื่องหลายสี/สภาพ/ความจุ · อุปกรณ์เสริมมาก/ใกล้หมด/หมด/ต้นทุน 0/ชื่อยาว · กำลังโอน · รายการยาวพอให้เลื่อน
    // เพิ่ม &empty=1 = ไม่มีสินค้าเลย · &fail=1 = เซิร์ฟเวอร์ตอบไม่สำเร็จ
    const bvAll = (() => {
        const ref = (name, extra) => name ? Object.assign({ _id: 'm-' + name, name }, extra) : null;
        const colors = [['ดำ', '#1d1d1f'], ['ขาว', '#f5f5f0'], ['น้ำเงิน', '#2f4a6d'], ['ชมพู', '#f3c6cf'], ['เขียว', '#4f6f5b']];
        const models = [['iPhone 15', '256GB', 'iPhone', 28900], ['iPhone 13', '128GB', 'iPhone', 15900], ['iPhone 15 Pro Max', '1TB', 'iPhone', 54900],
            ['Samsung S24 Ultra', '512GB', 'Android', 46900], ['OPPO Reno11 5G', '256GB', 'Android', 12990], ['iPad Gen10', '64GB', 'iPad', 11900], ['vivo V30', '256GB', 'Android', 14999]];
        const conds = ['มือ 1', 'มือ 1', 'มือ 2', 'มือ 2 เทิร์น', 'มือ 1', ''];
        const products = Array.from({ length: 96 }, (_, i) => {
            // รุ่นแรกๆ มีของเยอะ รุ่นท้ายๆ เหลือน้อย ให้เห็นทั้งอันดับและใกล้หมด
            const m = models[i < 60 ? i % 3 : i < 90 ? 3 + (i % 2) : 5 + (i % 2)];
            const c = colors[i % colors.length];
            const imei = String(350000000000000 + i * 7919131);
            const sold = i % 13 === 12;
            return { _id: 'bv-d' + i, product_code: imei, name: m[0], selling_price: m[3], cost_price: Math.round(m[3] * 0.86),
                type_id: ref(m[2]), unit_id: ref('เครื่อง'), color_id: ref(c[0], { color_code: c[1] }), capacity_id: ref(m[1]), condition_id: ref(conds[i % conds.length]),
                createdAt: iso(daysAgo(i / 3)), stock_balances: [{ branch_id: dhBranches[(i * 3 + (i >> 2)) % 4], quantity: sold ? 0 : 1, imeis: sold ? [] : [imei] }] };
        });
        [['เคสใส MagSafe', 250, 590, [420, 86, 40, 12]], ['ฟิล์มกระจกเต็มจอ', 45, 290, [1200, 310, 95, 60]], ['หัวชาร์จ 20W USB-C', 390, 690, [32, 3, 0, 5]],
            ['สาย USB-C to Lightning 1 เมตร', 420, 790, [18, 1, 2, 0]], ['หูฟังบลูทูธตัดเสียงรบกวนรุ่นใหม่ล่าสุดพร้อมเคสชาร์จไร้สาย', 800, 1290, [8, 4, 6, 2]],
            ['พาวเวอร์แบงก์ 10000mAh', 520, 990, [0, 0, 7, 0]], ['ผ้าเช็ดหน้าจอ (แถม)', 0, 0, [300, 150, 80, 90]], ['สายคล้องโทรศัพท์', 60, 190, [25, 22, 9, 14]]
        ].forEach((a, i) => products.push({ _id: 'bv-a' + i, product_code: 'ACC-' + (1001 + i), name: a[0], cost_price: a[1], selling_price: a[2],
            type_id: ref('อุปกรณ์เสริม'), unit_id: ref('ชิ้น'), color_id: null, capacity_id: null, condition_id: null, createdAt: iso(daysAgo(i * 4)),
            stock_balances: dhBranches.map((b, k) => ({ branch_id: b, quantity: a[3][k], imeis: [] })) }));
        return products;
    })();
    const bvData = (url) => {
        if (/[?&]fail=1\b/.test(location.search)) return { success: false, message: 'โหมดจำลอง: ทดสอบโหลดไม่สำเร็จ' };
        if (/[?&]empty=1\b/.test(location.search)) return { success: true, data: [] };
        if (url.includes('/global-stock')) {
            return { success: true, data: bvAll.map(p => ({ ...p, global_total_quantity: p.stock_balances.reduce((s, b) => s + b.quantity, 0) })) };
        }
        // สาขาจริงของผู้ใช้ไม่ตรงกับ id จำลอง ให้ใช้สาขาหาดใหญ่แทน · ไม่ระบุสาขา = ทุกสาขา (เฉพาะที่มีของ)
        const asked = new URLSearchParams(url.split('?')[1] || '').get('branch_id');
        const mine = asked && (dhBranches.some(b => b._id === asked) ? asked : 'b2');
        const data = [];
        bvAll.forEach((p, i) => {
            const { stock_balances, ...base } = p;
            stock_balances.forEach(b => {
                if (mine ? b.branch_id._id === mine : b.quantity > 0) data.push({ ...base, quantity: b.quantity, imeis: b.imeis, branch_id: b.branch_id, is_transferring: false });
            });
            if (i % 17 === 4) data.push({ ...base, quantity: 1, imeis: [], branch_id: { name: 'สำนักงานใหญ่ > สาขาหาดใหญ่' }, is_transferring: true });
        });
        return { success: true, data };
    };

    // ----- ภาพรวมการสั่งซื้อ (/api/purchasing/stock-summary?date=) -----
    // ครอบคลุม: หมดแล้ว (สต็อก 0 แต่มียอดขาย) / ใกล้หมด / ปกติ / ไม่มียอดขายเลย / อุปกรณ์เสริม / รายการยาวพอให้เลื่อน
    // วันในอนาคต = ยังไม่มีการขาย · ?empty=1 = ไม่มีข้อมูลเลย · ?fail=1 = โหลดไม่สำเร็จ
    const psModels = [
        ['iPhone 15', 'iPhone', '128GB', 'เครื่อง', 24500, 'device'], ['iPhone 15', 'iPhone', '256GB', 'เครื่อง', 28900, 'device'],
        ['iPhone 15 Pro Max', 'iPhone', '1TB', 'เครื่อง', 49900, 'device'], ['iPhone 13', 'iPhone', '128GB', 'เครื่อง', 13900, 'device'],
        ['Samsung S24 Ultra', 'Android', '512GB', 'เครื่อง', 40500, 'device'], ['OPPO Reno11 5G', 'Android', '256GB', 'เครื่อง', 11200, 'device'],
        ['vivo V30', 'Android', '256GB', 'เครื่อง', 12800, 'device'], ['iPad Gen10', 'iPad', '64GB', 'เครื่อง', 10200, 'device'],
        ['หัวชาร์จ 20W USB-C', 'อุปกรณ์เสริม', '', 'ชิ้น', 390, 'accessory'], ['ฟิล์มกระจกเต็มจอ', 'อุปกรณ์เสริม', '', 'ชิ้น', 45, 'accessory'],
        ['หูฟังบลูทูธตัดเสียงรบกวนรุ่นใหม่ล่าสุดพร้อมเคสชาร์จไร้สาย', 'อุปกรณ์เสริม', '', 'ชิ้น', 800, 'accessory']
    ];
    const psData = (qs) => {
        if (/[?&]fail=1\b/.test(location.search)) return { success: false, message: 'โหมดจำลอง: ทดสอบโหลดไม่สำเร็จ' };
        const date = new URLSearchParams(qs || '').get('date') || '';
        const branches = dhBranches.map(b => ({ id: b._id, name: b.name }));
        if (/[?&]empty=1\b/.test(location.search)) return { success: true, date, branches: [], data: [] };
        const future = date && date > (() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; })();
        const seed = date.split('-').reduce((s, x) => s + Number(x || 0), 0);
        const data = [];
        psModels.forEach((m, i) => dhBranches.forEach((b, k) => {
            const n = i * 4 + k;
            if (n % 7 === 6) return; // บางรุ่นไม่มีที่บางสาขา
            const acc = m[5] === 'accessory';
            const stock = acc ? [0, 3, 18, 42, 7][n % 5] : [0, 1, 2, 5, 9, 14][n % 6];
            const sold30 = n % 9 === 4 ? 0 : (acc ? 20 + (n % 30) : 2 + (n % 11));
            const sold7 = Math.min(sold30, Math.round(sold30 / 4) + (n % 3));
            const today = future || sold30 === 0 ? 0 : (i * 2 + k + seed) % 3 === 0 ? (acc ? 4 + (n % 5) : 1 + (n % 3)) : 0;
            data.push({ name: m[0], type: m[1], capacity: m[2], unit: m[3], kind: m[5], branch_id: b._id, branch_name: b.name,
                stock, stock_cost: stock * m[4], sold_today: today, sold_7d: Math.max(sold7, today), sold_30d: Math.max(sold30, today) });
        }));
        return { success: true, date, branches, data };
    };

    // ----- ภาพรวมจัดซื้อ (/api/purchase-orders) — ตอบเฉพาะตอนอยู่หน้า #accounting-po -----
    // 42 ใบ ครบทุกสถานะ (รอจัดส่ง/ของถึง/ตรวจรับ/นำเข้าสำเร็จ/ยกเลิก) ทุกสถานะชำระ และกำหนดจ่ายทุกช่วง
    const poSuppliers = ['บจก. โมบายเทรด', 'หจก. ไอโฟนเซ็นเตอร์', 'บจก. แกดเจ็ตพลัส', 'ร้านมือถือมือสองหาดใหญ่', 'บจก. สมาร์ทดีไวซ์'];
    const poStatuses = ['รอจัดส่ง', 'ของถึงสาขาแล้ว', 'กำลังตรวจรับ', 'นำเข้าสำเร็จ', 'นำเข้าสำเร็จ', 'นำเข้าสำเร็จ'];
    const poDueOffsets = [-75, -45, -20, -8, -2, 0, 3, 6, 15, 40, null];
    const poRowsAll = Array.from({ length: 42 }, (_, i) => {
        const created = daysAgo(1 + i * 3);
        const cancelled = i % 13 === 7;
        const status = cancelled ? 'ยกเลิก' : poStatuses[i % poStatuses.length];
        const items = Array.from({ length: 1 + (i % 3) }, (_, k) => ({
            cost_price: [8500, 12900, 23500, 31900, 4500][(i + k) % 5], ordered_qty: 1 + ((i * 7 + k) % 6)
        }));
        const total = items.reduce((s, it) => s + it.cost_price * it.ordered_qty, 0);
        const discount = i % 4 === 1 ? Math.round(total * 0.02 / 100) * 100 : 0;
        const net = total - discount;
        const payKind = i % 5; // 0,1 = ยังไม่ชำระ, 2 = บางส่วน, 3,4 = ชำระแล้ว
        const payment_status = payKind <= 1 ? 'ยังไม่ชำระ' : payKind === 2 ? 'ชำระเงินบางส่วน' : 'ชำระเงินแล้ว';
        const paid_amount = payKind <= 1 ? 0 : payKind === 2 ? Math.round(net * 0.4 / 100) * 100 : net;
        const off = poDueOffsets[i % poDueOffsets.length];
        const br = dhBranches[i % 4];
        return {
            _id: 'po' + (i + 1),
            po_number: 'PO-' + created.toISOString().slice(0, 10).replace(/-/g, '') + '-' + String(i + 1).padStart(3, '0'),
            createdAt: iso(created), supplier_name: poSuppliers[i % poSuppliers.length],
            branch_id: { _id: br._id, name: br.name }, items, status, payment_status, paid_amount,
            discount, discount_remark: discount ? 'ส่วนลดเงินสด' : '',
            payment_due_date: off === null ? null : iso(daysAgo(-off))
        };
    });

    if (window.__dashMockInstalled) { console.log('ตัวจำลองแดชบอร์ดทำงานอยู่แล้ว'); return; }
    window.__dashMockInstalled = true;
    const realFetch = window.fetch.bind(window);
    window.fetch = (input, init) => {
        const url = typeof input === 'string' ? input : (input && input.url) || '';
        // ผลการตรวจนับ: ตอบเฉพาะการอ่าน — การกดบันทึก (POST/PUT) ไม่ส่งไปเซิร์ฟเวอร์จริง
        if (url.includes('/stock-audit/')) {
            const method = String((init && init.method) || 'GET').toUpperCase();
            const path = url.split('?')[0];
            let body;
            if (method !== 'GET') body = { success: false, message: 'โหมดจำลอง: ไม่บันทึกจริง' };
            else if (/\/stock-audit\/sessions$/.test(path)) body = saList(url.split('?')[1]);
            else { const m = path.match(/\/stock-audit\/sessions\/([^/]+)$/); if (m && m[1] !== 'today') body = saDetail(decodeURIComponent(m[1])); }
            if (body) return Promise.resolve(new Response(JSON.stringify(body), {
                status: 200, headers: { 'Content-Type': 'application/json' }
            }));
        }
        // สินค้าในสาขา: ตอบเฉพาะตอนอยู่หน้านี้ เพราะ /products ใช้ร่วมกับหน้าสต็อก/หน้าขาย
        if (location.hash === '#branch-inventory' && /\/products(\/global-stock)?(\?|$)/.test(url)
            && String((init && init.method) || 'GET').toUpperCase() === 'GET') {
            return Promise.resolve(new Response(JSON.stringify(bvData(url)), {
                status: 200, headers: { 'Content-Type': 'application/json' }
            }));
        }
        // ภาพรวมการสั่งซื้อ: endpoint นี้มีแต่การอ่าน (GET) — คำขออื่นไม่ส่งไปเซิร์ฟเวอร์จริง
        if (url.includes('/purchasing/stock-summary')) {
            const method = String((init && init.method) || 'GET').toUpperCase();
            const body = method === 'GET' ? psData(url.split('?')[1]) : { success: false, message: 'โหมดจำลอง: ไม่บันทึกจริง' };
            return Promise.resolve(new Response(JSON.stringify(body), {
                status: 200, headers: { 'Content-Type': 'application/json' }
            }));
        }
        // ภาพรวมจัดซื้อ: ตอบเฉพาะตอนอยู่หน้านี้ เพราะ /purchase-orders ใช้ร่วมกับหน้าแจ้งของถึง/ตรวจรับ
        // คำสั่งเขียน (ยกเลิก/จ่ายเงิน/สร้างใบ) ไม่ส่งไปเซิร์ฟเวอร์จริง
        if (location.hash === '#accounting-po' && /\/(purchase-orders|po\/|accounting\/po-pay)/.test(url)) {
            const method = String((init && init.method) || 'GET').toUpperCase();
            let body = null;
            if (method !== 'GET') body = { success: false, message: 'โหมดจำลอง: ไม่บันทึกจริง' };
            else if (/\/purchase-orders(\?|$)/.test(url)) body = { success: true, data: poRowsAll };
            if (body) return Promise.resolve(new Response(JSON.stringify(body), {
                status: 200, headers: { 'Content-Type': 'application/json' }
            }));
        }
        if (url.includes('/sales/daily-summary')) {
            return Promise.resolve(new Response(JSON.stringify(dailyData(url.split('?')[1])), {
                status: 200, headers: { 'Content-Type': 'application/json' }
            }));
        }
        if (url.includes('/deposits/history')) {
            return Promise.resolve(new Response(JSON.stringify(dhData(url.split('?')[1])), {
                status: 200, headers: { 'Content-Type': 'application/json' }
            }));
        }
        if (/\/branches(\?|$)/.test(url)) {
            return Promise.resolve(new Response(JSON.stringify({ success: true, data: dhBranches }), {
                status: 200, headers: { 'Content-Type': 'application/json' }
            }));
        }
        if (url.includes('/dashboard-stats')) {
            return Promise.resolve(new Response(JSON.stringify(build(url.split('?')[1])), {
                status: 200, headers: { 'Content-Type': 'application/json' }
            }));
        }
        return realFetch(input, init);
    };
    console.log('✅ ตัวจำลองแดชบอร์ดเปิดแล้ว — ลบ ?mock=1 ออกจาก URL เพื่อกลับเป็นข้อมูลจริง');
})();
