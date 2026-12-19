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

    const COLS = 2;
    const stateRow = (msg, cls = 'text-ink/50 italic') => `<tr><td colspan="${COLS}" class="px-4 py-8 text-center ${cls}">${msg}</td></tr>`;

    function skeleton() {
        const body = $('pnl-body');
        if (!body) return;
        const cell = '<td class="px-4 py-3"><div class="h-4 rounded bg-skeleton animate-pulse"></div></td>';
        body.innerHTML = Array.from({ length: 5 }, () => `<tr>${cell.repeat(COLS)}</tr>`).join('');
    }

    const card = (title, value, colorClass) => `
        <div class="elev-field bg-field rounded-xl p-4">
            <p class="text-xs text-ink/70">${esc(title)}</p>
            <p class="text-2xl font-semibold font-mono mt-1 ${colorClass}">${money(value)}</p>
        </div>`;

    function render(data) {
        const s = data.summary || {};
        const lines = data.reportLines || [];
        const revenueLines = lines.filter(l => l.section === 'revenue');
        const expenseLines = lines.filter(l => l.section === 'expense');
        const net = Number(s.netProfit || 0);

        $('pnl-cards').innerHTML =
            card('รายได้รวม', s.totalRevenue, 'text-green-400') +
            card('ค่าใช้จ่ายรวม', s.totalExpense, 'text-red-400') +
            card('กำไร(ขาดทุน)สุทธิ', net, net >= 0 ? 'text-green-400' : 'text-red-400');

        const row = (label, amount, opts = {}) => `<tr class="${opts.total ? 'bg-field/40' : ''}">
            <td class="px-4 py-2.5 ${opts.indent ? 'pl-10 text-ink/80' : 'text-ink'} ${opts.bold ? 'font-semibold' : ''}">${esc(label)}</td>
            <td class="px-4 py-2.5 text-right font-mono ${opts.bold ? 'font-semibold' : ''} ${opts.cls || 'text-ink'}">${money(amount)}</td></tr>`;
        const head = (label) => `<tr><td colspan="${COLS}" class="px-4 pt-5 pb-1 text-xs font-semibold text-accent-ink">${esc(label)}</td></tr>`;

        let html = head('รายได้');
        html += row('รายได้จากการขายสินค้าและบริการ', s.salesRevenue, { bold: true });
        (s.salesBreakdown || []).forEach((l) => { html += row(l.name, l.amount, { indent: true }); });
        if (Number(s.salesDiscount || 0) !== 0) html += row('หัก ส่วนลดท้ายบิล', -Number(s.salesDiscount), { indent: true, cls: 'text-red-400' });
        html += row('ค่าคอมมิชชันจากไฟแนนซ์', s.commission, { bold: true });
        revenueLines.forEach(l => {
            const label = l.account_code ? `${l.account_code} ${l.display_name}` : l.display_name;
            html += row(label, l.amount, { indent: !l.is_bold, bold: l.is_bold });
        });
        html += row('รวมรายได้', s.totalRevenue, { bold: true, total: true, cls: 'text-green-400' });

        html += head('ค่าใช้จ่าย');
        if (!expenseLines.length) html += stateRow('ไม่มีค่าใช้จ่ายในช่วงนี้');
        expenseLines.forEach(l => {
            const label = l.account_code ? `${l.account_code} ${l.display_name}` : l.display_name;
            html += row(label, l.amount, { indent: !l.is_bold, bold: l.is_bold });
        });
        html += row('รวมค่าใช้จ่าย', s.totalExpense, { bold: true, total: true, cls: 'text-red-400' });
        html += row('กำไร(ขาดทุน)สุทธิ', net, { bold: true, total: true, cls: net >= 0 ? 'text-green-400' : 'text-red-400' });
        $('pnl-body').innerHTML = html;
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
        try {
            const res = await authFetch(`${API_BASE_URL}/acct/pnl-report?startDate=${start}&endDate=${end}`);
            const data = await res.json();
            if (!data.success) throw new Error(data.message || 'โหลดงบกำไรขาดทุนไม่สำเร็จ');
            render(data);
        } catch (err) {
            $('pnl-cards').innerHTML = '';
            $('pnl-body').innerHTML = stateRow(esc(err.message), 'text-red-400');
        } finally {
            loading = false;
            if (btn) btn.disabled = false;
        }
    }

    function initPnlReport() {
        if (!bound && $('btn-pnl-load')) {
            bound = true;
            $('btn-pnl-load').addEventListener('click', load);
        }
        const now = new Date();
        if (!$('pnl-start').value) $('pnl-start').value = ymd(new Date(now.getFullYear(), now.getMonth(), 1));
        if (!$('pnl-end').value) $('pnl-end').value = ymd(now);
        load();
    }

    window.initPnlReport = initPnlReport;
})();
