// หน้า "รายการบัญชี" (#account-items) — ยอดเข้า/ออกต่อรายการ + สถานะการเชื่อม + รหัสบัญชีที่เชื่อม
// ข้อมูลจาก GET /acct/account-item-summary (คำนวณชุดเดียวกับหน้า #account-summary) · ผลตรวจเทียบสองหน้าอยู่ใน data.check
// พึ่งพา window.authFetch, API_BASE_URL (global จาก script.js)
(function () {
    function escapeHtml(str) {
        if (str === null || str === undefined) return '';
        return String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    }
    const money = (n) => Number(n || 0).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

    // สถานะการเชื่อม (key มาจาก buildItemView ใน utils/accountEntries.js)
    const STATUS = {
        linked: { label: 'เชื่อมสำเร็จ', cls: 'text-state-ok', icon: 'fa-circle-check' },
        multi: { label: 'เชื่อมหลายรหัส', cls: 'text-state-danger', icon: 'fa-triangle-exclamation' },
        unlinked: { label: 'ยังไม่เชื่อม (มียอดค้าง)', cls: 'text-state-danger', icon: 'fa-circle-xmark' },
        direct: { label: 'ลงรหัสตามเอกสาร', cls: 'text-state-ok', icon: 'fa-circle-check' },
        unlinked_empty: { label: 'ยังไม่เชื่อม (ยังไม่มียอด)', cls: 'text-body-muted', icon: 'fa-circle-minus' }
    };

    let _data = null;
    const _open = new Set(); // key ของรายการที่กดดูคำอธิบายไว้ (คงสถานะเมื่อวาดตารางใหม่)
    let _branchesLoaded = false;

    function params() {
        const p = new URLSearchParams();
        const s = document.getElementById('acct-items-start')?.value;
        const e = document.getElementById('acct-items-end')?.value;
        const b = document.getElementById('acct-items-branch')?.value;
        if (s) p.set('startDate', s);
        if (e) p.set('endDate', e);
        if (b && b !== 'ALL') p.set('branch_id', b);
        return p;
    }

    async function loadBranches() {
        if (_branchesLoaded) return;
        try {
            const res = await authFetch(`${API_BASE_URL}/branches`);
            const data = await res.json();
            const sel = document.getElementById('acct-items-branch');
            if (data.success && sel) {
                sel.innerHTML = '<option value="ALL">ทุกสาขา</option>' + (data.data || [])
                    .map(b => `<option value="${escapeHtml(b._id)}">${escapeHtml(b.name)}</option>`).join('') +
                    '<option value="NONE">ไม่ระบุสาขา</option>';
                _branchesLoaded = true;
            }
        } catch (e) { /* ใช้ตัวเลือก "ทุกสาขา" ต่อไป */ }
    }

    // แถบผลตรวจเทียบกับหน้า "ยอดเข้า-ออกต่อรหัสบัญชี" — สไตล์ iOS: การ์ดมุมมน ไอคอนในวงกลม ไม่มีกรอบเส้น
    function renderCheck(check) {
        const box = document.getElementById('acct-items-check');
        if (!box) return;
        if (!check) { box.innerHTML = ''; return; }
        if (check.ok) {
            box.innerHTML = `
                <div class="flex items-start gap-3 rounded-2xl bg-state-ok/10 ring-1 ring-state-ok/30 px-4 py-3.5">
                    <span class="shrink-0 w-8 h-8 rounded-full bg-state-ok/20 flex items-center justify-center"><i class="fa-solid fa-circle-check text-state-ok"></i></span>
                    <div class="min-w-0">
                        <p class="text-base font-semibold text-ink">ตรงกับหน้า "ยอดเข้า-ออกต่อรหัสบัญชี" ทุกรหัส</p>
                        <p class="text-sm text-ink/70 mt-0.5">ตรวจเทียบแล้ว ${Number(check.accounts_checked).toLocaleString('th-TH')} รหัสบัญชี ทุกช่อง (เข้า/ออก/ค้างรับ/ค้างจ่าย) และยอดที่ยังไม่เชื่อมรหัส</p>
                    </div>
                </div>`;
            return;
        }
        const flowName = { in: 'เข้า', out: 'ออก', receivable: 'ค้างรับ', payable: 'ค้างจ่าย', all: 'รวม' };
        const rows = check.mismatches.map(m =>
            `<li>${escapeHtml(m.account_code)} ${escapeHtml(m.account_name)} · ${flowName[m.flow] || m.flow}: หน้านี้ ${money(m.by_item)} ≠ หน้ารหัสบัญชี ${money(m.by_account)}</li>`).join('');
        box.innerHTML = `
            <div class="flex items-start gap-3 rounded-2xl bg-state-danger/15 ring-1 ring-state-danger/50 px-4 py-3.5">
                <span class="shrink-0 w-8 h-8 rounded-full bg-state-danger/20 flex items-center justify-center"><i class="fa-solid fa-triangle-exclamation text-state-danger"></i></span>
                <div class="min-w-0">
                    <p class="text-base font-semibold text-ink">ยอดในหน้านี้ไม่ตรงกับหน้า "ยอดเข้า-ออกต่อรหัสบัญชี"</p>
                    <p class="text-sm text-ink/70 mt-0.5">กรุณาแจ้งผู้ดูแลระบบ</p>
                    <ul class="list-disc pl-5 mt-2 text-sm text-ink/80 space-y-0.5">${rows}</ul>
                </div>
            </div>`;
    }

    function filteredItems() {
        const mode = document.getElementById('acct-items-status')?.value || '';
        let list = _data.by_item;
        if (mode === 'linked') list = list.filter(i => i.status === 'linked' || i.status === 'direct');
        else if (mode === 'problem') list = list.filter(i => i.status === 'unlinked' || i.status === 'unlinked_empty' || i.status === 'multi');
        else if (mode === 'has_amount') list = list.filter(i => i.count > 0);
        return list;
    }

    // สไตล์ iOS (เหมือนหน้า #pnl-report): การ์ดสรุป · กลุ่มรายการมุมมน (inset grouped) · เส้นคั่นบาง · ตัวเลขชิดขวา
    const stateBox = (msg, cls = 'text-body-muted') => `<div class="bg-field rounded-2xl px-4 py-8 text-center text-sm ${cls}">${msg}</div>`;

    function skeleton(root) {
        const rows = Array.from({ length: 6 }, () => '<div class="px-4 py-4"><div class="h-4 w-2/3 rounded bg-skeleton animate-pulse"></div></div>').join('');
        root.innerHTML = `<div class="bg-field rounded-2xl overflow-hidden divide-y divide-skeleton/50">${rows}</div>`;
    }

    // ป้ายสถานะการเชื่อม: แคปซูลสีอ่อน + ไอคอน
    const STATUS_PILL = {
        linked: 'bg-state-ok/15 text-state-ok',
        direct: 'bg-state-ok/15 text-state-ok',
        multi: 'bg-state-danger/15 text-state-danger',
        unlinked: 'bg-state-danger/15 text-state-danger',
        unlinked_empty: 'bg-panel/70 text-body-muted'
    };

    const summaryCard = (title, value, cls = 'text-ink') => `
        <div class="bg-field rounded-2xl p-4">
            <p class="text-sm text-body-muted">${title}</p>
            <p class="text-3xl font-semibold tracking-tight font-mono mt-1 ${cls}">${Number(value).toLocaleString('th-TH')}</p>
        </div>`;

    function render() {
        const root = document.getElementById('acct-items-root');
        if (!root || !_data) return;
        const all = _data.by_item;
        const list = filteredItems();
        const showPending = all.some(i => i.receivable !== 0 || i.payable !== 0);

        // คอลัมน์บนจอกว้าง: ชื่อ | เข้า | ออก | [ค้างรับ | ค้างจ่าย] | จำนวน | สถานะ | รหัสบัญชี
        const num = 'minmax(5.5rem, .8fr)';
        const cols = showPending
            ? `minmax(0, 2.2fr) ${num} ${num} ${num} ${num} minmax(3.5rem, .5fr) minmax(9.5rem, 1.1fr) minmax(0, 1.8fr)`
            : `minmax(0, 2.2fr) ${num} ${num} minmax(3.5rem, .5fr) minmax(9.5rem, 1.1fr) minmax(0, 1.8fr)`;

        const summary = {
            total: all.length,
            ok: all.filter(i => i.status === 'linked' || i.status === 'direct').length,
            bad: all.filter(i => i.status === 'unlinked' || i.status === 'multi').length,
            empty: all.filter(i => i.status === 'unlinked_empty').length
        };

        // ตัวเลขหนึ่งช่อง: จอเล็กมีป้ายชื่อกำกับ จอกว้างใช้หัวคอลัมน์ด้านบนแทน
        const numCell = (label, v, cls, extra = '') => `<div class="aci-num ${extra} rounded-xl bg-panel/40 lg:bg-transparent px-3 py-2 lg:p-0 lg:text-right">
                <span class="block lg:hidden text-xs text-body-muted">${label}</span>
                <span class="block font-mono text-base ${v ? cls : 'text-ink/40'}">${v ? money(v) : '-'}</span></div>`;

        const groups = (_data.item_groups || []).map(g => ({ g, rows: list.filter(i => i.group === g) })).filter(x => x.rows.length);
        // หัวคอลัมน์ลอยค้างติดขอบล่างของ navbar เมื่อเลื่อนรายการ (เฉพาะจอกว้างที่แสดงเป็นคอลัมน์)
        // lg:-top-8 ชดเชย padding 2rem ของ #main-content ที่จอ lg ไม่งั้นจะเหลือช่องว่างใต้ navbar
        const header = `<div class="hidden lg:block sticky lg:-top-8 z-20 bg-canvas/90 backdrop-blur-xl py-2.5 -mx-1 px-1"><div class="aci-row px-4 text-xs font-semibold text-body-muted" style="--aci-cols:${cols}">
                <span>รายการ</span><span class="text-right">เข้า (บาท)</span><span class="text-right">ออก (บาท)</span>
                ${showPending ? '<span class="text-right">ค้างรับ</span><span class="text-right">ค้างจ่าย</span>' : ''}
                <span class="text-right">จำนวนยอด</span><span>สถานะการเชื่อม</span><span>เชื่อมกับรหัสบัญชี</span></div></div>`;

        const body = groups.map(({ g, rows }) => `<section>
            <h4 class="px-4 pb-1.5 text-sm font-semibold text-accent-ink">${escapeHtml(g)} <span class="font-normal text-body-muted">· ${rows.length} รายการ</span></h4>
            <div class="bg-field rounded-2xl overflow-hidden divide-y divide-skeleton/50">
            ${rows.map(i => {
                const st = STATUS[i.status] || STATUS.unlinked_empty;
                const accs = i.accounts.length
                    ? i.accounts.map(a => `<span class="inline-block rounded-full bg-panel/70 px-3 py-1 text-xs text-ink mr-1 mb-1" title="${a.direct ? 'เอกสารระบุรหัสนี้เอง' : 'เชื่อมที่ฟอร์มรหัสบัญชี'}">${escapeHtml(a.account_code)} ${escapeHtml(a.account_name)}${a.direct ? ' · ตามเอกสาร' : ''}</span>`).join('')
                    : '<span class="text-xs text-ink/50">—</span>';
                const isOpen = _open.has(i.key);
                const descId = 'acct-item-desc-' + String(i.key).replace(/[^a-zA-Z0-9_-]/g, '_');
                const hasResult = !!(i.result && String(i.result).trim());
                const hasDesc = !!(i.description && String(i.description).trim()) || hasResult;
                return `<div class="aci-row px-4 py-3.5 hover:bg-panel/50 transition-colors" style="--aci-cols:${cols}">
                    <div class="aci-name min-w-0">
                        <div class="flex items-start gap-2">
                            <span class="text-base text-ink font-medium">${escapeHtml(i.name)}</span>
                            ${hasDesc ? `<button type="button" data-item-help="${escapeHtml(i.key)}" aria-expanded="${isOpen}" aria-controls="${descId}" aria-label="ดูคำอธิบายของ ${escapeHtml(i.name)}" title="ดูคำอธิบาย"
                                class="shrink-0 mt-0.5 w-5 h-5 rounded-full border border-hairline text-xs leading-none font-bold flex items-center justify-center cursor-pointer transition-colors active:scale-95 ${isOpen ? 'bg-primary text-on-primary border-transparent' : 'text-ink/70 hover:text-ink hover:bg-panel'}">?</button>` : ''}
                        </div>
                        ${hasDesc ? `<div id="${descId}" class="${isOpen ? '' : 'hidden'} text-sm text-body-muted mt-1.5">${escapeHtml(i.description || '')}${hasResult ? `<p class="mt-1 text-ink"><span class="font-semibold">ผลลัพธ์:</span> ${escapeHtml(i.result)}</p>` : ''}</div>` : ''}
                    </div>
                    ${numCell('เข้า', i.in, 'text-state-ok')}
                    ${numCell('ออก', i.out, 'text-state-danger')}
                    ${showPending ? numCell('ค้างรับ', i.receivable, 'text-ink') + numCell('ค้างจ่าย', i.payable, 'text-ink') : ''}
                    <div class="aci-num rounded-xl bg-panel/40 lg:bg-transparent px-3 py-2 lg:p-0 lg:text-right">
                        <span class="block lg:hidden text-xs text-body-muted">จำนวนยอด</span>
                        <span class="block font-mono text-base ${i.count ? 'text-ink/80' : 'text-ink/40'}">${i.count ? i.count.toLocaleString('th-TH') : '-'}</span></div>
                    <div class="aci-status"><span class="inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-sm font-medium whitespace-nowrap ${STATUS_PILL[i.status] || STATUS_PILL.unlinked_empty}"><i class="fa-solid ${st.icon}"></i>${st.label}</span></div>
                    <div class="aci-accounts">${accs}</div>
                </div>`;
            }).join('')}
            </div></section>`).join('');

        root.innerHTML = `
            <div class="grid grid-cols-2 lg:grid-cols-4 gap-3">
                ${summaryCard('รายการทั้งหมด', summary.total)}
                ${summaryCard('เชื่อมแล้ว', summary.ok, 'text-state-ok')}
                ${summaryCard('มีปัญหา', summary.bad, summary.bad ? 'text-state-danger' : 'text-ink')}
                ${summaryCard('ยังไม่เชื่อม (ยังไม่มียอด)', summary.empty, 'text-body-muted')}
            </div>
            ${list.length !== all.length ? `<p class="text-sm text-body-muted px-1">กำลังแสดง ${list.length} รายการตามตัวกรอง</p>` : ''}
            ${body ? header + body : stateBox('ไม่มีรายการตามตัวกรอง')}
            <p class="text-sm text-body-muted px-1">รายการรับสินค้าเข้า (รับตาม PO / รับโดยไม่ผ่าน PO) แสดงเฉพาะมูลค่าของที่ยังไม่ได้ขาย เหมือนหน้ายอดเข้า-ออกต่อรหัสบัญชี · "ลงรหัสตามเอกสาร" = เอกสารเลือกรหัสบัญชีเอง (เช่น รายได้/รายจ่ายอื่นๆ)</p>`;
    }

    async function load() {
        const root = document.getElementById('acct-items-root');
        if (!root) return;
        skeleton(root);
        renderCheck(null);
        try {
            const res = await authFetch(`${API_BASE_URL}/acct/account-item-summary?${params()}`);
            const data = await res.json();
            if (!data.success) throw new Error(data.message || 'โหลดยอดไม่สำเร็จ');
            _data = data;
            renderCheck(data.check);
            render();
        } catch (e) {
            root.innerHTML = stateBox(`โหลดยอดไม่สำเร็จ: ${escapeHtml(e.message)}`, 'text-state-danger');
        }
    }

    window.initAccountItems = async function () {
        const btn = document.getElementById('btn-acct-items-load');
        if (btn && !btn.dataset.bound) { btn.dataset.bound = '1'; btn.addEventListener('click', load); }
        const st = document.getElementById('acct-items-status');
        if (st && !st.dataset.bound) { st.dataset.bound = '1'; st.addEventListener('change', () => { if (_data) render(); }); }
        const root = document.getElementById('acct-items-root');
        if (root && !root.dataset.helpBound) {
            root.dataset.helpBound = '1';
            // กดปุ่ม ? สลับแสดง/ซ่อนคำอธิบายของรายการนั้น (ไม่วาดตารางใหม่ เพื่อไม่ให้หน้าเลื่อนหรือโฟกัสหลุด)
            root.addEventListener('click', (e) => {
                const btn = e.target.closest('[data-item-help]');
                if (!btn) return;
                const key = btn.dataset.itemHelp;
                const open = !_open.has(key);
                if (open) _open.add(key); else _open.delete(key);
                btn.setAttribute('aria-expanded', String(open));
                document.getElementById(btn.getAttribute('aria-controls'))?.classList.toggle('hidden', !open);
                btn.classList.toggle('bg-primary', open);
                btn.classList.toggle('text-on-primary', open);
                btn.classList.toggle('border-transparent', open);
                btn.classList.toggle('text-ink/70', !open);
                btn.classList.toggle('hover:bg-panel', !open);
            });
        }
        await loadBranches();
        await load();
    };
})();
