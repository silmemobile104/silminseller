// งบกำไรขาดทุน (บัญชีและการเงิน) — ดูอย่างเดียว
// โหลดแบบ dynamic เฉพาะตอนเปิดหน้านี้ · พึ่งพา window.authFetch, window.showToast, API_BASE_URL (global จาก script.js)
// ข้อมูลจาก GET /acct/pnl-report?startDate&endDate&branch_id → { reportLines, summary }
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
    let lastBranch = 'ทุกสาขา'; // ชื่อสาขาของงบที่แสดงอยู่ ใช้ใส่หัวไฟล์ export
    let branchesLoaded = false;

    // รายชื่อสาขา (โหลดครั้งเดียว) — ตัวเลือกเหมือนหน้ายอดเข้า-ออกต่อรหัสบัญชี
    async function loadBranches() {
        if (branchesLoaded) return;
        try {
            const res = await authFetch(`${API_BASE_URL}/branches`);
            const data = await res.json();
            const sel = $('pnl-branch');
            if (data.success && sel) {
                const cur = sel.value;
                sel.innerHTML = '<option value="ALL">ทุกสาขา</option>' + (data.data || [])
                    .map(b => `<option value="${esc(b._id)}">${esc(b.name)}</option>`).join('') +
                    '<option value="NONE">ไม่ระบุสาขา</option>';
                if ([...sel.options].some(o => o.value === cur)) sel.value = cur;
                branchesLoaded = true;
            }
        } catch (e) { /* ใช้ตัวเลือก "ทุกสาขา" ต่อไป */ }
    }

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

    const fileStamp = () => `${lastRange.replace(/ ถึง /, '_')}${lastBranch === 'ทุกสาขา' ? '' : '_' + lastBranch}`;

    // PDF: เปิดหน้าพิมพ์ให้เลือก "บันทึกเป็น PDF" — ใช้ฟอนต์ไทยที่โฮสต์เอง ไม่ต้องฝังฟอนต์
    // รูปแบบงบการเงิน: หัวกระดาษบริษัท (แบบเดียวกับ po-print.html) · ยอดติดลบในวงเล็บ · ขีดเส้นคู่ใต้กำไรสุทธิ · ช่องลงนาม
    function exportPdf() {
        if (!lastRows) return;
        const w = window.open('', '_blank');
        if (!w) { showToast('เบราว์เซอร์บล็อกหน้าต่างพิมพ์ กรุณาอนุญาตป๊อปอัป', 'error'); return; }
        const thDate = (s) => { const [y, m, d] = String(s).split('-').map(Number); return new Date(y, m - 1, d).toLocaleDateString('th-TH', { day: 'numeric', month: 'long', year: 'numeric' }); };
        const [start, end] = lastRange.split(' ถึง ');
        const acc = (n) => Number(n) < 0 ? `(${money(-Number(n))})` : money(n); // ตัวเลขแบบบัญชี: ติดลบอยู่ในวงเล็บ
        let printedBy = '';
        try { printedBy = (JSON.parse(localStorage.getItem('silmin_user') || '{}').name) || ''; } catch (e) { /* ไม่มีชื่อก็ไม่เป็นไร */ }
        const printedAt = new Date().toLocaleString('th-TH', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });

        const SECTIONS = new Set(['รายได้', 'ค่าใช้จ่าย']);
        const TOTALS = new Set(['รวมรายได้', 'รวมค่าใช้จ่าย']);
        const NET = 'กำไร(ขาดทุน)สุทธิ';
        const body = lastRows.map(([label, amount]) => {
            const text = String(label);
            if (SECTIONS.has(text) && amount === '') return `<tr class="sec"><td colspan="2">${esc(text)}</td></tr>`;
            const name = text.trim();
            const cls = name === NET ? 'net' : TOTALS.has(name) ? 'tot' : (/^\s+/.test(text) ? 'sub' : 'main');
            const label2 = name === NET ? (Number(amount) < 0 ? 'ขาดทุนสุทธิ' : 'กำไรสุทธิ') : name;
            return `<tr class="${cls}"><td>${esc(label2)}</td><td class="r"><span>${amount === '' ? '' : acc(amount)}</span></td></tr>`;
        }).join('');
        const sign = (role, who = '') => `<div class="box"><div class="space"></div>
            <div>(${who ? esc(who) : '<span class="blank"></span>'})</div><div class="role">${role}</div><div class="date">วันที่ ......../......../........</div></div>`;

        w.document.write(`<!DOCTYPE html><html lang="th"><head><meta charset="utf-8"><title>งบกำไรขาดทุน_${esc(fileStamp())}</title>
<link rel="stylesheet" href="${location.origin}/vendor/fonts/fonts.css?v=2">
<style>
*{box-sizing:border-box;-webkit-print-color-adjust:exact;print-color-adjust:exact}
@page{size:A4;margin:0}
body{margin:0;background:#f0f0f0;font-family:'Sarabun','Prompt',sans-serif;color:#000;font-size:13px}
.page{width:210mm;min-height:297mm;margin:0 auto;padding:14mm 16mm 12mm;background:#fff;display:flex;flex-direction:column}
.top{display:flex;justify-content:space-between;align-items:flex-start;gap:16px;padding-bottom:10px;border-bottom:2px solid #000}
.brand{display:flex;align-items:center;gap:12px}
.brand img{width:64px;height:64px;object-fit:contain}
.company{line-height:1.45;font-size:12.5px}.company b{font-size:15px;font-weight:700}
.meta{text-align:right;font-size:11.5px;color:#444;line-height:1.6}
.title{text-align:center;margin:18px 0 14px;line-height:1.55}
.title h1{margin:0;font-size:20px;font-weight:700}.title .en{font-size:12px;color:#555;letter-spacing:.04em}
.title .period{font-size:13.5px}.title .branch{font-size:13px;color:#333}
table{width:100%;border-collapse:collapse}
thead th{background:#dde6f0;border-top:1px solid #000;border-bottom:1px solid #000;padding:7px 10px;font-weight:600;text-align:left}
thead th.r{width:42mm}
td{padding:4.5px 10px;vertical-align:top}
.r{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}
tr{page-break-inside:avoid}
tr.sec td{padding-top:14px;font-weight:700;font-size:14px;text-decoration:underline;text-underline-offset:3px}
tr.main td{font-weight:600}
tr.sub td:first-child{padding-left:30px}
tr.tot td{font-weight:700;padding-top:6px;vertical-align:bottom}
tr.tot td.r span{display:inline-block;min-width:32mm;border-top:1px solid #000;padding-top:3px}
tr.net td{font-weight:700;font-size:14.5px;padding-top:16px;vertical-align:bottom}
tr.net td.r span{display:inline-block;min-width:32mm;border-top:1px solid #000;border-bottom:3px double #000;padding:3px 0 2px}
.signs{margin-top:auto;padding-top:28px;display:grid;grid-template-columns:repeat(3,1fr);gap:18px;text-align:center;font-size:12.5px;line-height:1.7;page-break-inside:avoid}
.signs .space{height:16mm;border-bottom:1px dotted #555;margin:0 10px 6px}
.signs .blank{display:inline-block;min-width:38mm}
.signs .role{font-weight:600}.signs .date{color:#444}
.foot{margin-top:14px;padding-top:6px;border-top:1px solid #bbb;display:flex;justify-content:space-between;font-size:10.5px;color:#666}
@media print{body{background:#fff}.page{margin:0;width:auto}}
</style></head>
<body><div class="page">
<div class="top">
  <div class="brand"><img src="${location.origin}/main_logo_silmin.jpg" alt="">
    <div class="company"><b>บริษัท ซิลมีน โมบาย จำกัด</b><br>เลขประจำตัวผู้เสียภาษี 0955562000701</div></div>
  <div class="meta">พิมพ์เมื่อ ${esc(printedAt)}${printedBy ? `<br>ผู้พิมพ์ ${esc(printedBy)}` : ''}</div>
</div>
<div class="title">
  <h1>งบกำไรขาดทุน</h1><div class="en">STATEMENT OF PROFIT OR LOSS</div>
  <div class="period">สำหรับงวดตั้งแต่วันที่ ${esc(thDate(start))} ถึงวันที่ ${esc(thDate(end))}</div>
  <div class="branch">สาขา: ${esc(lastBranch)}</div>
</div>
<table><thead><tr><th>รายการ</th><th class="r">จำนวนเงิน (บาท)</th></tr></thead><tbody>${body}</tbody></table>
<div class="signs">${sign('ผู้จัดทำ', printedBy)}${sign('ผู้ตรวจสอบ')}${sign('ผู้อนุมัติ')}</div>
<div class="foot"><span>เอกสารนี้จัดทำจากระบบบัญชี บริษัท ซิลมีน โมบาย จำกัด</span><span>ยอดในวงเล็บ = ยอดติดลบ</span></div>
</div></body></html>`);
        w.document.close();
        const go = () => { w.focus(); w.print(); };
        // รอฟอนต์และโลโก้โหลดเสร็จก่อนสั่งพิมพ์ ไม่ให้หน้าแรกออกมาไม่มีโลโก้
        const img = w.document.querySelector('img');
        const imgReady = img && !img.complete ? new Promise(r => { img.onload = img.onerror = r; }) : Promise.resolve();
        const fontsReady = w.document.fonts && w.document.fonts.ready ? w.document.fonts.ready : Promise.resolve();
        Promise.all([fontsReady, imgReady]).then(() => setTimeout(go, 300));
    }

    async function exportExcel() {
        if (!lastRows) return;
        try {
            await window.ensureXlsxLoaded();
            const aoa = [['งบกำไรขาดทุน'], ['ช่วงวันที่ ' + lastRange], ['สาขา: ' + lastBranch], [], ['รายการ', 'จำนวนเงิน (บาท)'], ...lastRows];
            const ws = XLSX.utils.aoa_to_sheet(aoa);
            ws['!cols'] = [{ wch: 48 }, { wch: 18 }];
            const wb = XLSX.utils.book_new();
            XLSX.utils.book_append_sheet(wb, ws, 'งบกำไรขาดทุน');
            XLSX.writeFile(wb, `งบกำไรขาดทุน_${fileStamp()}.xlsx`);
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
        const branchSel = $('pnl-branch');
        const branch = branchSel?.value || 'ALL';
        lastBranch = branchSel?.selectedOptions[0]?.textContent || 'ทุกสาขา';
        const q = new URLSearchParams({ startDate: start, endDate: end });
        if (branch !== 'ALL') q.set('branch_id', branch);
        try {
            const res = await authFetch(`${API_BASE_URL}/acct/pnl-report?${q}`);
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
            // ปุ่มส่งออก → เมนูเลือก Excel / PDF
            const expBtn = $('btn-pnl-export'), expMenu = $('menu-pnl-export');
            const setExpMenu = (open) => { expMenu?.classList.toggle('hidden', !open); expBtn?.setAttribute('aria-expanded', open); };
            expBtn?.addEventListener('click', (e) => { e.stopPropagation(); setExpMenu(expMenu.classList.contains('hidden')); });
            document.addEventListener('click', () => setExpMenu(false));
            expMenu?.querySelectorAll('[data-pnl-export]').forEach(b => b.addEventListener('click', () => {
                setExpMenu(false);
                if (b.dataset.pnlExport === 'pdf') exportPdf(); else exportExcel();
            }));
            $('pnl-branch')?.addEventListener('change', load);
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
        loadBranches();
        load();
    }

    window.initPnlReport = initPnlReport;
})();
