// งบกำไรขาดทุน (บัญชีและการเงิน) — ดูอย่างเดียว
// โหลดแบบ dynamic เฉพาะตอนเปิดหน้านี้ · พึ่งพา window.authFetch, window.showToast, API_BASE_URL (global จาก script.js)
// ข้อมูลจาก GET /acct/pnl-report?startDate&endDate → { reportLines, summary }
(function () {
    const $ = (id) => document.getElementById(id);
    const esc = (s) => String(s == null ? '' : s)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    const money = (n) => Number(n || 0).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    let bound = false;
    let loading = false;
    let lastRows = null; // แถวของงบที่แสดงอยู่ ใช้ตอน export
    let lastRange = '';

    // สไตล์ iOS: กลุ่มรายการมุมมน (inset grouped) · เส้นคั่นเยื้องซ้าย · ตัวเลขชิดขวา
    const stateBox = (msg, cls = 'text-body-muted') => `<div class="bg-field rounded-2xl px-4 py-8 text-center text-sm ${cls}">${msg}</div>`;

    function skeleton() {
        const body = $('pnl-body');
        if (!body) return;
        const rows = Array.from({ length: 5 }, () => '<div class="px-4 py-3.5"><div class="h-4 rounded bg-skeleton animate-pulse"></div></div>').join('');
        body.innerHTML = `<div class="bg-field rounded-2xl overflow-hidden divide-y divide-skeleton/50">${rows}</div>`;
    }

    // การ์ดสรุป: รายได้ / ค่าใช้จ่าย เรียงคู่ แล้วกำไรสุทธิเป็นการ์ดใหญ่
    const miniCard = (title, value, colorClass) => `
        <div class="bg-field rounded-2xl p-4">
            <p class="text-sm text-body-muted">${esc(title)}</p>
            <p class="text-2xl font-semibold tracking-tight font-mono mt-1 ${colorClass}">${money(value)}</p>
        </div>`;

    function render(data) {
        const s = data.summary || {};
        const lines = data.reportLines || [];
        const revenueLines = lines.filter(l => l.section === 'revenue');
        const expenseLines = lines.filter(l => l.section === 'expense');
        const net = Number(s.netProfit || 0);
        const netCls = net >= 0 ? 'text-green-400' : 'text-red-400';

        $('pnl-cards').innerHTML =
            miniCard('รายได้รวม', s.totalRevenue, 'text-green-400') +
            miniCard('ค่าใช้จ่ายรวม', s.totalExpense, 'text-red-400') +
            `<div class="bg-field rounded-2xl p-4 ring-1 ring-accent-ink/40">
                <p class="text-sm text-body-muted">กำไร(ขาดทุน)สุทธิ</p>
                <p class="text-2xl font-bold tracking-tight font-mono mt-1 ${netCls}">${money(net)}</p>
            </div>`;

        const rows = []; // ใช้ตอน export
        const add = (label, amount) => rows.push([label, amount == null ? '' : Number(amount)]);

        // แถวในกลุ่ม: เส้นคั่นเยื้องซ้ายแบบ iOS (ยกเว้นแถวแรก)
        const row = (label, amount, opts = {}) => `<div class="flex items-center justify-between gap-3 py-3.5 pr-4 ${opts.indent ? 'pl-9' : 'pl-4'} transition-colors ${opts.total ? 'bg-panel/40 hover:bg-panel/70' : 'hover:bg-panel/50'}">
            <span class="text-base ${opts.indent ? 'text-ink/80' : 'text-ink'} ${opts.bold ? 'font-semibold' : ''}">${esc(label)}</span>
            <span class="text-base font-mono shrink-0 ${opts.bold ? 'font-semibold' : ''} ${opts.cls || 'text-ink'}">${money(amount)}</span></div>`;
        const group = (title, inner) => `<section>
            <h4 class="px-4 pb-1.5 text-sm font-semibold text-accent-ink">${esc(title)}</h4>
            <div class="bg-field rounded-2xl overflow-hidden divide-y divide-skeleton/50">${inner}</div></section>`;
        const lineLabel = (l) => l.account_code ? `${l.account_code} ${l.display_name}` : l.display_name;

        // --- รายได้ ---
        rows.push(['รายได้', '']);
        let rev = row('รายได้จากการขายสินค้าและบริการ', s.salesRevenue, { bold: true });
        add('รายได้จากการขายสินค้าและบริการ', s.salesRevenue);
        (s.salesBreakdown || []).forEach((l) => { rev += row(l.name, l.amount, { indent: true }); add('    ' + l.name, l.amount); });
        if (Number(s.salesDiscount || 0) !== 0) {
            rev += row('หัก ส่วนลดท้ายบิล', -Number(s.salesDiscount), { indent: true, cls: 'text-red-400' });
            add('    หัก ส่วนลดท้ายบิล', -Number(s.salesDiscount));
        }
        rev += row('ค่าคอมมิชชันจากไฟแนนซ์', s.commission, { bold: true });
        add('ค่าคอมมิชชันจากไฟแนนซ์', s.commission);
        rev += row('รายได้อื่นๆ', s.otherIncome, { bold: true });
        add('รายได้อื่นๆ', s.otherIncome);
        revenueLines.forEach(l => {
            rev += row(lineLabel(l), l.amount, { indent: !l.is_bold, bold: l.is_bold });
            add((l.is_bold ? '' : '    ') + lineLabel(l), l.amount);
        });
        rev += row('รวมรายได้', s.totalRevenue, { bold: true, total: true, cls: 'text-green-400' });
        add('รวมรายได้', s.totalRevenue);

        // --- ค่าใช้จ่าย ---
        rows.push(['ค่าใช้จ่าย', '']);
        let exp = expenseLines.length ? '' : '<div class="px-4 py-6 text-center text-base text-body-muted">ไม่มีค่าใช้จ่ายในช่วงนี้</div>';
        expenseLines.forEach(l => {
            exp += row(lineLabel(l), l.amount, { indent: !l.is_bold, bold: l.is_bold });
            add((l.is_bold ? '' : '    ') + lineLabel(l), l.amount);
        });
        exp += row('รวมค่าใช้จ่าย', s.totalExpense, { bold: true, total: true, cls: 'text-red-400' });
        add('รวมค่าใช้จ่าย', s.totalExpense);
        add('กำไร(ขาดทุน)สุทธิ', net);

        $('pnl-body').innerHTML = group('รายได้', rev) + group('ค่าใช้จ่าย', exp);
        lastRows = rows;
        const btnExport = $('btn-pnl-export');
        if (btnExport) btnExport.disabled = false;
    }

    async function exportExcel() {
        if (!lastRows) return;
        try {
            await window.ensureXlsxLoaded();
            const aoa = [['งบกำไรขาดทุน'], ['ช่วงวันที่ ' + lastRange], [], ['รายการ', 'จำนวนเงิน (บาท)'], ...lastRows];
            const ws = XLSX.utils.aoa_to_sheet(aoa);
            ws['!cols'] = [{ wch: 48 }, { wch: 18 }];
            const wb = XLSX.utils.book_new();
            XLSX.utils.book_append_sheet(wb, ws, 'งบกำไรขาดทุน');
            XLSX.writeFile(wb, `งบกำไรขาดทุน_${lastRange.replace(/ ถึง /, '_')}.xlsx`);
        } catch (err) {
            showToast('ส่งออกไฟล์ไม่สำเร็จ: ' + err.message, 'error');
        }
    }

    // เลือกเดือน → ตั้งวันที่เริ่ม/สิ้นสุดเป็นวันแรก-วันสุดท้ายของเดือน แล้วโหลดงบทันที
    function onMonthChange() {
        const v = $('pnl-month').value; // YYYY-MM
        if (!v) return;
        const [y, m] = v.split('-').map(Number);
        $('pnl-start').value = ymd(new Date(y, m - 1, 1));
        $('pnl-end').value = ymd(new Date(y, m, 0));
        load();
    }

    // เดือน/ปีแบบไทย (พ.ศ.) — ค่าจริงเก็บใน #pnl-month เป็น YYYY-MM (ค.ศ.) ส่วน select แสดงผลอย่างเดียว
    const TH_MONTHS = ['มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน', 'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม'];
    function buildMonthSelects() {
        const m = $('pnl-month-m'), y = $('pnl-month-y');
        if (!m || !y || m.options.length) return;
        m.innerHTML = '<option value="">เดือน</option>' + TH_MONTHS.map((n, i) => `<option value="${String(i + 1).padStart(2, '0')}">${n}</option>`).join('');
        const thisYear = new Date().getFullYear();
        let yo = '<option value="">ปี</option>';
        for (let yr = thisYear + 1; yr >= thisYear - 6; yr--) yo += `<option value="${yr + 543}">${yr + 543}</option>`;
        y.innerHTML = yo;
    }
    function setMonth(v) {
        $('pnl-month').value = v;
        const [yy, mm] = v ? v.split('-') : ['', ''];
        if ($('pnl-month-m')) $('pnl-month-m').value = mm || '';
        if ($('pnl-month-y')) {
            const be = yy ? String(Number(yy) + 543) : '';
            // เลื่อนเดือนข้ามช่วงปีที่มีใน select → เพิ่มตัวเลือกปีนั้นให้
            if (be && ![...$('pnl-month-y').options].some(o => o.value === be)) $('pnl-month-y').add(new Option(be, be));
            $('pnl-month-y').value = be;
        }
    }

    // เลื่อนเดือนด้วยปุ่มลูกศร (ถ้ายังไม่มีเดือนให้ใช้เดือนของวันที่เริ่ม)
    function shiftMonth(delta) {
        const base = $('pnl-month').value || ($('pnl-start').value || ymd(new Date())).slice(0, 7);
        const [y, m] = base.split('-').map(Number);
        const d = new Date(y, m - 1 + delta, 1);
        setMonth(ymd(d).slice(0, 7));
        onMonthChange();
    }

    async function load() {
        if (loading) return;
        const start = $('pnl-start')?.value;
        const end = $('pnl-end')?.value;
        if (!start || !end) { showToast('กรุณาเลือกช่วงวันที่', 'warning'); return; }
        if (start > end) { showToast('วันที่เริ่มต้องไม่เกินวันที่สิ้นสุด', 'warning'); return; }
        loading = true;
        const btn = $('btn-pnl-load');
        if (btn) btn.disabled = true;
        skeleton();
        lastRange = `${start} ถึง ${end}`;
        try {
            const res = await authFetch(`${API_BASE_URL}/acct/pnl-report?startDate=${start}&endDate=${end}`);
            const data = await res.json();
            if (!data.success) throw new Error(data.message || 'โหลดงบกำไรขาดทุนไม่สำเร็จ');
            render(data);
        } catch (err) {
            $('pnl-cards').innerHTML = '';
            $('pnl-body').innerHTML = stateBox(esc(err.message), 'text-red-400');
        } finally {
            loading = false;
            if (btn) btn.disabled = false;
        }
    }

    function initPnlReport() {
        if (!bound && $('btn-pnl-load')) {
            bound = true;
            $('btn-pnl-load').addEventListener('click', load);
            $('btn-pnl-export')?.addEventListener('click', exportExcel);
            buildMonthSelects();
            ['pnl-month-m', 'pnl-month-y'].forEach(id => $(id)?.addEventListener('change', () => {
                const m = $('pnl-month-m').value, y = $('pnl-month-y').value;
                if (!m || !y) return;
                $('pnl-month').value = `${Number(y) - 543}-${m}`;
                onMonthChange();
            }));
            $('btn-pnl-prev')?.addEventListener('click', () => shiftMonth(-1));
            $('btn-pnl-next')?.addEventListener('click', () => shiftMonth(1));
            // แก้วันที่เองให้ล้างช่องเดือน ไม่ให้ค่าขัดกัน
            ['pnl-start', 'pnl-end'].forEach(id => $(id)?.addEventListener('change', () => setMonth('')));
        }
        const now = new Date();
        if (!$('pnl-month').value && !$('pnl-start').value) setMonth(ymd(now).slice(0, 7));
        if (!$('pnl-start').value) $('pnl-start').value = ymd(new Date(now.getFullYear(), now.getMonth(), 1));
        if (!$('pnl-end').value) $('pnl-end').value = ymd(now);
        load();
    }

    window.initPnlReport = initPnlReport;
})();
