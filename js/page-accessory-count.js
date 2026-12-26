// ACCESSORY COUNT MODULE — นับสต็อกอุปกรณ์เสริม (#accessory-count) / ตรวจนับสต็อกอุปกรณ์เสริม (#accessory-count-review)
// โหลดแบบ dynamic เมื่อเปิดหน้า (ดู switchView ใน script.js) — พึ่งพา window.authFetch, window.showToast, window.showConfirm, API_BASE_URL
// สิทธิ์ตรวจที่เซิร์ฟเวอร์ (routes/api.js) — หน้านี้แค่แสดงผลและส่งข้อมูล
// ผลตรวจเป็นการบันทึกอย่างเดียว ไม่ปรับสต็อก และช่อง "หักเงิน" ไม่เชื่อมบัญชี
(function () {
    const $ = (id) => document.getElementById(id);
    const esc = (v) => String(v == null ? '' : v)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    const fmtDate = (d) => {
        if (!d) return '-';
        const dt = new Date(d);
        return isNaN(dt) ? '-' : dt.toLocaleDateString('th-TH', { day: '2-digit', month: 'short', year: 'numeric' });
    };
    const fmtDateTime = (d) => {
        if (!d) return '-';
        const dt = new Date(d);
        return isNaN(dt) ? '-' : dt.toLocaleString('th-TH', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
    };
    // วันนี้ตามเวลาเครื่อง (YYYY-MM-DD) — ค่าเริ่มต้นของตัวเลือกวันที่ในหน้าตรวจนับ
    const todayStr = () => {
        const d = new Date();
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    };
    const itemLabel = (i) => i.color_name ? `${i.product_name} (${i.color_name})` : i.product_name;

    // สถานะใบนับ → ป้ายจุด + tint 12% (DESIGN.md 11.6)
    const STATUS = {
        waiting: { label: 'รอการนับสต็อก', tone: 'pending' },
        pending: { label: 'กำลังรอตรวจสอบ', tone: 'pending' },
        recheck: { label: 'ตรวจสอบใหม่', tone: 'danger' },
        done: { label: 'เสร็จสิ้น', tone: 'ok' }
    };
    const TONE = {
        ok: { dot: 'bg-state-ok', bg: 'bg-state-ok/[0.12]', text: 'text-state-ok' },
        pending: { dot: 'bg-state-pending', bg: 'bg-state-pending/[0.12]', text: 'text-state-pending' },
        danger: { dot: 'bg-state-danger', bg: 'bg-state-danger/[0.12]', text: 'text-state-danger' }
    };
    const pill = (label, tone) => {
        const t = TONE[tone];
        return `<div class="inline-flex items-center gap-2 px-2.5 py-1 rounded-[0.375rem] ${t.bg}">
                    <div class="w-2 h-2 rounded-full ${t.dot}"></div>
                    <span class="${escHtml(t.text)} font-medium text-xs">${esc(label)}</span>
                </div>`;
    };
    const badge = (status) => {
        const s = STATUS[status] || { label: status, tone: 'pending' };
        return pill(s.label, s.tone);
    };
    // ผลเทียบรายสินค้า: นับได้ − ในระบบ (0 = ครบ, ติดลบ = ขาด, บวก = เกิน)
    const resultOf = (counted, system) => {
        const diff = Number(counted || 0) - Number(system || 0);
        if (diff === 0) return { key: 'ok', label: 'ครบ', tone: 'ok', diff };
        if (diff < 0) return { key: 'short', label: `ขาด ${Math.abs(diff)}`, tone: 'danger', diff };
        return { key: 'over', label: `เกิน ${diff}`, tone: 'pending', diff };
    };

    const api = async (path, opts = {}) => {
        const hasBody = opts.body !== undefined;
        const res = await authFetch(`${API_BASE_URL}${path}`, {
            ...opts,
            headers: hasBody ? { 'Content-Type': 'application/json', ...(opts.headers || {}) } : (opts.headers || {}),
            body: hasBody ? JSON.stringify(opts.body) : undefined
        });
        let json = {};
        try { json = await res.json(); } catch (e) { /* ไม่ใช่ JSON */ }
        if (!res.ok || json.success === false) {
            const err = new Error(json.message || 'เกิดข้อผิดพลาดในการเชื่อมต่อ');
            err.status = res.status;
            throw err;
        }
        return json;
    };

    const openModal = (id) => {
        const m = $(id);
        if (!m) return;
        m.classList.remove('hidden');
        m.classList.add('flex');
        m.classList.remove('pointer-events-none');
        requestAnimationFrame(() => m.classList.remove('opacity-0'));
    };
    const closeModal = (id) => {
        const m = $(id);
        if (!m) return;
        m.classList.add('opacity-0');
        m.classList.add('pointer-events-none');
        setTimeout(() => { m.classList.add('hidden'); m.classList.remove('flex'); }, 300);
    };
    const bindModalClose = (modalId, closeIds) => {
        closeIds.forEach(id => $(id)?.addEventListener('click', () => closeModal(modalId)));
        $(modalId)?.addEventListener('click', (e) => { if (e.target.id === modalId) closeModal(modalId); });
    };
    const skeleton = (tbodyId, cols, rows = 5) => {
        const tb = $(tbodyId);
        if (!tb) return;
        const bar = (w) => `<div class="h-3.5 ${w} rounded-full bg-skeleton animate-pulse"></div>`;
        tb.innerHTML = Array.from({ length: rows }).map(() =>
            `<tr>${Array.from({ length: cols }).map((_, i) => `<td class="px-6 py-4">${bar(i === 0 ? 'w-8' : 'w-32')}</td>`).join('')}</tr>`
        ).join('');
    };
    const emptyRow = (tbodyId, cols, text) => {
        const tb = $(tbodyId);
        if (tb) tb.innerHTML = `<tr><td colspan="${cols}" class="px-6 py-8 text-center text-ink/50 italic">${text}</td></tr>`;
    };
    const currentBranchName = () => {
        try {
            const u = JSON.parse(localStorage.getItem('silmin_user') || '{}');
            return (u.branch && u.branch.name) || 'ไม่ระบุสาขา';
        } catch (e) {
            return 'ไม่ระบุสาขา';
        }
    };
    const inputCls = 'w-full px-3 py-2 rounded-lg bg-field border border-line text-ink focus:border-primary focus:outline-none transition-all text-sm disabled:opacity-40 disabled:cursor-not-allowed';

    // ==================================================================
    // [A] นับสต็อกอุปกรณ์เสริม (สาขา)
    // ==================================================================
    let acBound = false;
    let acRows = [];
    let acEditing = null;   // ใบนับที่กำลังนับใหม่ (สถานะตรวจสอบใหม่) — null = นับใบใหม่
    let acSubmitting = false;

    const acRender = () => {
        const status = $('ac-status-filter')?.value || '';
        const list = acRows.filter(r => !status || r.status === status);
        $('ac-result-count').textContent = `แสดง ${list.length} จาก ${acRows.length} รายการ`;
        if (!list.length) return emptyRow('ac-table-body', 5, 'ยังไม่มีประวัติการนับ');
        $('ac-table-body').innerHTML = list.map((r, idx) => {
            const isWaiting = r.status === 'waiting';
            const canManage = r.status === 'recheck' || isWaiting;
            return `
            <tr class="hover:bg-divider transition-colors">
                <td class="px-6 py-4 text-body-muted">${idx + 1}</td>
                <td class="px-6 py-4">
                    <p class="text-ink">${fmtDate(r.submitted_at || r.createdAt)}</p>
                    <p class="text-xs font-mono text-body-muted mt-1">${esc(r.count_no)}</p>
                </td>
                <td class="px-6 py-4">
                    <p class="text-ink">${isWaiting ? 'ยังไม่ได้นับ' : `${r.items.length} รายการ`}</p>
                    <p class="text-xs text-body-muted mt-1">${isWaiting ? 'ผู้ตรวจเปิดให้สาขานับ' : `ผู้นับ ${esc(r.counted_by_name)}`}</p>
                </td>
                <td class="px-6 py-4">${badge(r.status)}</td>
                <td class="px-6 py-4 text-right whitespace-nowrap">
                    <button type="button" data-ac-view="${esc(r._id)}" title="ดูรายละเอียด" aria-label="ดูรายละเอียดใบนับ ${esc(r.count_no)}"
                        class="px-3 py-1.5 mr-2 rounded-lg text-sm bg-chip text-ink hover:bg-skeleton transition-colors">
                        <i class="fa-regular fa-eye"></i>
                    </button>
                    <button type="button" data-ac-manage="${esc(r._id)}" ${canManage ? '' : 'disabled'}
                        title="${isWaiting ? 'นับสต็อกอุปกรณ์เสริม' : canManage ? 'นับใหม่ตามที่ผู้ตรวจส่งกลับ' : 'กดได้เฉพาะสถานะ รอการนับสต็อก หรือ ตรวจสอบใหม่'}"
                        class="px-4 py-1.5 rounded-lg text-sm font-medium transition-colors ${canManage ? 'bg-primary text-on-primary hover:bg-primary-pressed' : 'bg-chip text-body-muted opacity-50 cursor-not-allowed'}">
                        <i class="fa-solid fa-pen-to-square mr-1"></i> ${isWaiting ? 'นับสต็อกใหม่' : 'จัดการ'}
                    </button>
                </td>
            </tr>`;
        }).join('');
    };

    const acLoad = async () => {
        skeleton('ac-table-body', 5);
        try {
            const json = await api('/accessory-counts');
            acRows = json.data || [];
            acRender();
        } catch (err) {
            emptyRow('ac-table-body', 5, esc(err.message));
            showToast(err.message, 'error');
        }
    };

    // แถวในโมดัลนับ: items = [{ product_id, product_name, color_name, product_code, counted_qty?, note?, review_note? }]
    const acRenderItems = (items, readonly = false) => {
        if (!items.length) {
            $('ac-items').innerHTML = `<tr><td colspan="3" class="px-4 py-8 text-center text-ink/50 italic">${readonly ? 'ยังไม่มีผลการนับ (รอสาขานับสต็อก)' : 'สาขานี้ยังไม่มีอุปกรณ์เสริมในสต็อก'}</td></tr>`;
            return;
        }
        $('ac-items').innerHTML = items.map((it, i) => `
            <tr data-product-id="${esc(it.product_id)}" data-search="${esc(`${it.product_name} ${it.color_name || ''} ${it.product_code || ''}`.toLowerCase())}">
                <td class="px-4 py-3">
                    <label for="ac-qty-${i}" class="text-ink font-medium">${esc(itemLabel(it))}</label>
                    ${it.product_code ? `<p class="text-xs font-mono text-body-muted mt-0.5">${esc(it.product_code)}</p>` : ''}
                    ${it.review_note ? `<p class="text-xs text-state-pending mt-1"><i class="fa-solid fa-circle-info mr-1"></i>ผู้ตรวจ: ${esc(it.review_note)}</p>` : ''}
                </td>
                <td class="px-4 py-3">
                    <input id="ac-qty-${i}" type="number" min="0" step="1" inputmode="numeric" class="ac-qty ${inputCls}" ${readonly ? 'disabled' : ''}
                        value="${it.counted_qty === undefined || it.counted_qty === null ? '' : esc(it.counted_qty)}" placeholder="0">
                </td>
                <td class="px-4 py-3">
                    <input type="text" maxlength="300" class="ac-note ${inputCls}" aria-label="หมายเหตุของ ${esc(itemLabel(it))}" ${readonly ? 'disabled' : ''}
                        value="${esc(it.note || '')}" placeholder="${readonly ? '' : 'ไม่บังคับ'}">
                </td>
            </tr>`).join('');
    };

    // ร่างจำนวนที่กรอก: เก็บใน localStorage ของเครื่องนี้เท่านั้น ยังไม่ส่งให้ผู้ตรวจ/ฝ่ายสต็อก จนกว่าจะกด "ส่งผลการนับ"
    const draftKey = () => `silmin_ac_draft:${acEditing ? acEditing._id : 'new'}`;
    const draftLoad = () => {
        try { return JSON.parse(localStorage.getItem(draftKey()) || '{}') || {}; } catch (e) { return {}; }
    };
    const draftClear = () => { try { localStorage.removeItem(draftKey()); } catch (e) { /* ไม่มี storage */ } };
    // ใส่ค่าที่เคยบันทึกร่างไว้ทับค่าในรายการ (เฉพาะสินค้าที่ยังอยู่ในรายการ)
    const withDraft = (items) => {
        const d = draftLoad();
        return items.map(it => {
            const x = d[String(it.product_id)];
            if (!x) return it;
            return { ...it, counted_qty: x.qty !== undefined && x.qty !== '' ? x.qty : it.counted_qty, note: x.note !== undefined ? x.note : it.note };
        });
    };
    // บันทึกร่างจากทุกแถวในโมดัล (รวมแถวที่ถูกซ่อนด้วยช่องค้นหา) แล้วแจ้งเตือนเมื่อค่าของช่องที่เพิ่งแก้เปลี่ยนไป
    const draftSave = (inputEl) => {
        const d = {};
        document.querySelectorAll('#ac-items tr[data-product-id]').forEach(row => {
            const qty = row.querySelector('.ac-qty').value.trim();
            const note = row.querySelector('.ac-note').value.trim();
            if (qty !== '' || note !== '') d[row.dataset.productId] = { qty, note };
        });
        const before = localStorage.getItem(draftKey()) || '{}';
        const after = JSON.stringify(d);
        try {
            if (Object.keys(d).length) localStorage.setItem(draftKey(), after); else draftClear();
        } catch (e) {
            return showToast('บันทึกร่างไม่สำเร็จ (พื้นที่เก็บข้อมูลของเบราว์เซอร์เต็มหรือถูกปิด)', 'warning');
        }
        if (before === after) return;
        const row = inputEl && inputEl.closest('tr');
        const name = row ? (row.querySelector('label')?.textContent || '').trim() : '';
        const isQty = inputEl && inputEl.classList.contains('ac-qty');
        showToast(isQty && inputEl.value.trim() !== ''
            ? `บันทึกจำนวน ${name} = ${inputEl.value.trim()} แล้ว (ยังไม่ส่งตรวจ)`
            : `บันทึกร่างแล้ว (ยังไม่ส่งตรวจ)`, 'success');
    };

    const acUpdateSummary = () => {
        const qtys = Array.from(document.querySelectorAll('#ac-items .ac-qty'));
        const filled = qtys.filter(i => i.value.trim() !== '').length;
        $('ac-summary').textContent = qtys.length ? `กรอกแล้ว ${filled} จาก ${qtys.length} รายการ · บันทึกร่างอัตโนมัติ ยังไม่ส่งตรวจ` : '';
    };

    // โหมดดูอย่างเดียว: แสดงผลนับของใบนั้น ไม่มีปุ่มส่ง ช่องกรอกถูกปิด (ไม่เรียก API เขียนข้อมูล)
    const acSetViewMode = (on) => {
        $('ac-submit').classList.toggle('hidden', on);
        $('ac-cancel').textContent = on ? 'ปิด' : 'ยกเลิก';
    };
    const acView = (doc) => {
        acEditing = null;
        acSetViewMode(true);
        $('ac-modal-branch').textContent = currentBranchName();
        $('ac-modal-title-text').textContent = `รายละเอียดใบนับ ${doc.count_no}`;
        $('ac-recheck-note').classList.add('hidden');
        $('ac-item-search').value = '';
        acRenderItems(doc.items || [], true);
        $('ac-summary').textContent = `${STATUS[doc.status] ? STATUS[doc.status].label : doc.status} · ส่งเมื่อ ${fmtDateTime(doc.submitted_at || doc.createdAt)} · ผู้นับ ${doc.counted_by_name || '-'} · ดูได้อย่างเดียว`;
        openModal('ac-modal');
    };

    const acOpen = async (editDoc = null) => {
        acSetViewMode(false);
        // ใบสถานะ "รอการนับสต็อก" ยังไม่มีรายการ ต้องโหลดรายการอุปกรณ์ของสาขามาให้กรอก (เหมือนนับใหม่) แต่ส่งผลเข้าใบเดิม
        const loadList = !editDoc || editDoc.status === 'waiting';
        acEditing = editDoc;
        $('ac-modal-branch').textContent = currentBranchName();
        $('ac-modal-title-text').textContent = editDoc && editDoc.status === 'recheck' ? `นับใหม่ ${editDoc.count_no}` : 'นับสต็อกอุปกรณ์เสริม';
        $('ac-recheck-note').classList.toggle('hidden', !editDoc || editDoc.status !== 'recheck');
        $('ac-item-search').value = '';
        $('ac-submit').textContent = editDoc && editDoc.status === 'recheck' ? 'ส่งผลการนับใหม่' : 'ส่งผลการนับ';
        if (!loadList) {
            acRenderItems(withDraft(editDoc.items || []));
            acUpdateSummary();
            openModal('ac-modal');
            return;
        }
        $('ac-items').innerHTML = `<tr><td colspan="3" class="px-4 py-8 text-center text-body-muted"><i class="fa-solid fa-spinner fa-spin mr-2"></i>กำลังโหลดรายการอุปกรณ์เสริมของสาขา...</td></tr>`;
        $('ac-summary').textContent = '';
        openModal('ac-modal');
        try {
            const json = await api('/accessory-counts/products');
            acRenderItems(withDraft(json.data || []));
            acUpdateSummary();
        } catch (err) {
            $('ac-items').innerHTML = `<tr><td colspan="3" class="px-4 py-8 text-center text-state-danger">${esc(err.message)}</td></tr>`;
        }
    };

    const acSubmit = async (e) => {
        e.preventDefault();
        if (acSubmitting || $('ac-submit').classList.contains('hidden')) return; // โหมดดูอย่างเดียวห้ามส่ง
        const rows = Array.from(document.querySelectorAll('#ac-items tr[data-product-id]'));
        if (!rows.length) return showToast('ไม่มีรายการอุปกรณ์เสริมให้บันทึก', 'warning');
        const items = [];
        for (const row of rows) {
            const qtyEl = row.querySelector('.ac-qty');
            const raw = qtyEl.value.trim();
            const qty = Number(raw);
            if (raw === '' || !Number.isInteger(qty) || qty < 0) {
                // ช่องที่ยังไม่กรอกอาจถูกซ่อนด้วยตัวค้นหา — ล้างการค้นหาก่อนโฟกัส
                $('ac-item-search').value = '';
                acFilterItems();
                qtyEl.focus();
                return showToast('กรุณากรอกจำนวนที่นับได้ให้ครบทุกรายการ (จำนวนเต็มตั้งแต่ 0)', 'warning');
            }
            items.push({ product_id: row.dataset.productId, counted_qty: qty, note: row.querySelector('.ac-note').value.trim() });
        }
        acSubmitting = true;
        const btn = $('ac-submit');
        btn.disabled = true;
        try {
            const json = acEditing
                ? await api(`/accessory-counts/${encodeURIComponent(acEditing._id)}`, { method: 'PUT', body: { items } })
                : await api('/accessory-counts', { method: 'POST', body: { items } });
            draftClear();
            showToast(json.message || 'บันทึกสำเร็จ', 'success');
            closeModal('ac-modal');
            await acLoad();
        } catch (err) {
            showToast(err.message, 'error');
            if (err.status === 409) { closeModal('ac-modal'); acLoad(); }
        } finally {
            acSubmitting = false;
            btn.disabled = false;
        }
    };

    const acFilterItems = () => {
        const q = ($('ac-item-search')?.value || '').trim().toLowerCase();
        document.querySelectorAll('#ac-items tr[data-product-id]').forEach(tr => {
            tr.classList.toggle('hidden', !!q && !tr.dataset.search.includes(q));
        });
    };

    window.initAccessoryCount = function () {
        if (!acBound) {
            acBound = true;
            $('ac-status-filter')?.addEventListener('change', acRender);
            $('ac-table-body')?.addEventListener('click', (e) => {
                const viewBtn = e.target.closest('[data-ac-view]');
                if (viewBtn) {
                    const d = acRows.find(r => r._id === viewBtn.dataset.acView);
                    if (d) acView(d);
                    return;
                }
                const btn = e.target.closest('[data-ac-manage]');
                if (!btn || btn.disabled) return;
                const doc = acRows.find(r => r._id === btn.dataset.acManage);
                if (doc && (doc.status === 'recheck' || doc.status === 'waiting')) acOpen(doc);
            });
            $('ac-items')?.addEventListener('input', acUpdateSummary);
            $('ac-items')?.addEventListener('change', (e) => {
                if ($('ac-submit').classList.contains('hidden')) return; // โหมดดูอย่างเดียว
                if (e.target.matches('.ac-qty, .ac-note')) draftSave(e.target);
            });
            $('ac-item-search')?.addEventListener('input', acFilterItems);
            $('ac-form')?.addEventListener('submit', acSubmit);
            bindModalClose('ac-modal', ['ac-modal-close', 'ac-cancel']);
        }
        if ($('ac-branch-name')) $('ac-branch-name').textContent = currentBranchName();
        acLoad();
    };

    // ==================================================================
    // [B] ตรวจนับสต็อกอุปกรณ์เสริม (ผู้ตรวจ — ทุกสาขา)
    // ==================================================================
    let acrBound = false;
    let acrRows = [];
    let acrCurrent = null;
    let acrSubmitting = false;

    const acrFiltered = () => {
        const branch = $('acr-branch-filter')?.value || '';
        return acrRows.filter(r => !branch || String(r.branch_id) === branch);
    };

    // ตัวเลือกสาขา = ทุกสาขาในระบบ (โหลดครั้งเดียว) + สาขาที่อยู่ในข้อมูล (คงค่าที่เลือกไว้ถ้ายังมีอยู่)
    let acrAllBranches = null;
    const acrLoadAllBranches = async () => {
        if (acrAllBranches) return;
        try {
            const json = await api('/branches');
            acrAllBranches = (json.data || []).map(b => [String(b._id), b.name]);
        } catch (e) { console.error('Error loading branches for accessory count filter:', e); }
    };
    const acrFillBranches = () => {
        const sel = $('acr-branch-filter');
        if (!sel) return;
        const keep = sel.value;
        const map = new Map(acrAllBranches || []);
        acrRows.forEach(r => map.set(String(r.branch_id), r.branch_name));
        const opts = [...map.entries()].sort((a, b) => String(a[1]).localeCompare(String(b[1]), 'th'));
        sel.innerHTML = `<option value="">ทุกสาขา</option>` + opts.map(([id, name]) => `<option value="${esc(id)}">${esc(name)}</option>`).join('');
        if (map.has(keep)) sel.value = keep;
    };

    const acrRender = () => {
        const list = acrFiltered();
        $('acr-result-count').textContent = `แสดง ${list.length} จาก ${acrRows.length} รายการ`;
        if (!list.length) return emptyRow('acr-table-body', 6, 'ไม่มีคำขอตรวจสอบในวันที่เลือก');
        $('acr-table-body').innerHTML = list.map((r, idx) => {
            const s = r.summary || {};
            const isPending = r.status === 'pending';
            const isWaiting = r.status === 'waiting';
            return `
            <tr class="hover:bg-divider transition-colors">
                <td class="px-6 py-4 text-body-muted">${idx + 1}</td>
                <td class="px-6 py-4">
                    <p class="text-ink">${fmtDateTime(r.submitted_at || r.createdAt)}</p>
                    <p class="text-xs font-mono text-body-muted mt-1">${esc(r.count_no)}</p>
                </td>
                <td class="px-6 py-4">
                    <p class="text-ink font-medium">${esc(r.branch_name)}</p>
                    <p class="text-xs text-body-muted mt-1">${isWaiting ? 'รอสาขานับ' : `ผู้นับ ${esc(r.counted_by_name)}`}</p>
                </td>
                <td class="px-6 py-4 text-xs">
                    ${isWaiting ? '<span class="text-body-muted">-</span>' : `
                    <span class="text-ink">${s.total || 0} รายการ</span>
                    <span class="text-state-ok ml-2">ครบ ${s.ok || 0}</span>
                    <span class="text-state-danger ml-2">ขาด ${s.short || 0}</span>
                    <span class="text-state-pending ml-2">เกิน ${s.over || 0}</span>`}
                </td>
                <td class="px-6 py-4">${badge(r.status)}</td>
                <td class="px-6 py-4 text-right">
                    <button type="button" data-acr-open="${esc(r._id)}" ${isWaiting ? 'disabled title="รอสาขานับสต็อกก่อน"' : ''}
                        class="${isWaiting ? 'opacity-50 cursor-not-allowed ' : ''}"px-4 py-1.5 rounded-lg text-sm font-medium transition-colors ${isPending ? 'bg-primary text-on-primary hover:bg-primary-pressed' : 'bg-chip text-ink hover:bg-skeleton'}">
                        <i class="fa-solid ${isPending ? 'fa-clipboard-check' : 'fa-magnifying-glass'} mr-1"></i> ${isPending ? 'ตรวจสอบ' : 'ดูผล'}
                    </button>
                </td>
            </tr>`;
        }).join('');
    };

    const acrLoad = async () => {
        skeleton('acr-table-body', 6);
        const params = new URLSearchParams();
        const date = $('acr-date')?.value || '';
        const status = $('acr-status-filter')?.value || '';
        if (date) params.set('date', date);
        if (status) params.set('status', status);
        try {
            const json = await api(`/accessory-counts/review${params.toString() ? `?${params}` : ''}`);
            acrRows = json.data || [];
            await acrLoadAllBranches();
            acrFillBranches();
            acrRender();
        } catch (err) {
            emptyRow('acr-table-body', 6, esc(err.message));
            showToast(err.message, 'error');
        }
    };

    // ช่องหักเงินพิมพ์ได้เฉพาะรายการที่ขาด — รายการอื่นแสดงแต่ปิดไว้ (เซิร์ฟเวอร์ตรวจซ้ำ)
    const acrRenderItems = (doc, editable) => {
        $('acr-items').innerHTML = doc.items.map((it, i) => {
            const r = resultOf(it.counted_qty, it.system_qty);
            const canDeduct = editable && r.key === 'short';
            return `
            <tr data-item-id="${esc(it._id)}">
                <td class="px-3 py-3">
                    <p class="text-ink font-medium">${esc(itemLabel(it))}</p>
                    ${it.product_code ? `<p class="text-xs font-mono text-body-muted mt-0.5">${esc(it.product_code)}</p>` : ''}
                    ${it.note ? `<p class="text-xs text-body-muted mt-1"><i class="fa-solid fa-store mr-1"></i>สาขา: ${esc(it.note)}</p>` : ''}
                </td>
                <td class="px-3 py-3 text-right font-semibold text-ink tabular-nums">${esc(it.counted_qty)}</td>
                <td class="px-3 py-3 text-right text-ink tabular-nums">${esc(it.system_qty)}</td>
                <td class="px-3 py-3">
                    <input type="number" min="0" step="1" inputmode="numeric" class="acr-moved ${inputCls}" ${editable ? '' : 'disabled'}
                        aria-label="ย้ายสินค้า ${esc(itemLabel(it))}" value="${it.moved_qty ? esc(it.moved_qty) : ''}" placeholder="0">
                </td>
                <td class="px-3 py-3">${pill(r.label, r.tone)}</td>
                <td class="px-3 py-3">
                    <input type="text" maxlength="300" class="acr-note ${inputCls}" ${editable ? '' : 'disabled'}
                        aria-label="หมายเหตุ ${esc(itemLabel(it))}" value="${esc(it.review_note || '')}" placeholder="${editable ? 'ไม่บังคับ' : ''}">
                </td>
                <td class="px-3 py-3">
                    <input id="acr-deduct-${i}" type="number" min="0" step="0.01" inputmode="decimal" class="acr-deduct ${inputCls}" ${canDeduct ? '' : 'disabled'}
                        aria-label="หักเงิน ${esc(itemLabel(it))}" title="${r.key === 'short' ? '' : 'กรอกได้เฉพาะรายการที่ขาด'}"
                        value="${it.deduction_amount ? esc(it.deduction_amount) : ''}" placeholder="${r.key === 'short' ? '0.00' : '-'}">
                </td>
            </tr>`;
        }).join('');
    };

    const acrUpdateSummary = () => {
        if (!acrCurrent) return;
        const s = acrCurrent.summary || {};
        const total = Array.from(document.querySelectorAll('#acr-items .acr-deduct'))
            .reduce((sum, el) => sum + (el.disabled ? 0 : (Number(el.value) || 0)), 0);
        const base = `ครบ ${s.ok || 0} · ขาด ${s.short || 0} · เกิน ${s.over || 0}`;
        const savedTotal = (acrCurrent.items || []).reduce((sum, i) => sum + (Number(i.deduction_amount) || 0), 0);
        const shown = acrCurrent.status === 'pending' ? total : savedTotal;
        $('acr-summary').textContent = shown > 0 ? `${base} · หักเงินรวม ${shown.toLocaleString('th-TH', { minimumFractionDigits: 2 })} บาท` : base;
    };

    const acrOpen = (id) => {
        const doc = acrRows.find(r => r._id === id);
        if (!doc || doc.status === 'waiting') return;
        acrCurrent = doc;
        const editable = doc.status === 'pending';
        $('acr-modal-meta').textContent = `${doc.count_no} · สาขา ${doc.branch_name} · ผู้นับ ${doc.counted_by_name} · ส่งเมื่อ ${fmtDateTime(doc.submitted_at || doc.createdAt)}`;
        const ro = $('acr-readonly-note');
        if (editable) {
            ro.classList.add('hidden');
        } else {
            ro.textContent = doc.status === 'done'
                ? `ใบนี้ตรวจเสร็จสิ้นแล้ว${doc.reviewed_by_name ? ` โดย ${doc.reviewed_by_name}` : ''} เมื่อ ${fmtDateTime(doc.reviewed_at)} (ดูได้อย่างเดียว)`
                : `ส่งกลับให้สาขาตรวจสอบใหม่แล้ว${doc.reviewed_by_name ? ` โดย ${doc.reviewed_by_name}` : ''} — รอสาขาส่งผลนับใหม่ (ดูได้อย่างเดียว)`;
            ro.classList.remove('hidden');
        }
        ['acr-done', 'acr-recheck'].forEach(bid => $(bid).classList.toggle('hidden', !editable));
        $('acr-cancel').textContent = editable ? 'ยกเลิก' : 'ปิด';
        acrRenderItems(doc, editable);
        acrUpdateSummary();
        openModal('acr-modal');
    };

    const acrCollect = () => {
        const items = [];
        for (const row of document.querySelectorAll('#acr-items tr[data-item-id]')) {
            const movedEl = row.querySelector('.acr-moved');
            const deductEl = row.querySelector('.acr-deduct');
            const moved = movedEl.value.trim();
            if (moved !== '' && (!Number.isInteger(Number(moved)) || Number(moved) < 0)) {
                movedEl.focus();
                return { error: 'จำนวนย้ายสินค้าต้องเป็นจำนวนเต็มตั้งแต่ 0 ขึ้นไป' };
            }
            const deduct = deductEl.disabled ? '' : deductEl.value.trim();
            if (deduct !== '' && (!Number.isFinite(Number(deduct)) || Number(deduct) < 0)) {
                deductEl.focus();
                return { error: 'ยอดหักเงินต้องเป็นตัวเลขตั้งแต่ 0 ขึ้นไป' };
            }
            items.push({
                _id: row.dataset.itemId,
                moved_qty: moved === '' ? 0 : Number(moved),
                review_note: row.querySelector('.acr-note').value.trim(),
                deduction_amount: deduct === '' ? 0 : Number(deduct)
            });
        }
        return { items };
    };

    const acrSubmit = (action) => {
        if (!acrCurrent || acrSubmitting) return;
        const collected = acrCollect();
        if (collected.error) return showToast(collected.error, 'warning');
        const doc = acrCurrent;
        const run = async () => {
            acrSubmitting = true;
            ['acr-done', 'acr-recheck'].forEach(bid => { $(bid).disabled = true; });
            try {
                const json = await api(`/accessory-counts/${encodeURIComponent(doc._id)}/review`, { method: 'PUT', body: { action, items: collected.items } });
                showToast(json.message || 'บันทึกสำเร็จ', 'success');
                closeModal('acr-modal');
                await acrLoad();
            } catch (err) {
                showToast(err.message, 'error');
                if (err.status === 409) { closeModal('acr-modal'); acrLoad(); }
            } finally {
                acrSubmitting = false;
                ['acr-done', 'acr-recheck'].forEach(bid => { $(bid).disabled = false; });
            }
        };
        if (action === 'done') {
            showConfirm('ยืนยันเสร็จสิ้น', `ปิดใบนับ ${doc.count_no} ของสาขา ${escHtml(doc.branch_name)} เป็น "เสร็จสิ้น" หลังยืนยันจะแก้ไขไม่ได้อีก`, run, 'เสร็จสิ้น');
        } else {
            showConfirm('ส่งกลับให้ตรวจสอบใหม่', `ส่งใบนับ ${doc.count_no} กลับให้สาขา ${escHtml(doc.branch_name)} นับใหม่ สาขาจะกด "จัดการ" เพื่อนับและส่งใหม่ได้`, run, 'ตรวจสอบใหม่');
        }
    };

    // เปิดนับสต็อก: ติ๊กเลือกสาขา (ค่าเริ่มต้น = ทุกสาขาที่เปิดได้) → สร้างใบ "รอการนับสต็อก"
    let acrOpening = false;
    const acrOpenBoxes = () => Array.from(document.querySelectorAll('#acr-open-list input[type=checkbox]:not(:disabled)'));
    const acrOpenSync = () => {
        const boxes = acrOpenBoxes();
        const n = boxes.filter(b => b.checked).length;
        const all = $('acr-open-all');
        all.checked = boxes.length > 0 && n === boxes.length;
        all.indeterminate = n > 0 && n < boxes.length;
        all.disabled = !boxes.length;
        $('acr-open-count').textContent = `เลือก ${n} จาก ${boxes.length} สาขา`;
        $('acr-open-submit').disabled = n === 0;
    };
    const acrOpenCountModal = async () => {
        $('acr-open-list').innerHTML = '<p class="px-3 py-4 text-body-muted"><i class="fa-solid fa-spinner fa-spin mr-2"></i>กำลังโหลดสาขา...</p>';
        $('acr-open-count').textContent = '';
        $('acr-open-submit').disabled = true;
        openModal('acr-open-modal');
        try {
            const json = await api('/accessory-counts/open-options');
            $('acr-open-list').innerHTML = (json.data || []).map((b, i) => `
                <label for="acr-open-b${i}" class="flex items-center gap-3 px-3 py-2 rounded-lg ${b.busy_status ? 'opacity-50 cursor-not-allowed' : 'hover:bg-divider cursor-pointer'}">
                    <input type="checkbox" id="acr-open-b${i}" value="${esc(b._id)}" class="accent-primary w-4 h-4" ${b.busy_status ? 'disabled' : 'checked'}>
                    <span class="text-ink">${esc(b.name)}</span>
                    ${b.busy_status ? `<span class="ml-auto text-xs text-body-muted">${b.busy_status === 'done_today' ? 'นับแล้ววันนี้ (นับได้วันละ 1 รอบ)' : 'มีใบค้าง: ' + esc(b.busy_label)}</span>` : ''}
                </label>`).join('') || '<p class="px-3 py-4 text-body-muted">ไม่พบสาขา</p>';
            acrOpenSync();
        } catch (err) {
            $('acr-open-list').innerHTML = `<p class="px-3 py-4 text-state-danger">${esc(err.message)}</p>`;
            showToast(err.message, 'error');
        }
    };
    const acrOpenCountSubmit = async () => {
        if (acrOpening) return;
        const ids = acrOpenBoxes().filter(b => b.checked).map(b => b.value);
        if (!ids.length) return showToast('กรุณาเลือกสาขาอย่างน้อย 1 สาขา', 'warning');
        acrOpening = true;
        $('acr-open-submit').disabled = true;
        try {
            const json = await api('/accessory-counts/open', { method: 'POST', body: { branch_ids: ids } });
            showToast(json.message || 'เปิดนับสต็อกแล้ว', 'success');
            closeModal('acr-open-modal');
            await acrLoad();
        } catch (err) {
            showToast(err.message, 'error');
        } finally {
            acrOpening = false;
            acrOpenSync();
        }
    };

    // ปิดนับสต็อก: ติ๊กเลือกสาขาที่ยังรอนับ → ยกเลิกใบ "รอการนับสต็อก" (ใบที่สาขาส่งผลแล้วไม่ถูกแตะ)
    let acrClosing = false;
    const acrCloseBoxes = () => Array.from(document.querySelectorAll('#acr-close-list input[type=checkbox]'));
    const acrCloseSync = () => {
        const boxes = acrCloseBoxes();
        const n = boxes.filter(b => b.checked).length;
        const all = $('acr-close-all');
        all.checked = boxes.length > 0 && n === boxes.length;
        all.indeterminate = n > 0 && n < boxes.length;
        all.disabled = !boxes.length;
        $('acr-close-count').textContent = `เลือก ${n} จาก ${boxes.length} สาขา`;
        $('acr-close-submit').disabled = n === 0;
    };
    const acrCloseCountModal = async () => {
        $('acr-close-list').innerHTML = '<p class="px-3 py-4 text-body-muted"><i class="fa-solid fa-spinner fa-spin mr-2"></i>กำลังโหลดสาขา...</p>';
        $('acr-close-count').textContent = '';
        $('acr-close-submit').disabled = true;
        openModal('acr-close-modal');
        try {
            const json = await api('/accessory-counts/open-options');
            const waiting = (json.data || []).filter(b => b.busy_status === 'waiting');
            $('acr-close-list').innerHTML = waiting.map((b, i) => `
                <label for="acr-close-b${i}" class="flex items-center gap-3 px-3 py-2 rounded-lg hover:bg-divider cursor-pointer">
                    <input type="checkbox" id="acr-close-b${i}" value="${esc(b._id)}" class="accent-primary w-4 h-4" checked>
                    <span class="text-ink">${esc(b.name)}</span>
                </label>`).join('') || '<p class="px-3 py-4 text-body-muted">ไม่มีสาขาที่รอการนับสต็อก</p>';
            acrCloseSync();
        } catch (err) {
            $('acr-close-list').innerHTML = `<p class="px-3 py-4 text-state-danger">${esc(err.message)}</p>`;
            showToast(err.message, 'error');
        }
    };
    const acrCloseCountSubmit = () => {
        if (acrClosing) return;
        const ids = acrCloseBoxes().filter(b => b.checked).map(b => b.value);
        if (!ids.length) return showToast('กรุณาเลือกสาขาอย่างน้อย 1 สาขา', 'warning');
        showConfirm('ยืนยันปิดนับสต็อก', `ยกเลิกแถว "รอการนับสต็อก" ของ ${ids.length} สาขา สาขาจะไม่เห็นแถวนี้อีก`, async () => {
            acrClosing = true;
            try {
                const json = await api('/accessory-counts/close', { method: 'POST', body: { branch_ids: ids } });
                showToast(json.message || 'ปิดนับสต็อกแล้ว', 'success');
                closeModal('acr-close-modal');
                await acrLoad();
            } catch (err) {
                showToast(err.message, 'error');
                if (err.status === 409) { closeModal('acr-close-modal'); acrLoad(); }
            } finally {
                acrClosing = false;
            }
        }, 'ปิดนับสต็อก');
    };

    window.initAccessoryCountReview = function () {
        if (!acrBound) {
            acrBound = true;
            if ($('acr-date') && !$('acr-date').value) $('acr-date').value = todayStr();
            $('acr-date')?.addEventListener('change', acrLoad);
            $('acr-all-dates')?.addEventListener('click', () => { $('acr-date').value = ''; acrLoad(); });
            $('acr-status-filter')?.addEventListener('change', acrLoad);
            $('acr-branch-filter')?.addEventListener('change', acrRender);
            $('acr-table-body')?.addEventListener('click', (e) => {
                const btn = e.target.closest('[data-acr-open]');
                if (btn && !btn.disabled) acrOpen(btn.dataset.acrOpen);
            });
            $('acr-items')?.addEventListener('input', acrUpdateSummary);
            $('acr-done')?.addEventListener('click', () => acrSubmit('done'));
            $('acr-recheck')?.addEventListener('click', () => acrSubmit('recheck'));
            bindModalClose('acr-modal', ['acr-modal-close', 'acr-cancel']);
            $('btn-acr-open-count')?.addEventListener('click', acrOpenCountModal);
            $('acr-open-submit')?.addEventListener('click', acrOpenCountSubmit);
            $('acr-open-list')?.addEventListener('change', acrOpenSync);
            $('acr-open-all')?.addEventListener('change', (e) => {
                acrOpenBoxes().forEach(b => { b.checked = e.target.checked; });
                acrOpenSync();
            });
            bindModalClose('acr-open-modal', ['acr-open-close', 'acr-open-cancel']);
            $('btn-acr-close-count')?.addEventListener('click', acrCloseCountModal);
            $('acr-close-submit')?.addEventListener('click', acrCloseCountSubmit);
            $('acr-close-list')?.addEventListener('change', acrCloseSync);
            $('acr-close-all')?.addEventListener('change', (e) => {
                acrCloseBoxes().forEach(b => { b.checked = e.target.checked; });
                acrCloseSync();
            });
            bindModalClose('acr-close-modal', ['acr-close-x', 'acr-close-cancel']);
        }
        acrLoad();
    };
})();
