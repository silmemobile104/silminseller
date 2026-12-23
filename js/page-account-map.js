// หน้า "แผนผังการเชื่อม" (#account-map) — แผนผังแบบ ERD: ซ้าย = รายการบัญชี · ขวา = รหัสบัญชี · เส้น = การเชื่อม (ดูอย่างเดียว)
// ข้อมูลจาก GET /acct/account-item-summary (ชุดเดียวกับหน้า #account-items / #account-summary ไม่คำนวณยอดแยก) + GET /acct/chart-of-accounts (หมวด/กลุ่ม/ชื่อรหัส)
// กติกาที่แผนผังนี้โชว์: 1 รหัสบัญชีมีได้หลายรายการ แต่ 1 รายการมีได้แค่ 1 รหัสบัญชี (เส้นประ = รายการที่เอกสารระบุรหัสเอง)
// พึ่งพา window.authFetch, API_BASE_URL (global จาก script.js)
(function () {
    function escapeHtml(str) {
        if (str === null || str === undefined) return '';
        return String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    }
    const money = (n) => Number(n || 0).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const idOf = (v) => (v && typeof v === 'object' ? String(v._id || '') : (v ? String(v) : ''));
    const byCode = (x, y) => String(x).localeCompare(String(y), 'th', { numeric: true });

    // สถานะการเชื่อม (key มาจาก buildItemView ใน utils/accountEntries.js)
    const STATUS_LABEL = {
        linked: 'เชื่อมสำเร็จ', multi: 'เชื่อมหลายรหัส', unlinked: 'ยังไม่เชื่อม (มียอดค้าง)',
        direct: 'ลงรหัสตามเอกสาร', unlinked_empty: 'ยังไม่เชื่อม (ยังไม่มียอด)'
    };
    const STATUS_DOT = { linked: 'bg-state-ok', direct: 'bg-state-ok', multi: 'bg-state-danger', unlinked: 'bg-state-danger', unlinked_empty: 'bg-skeleton' };

    let _data = null;           // ผลจาก /acct/account-item-summary
    let _chart = null;          // ผลจาก /acct/chart-of-accounts
    let _edges = [];            // [{ from:'i:key', to:'a:id', direct }]
    let _headerOf = new Map();  // node ที่ซ่อนเพราะพับกลุ่ม -> key ของหัวกลุ่มที่พับอยู่ (เส้นไปต่อที่หัวกลุ่มแทน)
    let _items = [];            // รายการที่แสดง (หลังกรองค้นหา)
    let _accounts = [];         // รหัสที่แสดง
    let _accById = new Map();
    const _collapsed = new Set();
    let _pin = null;            // node ที่กดล็อกไว้
    let _hover = null;          // node ที่ชี้อยู่
    let _branchesLoaded = false;
    let _drawQueued = false;

    const $ = (id) => document.getElementById(id);

    function params() {
        const p = new URLSearchParams();
        const s = $('acct-map-start')?.value;
        const e = $('acct-map-end')?.value;
        const b = $('acct-map-branch')?.value;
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
            const sel = $('acct-map-branch');
            if (data.success && sel) {
                sel.innerHTML = '<option value="ALL">ทุกสาขา</option>' + (data.data || [])
                    .map(b => `<option value="${escapeHtml(b._id)}">${escapeHtml(b.name)}</option>`).join('') +
                    '<option value="NONE">ไม่ระบุสาขา</option>';
                _branchesLoaded = true;
            }
        } catch (e) { /* ใช้ตัวเลือก "ทุกสาขา" ต่อไป */ }
    }

    // แถบผลตรวจเทียบกับหน้า "ยอดเข้า-ออกต่อรหัสบัญชี" (ใช้ผลเดียวกับหน้ารายการบัญชี)
    function renderCheck(check) {
        const box = $('acct-map-check');
        if (!box) return;
        if (!check) { box.innerHTML = ''; return; }
        if (check.ok) {
            box.innerHTML = `
                <div class="flex items-start gap-3 rounded-2xl bg-state-ok/10 ring-1 ring-state-ok/30 px-4 py-3.5">
                    <span class="shrink-0 w-8 h-8 rounded-full bg-state-ok/20 flex items-center justify-center"><i class="fa-solid fa-circle-check text-state-ok"></i></span>
                    <div class="min-w-0">
                        <p class="text-base font-semibold text-ink">ตัวเลขในแผนผังตรงกับหน้า "ยอดเข้า-ออกต่อรหัสบัญชี" ทุกรหัส</p>
                        <p class="text-sm text-ink/70 mt-0.5">ตรวจเทียบแล้ว ${Number(check.accounts_checked).toLocaleString('th-TH')} รหัสบัญชี ทุกช่อง (เข้า/ออก/ค้างรับ/ค้างจ่าย)</p>
                    </div>
                </div>`;
            return;
        }
        const flowName = { in: 'เข้า', out: 'ออก', receivable: 'ค้างรับ', payable: 'ค้างจ่าย', all: 'รวม' };
        const rows = (check.mismatches || []).map(m =>
            `<li>${escapeHtml(m.account_code)} ${escapeHtml(m.account_name)} · ${flowName[m.flow] || m.flow}: ฝั่งรายการ ${money(m.by_item)} ≠ ฝั่งรหัสบัญชี ${money(m.by_account)}</li>`).join('');
        box.innerHTML = `
            <div class="flex items-start gap-3 rounded-2xl bg-state-danger/15 ring-1 ring-state-danger/50 px-4 py-3.5">
                <span class="shrink-0 w-8 h-8 rounded-full bg-state-danger/20 flex items-center justify-center"><i class="fa-solid fa-triangle-exclamation text-state-danger"></i></span>
                <div class="min-w-0">
                    <p class="text-base font-semibold text-ink">ตัวเลขในแผนผังไม่ตรงกับหน้า "ยอดเข้า-ออกต่อรหัสบัญชี"</p>
                    <p class="text-sm text-ink/70 mt-0.5">กรุณาแจ้งผู้ดูแลระบบ</p>
                    <ul class="list-disc pl-5 mt-2 text-sm text-ink/80 space-y-0.5">${rows}</ul>
                </div>
            </div>`;
    }

    const stateBox = (msg, cls = 'text-body-muted') => `<div class="bg-field rounded-2xl px-4 py-8 text-center text-sm ${cls}">${msg}</div>`;

    // ยอดในกล่อง: ช่อง "เข้า" กับ "ออก" แสดงตัวเลขเสมอ (ไม่มียอดก็เป็น 0.00 สีจาง) ส่วน ค้างรับ/ค้างจ่าย แสดงเมื่อมียอดเท่านั้น
    function amountRow(t) {
        const cell = (label, v) => {
            const n = Number(v || 0);
            return `<span class="whitespace-nowrap"><span class="text-body-muted">${label}</span> <span class="font-mono tabular-nums ${n ? 'text-ink font-semibold' : 'text-body-muted'}">${money(n)}</span></span>`;
        };
        let html = cell('เข้า', t.in) + cell('ออก', t.out);
        if (Number(t.receivable)) html += cell('ค้างรับ', t.receivable);
        if (Number(t.payable)) html += cell('ค้างจ่าย', t.payable);
        return `<span class="flex flex-wrap gap-x-4 gap-y-0.5 text-xs mt-1">${html}</span>`;
    }

    function amountText(t) {
        const parts = [];
        if (t.in) parts.push(`เข้า ${money(t.in)}`);
        if (t.out) parts.push(`ออก ${money(t.out)}`);
        if (t.receivable) parts.push(`ค้างรับ ${money(t.receivable)}`);
        if (t.payable) parts.push(`ค้างจ่าย ${money(t.payable)}`);
        return parts.length ? parts.join(' · ') : 'ยังไม่มียอด';
    }

    // ---------- สร้างโมเดลของแผนผังจากข้อมูลที่โหลดมา ----------
    // คืน { items, accounts, edges, accTotals } โดยยังไม่กรองค้นหา
    function buildModel() {
        const items = _data.by_item || [];
        const accTotals = new Map((_data.accounts || []).map(a => [String(a._id), a]));
        const edges = [];
        const edgeAccIds = new Set();
        const deletedInfo = new Map();
        items.forEach(i => (i.accounts || []).forEach(a => {
            edges.push({ from: 'i:' + i.key, to: 'a:' + a._id, direct: !!a.direct });
            edgeAccIds.add(String(a._id));
            deletedInfo.set(String(a._id), a);
        }));

        const accounts = [];
        const seen = new Set();
        (_chart.accounts || []).forEach(a => {
            const id = String(a._id);
            seen.add(id);
            accounts.push({
                id, code: a.account_code, name: a.account_name, active: a.is_active !== false,
                catId: idOf(a.category_id), catCode: (a.category_id && a.category_id.category_code) || '', catName: (a.category_id && a.category_id.category_name) || '',
                grpId: idOf(a.group_id), grpCode: (a.group_id && a.group_id.group_code) || '', grpName: (a.group_id && a.group_id.group_name) || '',
                hasEdge: edgeAccIds.has(id)
            });
        });
        // รหัสที่ถูกเชื่อมอยู่แต่ไม่อยู่ในผังแล้ว (ถูกลบ) — ยังต้องเห็นในแผนผัง
        edgeAccIds.forEach(id => {
            if (seen.has(id)) return;
            const info = deletedInfo.get(id) || {};
            accounts.push({ id, code: info.account_code || '?', name: info.account_name || '(รหัสถูกลบแล้ว)', active: false, catId: '__deleted', catCode: '~', catName: 'รหัสที่ถูกลบแล้ว', grpId: '', grpCode: '', grpName: '', hasEdge: true });
        });
        return { items, accounts, edges, accTotals };
    }

    // ---------- วาดกล่อง ----------
    const NODE_CLS = 'block w-full text-left rounded-xl bg-field px-3 py-2 transition-opacity cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-ink';

    function itemBox(i) {
        const st = i.status;
        return `<button type="button" data-node="i:${escapeHtml(i.key)}" aria-pressed="false" class="${NODE_CLS}">
            <span class="flex items-center gap-2 min-w-0">
                <span class="shrink-0 w-2.5 h-2.5 rounded-full ${STATUS_DOT[st] || 'bg-skeleton'}" aria-hidden="true"></span>
                <span class="text-sm text-ink font-medium truncate">${escapeHtml(i.name)}</span>
                <span class="sr-only">สถานะ ${escapeHtml(STATUS_LABEL[st] || st)}</span>
            </span>
            ${amountRow(i)}
        </button>`;
    }

    function accountBox(a, tot, linkedCount) {
        return `<button type="button" data-node="a:${escapeHtml(a.id)}" aria-pressed="false" class="${NODE_CLS}">
            <span class="flex items-center gap-2 min-w-0">
                <span class="shrink-0 w-2.5 h-2.5 rounded-full ${linkedCount ? 'bg-state-ok' : 'bg-skeleton'}" aria-hidden="true"></span>
                <span class="text-sm text-ink font-medium truncate"><span class="font-mono">${escapeHtml(a.code)}</span> ${escapeHtml(a.name)}</span>
                ${a.active ? '' : '<span class="shrink-0 text-[10px] px-1.5 py-0.5 rounded bg-chip/60 text-ink">ปิดใช้งาน</span>'}
                <span class="ml-auto shrink-0 text-[11px] text-body-muted">${linkedCount} รายการ</span>
            </span>
            ${amountRow(tot)}
        </button>`;
    }

    function groupHeader(key, title, count, unit) {
        const open = !_collapsed.has(key);
        return `<button type="button" data-toggle="${escapeHtml(key)}" aria-expanded="${open}"
            class="w-full flex items-center gap-2 px-3 py-2 rounded-xl bg-panel/70 text-left cursor-pointer hover:bg-panel focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-ink">
            <i class="fa-solid ${open ? 'fa-chevron-down' : 'fa-chevron-right'} text-xs text-body-muted w-3" aria-hidden="true"></i>
            <span class="text-sm font-semibold text-accent-ink">${escapeHtml(title)}</span>
            <span class="text-xs text-body-muted">· ${count} ${unit}</span>
        </button>`;
    }

    // ---------- วาดทั้งหน้า ----------
    function render() {
        const root = $('acct-map-root');
        if (!root || !_data || !_chart) return;
        const model = buildModel();
        const q = ($('acct-map-search')?.value || '').trim().toLowerCase();
        const hideEmpty = !!$('acct-map-hide-empty')?.checked;
        _edges = model.edges;

        // ค้นหา: แสดงกล่องที่ตรงคำค้น + กล่องที่เส้นต่อถึง (เช่น ค้นรหัส 41100 แล้วเห็นรายการที่เชื่อมกับรหัสนั้นด้วย)
        let visible = null;
        if (q) {
            const matched = new Set();
            model.items.forEach(i => { if ([i.name, i.key, i.description, i.group].some(s => String(s || '').toLowerCase().includes(q))) matched.add('i:' + i.key); });
            model.accounts.forEach(a => { if ([a.code, a.name].some(s => String(s || '').toLowerCase().includes(q))) matched.add('a:' + a.id); });
            visible = new Set(matched);
            model.edges.forEach(e => { if (matched.has(e.from) || matched.has(e.to)) { visible.add(e.from); visible.add(e.to); } });
        }
        _items = model.items.filter(i => !visible || visible.has('i:' + i.key));
        _accounts = model.accounts.filter(a => (!hideEmpty || a.hasEdge) && (!visible || visible.has('a:' + a.id)));
        _accById = new Map(model.accounts.map(a => [a.id, a]));
        if (_pin && !_items.some(i => 'i:' + i.key === _pin) && !_accounts.some(a => 'a:' + a.id === _pin)) _pin = null;
        _headerOf = new Map();

        const linkedCount = new Map(); // id รหัส -> จำนวนรายการที่เชื่อม (นับทุกรายการ ไม่ขึ้นกับตัวกรอง)
        model.edges.forEach(e => linkedCount.set(e.to, (linkedCount.get(e.to) || 0) + 1));

        // ฝั่งซ้าย: รายการ จัดเป็นกลุ่ม
        const groups = (_data.item_groups || []).slice();
        const leftHtml = groups.map(g => {
            const rows = _items.filter(i => i.group === g);
            if (!rows.length) return '';
            const key = 'g:' + g;
            const open = !_collapsed.has(key);
            if (!open) rows.forEach(i => _headerOf.set('i:' + i.key, key));
            return `<section class="space-y-1.5">${groupHeader(key, g, rows.length, 'รายการ')}${open ? `<div class="space-y-1.5">${rows.map(itemBox).join('')}</div>` : ''}</section>`;
        }).join('');

        // ฝั่งขวา: รหัสบัญชี จัดตามหมวด > กลุ่ม
        const cats = new Map();
        _accounts.forEach(a => {
            if (!cats.has(a.catId)) cats.set(a.catId, { id: a.catId, code: a.catCode, name: a.catName, groups: new Map() });
            const c = cats.get(a.catId);
            const gk = a.grpId || '__none';
            if (!c.groups.has(gk)) c.groups.set(gk, { code: a.grpCode || '~', name: a.grpName || 'ไม่ระบุกลุ่ม', accounts: [] });
            c.groups.get(gk).accounts.push(a);
        });
        const rightHtml = [...cats.values()].sort((x, y) => byCode(x.code, y.code)).map(c => {
            const key = 'c:' + c.id;
            const open = !_collapsed.has(key);
            const all = [...c.groups.values()].reduce((n, g) => n + g.accounts.length, 0);
            if (!open) [...c.groups.values()].forEach(g => g.accounts.forEach(a => _headerOf.set('a:' + a.id, key)));
            const body = open ? [...c.groups.values()].sort((x, y) => byCode(x.code, y.code)).map(g => `
                <div class="space-y-1.5">
                    <p class="px-1 pt-1 text-xs text-body-muted">${escapeHtml(g.name)}</p>
                    ${g.accounts.sort((x, y) => byCode(x.code, y.code)).map(a => accountBox(a, model.accTotals.get(a.id) || {}, linkedCount.get('a:' + a.id) || 0)).join('')}
                </div>`).join('') : '';
            return `<section class="space-y-1.5">${groupHeader(key, `${c.code} ${c.name}`.trim(), all, 'รหัส')}${open ? `<div class="space-y-3">${body}</div>` : ''}</section>`;
        }).join('');

        if (!leftHtml && !rightHtml) {
            root.innerHTML = stateBox(q ? 'ไม่พบรายการหรือรหัสบัญชีที่ตรงกับคำค้น' : 'ยังไม่มีข้อมูลให้แสดง');
        } else {
            root.innerHTML = `
                <div style="display:grid;grid-template-columns:minmax(0,1fr) minmax(6rem,14rem) minmax(0,1fr);align-items:start">
                    <div class="space-y-4">
                        <h4 class="px-1 text-sm font-semibold text-ink">รายการบัญชี <span class="font-normal text-body-muted">· ${_items.length} รายการ</span></h4>
                        ${leftHtml || '<p class="px-1 text-sm text-body-muted">ไม่มีรายการที่ตรงกับคำค้น</p>'}
                    </div>
                    <div aria-hidden="true"></div>
                    <div class="space-y-4">
                        <h4 class="px-1 text-sm font-semibold text-ink">รหัสบัญชี <span class="font-normal text-body-muted">· ${_accounts.length} รหัส</span></h4>
                        ${rightHtml || '<p class="px-1 text-sm text-body-muted">ไม่มีรหัสบัญชีที่ตรงกับคำค้น</p>'}
                    </div>
                </div>`;
        }
        renderInfo();
        scheduleDraw();
    }

    // ---------- เส้น (SVG) ----------
    function scheduleDraw() {
        if (_drawQueued) return;
        _drawQueued = true;
        requestAnimationFrame(() => { _drawQueued = false; drawEdges(); applyHighlight(); });
    }

    function anchorOf(node) {
        const root = $('acct-map-root');
        const el = root.querySelector(`[data-node="${node}"]`);
        if (el) return { el, id: node };
        const hk = _headerOf.get(node);
        if (hk) { const h = root.querySelector(`[data-toggle="${hk}"]`); if (h) return { el: h, id: hk }; }
        return null;
    }

    function drawEdges() {
        const canvas = $('acct-map-canvas');
        const svg = $('acct-map-svg');
        if (!canvas || !svg) return;
        const cr = canvas.getBoundingClientRect();
        if (!cr.width || !cr.height) return; // หน้ายังซ่อนอยู่ — ResizeObserver จะเรียกวาดใหม่ตอนแสดง
        svg.setAttribute('width', cr.width);
        svg.setAttribute('height', cr.height);
        svg.setAttribute('viewBox', `0 0 ${cr.width} ${cr.height}`);

        // รวมเส้นที่ปลายทั้งสองไปต่อที่หัวกลุ่มเดียวกัน (กลุ่มที่พับอยู่) ให้เหลือเส้นเดียว แต่ยังจำว่ามาจาก/ไปรายการไหนไว้ไฮไลต์
        const merged = new Map();
        _edges.forEach(e => {
            const a = anchorOf(e.from), b = anchorOf(e.to);
            if (!a || !b) return;
            const k = a.id + '>' + b.id;
            if (!merged.has(k)) merged.set(k, { a, b, froms: new Set(), tos: new Set(), direct: true });
            const m = merged.get(k);
            m.froms.add(e.from); m.tos.add(e.to);
            if (!e.direct) m.direct = false; // มีเส้นเชื่อมจริงรวมอยู่ด้วย = เส้นทึบ
        });

        let html = '';
        merged.forEach(m => {
            const ar = m.a.el.getBoundingClientRect(), br = m.b.el.getBoundingClientRect();
            const x1 = ar.right - cr.left, y1 = ar.top + ar.height / 2 - cr.top;
            const x2 = br.left - cr.left, y2 = br.top + br.height / 2 - cr.top;
            const mid = (x1 + x2) / 2;
            const dash = m.direct ? ' stroke-dasharray="5 4"' : '';
            // ปลายฝั่งรายการ = "หลายรายการ" (ตีนกา) · ปลายฝั่งรหัสบัญชี = "รหัสเดียว" (ขีดคู่)
            const foot = `M${x1 + 10} ${y1} L${x1} ${y1 - 5} M${x1 + 10} ${y1} L${x1} ${y1} M${x1 + 10} ${y1} L${x1} ${y1 + 5}`;
            const bars = `M${x2 - 7} ${y2 - 5} L${x2 - 7} ${y2 + 5} M${x2 - 11} ${y2 - 5} L${x2 - 11} ${y2 + 5}`;
            html += `<g data-edge data-from="${escapeHtml([...m.froms].join(' '))}" data-to="${escapeHtml([...m.tos].join(' '))}" class="text-body-muted" style="opacity:.4">
                <path class="edge" d="M${x1} ${y1} C${mid} ${y1}, ${mid} ${y2}, ${x2} ${y2}" fill="none" stroke="currentColor" stroke-width="1.5"${dash}/>
                <path d="${foot} ${bars}" fill="none" stroke="currentColor" stroke-width="1.5"/>
            </g>`;
        });
        svg.innerHTML = html;
    }

    // ชี้/กดกล่อง → เส้นของกล่องนั้นเป็นสีเหลือง กล่องที่ไม่เกี่ยวข้องจางลง (ไม่วาดหน้าใหม่ ไม่ทำให้หน้ากระโดด)
    function applyHighlight() {
        const root = $('acct-map-root');
        const svg = $('acct-map-svg');
        if (!root || !svg) return;
        const active = _hover || _pin;
        const connected = new Set();
        svg.querySelectorAll('g[data-edge]').forEach(g => {
            const froms = g.dataset.from.split(' '), tos = g.dataset.to.split(' ');
            const on = !!active && (froms.includes(active) || tos.includes(active));
            if (on) { froms.forEach(n => connected.add(n)); tos.forEach(n => connected.add(n)); }
            g.setAttribute('class', on ? 'text-accent-ink' : 'text-body-muted');
            g.style.opacity = !active ? '.4' : (on ? '1' : '.06');
            g.querySelector('path.edge')?.setAttribute('stroke-width', on ? '2.25' : '1.5');
        });
        root.querySelectorAll('[data-node]').forEach(el => {
            const n = el.dataset.node;
            const dim = !!active && n !== active && !connected.has(n);
            el.style.opacity = dim ? '.4' : ''; // จางพอให้เห็นว่าไม่เกี่ยวข้อง แต่ตัวเลขยอดยังอ่านออก
            const pinned = n === _pin;
            el.classList.toggle('ring-2', pinned);
            el.classList.toggle('ring-accent-ink', pinned);
            el.setAttribute('aria-pressed', String(pinned));
        });
    }

    // ---------- แถบสรุปสิ่งที่ล็อกไว้ ----------
    function renderInfo() {
        const box = $('acct-map-info');
        if (!box || !_data) return;
        if (!_pin) {
            const items = _data.by_item || [];
            const linked = items.filter(i => i.status === 'linked' || i.status === 'direct').length;
            const accIds = new Set(); items.forEach(i => (i.accounts || []).forEach(a => accIds.add(String(a._id))));
            const multi = (_data.multi_linked || []);
            box.innerHTML = `ทั้งหมด ${items.length} รายการ · เชื่อมแล้ว ${linked} รายการ · มีรายการเชื่อมอยู่ ${accIds.size} รหัสบัญชี — กดที่กล่องรายการหรือรหัสบัญชี เพื่อดูว่าเชื่อมกับอะไรบ้าง (กดซ้ำเพื่อปลดล็อก)` +
                (multi.length ? `<span class="block mt-1 text-state-danger">พบข้อมูลเก่าที่รายการเดียวเชื่อมหลายรหัส: ${multi.map(m => escapeHtml(m.name)).join(', ')} (กติกาใหม่ให้เชื่อมได้รหัสเดียว ควรแก้ที่หน้า "ยอดเข้า-ออกต่อรหัสบัญชี")</span>` : '');
            return;
        }
        if (_pin.startsWith('i:')) {
            const i = (_data.by_item || []).find(x => 'i:' + x.key === _pin);
            if (!i) { box.textContent = ''; return; }
            const accs = (i.accounts || []).map(a => `<span class="inline-block rounded-full bg-panel/70 px-3 py-0.5 text-xs text-ink mr-1">${escapeHtml(a.account_code)} ${escapeHtml(a.account_name)}${a.direct ? ' (ตามเอกสาร)' : ''}</span>`).join('');
            box.innerHTML = `<strong>${escapeHtml(i.name)}</strong> · ${escapeHtml(STATUS_LABEL[i.status] || i.status)} · ${escapeHtml(amountText(i))}<span class="block mt-1">${accs ? `เชื่อมกับ ${accs}` : 'ยังไม่เชื่อมกับรหัสบัญชีใด'}</span>`;
        } else {
            const id = _pin.slice(2);
            const a = _accById.get(id);
            const mine = (_data.by_item || []).filter(i => (i.accounts || []).some(x => String(x._id) === id));
            const tot = (_data.accounts || []).find(x => String(x._id) === id) || {};
            box.innerHTML = `<strong>${a ? escapeHtml(a.code + ' ' + a.name) : ''}</strong> · เชื่อม ${mine.length} รายการ · ${escapeHtml(amountText(tot))}<span class="block mt-1">${mine.length ? mine.map(i => `<span class="inline-block rounded-full bg-panel/70 px-3 py-0.5 text-xs text-ink mr-1 mb-1">${escapeHtml(i.name)}</span>`).join('') : 'ยังไม่มีรายการเชื่อมกับรหัสนี้'}</span>`;
        }
    }

    // ---------- โหลดข้อมูล ----------
    async function load() {
        const root = $('acct-map-root');
        if (!root) return;
        root.innerHTML = `<div class="bg-field rounded-2xl px-4 py-10 text-center text-sm text-body-muted animate-pulse">กำลังโหลดแผนผัง...</div>`;
        $('acct-map-svg').innerHTML = '';
        renderCheck(null);
        try {
            const [r1, r2] = await Promise.all([
                authFetch(`${API_BASE_URL}/acct/account-item-summary?${params()}`),
                authFetch(`${API_BASE_URL}/acct/chart-of-accounts`)
            ]);
            const [d1, d2] = await Promise.all([r1.json(), r2.json()]);
            if (!d1.success) throw new Error(d1.message || 'โหลดยอดไม่สำเร็จ');
            if (!d2.success) throw new Error(d2.message || 'โหลดผังบัญชีไม่สำเร็จ');
            _data = d1; _chart = d2;
            renderCheck(d1.check);
            render();
        } catch (e) {
            root.innerHTML = stateBox(`โหลดแผนผังไม่สำเร็จ: ${escapeHtml(e.message)}`, 'text-state-danger');
        }
    }

    function bindOnce() {
        const root = $('acct-map-root');
        if (!root || root.dataset.bound) return;
        root.dataset.bound = '1';

        $('btn-acct-map-load')?.addEventListener('click', load);
        let timer = null;
        $('acct-map-search')?.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(render, 150); });
        $('acct-map-hide-empty')?.addEventListener('change', render);
        $('btn-acct-map-collapse')?.addEventListener('click', () => {
            (_data?.item_groups || []).forEach(g => _collapsed.add('g:' + g));
            (_chart?.categories || []).forEach(c => _collapsed.add('c:' + c._id));
            _collapsed.add('c:__deleted');
            render();
        });
        $('btn-acct-map-expand')?.addEventListener('click', () => { _collapsed.clear(); render(); });

        // กดหัวกลุ่ม = พับ/กาง · กดกล่อง = ล็อก/ปลดล็อกการไฮไลต์
        root.addEventListener('click', (e) => {
            const t = e.target.closest('[data-toggle]');
            if (t) {
                const k = t.dataset.toggle;
                if (_collapsed.has(k)) _collapsed.delete(k); else _collapsed.add(k);
                render();
                root.querySelector(`[data-toggle="${k}"]`)?.focus(); // วาดใหม่ทั้งหน้า คืนโฟกัสให้คนใช้คีย์บอร์ด
                return;
            }
            const n = e.target.closest('[data-node]');
            _pin = n && n.dataset.node !== _pin ? n.dataset.node : null;
            renderInfo();
            applyHighlight();
        });
        const setHover = (node) => { if (_hover !== node) { _hover = node; applyHighlight(); } };
        root.addEventListener('mouseover', (e) => { const n = e.target.closest('[data-node]'); if (n) setHover(n.dataset.node); });
        root.addEventListener('mouseout', (e) => { if (!(e.relatedTarget && e.relatedTarget.closest && e.relatedTarget.closest('[data-node]'))) setHover(null); });
        root.addEventListener('focusin', (e) => { const n = e.target.closest('[data-node]'); if (n) setHover(n.dataset.node); });
        root.addEventListener('focusout', () => setHover(null));

        // ขนาดแผนผังเปลี่ยน (กางพับกลุ่ม ปรับหน้าต่าง หน้าเพิ่งแสดง ฟอนต์โหลดเสร็จ) → วาดเส้นใหม่ให้ตรงกล่อง
        const canvas = $('acct-map-canvas');
        if (canvas && typeof ResizeObserver !== 'undefined') new ResizeObserver(scheduleDraw).observe(canvas);
        window.addEventListener('resize', scheduleDraw);
        if (document.fonts && document.fonts.ready) document.fonts.ready.then(scheduleDraw);
    }

    window.initAccountMap = async function () {
        bindOnce();
        await loadBranches();
        await load();
    };
})();
