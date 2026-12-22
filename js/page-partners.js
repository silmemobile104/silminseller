// คู่ค้า (ทะเบียนผู้จัดจำหน่าย / ลูกค้าองค์กร) + นำเข้าจาก Excel
// โหลดแบบ dynamic เฉพาะตอนเปิดหน้า "คู่ค้า" ครั้งแรก (loadPageView('partners') ต้องเสร็จก่อน — ดู switchView)
// พึ่งพา window.authFetch, window.showToast, window.showConfirm, window.ensureXlsxLoaded, API_BASE_URL (global จาก script.js)
// นำเข้า Excel: อ่านไฟล์ในเบราว์เซอร์ด้วย SheetJS แล้วส่งแถวเป็น JSON ไป POST /api/partners/import
// (ขั้นแรก dry_run เพื่อดูผลสรุปก่อน ผู้ใช้กดยืนยันแล้วค่อยบันทึกจริง)
(function () {
    const PT_COLS = 6;
    const PT_MAX_IMPORT_ROWS = 2000;
    const TYPE_LABEL = { supplier: 'ผู้จัดจำหน่าย', customer: 'ลูกค้าองค์กร', both: 'ทั้งสองอย่าง' };

    const $ = (id) => document.getElementById(id);
    const ptEsc = (s) => String(s == null ? '' : s)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

    const ptSearch = $('pt-search');
    const ptFilterType = $('pt-filter-type');
    const ptFilterStatus = $('pt-filter-status');
    const ptTableBody = $('pt-table-body');
    const ptResultCount = $('pt-result-count');

    const ptModal = $('modal-partner');
    const ptForm = $('form-partner');

    const impModal = $('modal-partner-import');
    const impFile = $('pt-import-file');
    const impMode = $('pt-import-mode');
    const impPreview = $('pt-import-preview');
    const impSummary = $('pt-import-summary');
    const impErrorsWrap = $('pt-import-errors-wrap');
    const impErrors = $('pt-import-errors');
    const impConfirm = $('btn-pt-import-confirm');

    let ptCache = [];
    let ptEditingId = null;
    let impRows = [];      // แถวที่อ่านจากไฟล์ (รอส่งไปเซิร์ฟเวอร์)
    let impBusy = false;   // กันกดซ้ำระหว่างตรวจ/นำเข้า

    const ptStateRow = (message, extraClass = 'text-ink/50 italic') =>
        `<tr><td colspan="${PT_COLS}" class="px-6 py-8 text-center ${extraClass}">${message}</td></tr>`;

    // แถวโครงร่างระหว่างรอข้อมูล — ต้องเรียกก่อน await เสมอ (ข้อ 11.7)
    const renderPtSkeleton = (rowCount = 5) => {
        if (!ptTableBody) return;
        const bar = (w) => `<div class="h-3.5 ${w} rounded-full bg-skeleton animate-pulse"></div>`;
        let html = '';
        for (let i = 0; i < rowCount; i++) {
            html += `<tr>
                <td class="px-6 py-4">${bar('w-44')}</td>
                <td class="px-6 py-4">${bar('w-24')}</td>
                <td class="px-6 py-4">${bar('w-32')}</td>
                <td class="px-6 py-4">${bar('w-56')}</td>
                <td class="px-6 py-4">${bar('w-16')}</td>
                <td class="px-6 py-4"><div class="w-16 h-8 rounded-[0.375rem] bg-skeleton animate-pulse ml-auto"></div></td>
            </tr>`;
        }
        ptTableBody.innerHTML = html;
    };

    // ==========================================
    // รายการ
    // ==========================================
    const ptRowMarkup = (p) => {
        const tr = document.createElement('tr');
        tr.className = 'hover:bg-divider transition-colors';
        const contact = [p.contact_name, p.phone, p.email].filter(Boolean);
        tr.innerHTML = `
            <td class="px-6 py-4">
                <p class="font-medium text-ink">${ptEsc(p.name)}</p>
                ${p.tax_id ? `<p class="text-xs text-body-muted font-mono">${ptEsc(p.tax_id)}</p>` : ''}
            </td>
            <td class="px-6 py-4">
                <span class="inline-flex items-center px-2 py-0.5 rounded-[0.375rem] bg-field text-xs text-ink">${ptEsc(TYPE_LABEL[p.partner_type] || '-')}</span>
            </td>
            <td class="px-6 py-4 text-ink/80">
                ${contact.length ? contact.map(c => `<div>${ptEsc(c)}</div>`).join('') : '<span class="text-body-muted">-</span>'}
            </td>
            <td class="px-6 py-4 text-ink/70 whitespace-normal">${p.address ? ptEsc(p.address) : '<span class="text-body-muted">-</span>'}</td>
            <td class="px-6 py-4">
                ${p.is_active === false
                ? '<span class="text-body-muted">ปิดใช้งาน</span>'
                : '<span class="text-green-400">ใช้งานอยู่</span>'}
            </td>
            <td class="px-6 py-4">
                <div class="flex items-center justify-end gap-1">
                    <button type="button" data-edit="${ptEsc(p._id)}" title="แก้ไข" aria-label="แก้ไข ${ptEsc(p.name)}"
                        class="text-ink hover:text-accent-ink transition-colors p-2">
                        <i class="fa-solid fa-pen"></i>
                    </button>
                    <button type="button" data-delete="${ptEsc(p._id)}" title="ลบ" aria-label="ลบ ${ptEsc(p.name)}"
                        class="text-ink hover:text-red-400 transition-colors p-2">
                        <i class="fa-solid fa-trash-can"></i>
                    </button>
                </div>
            </td>`;
        return tr;
    };

    const renderPtResults = () => {
        if (!ptTableBody) return;
        const term = (ptSearch && ptSearch.value || '').trim().toLowerCase();
        const type = ptFilterType ? ptFilterType.value : '';
        const status = ptFilterStatus ? ptFilterStatus.value : '';
        const rows = ptCache.filter(p => {
            if (type && p.partner_type !== type) return false;
            if (status === 'active' && p.is_active === false) return false;
            if (status === 'inactive' && p.is_active !== false) return false;
            if (!term) return true;
            return [p.name, p.tax_id, p.contact_name, p.phone, p.email, p.address]
                .some(v => String(v || '').toLowerCase().includes(term));
        });

        if (rows.length === 0) {
            const filtered = term || type || status;
            ptTableBody.innerHTML = ptStateRow(filtered ? 'ไม่พบคู่ค้าตามที่ค้นหา' : 'ยังไม่มีคู่ค้า — กด "เพิ่มคู่ค้า" หรือ "นำเข้า Excel" เพื่อเริ่มต้น');
            if (ptResultCount) ptResultCount.textContent = '';
            return;
        }
        const frag = document.createDocumentFragment();
        rows.forEach(p => frag.appendChild(ptRowMarkup(p)));
        ptTableBody.innerHTML = '';
        ptTableBody.appendChild(frag);
        if (ptResultCount) ptResultCount.textContent = `แสดง ${rows.length} จาก ${ptCache.length} รายการ`;
    };

    async function loadPartners() {
        if (!ptTableBody) return;
        renderPtSkeleton();
        try {
            const response = await authFetch(`${API_BASE_URL}/partners`);
            const result = await response.json();
            if (!result.success) {
                ptCache = [];
                ptTableBody.innerHTML = ptStateRow(ptEsc(result.message || 'ไม่สามารถโหลดข้อมูลได้'), 'text-red-400');
                return;
            }
            ptCache = result.partners || [];
            renderPtResults();
        } catch (err) {
            console.error('[PARTNERS] load error:', err);
            ptCache = [];
            ptTableBody.innerHTML = ptStateRow('เกิดข้อผิดพลาดในการโหลดข้อมูล', 'text-red-400');
        }
    }
    window.initPartners = loadPartners;

    // ==========================================
    // โมดัลเพิ่ม / แก้ไข
    // ==========================================
    const openPtModal = (p = null) => {
        if (!ptModal) return;
        ptEditingId = p ? p._id : null;
        $('pt-modal-title').innerHTML = `<i class="bi bi-people text-accent-ink"></i> ${p ? 'แก้ไขคู่ค้า' : 'เพิ่มคู่ค้า'}`;
        $('pt-name').value = p ? (p.name || '') : '';
        $('pt-type').value = p ? (p.partner_type || 'supplier') : 'supplier';
        $('pt-tax').value = p ? (p.tax_id || '') : '';
        $('pt-contact').value = p ? (p.contact_name || '') : '';
        $('pt-phone').value = p ? (p.phone || '') : '';
        $('pt-email').value = p ? (p.email || '') : '';
        $('pt-address').value = p ? (p.address || '') : '';
        $('pt-note').value = p ? (p.note || '') : '';
        $('pt-active').checked = p ? p.is_active !== false : true;
        ptModal.classList.remove('opacity-0', 'pointer-events-none');
        const c = ptModal.querySelector('.modal-content');
        if (c) c.classList.remove('scale-95');
        $('pt-name').focus();
    };

    const closePtModal = () => {
        if (!ptModal) return;
        ptModal.classList.add('opacity-0', 'pointer-events-none');
        const c = ptModal.querySelector('.modal-content');
        if (c) c.classList.add('scale-95');
        ptEditingId = null;
    };

    let ptSaving = false;
    async function submitPartner(e) {
        e.preventDefault();
        if (ptSaving) return;
        const body = {
            name: $('pt-name').value.trim(),
            partner_type: $('pt-type').value,
            tax_id: $('pt-tax').value.trim(),
            contact_name: $('pt-contact').value.trim(),
            phone: $('pt-phone').value.trim(),
            email: $('pt-email').value.trim(),
            address: $('pt-address').value.trim(),
            note: $('pt-note').value.trim(),
            is_active: $('pt-active').checked
        };
        if (!body.name) { showToast('กรุณาระบุชื่อคู่ค้า', 'error'); return; }
        ptSaving = true;
        try {
            // POST/PUT ไม่ retry อัตโนมัติ (authFetch retry เฉพาะ GET)
            const response = await authFetch(ptEditingId ? `${API_BASE_URL}/partners/${ptEditingId}` : `${API_BASE_URL}/partners`, {
                method: ptEditingId ? 'PUT' : 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(body)
            });
            const result = await response.json();
            if (!result.success) { showToast(result.message || 'บันทึกไม่สำเร็จ', 'error'); return; }
            showToast(ptEditingId ? 'แก้ไขคู่ค้าแล้ว' : 'เพิ่มคู่ค้าแล้ว');
            closePtModal();
            await loadPartners();
        } catch (err) {
            console.error('[PARTNERS] save error:', err);
            showToast('เกิดข้อผิดพลาดในการบันทึก', 'error');
        } finally {
            ptSaving = false;
        }
    }

    // การลบย้อนไม่ได้ ต้องผ่าน showConfirm เสมอ (ข้อ 11.12)
    function deletePartner(p) {
        showConfirm('ยืนยันลบคู่ค้า',
            `ต้องการลบ <strong>${ptEsc(p.name)}</strong> ออกจากทะเบียนคู่ค้าใช่ไหม? (ไม่กระทบผู้จัดจำหน่ายที่ใช้ซื้อสินค้า)`,
            async () => {
                try {
                    const response = await authFetch(`${API_BASE_URL}/partners/${p._id}`, { method: 'DELETE' });
                    const result = await response.json();
                    if (!result.success) { showToast(result.message || 'ลบไม่สำเร็จ', 'error'); return; }
                    showToast('ลบคู่ค้าแล้ว');
                    await loadPartners();
                } catch (err) {
                    console.error('[PARTNERS] delete error:', err);
                    showToast('เกิดข้อผิดพลาดในการลบ', 'error');
                }
            }, 'ลบ');
    }

    // ==========================================
    // นำเข้า Excel
    // ==========================================
    // หัวตารางที่รู้จัก (ไม่สนช่องว่าง/ตัวพิมพ์/เครื่องหมาย) → ชื่อฟิลด์ในระบบ
    const normHeader = (s) => String(s == null ? '' : s).toLowerCase().replace(/[\s_\-./()*]/g, '');
    const HEADER_ALIASES = {
        name: ['ชื่อคู่ค้า', 'ชื่อ', 'ชื่อบริษัท', 'ชื่อกิจการ', 'name', 'partner', 'partnername', 'company'],
        partner_type: ['ประเภท', 'ประเภทคู่ค้า', 'type', 'partnertype'],
        tax_id: ['เลขผู้เสียภาษี', 'เลขประจำตัวผู้เสียภาษี', 'เลขภาษี', 'เลขประจำตัวผู้เสียภาษีอากร', 'taxid', 'tax', 'taxno'],
        contact_name: ['ผู้ติดต่อ', 'ชื่อผู้ติดต่อ', 'contact', 'contactname'],
        phone: ['เบอร์โทร', 'เบอร์โทรศัพท์', 'โทรศัพท์', 'โทร', 'เบอร์', 'phone', 'tel', 'mobile'],
        email: ['อีเมล', 'อีเมลล์', 'email', 'e-mail'],
        address: ['ที่อยู่', 'address'],
        note: ['หมายเหตุ', 'note', 'remark', 'remarks']
    };
    const HEADER_LOOKUP = new Map();
    Object.entries(HEADER_ALIASES).forEach(([field, list]) => list.forEach(a => HEADER_LOOKUP.set(normHeader(a), field)));

    // เซลล์ → ข้อความ: ตัวเลขยาว (เลขภาษี) ไม่ให้กลายเป็นสัญกรณ์วิทยาศาสตร์ · เบอร์โทรที่ Excel ตัดเลข 0 หน้าทิ้ง ใส่คืนให้
    const cellText = (v, field) => {
        if (v == null) return '';
        if (typeof v === 'number') {
            const s = Number.isInteger(v) ? v.toFixed(0) : String(v);
            if (field === 'phone' && /^\d{8,9}$/.test(s)) return '0' + s;
            return s;
        }
        return String(v).trim();
    };

    async function readImportFile(file) {
        await window.ensureXlsxLoaded();
        let wb;
        if (/\.csv$/i.test(file.name)) {
            // CSV อ่านเป็นข้อความ UTF-8 เอง — ปล่อยให้ SheetJS เดารหัสอักขระจะได้ภาษาไทยเพี้ยน
            wb = XLSX.read(await file.text(), { type: 'string' });
        } else {
            wb = XLSX.read(await file.arrayBuffer(), { type: 'array' });
        }
        const ws = wb.Sheets[wb.SheetNames[0]];
        if (!ws) throw new Error('ไม่พบชีตในไฟล์');
        const grid = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '', raw: true });
        if (grid.length < 2) throw new Error('ไฟล์ไม่มีข้อมูล (ต้องมีหัวตาราง 1 แถว และข้อมูลอย่างน้อย 1 แถว)');

        const colField = (grid[0] || []).map(h => HEADER_LOOKUP.get(normHeader(h)) || null);
        if (!colField.includes('name')) throw new Error('ไม่พบคอลัมน์ "ชื่อคู่ค้า" ในแถวแรกของไฟล์ — ดาวน์โหลดไฟล์ตัวอย่างเพื่อดูรูปแบบ');

        const rows = [];
        for (let r = 1; r < grid.length; r++) {
            const obj = { __row: r + 1 }; // เลขแถวตามที่เห็นใน Excel (แถว 1 = หัวตาราง)
            let any = false;
            colField.forEach((field, c) => {
                if (!field) return;
                const text = cellText(grid[r][c], field);
                if (text) any = true;
                obj[field] = text;
            });
            if (any) rows.push(obj); // ข้ามแถวว่าง
        }
        if (rows.length === 0) throw new Error('ไม่พบแถวข้อมูลในไฟล์');
        return rows;
    }

    const setImpBusy = (busy) => {
        impBusy = busy;
        if (impFile) impFile.disabled = busy;
        if (impMode) impMode.disabled = busy;
    };

    const setConfirmEnabled = (on) => {
        if (!impConfirm) return;
        impConfirm.disabled = !on;
        impConfirm.style.opacity = on ? '' : '0.5';
        impConfirm.style.cursor = on ? '' : 'not-allowed';
    };

    const resetImport = () => {
        impRows = [];
        if (impFile) impFile.value = '';
        if (impMode) impMode.value = 'skip';
        if (impPreview) impPreview.classList.add('hidden');
        if (impSummary) impSummary.innerHTML = '';
        if (impErrors) impErrors.innerHTML = '';
        if (impErrorsWrap) impErrorsWrap.classList.add('hidden');
        setConfirmEnabled(false);
        setImpBusy(false);
    };

    const openImportModal = () => {
        if (!impModal) return;
        resetImport();
        impModal.classList.remove('opacity-0', 'pointer-events-none');
        const c = impModal.querySelector('.modal-content');
        if (c) c.classList.remove('scale-95');
    };

    const closeImportModal = () => {
        if (!impModal) return;
        impModal.classList.add('opacity-0', 'pointer-events-none');
        const c = impModal.querySelector('.modal-content');
        if (c) c.classList.add('scale-95');
    };

    const chip = (label, value, cls = 'text-ink') =>
        `<span class="inline-flex items-center gap-1.5 px-3 py-1 rounded-[0.5rem] bg-field text-xs"><span class="text-body-muted">${label}</span><span class="font-mono font-semibold ${cls}">${value.toLocaleString('th-TH')}</span></span>`;

    // ส่งแถวไปตรวจ (dry_run) แล้วแสดงผลสรุป — ยังไม่บันทึกอะไร
    async function previewImport() {
        if (!impRows.length || impBusy) return;
        setImpBusy(true);
        setConfirmEnabled(false);
        try {
            const response = await authFetch(`${API_BASE_URL}/partners/import`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ rows: impRows, mode: impMode.value, dry_run: true })
            });
            const result = await response.json();
            if (!result.success) { showToast(result.message || 'ตรวจไฟล์ไม่สำเร็จ', 'error'); return; }
            const s = result.summary;
            impSummary.innerHTML =
                chip('ทั้งหมด', s.total) + chip('เพิ่มใหม่', s.created, 'text-green-400') +
                chip('อัปเดต', s.updated, 'text-accent-ink') + chip('ข้าม (มีอยู่แล้ว)', s.skipped) +
                chip('มีปัญหา', s.failed, s.failed ? 'text-red-400' : 'text-ink');
            impErrors.innerHTML = (result.errors || []).map(e => `
                <tr><td class="px-3 py-2 font-mono text-ink">${ptEsc(e.row)}</td>
                <td class="px-3 py-2 text-ink">${ptEsc(e.name)}</td>
                <td class="px-3 py-2 text-red-400 whitespace-normal">${ptEsc(e.message)}</td></tr>`).join('');
            impErrorsWrap.classList.toggle('hidden', !(result.errors && result.errors.length));
            impPreview.classList.remove('hidden');
            setConfirmEnabled(s.created + s.updated > 0);
        } catch (err) {
            console.error('[PARTNERS] import preview error:', err);
            showToast('ตรวจไฟล์ไม่สำเร็จ กรุณาลองใหม่', 'error');
        } finally {
            setImpBusy(false);
        }
    }

    async function onImportFileChosen() {
        const file = impFile && impFile.files && impFile.files[0];
        impRows = [];
        impPreview.classList.add('hidden');
        setConfirmEnabled(false);
        if (!file) return;
        setImpBusy(true);
        try {
            impRows = await readImportFile(file);
            if (impRows.length > PT_MAX_IMPORT_ROWS) {
                impRows = [];
                showToast(`ไฟล์มี ${impRows.length || ''} แถว เกินที่นำเข้าได้ครั้งละ ${PT_MAX_IMPORT_ROWS} แถว กรุณาแบ่งไฟล์`, 'error');
                return;
            }
        } catch (err) {
            console.error('[PARTNERS] read file error:', err);
            showToast(err.message || 'อ่านไฟล์ไม่สำเร็จ', 'error');
            return;
        } finally {
            setImpBusy(false);
        }
        await previewImport();
    }

    async function confirmImport() {
        if (!impRows.length || impBusy) return;
        setImpBusy(true);
        setConfirmEnabled(false);
        try {
            // POST ไม่ retry อัตโนมัติ — กดซ้ำถูกกันด้วย impBusy
            const response = await authFetch(`${API_BASE_URL}/partners/import`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ rows: impRows, mode: impMode.value, dry_run: false })
            });
            const result = await response.json();
            if (!result.success) { showToast(result.message || 'นำเข้าไม่สำเร็จ', 'error'); setConfirmEnabled(true); return; }
            const s = result.summary;
            showToast(`นำเข้าเสร็จ: เพิ่ม ${s.created} · อัปเดต ${s.updated} · ข้าม ${s.skipped} · มีปัญหา ${s.failed}`, s.failed ? 'warning' : 'success');
            closeImportModal();
            await loadPartners();
        } catch (err) {
            console.error('[PARTNERS] import error:', err);
            showToast('นำเข้าไม่สำเร็จ กรุณาตรวจรายการแล้วลองใหม่', 'error');
        } finally {
            setImpBusy(false);
        }
    }

    // ไฟล์ตัวอย่าง: หัวตาราง + 2 แถวตัวอย่าง (แถวตัวอย่างต้องลบก่อนนำเข้าจริง)
    async function downloadTemplate() {
        try {
            await window.ensureXlsxLoaded();
            const aoa = [
                ['ชื่อคู่ค้า', 'ประเภท', 'เลขผู้เสียภาษี', 'ผู้ติดต่อ', 'เบอร์โทร', 'อีเมล', 'ที่อยู่', 'หมายเหตุ'],
                ['บริษัท ตัวอย่าง จำกัด', 'ผู้จัดจำหน่าย', '0105500000000', 'คุณสมชาย', '0812345678', 'sample@example.com', '123 ถ.ตัวอย่าง เขตตัวอย่าง กรุงเทพฯ 10100', 'ตัวอย่าง — ลบแถวนี้ก่อนนำเข้า'],
                ['ร้านตัวอย่างการค้า', 'ลูกค้าองค์กร', '', '', '', '', '', 'ประเภทใช้ได้: ผู้จัดจำหน่าย / ลูกค้าองค์กร / ทั้งสองอย่าง (เว้นว่าง = ผู้จัดจำหน่าย)']
            ];
            const ws = XLSX.utils.aoa_to_sheet(aoa);
            ws['!cols'] = [30, 16, 18, 18, 16, 26, 44, 50].map(w => ({ wch: w }));
            const wb = XLSX.utils.book_new();
            XLSX.utils.book_append_sheet(wb, ws, 'คู่ค้า');
            XLSX.writeFile(wb, 'แม่แบบนำเข้าคู่ค้า.xlsx');
        } catch (err) {
            console.error('[PARTNERS] template error:', err);
            showToast('สร้างไฟล์ตัวอย่างไม่สำเร็จ', 'error');
        }
    }

    // ==========================================
    // ผูก event
    // ==========================================
    if (ptSearch) {
        let t;
        ptSearch.addEventListener('input', () => { clearTimeout(t); t = setTimeout(renderPtResults, 200); });
    }
    if (ptFilterType) ptFilterType.addEventListener('change', renderPtResults);
    if (ptFilterStatus) ptFilterStatus.addEventListener('change', renderPtResults);

    const on = (id, ev, fn) => { const el = $(id); if (el) el.addEventListener(ev, fn); };
    on('btn-pt-add', 'click', () => openPtModal(null));
    on('btn-pt-close', 'click', closePtModal);
    on('btn-pt-cancel', 'click', closePtModal);
    on('btn-pt-import', 'click', openImportModal);
    on('btn-pt-import-close', 'click', closeImportModal);
    on('btn-pt-import-cancel', 'click', closeImportModal);
    on('btn-pt-template', 'click', downloadTemplate);
    on('pt-import-file', 'change', onImportFileChosen);
    on('pt-import-mode', 'change', previewImport); // เปลี่ยนโหมดแล้วตรวจใหม่ให้ตัวเลขตรงกับที่จะเกิดขึ้นจริง
    on('btn-pt-import-confirm', 'click', confirmImport);
    if (ptForm) ptForm.addEventListener('submit', submitPartner);

    [ptModal, impModal].forEach(m => {
        if (m) m.addEventListener('click', (e) => { if (e.target === m) (m === ptModal ? closePtModal : closeImportModal)(); });
    });
    document.addEventListener('keydown', (e) => {
        if (e.key !== 'Escape') return;
        if (ptModal && !ptModal.classList.contains('pointer-events-none')) closePtModal();
        if (impModal && !impModal.classList.contains('pointer-events-none')) closeImportModal();
    });

    // แถวถูกสร้างใหม่ทุกครั้งที่โหลด จึงดักที่ tbody ครั้งเดียวแทนการผูกทีละปุ่ม
    if (ptTableBody) {
        ptTableBody.addEventListener('click', (e) => {
            const editBtn = e.target.closest('[data-edit]');
            if (editBtn) {
                const p = ptCache.find(x => String(x._id) === String(editBtn.dataset.edit));
                if (p) openPtModal(p);
                return;
            }
            const delBtn = e.target.closest('[data-delete]');
            if (delBtn) {
                const p = ptCache.find(x => String(x._id) === String(delBtn.dataset.delete));
                if (p) deletePartner(p);
            }
        });
    }
})();
