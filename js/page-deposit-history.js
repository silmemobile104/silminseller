// ประวัติการมัดจำ — ใบมัดจำแต่ละใบจบอย่างไร และใช้ในบิลขายใบไหนเท่าไร (อ่านอย่างเดียว ไม่แก้ข้อมูลใดๆ)
// โหลดแบบ dynamic เฉพาะตอนเปิดหน้า "ประวัติการมัดจำ" ครั้งแรก (ดู switchView case 'deposit-history' ใน script.js)
// ข้อมูลจาก GET /api/deposits/history · พึ่งพา window.authFetch, window.showToast, API_BASE_URL (global จาก script.js)
(function () {
    const PAGE_SIZE = 100;

    let dhBound = false;
    let dhBranchesLoaded = false;
    let dhRows = [];
    let dhShown = 0;
    let dhTruncated = false;

    const $ = (id) => document.getElementById(id);
    const esc = (s) => String(s == null ? '' : s)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    // เงินแบบสั้น: ไม่ใส่ .00 ถ้าเป็นจำนวนเต็ม (อ่านง่ายกว่า) · ส่งออกไฟล์ยังใช้ค่าตัวเลขเต็มเหมือนเดิม
    const money = (n) => '฿' + Number(n || 0).toLocaleString('th-TH', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
    const fmtDate = (v) => (v ? new Date(v).toLocaleDateString('th-TH') : '-');
    const fmtDateTime = (v) => (v ? new Date(v).toLocaleString('th-TH', { dateStyle: 'short', timeStyle: 'short' }) + ' น.' : '-');

    const stateRow = (message, extra = '') =>
        `<div class="dh-state ${extra}" role="row"><span role="cell">${message}</span></div>`;

    // แคปซูลผลลัพธ์: ใช้คลาสกลาง st-pill (ok เขียว · warn เหลือง · danger แดง · muted เทา)
    const OUTCOME_TONE = {
        'รับเครื่อง': 'ok',
        'เปลี่ยนเป็นอุปกรณ์เสริม': 'ok',
        'ยึดมัดจำ': 'warn',
        'ยกเลิก (คืนเงิน)': 'danger',
        'ยกเลิก (ไม่คืนเงิน)': 'muted',
        'รอดำเนินการ': 'muted',
        'สำเร็จ (ไม่พบบิลขาย)': 'muted'
    };
    const outcomeBadge = (outcome) =>
        `<span class="st-pill st-pill--${OUTCOME_TONE[outcome] || 'muted'}"><i class="st-dot"></i>${esc(outcome)}</span>`;

    async function loadBranches() {
        if (dhBranchesLoaded) return;
        try {
            const res = await authFetch(`${API_BASE_URL}/branches`);
            const data = await res.json();
            const sel = $('dh-branch');
            if (data.success && sel) {
                sel.innerHTML = '<option value="ALL">ทุกสาขา</option>' + (data.data || [])
                    .map(b => `<option value="${esc(b._id)}">${esc(b.name)}</option>`).join('');
                dhBranchesLoaded = true;
            }
        } catch (e) { /* ใช้ตัวเลือก "ทุกสาขา" ต่อไป */ }
    }

    // โหมดดูตัวอย่าง: ใส่ ?mock=1 ใน URL จะโหลดข้อมูลจำลอง (ไม่แตะฐานข้อมูล) — ดู js/dev-dashboard-mock.js
    function dhEnsureMock() {
        if (!/[?&]mock=1\b/.test(location.search) || window.__dashMockInstalled) return Promise.resolve();
        return new Promise((resolve) => {
            const sc = document.createElement('script');
            sc.src = 'js/dev-dashboard-mock.js?v=' + Date.now();
            sc.onload = sc.onerror = () => resolve();
            document.head.appendChild(sc);
        });
    }

    function params() {
        const p = new URLSearchParams();
        const set = (k, v) => { if (v) p.set(k, v); };
        set('search', ($('dh-search')?.value || '').trim());
        set('startDate', $('dh-start')?.value);
        set('endDate', $('dh-end')?.value);
        const branch = $('dh-branch')?.value;
        if (branch && branch !== 'ALL') p.set('branch_id', branch);
        const outcome = $('dh-outcome')?.value;
        if (outcome && outcome !== 'ALL') p.set('outcome', outcome);
        p.set('scope', $('dh-scope')?.value === 'all' ? 'all' : 'closed');
        return p;
    }

    function renderSummary(s) {
        const set = (id, v) => { const el = $(id); if (el) el.textContent = money(v); };
        set('dh-sum-received', s.received);
        set('dh-sum-applied', s.applied);
        set('dh-sum-excess', s.excess);
        set('dh-sum-forfeited', s.forfeited);
        set('dh-sum-refunded', s.refunded);
    }

    function rowHtml(r) {
        const applied = Number(r.applied_amount) || 0;
        const income = (Number(r.excess_amount) || 0) + (Number(r.forfeited_amount) || 0);
        const refunded = Number(r.refunded_amount) || 0;
        // บรรทัดแยกยอด: แสดงเฉพาะส่วนที่มีค่า
        const parts = [];
        if (applied > 0) parts.push(`หักในบิล ${money(applied)}`);
        if (income > 0) parts.push(`เป็นรายได้ ${money(income)}`);
        if (refunded > 0) parts.push(`คืนเงิน ${money(refunded)}`);

        const bill = r.bill_number
            ? `<p class="dh-sub">บิล <b>${esc(r.bill_number)}</b>${r.bill_cancelled ? ' · <span class="dh-warn">บิลถูกยกเลิกแล้ว</span>' : ''}</p>`
            : '';
        const reason = r.reason ? `<p class="dh-sub dh-trunc" title="${esc(r.reason)}">เหตุผล: ${esc(r.reason)}</p>` : '';
        const closed = r.closed_at
            ? `<p class="dh-main-sm">${fmtDateTime(r.closed_at)}</p><p class="dh-sub">${esc(r.closed_by_name || '-')}</p>`
            : `<p class="dh-sub">รับมัดจำโดย ${esc(r.created_by_name || '-')}</p>`;
        const phone = r.customer_phone ? ` <span class="dh-phone">${esc(r.customer_phone)}</span>` : '';

        return `<div class="dh-grid dh-row" role="row">
            <div role="cell" class="dh-c-no">
                <p class="dh-main">${esc(r.deposit_number)}</p>
                <p class="dh-sub">รับ ${fmtDate(r.created_at)}${r.branch_name ? ' · ' + esc(r.branch_name) : ''}</p>
            </div>
            <div role="cell" class="dh-c-cust">
                <p class="dh-main">${esc(r.customer_name)}${phone}</p>
                <p class="dh-sub dh-trunc">${esc(r.product_name)}</p>
            </div>
            <div role="cell" class="dh-c-out">${outcomeBadge(r.outcome)}${bill}${reason}</div>
            <div role="cell" class="dh-c-amt dh-right">
                <p class="dh-amount">${money(r.deposit_amount)}</p>
                ${parts.length ? `<p class="dh-sub">${parts.join(' · ')}</p>` : ''}
            </div>
            <div role="cell" class="dh-c-end dh-right">${closed}</div>
        </div>`;
    }

    function updateCount() {
        const count = $('dh-result-count');
        if (!count) return;
        count.textContent = `แสดง ${Math.min(dhShown, dhRows.length).toLocaleString('th-TH')} จาก ${dhRows.length.toLocaleString('th-TH')} ใบ`
            + (dhTruncated ? ' (สูงสุด 1,000 ใบล่าสุด — จำกัดช่วงวันที่เพื่อดูใบอื่น)' : '');
    }

    function renderRows() {
        const body = $('dh-table-body');
        if (!body) return;
        if (!dhRows.length) {
            body.innerHTML = stateRow('ยังไม่มีข้อมูลในช่วงที่เลือก');
            $('dh-more-wrap')?.classList.add('hidden');
            return;
        }
        body.innerHTML = dhRows.slice(0, dhShown).map(rowHtml).join('');
        $('dh-more-wrap')?.classList.toggle('hidden', dhShown >= dhRows.length);
    }

    async function loadDepositHistory() {
        const body = $('dh-table-body');
        const count = $('dh-result-count');
        if (body) body.innerHTML = stateRow('กำลังโหลดข้อมูล...');
        if (count) count.textContent = '';
        try {
            await dhEnsureMock();
            const res = await authFetch(`${API_BASE_URL}/deposits/history?${params()}`);
            const data = await res.json();
            if (!data.success) throw new Error(data.message || 'โหลดประวัติการมัดจำไม่สำเร็จ');
            dhRows = data.data || [];
            dhShown = Math.min(PAGE_SIZE, dhRows.length);
            dhTruncated = !!data.truncated;
            renderSummary(data.summary || {});
            renderRows();
            updateCount();
        } catch (e) {
            dhRows = [];
            renderSummary({});
            if (body) body.innerHTML = stateRow(`โหลดประวัติการมัดจำไม่สำเร็จ: ${esc(e.message)}`, 'dh-state--err');
            $('dh-more-wrap')?.classList.add('hidden');
        }
    }

    function initDepositHistory() {
        if (!dhBound) {
            dhBound = true; // HTML ถูกแทรกครั้งเดียว แต่ init ถูกเรียกทุกครั้งที่เข้าหน้า
            $('btn-dh-load')?.addEventListener('click', loadDepositHistory);
            $('btn-dh-refresh')?.addEventListener('click', loadDepositHistory);
            // ส่งออกทุกใบที่โหลดมา (ไม่ใช่แค่ที่เลื่อนแสดงอยู่) ตามตัวกรองปัจจุบัน
            window.bindExportMenu('dh-export-wrap', (format) => window.exportTableData(format, {
                title: 'ประวัติการมัดจำ',
                sheetName: 'ประวัติการมัดจำ',
                header: ['เลขที่ใบมัดจำ', 'วันที่รับมัดจำ', 'สาขา', 'ลูกค้า', 'เบอร์โทร', 'สินค้าที่จอง', 'ยอดมัดจำ', 'ผลลัพธ์', 'เหตุผล', 'บิลขายที่ใช้มัดจำ', 'หักในบิล', 'เป็นรายได้', 'คืนเงิน', 'วันที่จบ', 'ผู้ทำรายการ'],
                numCols: [6, 10, 11, 12],
                rows: dhRows.map(r => [
                    r.deposit_number || '', fmtDate(r.created_at), r.branch_name || '', r.customer_name || '', r.customer_phone || '',
                    r.product_name || '', Number(r.deposit_amount) || 0, r.outcome || '', r.reason || '',
                    r.bill_number ? r.bill_number + (r.bill_cancelled ? ' (บิลถูกยกเลิก)' : '') : '',
                    Number(r.applied_amount) || 0, (Number(r.excess_amount) || 0) + (Number(r.forfeited_amount) || 0),
                    Number(r.refunded_amount) || 0, r.closed_at ? fmtDateTime(r.closed_at) : '', (r.closed_at ? r.closed_by_name : r.created_by_name) || ''
                ])
            }));
            $('dh-search')?.addEventListener('keydown', (e) => { if (e.key === 'Enter') loadDepositHistory(); });
            $('btn-dh-more')?.addEventListener('click', () => {
                dhShown = Math.min(dhShown + PAGE_SIZE, dhRows.length);
                renderRows();
                updateCount();
            });
        }
        dhEnsureMock().then(loadBranches);
        return loadDepositHistory();
    }

    window.initDepositHistory = initDepositHistory;
})();
