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

    if (window.__dashMockInstalled) { console.log('ตัวจำลองแดชบอร์ดทำงานอยู่แล้ว'); return; }
    window.__dashMockInstalled = true;
    const realFetch = window.fetch.bind(window);
    window.fetch = (input, init) => {
        const url = typeof input === 'string' ? input : (input && input.url) || '';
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
