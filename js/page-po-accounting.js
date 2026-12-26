// PO System + PO History + Accounting & Finance Module + Connected PO Workflow (แจ้งของถึงสาขา/ตรวจสอบนำเข้า ฝั่งเชื่อมกับ PO)
// แยกออกมาจาก script.js — โหลดแบบ dynamic เฉพาะตอนเปิดหน้า "ระบบสั่งซื้อ PO", "ตรวจรับของเข้า", "ระบบบัญชีและการเงิน", "แจ้งของถึงสาขา" หรือ "ตรวจสอบนำเข้า" ครั้งแรกเท่านั้น
// พึ่งพา window.authFetch, window.showToast, window.showConfirm, window.setPoRowValue, window.setSelectOptions,
// window.ensureMasterDataLoaded, window.fetchProducts, window.loadDashboardData, window.populateApproveImportBranchFilter,
// window.loadMyArrivalReports, window.checkedImeis/duplicateImeisDb/pendingChecks, API_BASE_URL (global จาก script.js)
(function () {
    // ==========================================
    // PO System Logic (ระบบสั่งซื้อและรับสินค้า)
    // ==========================================

    // สลับ list-wrap/cards ให้ตรงมุมมองที่จำไว้ - ต้องเรียกตอนวาดโครงร่างด้วย ไม่ใช่แค่ตอน render ข้อมูลจริง
    // ไม่งั้นถ้าจำโหมดการ์ดไว้ โครงร่างจะไปวาดใน wrap ที่ยังซ่อนอยู่ (ผู้ใช้เห็นพื้นที่ว่างจนกว่า fetch จะเสร็จ)
    const syncViewWrapVisibility = (prefix, mode) => {
        const listWrap = document.getElementById(`${prefix}-view-list-wrap`);
        const cardsWrap = document.getElementById(`${prefix}-view-cards`);
        if (listWrap) listWrap.classList.toggle('hidden', mode !== 'list');
        if (cardsWrap) cardsWrap.classList.toggle('hidden', mode !== 'card');
    };

    let poItemCount = 0;

    const calculatePOTotal = () => {
        const rows = document.querySelectorAll('.po-item-row');
        let totalItems = rows.length;
        let totalQty = 0;
        let grandTotal = 0;

        rows.forEach(row => {
            const qty = Number(row.querySelector('[name="po_item_qty"]').value) || 0;
            const cost = Number(row.querySelector('[name="po_item_cost"]').value) || 0;
            totalQty += qty;
            grandTotal += (qty * cost);
        });

        const elTotalItems = document.getElementById('po-total-items');
        const elTotalQty = document.getElementById('po-total-qty');
        const elGrandTotal = document.getElementById('po-grand-total');

        if (elTotalItems) elTotalItems.textContent = totalItems.toLocaleString();
        if (elTotalQty) elTotalQty.textContent = totalQty.toLocaleString();
        if (elGrandTotal) elGrandTotal.textContent = '฿' + grandTotal.toLocaleString();
        renderPoDiscountSummary();
    };

    // ส่วนลดจากเคลมที่ผู้ใช้กด "ใช้ส่วนลด" ไว้ในฟอร์ม แยกตามชนิดสินค้า — claims = ใบเคลมที่ยังไม่ถูกใช้ของ Supplier ที่เลือก
    const poClaimState = { device: { claims: [], applied: false }, accessory: { claims: [], applied: false } };
    const poClaimKinds = { device: 'เครื่อง (มือถือ / แท็บเล็ต)', accessory: 'อุปกรณ์เสริม' };
    const poClaimTotal = (kind) => poClaimState[kind].claims.reduce((t, c) => t + (Number(c.amount) || 0), 0);
    const poKindSubtotal = (kind) => {
        let t = 0;
        document.querySelectorAll('.po-item-row').forEach(row => {
            if ((row.dataset.kind === 'accessory' ? 'accessory' : 'device') !== kind) return;
            t += (Number(row.querySelector('[name="po_item_qty"]').value) || 0) * (Number(row.querySelector('[name="po_item_cost"]').value) || 0);
        });
        return t;
    };
    const poFmtBaht = (n) => '฿' + (Number(n) || 0).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

    // สรุปยอดใต้รายการสินค้า: ยอดสินค้า − ส่วนลด (เครื่อง / อุปกรณ์เสริม) = ยอดสุทธิ — โชว์เฉพาะตอนมีการใช้ส่วนลด
    function renderPoDiscountSummary() {
        const box = document.getElementById('po-discount-summary');
        if (!box) return;
        const kinds = Object.keys(poClaimKinds).filter(k => poClaimState[k].applied);
        if (!kinds.length) { box.classList.add('hidden'); box.innerHTML = ''; return; }
        const gross = poKindSubtotal('device') + poKindSubtotal('accessory');
        const disc = kinds.reduce((t, k) => t + poClaimTotal(k), 0);
        const lines = kinds.map(k => {
            const over = poClaimTotal(k) > poKindSubtotal(k) + 0.01;
            return `<div class="flex items-center justify-between gap-3"><span class="text-ink/70">ส่วนลดสำหรับ${poClaimKinds[k]}</span>
                <span class="font-mono ${over ? 'text-state-danger' : 'text-state-ok'}">− ${poFmtBaht(poClaimTotal(k))}</span></div>
                ${over ? `<p class="text-[11px] text-state-danger">ส่วนลดมากกว่ายอด${poClaimKinds[k]}ในใบ — เพิ่มรายการหรือยกเลิกการใช้ส่วนลด</p>` : ''}`;
        }).join('');
        box.classList.remove('hidden');
        box.innerHTML = `<div class="elev-field bg-field rounded-xl px-4 py-3 text-xs space-y-1.5">
            <div class="flex items-center justify-between gap-3"><span class="text-ink/70">ยอดสินค้า</span><span class="font-mono text-ink">${poFmtBaht(gross)}</span></div>
            ${lines}
            <div class="flex items-center justify-between gap-3 pt-1.5 border-t border-divider"><span class="text-ink font-semibold">ยอดสุทธิที่ต้องจ่าย</span>
                <span class="font-mono font-semibold text-sm text-ink">${poFmtBaht(Math.max(0, gross - disc))}</span></div></div>`;
    }
    document.addEventListener('input', (e) => {
        if (e.target && e.target.closest && e.target.closest('.po-item-row')) renderPoDiscountSummary();
    });

    // วงเงินคงเหลือของ Supplier ที่เลือกในฟอร์มสร้างใบสั่งซื้อ
    // ใช้ไป = ยอดค้างจ่ายของ PO ที่ยังไม่ยกเลิก (endpoint เดียวกับหน้าตั้งค่า) — Supplier ที่ยังไม่ตั้งวงเงินจะไม่แสดงอะไร
    // ส่วนลดจากเคลมของ Supplier ที่เลือก แสดงใต้ช่องเลือก Supplier แยกตามชนิดสินค้า (มีส่วนลดชนิดไหนก็โชว์ชนิดนั้น)
    let poClaimDiscReqId = 0;
    const paintPoClaimDiscounts = () => {
        const box = document.getElementById('po-claim-discount');
        if (!box) return;
        const kinds = Object.keys(poClaimKinds).filter(k => poClaimState[k].claims.length);
        box.classList.toggle('hidden', !kinds.length);
        if (!kinds.length) { box.innerHTML = ''; renderPoDiscountSummary(); return; }
        const rows = kinds.map(kind => {
            const st = poClaimState[kind];
            return `<div class="space-y-1">
                <div class="flex items-center justify-between gap-3"><span class="text-ink/70"><i class="fa-solid fa-tag mr-1"></i>ส่วนลดจากเคลม <span class="text-ink font-semibold">สำหรับ${poClaimKinds[kind]}</span></span>
                    <span class="font-mono font-semibold text-sm text-state-ok">${poFmtBaht(poClaimTotal(kind))}</span></div>
                <p class="text-[11px] text-ink/70">${st.claims.map(c => `${poEsc(c.claim_no)} (${poFmtBaht(c.amount)}${c.po_number ? ` · อ้างอิง ${poEsc(c.po_number)}` : ''})`).join(' · ')}</p>
                <button type="button" data-claim-kind="${kind}" aria-pressed="${st.applied}"
                    class="btn-po-use-claim w-full py-1.5 rounded-lg text-xs font-semibold transition-colors flex items-center justify-center gap-1.5 ${st.applied ? 'bg-primary text-on-primary' : 'bg-chip/60 text-ink hover:bg-line'}">
                    <i class="fa-solid ${st.applied ? 'fa-circle-check' : 'fa-ticket'}"></i>${st.applied ? `ใช้ส่วนลดแล้ว — หักจากยอด${poClaimKinds[kind]} (กดเพื่อยกเลิก)` : `ใช้ส่วนลด หักจากยอด${poClaimKinds[kind]}`}</button></div>`;
        });
        box.innerHTML = `<div class="elev-field bg-field rounded-xl px-4 py-2.5 mt-2 text-xs space-y-3">${rows.join('')}</div>`;
        renderPoDiscountSummary();
    };
    document.addEventListener('click', (e) => {
        const btn = e.target && e.target.closest && e.target.closest('.btn-po-use-claim');
        if (!btn) return;
        const st = poClaimState[btn.dataset.claimKind];
        if (!st) return;
        st.applied = !st.applied;
        paintPoClaimDiscounts();
    });
    const refreshPoClaimDiscounts = async (supplierName) => {
        // เปลี่ยน Supplier / เริ่มฟอร์มใหม่ = ล้างการกดใช้ส่วนลดเดิมทิ้งเสมอ (ส่วนลดผูกกับ Supplier)
        Object.values(poClaimState).forEach(st => { st.claims = []; st.applied = false; });
        paintPoClaimDiscounts();
        if (!supplierName) return;
        const reqId = ++poClaimDiscReqId;
        try {
            const res = await authFetch(`${API_BASE_URL}/suppliers/claim-discounts?supplier_name=${encodeURIComponent(supplierName)}`);
            const json = await res.json();
            if (reqId !== poClaimDiscReqId || !json.success) return;
            Object.keys(poClaimState).forEach(kind => {
                // เฉพาะใบเคลมที่ยังไม่เคยถูกใช้หักใบสั่งซื้อ
                poClaimState[kind].claims = ((json.data[kind] && json.data[kind].claims) || []).filter(c => c.id && !c.applied_po && c.amount > 0);
            });
            paintPoClaimDiscounts();
        } catch (err) {
            console.error('Error loading supplier claim discounts:', err);
        }
    };

    let poCreditReqId = 0;
    const refreshPoSupplierCredit = async (supplierName) => {
        refreshPoClaimDiscounts(supplierName);
        const box = document.getElementById('po-supplier-credit');
        if (!box) return;
        const reqId = ++poCreditReqId; // กันผลของ request เก่ามาทับเมื่อผู้ใช้เปลี่ยน Supplier เร็วๆ
        const sup = ((window.masterDataCache && window.masterDataCache.suppliers) || []).find(x => x.name === supplierName);
        const limit = sup ? Number(sup.credit_limit) : NaN;
        if (!supplierName || !(limit > 0)) {
            box.classList.toggle('hidden', !supplierName);
            box.innerHTML = supplierName
                ? '<p class="text-xs text-body-muted mt-1">ยังไม่ได้ตั้งวงเงินของ Supplier นี้ (ตั้งได้ที่ ตั้งค่าข้อมูลพื้นฐาน → ผู้จัดจำหน่าย)</p>'
                : '';
            return;
        }
        let used = 0;
        try {
            const res = await authFetch(`${API_BASE_URL}/suppliers/credit-usage`);
            const json = await res.json();
            if (json.success && json.data[supplierName]) used = json.data[supplierName].used || 0;
        } catch (err) {
            console.error('Error loading supplier credit usage:', err);
        }
        if (reqId !== poCreditReqId) return;

        const fmt = (n) => '฿' + (Number(n) || 0).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
        const pct = (used / limit) * 100;
        const remaining = limit - used;
        const tone = pct >= 100 ? 'text-state-danger' : pct >= 80 ? 'text-state-pending' : 'text-state-ok';
        const bar = pct >= 100 ? 'bg-state-danger' : pct >= 80 ? 'bg-state-pending' : 'bg-state-ok';
        box.classList.remove('hidden');
        box.innerHTML = `
            <div class="elev-field bg-field rounded-xl px-4 py-3 mt-2 space-y-2">
                <div class="flex items-center justify-between gap-3 text-xs">
                    <span class="text-ink/70">วงเงินคงเหลือ</span>
                    <span class="font-mono font-semibold text-sm ${remaining < 0 ? 'text-state-danger' : 'text-ink'}">${fmt(remaining)}</span>
                </div>
                <div class="h-1.5 rounded-full bg-chip/60 overflow-hidden" role="progressbar" aria-label="วงเงินที่ใช้ไปของ ${poEsc(supplierName)}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.min(100, Math.round(pct))}">
                    <div class="h-full rounded-full ${bar}" style="width:${Math.min(100, pct)}%"></div>
                </div>
                <div class="flex items-center justify-between gap-3 text-[11px] text-ink/70">
                    <span>ใช้ไป <span class="font-mono font-semibold ${tone}">${pct.toFixed(1)}%</span> (${fmt(used)})</span>
                    <span>จากวงเงิน <span class="font-mono text-ink">${fmt(limit)}</span></span>
                </div>
            </div>`;
    };
    document.addEventListener('change', (e) => {
        if (e.target && e.target.id === 'po-supplier') refreshPoSupplierCredit(e.target.value);
    });

    // Note: window.initAccountingPO has been consolidated below to prevent duplicate declarations and overwriting issues.

    const poEsc = (s) => String(s == null ? '' : s)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

    // ==========================================
    // แคตตาล็อกสินค้าสำหรับช่องรหัสของอุปกรณ์เสริม
    // ==========================================
    // อุปกรณ์เสริมรุ่นเดียวกันใช้ "รหัสเดียวกันทุกชิ้น" — รหัสคือตัวระบุรุ่น ไม่ใช่ตัวระบุชิ้น
    // (ต่างจากมือถือที่แต่ละเครื่องมี IMEI ของตัวเอง)
    //
    // เรื่องนี้สำคัญมากเพราะตอนนำเข้าสต็อก executeFinalizeImport ใน routes/api.js ใช้
    //     Product.findOne({ product_code: item.product_code })
    // เป็นตัวตัดสินว่าจะ "บวกจำนวนเข้าสินค้าเดิม" หรือ "สร้างสินค้าใหม่"
    // ถ้าสั่งหูฟังรุ่นเดิมรอบใหม่แล้วได้รหัสใหม่ สต็อกจะแตกเป็นคนละตัวสินค้า นับรวมไม่ได้อีกเลย
    // จึงห้ามสุ่มรหัสให้อุปกรณ์เสริมเด็ดขาด ต้องให้ผู้ใช้เลือกรหัสเดิมหรือกำหนดเอง
    let poProductCatalog = null;        // Map: product_code -> { code, name, unitName, isDevice }
    let poCatalogPromise = null;

    const poIsDeviceProduct = (p) => {
        const unitName = (p.unit_id && p.unit_id.name) || '';
        const hasImei = (p.stock_balances || []).some(b => (b.imeis || []).length > 0);
        return unitName === 'เครื่อง' || hasImei;
    };

    // โหลดครั้งเดียวและเฉพาะตอนมีคนเพิ่มแถวอุปกรณ์เสริมจริงๆ
    // หน้าที่ไม่เคยแตะอุปกรณ์เสริมจึงไม่ต้องจ่ายค่าโหลดรายการสินค้าทั้งระบบ
    const loadPoProductCatalog = () => {
        if (poProductCatalog) return Promise.resolve(poProductCatalog);
        if (poCatalogPromise) return poCatalogPromise;

        poCatalogPromise = (async () => {
            let list = null;
            // ถ้าหน้าอื่นโหลดรายการสินค้าไว้แล้ว ใช้ของเดิม ไม่ยิงซ้ำ
            if (typeof allProductsCache !== 'undefined' && Array.isArray(allProductsCache) && allProductsCache.length > 0) {
                list = allProductsCache;
            } else {
                try {
                    const res = await authFetch(`${API_BASE_URL}/products`);
                    const json = await res.json();
                    list = (json.success && Array.isArray(json.data)) ? json.data : [];
                } catch (err) {
                    console.error('[PO] โหลดรายการสินค้าเพื่อค้นรหัสอุปกรณ์เสริมไม่สำเร็จ:', err);
                    list = [];
                    poCatalogPromise = null; // ให้ลองใหม่ได้ในครั้งถัดไป
                    return null;            // null = ยังไม่รู้ข้อมูล (ต่างจาก Map ว่างที่แปลว่า "ไม่มีสินค้าเลย")
                }
            }

            const map = new Map();
            list.forEach(p => {
                if (!p.product_code) return;
                if (map.has(p.product_code)) return;
                map.set(p.product_code, {
                    code: p.product_code,
                    name: p.name || '',
                    unitName: (p.unit_id && p.unit_id.name) || '',
                    isDevice: poIsDeviceProduct(p),
                    inStock: true
                });
            });

            // รวมรหัสที่เคยจดไว้ใน master data (ProductName) ด้วย — พวกที่สั่งไปแล้วแต่ของยังไม่ถึง
            // จึงยังไม่มีเอกสาร Product ถ้าไม่เอามาแสดง คนจะหารหัสที่ตัวเองเพิ่งตั้งไม่เจอ
            // แล้วตั้งรหัสใหม่ซ้ำ จนสต็อกแตกเป็นสองตัวตอนของถึง
            (window.masterDataCache?.productNames || []).forEach(x => {
                const code = (x.code || '').trim();
                if (!code || map.has(code)) return;   // ของจริงในสต็อกมาก่อนเสมอ
                map.set(code, {
                    code,
                    name: x.name || '',
                    unitName: '',
                    isDevice: false,
                    inStock: false            // ยังไม่มีสต็อกจริง ใช้บอกผู้ใช้ให้ตรงความจริง
                });
            });

            poProductCatalog = map;
            refreshAccessoryDatalists();
            return map;
        })();

        return poCatalogPromise;
    };

    // datalist ของ "ชื่อสินค้า" ใช้ร่วมกันทุกแถว แทนการโคลนต่อแถว
    // (ช่องรหัสไม่ใช้ datalist แล้ว — เปลี่ยนไปใช้ combobox ที่กดดูรายการทั้งหมดได้ ดู buildAccessoryRow)
    const ensureAccessoryDatalists = () => {
        const form = document.getElementById('form-create-po');
        if (!form || document.getElementById('dl-po-accessory-names')) return;
        const holder = document.createElement('div');
        holder.className = 'hidden';
        holder.innerHTML = '<datalist id="dl-po-accessory-names"></datalist>';
        form.appendChild(holder);
        refreshAccessoryDatalists();
    };

    function refreshAccessoryDatalists() {
        const dlNames = document.getElementById('dl-po-accessory-names');
        if (!dlNames) return;

        // เสนอเฉพาะสินค้าที่ไม่ใช่มือถือ — รหัสของมือถือคือ IMEI รายเครื่อง เอามาใช้ซ้ำไม่ได้
        const accessories = poProductCatalog
            ? [...poProductCatalog.values()].filter(p => !p.isDevice)
            : [];

        // ชื่อ: รวมของที่มีในสต็อกอยู่แล้ว กับชื่อใน master data
        const names = new Set(accessories.map(p => p.name).filter(Boolean));
        (window.masterDataCache?.productNames || []).forEach(x => names.add(x.name || x));
        dlNames.innerHTML = [...names].map(n => `<option value="${poEsc(n)}"></option>`).join('');
    }

    // ไม่ใส่แถวตั้งต้นให้ตอนเปิดหน้าต่างแล้ว เพราะมีสินค้าสองชนิดให้เลือก
    // การเดาว่าผู้ใช้จะสั่งมือถือเสมอ ทำให้คนที่จะสั่งอุปกรณ์เสริมต้องมาลบแถวทิ้งก่อนทุกครั้ง
    // ตอนไม่มีแถวเลยจึงขึ้นข้อความบอกให้เลือกชนิดที่ต้องการแทน
    const syncPoItemsEmptyState = () => {
        const container = document.getElementById('po-items-container');
        if (!container) return;

        const hasRows = !!container.querySelector('.po-item-row');

        // เครื่องกับอุปกรณ์เสริมสั่งรวมใบเดียวกันไม่ได้ — เลือกชนิดไหนแล้วซ่อนปุ่มของอีกชนิด
        // ลบแถวหมดเมื่อไหร่ปุ่มกลับมาให้เลือกใหม่
        const hasDevice = !!container.querySelector('.po-item-row[data-kind="device"]');
        const hasAccessory = !!container.querySelector('.po-item-row[data-kind="accessory"]');
        document.getElementById('btn-add-po-item')?.classList.toggle('hidden', hasAccessory && !hasDevice);
        document.getElementById('btn-add-po-accessory')?.classList.toggle('hidden', hasDevice && !hasAccessory);

        const existing = container.querySelector('#po-items-empty');

        if (hasRows) {
            if (existing) existing.remove();
            return;
        }
        if (existing) return;

        const empty = document.createElement('div');
        empty.id = 'po-items-empty';
        // ห้ามมีคลาส po-item-row เด็ดขาด ไม่งั้นจะถูกนับเป็นรายการสินค้าตอนคิดยอดและตอนบันทึก
        empty.className = 'elev-card bg-surface-tile-3 rounded-xl py-8 px-4 text-center';
        empty.innerHTML = `
            <i class="fa-solid fa-box-open text-body-muted text-xl"></i>
            <p class="text-sm text-ink mt-2">ยังไม่มีรายการสินค้า</p>
            <p class="text-xs text-body-muted mt-1">เลือกชนิดสินค้าที่ต้องการเพิ่มจากปุ่มด้านล่าง</p>
        `;
        container.appendChild(empty);
    };

    // หน่วยนับเริ่มต้นตามชนิดของแถว — มือถือ/แท็บเล็ต = "เครื่อง", อุปกรณ์เสริม = "ชิ้น"
    // สั่งงานด้วย chip.click() ไม่ใช่เซ็ต value ตรงๆ เพื่อให้ไฮไลต์ปุ่มกับค่าที่เก็บไว้
    // ถูกตั้งด้วยตรรกะเดียวกับตอนผู้ใช้กดเอง จะได้ไม่มีทางเพี้ยนจากกัน
    // ถ้า master data ไม่มีหน่วยนั้นก็ไม่ตั้งอะไรเลย ดีกว่าเก็บชื่อหน่วยที่ระบบไม่รู้จัก
    // (ตอนนำเข้าสต็อก executeFinalizeImport หา ProductUnit จากชื่อ ถ้าไม่เจอจะได้ unit_id เป็น null)
    const applyDefaultUnit = (row, kind) => {
        const wanted = kind === 'accessory' ? 'ชิ้น' : 'เครื่อง';
        const group = row.querySelector('.po-chip-group[data-target="po_item_unit"]');
        if (!group) return;
        const chip = [...group.querySelectorAll('.po-chip')]
            .find(c => c.getAttribute('data-value') === wanted);
        if (chip) chip.click();
    };

    // ผูกพฤติกรรมที่แถวทุกชนิดมีเหมือนกัน: ปุ่มลบแถว และการคิดยอด (จำนวน × ราคาทุน)
    const bindPoRowCommon = (row) => {
        const deleteBtn = row.querySelector('.btn-delete-row');
        if (deleteBtn) {
            deleteBtn.addEventListener('click', () => {
                row.remove();
                syncPoItemsEmptyState();
                calculatePOTotal();
            });
        }

        const inputQty = row.querySelector('[name="po_item_qty"]');
        const inputCost = row.querySelector('[name="po_item_cost"]');
        const labelTotal = row.querySelector('.po-row-total');
        if (!inputQty || !inputCost || !labelTotal) return;

        const updateRowTotal = () => {
            const q = Number(inputQty.value) || 0;
            const c = Number(inputCost.value) || 0;
            labelTotal.textContent = '฿' + (q * c).toLocaleString();
            calculatePOTotal();
        };

        inputQty.addEventListener('input', updateRowTotal);
        inputCost.addEventListener('input', updateRowTotal);
    };

    // แบบฟอร์มอุปกรณ์เสริม — รหัสสินค้า / ชื่อสินค้า / ราคาทุน / ราคาขาย / จำนวน / หน่วยนับ
    // ต่างจากแบบฟอร์มมือถือตรงที่:
    //   - ชื่อสินค้าเป็นช่องพิมพ์ + datalist ไม่ใช่ <select> เพราะชื่ออุปกรณ์เสริมมีหางยาว
    //     และไม่ได้อยู่ใน master productNames ทั้งหมด ถ้าล็อกเป็น select จะกรอกของใหม่ไม่ได้เลย
    //   - รหัสสินค้าเป็นช่องกรอกจริง (ของมือถือซ่อนไว้แล้วเดาจาก master) ปล่อยว่างได้ เดี๋ยวระบบสุ่ม SKU ให้
    //   - ไม่มีหมวดหมู่ / สี / ความจุ และไม่มีตัวเลือก IMEI (บังคับ track_imei = false)
    const buildAccessoryRow = (row, id) => {
        const unitChips = (window.masterDataCache?.productUnits || []).map(u => u.name);

        row.innerHTML = `
            <button type="button" aria-label="ลบรายการนี้" class="btn-delete-row absolute top-2 right-2 w-6 h-6 rounded-md bg-surface-tile-2 text-red-500 hover:bg-red-500/20 flex items-center justify-center transition-all z-10"><i class="fa-solid fa-xmark text-[10px]"></i></button>

            <div class="flex flex-col gap-4">
                <!-- ช่องซ่อนที่โค้ดส่วนกลางยังอ่านอยู่ — อุปกรณ์เสริมไม่ใช้ค่าพวกนี้ แต่ต้องมีให้ querySelector เจอ -->
                <input type="hidden" name="po_item_category" value="">
                <input type="hidden" name="po_item_color" value="">
                <input type="hidden" name="po_item_capacity" value="">
                <input type="hidden" name="po_item_unit" value="">
                <input type="checkbox" name="po_item_track_imei" class="hidden" id="track_imei_${id}">

                <div class="flex items-center gap-2 pb-1">
                    <span class="elev-chip px-2.5 py-1 rounded-full bg-field text-[11px] text-body-muted flex items-center gap-1.5">
                        <i class="fa-solid fa-headphones text-[10px]"></i> อุปกรณ์เสริม
                    </span>
                </div>

                <!-- รหัสสินค้า & ชื่อสินค้า -->
                <div class="grid grid-cols-1 md:grid-cols-2 gap-5">
                    <div class="space-y-2">
                        <label for="po-acc-code-${id}" class="text-ink font-medium flex items-center gap-2 text-xs"><i class="fa-solid fa-barcode text-ink"></i> รหัสสินค้า <span class="text-red-500">*</span></label>
                        <!-- combobox: กดดูรายการทั้งหมดได้ หรือพิมพ์ค้นหาก็ได้ (ค้นได้ทั้งรหัสและชื่อ)
                             ไม่ใช้ <datalist> เพราะกดเปิดดูรายการทั้งหมดยาก และจัดสไตล์ไม่ได้เลย -->
                        <div class="relative po-acc-combo">
                            <input type="text" id="po-acc-code-${id}" name="po_item_code" autocomplete="off"
                                role="combobox" aria-expanded="false" aria-autocomplete="list"
                                aria-controls="po-acc-code-list-${id}"
                                placeholder="เลือกรหัสเดิม หรือกำหนดรหัสใหม่"
                                class="elev-field w-full pl-4 pr-10 py-2.5 rounded-xl bg-field text-ink focus:ring-2 focus:ring-accent-ink focus:outline-none transition-all placeholder-ink-muted-48 text-sm">
                            <button type="button" tabindex="-1" aria-label="แสดงรายการรหัสสินค้าที่มีอยู่"
                                class="po-acc-combo-toggle absolute inset-y-0 right-0 flex items-center px-3 text-body-muted hover:text-ink transition-colors">
                                <i class="fa-solid fa-chevron-down text-xs"></i>
                            </button>
                            <ul id="po-acc-code-list-${id}" role="listbox" tabindex="-1"
                                class="po-acc-combo-list hidden absolute z-50 left-0 right-0 mt-1 max-h-56 overflow-y-auto rounded-xl bg-elevated border border-line-strong shadow-[0_10px_40px_rgba(0,0,0,0.5)] p-1.5"></ul>
                        </div>
                        <p class="po-acc-code-hint text-[11px] text-body-muted">อุปกรณ์เสริมรุ่นเดียวกันต้องใช้รหัสเดียวกันทุกชิ้น เพื่อให้สต็อกรวมเป็นตัวเดียว</p>
                    </div>
                    <div class="space-y-2">
                        <label for="po-acc-name-${id}" class="text-ink font-medium flex items-center gap-2 text-xs"><i class="fa-solid fa-box-open text-ink"></i> ชื่อสินค้า <span class="text-red-500">*</span></label>
                        <input type="text" id="po-acc-name-${id}" name="po_item_name" list="dl-po-accessory-names" autocomplete="off"
                            placeholder="เช่น หูฟัง AirPods Pro, ฟิล์มกระจก"
                            class="elev-field w-full px-4 py-2.5 rounded-xl bg-field text-ink focus:ring-2 focus:ring-accent-ink focus:outline-none transition-all placeholder-ink-muted-48 text-sm">
                    </div>
                </div>

                <!-- ราคาทุน (ราคาขายกำหนดตอนตรวจรับ/อนุมัตินำเข้า ไม่กรอกในใบสั่งซื้อ) -->
                <div class="grid grid-cols-1 gap-5">
                    <div class="space-y-2">
                        <label for="po-acc-cost-${id}" class="text-ink font-medium flex items-center gap-2 text-xs"><i class="fa-solid fa-tag text-ink"></i> ราคาทุน <span class="text-red-500">*</span></label>
                        <input type="number" id="po-acc-cost-${id}" name="po_item_cost" required min="0" placeholder="0"
                            class="elev-field w-full px-4 py-2.5 rounded-xl bg-field text-ink focus:ring-2 focus:ring-accent-ink focus:outline-none transition-all placeholder-ink-muted-48 text-sm">
                        <div class="flex gap-1.5 flex-wrap pt-1">
                            ${[50, 100, 250, 500].map(p => `<button type="button" class="elev-chip px-2.5 py-1 bg-field text-body-muted rounded-full text-[11px] hover:text-accent-ink hover:ring-1 hover:ring-accent-ink transition-all" onclick="const i = this.parentElement.previousElementSibling; i.value='${p}'; i.dispatchEvent(new Event('input'))">${p.toLocaleString()}</button>`).join('')}
                        </div>
                    </div>
                </div>

                <!-- จำนวน & หน่วยนับ -->
                <div class="grid grid-cols-2 gap-5 items-start border-t border-line pt-4 mt-2">
                    <div class="space-y-2">
                        <label for="po-acc-qty-${id}" class="text-ink font-medium flex items-center gap-2 text-xs"><i class="fa-solid fa-cubes text-ink"></i> จำนวน <span class="text-red-500">*</span></label>
                        <input type="number" id="po-acc-qty-${id}" name="po_item_qty" required min="1" value="1"
                            class="elev-field w-full px-4 py-2.5 rounded-xl bg-field text-ink focus:ring-2 focus:ring-accent-ink focus:outline-none transition-all text-sm">
                    </div>
                    <div class="space-y-2">
                        <label class="text-ink font-medium flex items-center gap-2 text-xs"><i class="fa-solid fa-box text-ink"></i> หน่วยนับ <span class="text-red-500">*</span></label>
                        <div class="flex flex-wrap gap-2 po-chip-group" data-target="po_item_unit">
                            ${unitChips.map(u => `<button type="button" class="elev-field px-4 py-2.5 rounded-xl bg-field text-body-muted text-sm hover:ring-1 hover:ring-accent-ink hover:text-ink transition-colors po-chip" data-value="${poEsc(u)}">${poEsc(u)}</button>`).join('')}
                        </div>
                    </div>
                </div>

                <div class="elev-card text-center text-xs text-body-muted mt-2 p-2.5 bg-surface-tile-3 rounded-xl">
                     รวม: <span class="po-row-total text-ink font-bold font-mono">฿0</span>
                </div>
            </div>
        `;

        // ชิปหน่วยนับ — เขียนค่าลง input ที่ data-target ชี้ไป (ไวยากรณ์เดียวกับแถวมือถือ)
        const unitGroup = row.querySelector('.po-chip-group[data-target="po_item_unit"]');
        if (unitGroup) {
            const hiddenUnit = row.querySelector('[name="po_item_unit"]');
            const chips = unitGroup.querySelectorAll('.po-chip');
            chips.forEach(chip => {
                chip.addEventListener('click', () => {
                    chips.forEach(c => {
                        c.classList.remove('ring-2', 'ring-accent-ink', 'text-accent-ink', 'apple-active-neutral');
                        c.classList.add('border-line', 'text-body-muted');
                    });
                    chip.classList.remove('border-line', 'text-body-muted');
                    chip.classList.add('ring-2', 'ring-accent-ink', 'text-accent-ink', 'apple-active-neutral');
                    if (hiddenUnit) {
                        hiddenUnit.value = chip.getAttribute('data-value');
                        hiddenUnit.dispatchEvent(new Event('change'));
                    }
                });
            });
        }

        const accName = row.querySelector('[name="po_item_name"]');
        const accCode = row.querySelector('[name="po_item_code"]');
        const accHint = row.querySelector('.po-acc-code-hint');

        const HINT_DEFAULT = 'อุปกรณ์เสริมรุ่นเดียวกันต้องใช้รหัสเดียวกันทุกชิ้น เพื่อให้สต็อกรวมเป็นตัวเดียว';

        // บอกให้เห็นตั้งแต่ตอนกรอกว่า รหัสนี้จะ "บวกเข้าสินค้าเดิม" หรือ "สร้างสินค้าใหม่"
        // เพราะพอบันทึกไปแล้วแก้ย้อนยาก — สต็อกที่แตกเป็นคนละตัวต้องมารวมเองทีหลัง
        const syncCodeHint = () => {
            if (!accHint || !accCode) return;
            const code = accCode.value.trim();
            const base = 'po-acc-code-hint text-[11px] ';

            if (!code) {
                accHint.textContent = HINT_DEFAULT;
                accHint.className = base + 'text-body-muted';
                return;
            }
            // ยังไม่รู้ข้อมูลสินค้า — ห้ามเดาว่าเป็นรหัสใหม่ เดี๋ยวจะบอกผู้ใช้ผิด
            if (!poProductCatalog) {
                accHint.textContent = HINT_DEFAULT;
                accHint.className = base + 'text-body-muted';
                return;
            }

            const found = poProductCatalog.get(code);
            if (!found) {
                accHint.textContent = 'รหัสใหม่ — ระบบจะจดรหัสนี้ไว้ให้ตอนบันทึกใบสั่งซื้อ';
                accHint.className = base + 'text-body-muted';
            } else if (found.isDevice) {
                accHint.textContent = `⚠ รหัสนี้เป็นของมือถือ/แท็บเล็ต (${found.name}) ไม่ควรใช้กับอุปกรณ์เสริม`;
                accHint.className = base + 'text-state-danger-soft';
            } else if (!found.inStock) {
                // เคยจดไว้ใน master แล้วแต่ของยังไม่เคยเข้าสต็อก — ห้ามบอกว่า "บวกเข้าสินค้าเดิม"
                // เพราะยังไม่มีสินค้าให้บวก พูดให้ตรงว่ารหัสนี้ถูกจองชื่อไว้แล้ว
                accHint.textContent = `รหัสที่เคยบันทึกไว้: ${found.name} (ยังไม่มีสต็อก)`;
                accHint.className = base + 'text-body-muted';
            } else {
                accHint.textContent = `จะบวกจำนวนเข้าสินค้าเดิม: ${found.name}`;
                accHint.className = base + 'text-state-ok';
            }
        };

        if (accCode) {
            accCode.addEventListener('input', syncCodeHint);
            accCode.addEventListener('change', syncCodeHint);
            // ลบรหัสทิ้ง = ล้างชื่อสินค้าตามไปด้วย เพราะชื่อที่ค้างอยู่มาจากรหัสที่เพิ่งลบไป
            // ถ้าปล่อยไว้จะกลายเป็นชื่อของรหัสหนึ่ง คู่กับรหัสอีกอันที่พิมพ์ใหม่
            accCode.addEventListener('input', () => {
                if (!accCode.value.trim() && accName) accName.value = '';
            });
        }

        // ==========================================
        // combobox ของช่องรหัสสินค้า
        // ==========================================
        const combo = row.querySelector('.po-acc-combo');
        const list = row.querySelector('.po-acc-combo-list');
        const toggle = row.querySelector('.po-acc-combo-toggle');
        let activeIndex = -1;
        let shown = [];

        const closeCombo = () => {
            if (!list) return;
            list.classList.add('hidden');
            accCode.setAttribute('aria-expanded', 'false');
            accCode.removeAttribute('aria-activedescendant');
            activeIndex = -1;
        };

        const paintActive = () => {
            [...list.querySelectorAll('[role="option"]')].forEach((li, i) => {
                const on = i === activeIndex;
                li.classList.toggle('bg-field', on);
                li.setAttribute('aria-selected', String(on));
                if (on) accCode.setAttribute('aria-activedescendant', li.id);
            });
        };

        // เลือกจากรายการ = เติมทั้งรหัสและ "ชื่อสินค้า" ของตัวนั้นให้เลย
        const pick = (p) => {
            accCode.value = p.code;
            if (accName) accName.value = p.name || '';
            syncCodeHint();
            closeCombo();
            accCode.focus();
        };

        // term ว่าง = โชว์ทั้งหมด (กรณีกดปุ่มลูกศรเพื่อเปิดดูรายการ)
        // ค้นได้ทั้งรหัสและชื่อ เพราะคนจำชื่อของได้บ่อยกว่าจำรหัส
        const openCombo = (term = '') => {
            if (!list) return;
            const q = term.trim().toLowerCase();
            const all = poProductCatalog
                ? [...poProductCatalog.values()].filter(p => !p.isDevice)
                : [];
            shown = q
                ? all.filter(p => p.code.toLowerCase().includes(q) || (p.name || '').toLowerCase().includes(q))
                : all;

            if (!poProductCatalog) {
                list.innerHTML = '<li class="px-3 py-2 text-xs text-body-muted">กำลังโหลดรายการสินค้า...</li>';
            } else if (shown.length === 0) {
                list.innerHTML = `<li class="px-3 py-2 text-xs text-body-muted">ไม่พบรหัสที่ตรงกับที่ค้นหา — พิมพ์ต่อได้เลยเพื่อสร้างรหัสใหม่</li>`;
            } else {
                list.innerHTML = shown.slice(0, 50).map((p, i) => `
                    <li role="option" id="po-acc-opt-${id}-${i}" aria-selected="false" data-code="${poEsc(p.code)}"
                        class="px-3 py-2 rounded-lg text-sm text-ink hover:bg-field transition-colors cursor-pointer">
                        <span class="font-mono text-accent-ink">${poEsc(p.code)}</span>
                        <span class="block text-xs text-ink/70">${poEsc(p.name || '-')}</span>
                    </li>
                `).join('');
            }

            list.classList.remove('hidden');
            accCode.setAttribute('aria-expanded', 'true');
            activeIndex = -1;
        };

        if (list && accCode) {
            list.addEventListener('mousedown', (e) => {
                // mousedown ไม่ใช่ click — ไม่งั้น blur ของ input จะปิดรายการไปก่อนที่ click จะยิง
                const li = e.target.closest('[role="option"]');
                if (!li) return;
                e.preventDefault();
                const p = shown.find(x => x.code === li.dataset.code);
                if (p) pick(p);
            });

            if (toggle) {
                toggle.addEventListener('mousedown', (e) => {
                    e.preventDefault();
                    if (list.classList.contains('hidden')) {
                        openCombo('');
                        accCode.focus();
                    } else {
                        closeCombo();
                    }
                });
            }

            accCode.addEventListener('focus', () => openCombo(accCode.value));
            accCode.addEventListener('input', () => openCombo(accCode.value));
            accCode.addEventListener('blur', () => setTimeout(closeCombo, 0));

            accCode.addEventListener('keydown', (e) => {
                const open = !list.classList.contains('hidden');
                if (e.key === 'ArrowDown') {
                    e.preventDefault();
                    if (!open) return openCombo(accCode.value);
                    activeIndex = Math.min(activeIndex + 1, shown.length - 1);
                    paintActive();
                    list.querySelector(`#po-acc-opt-${id}-${activeIndex}`)?.scrollIntoView({ block: 'nearest' });
                } else if (e.key === 'ArrowUp') {
                    e.preventDefault();
                    if (!open) return;
                    activeIndex = Math.max(activeIndex - 1, 0);
                    paintActive();
                    list.querySelector(`#po-acc-opt-${id}-${activeIndex}`)?.scrollIntoView({ block: 'nearest' });
                } else if (e.key === 'Enter') {
                    // เลือกเฉพาะตอนไฮไลต์อยู่จริง ไม่งั้นปล่อยให้ Enter ทำงานตามปกติ
                    if (open && activeIndex >= 0 && shown[activeIndex]) {
                        e.preventDefault();
                        pick(shown[activeIndex]);
                    }
                } else if (e.key === 'Escape') {
                    if (open) { e.preventDefault(); closeCombo(); }
                }
            });
        }

        // โหลดแคตตาล็อกแบบ lazy แล้วอัปเดตคำใบ้เมื่อข้อมูลมาถึง
        // ถ้ารายการเปิดค้างอยู่ตอนข้อมูลมา ให้วาดใหม่ทันที ไม่ต้องให้ผู้ใช้กดปิดเปิดเอง
        ensureAccessoryDatalists();
        loadPoProductCatalog().then(() => {
            syncCodeHint();
            if (list && !list.classList.contains('hidden')) openCombo(accCode.value);
        });
    };

    // ==========================================
    // กล่องเลือก (select) ที่พิมพ์ค้นหาได้
    // ==========================================
    // <select> เดิมยังเป็นตัวเก็บค่าจริง (โค้ดอื่นอ่าน/เขียน .value, สั่ง disabled, เติม option ใหม่ ฯลฯ ได้เหมือนเดิม)
    // แค่ซ่อนไว้แล้ววางช่องพิมพ์ + รายการแทน — ช่องพิมพ์ซิงก์ตามค่าของ select ตลอด
    // (เหตุที่ไม่ใช้ makeSelectSearchable ใน script.js: ไม่มี CSS รองรับ, ไม่ export, และไม่รู้จัก disabled)
    const enhancePoSelect = (select) => {
        if (!select || select.dataset.poSearchable === '1' || !select.parentElement) return;
        select.dataset.poSearchable = '1';

        const wrap = select.parentElement;
        const uid = `po-sel-${select.id || Math.random().toString(36).slice(2, 8)}`;
        const labelText = (select.id && document.querySelector(`label[for="${select.id}"]`)?.textContent.trim()) || '';

        const input = document.createElement('input');
        input.type = 'text';
        input.autocomplete = 'off';
        input.className = select.className; // ใช้หน้าตาเดียวกับ select เดิม
        input.setAttribute('role', 'combobox');
        input.setAttribute('aria-autocomplete', 'list');
        input.setAttribute('aria-expanded', 'false');
        input.setAttribute('aria-controls', `${uid}-list`);
        if (labelText) input.setAttribute('aria-label', labelText);

        const list = document.createElement('ul');
        list.id = `${uid}-list`;
        list.setAttribute('role', 'listbox');
        list.className = 'hidden absolute z-50 left-0 right-0 mt-1 max-h-56 overflow-y-auto rounded-xl bg-elevated border border-line-strong shadow-[0_10px_40px_rgba(0,0,0,0.5)] p-1.5';

        // ซ่อน select จริงแต่ยังอยู่ใน DOM — ไม่ใช้ display:none เพื่อให้ validation/โฟกัสของเบราว์เซอร์ไม่พัง
        select.tabIndex = -1;
        select.setAttribute('aria-hidden', 'true');
        select.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;opacity:0;pointer-events:none;';
        select._poProxy = input; // ให้ highlightPoInvalid ไฮไลต์ที่ช่องพิมพ์แทน

        select.parentElement.insertBefore(input, select);
        wrap.appendChild(list);

        let shown = [];
        let active = -1;

        const optionsList = () => [...select.options].filter(o => o.value !== '');
        const selectedText = () => {
            const o = select.options[select.selectedIndex];
            return o && o.value !== '' ? o.textContent : '';
        };

        const sync = () => {
            input.value = selectedText();
            input.disabled = select.disabled;
            const ph = [...select.options].find(o => o.value === '');
            input.placeholder = ph ? ph.textContent : '';
        };

        const close = () => {
            list.classList.add('hidden');
            input.setAttribute('aria-expanded', 'false');
            input.removeAttribute('aria-activedescendant');
            active = -1;
        };

        const paint = () => {
            [...list.querySelectorAll('[role="option"]')].forEach((li, i) => {
                li.classList.toggle('bg-field', i === active);
                li.setAttribute('aria-selected', String(i === active));
                if (i === active) input.setAttribute('aria-activedescendant', li.id);
            });
        };

        // term ว่าง = โชว์ทั้งหมด (ตอนเพิ่งกดเข้าช่อง ยังไม่ได้พิมพ์)
        const open = (term = '') => {
            if (select.disabled) return;
            const q = term.trim().toLowerCase();
            const all = optionsList();
            shown = q ? all.filter(o => o.textContent.toLowerCase().includes(q)) : all;
            list.innerHTML = shown.length
                ? shown.map((o, i) => `<li role="option" id="${uid}-o${i}" aria-selected="false" data-i="${i}"
                        class="px-3 py-2 rounded-lg text-sm text-ink hover:bg-field transition-colors cursor-pointer flex items-center justify-between gap-2${o.value === select.value ? ' text-accent-ink' : ''}"><span class="truncate">${poEsc(o.textContent)}</span>${
                            // ตัวเลขข้างชื่อ (เช่น จำนวนคำขอเบิกที่ยังต้องสั่งซื้อของสาขา) — กดตัวเลขเพื่อดูรายละเอียด ไม่ใช่แค่เลือกสาขา
                            o.dataset.badge ? `<button type="button" data-badge-open tabindex="-1" aria-label="ดูคำขอเบิกที่ต้องสั่งซื้อ ${poEsc(o.textContent)} ${poEsc(o.dataset.badge)} คำขอ"
                                class="shrink-0 min-w-[1.5rem] px-2 h-6 rounded-full bg-primary text-on-primary text-xs font-bold hover:bg-primary-pressed transition-colors">${poEsc(o.dataset.badge)}</button>` : ''}</li>`).join('')
                : '<li class="px-3 py-2 text-xs text-body-muted">ไม่พบรายการที่ตรงกับที่ค้นหา</li>';
            list.classList.remove('hidden');
            input.setAttribute('aria-expanded', 'true');
            active = -1;
            if (!q) list.querySelector('.text-accent-ink')?.scrollIntoView({ block: 'nearest' });
        };

        const pick = (opt) => {
            select.value = opt.value; // setter ด้านล่างซิงก์ช่องพิมพ์ให้
            select.dispatchEvent(new Event('change', { bubbles: true }));
            close();
        };

        list.addEventListener('mousedown', (e) => {
            // mousedown ไม่ใช่ click — ไม่งั้น blur ของช่องพิมพ์จะปิดรายการก่อนที่ click จะยิง
            const li = e.target.closest('[role="option"]');
            if (!li) return;
            e.preventDefault();
            const opt = shown[Number(li.dataset.i)];
            if (!opt) return;
            const openedBadge = !!e.target.closest('[data-badge-open]');
            pick(opt);
            if (openedBadge) select.dispatchEvent(new CustomEvent('po-badge-open', { detail: { value: opt.value } }));
        });

        input.addEventListener('focus', () => { input.select(); open(''); });
        input.addEventListener('click', () => { if (list.classList.contains('hidden')) open(''); });
        input.addEventListener('input', () => open(input.value));
        input.addEventListener('blur', () => { close(); sync(); }); // ไม่ได้เลือก = คืนข้อความเดิม
        input.addEventListener('keydown', (e) => {
            const isOpen = !list.classList.contains('hidden');
            if (e.key === 'ArrowDown') {
                e.preventDefault();
                if (!isOpen) return open(input.value === selectedText() ? '' : input.value);
                active = Math.min(active + 1, shown.length - 1);
                paint();
                list.querySelector(`#${uid}-o${active}`)?.scrollIntoView({ block: 'nearest' });
            } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                if (!isOpen) return;
                active = Math.max(active - 1, 0);
                paint();
                list.querySelector(`#${uid}-o${active}`)?.scrollIntoView({ block: 'nearest' });
            } else if (e.key === 'Enter') {
                if (!isOpen) return;
                e.preventDefault(); // กัน Enter ไป submit ฟอร์ม
                const target = shown[active >= 0 ? active : 0]; // ไม่ได้ลูกศรลง = เอารายการแรกที่ค้นเจอ
                if (target) pick(target);
            } else if (e.key === 'Escape') {
                if (isOpen) { e.preventDefault(); e.stopPropagation(); close(); sync(); }
            }
        });

        // โค้ดอื่นตั้ง select.value ตรงๆ (เช่นตอนกางฟอร์มแก้ไข) โดยไม่มี event — ดักไว้ให้ช่องพิมพ์ตามทัน
        const valueProp = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value');
        if (valueProp) {
            Object.defineProperty(select, 'value', {
                configurable: true,
                get() { return valueProp.get.call(this); },
                set(v) { valueProp.set.call(this, v); sync(); }
            });
        }
        // option ถูกสร้างใหม่ / disabled ถูกสลับ (เช่นเลือกหมวดแล้วเติมรายการชื่อ)
        new MutationObserver(sync).observe(select, { childList: true, subtree: true, attributes: true, attributeFilter: ['disabled', 'selected'] });
        select.addEventListener('change', sync);
        select.form?.addEventListener('reset', () => setTimeout(sync, 0));

        sync();
    };

    // ฟอร์มสร้าง/แก้ไขใบสั่งซื้อ: ผู้จัดจำหน่าย + สาขาปลายทาง (ชื่อสินค้าในแต่ละแถวเรียกตอนสร้างแถว)
    ['po-supplier', 'po-branch'].forEach(id => enhancePoSelect(document.getElementById(id)));

    // ==========================================
    // คำขอเบิกของสาขาที่ฝ่ายจัดซื้อยังต้องสั่งซื้อ (แสดงเป็นตัวเลขข้างชื่อสาขา + ป๊อปอัปตาราง)
    // ==========================================
    // ตัวเลข = จำนวนคำขอ ไม่ใช่จำนวนเครื่อง — ข้อมูลมาจาก GET /stock-requests/pending-purchase
    // สร้างใบสั่งซื้อสำเร็จแล้วเซิร์ฟเวอร์หักยอดให้เอง ฝั่งนี้แค่โหลดใหม่
    let poPendingByBranch = new Map(); // branchId -> { count, requests[] }

    const poBranchName = (id) => {
        const opt = [...(document.getElementById('po-branch')?.options || [])].find(o => o.value === String(id));
        return opt ? opt.textContent : '';
    };

    const renderPoBranchPending = () => {
        const sel = document.getElementById('po-branch');
        const box = document.getElementById('po-branch-pending');
        if (!sel) return;
        [...sel.options].forEach(o => {
            const n = poPendingByBranch.get(o.value)?.count || 0;
            if (n > 0) o.dataset.badge = String(n); else delete o.dataset.badge;
        });
        if (!box) return;
        const n = poPendingByBranch.get(sel.value)?.count || 0;
        if (!sel.value || n === 0) {
            box.classList.add('hidden');
            box.innerHTML = '';
            return;
        }
        box.classList.remove('hidden');
        box.innerHTML = `<button type="button" id="po-branch-pending-btn"
                class="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-field border border-line text-xs text-ink hover:border-primary transition-colors">
                <span class="min-w-[1.5rem] px-2 h-6 inline-flex items-center justify-center rounded-full bg-primary text-on-primary font-bold">${n}</span>
                คำขอเบิกที่ยังต้องสั่งซื้อ — กดดูรายละเอียด
            </button>`;
    };

    const loadPoPending = async () => {
        try {
            const res = await authFetch(`${API_BASE_URL}/stock-requests/pending-purchase`);
            const json = await res.json();
            if (!json.success) return;
            poPendingByBranch = new Map((json.data || []).map(g => [String(g.branch_id), g]));
            renderPoBranchPending();
            renderPoPendingAllCount();
        } catch (e) {
            console.error('[PO] โหลดคำขอเบิกที่ต้องสั่งซื้อไม่สำเร็จ:', e);
        }
    };

    // ตัวเลขบนปุ่ม "สาขาที่รอสินค้า" = จำนวนสาขาที่ยังมีคำขอต้องสั่งซื้อ
    const renderPoPendingAllCount = () => {
        const badge = document.getElementById('po-pending-all-count');
        if (!badge) return;
        const n = poPendingByBranch.size;
        badge.textContent = String(n);
        badge.classList.toggle('hidden', n === 0);
    };

    const poPendingKindLabel = (k) => k === 'accessory' ? 'อุปกรณ์เสริม' : 'เครื่อง';
    const poPendingRows = (g) => g.requests.map(r => r.items.map((it, idx) => `
            <tr>
                <td class="px-3 py-3 align-top">${idx === 0
                    ? `<span class="font-mono font-semibold text-accent-ink">${poEsc(r.request_no)}</span><p class="text-xs text-body-muted mt-1">${poEsc(new Date(r.createdAt).toLocaleDateString('th-TH', { day: '2-digit', month: 'short', year: 'numeric' }))}</p>`
                    : ''}</td>
                <td class="px-3 py-3 text-ink">${poEsc(it.product_name)}${(it.capacities || []).length ? ` ${poEsc(it.capacities.join(' / '))}` : ''}</td>
                <td class="px-3 py-3 text-ink">${poPendingKindLabel(it.kind)}</td>
                <td class="px-3 py-3 text-right font-semibold text-state-pending">${poEsc(it.remaining)}</td>
            </tr>`).join('')).join('');

    const showPoPendingModal = () => {
        const modal = document.getElementById('po-pending-modal');
        if (!modal) return;
        const box = modal.querySelector('.modal-content');
        modal.removeAttribute('inert');
        modal.setAttribute('aria-hidden', 'false');
        modal.classList.remove('opacity-0', 'pointer-events-none');
        box?.classList.remove('scale-95', 'translate-y-2');
        box?.focus();
    };

    const openPoPending = (branchId) => {
        const g = poPendingByBranch.get(String(branchId));
        if (!g) return;
        document.getElementById('po-pending-sub').textContent = `สาขา ${g.branch_name || poBranchName(branchId) || '-'} · ${g.count} คำขอ`;
        document.getElementById('po-pending-note').textContent = 'เมื่อสร้างใบสั่งซื้อให้สาขานี้ ระบบจะหักจำนวนที่สั่งออกจากคำขอเหล่านี้ตามชื่อสินค้า และแจ้งสาขาว่ากำลังสั่งซื้อ';
        document.getElementById('po-pending-body').innerHTML = poPendingRows(g);
        showPoPendingModal();
    };

    // ทุกสาขาในหน้าต่างเดียว แบ่งหัวข้อตามสาขา — โหลดใหม่ทุกครั้งที่กด ให้ตรงกับคำขอล่าสุด
    const openPoPendingAll = async () => {
        await loadPoPending();
        const groups = [...poPendingByBranch.values()]
            .sort((a, b) => (a.branch_name || '').localeCompare(b.branch_name || '', 'th'));
        const total = groups.reduce((s, g) => s + g.count, 0);
        document.getElementById('po-pending-sub').textContent = groups.length
            ? `${groups.length} สาขา · ${total} คำขอ`
            : 'ตอนนี้ไม่มีสาขาไหนรอสินค้า';
        document.getElementById('po-pending-note').textContent = 'เลือกสาขาปลายทางในฟอร์มสร้างใบสั่งซื้อ ระบบจะหักจำนวนที่สั่งออกจากคำขอของสาขานั้นตามชื่อสินค้า และแจ้งสาขาว่ากำลังสั่งซื้อ';
        document.getElementById('po-pending-body').innerHTML = groups.length
            ? groups.map(g => `
                <tr class="bg-field">
                    <td colspan="4" class="px-3 py-2.5 font-semibold text-ink">
                        <i class="fa-solid fa-location-dot text-accent-ink mr-1"></i>${poEsc(g.branch_name || poBranchName(g.branch_id) || '-')}
                        <span class="ml-2 text-xs font-normal text-body-muted">${g.count} คำขอ</span>
                    </td>
                </tr>${poPendingRows(g)}`).join('')
            : '<tr><td colspan="4" class="px-3 py-8 text-center text-body-muted">ไม่มีคำขอเบิกที่ต้องสั่งซื้อ</td></tr>';
        showPoPendingModal();
    };

    const closePoPending = () => {
        const modal = document.getElementById('po-pending-modal');
        if (!modal) return;
        modal.classList.add('opacity-0', 'pointer-events-none');
        modal.querySelector('.modal-content')?.classList.add('scale-95', 'translate-y-2');
        modal.setAttribute('aria-hidden', 'true');
        modal.setAttribute('inert', '');
    };

    (() => {
        const sel = document.getElementById('po-branch');
        if (!sel) return;
        sel.addEventListener('change', renderPoBranchPending);
        sel.addEventListener('po-badge-open', (e) => openPoPending(e.detail.value));
        document.getElementById('po-branch-pending')?.addEventListener('click', (e) => {
            if (e.target.closest('#po-branch-pending-btn')) openPoPending(sel.value);
        });
        ['po-pending-close', 'po-pending-close-2'].forEach(id => document.getElementById(id)?.addEventListener('click', closePoPending));
        document.getElementById('po-pending-all-btn')?.addEventListener('click', openPoPendingAll);
        loadPoPending(); // ให้ตัวเลขบนปุ่ม "สาขาที่รอสินค้า" ขึ้นตั้งแต่เปิดหน้า
        document.getElementById('po-pending-modal')?.addEventListener('click', (e) => { if (e.target.id === 'po-pending-modal') closePoPending(); });
    })();

    // หมวดที่เป็นของฟอร์มอุปกรณ์เสริม — เซิร์ฟเวอร์ใช้ชื่อนี้หา ProductType ตอนนำเข้าสต็อก (routes/api.js) จึงห้ามเปลี่ยนชื่อ/ลบ
    const PO_ACCESSORY_TYPE_NAME = 'อุปกรณ์เสริม';
    // ค่าตัวแทนของชิป "ไม่ระบุสี" (ช่องสีว่างแปลว่ายังไม่ได้เลือก จึงต้องมีค่าแยก) — แปลงเป็น '' ตอนประกอบ payload
    const PO_NO_COLOR = '__none__';
    // สภาพเครื่อง: value ต้องตรงกับชื่อใน ProductCondition (master data) — เซิร์ฟเวอร์ใช้ชื่อนี้หา condition_id ตอนนำเข้าสต็อก
    const PO_CONDITIONS = [
        { value: 'มือ1', label: 'มือหนึ่ง' },
        { value: 'มือ2', label: 'มือสอง' }
    ];

    // ชนิดโมเดลของเครื่องมือสอง — value ตรงกับ PurchaseOrder.items.model_origin / Product.model_origin (ติดไปกับสินค้าตอนนำเข้าสต็อก)
    const PO_MODEL_ORIGINS = [
        { value: 'ไทย', label: 'โมเดลไทย' },
        { value: 'นอก', label: 'โมเดลนอก' }
    ];

    // ===== วิธีจ่ายเงิน: ซื้อสด / เครดิต (7 · 15 · 30 วัน หรือกรอกเอง) =====
    const PO_ACTIVE_CLS = ['ring-2', 'ring-accent-ink', 'text-accent-ink', 'apple-active-neutral'];
    const setPoChipActive = (btn, on) => {
        PO_ACTIVE_CLS.forEach(c => btn.classList.toggle(c, on));
        btn.classList.toggle('text-body-muted', !on);
        btn.setAttribute('aria-pressed', String(on));
    };
    const poLocalIso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    // วาดปุ่ม/ช่องให้ตรงกับค่าจริงใน #po-payment-method และ #po-credit-days
    const syncPoPaymentUI = () => {
        const method = document.getElementById('po-payment-method')?.value === 'credit' ? 'credit' : 'cash';
        const days = Number(document.getElementById('po-credit-days')?.value) || 0;
        document.querySelectorAll('[data-pay-method]').forEach(b => setPoChipActive(b, b.dataset.payMethod === method));
        document.getElementById('po-credit-wrap')?.classList.toggle('hidden', method !== 'credit');
        document.querySelectorAll('[data-credit-days]').forEach(b => setPoChipActive(b, method === 'credit' && Number(b.dataset.creditDays) === days));
    };
    // เติม "กำหนดจ่ายวันที่" = วันนี้ + จำนวนวันเครดิต (ผู้ใช้แก้วันที่เองต่อได้)
    const fillPoDueFromCredit = () => {
        const days = Number(document.getElementById('po-credit-days')?.value);
        const dueEl = document.getElementById('po-payment-due-date');
        if (!dueEl || !Number.isInteger(days) || days < 1) return;
        const d = new Date();
        d.setDate(d.getDate() + days);
        dueEl.value = poLocalIso(d);
    };
    // fillDue = false ตอนกางฟอร์มแก้ไข เพื่อไม่ทับวันที่กำหนดจ่ายเดิมของใบ
    const setPoPayment = (method, days = 0, { fillDue = true } = {}) => {
        const m = method === 'credit' ? 'credit' : 'cash';
        const methodEl = document.getElementById('po-payment-method');
        const daysEl = document.getElementById('po-credit-days');
        if (methodEl) methodEl.value = m;
        if (daysEl) daysEl.value = (m === 'credit' && days > 0) ? String(days) : '';
        syncPoPaymentUI();
        if (m === 'credit' && fillDue) fillPoDueFromCredit();
    };
    document.querySelectorAll('[data-pay-method]').forEach(b => b.addEventListener('click',
        () => setPoPayment(b.dataset.payMethod, Number(document.getElementById('po-credit-days')?.value) || 0)));
    document.querySelectorAll('[data-credit-days]').forEach(b => b.addEventListener('click',
        () => setPoPayment('credit', Number(b.dataset.creditDays))));
    document.getElementById('po-credit-days')?.addEventListener('input', () => { syncPoPaymentUI(); fillPoDueFromCredit(); });
    syncPoPaymentUI();

    // ชื่อสินค้าของแถวมือถือ/แท็บเล็ต: เลือกหมวดหมู่ก่อน แล้วค่อยแสดงเฉพาะชื่อที่อยู่ในหมวดนั้น
    // ชื่อใน master data ผูกหมวดด้วย type_id — ชื่อที่ยังไม่ผูก (ไม่มี type_id) แสดงให้ทุกหมวด
    // ไม่งั้นชื่อที่เพิ่งเพิ่มใน master data จะเลือกไม่ได้เลยจนกว่าจะถูกผูกหมวด (ผูกให้เองตอนสร้างใบสั่งซื้อ)
    // event 'change' ของหมวดที่ส่ง detail.keepName = true ใช้ตอนกางฟอร์มแก้ไข เพื่อคงชื่อเดิมไว้ไม่ให้ถูกล้าง
    function bindPoDeviceNameByCategory(row) {
        const catEl = row.querySelector('[name="po_item_category"]');
        const nameEl = row.querySelector('select[name="po_item_name"]');
        if (!catEl || !nameEl) return;

        const refill = (keepName) => {
            const catName = catEl.value;
            const type = (window.masterDataCache?.productTypes || []).find(t => t.name === catName);
            const current = nameEl.value;
            if (!catName) {
                nameEl.disabled = true;
                nameEl.innerHTML = '<option value="">-- เลือกหมวดหมู่สินค้าก่อน --</option>';
                return;
            }
            const names = (window.masterDataCache?.productNames || [])
                .filter(n => !n.type_id || (type && String(n.type_id) === String(type._id)))
                .map(n => n.name)
                .filter(Boolean)
                .sort((a, b) => a.localeCompare(b, 'th', { numeric: true }));
            const stillValid = current && names.includes(current);
            // กางฟอร์มแก้ไข: ชื่อเดิมอาจไม่อยู่ในรายการของหมวดนี้ (ข้อมูลเก่า) ยังต้องเก็บไว้ ไม่เงียบๆ เปลี่ยนใบเดิม
            const keep = current && (stillValid || keepName);
            nameEl.innerHTML = '<option value="">-- เลือกชื่อสินค้า --</option>'
                + (keep && !stillValid ? `<option value="${poEsc(current)}">${poEsc(current)}</option>` : '')
                + names.map(n => `<option value="${poEsc(n)}">${poEsc(n)}</option>`).join('');
            nameEl.disabled = false;
            nameEl.value = keep ? current : '';
            if (current && !keep) {
                // ย้ายหมวดแล้วชื่อเดิมไม่อยู่ในหมวดใหม่ -> ล้างชื่อและรหัสที่ผูกกับชื่อนั้น
                const codeEl = row.querySelector('[name="po_item_code"]');
                if (codeEl) codeEl.value = '';
            }
        };

        catEl.addEventListener('change', (e) => refill(!!(e.detail && e.detail.keepName)));
    }

    // มือถือ/แท็บเล็ต กับ อุปกรณ์เสริม ใช้คนละแบบฟอร์ม:
    //   device    = ชื่อ(เลือกจาก master) + หมวดหมู่ + สี + ความจุ + ราคา + จำนวน + หน่วย + เลือกบันทึก IMEI
    //   accessory = รหัส + ชื่อ(พิมพ์เองได้) + ราคาทุน + ราคาขาย + จำนวน + หน่วยนับ เท่านั้น
    // แถวถูกติด data-kind ไว้ ทั้งตอน validate ตอนประกอบ payload และตอนกางฟอร์มซ้ำตอนแก้ไขใบสั่งซื้อ
    // ต่างอ่านค่านี้ตัวเดียวกัน จะได้ไม่มีทางหลุดจากกัน
    const addPoItemRow = (kind = 'device') => {
        const isAccessory = kind === 'accessory';
        poItemCount++;
        const id = poItemCount;
        const container = document.getElementById('po-items-container');

        const row = document.createElement('div');
        row.dataset.kind = isAccessory ? 'accessory' : 'device';
        row.className = 'elev-chip p-4 rounded-xl relative po-item-row hover:ring-1 hover:ring-accent-ink/50 transition-colors';

        if (isAccessory) {
            buildAccessoryRow(row, id);
            container.appendChild(row);
            bindPoRowCommon(row);
            syncPoItemsEmptyState();
            applyDefaultUnit(row, 'accessory');
            calculatePOTotal();
            return;
        }

        // ฟอร์มนี้เป็นของมือถือ/แท็บเล็ตเท่านั้น — หมวด "อุปกรณ์เสริม" ใช้ปุ่ม "เพิ่มอุปกรณ์เสริม" แทน จึงไม่ให้เลือกที่นี่
        const typeChips = (window.masterDataCache?.productTypes || []).map(t => t.name).filter(n => n !== PO_ACCESSORY_TYPE_NAME);
        const colorData = window.masterDataCache?.productColors || [];
        const colorSwatches = colorData.map(c => c.name || c);
        const capacityChips = (window.masterDataCache?.productCapacities || []).map(c => c.name || c);
        const unitChips = (window.masterDataCache?.productUnits || []).map(u => u.name);

        row.innerHTML = `
            <button type="button" aria-label="ลบรายการนี้" class="btn-delete-row absolute top-2 right-2 w-6 h-6 rounded-md bg-surface-tile-2 text-red-500 hover:bg-red-500/20 flex items-center justify-center transition-all z-10"><i class="fa-solid fa-xmark text-[10px]"></i></button>
            
            <div class="flex flex-col gap-4">
                <!-- Hidden inputs to keep original JS functional -->
                <input type="hidden" name="po_item_code" value="">
                <select name="po_item_category" class="hidden"><option value=""></option>${typeChips.map(t => `<option value="${t}">${t}</option>`).join('')}</select>
                <select name="po_item_color" class="hidden"><option value=""></option><option value="${PO_NO_COLOR}">ไม่ระบุสี</option>${colorSwatches.map(c => `<option value="${c}">${c}</option>`).join('')}</select>
                <select name="po_item_capacity" class="hidden"><option value=""></option>${capacityChips.map(c => `<option value="${c}">${c}</option>`).join('')}</select>
                <select name="po_item_condition" class="hidden">${PO_CONDITIONS.map(c => `<option value="${c.value}">${escHtml(c.label)}</option>`).join('')}</select>
                <select name="po_item_origin" class="hidden"><option value=""></option>${PO_MODEL_ORIGINS.map(o => `<option value="${o.value}">${escHtml(o.label)}</option>`).join('')}</select>
                <select name="po_item_unit" class="hidden"><option value=""></option>${unitChips.map(u => `<option value="${u}">${u}</option>`).join('')}</select>
                <!-- แถวมือถือ/แท็บเล็ตบันทึก IMEI เสมอ จึงติ๊กไว้ตายตัว ไม่มีตัวเลือกให้ผู้ใช้กดแล้ว -->
                <input type="checkbox" name="po_item_track_imei" class="hidden" id="track_imei_${id}" checked>

                <!-- หมวดหมู่สินค้า — เลือกก่อน แล้วรายการชื่อสินค้าด้านล่างจะแสดงเฉพาะของหมวดนั้น -->
                <div class="space-y-2">
                    <label class="text-ink font-medium flex items-center gap-2 text-xs"><i class="fa-solid fa-layer-group text-ink"></i> หมวดหมู่สินค้า <span class="text-red-500">*</span></label>
                    <div class="flex flex-wrap gap-2 po-chip-group" data-target="po_item_category">
                        ${typeChips.map(t => `<button type="button" class="elev-field px-4 py-2.5 rounded-xl bg-field text-body-muted text-sm hover:ring-1 hover:ring-accent-ink hover:text-ink transition-colors po-chip" data-value="${t}">${t}</button>`).join('')}
                    </div>
                </div>

                <!-- ชื่อสินค้า — เลือกได้หลังเลือกหมวดหมู่ (เติมรายการใน bindPoDeviceNameByCategory) -->
                <div class="space-y-2">
                    <label for="po-dev-name-${id}" class="text-ink font-medium flex items-center gap-2 text-xs"><i class="fa-solid fa-mobile-screen text-ink"></i> ชื่อสินค้า <span class="text-red-500">*</span></label>
                    <div class="relative">
                        <select id="po-dev-name-${id}" name="po_item_name" disabled class="elev-field w-full px-4 py-2.5 rounded-xl bg-field text-ink focus:ring-2 focus:ring-accent-ink focus:outline-none transition-all text-sm appearance-none pr-10 disabled:opacity-60 disabled:cursor-not-allowed">
                            <option value="" selected>-- เลือกหมวดหมู่สินค้าก่อน --</option>
                        </select>
                        <div class="absolute inset-y-0 right-0 flex items-center px-4 pointer-events-none text-body-muted">
                            <i class="fa-solid fa-chevron-down text-xs"></i>
                        </div>
                    </div>
                </div>

                <!-- สี -->
                <div class="relative  w-full space-y-2">
                    <label class="text-ink font-medium flex items-center gap-2 text-xs"><i class="fa-solid fa-palette text-ink"></i> สี <span class="text-red-500">*</span></label>
                    <div class="flex items-center gap-3 overflow-x-auto hide-scrollbar py-2 px-8 w-full po-chip-group scroll-smooth" data-target="po_item_color">
                        <style>#po-items-container .po-chip-group::-webkit-scrollbar { display: none; } #po-items-container .hide-scrollbar { -ms-overflow-style: none; scrollbar-width: none; }</style>
                        <!-- ไม่ระบุสี — อยู่หน้าสุด ค่าตัวแทนใช้ผ่านการตรวจ "ต้องเลือกสี" แล้วถูกแปลงเป็นสีว่างตอนบันทึก -->
                        <div class="flex flex-col items-center gap-1 cursor-pointer po-chip-color group shrink-0" data-value="${PO_NO_COLOR}">
                            <div class="border-2 w-7 h-7 rounded-full group-hover:scale-110 transition-all flex items-center justify-center color-ring relative" style="border-color:#6b7280;border-style:dashed;background:linear-gradient(to top right, transparent calc(50% - 1px), #9ca3af calc(50% - 1px), #9ca3af calc(50% + 1px), transparent calc(50% + 1px))"></div>
                            <span class="text-[10px] text-body-muted color-label transition-colors">ไม่ระบุสี</span>
                        </div>
                        ${colorData.map(c => {
            const name = c.name || c;
            const hex = window.resolveProductColorHex ? window.resolveProductColorHex(name, c) : '#6b7280';
            return `
                            <div class="flex flex-col items-center gap-1 cursor-pointer po-chip-color group shrink-0" data-value="${escHtml(name)}">
                                <div class="border-2 border-transparent w-7 h-7 rounded-full group-hover:scale-110 transition-all flex items-center justify-center color-ring relative" style="background-color: ${hex}">
                                </div>
                                <span class="text-[10px] text-body-muted color-label transition-colors">${escHtml(name)}</span>
                            </div>`;
        }).join('')}
                    </div>
                    <button type="button" aria-label="ก่อนหน้า" onclick="this.parentElement.querySelector('.po-chip-group').scrollBy({left:-150, behavior:'smooth'})" class="absolute left-0 top-6 bottom-0 w-10 flex items-center justify-start bg-gradient-to-r from-elevated via-elevated/90 to-transparent pointer-events-none">
                        <div class="w-5 h-5 bg-line hover:bg-primary rounded-full flex items-center justify-center pointer-events-auto cursor-pointer shadow-md text-ink hover:text-on-primary transition-colors hover:scale-110 shrink-0">
                            <i class="fa-solid fa-chevron-left text-[10px]"></i>
                        </div>
                    </button>
                    <button type="button" aria-label="ถัดไป" onclick="this.parentElement.querySelector('.po-chip-group').scrollBy({left:150, behavior:'smooth'})" class="absolute right-0 top-6 bottom-0 w-10 flex items-center justify-end bg-gradient-to-l from-elevated via-elevated/90 to-transparent pointer-events-none">
                        <div class="w-5 h-5 bg-primary rounded-full flex items-center justify-center pointer-events-auto cursor-pointer shadow-md text-on-primary transition-transform hover:scale-110 shrink-0">
                            <i class="fa-solid fa-chevron-right text-[10px]"></i>
                        </div>
                    </button>
                </div>

                <!-- ความจุ -->
                <div class="space-y-2">
                    <label class="text-ink font-medium flex items-center gap-2 text-xs"><i class="fa-solid fa-hard-drive text-ink"></i> ความจุ</label>
                    <div class="flex flex-wrap gap-2 po-chip-group" data-target="po_item_capacity">
                        ${capacityChips.map(c => `<button type="button" class="elev-field px-4 py-2.5 rounded-xl bg-field text-body-muted text-sm hover:ring-1 hover:ring-accent-ink hover:text-ink transition-colors po-chip min-w-[60px]" data-value="${c}">${c}</button>`).join('')}
                    </div>
                </div>

                <!-- สภาพเครื่อง — มือหนึ่ง/มือสอง (เลือกมือหนึ่งไว้ให้ก่อน) -->
                <div class="space-y-2">
                    <label class="text-ink font-medium flex items-center gap-2 text-xs"><i class="fa-solid fa-box text-ink"></i> สภาพเครื่อง <span class="text-red-500">*</span></label>
                    <div class="flex gap-2 po-chip-group" data-target="po_item_condition">
                        ${PO_CONDITIONS.map(c => `<button type="button" class="elev-field px-4 py-2.5 rounded-xl bg-field text-body-muted text-sm hover:ring-1 hover:ring-accent-ink hover:text-ink transition-colors po-chip flex-1" data-value="${c.value}">${escHtml(c.label)}</button>`).join('')}
                    </div>
                </div>

                <!-- ชนิดโมเดล — โผล่เฉพาะเมื่อเลือก "มือสอง" ต้องเลือกไทยหรือนอก (ติดไปกับสินค้าตอนนำเข้าสต็อก) -->
                <div class="po-origin-wrap hidden space-y-2">
                    <label class="text-ink font-medium flex items-center gap-2 text-xs"><i class="fa-solid fa-box text-ink"></i> ชนิดโมเดล <span class="text-red-500">*</span></label>
                    <div class="flex gap-2 po-chip-group" data-target="po_item_origin">
                        ${PO_MODEL_ORIGINS.map(o => `<button type="button" class="elev-field px-4 py-2.5 rounded-xl bg-field text-body-muted text-sm hover:ring-1 hover:ring-accent-ink hover:text-ink transition-colors po-chip flex-1" data-value="${o.value}">${escHtml(o.label)}</button>`).join('')}
                    </div>
                </div>

                <!-- ราคาทุน (ราคาขายกำหนดตอนตรวจรับ/อนุมัตินำเข้า ไม่กรอกในใบสั่งซื้อ) -->
                <div class="grid grid-cols-1 gap-5 pt-2">
                    <div class="space-y-2">
                        <label for="po-dev-cost-${id}" class="text-ink font-medium flex items-center gap-2 text-xs"><i class="fa-solid fa-tag text-ink"></i> ราคาทุน <span class="text-red-500">*</span></label>
                        <input type="number" id="po-dev-cost-${id}" name="po_item_cost" required min="0" placeholder="0" class="elev-field w-full px-4 py-2.5 rounded-xl bg-field text-ink focus:ring-2 focus:ring-accent-ink focus:outline-none transition-all placeholder-ink-muted-48 text-sm">
                        <div class="flex gap-1.5 flex-wrap pt-1">
                            ${[15000, 20000, 27000, 35000].map(p => `<button type="button" class="elev-chip px-2.5 py-1 bg-field text-body-muted rounded-full text-[11px] hover:text-accent-ink hover:ring-1 hover:ring-accent-ink transition-all" onclick="const i = this.parentElement.previousElementSibling; i.value='${p}'; i.dispatchEvent(new Event('input'))">${p.toLocaleString()}</button>`).join('')}
                        </div>
                    </div>
                </div>

                <!-- จำนวน & หน่วยนับ -->
                <div class="grid grid-cols-2 gap-5 items-start border-t border-line pt-4 mt-2">
                    <div class="space-y-2">
                        <label for="po-dev-qty-${id}" class="text-ink font-medium flex items-center gap-2 text-xs"><i class="fa-solid fa-cubes text-ink"></i> จำนวน <span class="text-red-500">*</span></label>
                        <input type="number" id="po-dev-qty-${id}" name="po_item_qty" required min="1" value="1" class="elev-field w-full px-4 py-2.5 rounded-xl bg-field text-ink focus:ring-2 focus:ring-accent-ink focus:outline-none transition-all text-sm">
                    </div>
                    <div class="space-y-2">
                        <label class="text-ink font-medium flex items-center gap-2 text-xs"><i class="fa-solid fa-box text-ink"></i> หน่วยนับ <span class="text-red-500">*</span></label>
                        <div class="flex gap-2 po-chip-group" data-target="po_item_unit">
                            ${unitChips.map(u => `<button type="button" class="elev-field px-4 py-2.5 rounded-xl bg-field text-body-muted text-sm hover:ring-1 hover:ring-accent-ink hover:text-ink transition-colors po-chip flex-1" data-value="${u}">${u}</button>`).join('')}
                        </div>
                    </div>
                </div>

                <!-- ไม่ต้องถามว่าบันทึก IMEI ไหมแล้ว — แถวชนิดนี้คือมือถือ/แท็บเล็ต ซึ่งบันทึก IMEI เสมอ
                     (ของที่ไม่มี IMEI ให้ไปใช้ปุ่ม "เพิ่มอุปกรณ์เสริม" แทน) ค่าถูกตั้งไว้ที่ช่องซ่อนด้านบนแล้ว -->
                <div class="elev-card text-xs text-body-muted mt-2 p-2.5 bg-surface-tile-3 rounded-xl flex items-center justify-between gap-3">
                    <span class="flex items-center gap-1.5">
                        <i class="fa-solid fa-barcode"></i> บันทึกเลข IMEI ตอนตรวจรับ
                    </span>
                    <span>รวม: <span class="po-row-total text-ink font-bold font-mono">฿0</span></span>
                </div>
            </div>
        `;
        container.appendChild(row);

        // ชื่อสินค้า: พิมพ์ค้นหาได้ (select เดิมยังเก็บค่า — bindPoDeviceNameByCategory เติม/ล้างรายการได้เหมือนเดิม)
        enhancePoSelect(row.querySelector('select[name="po_item_name"]'));

        // --- Start of inline logic for Chips to Hidden Inputs ---

        // Generic text chips (Category, Capacity, Unit)
        row.querySelectorAll('.po-chip-group:not([data-target="po_item_color"])').forEach(group => {
            const targetName = group.getAttribute('data-target');
            const hiddenSelect = row.querySelector(`[name="${targetName}"]`);
            const chips = group.querySelectorAll('.po-chip');

            chips.forEach(chip => {
                chip.addEventListener('click', () => {
                    chips.forEach(c => {
                        c.classList.remove('ring-2', 'ring-accent-ink', 'text-accent-ink', 'apple-active-neutral');
                        c.classList.add('border-line', 'text-body-muted');
                    });
                    chip.classList.remove('border-line', 'text-body-muted');
                    chip.classList.add('ring-2', 'ring-accent-ink', 'text-accent-ink', 'apple-active-neutral');

                    if (hiddenSelect) {
                        hiddenSelect.value = chip.getAttribute('data-value');
                        hiddenSelect.dispatchEvent(new Event('change'));
                    }
                });
            });
        });

        // Color Swatches
        const colorGroup = row.querySelector('.po-chip-group[data-target="po_item_color"]');
        if (colorGroup) {
            const hiddenColorSelect = row.querySelector('[name="po_item_color"]');
            const colorChips = colorGroup.querySelectorAll('.po-chip-color');
            colorChips.forEach(chip => {
                chip.addEventListener('click', () => {
                    colorChips.forEach(c => {
                        c.querySelector('.color-ring').classList.remove('ring-2', 'ring-accent-ink', 'apple-active-neutral');
                        c.querySelector('.color-ring').classList.add('border-transparent');
                        c.querySelector('.color-label').classList.remove('text-accent-ink', 'text-[13px]');
                        c.querySelector('.color-label').classList.add('text-body-muted', 'text-[10px]');
                    });
                    chip.querySelector('.color-ring').classList.remove('border-transparent');
                    chip.querySelector('.color-ring').classList.add('ring-2', 'ring-accent-ink', 'apple-active-neutral');
                    chip.querySelector('.color-label').classList.remove('text-body-muted', 'text-[10px]');
                    chip.querySelector('.color-label').classList.add('text-accent-ink', 'text-[13px]');

                    if (hiddenColorSelect) {
                        hiddenColorSelect.value = chip.getAttribute('data-value');
                        hiddenColorSelect.dispatchEvent(new Event('change'));
                    }
                });
            });
        }

        // สภาพเครื่องเริ่มต้น = มือหนึ่ง (ตอนกางฟอร์มแก้ไขจะถูกเขียนทับด้วยค่าของใบเดิม)
        row.querySelector('.po-chip-group[data-target="po_item_condition"] .po-chip')?.click();

        // ชนิดโมเดลไทย/นอก: โชว์เฉพาะตอนเลือกมือสอง — กลับเป็นมือหนึ่งแล้วล้างค่าที่เลือกไว้
        const condSelect = row.querySelector('[name="po_item_condition"]');
        const originSelect = row.querySelector('[name="po_item_origin"]');
        const originWrap = row.querySelector('.po-origin-wrap');
        const syncOriginUI = () => {
            const isUsed = condSelect.value === 'มือ2';
            originWrap.classList.toggle('hidden', !isUsed);
            if (!isUsed) {
                originSelect.value = '';
                originWrap.querySelectorAll('.po-chip').forEach(c => setPoChipActive(c, false));
            }
        };
        condSelect.addEventListener('change', syncOriginUI);
        syncOriginUI();

        // --- End of inline logic ---

        // ปุ่มลบแถว + การคิดยอดรวม ใช้ร่วมกับแถวอุปกรณ์เสริม
        bindPoRowCommon(row);
        syncPoItemsEmptyState();
        applyDefaultUnit(row, 'device');
        bindPoDeviceNameByCategory(row);

        const inputCode = row.querySelector('[name="po_item_code"]');
        const inputName = row.querySelector('[name="po_item_name"]');

        // Auto-fill logic when SKU changes
        inputCode.addEventListener('change', (e) => {
            const val = e.target.value.trim();
            if (!val || typeof allProductsCache === 'undefined') return;
            const product = allProductsCache.find(p => p.product_code === val);
            if (product) {
                setPoRowValue(row, 'po_item_name', product.name);
            }
        });

        // Auto-fill logic when Name changes
        inputName.addEventListener('change', (e) => {
            const val = e.target.value.trim();

            // If the name is completely deleted/empty
            if (!val) {
                const elCode = row.querySelector('[name="po_item_code"]');
                if (elCode) elCode.value = '';
                return;
            }

            let foundMatch = false;
            let hasMasterCode = false;
            let masterCode = '';

            // Check if name has a code in Master Data
            if (window.masterDataCache && window.masterDataCache.productNames) {
                const matchedName = window.masterDataCache.productNames.find(x => x.name === val);
                if (matchedName && matchedName.code) {
                    masterCode = matchedName.code;
                    hasMasterCode = true;
                    const el = row.querySelector('[name="po_item_code"]');
                    if (el) el.value = masterCode;
                    foundMatch = true;
                }
            }

            // Check if name matches an existing product in cache for auto-fill of SKU only
            if (typeof allProductsCache !== 'undefined') {
                const product = allProductsCache.find(p => p.name === val);
                if (product) {
                    // Only fill code if this product name actually has a code in Master Data
                    if (hasMasterCode) {
                        setPoRowValue(row, 'po_item_code', product.product_code || masterCode);
                    } else {
                        setPoRowValue(row, 'po_item_code', '');
                    }
                    foundMatch = true;
                }
            }

            // If we changed to a name that does not have an existing SKU code or master code
            if (!foundMatch || !hasMasterCode) {
                const elCode = row.querySelector('[name="po_item_code"]');
                if (elCode) elCode.value = '';
            }
        });

        calculatePOTotal();
    };

    if (document.getElementById('btn-add-po-item')) {
        document.getElementById('btn-add-po-item').addEventListener('click', () => addPoItemRow('device'));
    }
    if (document.getElementById('btn-add-po-accessory')) {
        document.getElementById('btn-add-po-accessory').addEventListener('click', () => addPoItemRow('accessory'));
    }

    // Highlight ช่องที่ไม่ผ่าน validation ด้วย inline error (แดง + ข้อความใต้ช่อง) — รูปแบบเดียวกับ Add Product
    // displayElement = element ที่จะใส่กรอบแดง/ข้อความต่อท้าย, watchElement = element ที่ต้องฟัง input/change เพื่อล้าง highlight
    const highlightPoInvalid = (displayElement, watchElement, toastMsg, isButton) => {
        if (!displayElement || !watchElement) return;
        // select ที่เป็นแบบพิมพ์ค้นหาได้ถูกซ่อนไว้ — โฟกัส/กรอบแดง/ข้อความเตือนต้องไปที่ช่องพิมพ์ที่ผู้ใช้เห็นจริง
        if (displayElement._poProxy) displayElement = displayElement._poProxy;
        showToast(toastMsg, 'error');

        if (displayElement.focus && typeof displayElement.focus === 'function' && displayElement.tagName !== 'DIV') {
            displayElement.focus();
        } else if (displayElement.scrollIntoView) {
            displayElement.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }

        // ล้าง highlight/ข้อความเดิมก่อนตรวจใหม่ทุกครั้ง
        document.querySelectorAll('.invalid-highlight').forEach(el => {
            el.classList.remove('!border-red-500', '!ring-2', '!ring-red-500/20', 'invalid-highlight');
        });
        document.querySelectorAll('.invalid-inline-msg').forEach(el => el.remove());

        displayElement.classList.add('!border-red-500', '!ring-2', '!ring-red-500/20', 'invalid-highlight');
        if (displayElement.tagName === 'DIV') {
            displayElement.classList.add('p-2', 'rounded-xl'); // ให้กรอบแดงมีที่หายใจ ไม่ชิดชิพ/ปุ่มข้างใน
        }

        const errorText = document.createElement('p');
        errorText.className = 'invalid-inline-msg text-red-500 text-[11px] mt-1.5 ml-1 font-medium animate-pulse';
        const prefixMsg = isButton ? 'กรุณาเลือกข้อมูล' : 'กรุณากรอกข้อมูล';
        errorText.innerHTML = `<i class="fa-solid fa-circle-exclamation mr-1"></i> ${prefixMsg}`;
        displayElement.parentNode.insertBefore(errorText, displayElement.nextSibling);

        const removeHighlight = () => {
            displayElement.classList.remove('!border-red-500', '!ring-2', '!ring-red-500/20', 'invalid-highlight');
            if (errorText.parentNode) errorText.remove();
            watchElement.removeEventListener('input', removeHighlight);
            watchElement.removeEventListener('change', removeHighlight);
            displayElement.removeEventListener('click', removeHighlight);
        };
        watchElement.addEventListener('input', removeHighlight);
        watchElement.addEventListener('change', removeHighlight);
        displayElement.addEventListener('click', removeHighlight);
    };

    if (document.getElementById('form-create-po')) {
        document.getElementById('form-create-po').addEventListener('submit', async (e) => {
            e.preventDefault();

            const supplierEl = document.getElementById('po-supplier');
            const branchEl = document.getElementById('po-branch');
            const supplier_name = supplierEl.value;
            const branch_id = branchEl.value;

            if (!supplier_name) {
                return highlightPoInvalid(supplierEl, supplierEl, 'กรุณาเลือก Supplier / แหล่งที่มา', true);
            }
            if (!branch_id) {
                return highlightPoInvalid(branchEl, branchEl, 'กรุณาเลือกสาขาปลายทาง', true);
            }

            // วิธีจ่ายเงิน: เครดิตต้องระบุจำนวนวัน
            const payMethod = document.getElementById('po-payment-method')?.value === 'credit' ? 'credit' : 'cash';
            const creditDaysEl = document.getElementById('po-credit-days');
            const creditDays = Number(creditDaysEl?.value);
            if (payMethod === 'credit' && (!Number.isInteger(creditDays) || creditDays < 1 || creditDays > 365)) {
                return highlightPoInvalid(creditDaysEl, creditDaysEl, 'กรุณาระบุจำนวนวันเครดิต (1-365 วัน)', false);
            }

            const rows = document.querySelectorAll('.po-item-row');

            if (rows.length === 0) {
                return showToast('กรุณาเพิ่มรายการสินค้าอย่างน้อย 1 รายการ', 'error');
            }

            const items = [];
            for (let row of rows) {
                const isAccessory = row.dataset.kind === 'accessory';

                // มือถือ/แท็บเล็ตต้องเลือกหมวดหมู่ก่อน (อุปกรณ์เสริมไม่มีหมวดหมู่)
                if (!isAccessory) {
                    const catEl = row.querySelector('[name="po_item_category"]');
                    if (!catEl.value) {
                        return highlightPoInvalid(row.querySelector('.po-chip-group[data-target="po_item_category"]'), catEl, 'กรุณาเลือกหมวดหมู่สินค้า', true);
                    }
                }

                const nameEl = row.querySelector('[name="po_item_name"]');
                if (!nameEl.value.trim()) {
                    return highlightPoInvalid(nameEl, nameEl,
                        isAccessory ? 'กรุณากรอกชื่ออุปกรณ์เสริม' : 'กรุณาเลือกชื่อสินค้า', !isAccessory);
                }

                // สีมีเฉพาะแบบฟอร์มมือถือ/แท็บเล็ต — อุปกรณ์เสริมข้ามไป
                const colorEl = row.querySelector('[name="po_item_color"]');
                if (!isAccessory) {
                    const colorContainer = row.querySelector('.po-chip-group[data-target="po_item_color"]');
                    if (!colorEl.value) {
                        return highlightPoInvalid(colorContainer, colorEl, 'กรุณาเลือกสีสินค้า', true);
                    }
                }

                const costEl = row.querySelector('[name="po_item_cost"]');
                if (!costEl.value.trim()) {
                    return highlightPoInvalid(costEl, costEl, 'กรุณากรอกราคาทุน', false);
                }

                const qtyEl = row.querySelector('[name="po_item_qty"]');
                if (!qtyEl.value.trim()) {
                    return highlightPoInvalid(qtyEl, qtyEl, 'กรุณากรอกจำนวน', false);
                }

                const unitEl = row.querySelector('[name="po_item_unit"]');
                const unitContainer = row.querySelector('.po-chip-group[data-target="po_item_unit"]');
                if (!unitEl.value) {
                    return highlightPoInvalid(unitContainer, unitEl, 'กรุณาเลือกหน่วยนับ', true);
                }

                // เครื่องมือสองต้องบอกว่าเป็นโมเดลไทยหรือโมเดลนอก
                if (!isAccessory && row.querySelector('[name="po_item_condition"]')?.value === 'มือ2') {
                    const originEl = row.querySelector('[name="po_item_origin"]');
                    if (!originEl.value) {
                        return highlightPoInvalid(row.querySelector('.po-chip-group[data-target="po_item_origin"]'), originEl, 'เครื่องมือสองต้องเลือกโมเดลไทยหรือโมเดลนอก', true);
                    }
                }

                const codeEl = row.querySelector('[name="po_item_code"]');
                let product_code = codeEl.value.trim();
                if (!product_code) {
                    // อุปกรณ์เสริมสุ่มรหัสให้ไม่ได้ — รหัสคือตัวระบุ "รุ่น" ที่ใช้ร่วมกันทุกชิ้น
                    // ถ้าสุ่มให้ สั่งรุ่นเดิมรอบหน้าจะได้รหัสใหม่ แล้วสต็อกจะแตกเป็นคนละตัวสินค้า
                    // (executeFinalizeImport ฝั่งเซิร์ฟเวอร์ใช้ product_code ตัดสินว่าจะบวกเข้าตัวเดิมหรือสร้างใหม่)
                    if (isAccessory) {
                        return highlightPoInvalid(codeEl, codeEl,
                            'กรุณาระบุรหัสสินค้าของอุปกรณ์เสริม — รุ่นเดียวกันต้องใช้รหัสเดิมเสมอ เพื่อให้สต็อกรวมเป็นตัวเดียว', false);
                    }
                    // มือถือ/แท็บเล็ต: รหัสจริงคือ IMEI รายเครื่องที่สแกนตอนตรวจรับ
                    // ตรงนี้เป็นแค่รหัสอ้างอิงชั่วคราวของบรรทัดในใบสั่งซื้อ จึงสุ่มได้
                    product_code = 'SKU-' + Date.now().toString().slice(-6) + Math.floor(100 + Math.random() * 900);
                }
                items.push({
                    product_name: nameEl.value.trim(),
                    product_code: product_code,
                    item_kind: isAccessory ? 'accessory' : 'device',
                    category: isAccessory ? '' : row.querySelector('[name="po_item_category"]').value,
                    color: (isAccessory || colorEl.value === PO_NO_COLOR) ? '' : colorEl.value,
                    capacity: isAccessory ? '' : row.querySelector('[name="po_item_capacity"]').value,
                    condition: isAccessory ? '' : (row.querySelector('[name="po_item_condition"]')?.value || 'มือ1'),
                    model_origin: isAccessory ? '' : (row.querySelector('[name="po_item_origin"]')?.value || ''),
                    unit: unitEl.value,
                    ordered_qty: Number(qtyEl.value),
                    cost_price: Number(costEl.value),
                    // ชนิดของแถวเป็นตัวตัดสินเลย ไม่ต้องถามผู้ใช้:
                    // มือถือ/แท็บเล็ต = บันทึก IMEI เสมอ, อุปกรณ์เสริม = ไม่บันทึกเสมอ
                    track_imei: !isAccessory
                });
            }

            // ส่วนลดจากเคลมที่กดใช้ไว้ (เฉพาะตอนสร้างใหม่) — เช็คเบื้องต้นว่าไม่เกินยอดของชนิดนั้น เซิร์ฟเวอร์ตรวจซ้ำอีกชั้น
            const claim_ids = [];
            if (!editingPOId) {
                for (const kind of Object.keys(poClaimKinds)) {
                    const st = poClaimState[kind];
                    if (!st.applied) continue;
                    if (poClaimTotal(kind) > poKindSubtotal(kind) + 0.01) {
                        return showToast(`ส่วนลดสำหรับ${poClaimKinds[kind]}มากกว่ายอดสินค้าชนิดนี้ในใบ กรุณาเพิ่มรายการหรือยกเลิกการใช้ส่วนลด`, 'error');
                    }
                    st.claims.forEach(c => claim_ids.push(c.id));
                }
            }

            try {
                const url = editingPOId
                    ? `${API_BASE_URL}/purchase-orders/${editingPOId}/update`
                    : `${API_BASE_URL}/purchase-orders`;

                const res = await authFetch(url, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        supplier_name, branch_id, items, claim_ids,
                        // ซื้อสด/เครดิต (credit_days มีค่าเฉพาะเครดิต) และหมายเหตุของใบ
                        payment_method: payMethod,
                        credit_days: payMethod === 'credit' ? creditDays : 0,
                        remark: document.getElementById('po-remark')?.value || '',
                        // ว่าง = ไม่กำหนดวันจ่าย — ส่งไปเสมอ เพื่อให้ตอนแก้ไขลบวันที่ทิ้งได้ด้วย
                        payment_due_date: document.getElementById('po-payment-due-date')?.value || '',
                        // วันที่คาดว่าจะได้รับ — สาขาที่ขอเบิกจะเห็นว่ากำลังสั่งซื้อและคาดว่าจะได้รับวันไหน
                        expected_arrival: document.getElementById('po-expected-arrival')?.value || ''
                    })
                });
                const json = await res.json();
                if (json.success) {
                    const wasEditing = !!editingPOId;
                    showToast(wasEditing ? 'แก้ไขใบสั่งซื้อสำเร็จ' : 'สร้างใบสั่งซื้อสำเร็จ');
                    // วงเงินซัพ: เตือนอย่างเดียว ไม่ห้ามสร้างใบ
                    if (json.credit_warning) showToast(`⚠ ${json.credit_warning}`, 'warning');

                    // เซิร์ฟเวอร์เพิ่งจดรหัสอุปกรณ์เสริมใหม่ลง master data — ล้างแคชฝั่งหน้าเว็บ
                    // ไม่งั้นรหัสที่เพิ่งตั้งจะยังไม่โผล่ใน dropdown จนกว่าจะรีเฟรชหน้า
                    // แล้วคนจะตั้งรหัสใหม่ซ้ำอีกใบ จนสต็อกแตกตอนของถึง
                    if (items.some(i => i.item_kind === 'accessory')) {
                        poProductCatalog = null;
                        poCatalogPromise = null;
                        if (typeof fetchMasterData === 'function') {
                            fetchMasterData().catch(e => console.error('[PO] รีเฟรช master data ไม่สำเร็จ:', e));
                        }
                    }

                    stopEditingPO();
                    loadPoPending(); // เซิร์ฟเวอร์หักยอดคำขอเบิกแล้ว — ตัวเลขข้างชื่อสาขาต้องลดตาม
                    const historyLoaded = loadPOHistory(); // Refresh history cache
                    switchPoTab('history');
                    showPoPage('history'); // สร้างจากหน้าแดชบอร์ดก็ต้องเห็นใบที่เพิ่งบันทึกในประวัติ

                    // สร้างใหม่สำเร็จ → ถามว่าจะพิมพ์ใบสั่งซื้อเลยไหม
                    // ใช้ข้อมูลจากประวัติ (populate สาขา/ผู้สั่งซื้อแล้ว) เพราะ response ของ POST ไม่ได้ populate
                    if (!wasEditing && json.data && json.data._id) {
                        const newId = String(json.data._id);
                        const poNo = json.data.po_number || '';
                        showConfirm(
                            'สั่งซื้อสำเร็จ',
                            `สร้างใบสั่งซื้อ <strong class="font-mono">${poEsc(poNo)}</strong> เรียบร้อยแล้ว<br><span class="text-body-muted text-xs">ต้องการพิมพ์ใบสั่งซื้อเลยหรือไม่</span>`,
                            async () => {
                                await historyLoaded;
                                const po = poHistoryCache.find(p => String(p._id) === newId) || json.data;
                                window.open(`po-print.html?data=${encodeURIComponent(JSON.stringify(po))}`, '_blank');
                            },
                            'พิมพ์ใบสั่งซื้อ',
                            'success'
                        );
                        const cancelBtn = document.getElementById('confirm-cancel-btn');
                        if (cancelBtn) cancelBtn.textContent = 'ไว้ทีหลัง';
                    }
                } else {
                    showToast(json.message, 'error');
                }
            } catch (err) {
                console.error(err);
                showToast('เกิดข้อผิดพลาด', 'error');
            }
        });
    }

    // ==========================================
    // PO History & Printing System
    // ==========================================
    let poHistoryCache = [];
    let editingPOId = null;

    // สิทธิ์ "การชำระเงินระบบสั่งซื้อ" — อ่านสดจาก localStorage ทุกครั้ง เพราะ /auth/me ซิงก์สิทธิ์ใหม่ลงมาระหว่างใช้งานได้
    // ไม่มีสิทธิ์ = ไม่เห็นทั้งคอลัมน์การชำระเงินและปุ่มจ่ายเงิน (เซิร์ฟเวอร์ตรวจซ้ำที่ /accounting/po-pay)
    const canManagePO = () => {
        try {
            return !!(JSON.parse(localStorage.getItem('silmin_user') || '{}').permissions || {}).manage_po;
        } catch (e) {
            return false;
        }
    };
    const canPayPO = () => {
        try {
            return !!(JSON.parse(localStorage.getItem('silmin_user') || '{}').permissions || {}).pay_po;
        } catch (e) {
            return false;
        }
    };
    const poHistoryColCount = () => (canPayPO() ? 8 : 7);
    // สลับมุมมอง List/Card ของตารางประวัติการสั่งซื้อ — จำโหมดไว้ข้ามการเข้าหน้า
    // (เดินตามรูปแบบเดียวกับหน้าการมัดจำ/ประวัติการขาย/สมาชิก/เช็คประกัน/จัดการสต็อก/ตรวจนับสต็อก)
    let poHistoryViewMode = localStorage.getItem('po_history_view_mode') === 'card' ? 'card' : 'list';

    const startEditingPO = (po) => {
        editingPOId = po._id;

        // keepEditing: บอก switchPoTab ว่าครั้งนี้ตั้งใจเข้าโหมดแก้ไข ห้ามล้าง editingPOId ทิ้ง
        switchPoTab('create', { keepEditing: true });

        // Update Title/Submit Button text
        const btnCreate = document.getElementById('tab-btn-create-po');
        if (btnCreate) {
            btnCreate.innerHTML = `<i class="fa-solid fa-pen-to-square mr-1.5"></i>แก้ไขใบสั่งซื้อ`;
        }

        const textSubmit = document.getElementById('text-submit-po');
        if (textSubmit) textSubmit.textContent = 'บันทึกการแก้ไขใบสั่งซื้อ';

        const cancelEditBtn = document.getElementById('btn-cancel-edit-po');
        if (cancelEditBtn) cancelEditBtn.classList.remove('hidden');

        // Populate Supplier and Branch
        document.getElementById('po-supplier').value = po.supplier_name;
        refreshPoSupplierCredit(po.supplier_name);
        document.getElementById('po-branch').value = po.branch_id?._id || po.branch_id || '';
        // เซิร์ฟเวอร์เก็บกำหนดจ่ายเป็นเที่ยงคืน UTC จึงตัด 10 ตัวแรกของ ISO ได้วันที่ตรงตามที่กรอกไว้
        const dueEl = document.getElementById('po-payment-due-date');
        if (dueEl) dueEl.value = po.payment_due_date ? String(po.payment_due_date).slice(0, 10) : '';
        const arrivalEl = document.getElementById('po-expected-arrival');
        if (arrivalEl) arrivalEl.value = po.expected_arrival ? String(po.expected_arrival).slice(0, 10) : '';
        // วิธีจ่ายเงิน/หมายเหตุ — ใบเก่าไม่มีค่า = ซื้อสด · ไม่เติมกำหนดจ่ายใหม่ทับวันเดิม
        setPoPayment(po.payment_method === 'credit' ? 'credit' : 'cash', Number(po.credit_days) || 0, { fillDue: false });
        const remarkEl = document.getElementById('po-remark');
        if (remarkEl) remarkEl.value = po.remark || '';

        // Clear items container
        const container = document.getElementById('po-items-container');
        container.innerHTML = '';
        syncPoItemsEmptyState(); // ใบที่ไม่มีรายการเลยต้องเห็นสถานะว่าง ไม่ใช่ช่องโล่งๆ

        // Populate Items
        if (po.items && po.items.length > 0) {
            po.items.forEach(item => {
                // ใบเก่าที่สร้างก่อนมีฟิลด์ item_kind ต้องเดาชนิดจาก track_imei
                //
                // ⚠️ ห้ามเดาเป็น device ทั้งหมด: ตอนนี้แถว device บันทึก IMEI เสมอ ถ้าเอารายการเก่า
                //    ที่เคยเลือก "ไม่บันทึกเลข IMEI" มากางเป็นแถว device แล้วกดบันทึก มันจะถูกพลิกเป็น
                //    track_imei = true เงียบๆ ทั้งที่ผู้ใช้แค่เข้ามาแก้จำนวน — แล้วตอนตรวจรับจะกลายเป็น
                //    บังคับสแกน IMEI ของสินค้าที่ไม่มี IMEI ทำให้รับของเข้าสต็อกไม่ได้เลย
                //    รายการเก่าที่ track_imei = false ก็คืออุปกรณ์เสริมที่สั่งผ่านฟอร์มเดิมนั่นเอง
                const kind = item.item_kind
                    ? (item.item_kind === 'accessory' ? 'accessory' : 'device')
                    : (item.track_imei ? 'device' : 'accessory');
                addPoItemRow(kind);
                const rows = container.querySelectorAll('.po-item-row');
                const row = rows[rows.length - 1];

                // Populate fields in this row
                setPoRowValue(row, 'po_item_name', item.product_name || '');
                setPoRowValue(row, 'po_item_code', item.product_code || '');
                setPoRowValue(row, 'po_item_category', item.category || '');
                row.querySelector('[name="po_item_category"]')?.dispatchEvent(new CustomEvent('change', { detail: { keepName: true } }));
                setPoRowValue(row, 'po_item_color', item.color || '');
                setPoRowValue(row, 'po_item_capacity', item.capacity || '');
                if (kind === 'device') {
                    setPoRowValue(row, 'po_item_condition', item.condition === 'มือ2' ? 'มือ2' : 'มือ1');
                    row.querySelector('[name="po_item_condition"]')?.dispatchEvent(new Event('change')); // โชว์/ซ่อนช่องชนิดโมเดลตามสภาพ
                    setPoRowValue(row, 'po_item_origin', item.model_origin || '');
                }
                // เขียนทับหน่วยนับเฉพาะตอนใบเดิมมีค่าจริง — ใบที่สร้างก่อนแก้บั๊ก "unit หายตอนสร้าง"
                // จะไม่มีหน่วยเก็บไว้ ปล่อยให้ใช้ค่าเริ่มต้นตามชนิดของแถวแทนการโชว์ว่างเปล่า
                if (item.unit) setPoRowValue(row, 'po_item_unit', item.unit);
                setPoRowValue(row, 'po_item_qty', item.ordered_qty || 1);
                setPoRowValue(row, 'po_item_cost', item.cost_price || 0);

                // ซิงก์ชิปที่เลือกไว้ให้ตรงกับค่าจริง — ทั้งสองแบบฟอร์มเก็บค่าไว้ใน input ที่ data-target ชี้ไป
                // ถ้าไม่ทำ ตอนกดแก้ไขจะเห็นชิปไม่ถูกไฮไลต์ ทั้งที่ค่าข้างในมีอยู่
                row.querySelectorAll('.po-chip-group[data-target]').forEach(group => {
                    const holder = row.querySelector(`[name="${group.getAttribute('data-target')}"]`);
                    if (!holder) return;
                    group.querySelectorAll('.po-chip').forEach(chip => {
                        const on = chip.getAttribute('data-value') === holder.value;
                        chip.classList.toggle('ring-2', on);
                        chip.classList.toggle('ring-accent-ink', on);
                        chip.classList.toggle('text-accent-ink', on);
                        chip.classList.toggle('apple-active-neutral', on);
                        chip.classList.toggle('text-body-muted', !on);
                    });
                });

                // แถวมือถือที่ใบเดิมไม่มีสี = "ไม่ระบุสี" — กดชิปนี้ให้ค่าและไฮไลต์ตรงกัน ไม่งั้นบันทึกซ้ำจะติด "กรุณาเลือกสีสินค้า"
                if (kind === 'device' && !item.color) {
                    row.querySelector(`.po-chip-color[data-value="${PO_NO_COLOR}"]`)?.click();
                }

                // คิดยอดของแถว — ต้องทำทั้งสองชนิด ไม่งั้นแถวจะโชว์ยอดรวม ฿0 ทั้งที่กรอกราคาและจำนวนมาแล้ว
                row.querySelector('[name="po_item_qty"]').dispatchEvent(new Event('input'));
            });
        }
    };

    const stopEditingPO = () => {
        editingPOId = null;

        const btnCreate = document.getElementById('tab-btn-create-po');
        if (btnCreate) {
            btnCreate.innerHTML = `<i class="fa-solid fa-plus mr-1.5"></i>สร้างใบสั่งซื้อ`;
        }

        const textSubmit = document.getElementById('text-submit-po');
        if (textSubmit) textSubmit.textContent = 'สร้างใบสั่งซื้อ';

        const cancelEditBtn = document.getElementById('btn-cancel-edit-po');
        if (cancelEditBtn) cancelEditBtn.classList.add('hidden');

        document.getElementById('form-create-po').reset();
        syncPoPaymentUI(); // reset() คืนค่าเป็นซื้อสด แต่ปุ่ม/ช่องเครดิตต้องวาดใหม่เอง
        renderPoBranchPending(); // reset() ไม่ยิง change — เก็บป้ายคำขอของสาขาเดิมออก
        document.getElementById('po-items-container').innerHTML = '';
        refreshPoClaimDiscounts(''); // form.reset() ไม่ยิง change — ล้างส่วนลดเคลมที่กดใช้ค้างไว้เอง
        syncPoItemsEmptyState();
        calculatePOTotal();
    };

    if (document.getElementById('btn-cancel-edit-po')) {
        document.getElementById('btn-cancel-edit-po').addEventListener('click', stopEditingPO);
    }

    // Switch between PO tabs
    const switchPoTab = (tabName, { keepEditing = false } = {}) => {
        const btnCreate = document.getElementById('tab-btn-create-po');
        const btnHistory = document.getElementById('tab-btn-po-history');
        const contentCreate = document.getElementById('tab-content-create-po');
        const contentHistory = document.getElementById('tab-content-po-history');

        if (!btnCreate || !btnHistory || !contentCreate || !contentHistory) return;

        if (tabName === 'create') {
            // ⚠️ กันข้อมูลหาย: editingPOId เคยถูกล้างแค่ตอนบันทึกสำเร็จกับตอนกดปุ่ม "ยกเลิก" เท่านั้น
            //    ถ้าผู้ใช้เข้าโหมดแก้ไขแล้วปิดหน้าต่างด้วยกากบาท (ซึ่งแค่สลับไปแท็บประวัติ) ค่าจะค้างไว้
            //    รอบถัดไปที่กด "สร้างใบสั่งซื้อ" แล้วบันทึก จะกลายเป็นยิง /update ทับใบเก่าใบนั้น
            //    ทำให้ใบเดิมถูกแทนที่ด้วยรายการใหม่หายไปทั้งใบ
            //    เปิดหน้าต่างสร้างเองเมื่อไหร่ = ต้องออกจากโหมดแก้ไขเสมอ
            //    (เช็ก editingPOId ก่อน เพื่อไม่ไปล้างร่างของคนที่กำลังกรอกใบใหม่ค้างไว้)
            if (!keepEditing && editingPOId) stopEditingPO();

            contentCreate.classList.remove('opacity-0', 'pointer-events-none');
            contentHistory.classList.add('hidden');
            loadPoPending(); // เปิดฟอร์มทุกครั้งโหลดตัวเลขใหม่ ให้ตรงกับคำขอล่าสุด

            btnCreate.className = 'px-5 py-2.5 rounded-lg text-sm font-semibold transition-all duration-200 bg-primary text-on-primary';
            btnHistory.className = 'px-5 py-2.5 rounded-lg text-sm font-semibold transition-all duration-200 text-body-muted hover:text-ink hover:bg-surface-chip/50';
        } else {
            contentCreate.classList.add('opacity-0', 'pointer-events-none');
            contentHistory.classList.remove('hidden');

            btnHistory.className = 'px-5 py-2.5 rounded-lg text-sm font-semibold transition-all duration-200 bg-primary text-on-primary';
            btnCreate.className = 'px-5 py-2.5 rounded-lg text-sm font-semibold transition-all duration-200 text-body-muted hover:text-ink hover:bg-surface-chip/50';

            loadPOHistory();
        }
    };

    if (document.getElementById('tab-btn-create-po')) {
        document.getElementById('tab-btn-create-po').addEventListener('click', () => switchPoTab('create'));
    }
    if (document.getElementById('tab-btn-po-history')) {
        document.getElementById('tab-btn-po-history').addEventListener('click', () => switchPoTab('history'));
    }

    if (document.getElementById('btn-refresh-po-history')) {
        document.getElementById('btn-refresh-po-history').addEventListener('click', () => loadPOHistory());
    }

    const handlePOFilterChange = () => {
        renderPOHistoryTable();
    };

    if (document.getElementById('search-po-history')) {
        document.getElementById('search-po-history').addEventListener('input', handlePOFilterChange);
    }
    if (document.getElementById('filter-po-status')) {
        document.getElementById('filter-po-status').addEventListener('change', handlePOFilterChange);
    }
    if (document.getElementById('filter-po-branch')) {
        document.getElementById('filter-po-branch').addEventListener('change', handlePOFilterChange);
    }
    if (document.getElementById('filter-po-supplier')) {
        document.getElementById('filter-po-supplier').addEventListener('change', handlePOFilterChange);
    }

    // สลับมุมมอง List/Card ของตารางประวัติการสั่งซื้อ — ผูกครั้งเดียวตอนไฟล์นี้ถูกโหลด
    // (window.initAccountingPO ถูกเรียกซ้ำทุกครั้งที่เข้าหน้านี้ ผูก listener ในนั้นจะซ้อนกันเพิ่มเรื่อยๆ
    // เหตุผลเดียวกับที่ page-stock-audit.js ผูกปุ่มสลับมุมมองไว้ที่ top-level แทน)
    const poHistoryViewListBtn = document.getElementById('po-history-view-list');
    const poHistoryViewCardBtn = document.getElementById('po-history-view-card');
    if (poHistoryViewListBtn && poHistoryViewCardBtn) {
        const syncPoHistoryViewButtons = (mode) => window.syncViewToggleButtons(poHistoryViewListBtn, poHistoryViewCardBtn, mode);
        const applyPoHistoryViewMode = (mode) => {
            poHistoryViewMode = mode;
            localStorage.setItem('po_history_view_mode', mode);
            syncPoHistoryViewButtons(mode);
            renderPOHistoryTable();
        };
        poHistoryViewListBtn.addEventListener('click', () => applyPoHistoryViewMode('list'));
        poHistoryViewCardBtn.addEventListener('click', () => applyPoHistoryViewMode('card'));
        syncPoHistoryViewButtons(poHistoryViewMode);
    }

    // Skeleton loading แถวตารางประวัติการสั่งซื้อ — ใช้โทนเดียวกับ skeleton หน้าจัดการสต็อก
    // (bg-skeleton + animate-pulse) ให้จังหวะกระพริบของทั้งระบบเป็นแบบเดียวกัน
    const syncPoHistoryPaymentHeader = () => {
        const th = document.getElementById('th-po-history-payment');
        if (th) th.classList.toggle('hidden', !canPayPO());
    };

    const renderPOHistoryTableSkeleton = (rowCount = 6) => {
        const tbody = document.getElementById('table-body-po-history');
        if (!tbody) return;
        syncPoHistoryPaymentHeader();
        const bar = (widthClass, extraClass = '') => `<div class="h-3.5 ${widthClass} rounded-full bg-skeleton animate-pulse ${extraClass}"></div>`;
        let rowsHtml = '';
        for (let i = 0; i < rowCount; i++) {
            rowsHtml += `
                <tr>
                    <td class="px-6 py-4">${bar('w-20')}</td>
                    <td class="px-6 py-4">${bar('w-16')}</td>
                    <td class="px-6 py-4">${bar('w-28')}</td>
                    <td class="px-6 py-4">${bar('w-24')}</td>
                    <td class="px-6 py-4 text-right">${bar('w-16 ml-auto')}</td>
                    <td class="px-6 py-4 text-center">
                        <div class="h-5 w-20 mx-auto rounded-[0.375rem] bg-skeleton animate-pulse"></div>
                    </td>
                    ${canPayPO() ? `<td class="px-6 py-4 text-center">
                        <div class="h-5 w-20 mx-auto rounded-[0.375rem] bg-skeleton animate-pulse"></div>
                    </td>` : ''}
                    <td class="px-6 py-4 text-center">
                        <div class="h-5 w-20 mx-auto rounded-[0.375rem] bg-skeleton animate-pulse"></div>
                    </td>
                    <td class="px-6 py-4 text-right">
                        <div class="flex items-center justify-end gap-1">
                            <div class="w-8 h-8 rounded-lg bg-skeleton animate-pulse"></div>
                            <div class="w-8 h-8 rounded-lg bg-skeleton animate-pulse"></div>
                        </div>
                    </td>
                </tr>
            `;
        }
        tbody.innerHTML = rowsHtml;
    };

    // โครงร่างการ์ด — สัดส่วนบล็อกเดินตามโครงจริงของ renderPOHistoryCard ด้านล่าง
    const renderPOHistoryCardSkeleton = (cardCount = 8) => {
        const cardsWrap = document.getElementById('po-history-view-cards');
        if (!cardsWrap) return;
        const bar = (widthClass, extraClass = '') => `<div class="h-3.5 ${widthClass} rounded-full bg-skeleton animate-pulse ${extraClass}"></div>`;
        let html = '';
        for (let i = 0; i < cardCount; i++) {
            html += `
                <div class="elev-card bg-surface-tile-3 rounded-md p-3.5">
                    <div class="flex items-start justify-between gap-2">
                        ${bar('w-24')}
                        ${bar('w-20 h-5')}
                    </div>
                    ${bar('w-32 mt-2.5')}
                    <div class="grid grid-cols-2 gap-2 mt-3.5 pt-3 border-t border-hairline">
                        <div class="space-y-2">${bar('w-16')}${bar('w-20')}</div>
                        <div class="space-y-2">${bar('w-14')}${bar('w-16')}</div>
                    </div>
                    <div class="flex items-center justify-between mt-3.5 pt-3 border-t border-hairline">
                        ${bar('w-16 h-5')}
                        <div class="flex items-center gap-1.5">
                            <div class="w-8 h-8 rounded-lg bg-skeleton animate-pulse"></div>
                            <div class="w-8 h-8 rounded-lg bg-skeleton animate-pulse"></div>
                        </div>
                    </div>
                </div>
            `;
        }
        cardsWrap.innerHTML = html;
    };

    const renderPOHistorySkeleton = (count = 6) => {
        syncViewWrapVisibility('po-history', poHistoryViewMode);
        if (poHistoryViewMode === 'card') renderPOHistoryCardSkeleton(count);
        else renderPOHistoryTableSkeleton(count);
    };

    const loadPOHistory = async () => {
        const tbody = document.getElementById('table-body-po-history');
        if (!tbody) return;
        renderPOHistorySkeleton();

        try {
            const res = await authFetch(`${API_BASE_URL}/purchase-orders`);
            const json = await res.json();
            if (json.success) {
                poHistoryCache = json.data || [];

                // Populate filters from unique values in history (except status which is static)
                const branchFilter = document.getElementById('filter-po-branch');
                const supplierFilter = document.getElementById('filter-po-supplier');

                if (branchFilter) {
                    // ตัวเลือก = ทุกสาขาในระบบ + ชื่อสาขาที่อยู่ในประวัติ (เผื่อสาขาที่ถูกลบไปแล้ว) — ไม่ใช่เฉพาะสาขาที่เคยมีใบสั่งซื้อ
                    if (!poAllBranchNames.length) {
                        try {
                            const bRes = await authFetch(`${API_BASE_URL}/branches`);
                            const bJson = await bRes.json();
                            if (bJson.success) poAllBranchNames = (bJson.data || []).map(b => b.name).filter(Boolean);
                        } catch (e) { console.error('Error loading branches for PO history filter:', e); }
                    }
                    const uniqueBranches = [...new Set([...poAllBranchNames, ...poHistoryCache.filter(p => p.branch_id && p.branch_id.name).map(p => p.branch_id.name)])]
                        .sort((a, b) => a.localeCompare(b, 'th'));
                    const currentBranch = branchFilter.value;
                    branchFilter.innerHTML = '<option value="">เลือกสาขา</option>' + uniqueBranches.map(b => `<option value="${b}">${b}</option>`).join('');
                    branchFilter.value = currentBranch;
                }

                if (supplierFilter && poHistoryCache.length > 0) {
                    const uniqueSuppliers = [...new Set(poHistoryCache.filter(p => p.supplier_name).map(p => p.supplier_name))];
                    const currentSupplier = supplierFilter.value;
                    supplierFilter.innerHTML = '<option value="">ซัพพลายเออร์</option>' + uniqueSuppliers.map(s => `<option value="${s}">${s}</option>`).join('');
                    supplierFilter.value = currentSupplier;
                }

                renderPOHistoryTable();
                populatePoDashFilters();
                renderPoDashboard();
            } else {
                tbody.innerHTML = `<tr><td colspan="${poHistoryColCount()}" class="text-center py-6 text-red-400">ดึงข้อมูลไม่สำเร็จ: ${json.message}</td></tr>`;
            }
        } catch (err) {
            console.error('Error loading PO history:', err);
            tbody.innerHTML = `<tr><td colspan="${poHistoryColCount()}" class="text-center py-6 text-red-400">เกิดข้อผิดพลาดในการดึงข้อมูล</td></tr>`;
        }
    };

    const updateActiveFilterChip = () => {
        const status = document.getElementById('filter-po-status')?.value;
        const branch = document.getElementById('filter-po-branch')?.value;
        const supplier = document.getElementById('filter-po-supplier')?.value;

        let texts = [];
        if (status) texts.push(`สถานะ:${status}`);
        if (branch) texts.push(`สาขา:${branch}`);
        if (supplier) texts.push(`ซัพพลายเออร์:${supplier}`);

        const textSpan = document.getElementById('po-active-filter-text');
        const container = document.getElementById('po-active-filters-container');

        if (textSpan && container) {
            // โชว์ป้ายเฉพาะตอนมีตัวกรองจริง — "สถานะ:ทั้งหมด" ไม่ได้กรองอะไรจึงไม่ต้องโชว์
            if (texts.length > 0) {
                textSpan.textContent = texts.join(', ');
                container.style.display = 'flex';
            } else {
                container.style.display = 'none';
            }
        }
    };

    // ปุ่มลัดกรองสถานะ (พร้อมตัวเลข) เหนือตาราง — กดทีเดียวเห็นงานที่ต้องทำ
    let poQuickFilter = 'all';
    const PO_QUICK_FILTERS = [
        { key: 'all', label: 'ทั้งหมด', needPay: false, test: () => true },
        { key: 'unpaid', label: 'ยังไม่ชำระ', needPay: true, test: (po, d) => d.canPayNow },
        { key: 'overdue', label: 'เลยกำหนด', needPay: true, test: (po, d) => d.isOverdue, danger: true },
        { key: 'shipping', label: 'รอจัดส่ง', needPay: false, test: (po) => po.status === 'รอจัดส่ง' }
    ];

    const renderPoQuickTabs = () => {
        const box = document.getElementById('po-quick-tabs');
        if (!box) return;
        const canPay = canPayPO();
        const tabs = PO_QUICK_FILTERS.filter(f => canPay || !f.needPay);
        if (!tabs.some(f => f.key === poQuickFilter)) poQuickFilter = 'all';

        const counts = {};
        tabs.forEach(f => { counts[f.key] = 0; });
        poHistoryCache.forEach(po => {
            const d = buildPoHistoryCardData(po);
            tabs.forEach(f => { if (f.test(po, d)) counts[f.key]++; });
        });

        box.innerHTML = tabs.map(f => {
            const on = f.key === poQuickFilter;
            const base = 'px-3.5 py-2 rounded-xl text-sm font-medium transition-colors cursor-pointer flex items-center gap-2';
            const look = on
                ? 'bg-surface-chip text-accent-ink ring-1 ring-accent-ink'
                : 'bg-field text-body-muted hover:text-ink';
            const countLook = (f.danger && counts[f.key] > 0) ? 'text-state-danger-soft font-semibold' : '';
            return `<button type="button" data-quick="${f.key}" aria-pressed="${on}" class="${base} ${look}">${escHtml(f.label)}<span class="font-mono text-xs ${countLook}">${counts[f.key].toLocaleString('th-TH')}</span></button>`;
        }).join('');

        box.querySelectorAll('button[data-quick]').forEach(btn => {
            btn.addEventListener('click', () => {
                poQuickFilter = btn.dataset.quick;
                renderPOHistoryTable();
            });
        });
    };

    // ข้อมูลที่คำนวณร่วมกันระหว่างแถวตารางกับการ์ด — แยกออกมาครั้งเดียวเพื่อไม่ให้สองมุมมองเพี้ยนจากกัน
    const buildPoHistoryCardData = (po) => {
        let dateStr = '-';
        if (po.createdAt) {
            const date = new Date(po.createdAt);
            const day = date.getDate().toString().padStart(2, '0');
            const month = (date.getMonth() + 1).toString().padStart(2, '0');
            const year = date.getFullYear() + 543; // Buddhist Era
            dateStr = `${day}/${month}/${year}`;
        }

        const branchName = (po.branch_id && po.branch_id.name) ? po.branch_id.name : '-';

        let totalAmount = 0;
        let totalQty = 0;
        if (po.items && po.items.length > 0) {
            po.items.forEach(item => {
                totalAmount += (item.cost_price || 0) * (item.ordered_qty || 0);
                totalQty += item.ordered_qty || 0;
            });
        }

        // Status Badge (dot + pill) — สีไล่ตามลำดับสถานะจริงของ PO (ต้องตรงกับ enum ใน models/index.js)
        const statusStyles = {
            'รอจัดส่ง': { dot: 'bg-sky-500', badge: 'bg-sky-500/10', text: 'text-sky-400' },
            'ของถึงสาขาแล้ว': { dot: 'bg-blue-500', badge: 'bg-blue-500/10', text: 'text-blue-400' },
            'กำลังตรวจรับ': { dot: 'bg-amber-500', badge: 'bg-amber-500/10', text: 'text-amber-400' },
            'นำเข้าสำเร็จ': { dot: 'bg-state-ok', badge: 'bg-state-ok-tint/[0.12]', text: 'text-state-ok' },
            'ยกเลิก': { dot: 'bg-state-danger', badge: 'bg-state-danger/[0.12]', text: 'text-state-danger' }
        };
        const st = statusStyles[po.status] || { dot: 'bg-body-muted', badge: 'bg-ink/5', text: 'text-body-muted' };

        // สถานะการชำระเงิน — สีชุดเดียวกับตารางในหน้าบัญชี (renderAccountingTable) ให้สองหน้าอ่านตรงกัน
        const payStyles = {
            'ชำระเงินแล้ว': { label: 'ชำระเงินแล้ว', dot: 'bg-state-ok', badge: 'bg-state-ok-tint/[0.12]', text: 'text-state-ok' },
            'ชำระเงินบางส่วน': { label: 'ชำระบางส่วน', dot: 'bg-state-pending', badge: 'bg-state-pending/[0.12]', text: 'text-state-pending' },
            'ยังไม่ได้ชำระ': { label: 'ยังไม่ได้ชำระ', dot: 'bg-state-danger', badge: 'bg-state-danger/[0.12]', text: 'text-state-danger' }
        };
        // ใบที่ยกเลิกแล้วไม่มีหนี้ค้าง — ห้ามโชว์ "ยังไม่ได้ชำระ" สีแดง ให้คนเข้าใจผิดว่าต้องจ่าย
        const pay = po.status === 'ยกเลิก'
            ? { label: '-', dot: 'bg-body-muted', badge: 'bg-ink/5', text: 'text-body-muted' }
            : (payStyles[po.payment_status] || payStyles['ยังไม่ได้ชำระ']);

        // กำหนดจ่าย — เก็บเป็นเที่ยงคืน UTC จึงตัด 10 ตัวแรกของ ISO ได้วันที่ตามที่กรอก (ไม่เพี้ยนตามเขตเวลา)
        let dueStr = '';
        let isOverdue = false;
        let overdueDays = 0;
        if (po.payment_due_date) {
            const iso = String(po.payment_due_date).slice(0, 10);
            const [y, m, dd] = iso.split('-');
            dueStr = `${dd}/${m}/${Number(y) + 543}`;
            const now = new Date();
            const todayIso = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
            isOverdue = iso < todayIso && po.status !== 'ยกเลิก' && po.payment_status !== 'ชำระเงินแล้ว';
            if (isOverdue) {
                // จำนวนวันที่เลยกำหนด (นับจากวันที่ตามปฏิทินทั้งคู่ ไม่ขึ้นกับเขตเวลา)
                const [ty, tm, td] = todayIso.split('-').map(Number);
                overdueDays = Math.round((Date.UTC(ty, tm - 1, td) - Date.UTC(Number(y), Number(m) - 1, Number(dd))) / 86400000);
            }
        }

        const paidAmount = po.paid_amount || 0;
        const discount = po.discount || 0;
        const outstanding = Math.max(0, totalAmount - paidAmount - discount);
        // จ่ายได้ = ไม่ยกเลิก + ยังจ่ายไม่ครบ (เกณฑ์เดียวกับแท็บบัญชีเจ้าหนี้)
        const canPayNow = po.status !== 'ยกเลิก' && po.payment_status !== 'ชำระเงินแล้ว';

        return { dateStr, branchName, totalAmount, totalQty, st, pay, dueStr, isOverdue, overdueDays, paidAmount, discount, outstanding, canPayNow };
    };

    // ทุกแถวใช้โครงเดียวกัน: ป้ายสถานะ · ข้อความกำหนดจ่าย · ปุ่มจ่ายเงิน เรียงในบรรทัดเดียว (ห่อบรรทัดเมื่อจอแคบ)
    // ใบที่เลยกำหนดบอกจำนวนวันตรง ๆ ด้วยสีแดงอ่อนที่อ่านง่ายบนพื้นดำ
    const poPaymentBadgeHtml = (d, po) => `
        <div class="flex flex-wrap items-center justify-center gap-x-2.5 gap-y-1.5">
            <div class="inline-flex items-center gap-2 px-2.5 py-1 rounded-[0.375rem] ${d.pay.badge}">
                <div class="w-2 h-2 rounded-full ${d.pay.dot}"></div>
                <span class="${escHtml(d.pay.text)} font-medium text-xs">${escHtml(d.pay.label)}</span>
            </div>
            ${d.dueStr ? `
                <span class="text-xs ${d.isOverdue ? 'text-state-danger-soft font-semibold' : 'text-ink/70'}" title="กำหนดจ่าย ${d.dueStr}">
                    ${d.isOverdue ? `เลยกำหนด ${d.overdueDays} วัน` : `กำหนดจ่าย ${d.dueStr}`}
                </span>
            ` : ''}
            ${d.canPayNow ? `
                <button type="button" class="btn-pay-po px-3 py-1.5 bg-primary hover:bg-[#E2B93C] text-on-primary font-semibold rounded-[0.375rem] text-xs transition-colors inline-flex items-center gap-1.5 cursor-pointer"
                    data-id="${po._id}" data-no="${po.po_number || ''}" data-amount="${d.totalAmount}"
                    data-paid="${d.paidAmount}" data-discount="${d.discount}" data-outstanding="${d.outstanding}">
                    <i class="fa-solid fa-money-bill-wave"></i> จ่ายเงิน
                </button>
            ` : ''}
        </div>
    `;

    // ยืนยัน + ยกเลิกใบสั่งซื้อ — ใช้ร่วมกันทั้งตารางประวัติและตาราง "ใบสั่งซื้อที่ต้องจ่าย"
    const confirmCancelPO = (po) => {
        showConfirm(
            'ยืนยันการยกเลิกใบสั่งซื้อ',
            `คุณแน่ใจหรือไม่ว่าต้องการยกเลิกใบสั่งซื้อ <strong class="text- font-mono">${poEsc(po.po_number)}</strong>?<br><span class="text-body-muted text-xs">การดำเนินการนี้จะไม่สามารถแก้ไขกลับมาใช้งานได้อีก</span>`,
            async () => {
                try {
                    const res = await authFetch(`${API_BASE_URL}/purchase-orders/${po._id}/cancel`, {
                        method: 'POST'
                    });
                    const json = await res.json();
                    if (json.success) {
                        showToast('ยกเลิกใบสั่งซื้อเรียบร้อยแล้ว');
                        loadPOHistory();
                    } else {
                        showToast(json.message, 'error');
                    }
                } catch (e2) {
                    console.error(e2);
                    showToast('เกิดข้อผิดพลาดในการยกเลิกใบสั่งซื้อ', 'error');
                }
            },
            'ยืนยันการยกเลิก',
            'danger'
        );
    };

    const bindPoHistoryActionHandlers = (el, po) => {
        el.querySelector('.btn-view-po').addEventListener('click', (e) => {
            e.stopPropagation();
            openViewPOModal(po);
        });

        el.querySelector('.btn-print-po').addEventListener('click', (e) => {
            e.stopPropagation();
            const encodedData = encodeURIComponent(JSON.stringify(po));
            window.open(`po-print.html?data=${encodedData}`, '_blank');
        });

        const payBtn = el.querySelector('.btn-pay-po');
        if (payBtn) {
            payBtn.addEventListener('click', (e) => {
                e.stopPropagation(); // การ์ดทั้งใบคลิกแล้วเปิดรายละเอียด — กันไม่ให้เด้งซ้อน
                openPoPaymentDialog(payBtn, () => loadPOHistory());
            });
        }

        // เมนูสามจุด: ยกเลิกใบ PO อยู่ในนี้ ไม่วางติดปุ่มอื่นเพื่อกันกดพลาด
        const moreBtn = el.querySelector('.btn-more-po');
        if (moreBtn) {
            moreBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                openPoMoreMenu(moreBtn, po);
            });
        }
    };

    // เมนูลอย (position: fixed) — ตารางมี overflow-x ซึ่งตัดเมนูแบบ absolute ของแถวล่าง ๆ
    let poMoreMenuEl = null;
    const closePoMoreMenu = () => {
        if (poMoreMenuEl) { poMoreMenuEl.remove(); poMoreMenuEl = null; }
    };
    const openPoMoreMenu = (btn, po) => {
        const wasOpenForThis = poMoreMenuEl && poMoreMenuEl.dataset.id === po._id;
        closePoMoreMenu();
        if (wasOpenForThis) return;

        const menu = document.createElement('div');
        menu.dataset.id = po._id;
        menu.className = 'fixed z-[100] min-w-[10rem] rounded-xl bg-panel shadow-lg ring-1 ring-divider p-1';
        // ยกเลิกได้เฉพาะใบที่ยังรอจัดส่ง — ใบอื่นโชว์เป็นปุ่มจาง พร้อมบอกเหตุผล
        const canCancel = po.status === 'รอจัดส่ง' || po.status === 'สั่งซื้อแล้ว';
        menu.innerHTML = canCancel
            ? `<button type="button" class="w-full flex items-center gap-2 px-3 py-2 rounded-lg text-sm text-state-danger-soft hover:bg-state-danger/10 transition-colors cursor-pointer">
                    <i class="fa-solid fa-trash-can text-xs"></i> ยกเลิกใบ PO
               </button>`
            : `<div class="px-3 py-2 text-sm text-body-muted">ยกเลิกไม่ได้<br><span class="text-xs">ใบนี้ไม่ได้อยู่ในสถานะรอจัดส่ง</span></div>`;
        const cancelBtn = menu.querySelector('button');
        if (cancelBtn) {
            cancelBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                closePoMoreMenu();
                confirmCancelPO(po);
            });
        }
        document.body.appendChild(menu);

        const r = btn.getBoundingClientRect();
        const h = menu.offsetHeight;
        const top = (r.bottom + h + 8 > window.innerHeight) ? Math.max(8, r.top - h - 4) : r.bottom + 4;
        menu.style.top = `${top}px`;
        menu.style.left = `${Math.max(8, r.right - menu.offsetWidth)}px`;
        poMoreMenuEl = menu;
    };
    // ปิดเมนูเมื่อคลิกที่อื่น เลื่อนหน้า หรือกด Esc (ผูกครั้งเดียว)
    document.addEventListener('click', closePoMoreMenu);
    window.addEventListener('scroll', closePoMoreMenu, true);
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closePoMoreMenu(); });

    const poHistoryActionButtonsHtml = (po) => `
        <button class="btn-view-po text-ink hover:text-indigo-400 transition-colors p-2" title="รายละเอียดใบ PO" aria-label="ดูรายละเอียดใบ PO">
            <i class="fa-solid fa-eye"></i>
        </button>
        <button class="btn-print-po text-ink hover:text-amber-400 transition-colors p-2" title="พิมพ์ใบ PO" aria-label="พิมพ์ใบ PO">
            <i class="fa-solid fa-print"></i>
        </button>
        <button class="btn-more-po text-ink hover:text-accent-ink transition-colors p-2 w-9 h-9 inline-flex items-center justify-center" title="เพิ่มเติม" aria-label="เมนูเพิ่มเติม" aria-haspopup="true">
            <span class="flex flex-col gap-[3px]" aria-hidden="true">
                <span class="block w-[3.5px] h-[3.5px] rounded-full bg-current"></span>
                <span class="block w-[3.5px] h-[3.5px] rounded-full bg-current"></span>
                <span class="block w-[3.5px] h-[3.5px] rounded-full bg-current"></span>
            </span>
        </button>
    `;

    const poHistoryRowMarkup = (po) => {
        const d = buildPoHistoryCardData(po);
        const tr = document.createElement('tr');
        tr.className = 'hover:bg-divider transition-colors';
        tr.innerHTML = `
            <td class="pl-5 pr-6 py-4 text-ink text-sm whitespace-nowrap border-l-4 ${d.isOverdue ? 'border-state-danger' : 'border-transparent'}">
                <i class="fa-regular fa-clock text-ink/70 mr-1.5"></i>${d.dateStr}
            </td>
            <td class="px-6 py-4 font-mono font-semibold text-accent-ink whitespace-nowrap">${po.po_number || '-'}</td>
            <td class="px-6 py-4 text-ink font-medium whitespace-nowrap">${escHtml(po.supplier_name) || '-'}</td>
            <td class="px-6 py-4 text-ink text-sm whitespace-nowrap">
                <i class="fa-solid fa-location-dot text-ink/70 mr-1.5"></i>${escHtml(d.branchName)}
            </td>
            <td class="px-6 py-4 text-right font-mono text-ink whitespace-nowrap">฿${d.totalAmount.toLocaleString()}</td>
            <td class="px-6 py-4 text-center whitespace-nowrap">
                <div class="inline-flex items-center gap-2 px-2.5 py-1 rounded-[0.375rem] ${d.st.badge}">
                    <div class="w-2 h-2 rounded-full ${d.st.dot}"></div>
                    <span class="${escHtml(d.st.text)} font-medium text-xs">${po.status || '-'}</span>
                </div>
            </td>
            ${canPayPO() ? `<td class="px-6 py-4 text-center whitespace-nowrap">${poPaymentBadgeHtml(d, po)}</td>` : ''}
            <td class="px-6 py-4 text-right whitespace-nowrap">
                <div class="flex items-center justify-end gap-1">${poHistoryActionButtonsHtml(po)}</div>
            </td>
        `;
        bindPoHistoryActionHandlers(tr, po);
        return tr;
    };

    // การ์ด — โครง: หัว (เลขที่ PO / สถานะ) · Supplier · สาขา+ยอดรวม 2 คอลัมน์ · footer (วันที่สร้าง + ปุ่มจัดการ)
    const renderPOHistoryCard = (po) => {
        const d = buildPoHistoryCardData(po);
        const card = document.createElement('div');
        card.className = 'elev-card pos-card bg-surface-tile-3 rounded-md p-3.5 transition-all hover:-translate-y-1 border-none cursor-pointer';
        card.innerHTML = `
            <div class="flex items-start justify-between gap-2">
                <span class="font-mono font-semibold text-accent-ink truncate">${po.po_number || '-'}</span>
                <div class="shrink-0 inline-flex items-center gap-2 px-2.5 py-1 rounded-[0.375rem] ${d.st.badge}">
                    <div class="w-2 h-2 rounded-full ${d.st.dot}"></div>
                    <span class="${escHtml(d.st.text)} font-medium text-xs">${po.status || '-'}</span>
                </div>
            </div>
            <p class="text-ink font-medium mt-2.5 truncate">${escHtml(po.supplier_name) || '-'}</p>

            <div class="grid grid-cols-2 gap-2 mt-3.5 pt-3 border-t border-hairline text-xs">
                <div class="min-w-0">
                    <p class="text-ink/60">สาขาปลายทาง</p>
                    <p class="text-ink mt-0.5 truncate">${escHtml(d.branchName)}</p>
                </div>
                <div class="min-w-0">
                    <p class="text-ink/60">ยอดรวม</p>
                    <p class="font-mono text-ink mt-0.5 truncate">฿${d.totalAmount.toLocaleString()}</p>
                </div>
                ${canPayPO() ? `
                <div class="col-span-2 min-w-0">
                    <p class="text-ink/60 mb-1">การชำระเงิน</p>
                    ${poPaymentBadgeHtml(d, po)}
                </div>` : ''}
            </div>

            <div class="flex items-center justify-between mt-3.5 pt-3 border-t border-hairline">
                <span class="text-xs text-ink/70"><i class="fa-regular fa-clock mr-1"></i>${d.dateStr}</span>
                <div class="flex items-center gap-1">${poHistoryActionButtonsHtml(po)}</div>
            </div>
        `;
        bindPoHistoryActionHandlers(card, po);
        card.addEventListener('click', () => openViewPOModal(po));
        return card;
    };

    const renderPOHistoryTable = () => {
        const tbody = document.getElementById('table-body-po-history');
        const cardsWrap = document.getElementById('po-history-view-cards');
        if (!tbody) return;

        const listWrap = document.getElementById('po-history-view-list-wrap');
        if (listWrap) listWrap.classList.toggle('hidden', poHistoryViewMode !== 'list');
        if (cardsWrap) cardsWrap.classList.toggle('hidden', poHistoryViewMode !== 'card');

        updateActiveFilterChip();
        syncPoHistoryPaymentHeader();
        renderPoQuickTabs();

        const query = (document.getElementById('search-po-history')?.value || '').trim().toLowerCase();
        const statusFilter = document.getElementById('filter-po-status')?.value || '';
        const branchFilter = document.getElementById('filter-po-branch')?.value || '';
        const supplierFilter = document.getElementById('filter-po-supplier')?.value || '';

        const filtered = poHistoryCache.filter(po => {
            const poNum = (po.po_number || '').toLowerCase();
            const supplier = (po.supplier_name || '').toLowerCase();
            const branchName = (po.branch_id && po.branch_id.name) ? po.branch_id.name : '';

            const matchSearch = poNum.includes(query) || supplier.includes(query);
            const matchStatus = statusFilter === '' || po.status === statusFilter;
            const matchBranch = branchFilter === '' || branchName === branchFilter;
            const matchSupplier = supplierFilter === '' || po.supplier_name === supplierFilter;

            if (!(matchSearch && matchStatus && matchBranch && matchSupplier)) return false;
            const quick = PO_QUICK_FILTERS.find(f => f.key === poQuickFilter);
            return !quick || quick.test(po, buildPoHistoryCardData(po));
        });

        // ใบที่เลยกำหนดขึ้นก่อน (เลยนานสุดอยู่บนสุด) ที่เหลือคงลำดับเดิม
        const overdueRank = (po) => buildPoHistoryCardData(po).overdueDays;
        const ranks = new Map(filtered.map(po => [po, overdueRank(po)]));
        filtered.sort((a, b) => ranks.get(b) - ranks.get(a));

        const countLabel = document.getElementById('po-history-total-count');
        if (countLabel) countLabel.textContent = filtered.length;

        if (filtered.length === 0) {
            tbody.innerHTML = `<tr><td colspan="${poHistoryColCount()}" class="px-6 py-8 text-center text-body-muted italic">ไม่มีรายการใบสั่งซื้อ</td></tr>`;
            if (cardsWrap) cardsWrap.innerHTML = '<div class="col-span-full py-12 text-center text-body-muted italic">ไม่มีรายการใบสั่งซื้อ</div>';
            return;
        }

        if (poHistoryViewMode === 'card') {
            const frag = document.createDocumentFragment();
            filtered.forEach(po => frag.appendChild(renderPOHistoryCard(po)));
            cardsWrap.innerHTML = '';
            cardsWrap.appendChild(frag);
            tbody.innerHTML = '';
        } else {
            const frag = document.createDocumentFragment();
            filtered.forEach(po => frag.appendChild(poHistoryRowMarkup(po)));
            tbody.innerHTML = '';
            tbody.appendChild(frag);
            if (cardsWrap) cardsWrap.innerHTML = '';
        }
    };

    // ==========================================
    // แดชบอร์ดระบบสั่งซื้อ (หน้า 1 ของ #accounting-po)
    // ใช้ poHistoryCache ชุดเดียวกับตารางประวัติ — ไม่ยิง API เพิ่ม ตัวเลขสองหน้าจึงตรงกันเสมอ
    // ==========================================
    const canViewPoDashboard = () => {
        try {
            return !!(JSON.parse(localStorage.getItem('silmin_user') || '{}').permissions || {}).view_po_dashboard;
        } catch (e) {
            return false;
        }
    };

    const PO_PAGE_TAB_ON = 'border border-transparent px-4 py-2.5 rounded-xl text-sm font-bold transition-colors flex items-center gap-2 cursor-pointer bg-primary text-on-primary ring-1 ring-accent-ink';
    const PO_PAGE_TAB_OFF = 'elev-field px-4 py-2.5 rounded-xl text-sm font-bold transition-colors flex items-center gap-2 cursor-pointer bg-field text-body-muted hover:ring-1 hover:ring-accent-ink hover:text-ink';
    let poPageMode = 'history';
    let poPagesBound = false;
    // รายชื่อสาขาทั้งหมดจาก /branches (initAccountingPO เติมให้) — dropdown สาขาของแดชบอร์ดต้องเห็นครบทุกสาขา
    // ไม่ใช่เฉพาะสาขาที่เคยมีใบสั่งซื้อ
    let poAllBranchNames = [];

    const showPoPage = (name) => {
        // ไม่มีสิทธิ์แดชบอร์ด = อยู่หน้าประวัติเสมอ แม้ localStorage จะจำหน้าแดชบอร์ดไว้จากบัญชีอื่น
        poPageMode = (name === 'dashboard' && canViewPoDashboard()) ? 'dashboard' : 'history';
        try { localStorage.setItem('po_page_mode', poPageMode); } catch (e) { }

        const dashTab = document.getElementById('po-page-tab-dashboard');
        const histTab = document.getElementById('po-page-tab-history');
        if (dashTab) {
            dashTab.classList.toggle('hidden', !canViewPoDashboard());
            if (canViewPoDashboard()) dashTab.className = poPageMode === 'dashboard' ? PO_PAGE_TAB_ON : PO_PAGE_TAB_OFF;
            dashTab.setAttribute('aria-pressed', String(poPageMode === 'dashboard'));
        }
        if (histTab) {
            histTab.className = poPageMode === 'history' ? PO_PAGE_TAB_ON : PO_PAGE_TAB_OFF;
            histTab.setAttribute('aria-pressed', String(poPageMode === 'history'));
        }
        document.getElementById('po-page-dashboard')?.classList.toggle('hidden', poPageMode !== 'dashboard');
        document.getElementById('po-page-history')?.classList.toggle('hidden', poPageMode !== 'history');

        if (poPageMode === 'dashboard') renderPoDashboard();
    };

    const poDashEsc = (v) => String(v == null ? '' : v)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    const poDashBaht = (n) => '฿' + Number(n || 0).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    // วันที่แบบ YYYY-MM-DD ตามเวลาเครื่อง — เทียบเป็นสตริงได้ตรงๆ
    const poDashIso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const poDashAddDays = (iso, n) => { const [y, m, d] = iso.split('-').map(Number); return poDashIso(new Date(y, m - 1, d + n)); };
    const poDashDaysBetween = (fromIso, toIso) => {
        const [a, b] = [fromIso, toIso].map(x => { const [y, m, d] = x.split('-').map(Number); return Date.UTC(y, m - 1, d); });
        return Math.round((b - a) / 86400000);
    };
    const poDashThaiDate = (iso) => { const [y, m, d] = iso.split('-'); return `${d}/${m}/${Number(y) + 543}`; };
    // กำหนดจ่ายเก็บเป็นเที่ยงคืน UTC — ตัด 10 ตัวแรกได้วันที่ตามที่กรอก
    const poDueIso = (po) => (po.payment_due_date ? String(po.payment_due_date).slice(0, 10) : '');

    // ช่วงเวลาสำเร็จรูป → เติมวันที่เริ่ม/สิ้นสุดให้ (เลือก "กำหนดเอง" = ใช้วันที่ที่ผู้ใช้กรอก)
    const applyPoDashRange = () => {
        const range = document.getElementById('po-dash-range')?.value || 'all';
        const startEl = document.getElementById('po-dash-start');
        const endEl = document.getElementById('po-dash-end');
        if (!startEl || !endEl || range === 'custom') return;
        const now = new Date();
        const today = poDashIso(now);
        let start = '';
        if (range === 'month') start = poDashIso(new Date(now.getFullYear(), now.getMonth(), 1));
        else if (range === '30d') start = poDashAddDays(today, -29);
        else if (range === 'quarter') start = poDashIso(new Date(now.getFullYear(), Math.floor(now.getMonth() / 3) * 3, 1));
        else if (range === 'year') start = poDashIso(new Date(now.getFullYear(), 0, 1));
        startEl.value = start;
        endEl.value = range === 'all' ? '' : today;
    };

    const populatePoDashFilters = () => {
        const fill = (id, values, allLabel) => {
            const el = document.getElementById(id);
            if (!el) return;
            const current = el.value;
            el.innerHTML = `<option value="">${allLabel}</option>` +
                values.map(v => `<option value="${poDashEsc(v)}">${poDashEsc(v)}</option>`).join('');
            el.value = values.includes(current) ? current : '';
        };
        // เรียงตามลำดับจาก /branches แล้วต่อท้ายด้วยชื่อที่มีในใบสั่งซื้อแต่ไม่อยู่ในรายการ (เช่น สาขาที่ถูกลบไปแล้ว)
        const branchNames = [...new Set([...poAllBranchNames, ...poHistoryCache.map(p => p.branch_id?.name).filter(Boolean)])];
        fill('po-dash-branch', branchNames, 'ทุกสาขา');
        fill('po-dash-supplier', [...new Set(poHistoryCache.map(p => p.supplier_name).filter(Boolean))].sort(), 'ทุกซัพพลายเออร์');
    };

    const poDashBarRow = (label, dotCls, amount, count, pct) => `
        <div>
            <div class="flex items-center justify-between gap-3 text-xs mb-1.5">
                <span class="text-ink flex items-center gap-2 min-w-0">
                    <span class="w-2.5 h-2.5 rounded-full shrink-0 ${dotCls}"></span>
                    <span class="truncate">${escHtml(label)}</span>
                </span>
                <span class="font-mono text-ink shrink-0">${poDashBaht(amount)} <span class="text-ink/50">· ${count} ใบ</span></span>
            </div>
            <div class="h-1.5 rounded-full bg-ink/10 overflow-hidden">
                <div class="h-full rounded-full ${dotCls}" style="width:${Math.max(0, Math.min(100, pct))}%"></div>
            </div>
        </div>`;

    const renderPoDashboard = () => {
        if (poPageMode !== 'dashboard' || !document.getElementById('po-page-dashboard')) return;

        const start = document.getElementById('po-dash-start')?.value || '';
        const end = document.getElementById('po-dash-end')?.value || '';
        const branch = document.getElementById('po-dash-branch')?.value || '';
        const supplier = document.getElementById('po-dash-supplier')?.value || '';
        const today = poDashIso(new Date());
        const in7 = poDashAddDays(today, 7);

        const filtered = poHistoryCache.filter(po => {
            const created = po.createdAt ? poDashIso(new Date(po.createdAt)) : '';
            if (start && (!created || created < start)) return false;
            if (end && (!created || created > end)) return false;
            if (branch && po.branch_id?.name !== branch) return false;
            if (supplier && po.supplier_name !== supplier) return false;
            return true;
        });

        // ใบที่ยกเลิกไม่มีมูลค่าทางบัญชี — ไม่นับในตัวเลขเงินทุกตัว
        const active = filtered.filter(po => po.status !== 'ยกเลิก');
        const cancelledCount = filtered.length - active.length;
        const rows = active.map(po => {
            const total = (po.items || []).reduce((sum, i) => sum + (i.cost_price || 0) * (i.ordered_qty || 0), 0);
            const paid = po.paid_amount || 0;
            const discount = po.discount || 0;
            return { po, total, paid, discount, outstanding: Math.max(0, total - paid - discount), due: poDueIso(po) };
        });
        // ค้างชำระ = ยังไม่ปิดสถานะ "ชำระเงินแล้ว" (เกณฑ์เดียวกับตัวนับในแท็บบัญชีเจ้าหนี้)
        const unpaid = rows.filter(r => r.po.payment_status !== 'ชำระเงินแล้ว');
        const sum = (list, key) => list.reduce((a, r) => a + r[key], 0);
        const set = (id, text) => { const el = document.getElementById(id); if (el) el.textContent = text; };

        // ---- แถว 1: หนี้ที่ต้องจ่าย ----
        const partialCount = unpaid.filter(r => r.po.payment_status === 'ชำระเงินบางส่วน').length;
        set('po-kpi-unpaid-count', `${unpaid.length.toLocaleString()} ใบ`);
        set('po-kpi-unpaid-count-sub', partialCount ? `ในนี้ชำระบางส่วนแล้ว ${partialCount} ใบ` : 'ยังไม่ชำระ / ชำระบางส่วน');
        set('po-kpi-unpaid-amount', poDashBaht(sum(unpaid, 'outstanding')));

        const overdue = unpaid.filter(r => r.due && r.due < today);
        const oldestOverdue = overdue.reduce((m, r) => Math.max(m, poDashDaysBetween(r.due, today)), 0);
        set('po-kpi-overdue-amount', poDashBaht(sum(overdue, 'outstanding')));
        set('po-kpi-overdue-sub', overdue.length ? `${overdue.length} ใบ · เก่าสุดเลยมา ${oldestOverdue} วัน` : 'ไม่มีใบที่เลยกำหนด');

        const due7 = unpaid.filter(r => r.due && r.due >= today && r.due <= in7);
        set('po-kpi-due7-amount', poDashBaht(sum(due7, 'outstanding')));
        set('po-kpi-due7-sub', due7.length ? `${due7.length} ใบ ภายใน ${poDashThaiDate(in7)}` : 'ไม่มีใบที่ใกล้ครบกำหนด');

        // ---- แถว 2: ภาพรวมการสั่งซื้อ ----
        const totalAll = sum(rows, 'total');
        const paidAll = sum(rows, 'paid');
        set('po-kpi-total-amount', poDashBaht(totalAll));
        set('po-kpi-total-count', `${rows.length.toLocaleString()} ใบ`);
        set('po-kpi-total-count-sub', cancelledCount ? `ไม่นับที่ยกเลิก ${cancelledCount} ใบ` : 'ไม่รวมใบที่ยกเลิก');
        set('po-kpi-total-sub', rows.length ? `เฉลี่ย ${poDashBaht(totalAll / rows.length)} ต่อใบ` : '-');
        const paidRows = rows.filter(r => r.po.payment_status === 'ชำระเงินแล้ว');
        set('po-kpi-paid-count', `${paidRows.length.toLocaleString()} ใบ`);
        set('po-kpi-paid-count-sub', rows.length ? `คิดเป็น ${((paidRows.length / rows.length) * 100).toFixed(1)}% ของใบสั่งซื้อทั้งหมด` : '-');
        set('po-kpi-paid-amount', poDashBaht(paidAll));
        set('po-kpi-paid-sub', totalAll > 0 ? `คิดเป็น ${((paidAll / totalAll) * 100).toFixed(1)}% ของมูลค่าสั่งซื้อ` : '-');
        set('po-kpi-discount-amount', poDashBaht(sum(rows, 'discount')));
        const pending = rows.filter(r => ['รอจัดส่ง', 'ของถึงสาขาแล้ว', 'กำลังตรวจรับ'].includes(r.po.status));
        set('po-kpi-pending-count', `${pending.length.toLocaleString()} ใบ`);
        set('po-kpi-pending-sub', pending.length ? `มูลค่า ${poDashBaht(sum(pending, 'total'))}` : 'ไม่มีใบที่รอรับสินค้า');

        // ---- อายุหนี้ ----
        const unpaidTotal = sum(unpaid, 'outstanding');
        const buckets = [
            { label: 'ยังไม่ถึงกำหนด', dot: 'bg-state-ok', test: r => r.due && r.due >= today },
            { label: 'เลยกำหนด 1–30 วัน', dot: 'bg-state-pending', test: r => r.due && r.due < today && poDashDaysBetween(r.due, today) <= 30 },
            { label: 'เลยกำหนด 31–60 วัน', dot: 'bg-orange-400', test: r => r.due && r.due < today && poDashDaysBetween(r.due, today) > 30 && poDashDaysBetween(r.due, today) <= 60 },
            { label: 'เลยกำหนดเกิน 60 วัน', dot: 'bg-state-danger', test: r => r.due && r.due < today && poDashDaysBetween(r.due, today) > 60 },
            { label: 'ไม่ได้กำหนดวันจ่าย', dot: 'bg-body-muted', test: r => !r.due }
        ];
        const agingEl = document.getElementById('po-dash-aging');
        if (agingEl) {
            agingEl.innerHTML = unpaid.length
                ? buckets.map(b => {
                    const list = unpaid.filter(b.test);
                    const amt = sum(list, 'outstanding');
                    return poDashBarRow(b.label, b.dot, amt, list.length, unpaidTotal > 0 ? (amt / unpaidTotal) * 100 : 0);
                }).join('')
                : '<p class="text-sm text-ink/50 italic text-center py-6">ไม่มียอดค้างชำระ</p>';
        }

        // ---- ค้างชำระตามซัพพลายเออร์ (5 อันดับ) ----
        const bySupplier = new Map();
        unpaid.forEach(r => {
            const key = r.po.supplier_name || '-';
            const cur = bySupplier.get(key) || { amount: 0, count: 0 };
            cur.amount += r.outstanding; cur.count += 1;
            bySupplier.set(key, cur);
        });
        const topSuppliers = [...bySupplier.entries()].sort((a, b) => b[1].amount - a[1].amount).slice(0, 5);
        const supEl = document.getElementById('po-dash-suppliers');
        if (supEl) {
            supEl.innerHTML = topSuppliers.length
                ? topSuppliers.map(([name, v]) => poDashBarRow(poDashEsc(name), 'bg-primary', v.amount, v.count,
                    unpaidTotal > 0 ? (v.amount / unpaidTotal) * 100 : 0)).join('')
                : '<p class="text-sm text-ink/50 italic text-center py-6">ไม่มียอดค้างชำระ</p>';
        }

        // ---- ใบสั่งซื้อที่ต้องจ่าย: มีกำหนดจ่ายเรียงก่อน (เลยกำหนดขึ้นบนสุด) แล้วตามด้วยใบที่ไม่ได้กำหนด ----
        const dueBody = document.getElementById('po-dash-due-body');
        if (dueBody) {
            const list = [...unpaid].sort((a, b) => {
                if (a.due && b.due) return a.due < b.due ? -1 : a.due > b.due ? 1 : 0;
                if (a.due) return -1;
                if (b.due) return 1;
                return new Date(a.po.createdAt) - new Date(b.po.createdAt);
            }).slice(0, 10);

            if (!list.length) {
                dueBody.innerHTML = '<tr><td colspan="8" class="px-6 py-8 text-center text-body-muted italic">ไม่มีใบสั่งซื้อที่ค้างชำระ</td></tr>';
            } else {
                const canPay = canPayPO();
                dueBody.innerHTML = list.map(r => {
                    const { st } = buildPoHistoryCardData(r.po); // สีป้ายสถานะชุดเดียวกับตารางประวัติ
                    let dueCell = '<span class="text-ink/50">ไม่ได้กำหนด</span>';
                    if (r.due) {
                        const diff = poDashDaysBetween(today, r.due);
                        const note = diff < 0 ? `<span class="text-state-danger font-semibold">เลย ${-diff} วัน</span>`
                            : diff === 0 ? '<span class="text-state-pending font-semibold">ครบกำหนดวันนี้</span>'
                            : `<span class="text-ink/50">อีก ${diff} วัน</span>`;
                        dueCell = `<span class="text-ink">${poDashThaiDate(r.due)}</span><span class="block text-[11px] mt-0.5">${note}</span>`;
                    }
                    const payBtn = canPay ? `
                        <button type="button" class="btn-pay-po px-3 py-1.5 bg-primary hover:bg-[#E2B93C] text-on-primary font-semibold rounded-[0.375rem] text-xs transition-colors inline-flex items-center gap-1.5 cursor-pointer"
                            data-id="${poDashEsc(r.po._id)}" data-no="${poDashEsc(r.po.po_number)}" data-amount="${r.total}"
                            data-paid="${r.paid}" data-discount="${r.discount}" data-outstanding="${r.outstanding}">
                            <i class="fa-solid fa-money-bill-wave"></i> จ่ายเงิน
                        </button>` : '';
                    // ยกเลิกได้เฉพาะใบที่ยังรอจัดส่งและยังไม่เคยจ่ายเงิน (เซิร์ฟเวอร์ตรวจซ้ำ) และต้องมีสิทธิ์สร้าง/จัดการใบสั่งซื้อ
                    const cancelBtn = (canManagePO() && r.po.status === 'รอจัดส่ง' && !(r.paid > 0)) ? `
                                <button type="button" class="btn-dash-cancel-po text-ink hover:text-red-400 transition-colors p-2 cursor-pointer"
                                    data-id="${poDashEsc(r.po._id)}" title="ยกเลิกการสั่งซื้อ"
                                    aria-label="ยกเลิกการสั่งซื้อ ${poDashEsc(r.po.po_number)}">
                                    <i class="fa-solid fa-trash-can"></i>
                                </button>` : '';
                    return `
                    <tr class="hover:bg-divider transition-colors">
                        <td class="px-6 py-4 text-sm">${dueCell}</td>
                        <td class="px-6 py-4 font-mono font-semibold text-accent-ink">${poDashEsc(r.po.po_number || '-')}</td>
                        <td class="px-6 py-4 text-ink">${poDashEsc(r.po.supplier_name || '-')}</td>
                        <td class="px-6 py-4 text-center">
                            <div class="inline-flex items-center gap-2 px-2.5 py-1 rounded-[0.375rem] ${st.badge}">
                                <div class="w-2 h-2 rounded-full ${st.dot}"></div>
                                <span class="${escHtml(st.text)} font-medium text-xs">${poDashEsc(r.po.status || '-')}</span>
                            </div>
                        </td>
                        <td class="px-6 py-4 text-right font-mono text-ink">${poDashBaht(r.total)}</td>
                        <td class="px-6 py-4 text-right font-mono ${r.discount > 0 ? 'text-state-ok' : 'text-ink/40'}" title="${poDashEsc(r.po.discount_remark || 'ไม่มีส่วนลด')}">${r.discount > 0 ? '− ' + poDashBaht(r.discount) : '-'}</td>
                        <td class="px-6 py-4 text-right font-mono font-semibold text-orange-400">${poDashBaht(r.outstanding)}</td>
                        <td class="px-6 py-4 text-right">
                            <div class="flex items-center justify-end gap-1">
                                ${payBtn}
                                <button type="button" class="btn-dash-view-po text-ink hover:text-indigo-400 transition-colors p-2 cursor-pointer"
                                    data-id="${poDashEsc(r.po._id)}" title="ดูรายละเอียดใบสั่งซื้อ"
                                    aria-label="ดูรายละเอียดใบสั่งซื้อ ${poDashEsc(r.po.po_number)}">
                                    <i class="fa-solid fa-eye"></i>
                                </button>
                                ${cancelBtn}
                            </div>
                        </td>
                    </tr>`;
                }).join('');

                dueBody.querySelectorAll('.btn-pay-po').forEach(btn =>
                    btn.addEventListener('click', () => openPoPaymentDialog(btn, () => loadPOHistory())));
                dueBody.querySelectorAll('.btn-dash-cancel-po').forEach(btn => {
                    const po = poHistoryCache.find(p => String(p._id) === btn.dataset.id);
                    if (po) btn.addEventListener('click', () => confirmCancelPO(po));
                });
                dueBody.querySelectorAll('.btn-dash-view-po').forEach(btn => {
                    const po = poHistoryCache.find(p => String(p._id) === btn.dataset.id);
                    if (po) btn.addEventListener('click', () => openViewPOModal(po));
                });
            }
        }
    };

    // ผูกปุ่ม/ตัวกรองครั้งเดียว (สคริปต์หน้าโหลดครั้งเดียว แต่ initAccountingPO ถูกเรียกทุกครั้งที่เข้าหน้า)
    const initPoPages = () => {
        if (!poPagesBound) {
            poPagesBound = true;
            document.getElementById('po-page-tab-dashboard')?.addEventListener('click', () => showPoPage('dashboard'));
            document.getElementById('po-page-tab-history')?.addEventListener('click', () => showPoPage('history'));

            const rangeEl = document.getElementById('po-dash-range');
            rangeEl?.addEventListener('change', () => { applyPoDashRange(); renderPoDashboard(); });
            ['po-dash-start', 'po-dash-end'].forEach(id => document.getElementById(id)?.addEventListener('change', () => {
                // แก้วันที่เอง = ช่วงเวลากำหนดเอง
                if (rangeEl) rangeEl.value = 'custom';
                renderPoDashboard();
            }));
            ['po-dash-branch', 'po-dash-supplier'].forEach(id =>
                document.getElementById(id)?.addEventListener('change', renderPoDashboard));
            document.getElementById('po-dash-reset')?.addEventListener('click', () => {
                if (rangeEl) rangeEl.value = 'all';
                applyPoDashRange();
                ['po-dash-branch', 'po-dash-supplier'].forEach(id => { const el = document.getElementById(id); if (el) el.value = ''; });
                renderPoDashboard();
            });
            document.getElementById('po-dash-refresh')?.addEventListener('click', () => loadPOHistory());
        }

        let saved = 'dashboard';
        try { saved = localStorage.getItem('po_page_mode') || 'dashboard'; } catch (e) { }
        showPoPage(saved);
    };

    window.initAccountingPO = async () => {
        // Default view to history
        switchPoTab('history');
        initPoPages();

        // Populate branches list for selection in form (in case not loaded yet)
        const poBranchEl = document.getElementById('po-branch');
        if (poBranchEl) {
            try {
                const response = await authFetch(`${API_BASE_URL}/branches`);
                const json = await response.json();
                if (json.success) {
                    setSelectOptions(poBranchEl, json.data.map(b => ({ value: String(b._id), label: b.name })), '-- เลือกสาขา --');
                    poAllBranchNames = json.data.map(b => b.name).filter(Boolean);
                    populatePoDashFilters();
                    renderPoBranchPending(); // option ถูกสร้างใหม่ ป้ายจำนวนคำขอหายไป — ใส่คืน
                }
            } catch (e) {
                console.error('Error loading branches in PO initialization:', e);
            }
        }

        // Fetch master data if not loaded yet
        await ensureMasterDataLoaded();

        const md = window.masterDataCache || {};

        // Populate Suppliers Dropdown
        const poSupplier = document.getElementById('po-supplier');
        if (poSupplier && md.suppliers) {
            poSupplier.innerHTML = '<option value="" disabled selected>-- เลือกผู้จัดจำหน่าย --</option>' +
                md.suppliers.map(x => `<option value="${escHtml(x.name)}">${escHtml(x.name)}</option>`).join('');
            refreshPoSupplierCredit('');
        }

        // Populate Datalists
        const populateDL = (id, arr) => {
            const dl = document.getElementById(id);
            if (dl && arr) {
                dl.innerHTML = arr.map(x => {
                    const val = x.name || x.product_code || x;
                    const label = (id === 'dl-product-names' && x.code) ? `(${x.code})` : '';
                    return `<option value="${val}">${escHtml(label)}</option>`;
                }).join('');
            }
        };

        populateDL('dl-product-names', md.productNames);
        populateDL('dl-product-colors', md.productColors);
        populateDL('dl-product-capacities', md.productCapacities);

        // Fetch products for code autocompletion (since masterDataCache might not have all product_codes easily)
        if (typeof allProductsCache !== 'undefined' && allProductsCache && allProductsCache.length > 0) {
            const dlCodes = document.getElementById('dl-product-codes');
            if (dlCodes) {
                dlCodes.innerHTML = allProductsCache.map(p => `<option value="${escHtml(p.product_code)}"></option>`).join('');
            }
        }

        // เข้าหน้านี้ใหม่ทุกครั้งต้องไม่ค้างโหมดแก้ไขจากรอบก่อน — สคริปต์หน้าถูกโหลดครั้งเดียว
        // ตัวแปรจึงอยู่ข้ามการสลับหน้าไปมา (ดูเหตุผลเต็มที่ switchPoTab)
        editingPOId = null;

        const itemsContainer = document.getElementById('po-items-container');
        if (itemsContainer) {
            itemsContainer.innerHTML = '';
            poItemCount = 0;
            syncPoItemsEmptyState();
            calculatePOTotal();
        }
    };

    // State variables for tabbed PO receiving view
    // ค่าเริ่มต้น = ขั้น 1 "เลือกใบที่ของถึงสาขาแล้ว" (กด เริ่มตรวจรับ เพื่อสแกน IMEI และกำหนดราคาขาย)
    // ใบที่สแกนครบแต่ค้างยังไม่นำเข้า (ระบบเดิม) อยู่ที่ชิป "ค้างนำเข้า" พร้อมปุ่มนำเข้าสต็อก
    // 'รอดำเนินการ' = รวมสองสถานะนี้ ใช้นับป้ายบนแท็บเท่านั้น
    let currentReceiveTab = 'ของถึงสาขาแล้ว';
    const RC_PENDING_STATUSES = ['ของถึงสาขาแล้ว', 'กำลังตรวจรับ'];
    let receiveSearchQuery = '';
    let cachedPOsData = [];

    let receiveSearchBranch = '';
    let receiveSearchSupplier = '';
    let receiveDateRange = ''; // '' = ทั้งหมด, หรือจำนวนวันย้อนหลังนับรวมวันนี้ (อิงวันที่แจ้งของถึงสาขา)
    let receiveSort = 'arrival'; // 'arrival' = วันที่ของถึงใหม่สุด / 'created' = วันที่สร้าง PO ใหม่สุด
    const RC_PAGE_SIZE = 10;
    let receiveShown = RC_PAGE_SIZE; // วาดทีละ 10 ใบ กด "โหลดเพิ่ม" เพื่อต่อท้าย
    let isBranchReceiveBound = false; // loadPageView แทรก HTML ครั้งเดียว จึงผูก listener ครั้งเดียวพอ
    // มุมมองตาราง/การ์ด — จำค่าไว้ข้ามการเข้าหน้า (เหมือนหน้า po-history)
    let receiveViewMode = localStorage.getItem('receive_view_mode') === 'card' ? 'card' : 'list';

    const RECEIVE_COLS = 7;

    // ตัวกรองสถานะเป็น dropdown ในแถบควบคุม (#receive-filter-status) — ค่า 'all' = ทุกสถานะ
    const setReceiveTab = (status) => {
        currentReceiveTab = status;
        const sel = document.getElementById('receive-filter-status');
        if (sel && sel.value !== status) sel.value = status;
        renderFilteredPOs();
    };

    window.initBranchReceive = async () => {
        const searchInput = document.getElementById('search-receive-po');
        const filterBranch = document.getElementById('receive-filter-branch');

        // เติมรายชื่อสาขาใหม่ทุกครั้ง (master data อาจเพิ่งถูกแคชหลังเปิดหน้าครั้งแรก)
        if (filterBranch && window.masterDataCache && window.masterDataCache.branches) {
            const keep = filterBranch.value;
            filterBranch.innerHTML = '<option value="">ทุกสาขา</option>' +
                window.masterDataCache.branches.map(b => `<option value="${rcEsc(b._id)}">${rcEsc(b.name)}</option>`).join('');
            filterBranch.value = keep;
        }

        if (!isBranchReceiveBound) {
            isBranchReceiveBound = true;

            setReceiveTab(currentReceiveTab);

            if (searchInput) {
                let t = null;
                searchInput.addEventListener('input', () => {
                    clearTimeout(t);
                    t = setTimeout(() => {
                        receiveSearchQuery = searchInput.value.trim();
                        renderFilteredPOs();
                    }, 200);
                });
            }
            const bindSelect = (id, apply) => {
                const el = document.getElementById(id);
                if (el) el.addEventListener('change', () => { apply(el.value); renderFilteredPOs(); });
            };
            bindSelect('receive-filter-branch', v => { receiveSearchBranch = v; });
            bindSelect('receive-filter-supplier', v => { receiveSearchSupplier = v; });
            bindSelect('receive-filter-date', v => { receiveDateRange = v; });
            bindSelect('receive-sort', v => { receiveSort = v; });

            const loadMore = document.getElementById('btn-receive-load-more');
            if (loadMore) loadMore.addEventListener('click', () => {
                receiveShown += RC_PAGE_SIZE;
                renderFilteredPOs({ keepPage: true });
            });

            const statusSel = document.getElementById('receive-filter-status');
            if (statusSel) statusSel.addEventListener('change', () => setReceiveTab(statusSel.value));
        }

        loadPOs();
    };

    // ===== ชิปสถานะบนการ์ดรายการ "ตรวจสอบนำเข้าสินค้า" =====
    // สร้างจาก <select id="receive-filter-status"> ที่ซ่อนไว้: กดชิป = ตั้งค่า select แล้วยิง change
    // (ใช้ตรรกะกรองเดิมทั้งหมด) ตัวเลขอ่านจากป้ายของ option ที่ loadPOs เขียนไว้ ไม่ยิง API เพิ่ม
    (() => {
        const box = document.getElementById('receive-status-chips');
        const statusSel = document.getElementById('receive-filter-status');
        if (!box || !statusSel) return;

        // ลำดับชิป: งานที่ต้องทำก่อน (ของถึงสาขา -> ค้างนำเข้า) แล้วค่อยเป็นสถานะอื่น
        const CHIPS = [
            { value: 'ของถึงสาขาแล้ว', label: 'ของถึงสาขาแล้ว' },
            { value: 'นำเข้าสำเร็จ', label: 'นำเข้าสำเร็จ' },
            { value: 'ยกเลิก', label: 'ยกเลิก' },
            { value: 'all', label: 'ทั้งหมด' },
        ];
        const TITLES = {
            'ของถึงสาขาแล้ว': 'เลือกใบที่ของถึงสาขาแล้ว',
            'กำลังตรวจรับ': 'ใบที่ค้างรอนำเข้าสต็อก',
        };
        const CHIP_ON = 'bg-field text-accent-ink ring-1 ring-accent-ink';
        const CHIP_OFF = 'text-body-muted hover:text-ink hover:bg-surface-chip';

        const countOf = (value) => {
            const opt = [...statusSel.options].find(o => o.value === value);
            const m = opt && opt.textContent.match(/\((\d+)\)\s*$/);
            return m ? m[1] : '0';
        };

        const sync = () => {
            const title = document.getElementById('approve-list-title');
            if (title) title.textContent = TITLES[statusSel.value] || 'ใบสั่งซื้อทั้งหมด';
            const pill = document.getElementById('approve-list-step-pill');
            if (pill) {
                const isStep1 = statusSel.value === 'ของถึงสาขาแล้ว';
                pill.style.display = isStep1 ? 'flex' : 'none';
                pill.textContent = isStep1 ? '1' : '';
            }
            box.innerHTML = CHIPS.map(c => {
                const on = statusSel.value === c.value;
                return `<button type="button" data-chip="${c.value}" aria-pressed="${on}"
                    class="h-9 pl-3.5 pr-2.5 rounded-xl text-sm font-medium transition-colors inline-flex items-center gap-2 cursor-pointer ${on ? CHIP_ON : CHIP_OFF}">
                    ${escHtml(c.label)}
                    <span class="min-w-6 px-1.5 py-0.5 rounded-full bg-surface-chip text-[11px] leading-none text-center font-semibold ${on ? 'text-accent-ink' : 'text-body-muted'}">${countOf(c.value)}</span>
                </button>`;
            }).join('');

        };

        box.addEventListener('click', (e) => {
            const btn = e.target.closest('[data-chip]');
            if (!btn) return;
            statusSel.value = btn.dataset.chip;
            statusSel.dispatchEvent(new Event('change'));
        });

        new MutationObserver(sync).observe(statusSel, { childList: true, subtree: true, characterData: true });
        statusSel.addEventListener('change', sync);
        sync();
    })();

    if (document.getElementById('btn-refresh-po-receive')) {
        document.getElementById('btn-refresh-po-receive').addEventListener('click', () => loadPOs());
    }

    // สลับมุมมอง List/Card ของหน้าตรวจรับของเข้า — ผูกที่ top-level ได้ (ไฟล์นี้เป็น js/page-*.js
    // โหลดหลัง loadPageView แทรก HTML ของ po-accounting.html เข้า DOM แล้วเสมอ)
    const receiveViewListBtn = document.getElementById('receive-view-list');
    const receiveViewCardBtn = document.getElementById('receive-view-card');
    if (receiveViewListBtn && receiveViewCardBtn) {
        const syncReceiveViewButtons = (mode) => window.syncViewToggleButtons(receiveViewListBtn, receiveViewCardBtn, mode);
        const applyReceiveViewMode = (mode) => {
            receiveViewMode = mode;
            localStorage.setItem('receive_view_mode', mode);
            syncReceiveViewButtons(mode);
            renderFilteredPOs();
        };
        receiveViewListBtn.addEventListener('click', () => applyReceiveViewMode('list'));
        receiveViewCardBtn.addEventListener('click', () => applyReceiveViewMode('card'));
        syncReceiveViewButtons(receiveViewMode);
    }

    // ==========================================
    // ระบบบัญชีและการเงิน — ดีไซน์แนวเดียวกับหน้า #dashboard
    // การ์ด KPI / การ์ดพาเนล / ตาราง ใช้สูตรเดียวกับ DESIGN.md ข้อ 11.3, 11.6, 11.7
    // ==========================================
    const AP_COLS = 8, PL_COLS = 6, AR_COLS = 5;
    // มุมมองตาราง/การ์ดของ 3 ตารางในหน้าบัญชี — จำค่าแยกกันต่อตาราง (เหมือนหน้า #approve-import)
    let apViewMode = localStorage.getItem('acc_ap_view_mode') === 'card' ? 'card' : 'list';
    let plViewMode = localStorage.getItem('acc_pl_view_mode') === 'card' ? 'card' : 'list';
    let arViewMode = localStorage.getItem('acc_ar_view_mode') === 'card' ? 'card' : 'list';

    const accEsc = (s) => String(s == null ? '' : s)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

    const accBaht = (n) => '฿' + Number(n || 0).toLocaleString('th-TH',
        { minimumFractionDigits: 2, maximumFractionDigits: 2 });

    const accDate = (d) => {
        if (!d) return '-';
        const dt = new Date(d);
        if (isNaN(dt)) return '-';
        return dt.toLocaleDateString('th-TH', { day: 'numeric', month: 'short', year: 'numeric' });
    };

    const accStateRow = (cols, msg, cls = 'text-ink/50 italic') =>
        `<tr><td colspan="${cols}" class="px-6 py-8 text-center ${cls}">${accEsc(msg)}</td></tr>`;

    const accSkeleton = (tbodyId, cols, rows = 4) => {
        const tbody = document.getElementById(tbodyId);
        if (!tbody) return;
        const bar = '<div class="h-3.5 w-full rounded-full bg-skeleton animate-pulse"></div>';
        tbody.innerHTML = Array.from({ length: rows }).map(() =>
            `<tr>${Array.from({ length: cols }).map(() =>
                `<td class="px-6 py-4">${bar}</td>`).join('')}</tr>`).join('');
    };

    const accSetText = (id, text) => {
        const el = document.getElementById(id);
        if (el) el.textContent = text;
    };

    // ---------- แท็บ ----------
    const ACC_TAB_BASE = 'elev-chip tab-toggle-btn px-4 py-2.5 rounded-xl text-sm font-bold transition-colors flex items-center gap-2 cursor-pointer';
    const ACC_TAB_ON = 'bg-primary text-on-primary ring-1 ring-accent-ink apple-active-accent';
    const ACC_TAB_OFF = 'elev-field bg-field text-body-muted hover:ring-1 hover:ring-accent-ink hover:text-ink';
    const ACC_BADGE_ON = 'px-2 py-0.5 rounded-full text-[10px] font-bold bg-hairline/20';
    const ACC_BADGE_OFF = {
        'badge-acc-ap': 'px-2 py-0.5 rounded-full text-[10px] font-bold bg-orange-500/[0.12] text-orange-400',
        'badge-acc-pl': 'px-2 py-0.5 rounded-full text-[10px] font-bold bg-chip/60 text-ink',
        'badge-acc-ar': 'px-2 py-0.5 rounded-full text-[10px] font-bold bg-orange-500/[0.12] text-orange-400'
    };

    let isAccountingBound = false;
    // แคชข้อมูลดิบของ 3 ตาราง — ให้ renderAPTable/renderLedgerResults/renderARResults เรียกซ้ำได้
    // ทั้งตอน fetch เสร็จและตอนแค่สลับมุมมอง List/Card โดยไม่ยิง API ซ้ำ
    let apPOsCache = [];
    let plLedgerCache = [];
    let arReceivablesCache = [];

    // ---------- แท็บ 1: บัญชีเจ้าหนี้ (AP) — แถวตาราง/การ์ดใช้ข้อมูลชุดเดียวกัน ----------
    const buildApRowData = (po) => {
        const totalCost = (po.items || []).reduce((sum, i) => sum + (i.cost_price || 0) * (i.ordered_qty || 0), 0);
        const paidAmount = po.paid_amount || 0;
        const discount = po.discount || 0;
        const outstanding = Math.max(0, totalCost - paidAmount - discount);
        const isPaid = po.payment_status === 'ชำระเงินแล้ว';

        let statusBadge;
        if (isPaid) {
            statusBadge = `<div class="inline-flex items-center gap-2 px-2.5 py-1 rounded-[0.375rem] bg-state-ok-tint/[0.12]">
                    <div class="w-2 h-2 rounded-full bg-state-ok"></div>
                    <span class="text-state-ok font-medium text-xs">ชำระเงินแล้ว</span></div>`;
        } else if (po.payment_status === 'ชำระเงินบางส่วน') {
            statusBadge = `<div class="inline-flex items-center gap-2 px-2.5 py-1 rounded-[0.375rem] bg-state-pending/[0.12]">
                    <div class="w-2 h-2 rounded-full bg-state-pending"></div>
                    <span class="text-state-pending font-medium text-xs">ชำระบางส่วน</span></div>`;
        } else {
            statusBadge = `<div class="inline-flex items-center gap-2 px-2.5 py-1 rounded-[0.375rem] bg-state-danger/[0.12]">
                    <div class="w-2 h-2 rounded-full bg-state-danger"></div>
                    <span class="text-state-danger font-medium text-xs">ยังไม่ได้ชำระ</span></div>`;
        }

        // ไม่มีสิทธิ์การชำระเงินระบบสั่งซื้อ = ไม่เห็นปุ่มจ่ายเงิน (เซิร์ฟเวอร์ก็ตรวจซ้ำที่ /accounting/po-pay)
        const payAction = isPaid
            ? `<span class="text-xs text-ink/70">จ่ายแล้ว ${accEsc(accDate(po.paid_at || po.updatedAt))}</span>`
            : !canPayPO() ? ''
            : `<button type="button" class="btn-pay-po px-3 py-1.5 bg-primary hover:bg-[#E2B93C] text-on-primary font-semibold rounded-[0.375rem] text-xs transition-colors inline-flex items-center gap-1.5 cursor-pointer"
                    data-id="${accEsc(po._id)}" data-no="${accEsc(po.po_number)}" data-amount="${totalCost}"
                    data-paid="${paidAmount}" data-discount="${discount}" data-outstanding="${outstanding}">
                    <i class="fa-solid fa-money-bill-wave"></i> จ่ายเงิน
               </button>`;

        return { totalCost, paidAmount, discount, outstanding, isPaid, statusBadge, payAction };
    };

    const apRowMarkup = (po) => {
        const d = buildApRowData(po);
        return `
        <tr class="hover:bg-divider transition-colors">
            <td class="px-6 py-4">
                <p class="font-mono font-semibold text-accent-ink">${accEsc(po.po_number)}</p>
                <p class="text-xs text-ink/70 mt-0.5">${accEsc(accDate(po.createdAt))}</p>
            </td>
            <td class="px-6 py-4 text-ink">${accEsc(po.supplier_name || '-')}</td>
            <td class="px-6 py-4 text-right text-ink font-mono">${accBaht(d.totalCost)}</td>
            <td class="px-6 py-4 text-right text-state-ok font-mono">${accBaht(d.paidAmount)}</td>
            <td class="px-6 py-4 text-right text-ink/70 font-mono" title="${accEsc(po.discount_remark || 'ไม่มีส่วนลด')}">${accBaht(d.discount)}</td>
            <td class="px-6 py-4 text-right font-mono font-semibold ${d.outstanding > 0 ? 'text-orange-400' : 'text-ink'}">${accBaht(d.outstanding)}</td>
            <td class="px-6 py-4">${d.statusBadge}</td>
            <td class="px-6 py-4 text-right">
                <div class="flex items-center justify-end gap-1">
                    ${d.payAction}
                    <button type="button" class="btn-view-po-detail text-ink hover:text-indigo-400 transition-colors p-2 cursor-pointer"
                        data-id="${accEsc(po._id)}" title="ดูรายละเอียดใบสั่งซื้อ"
                        aria-label="ดูรายละเอียดใบสั่งซื้อ ${accEsc(po.po_number)}">
                        <i class="fa-solid fa-eye"></i>
                    </button>
                </div>
            </td>
        </tr>`;
    };

    // การ์ด — โครง: หัว (เลขที่ PO / สถานะ) · Supplier · ยอดรวม/ชำระแล้ว/ส่วนลด/ค้างชำระ 2x2 · footer (ปุ่มจัดการ)
    const apCardMarkup = (po) => {
        const d = buildApRowData(po);
        return `
        <div class="elev-card pos-card bg-surface-tile-3 rounded-md p-3.5 transition-all hover:-translate-y-1 border-none">
            <div class="flex items-start justify-between gap-2">
                <span class="font-mono font-semibold text-accent-ink truncate">${accEsc(po.po_number)}</span>
                <div class="shrink-0">${d.statusBadge}</div>
            </div>
            <p class="text-ink font-medium mt-2.5 truncate">${accEsc(po.supplier_name || '-')}</p>
            <p class="text-xs text-ink/70 mt-0.5">${accEsc(accDate(po.createdAt))}</p>

            <div class="grid grid-cols-2 gap-2 mt-3.5 pt-3 border-t border-hairline text-xs">
                <div class="min-w-0">
                    <p class="text-ink/60">ยอดรวม (ทุน)</p>
                    <p class="font-mono text-ink mt-0.5 truncate">${accBaht(d.totalCost)}</p>
                </div>
                <div class="min-w-0">
                    <p class="text-ink/60">ชำระแล้ว</p>
                    <p class="font-mono text-state-ok mt-0.5 truncate">${accBaht(d.paidAmount)}</p>
                </div>
                <div class="min-w-0">
                    <p class="text-ink/60">ส่วนลด</p>
                    <p class="font-mono text-ink/70 mt-0.5 truncate" title="${accEsc(po.discount_remark || 'ไม่มีส่วนลด')}">${accBaht(d.discount)}</p>
                </div>
                <div class="min-w-0">
                    <p class="text-ink/60">ยอดค้างชำระ</p>
                    <p class="font-mono mt-0.5 truncate font-semibold ${d.outstanding > 0 ? 'text-orange-400' : 'text-ink'}">${accBaht(d.outstanding)}</p>
                </div>
            </div>

            <div class="flex items-center justify-between mt-3.5 pt-3 border-t border-hairline gap-2">
                <div class="min-w-0">${d.payAction}</div>
                <button type="button" class="btn-view-po-detail shrink-0 text-ink hover:text-indigo-400 transition-colors p-2 cursor-pointer"
                    data-id="${accEsc(po._id)}" title="ดูรายละเอียดใบสั่งซื้อ"
                    aria-label="ดูรายละเอียดใบสั่งซื้อ ${accEsc(po.po_number)}">
                    <i class="fa-solid fa-eye"></i>
                </button>
            </div>
        </div>`;
    };

    const apCardSkeleton = (count = 4) => {
        const cardsWrap = document.getElementById('acc-ap-view-cards');
        if (!cardsWrap) return;
        const bar = (w) => `<div class="h-3.5 ${w} rounded-full bg-skeleton animate-pulse"></div>`;
        cardsWrap.innerHTML = Array.from({ length: count }).map(() => `
            <div class="elev-card bg-surface-tile-3 rounded-md p-3.5">
                <div class="flex items-start justify-between gap-2">${bar('w-24')}${bar('w-20 h-5')}</div>
                ${bar('w-32 mt-2.5')}
                <div class="grid grid-cols-2 gap-2 mt-3.5 pt-3 border-t border-hairline">
                    <div class="space-y-2">${bar('w-16')}${bar('w-20')}</div>
                    <div class="space-y-2">${bar('w-14')}${bar('w-16')}</div>
                </div>
                <div class="flex items-center justify-between mt-3.5 pt-3 border-t border-hairline">
                    ${bar('w-20 h-8')}
                    <div class="w-8 h-8 rounded-lg bg-skeleton animate-pulse"></div>
                </div>
            </div>`).join('');
    };

    // ชิปตัวกรองซัพพลายเออร์ (ข้อ 11.5)
    const renderApChips = (filterVal) => {
        const box = document.getElementById('acc-ap-filters');
        if (!box) return;
        box.innerHTML = '';
        if (!filterVal) return;
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'elev-card px-4 py-2.5 rounded-xl bg-panel/40 ' +
            'text-ink text-sm font-medium transition-colors flex items-center gap-2 cursor-pointer';
        chip.innerHTML = `<span>ซัพพลายเออร์: ${accEsc(filterVal)}</span><i class="fa-solid fa-xmark text-[10px] opacity-80"></i>`;
        chip.setAttribute('aria-label', `ลบตัวกรองซัพพลายเออร์ ${filterVal}`);
        chip.addEventListener('click', (e) => {
            if (!e.target.closest('i.fa-xmark')) return;
            const supplierSelect = document.getElementById('filter-ap-supplier');
            if (supplierSelect) supplierSelect.value = '';
            renderAPTable(apPOsCache, '');
        });
        box.appendChild(chip);
    };

    const apBindRowHandlers = (container, list) => {
        container.querySelectorAll('.btn-view-po-detail').forEach(btn => {
            const po = list.find(p => String(p._id) === btn.dataset.id);
            if (po) btn.addEventListener('click', () => openViewPOModal(po));
        });

        container.querySelectorAll('.btn-pay-po').forEach(payBtn => {
            payBtn.addEventListener('click', () => openPoPaymentDialog(payBtn, () => loadAccountingData()));
        });
    };

    // โมดัลบันทึกจ่ายเงินใบสั่งซื้อ — ใช้ร่วมกันระหว่างแท็บบัญชีเจ้าหนี้ (AP) กับตารางประวัติการสั่งซื้อ
    // payBtn ต้องมี data-id / data-no / data-amount / data-paid / data-discount / data-outstanding
    // onPaid = ให้แต่ละหน้าโหลดตารางของตัวเองใหม่หลังจ่ายสำเร็จ
    const openPoPaymentDialog = (payBtn, onPaid) => {
        const poId = payBtn.dataset.id;
        const poNo = payBtn.dataset.no;
        const poAmount = Number(payBtn.dataset.amount);
        const poPaid = Number(payBtn.dataset.paid);
        const poDiscount = Number(payBtn.dataset.discount);
        const poOutstanding = Number(payBtn.dataset.outstanding);
        const todayStr = new Date().toLocaleDateString('en-CA');

        const fieldCls = 'elev-field w-full px-4 py-2.5 rounded-xl bg-field text-ink focus:ring-2 focus:ring-accent-ink focus:outline-none transition-all text-sm';
        const labelCls = 'text-ink font-medium flex items-center gap-2 text-xs mb-1.5';

        showConfirm(
            `บันทึกจ่ายเงินใบสั่งซื้อ (${poNo})`,
            `<div class="text-left space-y-4">
                <div class="elev-field grid grid-cols-2 gap-2 bg-field p-4 rounded-xl text-xs text-ink/70">
                    <div>ยอดรวม PO:</div>
                    <div class="text-right font-mono text-ink">${accBaht(poAmount)}</div>
                    <div>ชำระก่อนหน้า:</div>
                    <div class="text-right font-mono text-state-ok">${accBaht(poPaid)}</div>
                    <div>ส่วนลดสะสม:</div>
                    <div class="text-right font-mono text-state-danger">${accBaht(poDiscount)}</div>
                    <div class="font-semibold text-ink border-t border-line pt-2 mt-1">ยอดค้างชำระ:</div>
                    <div class="text-right font-mono text-orange-400 font-semibold border-t border-line pt-2 mt-1">${accBaht(poOutstanding)}</div>
                </div>
                <div class="elev-field space-y-4 bg-field p-4 rounded-xl">
                    <div>
                        <label for="ap-pay-date-input" class="${labelCls}">
                            <i class="fa-solid fa-calendar text-ink"></i> วันที่ชำระเงิน</label>
                        <input type="date" id="ap-pay-date-input" class="${fieldCls} [color-scheme:dark]" value="${todayStr}">
                    </div>
                    <div class="grid grid-cols-2 gap-4">
                        <div>
                            <label for="ap-pay-amount-input" class="${labelCls}">
                                <i class="fa-solid fa-money-bill-wave text-ink"></i> ราคาสั่งซื้อ</label>
                            <input type="number" id="ap-pay-amount-input" readonly tabindex="-1"
                                class="${fieldCls} font-mono text-right opacity-80" value="${poOutstanding.toFixed(2)}">
                        </div>
                        <div>
                            <label for="ap-pay-discount-input" class="${labelCls}">
                                <i class="fa-solid fa-tag text-ink"></i> ส่วนลดรอบนี้</label>
                            <input type="number" inputmode="numeric" id="ap-pay-discount-input" step="any" min="0" max="${poOutstanding}"
                                class="${fieldCls} font-mono text-right" value="0.00">
                        </div>
                    </div>
                    <div>
                        <label for="ap-pay-discount-remark-input" class="${labelCls}">
                            <i class="fa-solid fa-pen text-ink"></i> หมายเหตุส่วนลด (ระบุหากได้ส่วนลด)</label>
                        <input type="text" id="ap-pay-discount-remark-input"
                            placeholder="เช่น ชำระก่อนครบกำหนดรับส่วนลด 2%" class="${fieldCls} placeholder-ink-muted-48">
                    </div>
                    <div id="ap-pay-calc-result" class="text-[11px] font-semibold text-ink/70 text-right">
                        คงเหลือหลังชำระ: ฿0.00
                    </div>
                </div>
             </div>`,
            async () => {
                try {
                    const payDateVal = document.getElementById('ap-pay-date-input')?.value || todayStr;
                    // จ่ายเต็มจำนวนเท่านั้น: ราคาสั่งซื้อ = ยอดค้างชำระ - ส่วนลด (เซิร์ฟเวอร์คำนวณซ้ำอีกรอบ)
                    const discountVal = Number(document.getElementById('ap-pay-discount-input')?.value || 0);
                    const remarkVal = document.getElementById('ap-pay-discount-remark-input')?.value || '';
                    const payAmtVal = Math.max(0, poOutstanding - discountVal);

                    if (discountVal > 0 && !remarkVal.trim()) {
                        showToast('กรุณาระบุหมายเหตุของส่วนลดเพื่อใช้เป็นหลักฐานทางบัญชี', 'error');
                        return;
                    }
                    if (discountVal > poOutstanding + 0.01) {
                        showToast('ส่วนลดเกินยอดค้างชำระปัจจุบัน', 'error');
                        return;
                    }

                    const payRes = await authFetch(`${API_BASE_URL}/accounting/po-pay/${poId}`, {
                        method: 'PUT',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({
                            payment_date: payDateVal,
                            payment_amount: payAmtVal,
                            discount_amount: discountVal,
                            discount_remark: remarkVal
                        })
                    });
                    const payJson = await payRes.json();
                    if (payJson.success) {
                        const sc = payJson.supplier_credit;
                        showToast(sc
                            ? `บันทึกการชำระเงินสำเร็จ! วงเงิน ${sc.supplier_name} คงเหลือ ${accBaht(sc.remaining)} (ใช้ไป ${accBaht(sc.used)} จาก ${accBaht(sc.limit)})`
                            : 'บันทึกการชำระเงินสำเร็จ!', 'success');
                        if (typeof onPaid === 'function') onPaid();
                    } else {
                        showToast(payJson.message || 'ไม่สามารถทำรายการได้', 'error');
                    }
                } catch (err) {
                    console.error(err);
                    showToast('เกิดข้อผิดพลาดในการเชื่อมต่อเซิร์ฟเวอร์', 'error');
                }
            },
            'ยืนยันชำระเงิน',
            'warning',
            'max-w-lg'
        );

        // ตัวคำนวณยอดคงเหลือสดๆ ในโมดัลยืนยัน
        setTimeout(() => {
            const amtInp = document.getElementById('ap-pay-amount-input');
            const discInp = document.getElementById('ap-pay-discount-input');
            const calcRes = document.getElementById('ap-pay-calc-result');
            // ราคาสั่งซื้อ (ช่องอ่านอย่างเดียว) คำนวณสดตามส่วนลดที่กรอก
            const updateCalc = () => {
                if (!amtInp || !discInp || !calcRes) return;
                const disc = Number(discInp.value || 0);
                if (disc > poOutstanding + 0.01) {
                    amtInp.value = '0.00';
                    calcRes.className = 'text-[11px] font-semibold text-state-danger text-right';
                    calcRes.textContent = `ส่วนลดเกินยอดค้างชำระ: ${accBaht(disc - poOutstanding)}`;
                } else {
                    const net = Math.max(0, poOutstanding - disc);
                    amtInp.value = net.toFixed(2);
                    calcRes.className = 'text-[11px] font-semibold text-state-ok text-right';
                    calcRes.textContent = `จ่ายจริงครั้งเดียว: ${accBaht(net)} (ชำระครบทั้งใบ)`;
                }
            };
            if (amtInp && discInp) {
                discInp.addEventListener('input', updateCalc);
                updateCalc();
            }
        }, 100);
    };

    const renderAPTable = (poList, filterVal) => {
        const apTbody = document.getElementById('table-body-accounting-ap');
        if (!apTbody) return;

        const listWrap = document.getElementById('acc-ap-view-list-wrap');
        const cardsWrap = document.getElementById('acc-ap-view-cards');
        if (listWrap) listWrap.classList.toggle('hidden', apViewMode !== 'list');
        if (cardsWrap) cardsWrap.classList.toggle('hidden', apViewMode !== 'card');

        const list = filterVal ? poList.filter(po => po.supplier_name === filterVal) : poList;
        renderApChips(filterVal);
        accSetText('acc-ap-count', poList.length ? `แสดง ${list.length} จาก ${poList.length} รายการ` : '');

        if (!list.length) {
            const emptyMsg = poList.length ? 'ไม่พบใบสั่งซื้อของซัพพลายเออร์ที่เลือก' : 'ไม่มีหนี้สินใบสั่งซื้อค้างจ่าย';
            apTbody.innerHTML = accStateRow(AP_COLS, emptyMsg);
            if (cardsWrap) cardsWrap.innerHTML = `<div class="col-span-full py-12 text-center text-ink/50 italic">${accEsc(emptyMsg)}</div>`;
            return;
        }

        if (apViewMode === 'card') {
            cardsWrap.innerHTML = list.map(apCardMarkup).join('');
            apBindRowHandlers(cardsWrap, list);
        } else {
            apTbody.innerHTML = list.map(apRowMarkup).join('');
            apBindRowHandlers(apTbody, list);
        }
    };

    // ---------- แท็บ 2: รายการเดินบัญชี (Ledger) ----------
    // เอกสาร + สมุดบัญชี ที่ตั้งไว้ในเมนู "เชื่อมสมุดบัญชีกับเอกสาร" — ว่างถ้ายังไม่ได้เชื่อม
    const plBookText = (item) => item.book_code
        ? `${item.book_code} ${item.book_name || ''}`.trim()
        : '';
    const plBookCell = (item) => item.book_code
        ? `<p class="text-ink">${accEsc(item.doc_name || '-')}</p>
           <p class="text-xs text-ink/70 mt-0.5"><span class="font-mono font-semibold text-accent-ink">${accEsc(item.book_code)}</span> ${accEsc(item.book_name || '')}</p>`
        : '<span class="text-ink/50 italic">ยังไม่ได้เชื่อมสมุดบัญชี</span>';

    const plRowMarkup = (item) => {
        const isIncome = item.type === 'รายรับ';
        const badge = isIncome
            ? `<div class="inline-flex items-center gap-2 px-2.5 py-1 rounded-[0.375rem] bg-state-ok-tint/[0.12]">
                   <div class="w-2 h-2 rounded-full bg-state-ok"></div>
                   <span class="text-state-ok font-medium text-xs">รายรับ</span></div>`
            : `<div class="inline-flex items-center gap-2 px-2.5 py-1 rounded-[0.375rem] bg-state-danger/[0.12]">
                   <div class="w-2 h-2 rounded-full bg-state-danger"></div>
                   <span class="text-state-danger font-medium text-xs">รายจ่าย</span></div>`;
        const amount = isIncome
            ? `<span class="text-state-ok font-mono font-semibold">+${accBaht(item.amount)}</span>`
            : `<span class="text-state-danger font-mono font-semibold">-${accBaht(item.amount)}</span>`;
        return `
        <tr class="hover:bg-divider transition-colors">
            <td class="px-6 py-4">
                <p class="font-mono font-semibold text-accent-ink">${accEsc(item.transaction_id)}</p>
                <p class="text-xs text-ink/70 mt-0.5">${accEsc(accDate(item.created_at))}</p>
            </td>
            <td class="px-6 py-4">${badge}</td>
            <td class="px-6 py-4 text-ink">${accEsc(item.category || '-')}</td>
            <td class="px-6 py-4">${plBookCell(item)}</td>
            <td class="px-6 py-4 text-right">${amount}</td>
            <td class="px-6 py-4 text-ink">${accEsc(item.recorded_by || '-')}</td>
        </tr>`;
    };

    // การ์ด — โครง: หัว (เลขที่ธุรกรรม / ประเภท) · หมวดหมู่ · footer (จำนวนเงิน + ผู้บันทึก)
    const plCardMarkup = (item) => {
        const isIncome = item.type === 'รายรับ';
        const badge = isIncome
            ? `<div class="inline-flex items-center gap-2 px-2.5 py-1 rounded-[0.375rem] bg-state-ok-tint/[0.12]">
                   <div class="w-2 h-2 rounded-full bg-state-ok"></div>
                   <span class="text-state-ok font-medium text-xs">รายรับ</span></div>`
            : `<div class="inline-flex items-center gap-2 px-2.5 py-1 rounded-[0.375rem] bg-state-danger/[0.12]">
                   <div class="w-2 h-2 rounded-full bg-state-danger"></div>
                   <span class="text-state-danger font-medium text-xs">รายจ่าย</span></div>`;
        const amount = isIncome
            ? `<span class="text-state-ok font-mono font-semibold">+${accBaht(item.amount)}</span>`
            : `<span class="text-state-danger font-mono font-semibold">-${accBaht(item.amount)}</span>`;
        return `
        <div class="elev-card bg-surface-tile-3 rounded-md p-3.5">
            <div class="flex items-start justify-between gap-2">
                <span class="font-mono font-semibold text-accent-ink truncate">${accEsc(item.transaction_id)}</span>
                <div class="shrink-0">${badge}</div>
            </div>
            <p class="text-ink font-medium mt-2.5 truncate">${accEsc(item.category || '-')}</p>
            <p class="text-xs text-ink/70 mt-0.5 truncate">${accEsc(plBookText(item) ? (item.doc_name || '') + ' · ' + plBookText(item) : 'ยังไม่ได้เชื่อมสมุดบัญชี')}</p>
            <p class="text-xs text-ink/70 mt-0.5">${accEsc(accDate(item.created_at))}</p>
            <div class="flex items-center justify-between mt-3.5 pt-3 border-t border-hairline">
                <span class="text-xs text-ink/70">${accEsc(item.recorded_by || '-')}</span>
                ${amount}
            </div>
        </div>`;
    };

    const plCardSkeleton = (count = 4) => {
        const cardsWrap = document.getElementById('acc-pl-view-cards');
        if (!cardsWrap) return;
        const bar = (w) => `<div class="h-3.5 ${w} rounded-full bg-skeleton animate-pulse"></div>`;
        cardsWrap.innerHTML = Array.from({ length: count }).map(() => `
            <div class="elev-card bg-surface-tile-3 rounded-md p-3.5">
                <div class="flex items-start justify-between gap-2">${bar('w-24')}${bar('w-16 h-5')}</div>
                ${bar('w-32 mt-2.5')}
                <div class="flex items-center justify-between mt-3.5 pt-3 border-t border-hairline">
                    ${bar('w-20')}${bar('w-16')}
                </div>
            </div>`).join('');
    };

    const renderLedgerResults = () => {
        const plTbody = document.getElementById('table-body-accounting-pl');
        if (!plTbody) return;

        const listWrap = document.getElementById('acc-pl-view-list-wrap');
        const cardsWrap = document.getElementById('acc-pl-view-cards');
        if (listWrap) listWrap.classList.toggle('hidden', plViewMode !== 'list');
        if (cardsWrap) cardsWrap.classList.toggle('hidden', plViewMode !== 'card');

        const ledger = plLedgerCache;
        accSetText('badge-acc-pl', ledger.length);
        accSetText('acc-pl-count', ledger.length ? `แสดง ${ledger.length} จาก ${ledger.length} รายการ` : '');

        if (!ledger.length) {
            const emptyMsg = 'ไม่มีรายการเดินบัญชีในช่วงเวลานี้';
            plTbody.innerHTML = accStateRow(PL_COLS, emptyMsg);
            if (cardsWrap) cardsWrap.innerHTML = `<div class="col-span-full py-12 text-center text-ink/50 italic">${accEsc(emptyMsg)}</div>`;
            return;
        }

        if (plViewMode === 'card') {
            cardsWrap.innerHTML = ledger.map(plCardMarkup).join('');
        } else {
            plTbody.innerHTML = ledger.map(plRowMarkup).join('');
        }
    };

    // ---------- แท็บ 3: บัญชีลูกหนี้ (AR) ----------
    const arRowData = (rec) => {
        const isSettled = rec.status === 'ชำระแล้ว' || rec.status === 'ได้รับเงินครบแล้ว';
        const isCancelled = rec.status === 'ยกเลิก';
        const receiptNum = rec.transaction_id ? rec.transaction_id.receipt_number : '-';
        const soldDate = rec.transaction_id
            ? (rec.transaction_id.created_at || rec.transaction_id.createdAt)
            : rec.createdAt;

        const settledCell = isSettled
            ? `<div class="inline-flex items-center gap-2 px-2.5 py-1 rounded-[0.375rem] bg-state-ok-tint/[0.12]">
                   <div class="w-2 h-2 rounded-full bg-state-ok"></div>
                   <span class="text-state-ok font-medium text-xs">${accEsc(accDate(rec.settled_at))}</span></div>`
            : isCancelled
                ? `<div class="inline-flex items-center gap-2 px-2.5 py-1 rounded-[0.375rem] bg-state-danger/[0.12]">
                       <div class="w-2 h-2 rounded-full bg-state-danger"></div>
                       <span class="text-state-danger font-medium text-xs">ยกเลิกแล้ว</span></div>`
                : `<div class="inline-flex items-center gap-2 px-2.5 py-1 rounded-[0.375rem] bg-orange-500/[0.12]">
                       <div class="w-2 h-2 rounded-full bg-orange-500"></div>
                       <span class="text-orange-400 font-medium text-xs">รอรับเงิน</span></div>`;

        const action = (!isSettled && !isCancelled)
            ? `<button type="button" class="btn-settle-ar px-3 py-1.5 bg-primary hover:bg-[#E2B93C] text-on-primary font-semibold rounded-[0.375rem] text-xs transition-colors inline-flex items-center gap-1.5 cursor-pointer"
                    data-id="${accEsc(rec._id)}" data-no="${accEsc(receiptNum)}" data-amount="${rec.financed_amount}">
                    <i class="fa-solid fa-circle-check"></i> บันทึกรับเงิน
               </button>`
            : `<span class="text-xs text-ink/70">${isSettled ? 'รับเงินครบแล้ว' : 'ยกเลิกแล้ว'}</span>`;

        return { isSettled, isCancelled, receiptNum, soldDate, settledCell, action };
    };

    const arRowMarkup = (rec) => {
        const d = arRowData(rec);
        return `
        <tr class="hover:bg-divider transition-colors">
            <td class="px-6 py-4">
                <p class="font-mono font-semibold text-accent-ink">${accEsc(d.receiptNum)}</p>
                <p class="text-xs text-ink/70 mt-0.5">${accEsc(accDate(d.soldDate))}</p>
            </td>
            <td class="px-6 py-4 text-ink">${accEsc(rec.finance_company || '-')}</td>
            <td class="px-6 py-4">${d.settledCell}</td>
            <td class="px-6 py-4 text-right text-ink font-mono font-semibold">${accBaht(rec.financed_amount)}</td>
            <td class="px-6 py-4 text-right">
                <div class="flex items-center justify-end gap-1">${d.action}</div>
            </td>
        </tr>`;
    };

    // การ์ด — โครง: หัว (เลขที่ใบเสร็จ / บริษัทไฟแนนซ์) · สถานะรับยอด · footer (ยอดจัดค้างรับ + ปุ่มจัดการ)
    const arCardMarkup = (rec) => {
        const d = arRowData(rec);
        return `
        <div class="elev-card pos-card bg-surface-tile-3 rounded-md p-3.5 transition-all hover:-translate-y-1 border-none">
            <div class="flex items-start justify-between gap-2">
                <span class="font-mono font-semibold text-accent-ink truncate">${accEsc(d.receiptNum)}</span>
                <div class="shrink-0">${d.settledCell}</div>
            </div>
            <p class="text-ink font-medium mt-2.5 truncate">${accEsc(rec.finance_company || '-')}</p>
            <p class="text-xs text-ink/70 mt-0.5">${accEsc(accDate(d.soldDate))}</p>

            <div class="flex items-center justify-between mt-3.5 pt-3 border-t border-hairline gap-2">
                <div class="min-w-0">
                    <p class="text-ink/60 text-xs">ยอดจัดค้างรับ</p>
                    <p class="font-mono font-semibold text-ink mt-0.5 truncate">${accBaht(rec.financed_amount)}</p>
                </div>
                <div class="shrink-0">${d.action}</div>
            </div>
        </div>`;
    };

    const accArCardSkeleton = (count = 4) => {
        const cardsWrap = document.getElementById('acc-ar-view-cards');
        if (!cardsWrap) return;
        const bar = (w) => `<div class="h-3.5 ${w} rounded-full bg-skeleton animate-pulse"></div>`;
        cardsWrap.innerHTML = Array.from({ length: count }).map(() => `
            <div class="elev-card bg-surface-tile-3 rounded-md p-3.5">
                <div class="flex items-start justify-between gap-2">${bar('w-24')}${bar('w-20 h-5')}</div>
                ${bar('w-32 mt-2.5')}
                <div class="flex items-center justify-between mt-3.5 pt-3 border-t border-hairline">
                    ${bar('w-16')}${bar('w-20 h-8')}
                </div>
            </div>`).join('');
    };

    const arBindRowHandlers = (container) => {
        container.querySelectorAll('.btn-settle-ar').forEach(settleBtn => {
            settleBtn.addEventListener('click', () => {
                const arId = settleBtn.dataset.id;
                const recNo = settleBtn.dataset.no;
                const amount = Number(settleBtn.dataset.amount);
                const todayStr = new Date().toLocaleDateString('en-CA');

                showConfirm(
                    'ยืนยันการรับเงินโอน',
                    `<div class="text-left space-y-4">
                        <p class="text-sm text-ink/70">ยืนยันว่าได้รับยอดโอนจากบริษัทไฟแนนซ์ สำหรับใบเสร็จเลขที่
                            <strong class="font-mono text-accent-ink">${accEsc(recNo)}</strong>
                            จำนวน <strong class="font-mono text-state-ok">${accBaht(amount)}</strong> หรือไม่</p>
                        <div class="elev-field bg-field p-4 rounded-xl">
                            <label for="ar-pay-date-input" class="text-ink font-medium flex items-center gap-2 text-xs mb-1.5">
                                <i class="fa-solid fa-calendar text-ink"></i> วันที่ได้รับเงินจากไฟแนนซ์</label>
                            <input type="date" id="ar-pay-date-input" value="${todayStr}"
                                class="elev-field w-full px-4 py-2.5 rounded-xl bg-field text-ink focus:ring-2 focus:ring-accent-ink focus:outline-none transition-all text-sm [color-scheme:dark]">
                        </div>
                     </div>`,
                    async () => {
                        try {
                            const payDateVal = document.getElementById('ar-pay-date-input')?.value || todayStr;
                            const settleRes = await authFetch(`${API_BASE_URL}/finance/payout/${arId}`, {
                                method: 'POST',
                                headers: { 'Content-Type': 'application/json' },
                                body: JSON.stringify({ settled_at: payDateVal })
                            });
                            const settleJson = await settleRes.json();
                            if (settleJson.success) {
                                showToast('บันทึกการชำระเงินลูกหนี้จัดไฟแนนซ์สำเร็จ!', 'success');
                                loadAccountingData();
                            } else {
                                showToast(settleJson.message || 'ไม่สามารถทำรายการได้', 'error');
                            }
                        } catch (err) {
                            console.error(err);
                            showToast('เกิดข้อผิดพลาดในการเชื่อมต่อเซิร์ฟเวอร์', 'error');
                        }
                    },
                    'ยืนยันรับยอด',
                    'success'
                );
            });
        });
    };

    const renderARResults = () => {
        const arTbody = document.getElementById('table-body-accounting-ar');
        if (!arTbody) return;

        const listWrap = document.getElementById('acc-ar-view-list-wrap');
        const cardsWrap = document.getElementById('acc-ar-view-cards');
        if (listWrap) listWrap.classList.toggle('hidden', arViewMode !== 'list');
        if (cardsWrap) cardsWrap.classList.toggle('hidden', arViewMode !== 'card');

        const receivables = arReceivablesCache;
        const pendingAr = receivables.filter(r =>
            r.status !== 'ชำระแล้ว' && r.status !== 'ได้รับเงินครบแล้ว' && r.status !== 'ยกเลิก').length;
        accSetText('badge-acc-ar', pendingAr);
        accSetText('acc-ar-count', receivables.length ? `แสดง ${receivables.length} จาก ${receivables.length} รายการ` : '');

        if (!receivables.length) {
            const emptyMsg = 'ไม่มีรายการค้างโอนจากไฟแนนซ์';
            arTbody.innerHTML = accStateRow(AR_COLS, emptyMsg);
            if (cardsWrap) cardsWrap.innerHTML = `<div class="col-span-full py-12 text-center text-ink/50 italic">${accEsc(emptyMsg)}</div>`;
            return;
        }

        if (arViewMode === 'card') {
            cardsWrap.innerHTML = receivables.map(arCardMarkup).join('');
            arBindRowHandlers(cardsWrap);
        } else {
            arTbody.innerHTML = receivables.map(arRowMarkup).join('');
            arBindRowHandlers(arTbody);
        }
    };

    // สลับมุมมอง List/Card ของ 3 ตารางในหน้าบัญชี — ผูกครั้งเดียวที่ top-level (เหตุผลเดียวกับตารางอื่นในไฟล์นี้)
    const wireAccViewToggle = (prefix, getMode, setMode, storageKey, renderFn) => {
        const listBtn = document.getElementById(`${prefix}-view-list`);
        const cardBtn = document.getElementById(`${prefix}-view-card`);
        if (!listBtn || !cardBtn) return;
        const sync = (mode) => window.syncViewToggleButtons(listBtn, cardBtn, mode);
        const apply = (mode) => {
            setMode(mode);
            localStorage.setItem(storageKey, mode);
            sync(mode);
            renderFn();
        };
        listBtn.addEventListener('click', () => apply('list'));
        cardBtn.addEventListener('click', () => apply('card'));
        sync(getMode());
    };

    wireAccViewToggle('acc-ap', () => apViewMode, (m) => { apViewMode = m; }, 'acc_ap_view_mode',
        () => { const s = document.getElementById('filter-ap-supplier'); renderAPTable(apPOsCache, s ? s.value : ''); });
    wireAccViewToggle('acc-pl', () => plViewMode, (m) => { plViewMode = m; }, 'acc_pl_view_mode', renderLedgerResults);
    wireAccViewToggle('acc-ar', () => arViewMode, (m) => { arViewMode = m; }, 'acc_ar_view_mode', renderARResults);

    const initAccounting = async () => {
        const startInput = document.getElementById('accounting-start-date');
        const endInput = document.getElementById('accounting-end-date');

        const formatDateInput = (d) => {
            const year = d.getFullYear();
            const month = String(d.getMonth() + 1).padStart(2, '0');
            const day = String(d.getDate()).padStart(2, '0');
            return `${year}-${month}-${day}`;
        };

        if (startInput && !startInput.value) {
            const thirtyDaysAgo = new Date();
            thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
            startInput.value = formatDateInput(thirtyDaysAgo);
        }
        if (endInput && !endInput.value) {
            endInput.value = formatDateInput(new Date());
        }

        const tabs = [
            { tab: 'tab-accounting-ap', sec: 'section-accounting-ap', badge: 'badge-acc-ap' },
            { tab: 'tab-accounting-pl', sec: 'section-accounting-pl', badge: 'badge-acc-pl' },
            { tab: 'tab-accounting-ar', sec: 'section-accounting-ar', badge: 'badge-acc-ar' }
        ];

        const activate = (activeId) => {
            tabs.forEach(t => {
                const btn = document.getElementById(t.tab);
                const sec = document.getElementById(t.sec);
                const badge = document.getElementById(t.badge);
                const on = t.tab === activeId;
                if (btn) {
                    btn.className = `${ACC_TAB_BASE} ${on ? ACC_TAB_ON : ACC_TAB_OFF}`;
                    btn.setAttribute('aria-pressed', String(on));
                }
                if (sec) sec.classList.toggle('hidden', !on);
                if (badge) badge.className = on ? ACC_BADGE_ON : ACC_BADGE_OFF[t.badge];
            });
        };

        if (!isAccountingBound) {
            isAccountingBound = true;

            // มาร์กอัปตั้งต้นของแท็บ "บัญชีเจ้าหนี้ (AP)" ยังไม่มีคลาส tab-toggle-btn/
            // apple-active-accent (ใส่เฉพาะตอน activate สลับแท็บ) เรียกครั้งแรกให้ตรงกันตั้งแต่
            // เปิดหน้า ไม่งั้นแท็บที่ active อยู่ตั้งแต่ต้นจะยังมีเส้นขอบเดิมค้างอยู่ในโหมดสว่าง
            activate('tab-accounting-ap');

            tabs.forEach(t => {
                const btn = document.getElementById(t.tab);
                if (btn) btn.addEventListener('click', () => activate(t.tab));
            });
        }

        await loadAccountingData();
    };
    window.initAccounting = initAccounting;

    // ---------- กราฟรายรับ-รายจ่าย (ลอกวิธีวาดจาก renderSalesChart ในหน้า #dashboard) ----------
    // สีเส้นถูกใส่ลงในสตริง SVG ตอนสร้าง ไม่ได้ผ่านคลาส CSS จึงตามธีมเองไม่ได้
    // เขียว #20D500 บนการ์ดขาวได้แค่ 1.99:1 — มองแทบไม่เห็น ต้องอ่านโทเคนตอนวาดทุกครั้ง
    const accThemeColor = (name, fallback) => {
        const v = getComputedStyle(document.documentElement).getPropertyValue('--color-' + name).trim();
        return v || fallback;
    };
    let ACC_IN = '#20D500';   // รายรับ
    let ACC_OUT = '#FE0000';  // รายจ่าย

    const accCompact = (n) => {
        const v = Math.abs(n);
        if (v >= 1e6) return `${(n / 1e6).toFixed(v % 1e6 === 0 ? 0 : 1)}M`;
        if (v >= 1e3) return `${(n / 1e3).toFixed(v % 1e3 === 0 ? 0 : 1)}K`;
        return String(Math.round(n));
    };

    const accNiceMax = (v) => {
        if (v <= 0) return 1000;
        const mag = Math.pow(10, Math.floor(Math.log10(v)));
        const n = v / mag;
        const step = n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10;
        return step * mag;
    };

    // เส้นโค้งแบบ monotone cubic (Fritsch–Carlson) — ห้ามใช้ Catmull-Rom ธรรมดา
    // เพราะช่วงที่ยอดพุ่งขึ้นจุดเดียวจะทำให้เส้นแกว่งต่ำกว่าศูนย์ กลายเป็นภาพว่า "ยอดติดลบ"
    const accSmoothPath = (pts) => {
        const n = pts.length;
        if (!n) return '';
        if (n < 3) return pts.map((p, i) => `${i ? 'L' : 'M'}${p.x},${p.y}`).join(' ');

        const dx = [], dy = [], delta = [];
        for (let i = 0; i < n - 1; i++) {
            dx[i] = pts[i + 1].x - pts[i].x;
            dy[i] = pts[i + 1].y - pts[i].y;
            delta[i] = dy[i] / dx[i];
        }
        const m = [delta[0]];
        for (let i = 1; i < n - 1; i++) {
            m[i] = (delta[i - 1] * delta[i] <= 0) ? 0 : (delta[i - 1] + delta[i]) / 2;
        }
        m[n - 1] = delta[n - 2];
        for (let i = 0; i < n - 1; i++) {
            if (delta[i] === 0) { m[i] = 0; m[i + 1] = 0; continue; }
            const a = m[i] / delta[i], b = m[i + 1] / delta[i];
            const s = a * a + b * b;
            if (s > 9) {
                const tau = 3 / Math.sqrt(s);
                m[i] = tau * a * delta[i];
                m[i + 1] = tau * b * delta[i];
            }
        }
        let out = `M${pts[0].x},${pts[0].y}`;
        for (let i = 0; i < n - 1; i++) {
            const c1x = pts[i].x + dx[i] / 3, c1y = pts[i].y + (m[i] * dx[i]) / 3;
            const c2x = pts[i + 1].x - dx[i] / 3, c2y = pts[i + 1].y - (m[i + 1] * dx[i]) / 3;
            out += ` C${c1x},${c1y} ${c2x},${c2y} ${pts[i + 1].x},${pts[i + 1].y}`;
        }
        return out;
    };

    const ACC_MONTHS = ['ม.ค', 'ก.พ', 'มี.ค', 'เม.ย', 'พ.ค', 'มิ.ย', 'ก.ค', 'ส.ค', 'ก.ย', 'ต.ค', 'พ.ย', 'ธ.ค'];
    const accYmd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const accYm = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;

    // แบ่งช่วงเวลาเป็นถัง: ช่วงสั้นแบ่งรายวัน ช่วงยาวแบ่งรายเดือน
    const accBuckets = (start, end) => {
        const s = new Date(`${start}T00:00:00`);
        const e = new Date(`${end}T00:00:00`);
        if (isNaN(s) || isNaN(e) || e < s) return null;
        const days = Math.round((e - s) / 86400000) + 1;

        if (days <= 62) {
            const arr = [];
            for (let i = 0; i < days; i++) {
                const d = new Date(s);
                d.setDate(s.getDate() + i);
                arr.push({
                    key: accYmd(d),
                    label: `${d.getDate()} ${ACC_MONTHS[d.getMonth()]}`,
                    full: d.toLocaleDateString('th-TH', { day: 'numeric', month: 'short', year: 'numeric' })
                });
            }
            return { mode: 'day', arr };
        }

        const arr = [];
        const cur = new Date(s.getFullYear(), s.getMonth(), 1);
        while (cur <= e) {
            arr.push({
                key: accYm(cur),
                label: ACC_MONTHS[cur.getMonth()],
                full: `${ACC_MONTHS[cur.getMonth()]} ${cur.getFullYear() + 543}`
            });
            cur.setMonth(cur.getMonth() + 1);
        }
        return { mode: 'month', arr };
    };

    // สร้างชุดข้อมูลกราฟแบบ "เกณฑ์คงค้าง" ให้ยอดรวมตรงกับการ์ด KPI ด้านบนเป๊ะ
    //   รายรับ  = รายการเดินบัญชีฝั่งรายรับ (ยอดรวมเท่ากับ totalRevenue อยู่แล้ว)
    //   รายจ่าย = ค่าใช้จ่ายอื่น (เงินสด) + ต้นทุน PO ที่ "นำเข้าสำเร็จ" ในช่วงนั้น
    // ⚠️ ห้ามเอารายการ "ซื้อสินค้า (PO)" ในเดินบัญชีมาบวก เพราะนั่นคือตอน "จ่ายเงินให้ซัพพลายเออร์"
    //    ส่วน KPI นับต้นทุนตอน "รับของเข้าสต็อก" ถ้าเอามารวมด้วยจะนับซ้ำและยอดไม่ตรงการ์ดด้านบน
    const accSeries = (d, pos, start, end) => {
        const b = accBuckets(start, end);
        if (!b) return null;
        const idx = new Map(b.arr.map((x, i) => [x.key, i]));
        const keyOf = (dateVal) => {
            const dt = new Date(dateVal);
            if (isNaN(dt)) return null;
            return b.mode === 'day' ? accYmd(dt) : accYm(dt);
        };

        const income = new Array(b.arr.length).fill(0);
        const expense = new Array(b.arr.length).fill(0);

        (d.ledger || []).forEach(item => {
            const i = idx.get(keyOf(item.created_at));
            if (i === undefined) return;
            if (item.type === 'รายรับ') income[i] += item.amount || 0;
            else if (item.category !== 'ซื้อสินค้า (PO)') expense[i] += item.amount || 0;
        });

        const s = new Date(`${start}T00:00:00`);
        const e = new Date(`${end}T23:59:59`);
        (pos || []).forEach(po => {
            if (po.status !== 'นำเข้าสำเร็จ') return;
            const at = new Date(po.updatedAt);
            if (isNaN(at) || at < s || at > e) return;
            const i = idx.get(keyOf(po.updatedAt));
            if (i === undefined) return;
            expense[i] += (po.items || []).reduce(
                (sum, it) => sum + (it.cost_price || 0) * (it.received_qty || 0), 0);
        });

        return { buckets: b, income, expense };
    };

    let _accChartState = null;   // เก็บไว้วาดใหม่ตอนเปลี่ยนขนาดจอ
    let _accResizeBound = false;

    const renderAccBreakdown = (d, pos, start, end) => {
        const host = document.getElementById('acc-breakdown-body');
        if (!host) return;
        _accChartState = { d, pos, start, end };

        // อ่านสีจากธีมปัจจุบันก่อนวาดเสมอ
        ACC_IN = accThemeColor('state-ok', '#20D500');
        ACC_OUT = accThemeColor('state-danger', '#FE0000');
        const ACC_INK = accThemeColor('ink', '#FFFFFF');
        const ACC_SURFACE = accThemeColor('canvas-elevated', '#1F1F1F');

        const series = accSeries(d, pos, start, end);
        const totalIn = d.totalRevenue || 0, totalOut = d.totalExpense || 0;

        if (!series || (totalIn <= 0 && totalOut <= 0)) {
            host.innerHTML = '<p class="py-16 text-center text-ink/50 italic">ยังไม่มีรายรับหรือรายจ่ายในช่วงเวลานี้</p>';
            return;
        }

        const { buckets, income, expense } = series;
        const n = buckets.arr.length;
        const maxVal = Math.max(...income, ...expense, 0);

        const W = Math.max(host.clientWidth || 560, 320);
        const H = 280;
        const PAD = { top: 12, right: 12, bottom: 28, left: 56 };
        const plotW = W - PAD.left - PAD.right;
        const plotH = H - PAD.top - PAD.bottom;
        const top = accNiceMax(maxVal);
        const GRID = 5;
        const x = (i) => n === 1 ? PAD.left + plotW / 2 : PAD.left + (plotW * i) / (n - 1);
        const y = (v) => PAD.top + plotH - (plotH * v) / top;

        const inPts = income.map((v, i) => ({ x: x(i), y: y(v) }));
        const outPts = expense.map((v, i) => ({ x: x(i), y: y(v) }));
        const areaOf = (pts) =>
            `${accSmoothPath(pts)} L${pts[pts.length - 1].x},${PAD.top + plotH} L${pts[0].x},${PAD.top + plotH} Z`;

        let grid = '', yLabels = '';
        for (let i = 0; i <= GRID; i++) {
            const val = (top * i) / GRID;
            const gy = y(val);
            grid += `<line x1="${PAD.left}" y1="${gy}" x2="${W - PAD.right}" y2="${gy}"
                        stroke="${ACC_INK}" stroke-opacity="0.08" stroke-width="1" />`;
            yLabels += `<text x="${PAD.left - 10}" y="${gy + 4}" text-anchor="end"
                        fill="${ACC_INK}" fill-opacity="0.5" font-size="11">${accCompact(val)}</text>`;
        }

        // ป้ายแกน X ไม่เกิน 8 ตัว ไม่งั้นตัวหนังสือทับกันตอนเลือกช่วงยาว
        const stepLbl = Math.max(1, Math.ceil(n / 8));
        const xLabels = buckets.arr.map((bk, i) =>
            (i % stepLbl === 0 || i === n - 1)
                ? `<text x="${x(i)}" y="${H - 8}" text-anchor="middle"
                       fill="${ACC_INK}" fill-opacity="0.5" font-size="11">${accEsc(bk.label)}</text>`
                : '').join('');

        const dots = (pts, vals, color) => pts.map((p, i) =>
            vals[i] > 0
                ? `<circle cx="${p.x}" cy="${p.y}" r="3.5" fill="${escHtml(color)}" stroke="${ACC_SURFACE}" stroke-width="1.5" />`
                : '').join('');

        const bandW = n > 1 ? plotW / (n - 1) : plotW;
        const bands = buckets.arr.map((bk, i) =>
            `<rect class="acc-band" data-i="${i}" x="${x(i) - bandW / 2}" y="${PAD.top}"
                   width="${bandW}" height="${plotH}" fill="transparent" style="cursor:crosshair" />`).join('');

        const net = d.netProfit || 0;
        const netColor = net >= 0 ? ACC_IN : ACC_OUT;

        host.innerHTML = `
            <div class="relative w-full">
                <svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img"
                     aria-label="กราฟรายรับและรายจ่ายตามช่วงเวลาที่เลือก">
                    <defs>
                        <linearGradient id="accGradIn" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="0%" stop-color="${ACC_IN}" stop-opacity="0.35" />
                            <stop offset="100%" stop-color="${ACC_IN}" stop-opacity="0" />
                        </linearGradient>
                        <linearGradient id="accGradOut" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="0%" stop-color="${ACC_OUT}" stop-opacity="0.35" />
                            <stop offset="100%" stop-color="${ACC_OUT}" stop-opacity="0" />
                        </linearGradient>
                    </defs>
                    ${grid}${yLabels}${xLabels}
                    <path d="${areaOf(outPts)}" fill="url(#accGradOut)" />
                    <path d="${areaOf(inPts)}" fill="url(#accGradIn)" />
                    <path d="${accSmoothPath(outPts)}" fill="none" stroke="${ACC_OUT}" stroke-width="2"
                          stroke-linecap="round" stroke-linejoin="round" />
                    <path d="${accSmoothPath(inPts)}" fill="none" stroke="${ACC_IN}" stroke-width="2"
                          stroke-linecap="round" stroke-linejoin="round" />
                    ${dots(outPts, expense, ACC_OUT)}${dots(inPts, income, ACC_IN)}
                    <line id="acc-hoverline" x1="0" y1="${PAD.top}" x2="0" y2="${PAD.top + plotH}"
                          stroke="${ACC_INK}" stroke-opacity="0.25" stroke-width="1" style="display:none" />
                    ${bands}
                </svg>
                <div id="acc-tooltip"
                     class="elev-modal pointer-events-none absolute hidden z-10 rounded-xl bg-elevated px-3 py-2.5 text-xs whitespace-nowrap"></div>
            </div>
            <div class="grid grid-cols-1 sm:grid-cols-3 gap-3 mt-4">
                <div class="elev-field bg-field rounded-xl p-3">
                    <p class="text-xs" style="color:${ACC_IN}">รายรับรวม</p>
                    <p class="text-lg font-semibold font-mono" style="color:${ACC_IN}">${accBaht(totalIn)}</p>
                    <p class="text-[11px] text-ink/70 mt-1">ขายสินค้า ${accBaht(d.salesRevenue)} · อื่นๆ ${accBaht(d.otherRevenue)}</p>
                </div>
                <div class="elev-field bg-field rounded-xl p-3">
                    <p class="text-xs" style="color:${ACC_OUT}">รายจ่ายรวม</p>
                    <p class="text-lg font-semibold font-mono" style="color:${ACC_OUT}">${accBaht(totalOut)}</p>
                    <p class="text-[11px] text-ink/70 mt-1">ค่าสินค้า (PO) ${accBaht(d.poCost)} · อื่นๆ ${accBaht(d.otherExpenses)}</p>
                </div>
                <div class="elev-field bg-field rounded-xl p-3">
                    <p class="text-xs text-ink/70">กำไรสุทธิ</p>
                    <p class="text-lg font-semibold font-mono" style="color:${netColor}">${accBaht(net)}</p>
                    <p class="text-[11px] text-ink/70 mt-1">${totalIn ? 'อัตรากำไร ' + ((net / totalIn) * 100).toFixed(1) + '%' : 'ยังไม่มีรายรับให้คิดอัตรากำไร'}</p>
                </div>
            </div>`;

        // ---- tooltip ----
        const svg = host.querySelector('svg');
        const tip = host.querySelector('#acc-tooltip');
        const hoverLine = host.querySelector('#acc-hoverline');

        host.querySelectorAll('.acc-band').forEach(band => {
            band.addEventListener('mouseenter', () => {
                const i = Number(band.dataset.i);
                const diff = income[i] - expense[i];
                tip.innerHTML = `
                    <p class="text-ink font-medium mb-1.5">${accEsc(buckets.arr[i].full)}</p>
                    <p class="flex items-center gap-2 text-ink/80">
                        <span class="w-2 h-2 rounded-full shrink-0" style="background:${ACC_IN}"></span>
                        รายรับ <span class="ml-auto font-mono text-ink">${accBaht(income[i])}</span></p>
                    <p class="flex items-center gap-2 text-ink/80 mt-1">
                        <span class="w-2 h-2 rounded-full shrink-0" style="background:${ACC_OUT}"></span>
                        รายจ่าย <span class="ml-auto font-mono text-ink">${accBaht(expense[i])}</span></p>
                    <p class="mt-1.5 pt-1.5 border-t border-hairline text-ink/70">
                        คงเหลือ <span class="font-mono ml-1" style="color:${diff >= 0 ? ACC_IN : ACC_OUT}">${accBaht(diff)}</span></p>`;
                tip.classList.remove('hidden');

                const px = x(i);
                hoverLine.setAttribute('x1', px);
                hoverLine.setAttribute('x2', px);
                hoverLine.style.display = '';

                const tw = tip.offsetWidth || 190;
                tip.style.left = `${Math.max(0, Math.min(px - tw / 2, W - tw))}px`;
                tip.style.top = `${PAD.top + 8}px`;
            });
        });
        svg.addEventListener('mouseleave', () => {
            tip.classList.add('hidden');
            hoverLine.style.display = 'none';
        });

        // วาดใหม่เมื่อความกว้างเปลี่ยน (SVG กำหนดความกว้างเป็นพิกเซลตายตัว)
        if (!_accResizeBound) {
            _accResizeBound = true;
            // สีฝังอยู่ในสตริง SVG แล้ว CSS ตามแก้ไม่ได้ ต้องวาดใหม่เมื่อสลับธีม
            window.addEventListener('themechange', () => {
                if (_accChartState && document.getElementById('acc-breakdown-body')) {
                    const st = _accChartState;
                    renderAccBreakdown(st.d, st.pos, st.start, st.end);
                }
            });
            let t = null;
            window.addEventListener('resize', () => {
                clearTimeout(t);
                t = setTimeout(() => {
                    if (_accChartState && document.getElementById('acc-breakdown-body')) {
                        const st = _accChartState;
                        renderAccBreakdown(st.d, st.pos, st.start, st.end);
                    }
                }, 200);
            });
        }
    };

    // ---------- แผงภาษีมูลค่าเพิ่ม ----------
    const renderAccVat = (d) => {
        const host = document.getElementById('acc-vat-body');
        if (!host) return;
        const row = (label, value, color) => `
            <div class="flex items-center justify-between py-2.5 border-b border-line last:border-0">
                <span class="text-xs text-ink/70">${accEsc(label)}</span>
                <span class="text-sm font-mono font-semibold" style="color:${escHtml(color)}">${accBaht(value)}</span>
            </div>`;
        host.innerHTML = `
            <div class="elev-field bg-field rounded-xl px-4 py-2">
                ${row('ภาษีขาย (Output VAT)', d.outputVat, '#20D500')}
                ${row('ภาษีซื้อ (Input VAT)', d.inputVat, '#FE0000')}
                ${row('ภาษีค้างจ่ายสุทธิ', d.taxPayable, '#FFE169')}
            </div>
            <p class="text-[11px] text-ink/50 mt-3">
                ภาษีค้างจ่ายเป็น 0 เมื่อภาษีซื้อมากกว่าภาษีขาย (ยกไปเครดิตงวดถัดไป)</p>`;
    };

    const loadAccountingData = async () => {
        const startInput = document.getElementById('accounting-start-date');
        const endInput = document.getElementById('accounting-end-date');
        const start = startInput ? startInput.value : '';
        const end = endInput ? endInput.value : '';

        // แถวโครงร่างก่อน await ทุกตาราง (ข้อ 11.7) — ตามมุมมองที่จำไว้ของแต่ละตาราง
        syncViewWrapVisibility('acc-ap', apViewMode);
        syncViewWrapVisibility('acc-pl', plViewMode);
        syncViewWrapVisibility('acc-ar', arViewMode);
        if (apViewMode === 'card') apCardSkeleton(); else accSkeleton('table-body-accounting-ap', AP_COLS);
        if (plViewMode === 'card') plCardSkeleton(); else accSkeleton('table-body-accounting-pl', PL_COLS);
        if (arViewMode === 'card') accArCardSkeleton(); else accSkeleton('table-body-accounting-ar', AR_COLS);

        const period = start && end ? `(${accDate(start)} - ${accDate(end)})` : '';
        accSetText('acc-breakdown-period', period);

        // กราฟต้องใช้ทั้งงบกำไร-ขาดทุนและรายการ PO จึงวาดหลังโหลดครบทั้งสองชุด
        let plData = null;
        let poListForChart = null;

        try {
            // ---------------- งบกำไร-ขาดทุน + Ledger ----------------
            const res = await authFetch(`${API_BASE_URL}/accounting/profit-loss?startDate=${start}&endDate=${end}`);
            const json = await res.json();

            if (json.success) {
                const data = json.data;

                accSetText('kpi-revenue', accBaht(data.totalRevenue));
                accSetText('kpi-revenue-sub', `ขายสินค้า ${accBaht(data.salesRevenue)} · อื่นๆ ${accBaht(data.otherRevenue)}`);
                accSetText('kpi-expense', accBaht(data.totalExpense));
                accSetText('kpi-expense-sub', `ค่าสินค้า ${accBaht(data.poCost)} · อื่นๆ ${accBaht(data.otherExpenses)}`);

                const profitEl = document.getElementById('kpi-profit');
                if (profitEl) {
                    profitEl.textContent = accBaht(data.netProfit);
                    profitEl.className = 'text-2xl font-semibold font-mono mt-0.5 truncate ' +
                        (data.netProfit >= 0 ? 'text-state-ok' : 'text-state-danger');
                }
                accSetText('kpi-profit-sub', data.netProfit >= 0 ? 'กำไรจากการดำเนินงาน' : 'ขาดทุนจากการดำเนินงาน');

                accSetText('kpi-vat', accBaht(data.taxPayable));
                accSetText('kpi-vat-sub', `ภาษีขาย ${accBaht(data.outputVat)} · ภาษีซื้อ ${accBaht(data.inputVat)}`);

                plData = data;
                renderAccVat(data);

                // ---------------- แท็บ 2: รายการเดินบัญชี ----------------
                plLedgerCache = data.ledger || [];
                renderLedgerResults();
            } else {
                showToast(json.message || 'ดึงข้อมูลบัญชีผิดพลาด', 'error');
                const plTbody = document.getElementById('table-body-accounting-pl');
                if (plTbody) plTbody.innerHTML = accStateRow(PL_COLS, json.message || 'ดึงข้อมูลบัญชีผิดพลาด', 'text-red-400');
            }

            // ---------------- แท็บ 1: บัญชีเจ้าหนี้ (AP) ----------------
            const poRes = await authFetch(`${API_BASE_URL}/purchase-orders`);
            const poJson = await poRes.json();
            if (poJson.success) {
                const apPOs = (poJson.data || []).filter(po => po.status !== 'ยกเลิก');

                const supplierSelect = document.getElementById('filter-ap-supplier');
                const selectedSupplier = supplierSelect ? supplierSelect.value : '';
                const uniqueSuppliers = [...new Set(apPOs.map(po => po.supplier_name))].sort();

                if (supplierSelect) {
                    supplierSelect.innerHTML = '<option value="">ทุกซัพพลายเออร์</option>' +
                        uniqueSuppliers.map(s => `<option value="${accEsc(s)}">${accEsc(s)}</option>`).join('');
                    supplierSelect.value = selectedSupplier;

                    if (!supplierSelect.dataset.listenerWired) {
                        supplierSelect.dataset.listenerWired = 'true';
                        supplierSelect.addEventListener('change', () => {
                            renderAPTable(apPOsCache, supplierSelect.value);
                        });
                    }
                }

                apPOsCache = apPOs;
                poListForChart = poJson.data || [];

                const unpaidCount = apPOs.filter(po => po.payment_status !== 'ชำระเงินแล้ว').length;
                accSetText('badge-acc-ap', unpaidCount);
                renderAPTable(apPOs, selectedSupplier);
            } else {
                const apTbody = document.getElementById('table-body-accounting-ap');
                if (apTbody) apTbody.innerHTML = accStateRow(AP_COLS, poJson.message || 'ดึงข้อมูลใบสั่งซื้อไม่สำเร็จ', 'text-red-400');
            }

            // วาดกราฟเมื่อมีครบทั้งสองชุด ถ้าดึง PO ไม่สำเร็จก็ไม่วาด
            // เพราะเส้นรายจ่ายจะขาดต้นทุน PO ไปทั้งก้อนแล้วไม่ตรงกับการ์ด KPI ด้านบน
            if (plData) {
                if (poListForChart) {
                    renderAccBreakdown(plData, poListForChart, start, end);
                } else {
                    const host = document.getElementById('acc-breakdown-body');
                    if (host) host.innerHTML = '<p class="py-16 text-center text-ink/50 italic">ดึงข้อมูลใบสั่งซื้อไม่สำเร็จ จึงยังวาดกราฟรายจ่ายไม่ได้</p>';
                }
            }

            // ---------------- การ์ดสรุปหนี้ค้างจ่ายรายซัพพลายเออร์ ----------------
            try {
                const summaryRes = await authFetch(`${API_BASE_URL}/accounting/ap-summary`);
                const summaryJson = await summaryRes.json();
                if (summaryJson.success) {
                    const box = document.getElementById('ap-summary-widgets');
                    const list = summaryJson.data || [];
                    if (box) {
                        box.innerHTML = list.length
                            ? list.map(sum => `
                                <div class="bg-panel/40 rounded-2xl shadow-lg backdrop-blur-sm p-5">
                                    <div class="flex items-center justify-between gap-3">
                                        <span class="text-sm font-semibold text-ink truncate">${accEsc(sum.supplier_name)}</span>
                                        <span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-orange-500/[0.12] text-orange-400 shrink-0">${sum.pending_bill_count} ใบ</span>
                                    </div>
                                    <p class="text-xs text-ink/70 mt-3">ยอดค้างจ่ายรวม</p>
                                    <p class="text-xl font-semibold font-mono text-orange-400 mt-0.5">${accBaht(sum.total_outstanding)}</p>
                                </div>`).join('')
                            : `<div class="col-span-full bg-panel/40 rounded-2xl shadow-lg backdrop-blur-sm px-6 py-8 text-center text-ink/50 italic">
                                   ไม่มีหนี้สินค้างจ่ายกับซัพพลายเออร์</div>`;
                    }
                }
            } catch (apSumErr) {
                console.error('Error fetching AP summary:', apSumErr);
            }

            // ---------------- แท็บ 3: บัญชีลูกหนี้ (AR) ----------------
            const arRes = await authFetch(`${API_BASE_URL}/accounting/receivables`);
            const arJson = await arRes.json();
            if (arJson.success) {
                arReceivablesCache = arJson.data || [];
                renderARResults();
            } else {
                const arTbody = document.getElementById('table-body-accounting-ar');
                if (arTbody) arTbody.innerHTML = accStateRow(AR_COLS, arJson.message || 'ดึงข้อมูลลูกหนี้ไม่สำเร็จ', 'text-red-400');
            }

            // ---------------- การ์ดสรุปรายบริษัทไฟแนนซ์ ----------------
            try {
                const summaryRes = await authFetch(`${API_BASE_URL}/finance/summary`);
                const summaryJson = await summaryRes.json();
                if (summaryJson.success) {
                    const box = document.getElementById('finance-summary-widgets');
                    const list = summaryJson.data || [];
                    if (box) {
                        box.innerHTML = list.length
                            ? list.map(sum => `
                                <div class="bg-panel/40 rounded-2xl shadow-lg backdrop-blur-sm p-5">
                                    <div class="flex items-center justify-between gap-3">
                                        <span class="text-sm font-semibold text-ink truncate">${accEsc(sum.finance_partner_name)}</span>
                                        <span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-chip/60 text-ink shrink-0">จัดไฟแนนซ์</span>
                                    </div>
                                    <div class="mt-3 space-y-2">
                                        <p class="flex items-center justify-between text-xs">
                                            <span class="text-ink/70">ยอดรวมค้างโอน</span>
                                            <span class="font-mono font-semibold text-orange-400">${accBaht(sum.total_pending)}</span>
                                        </p>
                                        <p class="flex items-center justify-between text-xs">
                                            <span class="text-ink/70">ยอดโอนสำเร็จแล้ว</span>
                                            <span class="font-mono font-semibold text-state-ok">${accBaht(sum.payout_received || sum.total_settled)}</span>
                                        </p>
                                    </div>
                                </div>`).join('')
                            : `<div class="col-span-full bg-panel/40 rounded-2xl shadow-lg backdrop-blur-sm px-6 py-8 text-center text-ink/50 italic">
                                   ไม่มีข้อมูลสรุปสำหรับบริษัทไฟแนนซ์</div>`;
                    }
                }
            } catch (sumErr) {
                console.error('Error loading finance summary widget:', sumErr);
            }
        } catch (e) {
            console.error('Error loading accounting data:', e);
            showToast('เกิดข้อผิดพลาดขณะโหลดข้อมูลบัญชี', 'error');
            [['table-body-accounting-ap', AP_COLS], ['table-body-accounting-pl', PL_COLS],
            ['table-body-accounting-ar', AR_COLS]].forEach(([id, cols]) => {
                const el = document.getElementById(id);
                if (el && el.querySelector('.animate-pulse')) {
                    el.innerHTML = accStateRow(cols, 'เกิดข้อผิดพลาดในการโหลดข้อมูล', 'text-red-400');
                }
            });
        }
    };

    // Bind filters & refresh click handlers
    if (document.getElementById('btn-refresh-accounting')) {
        document.getElementById('btn-refresh-accounting').onclick = () => loadAccountingData();
    }
    const startInput = document.getElementById('accounting-start-date');
    const endInput = document.getElementById('accounting-end-date');
    if (startInput) startInput.onchange = () => loadAccountingData();
    if (endInput) endInput.onchange = () => loadAccountingData();

    // Expense Modal setup
    const openExpenseModal = () => {
        const modal = document.getElementById('modal-accounting-expense');
        const form = document.getElementById('form-accounting-expense');
        if (form) form.reset();

        if (modal) {
            modal.classList.remove('hidden');
            void modal.offsetWidth; // force reflow
            modal.classList.remove('opacity-0', 'pointer-events-none');
        }
    };

    const closeExpenseModal = () => {
        const modal = document.getElementById('modal-accounting-expense');
        if (modal) {
            modal.classList.add('opacity-0', 'pointer-events-none');
            setTimeout(() => modal.classList.add('hidden'), 300);
        }
    };

    const btnOpenExpense = document.getElementById('btn-open-expense-modal');
    if (btnOpenExpense) btnOpenExpense.onclick = () => openExpenseModal();

    const btnCloseExpense = document.getElementById('btn-close-accounting-expense');
    if (btnCloseExpense) btnCloseExpense.onclick = () => closeExpenseModal();

    const formExpense = document.getElementById('form-accounting-expense');
    if (formExpense) {
        formExpense.onsubmit = async (e) => {
            e.preventDefault();
            const category = document.getElementById('expense-category').value;
            const amount = document.getElementById('expense-amount').value;
            const btnSubmit = document.getElementById('btn-submit-accounting-expense');

            if (!category || !amount || Number(amount) <= 0) {
                showToast('กรุณากรอกข้อมูลให้ครบถ้วนถูกต้อง', 'warning');
                return;
            }

            try {
                if (btnSubmit) btnSubmit.disabled = true;
                const response = await authFetch(`${API_BASE_URL}/accounting/expenses`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ category, amount: Number(amount) })
                });
                const json = await response.json();

                if (json.success) {
                    showToast('บันทึกค่าใช้จ่ายเสร็จสมบูรณ์!', 'success');
                    closeExpenseModal();
                    loadAccountingData();
                } else {
                    showToast(json.message || 'บันทึกค่าใช้จ่ายล้มเหลว', 'error');
                }
            } catch (err) {
                console.error(err);
                showToast('เกิดข้อผิดพลาดในการเชื่อมต่อ', 'error');
            } finally {
                if (btnSubmit) btnSubmit.disabled = false;
            }
        };
    }


    const openViewPOModal = async (po) => {
        const modal = document.getElementById('modal-po-view');
        if (!modal) return;

        document.getElementById('view-po-number').textContent = po.po_number;
        document.getElementById('view-po-supplier').innerHTML = `<i class="fa-solid fa-building text-ink/70 text-xs"></i> ${escHtml(po.supplier_name)}`;

        const branchName = po.branch_id ? po.branch_id.name : '-';
        document.getElementById('view-po-branch').innerHTML = `<i class="fa-solid fa-location-dot text-ink/70 text-xs"></i> ${escHtml(branchName)}`;

        // ป้ายสถานะแบบจุดสี ชุดเดียวกับตารางประวัติ/หน้าตรวจรับ (rcStatusBadge)
        document.getElementById('view-po-status').innerHTML = rcStatusBadge(po.status);

        // คำนวณรายละเอียดการชำระเงิน
        const totalCost = po.items ? po.items.reduce((sum, item) => sum + (item.cost_price * item.ordered_qty), 0) : 0;
        const paidAmount = po.paid_amount || 0;
        const discount = po.discount || 0;
        const outstanding = Math.max(0, totalCost - paidAmount - discount);

        const payStatusColors = {
            'ยังไม่ได้ชำระ': 'text-amber-400 font-bold',
            'ชำระเงินบางส่วน': 'text-blue-400 font-bold',
            'ชำระเงินแล้ว': 'text-green-400 font-bold'
        };

        const payStatusEl = document.getElementById('view-po-pay-status');
        if (payStatusEl) {
            payStatusEl.className = `${payStatusColors[po.payment_status || 'ยังไม่ได้ชำระ'] || 'text-body-muted'} font-semibold text-sm`;
            payStatusEl.textContent = po.payment_status || 'ยังไม่ได้ชำระ';
        }

        const payPaidEl = document.getElementById('view-po-pay-paid');
        if (payPaidEl) {
            payPaidEl.textContent = '฿' + paidAmount.toLocaleString(undefined, { minimumFractionDigits: 2 });
        }

        const payDiscEl = document.getElementById('view-po-pay-discount');
        if (payDiscEl) {
            let discText = '฿' + discount.toLocaleString(undefined, { minimumFractionDigits: 2 });
            if (discount > 0 && po.discount_remark) {
                discText += ` (${po.discount_remark})`;
            }
            payDiscEl.textContent = discText;
        }

        const payOutEl = document.getElementById('view-po-pay-outstanding');
        if (payOutEl) {
            payOutEl.textContent = '฿' + outstanding.toLocaleString(undefined, { minimumFractionDigits: 2 });
        }

        const itemsContainer = document.getElementById('view-po-items');
        itemsContainer.innerHTML = '';

        if (!po.items || po.items.length === 0) {
            itemsContainer.innerHTML = '<div class="text-center py-6 text-body-muted text-xs">ไม่มีรายการสินค้าในใบสั่งซื้อนี้</div>';
        } else {
            const fmtCost = (n) => '฿' + (Number(n) || 0).toLocaleString(undefined, { minimumFractionDigits: 2 });
            const vEsc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
            const isAcc = (i) => i.item_kind === 'accessory';
            const devices = po.items.filter(i => !isAcc(i));
            const accessories = po.items.filter(isAcc);

            // ต้นทุน: cost_price เป็นราคาเดิมก่อนลดเสมอ (ยอดค้างจ่ายคำนวณจากราคานี้) → ต้นทุนสุทธิ = cost_price - discount_per_unit
            const costCell = (i) => {
                const d = i.discount_per_unit || 0;
                return `<span class="font-mono font-semibold text-ink">${fmtCost(i.cost_price - d)}</span>` +
                    (d > 0 ? `<span class="block text-[10px] text-body-muted mt-0.5"><span class="line-through font-mono">${fmtCost(i.cost_price)}</span> <span class="text-state-danger font-mono">-${fmtCost(d)}</span></span>` : '');
            };
            const rcvCell = (i) => {
                const rc = i.received_qty || 0, od = i.ordered_qty || 0;
                const full = od > 0 && rc >= od;
                return `<span class="font-mono font-semibold ${full ? 'text-state-ok' : rc > 0 ? 'text-state-pending' : 'text-body-muted'}">${rc}/${od}</span>`;
            };
            // จุดสีตามเฟรมออกแบบ (ชื่อสีเป็น tooltip + ข้อความสำหรับโปรแกรมอ่านจอ)
            const colorDot = (name) => {
                if (!name) return '<span class="text-body-muted">-</span>';
                const hex = window.resolveProductColorHex ? window.resolveProductColorHex(name, { name }) : '#6b7280';
                return `<span class="inline-block w-5 h-5 rounded-full border border-line" style="background-color:${hex}" title="${vEsc(name)}"></span><span class="sr-only">${vEsc(name)}</span>`;
            };
            const thCls = 'px-5 py-3 font-semibold text-white text-sm';
            const tdCls = 'px-5 py-4 align-top text-sm text-white';
            const sectionTitle = (t, n) => `<h4 class="text-white font-semibold text-base mb-3 flex items-center gap-2"><i class="fa-solid fa-box text-accent-ink text-sm"></i> ${t} <span class="px-2 py-0.5 rounded-full bg-chip text-white/70 font-normal text-xs">${n}</span></h4>`;

            let html = '';
            if (devices.length) {
                const rows = devices.map(i => {
                    const imeis = (i.track_imei && i.imeis_scanned && i.imeis_scanned.length)
                        ? i.imeis_scanned.map(m => `<span class="block font-mono text-xs text-ink">${vEsc(m)}</span>`).join('')
                        : `<span class="text-body-muted text-xs">${i.track_imei ? 'ยังไม่ได้สแกน' : 'ไม่เก็บ IMEI'}</span>`;
                    return `<tr class="border-b border-line last:border-b-0">
                        <td class="${tdCls}">${colorDot(i.color)}</td>
                        <td class="${tdCls}">${imeis}</td>
                        <td class="${tdCls}">${vEsc(i.product_name)}<span class="block text-[10px] text-body-muted font-mono">${vEsc(i.product_code)}</span>${window.condModelText && window.condModelText(i.condition, i.model_origin) ? `<span class="block text-xs text-body-muted mt-1">${vEsc(window.condModelText(i.condition, i.model_origin))}</span>` : ''}</td>
                        <td class="${tdCls}">${vEsc(i.capacity || '-')}</td>
                        <td class="${tdCls} text-center">${i.ordered_qty || 0} ${vEsc(i.unit || 'เครื่อง')}</td>
                        <td class="${tdCls} text-center">${rcvCell(i)}</td>
                        <td class="${tdCls} text-right">${costCell(i)}</td>
                        <td class="${tdCls} text-right font-mono font-semibold">${fmtCost((i.cost_price || 0) * (i.ordered_qty || 0))}</td>
                    </tr>`;
                }).join('');
                html += `<section>${sectionTitle('รายการเครื่อง', devices.length)}
                    <div class="overflow-x-auto" tabindex="0"><table class="w-full text-left border-collapse min-w-[760px]">
                        <thead><tr class="bg-panel/40">
                            <th class="${thCls} rounded-l-lg">สี</th><th class="${thCls}">IMEI</th><th class="${thCls}">ชื่อสินค้า</th><th class="${thCls}">ความจุ</th>
                            <th class="${thCls} text-center">จำนวน</th><th class="${thCls} text-center">ตรวจรับ</th><th class="${thCls} text-right">ต้นทุนสุทธิ/ชิ้น</th><th class="${thCls} text-right rounded-r-lg">ต้นทุนรวม</th>
                        </tr></thead><tbody>${rows}</tbody></table></div></section>`;
            }
            if (accessories.length) {
                const rows = accessories.map(i => `<tr class="border-b border-line last:border-b-0">
                        <td class="${tdCls} font-mono">${vEsc(i.product_code)}</td>
                        <td class="${tdCls}">${vEsc(i.product_name)}</td>
                        <td class="${tdCls} text-center">${i.ordered_qty || 0} ${vEsc(i.unit || 'ชิ้น')}</td>
                        <td class="${tdCls} text-center">${rcvCell(i)}</td>
                        <td class="${tdCls} text-right">${costCell(i)}</td>
                        <td class="${tdCls} text-right font-mono font-semibold">${fmtCost((i.cost_price || 0) * (i.ordered_qty || 0))}</td>
                    </tr>`).join('');
                html += `<section>${sectionTitle('รายการอุปกรณ์เสริม', accessories.length)}
                    <div class="overflow-x-auto" tabindex="0"><table class="w-full text-left border-collapse min-w-[560px]">
                        <thead><tr class="bg-panel/40">
                            <th class="${thCls} rounded-l-lg">รหัสสินค้า</th><th class="${thCls}">ชื่อสินค้า</th><th class="${thCls} text-center">จำนวน</th>
                            <th class="${thCls} text-center">ตรวจรับ</th><th class="${thCls} text-right">ต้นทุนสุทธิ/ชิ้น</th><th class="${thCls} text-right rounded-r-lg">ต้นทุนรวม</th>
                        </tr></thead><tbody>${rows}</tbody></table></div></section>`;
            }
            // สรุปต้นทุนรวมทั้งใบ ท้ายรายการ
            html += `<div class="flex items-baseline justify-end gap-3 px-5 pt-1">
                <span class="text-sm text-white/70">ต้นทุนรวมทั้งใบ</span>
                <span class="text-xl font-bold font-mono text-white">${fmtCost(totalCost)}</span>
            </div>`;
            itemsContainer.innerHTML = html;
        }

        // ดึงประวัติการชำระเงินของ PO
        const historyContainer = document.getElementById('view-po-payments-history-container');
        const historyTbody = document.getElementById('view-po-payments-history-rows');

        if (historyContainer && historyTbody) {
            historyTbody.innerHTML = '<tr><td colspan="5" class="text-center p-3 text-body-muted font-bold">กำลังโหลดประวัติการจ่ายเงิน...</td></tr>';
            historyContainer.classList.remove('hidden');

            try {
                const res = await authFetch(`${API_BASE_URL}/accounting/po-payments/${po._id}`);
                const json = await res.json();

                if (json.success && json.data && json.data.length > 0) {
                    historyTbody.innerHTML = json.data.map((item, index) => {
                        const round = index + 1;
                        const dateStr = new Date(item.created_at || item.createdAt).toLocaleDateString('th-TH');
                        const amount = item.amount ? '฿' + item.amount.toLocaleString(undefined, { minimumFractionDigits: 2 }) : '฿0.00';
                        const recordedBy = item.recorded_by ? item.recorded_by.name : 'แอดมิน';
                        const txnId = item.transaction_id || '-';

                        return `
                            <tr class="border-b border-line hover:bg-ink/5 transition-colors">
                                <td class="p-3 font-bold text-body-muted">${round}</td>
                                <td class="p-3 text-body-muted">${dateStr}</td>
                                <td class="p-3 font-mono font-semibold text-body-muted">${txnId}</td>
                                <td class="p-3 font-mono font-bold text-emerald-400 text-right">${amount}</td>
                                <td class="p-3 text-right text-body-muted">${recordedBy}</td>
                            </tr>
                        `;
                    }).join('');
                } else {
                    historyContainer.classList.add('hidden');
                    historyTbody.innerHTML = '';
                }
            } catch (err) {
                console.error('Error fetching PO payments history:', err);
                historyTbody.innerHTML = '<tr><td colspan="5" class="text-center p-3 text-rose-400">โหลดข้อมูลล้มเหลว</td></tr>';
            }
        }

        modal.classList.remove('hidden');
        void modal.offsetWidth;
        modal.classList.remove('opacity-0', 'pointer-events-none');
        const card = modal.querySelector('.relative.w-full');
        if (card) {
            card.classList.remove('scale-95');
            card.classList.add('scale-100');
        }

        // Bind Edit button from details modal
        const editBtn = document.getElementById('btn-edit-po-from-view');
        if (editBtn) {
            const canManagePO = window.__userPermissions && window.__userPermissions.manage_po;
            if (canManagePO && (po.status === 'รอจัดส่ง' || po.status === 'สั่งซื้อแล้ว')) {
                editBtn.classList.remove('hidden');
                editBtn.onclick = () => {
                    const viewModal = document.getElementById('modal-po-view');
                    if (viewModal) {
                        viewModal.classList.add('opacity-0', 'pointer-events-none');
                        const card = viewModal.querySelector('.relative.w-full');
                        if (card) {
                            card.classList.add('scale-95');
                            card.classList.remove('scale-100');
                        }
                        setTimeout(() => viewModal.classList.add('hidden'), 300);
                    }
                    startEditingPO(po);
                };
            } else {
                editBtn.classList.add('hidden');
            }
        }
    };

    // ---------- ตัวช่วยเรนเดอร์หน้าตรวจรับ (DESIGN.md ข้อ 11.6 - 11.7) ----------
    const rcEsc = (s) => String(s == null ? '' : s)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

    const rcStateRow = (msg, cls = 'text-ink/50 italic') =>
        `<tr><td colspan="${RECEIVE_COLS}" class="px-6 py-8 text-center ${cls}">${rcEsc(msg)}</td></tr>`;

    const rcDate = (d) => {
        if (!d) return '-';
        const dt = new Date(d);
        if (isNaN(dt)) return '-';
        return dt.toLocaleDateString('th-TH', { day: 'numeric', month: 'short', year: 'numeric' });
    };

    // ป้ายสถานะ (กดไม่ได้ — DESIGN.md §12 อนุญาตสี state เฉพาะป้ายแบบนี้)
    //   รอจัดส่ง = เทา / ของถึงสาขาแล้ว + กำลังตรวจรับ = ส้ม (มีงานรอ) / นำเข้าสำเร็จ = เขียว / ยกเลิก = แดง
    const rcIsImported = (status) => status === 'นำเข้าสำเร็จ' || status === 'รับของครบแล้ว';
    const rcStatusTone = (status) => {
        if (rcIsImported(status))
            return { dot: 'bg-state-ok', bg: 'bg-state-ok-tint/[0.12]', text: 'text-state-ok' };
        if (status === 'ยกเลิก')
            return { dot: 'bg-state-danger-soft', bg: 'bg-state-danger/[0.12]', text: 'text-state-danger-soft' };
        if (status === 'รอจัดส่ง')
            return { dot: 'bg-body-muted', bg: 'bg-body-muted/[0.12]', text: 'text-body-muted' };
        return { dot: 'bg-state-pending', bg: 'bg-state-pending/[0.12]', text: 'text-state-pending' };
    };

    const rcStatusBadge = (status) => {
        const t = rcStatusTone(status);
        const label = rcIsImported(status) ? 'นำเข้าสำเร็จ' : status;
        return `<span class="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-pill ${t.bg}">
                    <span class="w-1.5 h-1.5 rounded-full ${t.dot}"></span>
                    <span class="${escHtml(t.text)} font-semibold text-xs">${rcEsc(label)}</span>
                </span>`;
    };

    const rcTableSkeleton = (rows = 4) => {
        const tbody = document.getElementById('table-body-receive-po');
        if (!tbody) return;
        const bar = (w) => `<div class="h-3.5 ${w} rounded-full bg-skeleton animate-pulse"></div>`;
        tbody.innerHTML = Array.from({ length: rows }).map(() => `
            <tr>
                <td class="px-6 py-4">${bar('w-28')}${bar('w-20 mt-2')}</td>
                <td class="px-6 py-4">${bar('w-32')}${bar('w-24 mt-2')}</td>
                <td class="px-6 py-4">${bar('w-20')}${bar('w-12 mt-2')}</td>
                <td class="px-6 py-4">${bar('w-16')}</td>
                <td class="px-6 py-4">${bar('w-28')}</td>
                <td class="px-6 py-4">${bar('w-24 h-5')}</td>
                <td class="px-6 py-4"><div class="w-24 h-8 ml-auto rounded-pill bg-skeleton animate-pulse"></div></td>
            </tr>`).join('');
    };

    // โครงร่างการ์ด — สัดส่วนบล็อกเดินตามโครงจริงของ rcCardMarkup ด้านล่าง
    const rcCardSkeleton = (count = 4) => {
        const cardsWrap = document.getElementById('receive-view-cards');
        if (!cardsWrap) return;
        const bar = (w) => `<div class="h-3.5 ${w} rounded-full bg-skeleton animate-pulse"></div>`;
        cardsWrap.innerHTML = Array.from({ length: count }).map(() => `
            <div class="bg-field rounded-2xl p-5">
                <div class="flex items-start justify-between gap-2">
                    ${bar('w-24')}
                    ${bar('w-20 h-5')}
                </div>
                ${bar('w-32 mt-3')}
                <div class="mt-4 pt-4 border-t border-divider">
                    ${bar('w-16')}
                    <div class="mt-2 h-1 w-full rounded-full bg-skeleton/50"></div>
                </div>
                <div class="flex items-center justify-between mt-4 pt-4 border-t border-divider">
                    ${bar('w-16 h-5')}
                    <div class="w-24 h-8 rounded-pill bg-skeleton animate-pulse"></div>
                </div>
            </div>`).join('');
    };

    const rcSkeleton = (rows = 4) => {
        syncViewWrapVisibility('receive', receiveViewMode);
        const more = document.getElementById('btn-receive-load-more');
        if (more) more.classList.add('hidden');
        if (receiveViewMode === 'card') rcCardSkeleton(rows);
        else rcTableSkeleton(rows);
    };

    // ชิปตัวกรองที่ใช้อยู่ (DESIGN.md ข้อ 11.5) — ป้าย "หมวด: ค่า" ลบได้เฉพาะตอนคลิกกากบาท
    const RC_DATE_LABEL = { '1': 'วันนี้', '7': '7 วันล่าสุด', '30': '30 วันล่าสุด' };
    const renderReceiveChips = () => {
        const box = document.getElementById('receive-active-filters');
        if (!box) return;
        box.innerHTML = '';

        const chips = [];
        if (receiveSearchQuery) chips.push({ key: 'search', label: `ค้นหา: ${receiveSearchQuery}` });
        if (receiveSearchSupplier) chips.push({ key: 'supplier', label: `ผู้จำหน่าย: ${receiveSearchSupplier}` });
        if (receiveSearchBranch) {
            const sel = document.getElementById('receive-filter-branch');
            const opt = sel ? Array.from(sel.options).find(o => o.value === receiveSearchBranch) : null;
            chips.push({ key: 'branch', label: `สาขา: ${opt ? opt.textContent : receiveSearchBranch}` });
        }
        if (receiveDateRange) chips.push({ key: 'date', label: `วันที่ของถึง: ${RC_DATE_LABEL[receiveDateRange] || receiveDateRange}` });

        const FILTER_INPUT = {
            search: ['search-receive-po', () => { receiveSearchQuery = ''; }],
            supplier: ['receive-filter-supplier', () => { receiveSearchSupplier = ''; }],
            branch: ['receive-filter-branch', () => { receiveSearchBranch = ''; }],
            date: ['receive-filter-date', () => { receiveDateRange = ''; }]
        };
        const clearOne = (key) => {
            const [inputId, reset] = FILTER_INPUT[key];
            reset();
            const el = document.getElementById(inputId);
            if (el) el.value = '';
        };

        chips.forEach(c => {
            const chip = document.createElement('span');
            chip.className = 'inline-flex items-center gap-1.5 pl-3.5 pr-1.5 py-1.5 rounded-xl bg-field text-ink text-sm';
            chip.innerHTML = `<span>${rcEsc(c.label)}</span>
                <button type="button" class="w-6 h-6 rounded-full flex items-center justify-center text-body-muted hover:text-ink hover:bg-surface-chip transition-colors cursor-pointer"
                    aria-label="ลบตัวกรอง ${rcEsc(c.label)}"><i class="fa-solid fa-xmark text-[10px]"></i></button>`;
            chip.querySelector('button').addEventListener('click', () => { clearOne(c.key); renderFilteredPOs(); });
            box.appendChild(chip);
        });

        // ปุ่มล้างทั้งหมดโผล่เมื่อมีตัวกรองมากกว่า 1 ตัวเท่านั้น
        if (chips.length > 1) {
            const clearAll = document.createElement('button');
            clearAll.type = 'button';
            clearAll.className = 'px-2.5 py-1 bg-state-danger/10 hover:bg-state-danger/15 text-state-danger-soft rounded-full text-xs font-medium transition-colors cursor-pointer';
            clearAll.textContent = 'ล้างทั้งหมด';
            clearAll.addEventListener('click', () => {
                Object.keys(FILTER_INPUT).forEach(clearOne);
                renderFilteredPOs();
            });
            box.appendChild(clearAll);
        }
    };

    const rcStateCard = (msg, cls = 'text-ink/50 italic') =>
        `<div class="col-span-full py-12 text-center ${cls}">${rcEsc(msg)}</div>`;

    const rcTime = (d) => {
        const dt = new Date(d);
        if (isNaN(dt)) return '';
        return dt.toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' }) + ' น.';
    };

    // ข้อมูลที่คำนวณร่วมกันระหว่างแถวตารางกับการ์ด — แยกออกมาครั้งเดียวเพื่อไม่ให้สองมุมมองเพี้ยนจากกัน
    //   เครื่อง = item_kind ไม่ใช่ 'accessory' (เอกสารเก่าไม่มีฟิลด์นี้ = เครื่อง ตามสคีมา)
    //   ความคืบหน้านับเป็นเครื่อง ถ้าใบนี้ไม่มีเครื่องเลยจึงนับอุปกรณ์เสริมเป็นชิ้นแทน
    const buildReceiveRowData = (po) => {
        const branchName = (po.branch_id && po.branch_id.name) ? po.branch_id.name : '-';
        const items = po.items || [];
        const devices = items.filter(i => i.item_kind !== 'accessory');
        const accessories = items.filter(i => i.item_kind === 'accessory');
        const sum = (arr, k) => arr.reduce((s, i) => s + (i[k] || 0), 0);
        const devOrdered = sum(devices, 'ordered_qty');
        const accOrdered = sum(accessories, 'ordered_qty');

        const base = devOrdered ? devices : accessories;
        const unit = devOrdered ? 'เครื่อง' : 'ชิ้น';
        const totalOrdered = sum(base, 'ordered_qty');
        const totalReceived = rcIsImported(po.status) ? totalOrdered : Math.min(sum(base, 'received_qty'), totalOrdered);
        const pct = totalOrdered ? Math.round((totalReceived / totalOrdered) * 100) : 0;
        const barColor = pct >= 100 ? 'bg-state-ok' : 'bg-primary';

        let arrivalDate = '—', arrivalSub = '';
        if (po.arrival_reported_at) {
            arrivalDate = rcDate(po.arrival_reported_at);
            arrivalSub = rcTime(po.arrival_reported_at);
        } else if (po.status === 'รอจัดส่ง') {
            arrivalSub = 'ยังไม่แจ้งของถึง';
        } else if (po.status === 'ยกเลิก') {
            arrivalSub = 'ยกเลิกแล้ว';
        }
        return { branchName, devOrdered, accOrdered, unit, totalOrdered, totalReceived, pct, barColor, arrivalDate, arrivalSub };
    };

    const rcQtyHtml = (d) => {
        const main = d.devOrdered ? `${d.devOrdered} เครื่อง` : `${d.accOrdered} ชิ้น`;
        const sub = d.devOrdered ? (d.accOrdered ? `+ ${d.accOrdered} ชิ้น` : 'ไม่มีอุปกรณ์เสริม') : 'อุปกรณ์เสริมล้วน';
        return `<p class="text-ink">${main}</p><p class="text-xs text-body-muted mt-1">${sub}</p>`;
    };

    const rcProgressHtml = (po, d, barW = 'w-32') => {
        const numCls = po.status === 'กำลังตรวจรับ' ? 'text-accent-ink' : (d.pct >= 100 ? 'text-ink' : 'text-body-muted');
        return `<p><span class="font-semibold ${numCls}">${d.totalReceived}</span>
                    <span class="text-xs text-body-muted">/ ${d.totalOrdered} ${escHtml(d.unit)}</span></p>
                <div class="mt-2 h-1.5 ${barW} rounded-full bg-surface-chip overflow-hidden">
                    <div class="h-full ${d.barColor} rounded-full" style="width:${d.pct}%"></div>
                </div>`;
    };

    // ปุ่มการกระทำขึ้นกับสถานะ — ใช้ร่วมกันทั้งแถวตารางและการ์ด
    //   ของถึงแล้ว -> "เริ่มตรวจรับ" / กำลังตรวจรับ -> "ตรวจรับต่อ" (งานหลักของหน้านี้)
    //   รอจัดส่ง -> "แจ้งของถึงสาขา" / ที่เหลือ -> "ดูรายละเอียด"
    //   ปุ่มหลักเป็น button-secondary-pill (ขอบเหลือง 40% ตัวอักษรเหลือง — DESIGN.md ข้อ 6) ไม่ใช่เหลืองทึบ
    //   ตารางหลายแถวที่มีปุ่มเหลืองทึบเรียงกันจะดังเกินไป — "หนึ่งไทล์ ปุ่มทึบได้ปุ่มเดียว"
    const RC_BTN_PRIMARY = 'px-5 py-2 bg-primary hover:bg-primary-pressed active:scale-95 text-on-primary font-bold rounded-pill text-sm transition-all inline-flex items-center gap-2 cursor-pointer';
    const RC_BTN_GHOST = 'px-5 py-2 bg-chip hover:bg-skeleton text-ink font-medium rounded-pill text-sm transition-colors inline-flex items-center gap-2 cursor-pointer';
    // ตรวจรับ (สแกน) ครบทุกรายการแล้ว = จำนวนที่รับของทุกรายการถึงยอดสั่ง — ใช้ตัดสินว่ายังให้ "ตรวจรับต่อ" ได้ไหม
    // ใบที่ครบแล้วงานที่เหลือคืออนุมัตินำเข้าคลัง (ขั้น 3) ไม่ใช่การสแกนเพิ่ม
    const rcIsFullyScanned = (po) => {
        const items = po.items || [];
        return items.length > 0
            && items.reduce((s, i) => s + (i.ordered_qty || 0), 0) > 0
            && items.every(i => (i.received_qty || 0) >= (i.ordered_qty || 0));
    };
    const rcActionHtml = (po) => {
        const id = rcEsc(po._id);
        if (po.status === 'รอจัดส่ง')
            return `<button type="button" class="btn-action-arrival ${RC_BTN_GHOST}" data-id="${id}">แจ้งของถึงสาขา</button>`;
        if (po.status === 'ของถึงสาขาแล้ว')
            return `<button type="button" class="btn-open-receive ${RC_BTN_PRIMARY}" data-id="${id}"><i class="fa-solid fa-barcode" aria-hidden="true"></i> เริ่มตรวจรับ</button>`;
        if (po.status === 'กำลังตรวจรับ') {
            // ใบค้างที่สแกนครบแล้วแต่ยังไม่นำเข้าสต็อก (ค้างจากระบบเดิม): กดนำเข้าได้จากแถวนี้เลย
            if (rcIsFullyScanned(po))
                return `<button type="button" class="btn-finalize-import ${RC_BTN_PRIMARY}" data-id="${id}"
                    aria-label="นำเข้าสต็อกใบสั่งซื้อ ${rcEsc(po.po_number)}"><i class="fa-solid fa-clipboard-check" aria-hidden="true"></i> นำเข้าสต็อก</button>`;
            return `<button type="button" class="btn-open-receive ${RC_BTN_PRIMARY}" data-id="${id}"><i class="fa-solid fa-barcode" aria-hidden="true"></i> ตรวจรับต่อ</button>`;
        }
        return `<button type="button" class="btn-view-po ${RC_BTN_GHOST}" data-id="${id}"
                aria-label="ดูรายละเอียดใบสั่งซื้อ ${rcEsc(po.po_number)}">ดูรายละเอียด</button>`;
    };

    const rcRowMarkup = (po) => {
        const d = buildReceiveRowData(po);
        const cancelled = po.status === 'ยกเลิก';
        const strong = cancelled ? 'text-ink-muted-48' : 'text-ink';
        // สูตรเซลล์ตาม DESIGN.md ข้อ 11.6 — รหัสเอกสารเป็นสีเหลืองเสมอ (จุดยึดสายตาของแถว)
        const actionable = po.status === 'ของถึงสาขาแล้ว' || po.status === 'กำลังตรวจรับ';
        return `
        <tr class="hover:bg-divider transition-colors">
            <td class="px-6 py-5 align-middle ${actionable ? 'border-l-[3px] border-primary' : 'border-l-[3px] border-transparent'}">
                <p class="font-mono font-semibold ${cancelled ? 'text-ink-muted-48 line-through' : 'text-accent-ink'}">${rcEsc(po.po_number)}</p>
                <p class="text-xs text-body-muted mt-1">สร้าง ${rcEsc(rcDate(po.createdAt))}</p>
            </td>
            <td class="px-6 py-5 align-middle">
                <p class="font-medium ${strong}">${rcEsc(po.supplier_name || '-')}</p>
                <p class="text-xs text-body-muted mt-1">${rcEsc(d.branchName)}</p>
            </td>
            <td class="px-6 py-5 align-middle">
                <p class="${po.arrival_reported_at ? 'text-ink' : 'text-ink-muted-48'}">${rcEsc(d.arrivalDate === '—' ? '-' : d.arrivalDate)}</p>
                ${d.arrivalSub ? `<p class="text-xs text-body-muted mt-1">${rcEsc(d.arrivalSub)}</p>` : ''}
            </td>
            <td class="px-6 py-5 align-middle">${rcQtyHtml(d)}</td>
            <td class="px-6 py-5 align-middle">${rcProgressHtml(po, d)}</td>
            <td class="px-6 py-5 align-middle">${rcStatusBadge(po.status)}</td>
            <td class="px-6 py-3 align-middle text-right">${rcActionHtml(po)}</td>
        </tr>`;
    };

    // การ์ด — โครง: หัว (เลขที่ PO / สถานะ) · ผู้จำหน่าย+สาขา · จำนวน+ความคืบหน้า · footer (วันที่ของถึง + ปุ่ม)
    const rcCardMarkup = (po) => {
        const d = buildReceiveRowData(po);
        const cancelled = po.status === 'ยกเลิก';
        return `
        <div class="bg-field rounded-2xl p-5 transition-colors hover:bg-surface-chip">
            <div class="flex items-start justify-between gap-2">
                <span class="font-mono font-semibold ${cancelled ? 'text-ink-muted-48 line-through' : 'text-accent-ink'} truncate">${rcEsc(po.po_number)}</span>
                <div class="shrink-0">${rcStatusBadge(po.status)}</div>
            </div>
            <p class="text-ink font-medium mt-3 truncate">${rcEsc(po.supplier_name || '-')}</p>
            <p class="text-xs text-body-muted mt-1 truncate">${rcEsc(d.branchName)}</p>

            <div class="mt-4 pt-4 border-t border-divider">
                <div class="min-w-0">${rcProgressHtml(po, d, 'w-full')}</div>
            </div>

            <div class="flex items-center justify-between gap-2 mt-4 pt-4 border-t border-divider">
                <span class="text-xs text-body-muted truncate">${po.arrival_reported_at
                    ? `ของถึง ${rcEsc(d.arrivalDate)}` : rcEsc(d.arrivalSub || `สร้าง ${rcDate(po.createdAt)}`)}</span>
                <div class="shrink-0">${rcActionHtml(po)}</div>
            </div>
        </div>`;
    };

    const rcBindResultHandlers = (container, filtered) => {
        if (!container) return;
        const byId = (id) => filtered.find(p => String(p._id) === String(id));
        container.querySelectorAll('.btn-action-arrival').forEach(b =>
            b.addEventListener('click', () => { const po = byId(b.dataset.id); if (po) openArrivalModal(po); }));
        container.querySelectorAll('.btn-open-receive').forEach(b =>
            b.addEventListener('click', () => {
                const po = byId(b.dataset.id);
                if (!po) return;
                // ต่ำกว่า lg (1024px): เปิด step-flow แบบแอปสำหรับมือถือ/แท็บเล็ตแนวตั้ง
                // lg ขึ้นไป: เปิดหน้า "รับสินค้าตาม PO" (#receive-po-page)
                if (window.innerWidth < 1024 && typeof openMobileReceiveFlow === 'function') {
                    openMobileReceiveFlow(po);
                } else {
                    openReceivePage(po);
                }
            }));
        container.querySelectorAll('.btn-view-po').forEach(b =>
            b.addEventListener('click', () => { const po = byId(b.dataset.id); if (po) openViewPOModal(po); }));
        container.querySelectorAll('.btn-finalize-import').forEach(bindFinalizeImportBtn);
    };

    // เวลาที่ใช้เรียง — "วันที่ของถึง": ใบที่ยังไม่แจ้งของถึงใช้วันที่สร้างแทน จะได้ไม่ตกไปท้ายสุดหมด
    const rcSortTime = (po) => new Date(
        (receiveSort === 'arrival' && po.arrival_reported_at) ? po.arrival_reported_at : po.createdAt).getTime() || 0;

    // opts.keepPage = true เฉพาะปุ่ม "โหลดเพิ่ม" — การเปลี่ยนตัวกรอง/แท็บ/การเรียงทุกแบบเริ่มหน้าแรกใหม่
    const renderFilteredPOs = (opts = {}) => {
        const tbody = document.getElementById('table-body-receive-po');
        if (!tbody) return;
        if (!opts.keepPage) receiveShown = RC_PAGE_SIZE;

        const listWrap = document.getElementById('receive-view-list-wrap');
        const cardsWrap = document.getElementById('receive-view-cards');
        const loadMore = document.getElementById('btn-receive-load-more');
        if (listWrap) listWrap.classList.toggle('hidden', receiveViewMode !== 'list');
        if (cardsWrap) cardsWrap.classList.toggle('hidden', receiveViewMode !== 'card');

        const byTab = cachedPOsData.filter(po => {
            if (currentReceiveTab === 'all') return true;
            if (currentReceiveTab === 'นำเข้าสำเร็จ') return rcIsImported(po.status);
            if (currentReceiveTab === 'รอดำเนินการ') return RC_PENDING_STATUSES.includes(po.status);
            return po.status === currentReceiveTab;
        });

        // ช่วงวันที่ของถึง: นับรวมวันนี้ ('1' = ตั้งแต่เที่ยงคืนวันนี้) — ใบที่ยังไม่แจ้งของถึงไม่ผ่านตัวกรองนี้
        let since = null;
        if (receiveDateRange) {
            since = new Date();
            since.setHours(0, 0, 0, 0);
            since.setDate(since.getDate() - (Number(receiveDateRange) - 1));
        }

        const q = receiveSearchQuery.toLowerCase();
        const filtered = byTab.filter(po => {
            if (q) {
                const poNum = (po.po_number || '').toLowerCase();
                const sup = (po.supplier_name || '').toLowerCase();
                const imeiHit = (po.items || []).some(i =>
                    (i.imeis_scanned || []).some(x => String(x).toLowerCase().includes(q)) ||
                    (i.imported_imeis || []).some(x => String(x).toLowerCase().includes(q)));
                if (!poNum.includes(q) && !sup.includes(q) && !imeiHit) return false;
            }
            if (receiveSearchSupplier && (po.supplier_name || '') !== receiveSearchSupplier) return false;
            // PO ที่ไม่มีสาขาต้องไม่ผ่านตัวกรองสาขาที่เจาะจง
            if (receiveSearchBranch) {
                const bId = po.branch_id && typeof po.branch_id === 'object' ? po.branch_id._id : po.branch_id;
                if (String(bId) !== String(receiveSearchBranch)) return false;
            }
            if (since) {
                if (!po.arrival_reported_at || new Date(po.arrival_reported_at) < since) return false;
            }
            return true;
        }).sort((a, b) => rcSortTime(b) - rcSortTime(a));

        renderReceiveChips();

        const visible = filtered.slice(0, receiveShown);
        const countDisplay = document.getElementById('receive-po-total-count');
        if (countDisplay) {
            countDisplay.textContent = filtered.length
                ? `แสดง 1–${visible.length} จาก ${filtered.length} ใบ`
                : (byTab.length ? 'ไม่พบใบที่ตรงกับตัวกรอง' : '');
        }

        if (loadMore) {
            const rest = filtered.length - visible.length;
            loadMore.classList.toggle('hidden', rest <= 0);
            loadMore.textContent = `โหลดเพิ่มอีก ${Math.min(rest, RC_PAGE_SIZE)} ใบ`;
        }

        if (!filtered.length) {
            const emptyMsg = byTab.length
                ? 'ไม่พบใบสั่งซื้อที่ตรงกับตัวกรอง ลองล้างตัวกรองหรือเปลี่ยนคำค้นหา'
                : (currentReceiveTab === 'ของถึงสาขาแล้ว'
                    ? 'ยังไม่มีใบที่ของถึงสาขา เมื่อของมาถึงให้แจ้งที่เมนู "แจ้งของถึงสาขา" ใบนั้นจะขึ้นที่นี่'
                    : (currentReceiveTab === 'กำลังตรวจรับ'
                        ? 'ไม่มีใบค้างรอนำเข้าสต็อก'
                        : 'ไม่มีใบสั่งซื้อในสถานะนี้'));
            tbody.innerHTML = rcStateRow(emptyMsg);
            if (cardsWrap) cardsWrap.innerHTML = rcStateCard(emptyMsg);
            return;
        }

        if (receiveViewMode === 'card') {
            cardsWrap.innerHTML = visible.map(rcCardMarkup).join('');
            rcBindResultHandlers(cardsWrap, visible);
        } else {
            tbody.innerHTML = visible.map(rcRowMarkup).join('');
            rcBindResultHandlers(tbody, visible);
        }
    };

    // ตัวเลือกผู้จำหน่ายสร้างจากข้อมูล PO ที่โหลดมา (ไม่มี master ผู้จำหน่ายผูกกับ PO — เก็บเป็นชื่อ)
    const rcFillSupplierOptions = () => {
        const sel = document.getElementById('receive-filter-supplier');
        if (!sel) return;
        const names = [...new Set(cachedPOsData.map(po => po.supplier_name).filter(Boolean))]
            .sort((a, b) => a.localeCompare(b, 'th'));
        if (receiveSearchSupplier && !names.includes(receiveSearchSupplier)) receiveSearchSupplier = '';
        sel.innerHTML = '<option value="">ผู้จำหน่าย: ทั้งหมด</option>' +
            names.map(n => `<option value="${rcEsc(n)}">${rcEsc(n)}</option>`).join('');
        sel.value = receiveSearchSupplier;
    };

    const loadPOs = async () => {
        const tbody = document.getElementById('table-body-receive-po');
        if (!tbody) return;
        rcSkeleton();

        const failed = (msg) => {
            cachedPOsData = [];
            tbody.innerHTML = rcStateRow(msg, 'text-state-danger-soft');
            const cardsWrap = document.getElementById('receive-view-cards');
            if (cardsWrap) cardsWrap.innerHTML = rcStateCard(msg, 'text-state-danger-soft');
            const c = document.getElementById('receive-po-total-count');
            if (c) c.textContent = '';
        };

        try {
            const res = await authFetch(`${API_BASE_URL}/purchase-orders`);
            const json = await res.json();
            if (json.success) {
                cachedPOsData = json.data || [];

                // ตัวเลขบนการ์ดสถานะ นับจากข้อมูลทั้งชุด ไม่ขึ้นกับช่องค้นหา/ตัวกรอง
                const counts = {
                    'all': cachedPOsData.length,
                    'รอดำเนินการ': cachedPOsData.filter(po => RC_PENDING_STATUSES.includes(po.status)).length,
                    'รอจัดส่ง': cachedPOsData.filter(po => po.status === 'รอจัดส่ง').length,
                    'ของถึงสาขาแล้ว': cachedPOsData.filter(po => po.status === 'ของถึงสาขาแล้ว').length,
                    'กำลังตรวจรับ': cachedPOsData.filter(po => po.status === 'กำลังตรวจรับ').length,
                    'นำเข้าสำเร็จ': cachedPOsData.filter(po => rcIsImported(po.status)).length,
                    'ยกเลิก': cachedPOsData.filter(po => po.status === 'ยกเลิก').length
                };
                // เขียนจำนวนลงป้ายตัวเลือกของ dropdown สถานะ เช่น "สถานะ: ของถึงสาขาแล้ว (2)"
                const statusSel = document.getElementById('receive-filter-status');
                if (statusSel) Array.from(statusSel.options).forEach(opt => {
                    const n = counts[opt.value] || 0;
                    opt.textContent = `สถานะ: ${opt.value === 'all' ? 'ทั้งหมด' : opt.value} (${n.toLocaleString('th-TH')})`;
                });

                // ป้ายตัวเลขบนแท็บ "นำเข้าใบสั่งซื้อ (PO)" = จำนวนใบที่รอดำเนินการ
                const tabBadge = document.getElementById('po-approve-pending-count');
                if (tabBadge) {
                    tabBadge.textContent = counts['รอดำเนินการ'];
                    tabBadge.classList.toggle('hidden', counts['รอดำเนินการ'] === 0);
                }

                const upd = document.getElementById('receive-last-updated');
                if (upd) upd.textContent = `อัปเดตล่าสุด ${rcTime(new Date())}`;

                rcFillSupplierOptions();
                renderFilteredPOs();
            } else {
                failed(json.message || 'ดึงข้อมูลใบสั่งซื้อไม่สำเร็จ');
            }
        } catch (e) {
            console.error(e);
            failed('เชื่อมต่อบริการล้มเหลว');
        }
    };

    // ==========================================
    // โมดัล "ยืนยันสินค้าถึงสาขาและบันทึก IMEI" — ตามแนวแบบ Figma "Desktop - 48/49"
    //   - ช่องสแกนช่องเดียว: IMEI ถูกจัดเข้าแถวรุ่นที่ยังไม่ครบให้อัตโนมัติ (หลายรุ่นยังไม่ครบ = ให้พนักงานเลือกเอง ผ่าน rcChooseRow)
    //     วางหลายบรรทัดพร้อมกันได้ (เช่น ก็อปจากใบส่งของ)
    //   - IMEI ที่นำเข้าสต็อกแล้วแสดงเป็นแถวล็อก ลบไม่ได้ (เซิร์ฟเวอร์ตรวจซ้ำอีกชั้น)
    //   - อุปกรณ์เสริม: ระบุจำนวนที่ส่งมาเพิ่มรอบนี้ด้วยปุ่ม −/+ (0..ค้างส่ง)
    //   - ส่ง POST /po/:id/report-arrival ด้วย received_items รูปแบบเดิมทุกประการ
    // ==========================================
    let arrDirty = false; // มีการสแกน/แก้ไขที่ยังไม่ได้กดยืนยัน — ถามก่อนปิดโมดัล

    const ARR_TH = 'px-5 py-3 text-[15px] font-semibold text-white whitespace-nowrap';
    const ARR_TD = 'px-5 py-4 align-top text-sm text-white';

    const arrImeiLine = (val, locked) => locked ? `
        <div class="imei-tag flex items-center gap-2 leading-[20px] text-body-muted" data-locked="true">
            <span class="imei-tag-text font-mono text-[13px]">${rcEsc(val)}</span>
            <i class="fa-solid fa-lock text-[10px]" title="นำเข้าสต็อกแล้ว แก้ไขไม่ได้" aria-label="นำเข้าสต็อกแล้ว"></i>
        </div>` : `
        <div class="imei-tag flex items-center gap-2 leading-[20px]">
            <span class="imei-tag-text font-mono text-[13px]">${rcEsc(val)}</span>
            <button type="button" class="btn-remove-imei text-state-danger-soft hover:opacity-70 transition-opacity leading-none cursor-pointer"
                aria-label="ลบ IMEI ${rcEsc(val)}" title="ลบ IMEI">
                <i class="fa-regular fa-trash-can text-[11px]"></i>
            </button>
        </div>`;

    const arrRowCount = (row) => row.querySelectorAll('.imei-tag').length;
    const arrRows = () => Array.from(document.querySelectorAll('#arrival-po-items .po-arrival-row'));

    const arrRecalc = (row) => {
        if (row.dataset.trackImei === 'true') {
            const count = arrRowCount(row);
            const target = Number(row.dataset.orderedQty);
            const num = row.querySelector('.arr-count');
            if (num) {
                num.textContent = count;
                num.classList.toggle('text-accent-ink', count < target);
                num.classList.toggle('text-state-ok', count >= target);
            }
            const bar = row.querySelector('.arr-bar');
            if (bar) {
                bar.style.width = `${target ? Math.min(100, Math.round(count / target * 100)) : 0}%`;
                bar.classList.toggle('bg-primary', count < target);
                bar.classList.toggle('bg-state-ok', count >= target);
            }
            const slot = row.querySelector('.arr-imei-pending');
            if (slot) {
                slot.textContent = count === 0 ? `รอสแกน ${target} เครื่อง` : `รอสแกนอีก ${target - count} เครื่อง`;
                slot.style.display = count >= target ? 'none' : ''; // inline-block ชนะ .hidden ใน tailwind.css จึงสลับที่ style ตรงๆ
            }
            // แถวที่ยังไม่ครบ พื้นเหลืองจาง — ให้เห็นว่าเหลือรุ่นไหนต้องสแกน
            row.classList.toggle('bg-primary/[0.04]', count < target);
        } else {
            const input = row.querySelector('.po-arrival-accessory-qty');
            if (input) {
                const q = Number(input.value) || 0;
                const max = Number(input.max) || 0;
                const minus = row.querySelector('.arr-qty-minus');
                const plus = row.querySelector('.arr-qty-plus');
                if (minus) minus.disabled = q <= 0;
                if (plus) plus.disabled = q >= max;
            }
        }
        arrUpdateSummary();
    };

    const arrUpdateSummary = () => {
        let target = 0, scanned = 0, fresh = 0, pieces = 0, pieceRows = 0;
        arrRows().forEach(row => {
            if (row.dataset.trackImei === 'true') {
                target += Number(row.dataset.orderedQty);
                scanned += arrRowCount(row);
                fresh += row.querySelectorAll('.imei-tag[data-new="true"]').length;
            } else {
                const input = row.querySelector('.po-arrival-accessory-qty');
                const q = input ? (Number(input.value) || 0) : 0;
                pieces += q;
                if (q > 0) pieceRows++;
            }
        });
        const remaining = Math.max(0, target - scanned);
        const set = (id, text) => { const el = document.getElementById(id); if (el) el.textContent = text; };
        set('arr-stat-target', target.toLocaleString('th-TH'));
        set('arr-stat-scanned', scanned.toLocaleString('th-TH'));
        set('arr-stat-scanned-of', `/ ${target.toLocaleString('th-TH')} เครื่อง`);
        set('arr-stat-remaining', remaining.toLocaleString('th-TH'));
        set('arr-stat-pieces', pieces.toLocaleString('th-TH'));
        set('arr-stat-pieces-sub', `ชิ้น · ${pieceRows} รายการ`);

        const parts = [];
        if (target) parts.push(`สแกนใหม่ ${fresh.toLocaleString('th-TH')} เครื่อง`);
        if (document.querySelector('#arrival-po-items .po-arrival-row[data-track-imei="false"]')) parts.push(`อุปกรณ์เสริม ${pieces.toLocaleString('th-TH')} ชิ้น`);
        set('arrival-sum-line', `แจ้งถึงสาขาในรอบนี้ · ${parts.join(' · ') || '-'}`);

        const warn = document.getElementById('arrival-remaining-warn');
        if (warn) {
            warn.classList.toggle('hidden', remaining === 0 || scanned === 0);
            warn.textContent = `ยังไม่ได้สแกนอีก ${remaining} เครื่อง — ยืนยันได้ ส่วนที่เหลือแจ้งรอบถัดไป`;
        }
    };

    const arrShowLastScan = (row, val) => {
        const box = document.getElementById('arrival-last-scan');
        if (!box) return;
        const detail = [row.dataset.productName, row.dataset.capacity, row.dataset.color].filter(Boolean).map(rcEsc).join(' · ');
        box.innerHTML = `
            <span class="w-2 h-2 rounded-full bg-primary"></span>
            <span class="font-semibold text-accent-ink">สแกนล่าสุด</span>
            <span class="font-mono font-semibold text-ink">${rcEsc(val)}</span>
            <span class="text-body-muted">→ ${escHtml(detail)} (${arrRowCount(row)}/${row.dataset.orderedQty})</span>`;
        box.classList.remove('hidden');
    };

    // ตรวจว่า IMEI มีในคลังแล้วหรือยัง — ใช้แคชร่วมของ script.js (duplicateImeisDb/checkedImeis)
    // ยิงพร้อมกันทุกตัว ไม่รอทีละตัว (วาง 20 บรรทัด = 1 รอบ ไม่ใช่ 20 รอบ)
    const arrCheckExisting = async (vals) => {
        const exists = new Set(vals.filter(v => duplicateImeisDb.has(v)));
        const toCheck = vals.filter(v => !exists.has(v) && !checkedImeis.has(v));
        await Promise.all(toCheck.map(async (val) => {
            try {
                const res = await authFetch(`${API_BASE_URL}/products/check-existence?code=${encodeURIComponent(val)}`);
                const data = await res.json();
                if (data.success && data.exists) { duplicateImeisDb.add(val); exists.add(val); }
                else if (data.success) checkedImeis.add(val);
            } catch (err) {
                console.error('Error checking code existence:', err); // เซิร์ฟเวอร์ตรวจซ้ำอีกชั้นตอนบันทึก
            }
        }));
        return exists;
    };

    const arrHandleScan = async (scanInput) => {
        const vals = [...new Set(scanInput.value.split(/[\s,]+/).map(x => x.trim().toUpperCase()).filter(Boolean))];
        if (!vals.length) { scanInput.focus(); return; }
        scanInput.value = '';

        const rows = arrRows().filter(r => r.dataset.trackImei === 'true');
        if (!rows.length) {
            showToast('ใบสั่งซื้อนี้ไม่มีรายการที่ต้องบันทึก IMEI', 'warning');
            return;
        }
        const inList = new Set(rows.flatMap(r => Array.from(r.querySelectorAll('.imei-tag-text')).map(t => t.textContent.trim())));
        const fresh = vals.filter(v => {
            if (inList.has(v)) { showToast(`IMEI ${v} อยู่ในรายการแล้ว`, 'warning'); return false; }
            return true;
        });
        if (!fresh.length) return;

        scanInput.disabled = true;
        const exists = await arrCheckExisting(fresh);
        scanInput.disabled = false;

        for (const val of fresh) {
            if (exists.has(val)) {
                showToast(`⚠️ หมายเลข IMEI (${val}) มีอยู่ในคลังสินค้าแล้ว`, 'error');
                continue;
            }
            const candidates = rows.filter(r => arrRowCount(r) < Number(r.dataset.orderedQty));
            if (!candidates.length) {
                showToast('สแกน IMEI ครบตามจำนวนสั่งซื้อทุกรายการแล้ว', 'warning');
                break;
            }
            // เลือกแถวต้องรอพนักงานตอบ จึงต้องทำทีละตัวตามลำดับ
            const target = candidates.length === 1 ? candidates[0] : await rcChooseRow(candidates, val);
            if (!target) continue;
            target.querySelector('.arr-imei-list').insertAdjacentHTML('beforeend', arrImeiLine(val, false));
            target.querySelector('.arr-imei-list .imei-tag:last-child').dataset.new = 'true';
            arrDirty = true;
            arrRecalc(target);
            arrShowLastScan(target, val);
        }
        scanInput.focus();
    };

    const arrTableCard = (title, sub, cols, bodyId) => `
        <div class="bg-[#1F1F22] border border-line rounded-xl overflow-hidden">
            <div class="flex flex-wrap items-baseline gap-x-2.5 gap-y-1 px-5 pt-4 pb-3">
                <h4 class="text-base font-semibold text-white">${escHtml(title)}</h4>
                <span class="text-[13px] text-white/70">${sub}</span>
            </div>
            <div class="overflow-x-auto" tabindex="0">
                <table class="w-full min-w-[720px] text-left border-collapse">
                    <thead class="bg-panel/40">
                        <tr>${cols.map(([label, cls]) => `<th class="${ARR_TH} ${cls || ''}">${escHtml(label)}</th>`).join('')}</tr>
                    </thead>
                    <tbody id="${bodyId}" class="divide-y divide-divider"></tbody>
                </table>
            </div>
        </div>`;

    const closeArrivalModal = (force = false) => {
        const close = () => {
            arrDirty = false;
            const modal = document.getElementById('modal-po-arrival');
            modal.classList.add('opacity-0', 'pointer-events-none');
            setTimeout(() => modal.classList.add('hidden'), 300);
        };
        if (force || !arrDirty) { close(); return; }
        showConfirm('ปิดหน้าต่างนี้?', 'IMEI ที่สแกนและจำนวนที่ระบุไว้ ซึ่งยังไม่ได้กดยืนยัน จะหายไป', close, 'ปิดหน้าต่าง');
    };

    const openArrivalModal = (po) => {
        arrDirty = false;
        document.getElementById('arrival-po-number').textContent = po.po_number;

        const isEditMode = po.status === 'ของถึงสาขาแล้ว' || po.status === 'กำลังตรวจรับ';
        const titlePrefix = document.getElementById('arrival-title-prefix');
        const modalIcon = document.getElementById('arrival-modal-icon');
        const bannerTitle = document.getElementById('arrival-banner-title');
        const bannerDesc = document.getElementById('arrival-banner-desc');
        const btnSubmit = document.getElementById('btn-submit-po-arrival');
        const submitLabel = isEditMode ? 'บันทึกการแก้ไขข้อมูล' : 'ยืนยันรายการและแจ้งของถึงสาขา';

        if (titlePrefix) titlePrefix.textContent = isEditMode ? 'แก้ไขข้อมูลสินค้าถึงสาขาและ IMEI' : 'ยืนยันสินค้าถึงสาขาและบันทึก IMEI';
        if (modalIcon) modalIcon.className = `fa-solid ${isEditMode ? 'fa-pen-to-square' : 'fa-truck-ramp-box'} text-accent-ink`;
        if (bannerTitle) bannerTitle.textContent = isEditMode ? 'โหมดแก้ไขข้อมูลการรับสินค้า' : 'คำแนะนำสำหรับพนักงานขาย';
        if (bannerDesc) bannerDesc.textContent = isEditMode
            ? 'แก้ไข IMEI และจำนวนที่ได้รับของใบสั่งซื้อนี้ได้ ยกเว้นเครื่องที่นำเข้าสต็อกแล้ว (มีไอคอนกุญแจ)'
            : 'ตรวจสินค้าที่ส่งมาถึงสาขา สแกน IMEI ให้ครบทุกเครื่อง และระบุจำนวนอุปกรณ์เสริมที่ได้รับในรอบนี้';
        if (btnSubmit) { btnSubmit.disabled = false; btnSubmit.textContent = submitLabel; }

        const meta = document.getElementById('arrival-po-meta');
        if (meta) {
            const branchName = po.branch_id && typeof po.branch_id === 'object' ? po.branch_id.name : '-';
            const parts = [`ผู้จำหน่าย ${rcEsc(po.supplier_name || '-')}`, `ปลายทาง ${rcEsc(branchName || '-')}`];
            if (po.createdAt) parts.push(`สั่งซื้อ ${rcEsc(rcDate(po.createdAt))}`);
            meta.innerHTML = parts.join('<span class="mx-2 text-ink-muted-48">·</span>');
        }

        const scanInput = document.getElementById('arrival-scan-input');
        const lastScan = document.getElementById('arrival-last-scan');
        if (scanInput) scanInput.value = '';
        if (lastScan) { lastScan.classList.add('hidden'); lastScan.innerHTML = ''; }

        const container = document.getElementById('arrival-po-items');
        container.innerHTML = '';

        const items = po.items || [];
        const imeiItems = items.filter(item => item.track_imei);
        const qtyItems = items.filter(item => !item.track_imei);

        // ไม่มีเครื่องที่ต้องบันทึก IMEI -> ซ่อนช่องสแกนและการ์ดนับเครื่อง / ไม่มีอุปกรณ์เสริม -> ซ่อนการ์ดอุปกรณ์เสริม
        document.getElementById('arrival-scan-card').classList.toggle('hidden', !imeiItems.length);
        document.querySelectorAll('#modal-po-arrival [data-arr-dev]').forEach(el => el.classList.toggle('hidden', !imeiItems.length));
        document.querySelectorAll('#modal-po-arrival [data-arr-acc]').forEach(el => el.classList.toggle('hidden', !qtyItems.length));
        const models = document.getElementById('arr-stat-models');
        if (models) models.textContent = `เครื่อง · ${imeiItems.length} รุ่น`;

        const baseRow = (item) => {
            const row = document.createElement('tr');
            row.className = 'po-arrival-row transition-colors';
            row.dataset.itemId = item._id;
            row.dataset.trackImei = item.track_imei ? 'true' : 'false';
            row.dataset.productName = item.product_name || '';
            row.dataset.orderedQty = item.ordered_qty;
            row.dataset.pendingQty = item.ordered_qty; // ให้ rcChooseRow แสดง "x / ยอดสั่ง"
            row.dataset.color = item.color || '';
            row.dataset.capacity = item.capacity || '';
            return row;
        };

        // ---------- ตารางรายการเครื่อง (บันทึก IMEI) ----------
        if (imeiItems.length) {
            container.insertAdjacentHTML('beforeend', arrTableCard('รายการเครื่อง',
                `${imeiItems.length} รุ่น · สแกน IMEI ทีละเครื่อง`,
                [['สี', 'w-14'], ['ชื่อสินค้า'], ['ความจุ'], ['IMEI ที่สแกน'], ['สแกนแล้ว / สั่ง']],
                'arr-imei-body'));
            const tbody = container.querySelector('#arr-imei-body');

            imeiItems.forEach(item => {
                const row = baseRow(item);
                const importedList = Array.isArray(item.imported_imeis) ? item.imported_imeis : [];
                const scannedList = (Array.isArray(item.imeis_scanned) ? item.imeis_scanned : []).filter(Boolean);
                // IMEI ที่นำเข้าแล้วอาจไม่อยู่ใน imeis_scanned (ข้อมูลเก่า) — รวมไว้หน้าสุดเสมอ ไม่งั้นส่งไปแล้วจะถูกมองว่าลบทิ้ง
                const lockedList = importedList.filter(Boolean);
                const editableList = scannedList.filter(v => !lockedList.includes(v));

                row.innerHTML = `
                    <td class="${ARR_TD}">${rcColorDot(item.color)}</td>
                    <td class="${ARR_TD}">
                        <p class="font-semibold">${rcEsc(item.product_name)}</p>
                        ${item.color ? `<p class="text-xs text-body-muted mt-0.5">${rcEsc(item.color)}</p>` : ''}
                        ${rcCondModelTag(item)}
                    </td>
                    <td class="${ARR_TD} font-medium">${rcEsc(item.capacity || '-')}</td>
                    <td class="${ARR_TD}">
                        <div class="arr-imei-list space-y-0.5">${lockedList.map(v => arrImeiLine(v, true)).join('')}${editableList.map(v => arrImeiLine(v, false)).join('')}</div>
                        <span class="arr-imei-pending inline-block mt-1.5 px-2.5 py-0.5 rounded-xs border border-dashed border-ink-muted-48 text-xs font-medium text-body-muted"></span>
                        ${lockedList.length ? `<p class="text-xs text-body-muted mt-1.5"><i class="fa-solid fa-lock text-[10px] mr-1"></i>นำเข้าสต็อกแล้ว ${lockedList.length} เครื่อง</p>` : ''}
                    </td>
                    <td class="${ARR_TD}">
                        <p><span class="arr-count font-bold text-[15px]"></span>
                            <span class="text-xs text-body-muted">/ ${Number(item.ordered_qty)} เครื่อง</span></p>
                        <div class="mt-1.5 h-1 w-24 rounded-full bg-surface-chip overflow-hidden"><div class="arr-bar h-full rounded-full" style="width:0%"></div></div>
                    </td>`;
                tbody.appendChild(row);

                row.querySelector('.arr-imei-list').addEventListener('click', (e) => {
                    const btn = e.target.closest('.btn-remove-imei');
                    if (!btn) return;
                    btn.closest('.imei-tag').remove();
                    arrDirty = true;
                    arrRecalc(row);
                });
            });
        }

        // ---------- ตารางรายการอุปกรณ์เสริม (นับจำนวน) ----------
        if (qtyItems.length) {
            container.insertAdjacentHTML('beforeend', arrTableCard('รายการอุปกรณ์เสริม',
                'นับจำนวน ไม่ต้องสแกน IMEI',
                [['รหัสสินค้า'], ['ชื่อสินค้า'], ['รับแล้ว / สั่ง'], ['ส่งมาเพิ่มรอบนี้']],
                'arr-qty-body'));
            const tbody = container.querySelector('#arr-qty-body');

            qtyItems.forEach(item => {
                const row = baseRow(item);
                const importedQty = item.imported_qty || 0;
                const remainingQty = item.ordered_qty - importedQty;
                const unit = rcEsc(item.unit || 'ชิ้น');

                row.innerHTML = `
                    <td class="${ARR_TD}"><span class="font-mono font-semibold text-[13px] text-accent-ink">${rcEsc(item.product_code || '-')}</span></td>
                    <td class="${ARR_TD} font-medium">${rcEsc(item.product_name)}</td>
                    <td class="${ARR_TD}"><span class="font-bold">${importedQty}</span> <span class="text-xs text-body-muted">/ ${item.ordered_qty} ${escHtml(unit)}</span></td>
                    <td class="${ARR_TD}">
                        ${remainingQty > 0 ? `
                        <div class="flex items-center gap-2">
                            <div class="inline-flex items-center rounded-sm bg-surface-chip">
                                <button type="button" class="arr-qty-minus w-8 h-8 text-accent-ink font-bold disabled:text-ink-muted-48 disabled:cursor-not-allowed cursor-pointer"
                                    aria-label="ลดจำนวน ${rcEsc(item.product_name)}"><i class="fa-solid fa-minus text-xs"></i></button>
                                <input type="number" min="0" max="${remainingQty}" step="1" value="0" inputmode="numeric" onfocus="this.select()"
                                    class="po-arrival-accessory-qty w-12 h-8 bg-transparent text-center text-ink text-[13px] font-semibold focus:outline-none focus:ring-2 focus:ring-accent-ink rounded-xs [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                                    aria-label="จำนวนที่ส่งมาเพิ่มรอบนี้ ${rcEsc(item.product_name)}">
                                <button type="button" class="arr-qty-plus w-8 h-8 text-accent-ink font-bold disabled:text-ink-muted-48 disabled:cursor-not-allowed cursor-pointer"
                                    aria-label="เพิ่มจำนวน ${rcEsc(item.product_name)}"><i class="fa-solid fa-plus text-xs"></i></button>
                            </div>
                            <span class="text-xs text-body-muted">ค้างส่ง ${remainingQty} ${escHtml(unit)}</span>
                        </div>` : `
                        <span class="inline-flex items-center gap-1.5 text-xs font-semibold text-state-ok">
                            <i class="fa-solid fa-circle-check"></i> ได้รับครบแล้ว</span>`}
                    </td>`;
                tbody.appendChild(row);

                const qtyInput = row.querySelector('.po-arrival-accessory-qty');
                if (!qtyInput) return;
                const setQty = (n) => {
                    const q = Math.max(0, Math.min(remainingQty, Math.floor(Number(n) || 0)));
                    if (q !== Number(qtyInput.value)) arrDirty = true;
                    qtyInput.value = q;
                    arrRecalc(row);
                };
                row.querySelector('.arr-qty-minus').addEventListener('click', () => setQty(Number(qtyInput.value) - 1));
                row.querySelector('.arr-qty-plus').addEventListener('click', () => setQty(Number(qtyInput.value) + 1));
                qtyInput.addEventListener('change', () => { arrDirty = true; setQty(qtyInput.value); });
            });
        }

        arrRows().forEach(arrRecalc);
        arrUpdateSummary();

        // เปิดใช้งาน Modal
        const modal = document.getElementById('modal-po-arrival');
        modal.classList.remove('hidden');
        void modal.offsetWidth; // Force reflow
        modal.classList.remove('opacity-0', 'pointer-events-none');
        if (scanInput && imeiItems.length) setTimeout(() => scanInput.focus(), 50);

        // ตั้งค่าปุ่มตกลงแจ้งของถึงร้าน
        btnSubmit.onclick = async () => {
            const rows = document.querySelectorAll('.po-arrival-row');
            const received_items = {};
            let totalNewReceived = 0;

            for (let row of rows) {
                const itemId = row.dataset.itemId;
                const trackImei = row.dataset.trackImei === 'true';
                const productName = row.dataset.productName;
                const orderedQty = Number(row.dataset.orderedQty);

                const dbItem = po.items.find(i => i._id === itemId);
                const importedImeis = dbItem ? (dbItem.imported_imeis || []) : [];
                const importedQty = dbItem ? (dbItem.imported_qty || 0) : 0;

                if (trackImei) {
                    const imeis = Array.from(row.querySelectorAll('.imei-tag-text')).map(t => t.textContent.trim().toUpperCase()).filter(Boolean);

                    if (imeis.length > orderedQty) {
                        showToast(`จำนวน IMEI สำหรับ ${productName} เกินจำนวนสั่งซื้อ (${orderedQty})`, 'error');
                        return;
                    }

                    const uniqueImeis = [...new Set(imeis)];
                    if (uniqueImeis.length !== imeis.length) {
                        showToast(`มีหมายเลข IMEI ซ้ำกันในรายการสินค้า ${productName}`, 'error');
                        return;
                    }

                    // ป้องกันการลบหรือแก้ไข IMEI เดิมที่นำเข้าคลังไปแล้ว
                    const modifiedImported = importedImeis.some(imei => !imeis.includes(imei));
                    if (modifiedImported) {
                        showToast(`ไม่อนุญาตให้แก้ไขหรือลบหมายเลข IMEI ที่นำเข้าสต็อกแล้วในสินค้า ${productName}`, 'error');
                        return;
                    }

                    const newImeisCount = imeis.length - importedImeis.length;
                    if (newImeisCount > 0) {
                        totalNewReceived += newImeisCount;
                    }

                    received_items[itemId] = { imeis };
                } else {
                    const inputQty = row.querySelector('.po-arrival-accessory-qty');
                    // บังคับกรอกจำนวน (ช่องว่าง = ยังไม่ได้กรอก)
                    if (inputQty && inputQty.value.trim() === '') {
                        showToast(`กรุณากรอกจำนวนที่ส่งมาเพิ่มรอบนี้ของ ${productName} (ถ้าไม่มีให้ใส่ 0)`, 'error');
                        inputQty.focus();
                        return;
                    }
                    const qtyThisRound = inputQty ? Number(inputQty.value) : 0;

                    if (!Number.isInteger(qtyThisRound)) {
                        showToast(`จำนวนที่รับสำหรับ ${productName} ต้องเป็นจำนวนเต็ม`, 'error');
                        inputQty.focus();
                        return;
                    }

                    if (qtyThisRound < 0) {
                        showToast(`จำนวนที่รับสำหรับ ${productName} ต้องไม่ต่ำกว่า 0`, 'error');
                        return;
                    }

                    const remaining = orderedQty - importedQty;
                    if (qtyThisRound > remaining) {
                        showToast(`จำนวนรับเพิ่มสำหรับ ${productName} เกินกว่าจำนวนค้างส่ง (ค้างส่ง: ${remaining} ชิ้น)`, 'error');
                        return;
                    }

                    if (qtyThisRound > 0) {
                        totalNewReceived += qtyThisRound;
                    }

                    received_items[itemId] = { qty: importedQty + qtyThisRound };
                }
            }

            if (totalNewReceived === 0) {
                showToast('กรุณาระบุสินค้าหรือ IMEI ที่ได้รับเพิ่มอย่างน้อย 1 รายการก่อนกดยืนยัน', 'warning');
                return;
            }

            const branchName = po.branch_id ? (typeof po.branch_id === 'object' ? po.branch_id.name : po.branch_id) : '-';

            // สร้าง HTML สำหรับแสดงข้อมูลให้พนักงานตรวจสอบก่อนยืนยันจริง (เวอร์ชันขนาดใหญ่/อ่านง่ายชัดเจน)
            let confirmHtml = `
                <div class="elev-card text-left bg-surface-tile-3 rounded-2xl p-5 space-y-5 max-h-[350px] overflow-y-auto mb-2 text-base mt-3 scrollbar-thin">
                    <!-- PO Details Summary -->
                    <div class="space-y-2.5 border-b border-hairline pb-4 text-sm">
                        <div class="flex justify-between items-center">
                            <span class="text-body-muted font-medium">เลขที่ PO:</span>
                            <span class="font-mono font-bold text-ink text-base">${po.po_number}</span>
                        </div>
                        <div class="flex justify-between items-center">
                            <span class="text-body-muted font-medium">คู่ค้า / Supplier:</span>
                            <span class="text-ink font-bold text-sm">${escHtml(po.supplier_name) || '-'}</span>
                        </div>
                        <div class="flex justify-between items-center">
                            <span class="text-body-muted font-medium">สาขา:</span>
                            <span class="text-ink font-bold text-sm">${escHtml(branchName)}</span>
                        </div>
                    </div>
                    
                    <!-- Items List -->
                    <div class="space-y-4">
                        <span class="text-body-muted font-bold text-xs uppercase tracking-wider block">รายการที่จะแจ้งของถึงสาขาในรอบนี้:</span>
            `;

            po.items.forEach(item => {
                const receivedInfo = received_items[item._id];
                const importedList = Array.isArray(item.imported_imeis) ? item.imported_imeis : [];
                const importedQty = item.imported_qty || 0;

                if (item.track_imei && receivedInfo && receivedInfo.imeis) {
                    const newImeisThisRound = receivedInfo.imeis.filter(imei => !importedList.includes(imei));
                    if (newImeisThisRound.length > 0) {
                        confirmHtml += `
                            <div class="border-b border-hairline pb-3.5 last:border-0 last:pb-0 space-y-2">
                                <div class="flex justify-between items-start">
                                    <span class="font-bold text-ink text-sm flex items-center gap-2">
                                        <i class="fa-solid fa-mobile-screen text-ink text-xs"></i> ${escHtml(item.product_name)}
                                    </span>
                                    <span class="elev-chip text-xs bg-surface-chip text-ink px-2.5 py-0.5 rounded-full font-bold font-mono">
                                        ส่งมาเพิ่ม ${newImeisThisRound.length} เครื่อง (รวมรับแล้ว ${receivedInfo.imeis.length}/${item.ordered_qty})
                                    </span>
                                </div>
                                <!-- IMEI Pills -->
                                <div class="flex flex-wrap gap-1.5 mt-2">
                                    ${newImeisThisRound.map(imei => `
                                        <span class="elev-chip px-2.5 py-1 bg-surface-chip text-body-muted rounded-lg font-mono text-xs tracking-wider font-semibold">${escHtml(imei)}</span>
                                    `).join('')}
                                </div>
                            </div>
                        `;
                    }
                } else if (receivedInfo) {
                    const newQtyThisRound = receivedInfo.qty - importedQty;
                    if (newQtyThisRound > 0) {
                        confirmHtml += `
                            <div class="border-b border-hairline pb-3.5 last:border-0 last:pb-0 flex justify-between items-center">
                                <span class="font-bold text-ink text-sm flex items-center gap-2">
                                    <i class="fa-solid fa-plug text-ink text-xs"></i> ${escHtml(item.product_name)}
                                </span>
                                <span class="elev-chip text-xs bg-surface-chip text-ink px-2.5 py-0.5 rounded-full font-bold font-mono">
                                    ส่งมาเพิ่ม ${newQtyThisRound} ชิ้น (รวมรับแล้ว ${receivedInfo.qty}/${item.ordered_qty})
                                </span>
                            </div>
                        `;
                    }
                }
            });

            confirmHtml += `
                    </div>
                </div>
                <p class="text-xs text-body-muted text-center mt-3">โปรดตรวจสอบรายละเอียดข้อมูลด้านบนอีกครั้งเพื่อความถูกต้องก่อนกดยืนยัน</p>
            `;

            showConfirm(
                isEditMode ? 'ยืนยันบันทึกการแก้ไขข้อมูล' : 'ยืนยันแจ้งสินค้าถึงสาขา',
                confirmHtml,
                async () => {
                    try {
                        btnSubmit.disabled = true;
                        btnSubmit.innerHTML = '<i class="fa-solid fa-spinner fa-spin mr-2"></i>กำลังบันทึกข้อมูล...';

                        const res = await authFetch(`${API_BASE_URL}/po/${po._id}/report-arrival`, {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ received_items })
                        });

                        const json = await res.json();
                        if (json.success) {
                            showToast(isEditMode ? 'แก้ไขข้อมูลการรับสินค้าสำเร็จเรียบร้อยแล้ว!' : 'แจ้งสถานะสินค้าถึงสาขาและบันทึก IMEI สำเร็จเรียบร้อยแล้ว!', 'success');
                            closeArrivalModal(true);
                            if (typeof loadArrivalPOs === 'function') loadArrivalPOs();
                            if (typeof loadPOs === 'function') loadPOs();
                        } else {
                            showToast(json.message, 'error');
                        }
                    } catch (err) {
                        console.error(err);
                        showToast('เกิดข้อผิดพลาดในการบันทึกรายการ', 'error');
                    } finally {
                        btnSubmit.disabled = false;
                        btnSubmit.innerHTML = isEditMode ? 'บันทึกการแก้ไขข้อมูล' : 'ยืนยันรายการและแจ้งของถึงสาขา';
                    }
                },
                isEditMode ? 'บันทึกข้อมูล' : 'ยืนยันและส่งข้อมูล',
                'success',
                'max-w-2xl'
            );
        };
    };

    // ==========================================
    // หน้า "รับสินค้าตาม PO" (เดสก์ท็อป) — เลย์เอาต์ตามแบบ Figma "Desktop - 49"
    //   เป็นหน้าย่อยของ #view-branch-receive: ปุ่ม "เริ่มตรวจรับ/ตรวจรับต่อ" ซ่อนรายการ PO แล้วแสดงหน้านี้
    //   (สิทธิ์ receive_po ชุดเดิม ไม่ต้องมี view/route ใหม่)
    //   - ช่องสแกนช่องเดียว: IMEI ที่ยิงเข้ามาถูกจัดเข้าแถวเครื่องให้อัตโนมัติ
    //     ถ้ามีหลายรุ่นที่ยังรับไม่ครบ ต้องให้พนักงานเลือกเอง — เดาผิด = IMEI ไปผูกกับรุ่น/สีผิด สต็อกเพี้ยน
    //   - ตาราง "รายการเครื่อง" (track_imei) / "รายการอุปกรณ์เสริม" (นับจำนวน ปรับด้วยปุ่ม −/+)
    //   - ราคาขายต่อชิ้น: ช่องกรอกตรงๆ บังคับกรอกสำหรับแถวที่รับของรอบนี้ ค่าเริ่มต้นว่าง
    //   - กดยืนยันครั้งเดียวส่ง POST /po/:id/scan-item (สถานะ -> กำลังตรวจรับ รอผู้จัดการอนุมัตินำเข้าคลัง)
    //     รับไม่ครบได้ — ส่วนที่ยังไม่รับค้างไว้รับรอบถัดไป (ค้างรับ = ยอดสั่ง − ที่นำเข้าคลังแล้ว)
    // ==========================================
    const rcBaht = (n) => '฿' + Number(n || 0).toLocaleString('th-TH', { maximumFractionDigits: 2 });

    // เซลล์ตามสูตร DESIGN.md ข้อ 11.6 — px-6 py-4 ค่าเดียวทั้งตาราง
    const RC_TH = 'px-6 py-4 text-[15px] font-semibold text-ink whitespace-nowrap';
    const RC_TD = 'px-6 py-4 align-top text-sm text-ink';

    let rcCurrentPO = null;
    let rcDirty = false; // มีการสแกน/แก้ไขที่ยังไม่ได้กดยืนยัน — ถามก่อนออกจากหน้า

    // จำนวนชิ้นของแถว: เครื่อง = จำนวน IMEI ที่อยู่ในรายการ / อุปกรณ์เสริม = ยอดที่ตั้งไว้ (data-qty)
    const rcRowCount = (row) => row.dataset.trackImei === 'true'
        ? row.querySelectorAll('.imei-tag').length
        : Number(row.dataset.qty || 0);

    const rcRecalc = (row) => {
        const count = rcRowCount(row);
        const pending = Number(row.dataset.pendingQty || 0);
        const totalEl = row.querySelector('.rc-total');
        if (totalEl) totalEl.textContent = rcBaht(count * Number(row.dataset.price || 0));

        if (row.dataset.trackImei === 'true') {
            const num = row.querySelector('.rc-count');
            if (num) {
                num.textContent = count;
                num.classList.toggle('text-accent-ink', count < pending);
                num.classList.toggle('text-ink', count >= pending);
            }
            const bar = row.querySelector('.rc-bar');
            if (bar) {
                bar.style.width = `${pending ? Math.min(100, Math.round(count / pending * 100)) : 0}%`;
                bar.classList.toggle('bg-primary', count < pending);
                bar.classList.toggle('bg-body-muted', count >= pending);
            }
            const slot = row.querySelector('.rc-imei-pending');
            if (slot) {
                slot.textContent = count === 0 ? `รอสแกน ${pending} เครื่อง` : `รอสแกนอีก ${pending - count} เครื่อง`;
                slot.style.display = count >= pending ? 'none' : ''; // inline-block ชนะ .hidden ใน tailwind.css จึงสลับที่ style ตรงๆ
            }
        } else {
            const input = row.querySelector('.rc-qty-input');
            if (input && document.activeElement !== input) input.value = count;
            const minus = row.querySelector('.rc-qty-minus');
            const plus = row.querySelector('.rc-qty-plus');
            if (minus) minus.disabled = count <= 0;
            if (plus) plus.disabled = count >= pending;
            row.classList.toggle('opacity-50', count === 0);
        }
        rcUpdateSummary();
    };

    // การ์ดความคืบหน้า + แถบยืนยันด้านล่าง — คิดใหม่ทุกครั้งที่แถวเปลี่ยน
    const rcUpdateSummary = () => {
        let target = 0, scanned = 0, pieces = 0, pieceRows = 0, sum = 0;
        document.querySelectorAll('#receive-po-items .po-receive-row').forEach(row => {
            const count = rcRowCount(row);
            if (row.dataset.trackImei === 'true') {
                target += Number(row.dataset.pendingQty || 0);
                scanned += count;
            } else {
                pieces += count;
                if (count > 0) pieceRows++;
            }
            sum += count * Number(row.dataset.price || 0);
        });
        const remaining = Math.max(0, target - scanned);
        const set = (id, text) => { const el = document.getElementById(id); if (el) el.textContent = text; };
        set('rc-stat-scanned', scanned.toLocaleString('th-TH'));
        set('rc-stat-scanned-of', `/ ${target.toLocaleString('th-TH')} เครื่อง`);
        set('rc-grand-total', rcBaht(sum));
        const bar = document.getElementById('rc-stat-bar');
        if (bar) bar.style.width = `${target ? Math.min(100, Math.round(scanned / target * 100)) : 0}%`;

        // ตัวนับท้ายหัวตารางแต่ละส่วน (ข้อ 11.5 — ข้อความสั้น ชิดขวา)
        set('rc-sec-dev-count', remaining ? `รอสแกน ${remaining.toLocaleString('th-TH')} เครื่อง` : 'สแกนครบแล้ว');
        set('rc-sec-acc-count', `รับรอบนี้ ${pieces.toLocaleString('th-TH')} ชิ้น · ${pieceRows} รายการ`);

        const parts = [];
        if (target) parts.push(`${scanned.toLocaleString('th-TH')} เครื่อง`);
        if (document.querySelector('#receive-po-items .po-receive-row[data-track-imei="false"]')) parts.push(`${pieces.toLocaleString('th-TH')} ชิ้น`);
        set('receive-sum-line', `รับในรอบนี้ ${parts.join(' · ')}`);

        const warn = document.getElementById('receive-remaining-warn');
        if (warn) {
            warn.classList.toggle('hidden', remaining === 0 || scanned === 0);
            warn.textContent = `ยังรอสแกน ${remaining} เครื่อง — ส่วนที่เหลือรับรอบถัดไปได้`;
        }
    };

    // ช่องราคาขายต่อชิ้น: กรอกได้ตลอด (ไม่ต้องกดแก้ไข) และ "บังคับกรอก" สำหรับแถวที่รับของรอบนี้
    // ค่าเริ่มต้นเป็นค่าว่าง — มีค่าก็ต่อเมื่อรายการนี้เคยถูกตั้งราคาขายไว้แล้ว (>0) ตรวจตอนกดยืนยัน (ดู btn-submit-po-receive)
    const rcPriceCell = () => `
        <div class="inline-flex items-center justify-end">
            <input type="text" inputmode="decimal" autocomplete="off" required aria-required="true" aria-label="ราคาขายต่อชิ้น (บังคับกรอก)" placeholder="ระบุราคา"
                class="rc-price-input h-9 w-32 px-3 rounded-sm bg-field text-ink text-sm font-mono text-right placeholder-body-muted focus:outline-none focus:ring-1 focus:ring-accent-ink">
        </div>`;

    const rcBindPriceEditor = (row) => {
        const input = row.querySelector('.rc-price-input');
        if (!input) return;
        const initial = Number(row.dataset.price);
        input.value = initial > 0 ? String(initial) : '';
        input.addEventListener('input', () => {
            const raw = String(input.value).replace(/[฿,\s]/g, '');
            const n = Number(raw);
            row.dataset.price = raw !== '' && Number.isFinite(n) && n > 0 ? String(n) : '0';
            input.classList.remove('ring-1', 'ring-state-danger');
            rcDirty = true;
            rcRecalc(row);
        });
        // ตรวจก่อนส่ง: แถวที่รับของรอบนี้ต้องมีราคาขาย > 0
        row._rcCommitPrice = () => {
            if (rcRowCount(row) === 0) return true;
            const raw = String(input.value).replace(/[฿,\s]/g, '');
            const n = Number(raw);
            if (raw !== '' && Number.isFinite(n) && n > 0) return true;
            input.classList.add('ring-1', 'ring-state-danger');
            showToast(`กรุณาระบุราคาขายต่อชิ้นของ ${row.dataset.productName} (บังคับกรอก)`, 'error');
            input.focus();
            return false;
        };
    };

    // ปุ่มลบโผล่ตอนชี้แถว IMEI (หรือตอนโฟกัสด้วยคีย์บอร์ด) — รายการยาวๆ จึงไม่มีถังขยะแดงเรียงเต็มคอลัมน์
    const rcImeiLine = (val) => `
        <div class="imei-tag group flex items-center gap-2 leading-[22px]">
            <span class="imei-tag-text font-mono text-[13px]">${rcEsc(val)}</span>
            <button type="button" class="btn-remove-imei w-6 h-6 -my-0.5 flex items-center justify-center rounded-full text-ink-muted-48 hover:text-state-danger-soft hover:bg-surface-chip opacity-0 group-hover:opacity-100 focus:opacity-100 transition-all cursor-pointer"
                aria-label="ลบ IMEI ${rcEsc(val)}" title="ลบ IMEI">
                <i class="fa-solid fa-xmark text-[11px]"></i>
            </button>
        </div>`;

    const rcColorHex = (colorName) => typeof window.productColorHex === 'function' ? window.productColorHex(colorName) : '#8e8e93';
    const rcColorDot = (colorName) => {
        if (!colorName) return '<span class="text-body-muted">-</span>';
        return `<span class="inline-block w-[22px] h-[22px] rounded-full border border-ink" style="background-color:${rcColorHex(colorName)};"
            title="${rcEsc(colorName)}" aria-label="สี ${rcEsc(colorName)}" role="img"></span>`;
    };
    // จุดสี 16px หน้าชื่อสินค้า (DESIGN.md ข้อ 11.14) — วงแหวนบางกันสีดำกลืนพื้น
    // คอลัมน์ "สภาพ / โมเดล" ในตารางตรวจรับ: ป้ายสภาพ + ป้ายชนิดโมเดล (เหลืองเด่น) — มือสองที่ไม่เคยระบุโมเดลขึ้นป้ายเตือนสีส้ม
    const rcCondModelBadges = (item) => {
        const isUsed = item.condition === 'มือ2';
        const pill = 'inline-flex items-center px-2.5 py-1 rounded-full text-xs font-semibold';
        const cond = `<span class="${pill} bg-field text-ink">${isUsed ? 'มือสอง' : 'มือหนึ่ง'}</span>`;
        if (!isUsed) return cond;
        const model = item.model_origin
            ? `<span class="${pill} bg-primary text-on-primary">โมเดล${rcEsc(item.model_origin)}</span>`
            : `<span class="${pill} bg-field text-amber-500">ยังไม่ระบุโมเดล</span>`;
        return `<div class="flex flex-wrap items-center gap-1.5">${cond}${model}</div>`;
    };

    // ป้าย "สภาพ · ชนิดโมเดล" ใต้ชื่อสินค้าในหน้าตรวจรับ — มือสองต้องเห็นว่าเป็นโมเดลไทยหรือนอก
    // ใบเก่าที่เป็นมือสองแต่ไม่เคยระบุโมเดล จะขึ้นเตือนว่ายังไม่ระบุ (ใบใหม่บังคับเลือกตั้งแต่สร้างใบ)
    const rcCondModelTag = (item, extraCls = '') => {
        if (item.item_kind === 'accessory') return '';
        const isUsed = item.condition === 'มือ2';
        const cond = isUsed ? 'มือสอง' : 'มือหนึ่ง';
        const model = isUsed ? (item.model_origin ? `โมเดล${item.model_origin}` : 'ยังไม่ระบุโมเดล') : '';
        const warn = isUsed && !item.model_origin;
        return `<p class="text-xs mt-1 ${extraCls} ${warn ? 'text-amber-500' : 'text-body-muted'}">${rcEsc([cond, model].filter(Boolean).join(' · '))}</p>`;
    };

    const rcDot16 = (colorName) => colorName
        ? `<span class="w-4 h-4 rounded-full shrink-0 ring-1 ring-line" style="background-color:${rcColorHex(colorName)};" title="${rcEsc(colorName)}" aria-hidden="true"></span>`
        : '';

    // ลบ IMEI ออกจากแถว
    //   - IMEI ที่เพิ่งสแกนในหน้านี้ (ยังไม่เคยส่ง) -> เอาออกจากรายการเฉยๆ
    //   - IMEI ที่บันทึกไว้ในระบบแล้ว (data-saved-imeis) -> บันทึกการลบเข้าเซิร์ฟเวอร์ทันทีเหมือนเดิม
    //     ส่งเฉพาะชุดที่บันทึกไว้แล้วลบตัวนี้ออก ไม่พ่วง IMEI ที่เพิ่งสแกนซึ่งพนักงานยังไม่ได้กดยืนยัน
    const rcRemoveImei = (row, line) => {
        const imeiVal = line.querySelector('.imei-tag-text').textContent.trim();
        const saved = JSON.parse(row.dataset.savedImeis || '[]');
        const isSaved = saved.includes(imeiVal);

        showConfirm('ยืนยันการลบ IMEI', `คุณต้องการลบ IMEI: ${escHtml(imeiVal)} ใช่หรือไม่?`, async () => {
            if (!isSaved) {
                line.remove();
                rcRecalc(row);
                return;
            }
            const importedImeis = JSON.parse(row.dataset.importedImeis || '[]');
            const nextSaved = saved.filter(v => v !== imeiVal);
            try {
                const received_items = { [row.dataset.itemId]: { imeis: [...importedImeis, ...nextSaved] } };
                const res = await authFetch(`${API_BASE_URL}/po/${rcCurrentPO._id}/scan-item`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ received_items })
                });
                const json = await res.json();
                if (json.success) {
                    row.dataset.savedImeis = JSON.stringify(nextSaved);
                    line.remove();
                    rcRecalc(row);
                    showToast(`ลบ IMEI ${imeiVal} สำเร็จ`, 'success');
                } else {
                    showToast(json.message || 'ไม่สามารถลบ IMEI ในฐานข้อมูลได้', 'error');
                }
            } catch (err) {
                console.error('Error auto-saving IMEI deletion:', err);
                showToast('เกิดข้อผิดพลาดในการเชื่อมต่อเซิร์ฟเวอร์เพื่อบันทึกการลบ IMEI', 'error');
            }
        }, 'ยืนยันการลบ');
    };

    // หลายรุ่นยังรับ IMEI ไม่ครบ -> ให้พนักงานเลือกเองว่า IMEI นี้เป็นของแถวไหน
    const rcChooseRow = (rows, imeiVal) => new Promise((resolve) => {
        const overlay = document.createElement('div');
        overlay.className = 'fixed inset-0 z-[60] flex items-center justify-center bg-canvas/70 backdrop-blur-sm p-6';
        overlay.innerHTML = `
            <div class="w-full max-w-md bg-canvas-elevated border border-hairline rounded-xl p-5"
                role="dialog" aria-modal="true" aria-labelledby="rc-choose-title">
                <h4 id="rc-choose-title" class="text-base font-bold text-ink">IMEI นี้เป็นของรายการไหน?</h4>
                <p class="text-[13px] text-body-muted mt-1">IMEI : <span class="text-ink font-semibold font-mono">${rcEsc(imeiVal)}</span></p>
                <div class="mt-4 space-y-2">
                    ${rows.map((r, i) => `
                        <button type="button" data-i="${i}"
                            class="rc-choose-opt w-full flex items-center gap-3 px-4 py-3 rounded-sm bg-surface-chip hover:ring-1 hover:ring-accent-ink focus:outline-none focus:ring-2 focus:ring-primary-focus text-left text-[13px] font-semibold text-ink transition-all cursor-pointer">
                            ${rcColorDot(r.dataset.color)}
                            <span class="flex-1">${rcEsc(r.dataset.productName)}${r.dataset.capacity ? ` · ${rcEsc(r.dataset.capacity)}` : ''}${r.dataset.color ? ` · ${rcEsc(r.dataset.color)}` : ''}</span>
                            <span class="text-body-muted font-normal">${rcRowCount(r)} / ${r.dataset.pendingQty} เครื่อง</span>
                        </button>`).join('')}
                </div>
                <div class="mt-4 flex justify-end">
                    <button type="button" class="rc-choose-cancel px-4 py-2 text-[13px] text-body-muted hover:text-ink transition-colors cursor-pointer">ยกเลิก</button>
                </div>
            </div>`;

        const done = (row) => {
            overlay.remove();
            document.removeEventListener('keydown', onKey, true);
            resolve(row);
        };
        const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); done(null); } };
        overlay.addEventListener('click', (e) => {
            const opt = e.target.closest('.rc-choose-opt');
            if (opt) done(rows[Number(opt.dataset.i)]);
            else if (e.target.closest('.rc-choose-cancel') || e.target === overlay) done(null);
        });
        document.addEventListener('keydown', onKey, true);
        document.body.appendChild(overlay);
        const first = overlay.querySelector('.rc-choose-opt');
        if (first) first.focus();
    });

    // บรรทัด "สแกนล่าสุด" ใต้ช่องสแกน — บอกว่า IMEI เพิ่งถูกจัดเข้ารุ่น/สีไหน
    const rcShowLastScan = (row, val) => {
        const box = document.getElementById('receive-last-scan');
        if (!box) return;
        const detail = [row.dataset.productName, row.dataset.capacity, row.dataset.color].filter(Boolean).map(rcEsc).join(' · ');
        box.innerHTML = `
            <i class="fa-solid fa-check text-[11px] text-accent-ink"></i>
            <span class="font-mono text-ink">${rcEsc(val)}</span>
            <span class="text-body-muted">→ ${escHtml(detail)}</span>
            <span class="text-ink-muted-48">${rcRowCount(row)}/${row.dataset.pendingQty}</span>`;
        box.classList.remove('hidden');
        // ไฮไลต์แถวที่เพิ่งรับ IMEI ชั่วครู่ — ให้ตาตามไปเจอว่าเข้ารุ่นไหน
        row.classList.add('bg-divider');
        setTimeout(() => row.classList.remove('bg-divider'), 900);
    };

    const rcHandleScan = async (scanInput) => {
        const val = scanInput.value.trim();
        if (!val) { scanInput.focus(); return; }
        scanInput.value = '';

        const container = document.getElementById('receive-po-items');
        const rows = Array.from(container.querySelectorAll('tr.po-receive-row[data-track-imei="true"]'));
        if (rows.length === 0) {
            showToast('ใบสั่งซื้อนี้ไม่มีรายการที่ต้องบันทึก IMEI', 'warning');
            return;
        }

        const inList = rows.some(r => Array.from(r.querySelectorAll('.imei-tag-text')).some(t => t.textContent.trim() === val));
        if (inList) {
            showToast(`IMEI ${val} อยู่ในรายการแล้ว`, 'warning');
            return;
        }

        const candidates = rows.filter(r => rcRowCount(r) < Number(r.dataset.pendingQty));
        if (candidates.length === 0) {
            showToast('สแกน IMEI ครบตามจำนวนค้างรับทุกรายการแล้ว', 'warning');
            return;
        }

        // กันนำเข้าซ้ำกับสินค้าที่มีอยู่ในระบบแล้ว (เซิร์ฟเวอร์ตรวจซ้ำอีกชั้นตอนบันทึก)
        try {
            scanInput.disabled = true;
            const res = await authFetch(`${API_BASE_URL}/products/check-existence?code=${encodeURIComponent(val)}`);
            const data = await res.json();
            if (data.success && data.exists) {
                showToast(`⚠️ รหัสสินค้า/IMEI (${val}) มีอยู่ในระบบแล้ว ไม่สามารถนำเข้าซ้ำได้`, 'error');
                return;
            }
        } catch (err) {
            console.error('Error checking code existence:', err);
        } finally {
            scanInput.disabled = false;
        }

        const target = candidates.length === 1 ? candidates[0] : await rcChooseRow(candidates, val);
        scanInput.focus();
        if (!target) return;

        target.querySelector('.rc-imei-list').insertAdjacentHTML('beforeend', rcImeiLine(val));
        rcDirty = true;
        rcRecalc(target);
        rcShowLastScan(target, val);
    };

    const rcBaseDataset = (row, item) => {
        const importedQty = item.imported_qty || 0;
        row.className = 'po-receive-row transition-colors';
        row.dataset.itemId = item._id;
        row.dataset.trackImei = String(!!item.track_imei);
        row.dataset.importedImeis = JSON.stringify(item.imported_imeis || []);
        row.dataset.importedQty = importedQty;
        row.dataset.pendingQty = item.ordered_qty - importedQty;
        row.dataset.price = Number(item.selling_price) || 0;
        row.dataset.origPrice = Number(item.selling_price) || 0;
        row.dataset.productName = item.product_name || '';
        row.dataset.color = item.color || '';
        row.dataset.capacity = item.capacity || '';
    };

    // ส่วนตารางในการ์ดพาเนลเดียวกับช่องสแกน (ไม่แยกการ์ด — DESIGN.md ข้อ 11.1)
    //   หัวส่วน = ชื่อ + คำอธิบาย (ซ้าย) · ตัวนับ (ขวา) แล้วต่อด้วยตาราง thead bg-panel/40
    const rcTableCard = (title, sub, countId, cols, bodyId) => `
        <section class="border-t border-divider">
            <div class="px-6 py-4 flex flex-col sm:flex-row sm:items-baseline sm:justify-between gap-1">
                <h4 class="text-lg text-ink">${escHtml(title)} <span class="ml-2 text-[13px] text-body-muted">${sub}</span></h4>
                <p id="${countId}" class="text-xs text-ink font-medium"></p>
            </div>
            <div class="overflow-x-auto" tabindex="0">
                <table class="w-full min-w-[860px] text-left text-sm whitespace-nowrap border-collapse">
                    <thead class="bg-panel/40">
                        <tr>${cols.map(([label, cls]) => `<th class="${RC_TH} ${cls || ''}">${label}</th>`).join('')}</tr>
                    </thead>
                    <tbody id="${bodyId}" class="divide-y divide-divider"></tbody>
                </table>
            </div>
        </section>`;

    const openReceivePage = (po) => {
        rcCurrentPO = po;
        rcDirty = false;

        const container = document.getElementById('receive-po-items');
        const scanInput = document.getElementById('receive-scan-input');
        const actionBar = document.getElementById('receive-action-bar');
        const lastScan = document.getElementById('receive-last-scan');
        container.innerHTML = '';
        if (scanInput) scanInput.value = '';
        if (lastScan) { lastScan.classList.add('hidden'); lastScan.innerHTML = ''; }

        // ---------- หัวหน้า ----------
        const statusEl = document.getElementById('receive-po-status');
        if (statusEl) statusEl.innerHTML = rcStatusBadge(po.status);
        const meta = document.getElementById('receive-po-meta');
        if (meta) {
            const branchName = po.branch_id && po.branch_id.name ? po.branch_id.name : '-';
            const tile = (label, value, mono) => `
                <div class="bg-panel/40 rounded-xl px-4 py-3 min-w-0">
                    <p class="text-xs text-body-muted">${escHtml(label)}</p>
                    <p class="mt-0.5 truncate ${mono ? 'font-mono font-semibold text-accent-ink' : 'text-ink font-medium'}">${value}</p>
                </div>`;
            const parts = [
                tile('เลขที่ PO', rcEsc(po.po_number), true),
                tile('ผู้จำหน่าย', rcEsc(po.supplier_name || '-')),
                tile('สาขาปลายทาง', rcEsc(branchName))
            ];
            if (po.arrival_reported_at) parts.push(tile('แจ้งของถึงสาขา', `${rcEsc(rcDate(po.arrival_reported_at))} ${rcEsc(rcTime(po.arrival_reported_at))}`));
            meta.innerHTML = parts.join('');
        }

        const pendingItems = (po.items || []).filter(item => (item.ordered_qty - (item.imported_qty || 0)) > 0);
        const imeiItems = pendingItems.filter(item => item.track_imei);
        const qtyItems = pendingItems.filter(item => !item.track_imei);

        // ไม่มีรายการที่ต้องสแกน IMEI -> ซ่อนช่องสแกน
        document.getElementById('receive-scan-card').classList.toggle('hidden', !imeiItems.length);
        document.querySelectorAll('#receive-po-page [data-rc-dev]').forEach(el => el.classList.toggle('hidden', !imeiItems.length));

        // ---------- ตารางรายการเครื่อง (บันทึก IMEI) ----------
        if (imeiItems.length) {
            container.insertAdjacentHTML('beforeend', rcTableCard('รายการเครื่อง',
                `${imeiItems.length} รุ่น`, 'rc-sec-dev-count',
                [['ชื่อสินค้า'], ['สภาพ / โมเดล'], ['ความจุ'], ['IMEI ที่สแกน'], ['สแกนแล้ว', 'text-center'],
                    ['ราคาต้นทุนต่อชิ้น', 'text-right'], ['ราคาขายต่อชิ้น <span class="text-red-500">*</span>', 'text-right'], ['ราคาขายรวม', 'text-right']],
                'rc-imei-body'));
            const tbody = container.querySelector('#rc-imei-body');

            imeiItems.forEach(item => {
                const row = document.createElement('tr');
                rcBaseDataset(row, item);

                // IMEI ที่สแกนและบันทึกไว้แล้ว (ตอนแจ้งของถึงสาขาหรือรอบก่อน) — แสดงเฉพาะตัวที่ยังไม่ได้นำเข้าสต็อก
                const importedImeis = Array.isArray(item.imported_imeis) ? item.imported_imeis : [];
                const savedImeis = (Array.isArray(item.imeis_scanned) ? item.imeis_scanned : [])
                    .filter(val => !importedImeis.includes(val));
                row.dataset.savedImeis = JSON.stringify(savedImeis);

                row.innerHTML = `
                    <td class="${RC_TD}">
                        <p class="font-medium flex items-center gap-2">${rcDot16(item.color)}<span>${rcEsc(item.product_name)}</span></p>
                        ${item.color ? `<p class="text-xs text-body-muted mt-1 pl-6">${rcEsc(item.color)}</p>` : ''}
                    </td>
                    <td class="${RC_TD}">${rcCondModelBadges(item)}</td>
                    <td class="${RC_TD}">${rcEsc(item.capacity || '-')}</td>
                    <td class="${RC_TD}">
                        <div class="rc-imei-list">${savedImeis.map(rcImeiLine).join('')}</div>
                        <span class="rc-imei-pending inline-block mt-1 text-xs text-ink-muted-48"></span>
                    </td>
                    <td class="${RC_TD} text-center">
                        <p><span class="rc-count font-semibold"></span>
                            <span class="text-xs text-body-muted">/ ${Number(row.dataset.pendingQty)}</span></p>
                        <div class="mt-2 mx-auto h-1 w-16 rounded-full bg-surface-chip overflow-hidden"><div class="rc-bar h-full rounded-full transition-all duration-300" style="width:0%"></div></div>
                    </td>
                    <td class="${RC_TD} text-right font-mono">${rcBaht(item.cost_price)}</td>
                    <td class="${RC_TD} text-right">${rcPriceCell()}</td>
                    <td class="${RC_TD} text-right font-mono"><span class="rc-total"></span></td>`;
                tbody.appendChild(row);

                row.querySelector('.rc-imei-list').addEventListener('click', (e) => {
                    const btn = e.target.closest('.btn-remove-imei');
                    if (btn) rcRemoveImei(row, btn.closest('.imei-tag'));
                });
                rcBindPriceEditor(row);
            });
        }

        // ---------- ตารางรายการอุปกรณ์เสริม (นับจำนวน) ----------
        if (qtyItems.length) {
            container.insertAdjacentHTML('beforeend', rcTableCard('รายการอุปกรณ์เสริม',
                'นับจำนวน ไม่ต้องสแกน', 'rc-sec-acc-count',
                [['รหัสสินค้า'], ['ชื่อสินค้า'], ['จำนวนที่รับ', 'text-center'], ['ราคาต้นทุนต่อชิ้น', 'text-right'], ['ราคาขายต่อชิ้น <span class="text-red-500">*</span>', 'text-right'], ['ราคาขายรวม', 'text-right']],
                'rc-qty-body'));
            const tbody = container.querySelector('#rc-qty-body');

            qtyItems.forEach(item => {
                const row = document.createElement('tr');
                rcBaseDataset(row, item);
                const unit = item.unit || 'ชิ้น';
                // ค่าตั้งต้น = ยอดที่หน้าร้านแจ้งไว้ตอนของถึงสาขา ลบส่วนที่นำเข้าคลังไปแล้ว — ปรับด้วย −/+ ได้ 0..ค้างรับ
                const pendingQty = Number(row.dataset.pendingQty);
                row.dataset.qty = Math.min(pendingQty, Math.max(0, (item.received_qty || 0) - (item.imported_qty || 0)));

                row.innerHTML = `
                    <td class="${RC_TD}"><span class="font-mono font-semibold text-accent-ink">${rcEsc(item.product_code || '-')}</span></td>
                    <td class="${RC_TD} font-medium">${rcEsc(item.product_name)}</td>
                    <td class="${RC_TD} text-center">
                        <div class="-my-1.5 inline-flex items-center gap-2">
                            <div class="inline-flex items-center rounded-pill bg-field">
                                <button type="button" class="rc-qty-minus w-8 h-8 rounded-full text-ink hover:text-accent-ink disabled:text-ink-muted-48 disabled:cursor-not-allowed cursor-pointer transition-colors"
                                    aria-label="ลดจำนวน ${rcEsc(item.product_name)}"><i class="fa-solid fa-minus text-[10px]"></i></button>
                                <input type="number" min="0" max="${pendingQty}" step="1" inputmode="numeric"
                                    class="rc-qty-input w-10 h-8 bg-transparent text-center text-ink text-sm font-semibold focus:outline-none focus:ring-1 focus:ring-accent-ink rounded-xs [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                                    aria-label="จำนวนที่รับ ${rcEsc(item.product_name)}">
                                <button type="button" class="rc-qty-plus w-8 h-8 rounded-full text-ink hover:text-accent-ink disabled:text-ink-muted-48 disabled:cursor-not-allowed cursor-pointer transition-colors"
                                    aria-label="เพิ่มจำนวน ${rcEsc(item.product_name)}"><i class="fa-solid fa-plus text-[10px]"></i></button>
                            </div>
                            <span class="text-xs text-body-muted">/ ${pendingQty} ${rcEsc(unit)}</span>
                        </div>
                    </td>
                    <td class="${RC_TD} text-right font-mono">${rcBaht(item.cost_price)}</td>
                    <td class="${RC_TD} text-right">${rcPriceCell()}</td>
                    <td class="${RC_TD} text-right font-mono"><span class="rc-total"></span></td>`;
                tbody.appendChild(row);

                const setQty = (n) => {
                    const q = Math.max(0, Math.min(pendingQty, Math.floor(Number(n) || 0)));
                    if (q !== Number(row.dataset.qty)) rcDirty = true;
                    row.dataset.qty = String(q);
                    rcRecalc(row);
                };
                const qtyInput = row.querySelector('.rc-qty-input');
                row.querySelector('.rc-qty-minus').addEventListener('click', () => setQty(Number(row.dataset.qty) - 1));
                row.querySelector('.rc-qty-plus').addEventListener('click', () => setQty(Number(row.dataset.qty) + 1));
                qtyInput.addEventListener('change', () => { setQty(qtyInput.value); qtyInput.value = row.dataset.qty; });
                rcBindPriceEditor(row);
            });
        }

        // ไม่มีช่องสแกน -> ส่วนแรกของการ์ดไม่ต้องมีเส้นคั่นด้านบน
        const firstSec = container.querySelector('section');
        if (firstSec && !imeiItems.length) firstSec.classList.remove('border-t');

        if (!pendingItems.length) {
            container.innerHTML = '<div class="py-16 text-center text-sm text-body-muted"><i class="fa-solid fa-circle-check text-2xl text-ink-muted-48 block mb-3"></i>รับสินค้าครบทุกรายการแล้ว</div>';
            actionBar.classList.add('hidden');
        } else {
            actionBar.classList.remove('hidden');
        }
        document.querySelectorAll('#receive-po-items .po-receive-row').forEach(rcRecalc);
        rcUpdateSummary();

        document.getElementById('receive-list-page').classList.add('hidden');
        document.getElementById('receive-po-page').classList.remove('hidden');
        window.scrollTo({ top: 0 });
        const main = document.querySelector('main');
        if (main) main.scrollTop = 0;
        if (scanInput && imeiItems.length) setTimeout(() => scanInput.focus(), 50);
    };

    // กลับไปหน้ารายการ PO — ถ้ามีสแกน/แก้ไขที่ยังไม่ได้ยืนยัน ให้ยืนยันก่อน (ไม่งั้นหายเงียบ)
    const closeReceivePage = (force = false) => {
        const close = () => {
            rcDirty = false;
            rcCurrentPO = null;
            document.getElementById('receive-po-page').classList.add('hidden');
            document.getElementById('receive-list-page').classList.remove('hidden');
            document.getElementById('receive-po-items').innerHTML = '';
        };
        if (force || !rcDirty) { close(); return; }
        showConfirm('ออกจากหน้านี้?', 'IMEI ที่สแกนและการแก้ไขที่ยังไม่ได้กด "ยืนยันการตรวจรับสินค้า" จะหายไป', close, 'ออกจากหน้า');
    };

    {
        const scanInput = document.getElementById('receive-scan-input');
        if (scanInput) {
            scanInput.addEventListener('keydown', (e) => {
                if (e.key !== 'Enter') return;
                e.preventDefault();
                rcHandleScan(scanInput);
            });
            const addBtn = document.getElementById('btn-receive-scan-add');
            if (addBtn) addBtn.addEventListener('click', () => rcHandleScan(scanInput));
        }
        const back = document.getElementById('btn-receive-page-back');
        if (back) back.addEventListener('click', () => closeReceivePage());
        // ปุ่มกลับอยู่แถวแท็บด้านบน — แสดงเฉพาะตอนหน้ารับสินค้าเปิดอยู่
        const receivePage = document.getElementById('receive-po-page');
        if (back && receivePage) {
            const syncBack = () => { back.style.display = receivePage.classList.contains('hidden') ? 'none' : 'inline-flex'; };
            new MutationObserver(syncBack).observe(receivePage, { attributes: true, attributeFilter: ['class'] });
            syncBack();
        }
        const cancel = document.getElementById('btn-receive-cancel');
        if (cancel) cancel.addEventListener('click', () => closeReceivePage());
        const viewPo = document.getElementById('btn-receive-view-po');
        if (viewPo) viewPo.addEventListener('click', () => { if (rcCurrentPO) openViewPOModal(rcCurrentPO); });

        // ปิดแท็บ/รีเฟรชระหว่างตรวจรับ — ให้เบราว์เซอร์เตือนก่อน
        window.addEventListener('beforeunload', (e) => {
            if (!rcDirty) return;
            e.preventDefault();
            e.returnValue = '';
        });
    }

    {
        ['btn-close-po-arrival', 'btn-cancel-po-arrival'].forEach(id => {
            const btn = document.getElementById(id);
            if (btn) btn.addEventListener('click', () => closeArrivalModal());
        });
        const arrScan = document.getElementById('arrival-scan-input');
        if (arrScan) {
            arrScan.addEventListener('keydown', (e) => {
                if (e.key !== 'Enter') return;
                e.preventDefault();
                arrHandleScan(arrScan);
            });
            // วางหลายบรรทัด (ก็อปจากใบส่งของ) — จัดเข้ารุ่นทีเดียวทั้งชุด
            arrScan.addEventListener('paste', (e) => {
                const text = (e.clipboardData || window.clipboardData).getData('text');
                if (!/[\r\n]/.test(text.trim())) return;
                e.preventDefault();
                arrScan.value = text;
                arrHandleScan(arrScan);
            });
            const addBtn = document.getElementById('btn-arrival-scan-add');
            if (addBtn) addBtn.addEventListener('click', () => arrHandleScan(arrScan));
        }
        const arrModal = document.getElementById('modal-po-arrival');
        if (arrModal) arrModal.addEventListener('keydown', (e) => {
            if (e.key === 'Escape' && !arrModal.classList.contains('hidden')) { e.preventDefault(); closeArrivalModal(); }
        });
    }

    if (document.getElementById('btn-submit-po-receive')) {
        document.getElementById('btn-submit-po-receive').addEventListener('click', async () => {
            const btn = document.getElementById('btn-submit-po-receive');
            if (!rcCurrentPO || btn.disabled) return;
            const originalText = btn.innerHTML;

            const rows = Array.from(document.querySelectorAll('#receive-po-items .po-receive-row'));

            // ช่องราคาที่ยังค้างโหมดแก้ไขอยู่ ต้องปิดให้เรียบร้อยก่อน (ถ้าค่าไม่ถูกต้องจะหยุดตรงนี้)
            for (const row of rows) {
                if (typeof row._rcCommitPrice === 'function' && !row._rcCommitPrice()) return;
            }

            const received_items = {};
            let hasInput = false;

            rows.forEach(row => {
                const itemId = row.dataset.itemId;
                const importedQty = Number(row.dataset.importedQty || 0);
                let entry;

                if (row.dataset.trackImei === 'true') {
                    const importedImeis = JSON.parse(row.dataset.importedImeis || '[]');
                    const uiImeis = Array.from(row.querySelectorAll('.imei-tag-text')).map(t => t.textContent.trim());
                    entry = { imeis: [...importedImeis, ...uiImeis] };
                    if (uiImeis.length > 0) hasInput = true;
                } else {
                    const qtyNewRound = Number(row.dataset.qty || 0);
                    entry = { qty: importedQty + qtyNewRound };
                    if (qtyNewRound > 0) hasInput = true;
                }

                // ส่งราคาขายของแถวที่รับของรอบนี้ (บังคับกรอกแล้ว) และแถวที่แก้ราคาจริง
                const price = Number(row.dataset.price);
                if (rcRowCount(row) > 0 || price !== Number(row.dataset.origPrice)) {
                    entry.selling_price = price;
                    hasInput = true;
                }
                received_items[itemId] = entry;
            });

            if (!hasInput) {
                return showToast('กรุณาระบุจำนวนหรือ IMEI อย่างน้อย 1 รายการ', 'error');
            }

            // ---------- สรุปรายการให้ตรวจทานก่อนนำเข้าสต็อกจริง ----------
            let sumTotal = 0;
            const sumQty = { dev: 0, acc: 0 };       // จำนวนที่รับรอบนี้ แยกเครื่อง/ชิ้น
            const remainingQty = { dev: 0, acc: 0 }; // จำนวนค้างรับ แยกเครื่อง/ชิ้น
            const qtyText = (q) => [
                q.dev ? `${q.dev.toLocaleString('th-TH')} เครื่อง` : '',
                q.acc ? `${q.acc.toLocaleString('th-TH')} ชิ้น` : ''
            ].filter(Boolean).join(' + ');
            const sumRows = [];
            rows.forEach(row => {
                const count = rcRowCount(row);
                const pending = Number(row.dataset.pendingQty || 0);
                const unitKey = row.dataset.trackImei === 'true' ? 'dev' : 'acc';
                if (count < pending) remainingQty[unitKey] += pending - count;
                if (count <= 0) return;
                const price = Number(row.dataset.price || 0);
                const detail = [row.dataset.productName, row.dataset.capacity, row.dataset.color].filter(Boolean).map(rcEsc).join(' · ');
                const imeis = row.dataset.trackImei === 'true'
                    ? Array.from(row.querySelectorAll('.imei-tag-text')).map(t => rcEsc(t.textContent.trim())).join(', ')
                    : '';
                sumQty[unitKey] += count;
                sumTotal += count * price;
                sumRows.push(`
                    <div class="py-3 border-b border-divider last:border-b-0">
                        <div class="flex items-start justify-between gap-3">
                            <span class="text-ink text-sm font-semibold">${escHtml(detail)}</span>
                            <span class="text-ink text-sm font-semibold font-mono whitespace-nowrap">${rcBaht(count * price)}</span>
                        </div>
                        <div class="mt-1 text-xs text-body-muted">${count.toLocaleString('th-TH')} ${row.dataset.trackImei === 'true' ? 'เครื่อง' : 'ชิ้น'} × ${rcBaht(price)}</div>
                        ${imeis ? `<div class="mt-1 text-xs text-body-muted font-mono break-all">IMEI: ${imeis}</div>` : ''}
                    </div>`);
            });
            const branchName = rcCurrentPO.branch_id && rcCurrentPO.branch_id.name ? rcCurrentPO.branch_id.name : '-';
            const summaryHtml = `
                <div class="text-left">
                    <div class="text-sm text-body-muted mb-3">
                        <span class="font-mono font-semibold text-accent-ink">${rcEsc(rcCurrentPO.po_number)}</span>
                        · ผู้จำหน่าย ${rcEsc(rcCurrentPO.supplier_name || '-')} · เข้าสต็อกที่ ${rcEsc(branchName)}
                    </div>
                    <div class="max-h-64 overflow-y-auto rounded-sm bg-field px-4" tabindex="0">${sumRows.join('')}</div>
                    <div class="mt-3 flex items-baseline justify-between">
                        <span class="text-sm text-body-muted">รวม ${sumRows.length.toLocaleString('th-TH')} รายการ ${qtyText(sumQty)} · ราคาขายรวม</span>
                        <span class="text-lg font-semibold text-ink font-mono">${rcBaht(sumTotal)}</span>
                    </div>
                    ${qtyText(remainingQty) ? `<div class="mt-2 text-xs text-accent-ink">ยังเหลือค้างรับอีก ${qtyText(remainingQty)} — รับรอบถัดไปได้</div>` : ''}
                    <div class="mt-3 text-xs text-body-muted">เมื่อยืนยัน ระบบจะนำเข้าสต็อกทันทีและส่งข้อมูลไปบัญชี ย้อนกลับไม่ได้</div>
                </div>`;

            const doSubmit = async () => {
            try {
                btn.disabled = true;
                btn.innerHTML = '<i class="fa-solid fa-circle-notch fa-spin"></i> กำลังบันทึก...';

                // ยืนยันครั้งเดียว: บันทึกผลตรวจรับและนำเข้าสต็อกทันที (finalize: true)
                const res = await authFetch(`${API_BASE_URL}/po/${rcCurrentPO._id}/scan-item`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ received_items, finalize: true })
                });
                const json = await res.json();

                if (json.success) {
                    showToast('ตรวจรับและนำเข้าสต็อกเรียบร้อยแล้ว', 'success');
                    closeReceivePage(true);
                    if (typeof loadPOs === 'function') loadPOs();
                    if (typeof fetchProducts === 'function') fetchProducts();
                    if (typeof loadDashboardData === 'function') loadDashboardData();
                } else {
                    showToast(json.message, 'error');
                }
            } catch (err) {
                console.error(err);
                showToast('เกิดข้อผิดพลาด', 'error');
            } finally {
                btn.disabled = false;
                btn.innerHTML = originalText;
            }
            };

            showConfirm('ตรวจสอบก่อนนำเข้าสต็อก', summaryHtml, doSubmit, 'ยืนยันนำเข้าสต็อก', 'success', 'max-w-xl');
        });
    }

    // ==========================================
    // Mobile step-flow สำหรับ "ตรวจรับของ" — ใช้เฉพาะจอ < lg (มือถือ/แท็บเล็ตแนวตั้ง)
    // เดสก์ท็อปใช้หน้า openReceivePage()/#receive-po-page
    // ทั้งสองโหมดอ่าน/เขียนข้อมูลชุดเดียวกัน (po.items) และยิง endpoint เดิมตัวเดียวกัน
    // (POST /po/:id/scan-item) — ไม่มี API ใหม่ ไม่มีจังหวะเรียก API เพิ่มจากเดิม (ยังส่งครั้งเดียว
    // ตอนกด "ยืนยันและส่ง" เท่านั้น เหมือนปุ่ม "ยืนยันการตรวจรับสินค้า" ของเดสก์ท็อป) — กันข้อมูลหาย
    // ระหว่างคีย์ด้วย localStorage draft ต่อ PO ล้วนๆ (client-side เท่านั้น ไม่กระทบสถานะเอกสารฝั่งระบบ)
    // ==========================================
    let _mobReceivePO = null;
    let _mobReceiveItems = [];   // รายการที่ยังค้างรับ (กรองเงื่อนไขเดียวกับ openReceivePage)
    let _mobReceiveIndex = 0;
    let _mobReceiveData = {};    // { [itemId]: { qty } | { imeis: [...] } } — สะสมจนกว่าจะกด "ยืนยันและส่ง"

    const _mobDraftKey = (poId) => `branch_receive_draft_${poId}`;

    const _mobSaveDraft = () => {
        if (!_mobReceivePO) return;
        try { localStorage.setItem(_mobDraftKey(_mobReceivePO._id), JSON.stringify(_mobReceiveData)); }
        catch (e) { /* localStorage เต็ม/ปิดใช้งาน — เสียแค่การกันข้อมูลหาย ไม่กระทบฟีเจอร์หลัก */ }
    };
    const _mobLoadDraft = (poId) => {
        try { const raw = localStorage.getItem(_mobDraftKey(poId)); return raw ? JSON.parse(raw) : {}; }
        catch (e) { return {}; }
    };
    const _mobClearDraft = (poId) => {
        try { localStorage.removeItem(_mobDraftKey(poId)); } catch (e) { /* ignore */ }
    };

    const openMobileReceiveFlow = (po) => {
        _mobReceivePO = po;
        _mobReceiveItems = (po.items || []).filter(item => (item.ordered_qty - (item.imported_qty || 0)) > 0);
        _mobReceiveIndex = 0;
        _mobReceiveData = _mobLoadDraft(po._id);

        if (_mobReceiveItems.length === 0) {
            showToast('รับสินค้าครบทุกรายการแล้ว', 'success');
            return;
        }

        const flow = document.getElementById('receive-mobile-flow');
        if (flow) { flow.classList.remove('hidden'); flow.classList.add('flex'); }
        _mobShowItemScreen();
    };

    const _mobCloseFlow = () => {
        const flow = document.getElementById('receive-mobile-flow');
        if (flow) { flow.classList.add('hidden'); flow.classList.remove('flex'); }
    };

    const _mobShowScreen = (name) => {
        const itemScreen = document.getElementById('receive-mobile-item-screen');
        const summaryScreen = document.getElementById('receive-mobile-summary-screen');
        if (itemScreen) {
            itemScreen.classList.toggle('hidden', name !== 'item');
            itemScreen.classList.toggle('flex', name === 'item');
        }
        if (summaryScreen) {
            summaryScreen.classList.toggle('hidden', name !== 'summary');
            summaryScreen.classList.toggle('flex', name === 'summary');
        }
    };

    const _mobShowItemScreen = () => {
        const item = _mobReceiveItems[_mobReceiveIndex];
        if (!item) { _mobShowSummaryScreen(); return; }
        _mobShowScreen('item');

        const pendingQty = item.ordered_qty - (item.imported_qty || 0);
        const saved = _mobReceiveData[item._id];

        document.getElementById('receive-mobile-po-number').textContent = _mobReceivePO.po_number;
        document.getElementById('receive-mobile-item-progress').textContent =
            `รายการที่ ${_mobReceiveIndex + 1} จาก ${_mobReceiveItems.length}`;

        const body = document.getElementById('receive-mobile-item-body');
        const nextHint = document.getElementById('receive-mobile-next-hint');
        const nextLabel = document.getElementById('receive-mobile-next-label');
        nextLabel.textContent = _mobReceiveIndex === _mobReceiveItems.length - 1 ? 'ไปหน้าสรุป' : 'ถัดไป';
        nextHint.textContent = '';

        if (item.track_imei) {
            const imeis = (saved && Array.isArray(saved.imeis)) ? [...saved.imeis] : [];
            body.innerHTML = `
                <div class="elev-card bg-panel/40 rounded-2xl p-5">
                    <h4 class="text-lg font-bold text-ink">${rcEsc(item.product_name)}</h4>
                    <p class="text-xs text-ink/60 font-mono mt-0.5">${rcEsc(item.product_code || '')}</p>
                    <p class="text-sm text-ink/70 mt-3">สั่ง ${item.ordered_qty} เครื่อง · ค้างรับ ${pendingQty} เครื่อง</p>
                    <p class="text-sm text-ink/70 mt-1">ราคาต้นทุน <span class="font-mono text-ink">${rcBaht(item.cost_price)}</span> / เครื่อง</p>
                    <p class="text-sm text-ink font-medium mt-4">สแกนแล้ว <span id="mob-imei-count" class="font-mono">${imeis.length}</span> / ${pendingQty} เครื่อง</p>
                    <label for="mob-imei-input" class="sr-only">สแกนหรือพิมพ์ IMEI</label>
                    <input id="mob-imei-input" type="text" inputmode="numeric" autocomplete="off"
                        placeholder="สแกนหรือพิมพ์ IMEI..."
                        class="elev-chip bg-transparent rounded-xl font-mono text-base px-4 py-3.5 w-full mt-2 text-ink focus:outline-none focus:ring-1 focus:ring-accent-ink">
                    <div id="mob-imei-tags" class="flex flex-wrap gap-2 mt-3"></div>
                </div>`;

            const tagsBox = document.getElementById('mob-imei-tags');
            const countEl = document.getElementById('mob-imei-count');
            const renderTags = () => {
                tagsBox.innerHTML = imeis.map(val => `
                    <div class="elev-chip inline-flex items-center gap-1.5 bg-surface-chip text-ink px-3 py-2 rounded-lg text-sm font-mono">
                        <span>${rcEsc(val)}</span>
                        <button type="button" class="mob-imei-remove text-accent-ink hover:text-red-400 text-base leading-none" data-val="${rcEsc(val)}" aria-label="ลบ IMEI ${rcEsc(val)}">&times;</button>
                    </div>`).join('');
                countEl.textContent = imeis.length;
                tagsBox.querySelectorAll('.mob-imei-remove').forEach(btn => {
                    btn.addEventListener('click', () => {
                        const v = btn.dataset.val;
                        const idx = imeis.indexOf(v);
                        if (idx >= 0) imeis.splice(idx, 1);
                        _mobReceiveData[item._id] = { imeis: [...imeis] };
                        _mobSaveDraft();
                        renderTags();
                    });
                });
            };
            renderTags();

            const input = document.getElementById('mob-imei-input');
            input.focus();
            input.addEventListener('keydown', async (e) => {
                if (e.key !== 'Enter') return;
                e.preventDefault();
                const val = input.value.trim();
                if (!val) return;
                if (imeis.includes(val)) {
                    showToast('IMEI นี้ถูกสแกนในรายการนี้แล้ว', 'warning');
                    input.value = '';
                    return;
                }
                if (imeis.length >= pendingQty) {
                    showToast(`สแกนครบตามจำนวนค้างรับ (${pendingQty} เครื่อง) แล้ว`, 'warning');
                    input.value = '';
                    return;
                }
                try {
                    input.disabled = true;
                    const res = await authFetch(`${API_BASE_URL}/products/check-existence?code=${encodeURIComponent(val)}`);
                    const data = await res.json();
                    input.disabled = false;
                    input.focus();
                    if (data.success && data.exists) {
                        showToast(`⚠️ รหัสสินค้า/IMEI (${val}) มีอยู่ในระบบแล้ว`, 'error');
                        input.value = '';
                        return;
                    }
                } catch (err) {
                    input.disabled = false;
                    input.focus();
                }
                imeis.push(val);
                _mobReceiveData[item._id] = { imeis: [...imeis] };
                _mobSaveDraft();
                input.value = '';
                renderTags();
            });
        } else {
            const qty = (saved && typeof saved.qty === 'number') ? saved.qty : 0;
            body.innerHTML = `
                <div class="elev-card bg-panel/40 rounded-2xl p-5">
                    <h4 class="text-lg font-bold text-ink">${rcEsc(item.product_name)}</h4>
                    <p class="text-xs text-ink/60 font-mono mt-0.5">${rcEsc(item.product_code || '')}</p>
                    <p class="text-sm text-ink/70 mt-3">สั่ง ${item.ordered_qty} ชิ้น · ค้างรับ ${pendingQty} ชิ้น</p>
                    <p class="text-sm text-ink/70 mt-1">ราคาต้นทุน <span class="font-mono text-ink">${rcBaht(item.cost_price)}</span> / ชิ้น</p>

                    <button type="button" id="mob-btn-fullqty"
                        class="w-full mt-5 py-3.5 rounded-xl bg-state-ok-tint/[0.12] text-state-ok font-semibold flex items-center justify-center gap-2 hover:bg-state-ok-tint/[0.18] active:scale-[0.98] transition-all">
                        <i class="fa-solid fa-check-double"></i> รับครบตามจำนวน (${pendingQty})
                    </button>

                    <div class="flex items-center justify-center gap-5 mt-6">
                        <button type="button" id="mob-btn-minus" aria-label="ลดจำนวนลง 1"
                            class="w-14 h-14 rounded-full elev-field bg-field text-ink text-2xl font-semibold flex items-center justify-center hover:ring-1 hover:ring-accent-ink active:scale-95 transition-all">−</button>
                        <label for="mob-qty-input" class="sr-only">จำนวนที่รับ</label>
                        <input id="mob-qty-input" type="number" inputmode="numeric" min="0" max="${pendingQty}" value="${qty}"
                            class="text-5xl font-mono font-semibold text-ink w-28 text-center bg-transparent focus:outline-none focus:ring-2 focus:ring-accent-ink rounded-xl">
                        <button type="button" id="mob-btn-plus" aria-label="เพิ่มจำนวนขึ้น 1"
                            class="w-14 h-14 rounded-full elev-field bg-field text-ink text-2xl font-semibold flex items-center justify-center hover:ring-1 hover:ring-accent-ink active:scale-95 transition-all">+</button>
                    </div>
                </div>`;

            const qtyInput = document.getElementById('mob-qty-input');
            const commitQty = (val) => {
                const clamped = Math.max(0, Math.min(pendingQty, Number(val) || 0));
                qtyInput.value = clamped;
                _mobReceiveData[item._id] = { qty: clamped };
                _mobSaveDraft();
            };
            document.getElementById('mob-btn-minus').addEventListener('click', () => {
                commitQty(Number(qtyInput.value || 0) - 1);
                if (navigator.vibrate) navigator.vibrate(8);
            });
            document.getElementById('mob-btn-plus').addEventListener('click', () => {
                commitQty(Number(qtyInput.value || 0) + 1);
                if (navigator.vibrate) navigator.vibrate(8);
            });
            qtyInput.addEventListener('input', () => commitQty(qtyInput.value));
            document.getElementById('mob-btn-fullqty').addEventListener('click', () => {
                commitQty(pendingQty);
                if (navigator.vibrate) navigator.vibrate(15);
            });
        }
    };

    const _mobShowSummaryScreen = () => {
        _mobShowScreen('summary');
        const body = document.getElementById('receive-mobile-summary-body');
        body.innerHTML = _mobReceiveItems.map(item => {
            const pendingQty = item.ordered_qty - (item.imported_qty || 0);
            const saved = _mobReceiveData[item._id];
            let doneLabel, tone;
            if (item.track_imei) {
                const count = (saved && Array.isArray(saved.imeis)) ? saved.imeis.length : 0;
                tone = count >= pendingQty ? 'ok' : (count > 0 ? 'pending' : 'muted');
                doneLabel = `สแกนแล้ว ${count} / ${pendingQty} เครื่อง`;
            } else {
                const qty = (saved && typeof saved.qty === 'number') ? saved.qty : 0;
                tone = qty >= pendingQty ? 'ok' : (qty > 0 ? 'pending' : 'muted');
                doneLabel = `รับ ${qty} / ${pendingQty} ชิ้น`;
            }
            const toneCls = tone === 'ok' ? 'bg-state-ok-tint/[0.12] text-state-ok'
                : tone === 'pending' ? 'bg-orange-500/[0.12] text-orange-400'
                    : 'bg-panel/40 text-ink/60';
            const icon = tone === 'ok' ? 'fa-circle-check' : tone === 'pending' ? 'fa-circle-half-stroke' : 'fa-circle';
            return `
            <div class="elev-card bg-panel/40 rounded-xl p-4 flex items-center justify-between gap-3">
                <div class="min-w-0">
                    <p class="text-sm font-medium text-ink truncate">${rcEsc(item.product_name)}</p>
                    <p class="text-xs text-ink/60 font-mono mt-0.5">${rcEsc(item.product_code || '')}</p>
                </div>
                <div class="shrink-0 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[0.375rem] text-xs font-medium ${toneCls}">
                    <i class="fa-solid ${icon}"></i> ${doneLabel}
                </div>
            </div>`;
        }).join('');
    };

    const _mobOpenConfirmSheet = () => {
        const overlay = document.getElementById('receive-mobile-confirm-overlay');
        const sheet = document.getElementById('receive-mobile-confirm-sheet');
        if (overlay) {
            overlay.classList.remove('hidden');
            void overlay.offsetWidth;
            overlay.classList.remove('opacity-0', 'pointer-events-none');
        }
        if (sheet) {
            sheet.classList.remove('hidden');
            sheet.classList.add('flex');
            void sheet.offsetWidth;
            sheet.classList.remove('translate-y-full');
        }
    };
    const _mobCloseConfirmSheet = () => {
        const overlay = document.getElementById('receive-mobile-confirm-overlay');
        const sheet = document.getElementById('receive-mobile-confirm-sheet');
        if (sheet) sheet.classList.add('translate-y-full');
        if (overlay) overlay.classList.add('opacity-0', 'pointer-events-none');
        setTimeout(() => {
            if (overlay) overlay.classList.add('hidden');
            if (sheet) { sheet.classList.add('hidden'); sheet.classList.remove('flex'); }
        }, 300);
    };

    const _mobSubmitReceive = async () => {
        const btn = document.getElementById('btn-receive-mobile-confirm-submit');
        const received_items = {};
        let hasInput = false;

        _mobReceiveItems.forEach(item => {
            const importedImeis = Array.isArray(item.imported_imeis) ? item.imported_imeis : [];
            const importedQty = item.imported_qty || 0;
            const saved = _mobReceiveData[item._id];
            if (item.track_imei) {
                const uiImeis = (saved && Array.isArray(saved.imeis)) ? saved.imeis : [];
                received_items[item._id] = { imeis: [...importedImeis, ...uiImeis] };
                if (uiImeis.length > 0) hasInput = true;
            } else {
                const qtyNewRound = (saved && typeof saved.qty === 'number') ? saved.qty : 0;
                received_items[item._id] = { qty: importedQty + qtyNewRound };
                if (qtyNewRound > 0) hasInput = true;
            }
        });

        if (!hasInput) {
            showToast('กรุณาระบุจำนวนหรือ IMEI อย่างน้อย 1 รายการ', 'error');
            return;
        }

        const originalHtml = btn.innerHTML;
        try {
            btn.disabled = true;
            btn.innerHTML = '<i class="fa-solid fa-circle-notch fa-spin"></i> กำลังส่ง...';
            const res = await authFetch(`${API_BASE_URL}/po/${_mobReceivePO._id}/scan-item`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ received_items, finalize: true })
            });
            const json = await res.json();
            if (json.success) {
                showToast('ตรวจรับและนำเข้าสต็อกเรียบร้อยแล้ว', 'success');
                if (typeof fetchProducts === 'function') fetchProducts();
                if (typeof loadDashboardData === 'function') loadDashboardData();
                if (navigator.vibrate) navigator.vibrate([10, 40, 10]);
                _mobClearDraft(_mobReceivePO._id);
                _mobCloseConfirmSheet();
                _mobCloseFlow();
                if (typeof loadPOs === 'function') loadPOs();
            } else {
                showToast(json.message || 'เกิดข้อผิดพลาด', 'error');
            }
        } catch (err) {
            console.error(err);
            // ข้อมูลที่คีย์ไว้ยังอยู่ครบใน _mobReceiveData/localStorage — ไม่หายแม้เน็ตหลุด ลองกดใหม่ได้ทันที
            showToast('ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์ได้ ข้อมูลที่คีย์ไว้ยังอยู่ครบ ลองกดใหม่อีกครั้ง', 'error');
        } finally {
            btn.disabled = false;
            btn.innerHTML = originalHtml;
        }
    };

    // ผูกปุ่มนำทางของ step-flow — ผูกครั้งเดียวตอนไฟล์นี้ถูกโหลด (element เหล่านี้อยู่ใน view fragment
    // เดียวกับตารางตรวจรับ ซึ่งโหลดมาก่อนสคริปต์นี้เสมอตามลำดับ loadPageView → loadPageScript)
    const btnMobBack = document.getElementById('btn-receive-mobile-back');
    if (btnMobBack) btnMobBack.addEventListener('click', () => {
        if (_mobReceiveIndex > 0) { _mobReceiveIndex -= 1; _mobShowItemScreen(); }
        else _mobCloseFlow();
    });
    const btnMobNext = document.getElementById('btn-receive-mobile-next');
    if (btnMobNext) btnMobNext.addEventListener('click', () => {
        if (_mobReceiveIndex >= _mobReceiveItems.length - 1) { _mobShowSummaryScreen(); }
        else { _mobReceiveIndex += 1; _mobShowItemScreen(); }
    });
    const btnMobSummaryBack = document.getElementById('btn-receive-mobile-summary-back');
    if (btnMobSummaryBack) btnMobSummaryBack.addEventListener('click', () => {
        _mobReceiveIndex = _mobReceiveItems.length - 1;
        _mobShowItemScreen();
    });
    const btnMobSubmit = document.getElementById('btn-receive-mobile-submit');
    if (btnMobSubmit) btnMobSubmit.addEventListener('click', () => _mobOpenConfirmSheet());
    const btnMobConfirmClose = document.getElementById('btn-receive-mobile-confirm-close');
    if (btnMobConfirmClose) btnMobConfirmClose.addEventListener('click', () => _mobCloseConfirmSheet());
    const mobConfirmOverlay = document.getElementById('receive-mobile-confirm-overlay');
    if (mobConfirmOverlay) mobConfirmOverlay.addEventListener('click', () => _mobCloseConfirmSheet());
    const btnMobConfirmSubmit = document.getElementById('btn-receive-mobile-confirm-submit');
    if (btnMobConfirmSubmit) btnMobConfirmSubmit.addEventListener('click', () => _mobSubmitReceive());

    // ==========================================
    // Connected PO Workflow: แจ้งของถึงสาขา (Sales/Front Store)
    // ตารางเดียวรวมทุกสถานะ + ตัวกรอง + แบ่งหน้า (ตามแบบที่ผู้ใช้กำหนด)
    // ==========================================
    const ARRIVAL_COLS = 7;
    const ARRIVAL_PER_PAGE = 10;
    let _arrivalCache = [];
    let _arrivalDefaultApplied = false;
    let _arrivalPage = 1;
    let _arrivalBound = false;
    // สลับมุมมอง List/Card — จำโหมดไว้ข้ามการเข้าหน้า
    let arrivalViewMode = localStorage.getItem('arrival_view_mode') === 'card' ? 'card' : 'list';

    const arEsc = (s) => String(s == null ? '' : s)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

    const arStateRow = (msg, cls = 'text-ink/50 italic') =>
        `<tr><td colspan="${ARRIVAL_COLS}" class="px-6 py-8 text-center ${cls}">${arEsc(msg)}</td></tr>`;

    const arTableSkeleton = (rows = 6) => {
        const tbody = document.getElementById('table-body-arrival-po');
        if (!tbody) return;
        const bar = (w) => `<div class="h-3.5 ${w} rounded-full bg-skeleton animate-pulse"></div>`;
        tbody.innerHTML = Array.from({ length: rows }).map(() => `
            <tr>
                <td class="px-6 py-4">${bar('w-36')}</td>
                <td class="px-6 py-4">${bar('w-20')}</td>
                <td class="px-6 py-4">${bar('w-full')}</td>
                <td class="px-6 py-4">${bar('w-28')}</td>
                <td class="px-6 py-4">${bar('w-20')}</td>
                <td class="px-6 py-4">${bar('w-24')}</td>
                <td class="px-6 py-4">${bar('w-28')}</td>
            </tr>`).join('');
    };

    // โครงร่างการ์ด — สัดส่วนบล็อกเดินตามโครงจริงของ arrivalCardMarkup ด้านล่าง
    const arCardSkeleton = (count = 8) => {
        const cardsWrap = document.getElementById('arrival-view-cards');
        if (!cardsWrap) return;
        const bar = (w) => `<div class="h-3.5 ${w} rounded-full bg-skeleton animate-pulse"></div>`;
        let html = '';
        for (let i = 0; i < count; i++) {
            html += `
                <div class="elev-card bg-surface-tile-3 rounded-md p-3.5">
                    <div class="flex items-start justify-between gap-2">
                        ${bar('w-28')}
                        ${bar('w-20 h-5')}
                    </div>
                    ${bar('w-24 mt-2.5')}
                    ${bar('w-full mt-3.5 pt-3 border-t border-hairline')}
                    <div class="flex items-center justify-between mt-3.5 pt-3 border-t border-hairline">
                        ${bar('w-20')}
                        ${bar('w-28 h-8')}
                    </div>
                </div>
            `;
        }
        cardsWrap.innerHTML = html;
    };

    const arSkeleton = (rows = 6) => {
        syncViewWrapVisibility('arrival', arrivalViewMode);
        if (arrivalViewMode === 'card') arCardSkeleton(rows); else arTableSkeleton(rows);
    };

    const arDate = (d) => {
        if (!d) return '-';
        const dt = new Date(d);
        if (isNaN(dt)) return '-';
        return `${dt.getDate()}/${dt.getMonth() + 1}/${dt.getFullYear() + 543}`;
    };

    const arSetText = (id, text) => {
        const el = document.getElementById(id);
        if (el) el.textContent = text;
    };

    // สถานะ 4 ระดับตามแบบ: รอจัดส่ง (ฟ้า) → แจ้งถึงร้านแล้ว (เหลืองอำพัน) → นำเข้าสต็อกแล้ว (เขียว) · ยกเลิก (แดง)
    const AR_STATUS = {
        'รอจัดส่ง': { label: 'รอจัดส่ง', hex: '#0A84FF' },
        'ของถึงสาขาแล้ว': { label: 'แจ้งถึงร้านแล้ว', hex: '#FF9F0A' },
        'กำลังตรวจรับ': { label: 'กำลังตรวจรับ', hex: '#FF9F0A' },
        'นำเข้าสำเร็จ': { label: 'นำเข้าสต็อกแล้ว', hex: '#20D500' },
        'รับของครบแล้ว': { label: 'นำเข้าสต็อกแล้ว', hex: '#20D500' },
        'ยกเลิก': { label: 'ยกเลิกแล้ว', hex: '#FE0000' }
    };
    const arStatusConf = (s) => AR_STATUS[s] || { label: s || '-', hex: '#8E8E93' };

    const arStatusBadge = (status) => {
        const c = arStatusConf(status);
        return `<span class="inline-flex items-center px-2.5 py-1 rounded-[0.375rem] text-xs font-medium"
                      style="color:${c.hex};background-color:${c.hex}1F;">${arEsc(c.label)}</span>`;
    };

    const arItemsDesc = (po) => {
        const items = po.items || [];
        if (!items.length) return '-';
        return items.map(i => `${i.product_name} (${i.ordered_qty} ชิ้น)`).join(', ');
    };

    // สภาพ/โมเดลของเครื่องในใบ รวมจำนวนต่อแบบ เช่น ['มือหนึ่ง × 2', 'มือสอง · โมเดลไทย × 3'] — อุปกรณ์เสริมไม่นับ
    const arCondGroups = (po) => {
        const m = new Map();
        (po.items || []).forEach(i => {
            if (i.item_kind === 'accessory') return;
            const label = window.condModelText ? window.condModelText(i.condition, i.model_origin) : '';
            if (!label) return;
            m.set(label, (m.get(label) || 0) + (Number(i.ordered_qty) || 0));
        });
        return [...m].map(([label, n]) => `${label} × ${n}`);
    };

    // ยังแจ้งของถึงไม่ได้เมื่อของยังไม่ออกจากสถานะ "รอจัดส่ง"
    const arCanConfirm = (po) => po.status === 'รอจัดส่ง';

    const arBranchOf = (po) => (po.branch_id && po.branch_id.name) ? po.branch_id.name : '';
    const arBranchId = (po) => po.branch_id ? String(po.branch_id._id || po.branch_id) : '';

    // เติมตัวเลือกตัวกรองจากข้อมูลจริงที่โหลดมา
    const arFillFilters = () => {
        const st = document.getElementById('arrival-filter-status');
        if (st && st.options.length <= 1) {
            const seen = [];
            _arrivalCache.forEach(po => { if (!seen.includes(po.status)) seen.push(po.status); });
            st.innerHTML = '<option value="">สถานะทั้งหมด</option>' +
                seen.map(s => `<option value="${arEsc(s)}">${arEsc(arStatusConf(s).label)}</option>`).join('');
        }
        const br = document.getElementById('arrival-filter-branch');
        if (br) {
            const keep = br.value;
            const map = new Map();
            _arrivalCache.forEach(po => { const id = arBranchId(po); if (id && arBranchOf(po)) map.set(id, arBranchOf(po)); });
            br.innerHTML = '<option value="">เลือกสาขา</option>' +
                [...map.entries()].sort((a, b) => a[1].localeCompare(b[1], 'th'))
                    .map(([id, name]) => `<option value="${arEsc(id)}">${arEsc(name)}</option>`).join('');
            br.value = keep;
        }
    };

    const arFilters = () => ({
        q: (document.getElementById('arrival-search')?.value || '').trim().toLowerCase(),
        status: document.getElementById('arrival-filter-status')?.value || '',
        branch: document.getElementById('arrival-filter-branch')?.value || '',
        start: document.getElementById('arrival-filter-start')?.value || '',
        end: document.getElementById('arrival-filter-end')?.value || ''
    });

    // ชิปตัวกรองที่ใช้อยู่ (ข้อ 11.5 — ลบได้เฉพาะตอนคลิกกากบาท)
    const arRenderChips = () => {
        const box = document.getElementById('arrival-active-filters');
        if (!box) return;
        box.innerHTML = '';
        const f = arFilters();
        const brSel = document.getElementById('arrival-filter-branch');

        const chips = [];
        if (f.q) chips.push({ key: 'arrival-search', label: `ค้นหา: ${f.q}` });
        if (f.status) chips.push({ key: 'arrival-filter-status', label: `สถานะ: ${arStatusConf(f.status).label}` });
        if (f.branch) {
            const opt = brSel ? brSel.querySelector(`option[value="${f.branch}"]`) : null;
            chips.push({ key: 'arrival-filter-branch', label: `สาขา: ${opt ? opt.textContent : f.branch}` });
        }
        if (f.start) chips.push({ key: 'arrival-filter-start', label: `ตั้งแต่: ${arDate(f.start)}` });
        if (f.end) chips.push({ key: 'arrival-filter-end', label: `ถึง: ${arDate(f.end)}` });

        const clearOne = (id) => {
            const el = document.getElementById(id);
            if (el) el.value = '';
            _arrivalPage = 1;
            renderArrivalTable();
        };

        chips.forEach(c => {
            const chip = document.createElement('button');
            chip.type = 'button';
            chip.className = 'elev-card px-4 py-2.5 rounded-xl bg-panel/40 ' +
                'text-ink text-sm font-medium transition-colors flex items-center gap-2 cursor-pointer';
            chip.innerHTML = `<span>${arEsc(c.label)}</span><i class="fa-solid fa-xmark text-[10px] opacity-80"></i>`;
            chip.setAttribute('aria-label', `ลบตัวกรอง ${c.label}`);
            chip.addEventListener('click', (e) => {
                if (!e.target.closest('i.fa-xmark')) return;
                clearOne(c.key);
            });
            box.appendChild(chip);
        });

        // ปุ่มล้างทั้งหมดโผล่เมื่อมีตัวกรองมากกว่า 1 ตัวเท่านั้น
        if (chips.length > 1) {
            const clearAll = document.createElement('button');
            clearAll.type = 'button';
            clearAll.className = 'px-2.5 py-1 bg-red-500/10 hover:bg-red-500/15 text-red-300 ' +
                'rounded-full text-xs font-medium ring-1 ring-red-500/30 transition-colors cursor-pointer';
            clearAll.textContent = 'ล้างทั้งหมด';
            clearAll.addEventListener('click', () => {
                ['arrival-search', 'arrival-filter-status', 'arrival-filter-branch',
                    'arrival-filter-start', 'arrival-filter-end'].forEach(id => {
                        const el = document.getElementById(id);
                        if (el) el.value = '';
                    });
                _arrivalPage = 1;
                renderArrivalTable();
            });
            box.appendChild(clearAll);
        }
    };

    // จุดแบ่งหน้า — กดเลือกหน้าได้ ถ้าหน้าเยอะจะสลับเป็นปุ่มก่อนหน้า/ถัดไป
    const arRenderPagination = (totalPages) => {
        const box = document.getElementById('arrival-pagination');
        if (!box) return;
        box.innerHTML = '';
        if (totalPages <= 1) return;

        const go = (p) => { _arrivalPage = p; renderArrivalTable(); };

        if (totalPages <= 8) {
            for (let p = 1; p <= totalPages; p++) {
                const dot = document.createElement('button');
                dot.type = 'button';
                const on = p === _arrivalPage;
                dot.className = `rounded-full transition-all cursor-pointer ${on
                    ? 'w-2.5 h-2.5 bg-primary' : 'w-2 h-2 bg-ink/30 hover:bg-ink/60'}`;
                dot.setAttribute('aria-label', `ไปหน้า ${p}`);
                dot.setAttribute('aria-current', on ? 'page' : 'false');
                dot.addEventListener('click', () => go(p));
                box.appendChild(dot);
            }
            return;
        }

        const mk = (label, page, disabled) => {
            const b = document.createElement('button');
            b.type = 'button';
            b.disabled = !!disabled;
            b.className = 'px-3 py-2 bg-panel/40 cursor-pointer text-ink flex items-center gap-1.5 ' +
                'rounded-[0.5rem] text-sm hover:bg-skeleton transition-colors disabled:opacity-30 disabled:pointer-events-none';
            b.innerHTML = label;
            b.addEventListener('click', () => go(page));
            return b;
        };
        box.appendChild(mk('<i class="fa-solid fa-chevron-left text-xs"></i> ก่อนหน้า', _arrivalPage - 1, _arrivalPage <= 1));
        const info = document.createElement('span');
        info.className = 'elev-field px-4 py-2 bg-field text-ink rounded-[0.5rem] text-sm font-mono';
        info.textContent = `${_arrivalPage} / ${totalPages}`;
        box.appendChild(info);
        box.appendChild(mk('ถัดไป <i class="fa-solid fa-chevron-right text-xs"></i>', _arrivalPage + 1, _arrivalPage >= totalPages));
    };

    // แสดงรายละเอียดการรับสินค้าของ PO ที่แจ้งของถึงร้านแล้ว (เรียกจากปุ่ม "ดูรายละเอียด" — สถานะไม่ใช่ "รอจัดส่ง")
    // กู้คืนจาก Backup/js/page-po-accounting.js — ฟังก์ชันนี้เคยถูกลบหายระหว่างจัดระเบียบไฟล์ก่อนหน้า
    // ทำให้ปุ่มพัง (ReferenceError) มาตลอดทั้งโหมด list และ card จนกว่าจะกู้คืนตรงนี้
    const showCompletedPODetails = (po) => {
        let itemsHtml = `
            <div class="text-left space-y-3 font-sans max-h-[350px] overflow-y-auto pr-1">
                <div class="flex justify-between items-center border-b border-hairline pb-2 mb-2">
                    <span class="text-body-muted text-xs">เลขที่สั่งซื้อ: <strong class="text-ink font-mono text-sm">${arEsc(po.po_number)}</strong></span>
                    <span class="text-body-muted text-xs">ซัพพลายเออร์: <strong class="text-ink">${arEsc(po.supplier_name)}</strong></span>
                </div>
        `;

        (po.items || []).forEach(item => {
            const hasImeis = item.track_imei && Array.isArray(item.imeis_scanned) && item.imeis_scanned.length > 0;
            itemsHtml += `
                <div class="bg-surface-tile-3 border border-hairline rounded-xl p-3 space-y-2">
                    <div class="flex justify-between items-center">
                        <span class="text-sm font-bold text-ink flex items-center gap-1.5 font-sans">
                            <i class="${item.track_imei ? 'fa-solid fa-mobile-screen text-ink' : 'fa-solid fa-plug text-ink'} text-xs"></i>
                            ${arEsc(item.product_name)}
                        </span>
                        <span class="text-xs font-semibold px-2 py-0.5 rounded-full bg-surface-chip text-emerald-400 border border-hairline">
                            ครบ ${item.ordered_qty} ชิ้น
                        </span>
                    </div>
            `;

            if (hasImeis) {
                itemsHtml += `<div class="flex flex-wrap gap-1.5 pt-1">`;
                item.imeis_scanned.forEach(imei => {
                    itemsHtml += `<span class="bg-surface-chip border border-hairline text-body-muted px-2 py-0.5 rounded text-[10px] font-mono select-all tracking-tight hover:text-ink transition-colors">${arEsc(imei)}</span>`;
                });
                itemsHtml += `</div>`;
            } else if (item.track_imei) {
                itemsHtml += `<div class="text-xs text-rose-400 italic font-sans">ไม่มีหมายเลข IMEI ที่ถูกบันทึก</div>`;
            } else {
                itemsHtml += `<div class="text-[11px] text-body-muted italic font-sans">สินค้าอุปกรณ์เสริม/ทั่วไป ไม่ต้องสแกน IMEI</div>`;
            }

            itemsHtml += `</div>`;
        });

        itemsHtml += `</div>`;

        // แก้ไขข้อมูลการรับได้เฉพาะใบที่ยังไม่นำเข้าสต็อกสำเร็จ
        const isEditable = po.status !== 'นำเข้าสำเร็จ' && po.status !== 'รับของครบแล้ว';

        showConfirm('รายละเอียดการรับสินค้า', itemsHtml, () => { }, 'ปิดหน้าต่าง', 'info');

        const cancelBtn = document.getElementById('confirm-cancel-btn');

        if (isEditable && cancelBtn) {
            cancelBtn.style.display = 'block';
            cancelBtn.textContent = 'แก้ไขข้อมูลการรับ';
            cancelBtn.className = 'flex-1 py-2.5 rounded-pill text-sm font-bold text-body-muted bg-surface-chip hover:bg-surface-tile-2 hover:text-ink transition-all active:scale-[0.98]';
            cancelBtn.onclick = () => {
                const modal = document.getElementById('custom-confirm-modal');
                if (modal) {
                    modal.classList.add('opacity-0', 'pointer-events-none');
                    setTimeout(() => modal.classList.add('hidden'), 300);
                }
                openArrivalModal(po);
            };
        } else if (cancelBtn) {
            cancelBtn.style.display = 'none';
        }
    };

    // ปุ่มจัดการ — ใช้ร่วมกันทั้งแถวตารางและการ์ด (ยืนยันของถึงร้าน ถ้ายังรอจัดส่ง ไม่งั้นดูรายละเอียดอย่างเดียว)
    const arActionButtonHtml = (po, extraClass = '') => {
        const btnClass = `px-4 py-2 bg-chip/60 hover:bg-skeleton text-ink text-xs font-medium ` +
            `rounded-[0.5rem] transition-colors cursor-pointer whitespace-nowrap ${extraClass}`;
        return arCanConfirm(po)
            ? `<button type="button" class="btn-confirm-arrival ${btnClass}" data-id="${arEsc(po._id)}"
                    aria-label="ยืนยันของถึงร้าน ใบสั่งซื้อ ${arEsc(po.po_number)}">ยืนยันของถึงร้าน</button>`
            : `<button type="button" class="btn-view-arrival-details ${btnClass}" data-id="${arEsc(po._id)}"
                    aria-label="ดูรายละเอียดใบสั่งซื้อ ${arEsc(po.po_number)}">ดูรายละเอียด</button>`;
    };

    const arrivalRowMarkup = (po) => {
        const desc = arItemsDesc(po);
        return `
        <tr class="hover:bg-divider transition-colors">
            <td class="px-6 py-4"><span class="font-mono font-semibold text-accent-ink">${arEsc(po.po_number)}</span></td>
            <td class="px-6 py-4 text-ink">${arEsc(po.supplier_name || '-')}</td>
            <td class="px-6 py-4">
                <span class="text-ink block max-w-[360px] truncate" title="${arEsc(desc)}">${arEsc(desc)}</span>
            </td>
            <td class="px-6 py-4 text-ink/70 text-xs">${arCondGroups(po).map(g => `<span class="block">${arEsc(g)}</span>`).join('') || '-'}</td>
            <td class="px-6 py-4 text-ink">${arEsc(arDate(po.createdAt))}</td>
            <td class="px-6 py-4">${arStatusBadge(po.status)}</td>
            <td class="px-6 py-4 text-right">
                <div class="flex items-center justify-end gap-1">${arActionButtonHtml(po)}</div>
            </td>
        </tr>`;
    };

    // การ์ด — โครง: หัว (เลขที่ PO / สถานะ) · Supplier · รายการสินค้า (truncate) · footer (วันที่สร้าง + ปุ่มจัดการเต็มความกว้าง)
    const arrivalCardMarkup = (po) => {
        const desc = arItemsDesc(po);
        return `
        <div class="elev-card bg-surface-tile-3 rounded-md p-3.5">
            <div class="flex items-start justify-between gap-2">
                <span class="font-mono font-semibold text-accent-ink truncate">${arEsc(po.po_number)}</span>
                <div class="shrink-0">${arStatusBadge(po.status)}</div>
            </div>
            <p class="text-ink font-medium mt-2.5 truncate">${arEsc(po.supplier_name || '-')}</p>
            <p class="text-xs text-ink/70 mt-3.5 pt-3 border-t border-hairline truncate" title="${arEsc(desc)}">${arEsc(desc)}</p>
            ${arCondGroups(po).length ? `<p class="text-xs text-ink/70 mt-1.5">${arEsc(arCondGroups(po).join(' / '))}</p>` : ''}
            <div class="flex items-center justify-between mt-3.5 pt-3 border-t border-hairline gap-2">
                <span class="text-xs text-ink/70 shrink-0">${arEsc(arDate(po.createdAt))}</span>
                ${arActionButtonHtml(po, 'w-full max-w-[60%] text-center')}
            </div>
        </div>`;
    };

    // ใบสั่งซื้อที่ผ่านตัวกรองปัจจุบัน — ใช้ทั้งวาดตารางและส่งออก
    const arFilteredRows = () => {
        const f = arFilters();
        const startTs = f.start ? new Date(`${f.start}T00:00:00`).getTime() : null;
        const endTs = f.end ? new Date(`${f.end}T23:59:59`).getTime() : null;

        return _arrivalCache.filter(po => {
            if (f.status && po.status !== f.status) return false;
            if (f.branch && arBranchId(po) !== f.branch) return false;
            if (startTs || endTs) {
                const ts = new Date(po.createdAt).getTime();
                if (isNaN(ts)) return false;
                if (startTs && ts < startTs) return false;
                if (endTs && ts > endTs) return false;
            }
            if (!f.q) return true;
            return [po.po_number, po.supplier_name, arBranchOf(po), arItemsDesc(po)]
                .filter(Boolean).join(' ').toLowerCase().includes(f.q);
        });
    };

    const renderArrivalTable = () => {
        const tbody = document.getElementById('table-body-arrival-po');
        const cardsWrap = document.getElementById('arrival-view-cards');
        if (!tbody) return;

        const listWrap = document.getElementById('arrival-view-list-wrap');
        if (listWrap) listWrap.classList.toggle('hidden', arrivalViewMode !== 'list');
        if (cardsWrap) cardsWrap.classList.toggle('hidden', arrivalViewMode !== 'card');

        arRenderChips();
        const rows = arFilteredRows();

        arSetText('arrival-result-count',
            _arrivalCache.length ? `แสดง ${rows.length} จาก ${_arrivalCache.length} รายการ` : '');

        if (!rows.length) {
            const msg = _arrivalCache.length ? 'ไม่พบใบสั่งซื้อที่ตรงกับตัวกรอง' : 'ยังไม่มีใบสั่งซื้อในระบบ';
            tbody.innerHTML = arStateRow(msg);
            if (cardsWrap) cardsWrap.innerHTML = `<div class="col-span-full py-12 text-center text-ink/50 italic">${arEsc(msg)}</div>`;
            arRenderPagination(0);
            return;
        }

        const totalPages = Math.max(1, Math.ceil(rows.length / ARRIVAL_PER_PAGE));
        if (_arrivalPage > totalPages) _arrivalPage = totalPages;
        const pageRows = rows.slice((_arrivalPage - 1) * ARRIVAL_PER_PAGE, _arrivalPage * ARRIVAL_PER_PAGE);

        if (arrivalViewMode === 'card') {
            cardsWrap.innerHTML = pageRows.map(arrivalCardMarkup).join('');
            tbody.innerHTML = '';
        } else {
            tbody.innerHTML = pageRows.map(arrivalRowMarkup).join('');
            if (cardsWrap) cardsWrap.innerHTML = '';
        }

        const activeContainer = arrivalViewMode === 'card' ? cardsWrap : tbody;
        const byId = (id) => pageRows.find(p => String(p._id) === String(id));
        activeContainer.querySelectorAll('.btn-confirm-arrival').forEach(btn =>
            btn.addEventListener('click', (e) => { e.stopPropagation(); const po = byId(btn.dataset.id); if (po) openArrivalModal(po); }));
        activeContainer.querySelectorAll('.btn-view-arrival-details').forEach(btn =>
            btn.addEventListener('click', (e) => { e.stopPropagation(); const po = byId(btn.dataset.id); if (po) showCompletedPODetails(po); }));

        arRenderPagination(totalPages);
    };

    const loadArrivalPOs = async () => {
        const tbody = document.getElementById('table-body-arrival-po');
        if (!tbody) return;

        // ผูก listener ครั้งเดียว (loadPageView แทรก HTML ครั้งเดียว)
        if (!_arrivalBound) {
            _arrivalBound = true;
            const s = document.getElementById('arrival-search');
            if (s) {
                let t = null;
                s.addEventListener('input', () => {
                    clearTimeout(t);
                    t = setTimeout(() => { _arrivalPage = 1; renderArrivalTable(); }, 200);
                });
            }
            // ส่งออกใบสั่งซื้อที่แสดงอยู่ (หลังกรอง ทุกหน้า) — 1 แถวต่อ 1 รายการสินค้า
            window.bindExportMenu('arrival-export-wrap', (format) => {
                const rows = [];
                arFilteredRows().forEach(po => {
                    const base = [po.po_number || '', po.supplier_name || '', arBranchOf(po), arDate(po.createdAt), arStatusConf(po.status).label];
                    const items = po.items && po.items.length ? po.items : [null];
                    items.forEach(i => rows.push([...base, i ? (i.product_name || '') : '', i ? Number(i.ordered_qty) || 0 : '']));
                });
                window.exportTableData(format, {
                    title: 'แจ้งของถึงสาขา',
                    sheetName: 'แจ้งของถึงสาขา',
                    header: ['เลขที่ PO', 'Supplier', 'สาขา', 'วันที่สร้าง', 'สถานะ', 'สินค้า', 'จำนวนที่สั่ง'],
                    numCols: [6],
                    rows
                });
            });
            ['arrival-filter-status', 'arrival-filter-branch', 'arrival-filter-start', 'arrival-filter-end']
                .forEach(id => {
                    const el = document.getElementById(id);
                    if (el) el.addEventListener('change', () => { _arrivalPage = 1; renderArrivalTable(); });
                });

            // โมดัลแจ้งสินค้านอกระบบ PO
            const openBtn = document.getElementById('btn-open-nonpo-modal');
            const closeBtn = document.getElementById('btn-close-nonpo-modal');
            const modal = document.getElementById('modal-nonpo-arrival');
            if (openBtn && modal) {
                openBtn.addEventListener('click', async () => {
                    modal.classList.remove('opacity-0', 'pointer-events-none');
                    // เรนเดอร์ตัวเลือกใหม่ทุกครั้งที่เปิด — ถ้าเรียกแค่ตอนสลับเข้าหน้า
                    // แล้ว masterDataCache ยังมาไม่ถึง กลุ่ม pill จะว่างถาวรและเลือกอะไรไม่ได้เลย
                    if (typeof window.ensureMasterDataLoaded === 'function') {
                        await window.ensureMasterDataLoaded();
                    }
                    window.populateArrivalPickers();
                    window.npBindScrollButtons();
                });
            }
            if (closeBtn && modal) {
                closeBtn.addEventListener('click', () => {
                    modal.classList.add('opacity-0', 'pointer-events-none');
                    window.npCancelEdit();   // ปิดแล้วต้องไม่ค้างโหมดแก้ไขไว้
                });
            }
            const cancelEditBtn = document.getElementById('btn-cancel-arrival-edit');
            if (cancelEditBtn) {
                cancelEditBtn.addEventListener('click', () => window.npExitEditAndClear());
            }

            // สลับมุมมอง List/Card — ผูกในบล็อกนี้เพราะรับประกันแล้วว่ารันครั้งเดียว (ดูคอมเมนต์ด้านบน)
            const arrivalViewListBtn = document.getElementById('arrival-view-list');
            const arrivalViewCardBtn = document.getElementById('arrival-view-card');
            if (arrivalViewListBtn && arrivalViewCardBtn) {
                const syncArrivalViewButtons = (mode) => window.syncViewToggleButtons(arrivalViewListBtn, arrivalViewCardBtn, mode);
                const applyArrivalViewMode = (mode) => {
                    arrivalViewMode = mode;
                    localStorage.setItem('arrival_view_mode', mode);
                    syncArrivalViewButtons(mode);
                    renderArrivalTable();
                };
                arrivalViewListBtn.addEventListener('click', () => applyArrivalViewMode('list'));
                arrivalViewCardBtn.addEventListener('click', () => applyArrivalViewMode('card'));
                syncArrivalViewButtons(arrivalViewMode);
            }
        }

        arSkeleton();

        try {
            const res = await authFetch(`${API_BASE_URL}/purchase-orders`);
            const json = await res.json();
            if (!json.success) {
                _arrivalCache = [];
                tbody.innerHTML = arStateRow(json.message || 'ดึงข้อมูลใบสั่งซื้อไม่สำเร็จ', 'text-red-400');
                arSetText('arrival-result-count', '');
                return;
            }
            _arrivalCache = json.data || [];
            arFillFilters();
            // ค่าเริ่มต้น = "รอจัดส่ง" (ใบที่รอแจ้งของถึงสาขา) — ตั้งครั้งแรกครั้งเดียว เลือก "สถานะทั้งหมด" เองได้ภายหลัง
            if (!_arrivalDefaultApplied) {
                _arrivalDefaultApplied = true;
                const stSel = document.getElementById('arrival-filter-status');
                if (stSel && [...stSel.options].some(o => o.value === 'รอจัดส่ง')) stSel.value = 'รอจัดส่ง';
            }
            renderArrivalTable();
        } catch (e) {
            console.error(e);
            _arrivalCache = [];
            tbody.innerHTML = arStateRow('เกิดข้อผิดพลาดในการโหลดข้อมูล', 'text-red-400');
            arSetText('arrival-result-count', '');
        }
    };
    // switchView ใน script.js เรียกผ่านชื่อ global (typeof loadArrivalPOs) จึงต้อง export ออกไป
    window.loadArrivalPOs = loadArrivalPOs;

    // ---------- กลุ่ม pill / swatch ของฟอร์มแจ้งสินค้านอกระบบ PO (DESIGN.md ข้อ 11.9, 11.14) ----------
    // สัญญาเดียวกับ .filter-pill ในหน้า #stock: ค่าจริงเก็บใน <select class="hidden"> ที่ data-target ชี้ไป
    // แล้ว dispatch change — ตัวส่งฟอร์มเดิมใน script.js จึงอ่านค่าทางเดิมได้โดยไม่ต้องแก้
    const NP_PILL_BASE = 'flex-shrink-0 px-4 py-2.5 bg-field rounded-xl text-sm transition-colors cursor-pointer filter-pill';
    const NP_PILL_OFF = 'border border-line text-body-muted hover:border-accent-ink hover:text-ink';
    const NP_PILL_ON = 'border border-accent-ink text-accent-ink apple-active-neutral';

    // ตั้งค่าให้ <select> โดยกันกรณีค่าที่บันทึกไว้ถูกลบออกจากข้อมูลพื้นฐานไปแล้ว
    // ถ้าไม่เติม <option> ให้ ช่องจะเด้งกลับเป็นตัวเลือกว่าง แล้วค่าเดิมหายตอนบันทึก
    const npSetSelectValue = (selectId, value) => {
        const sel = document.getElementById(selectId);
        if (!sel) return;
        const v = value || '';
        if (v && !sel.querySelector(`option[value="${CSS.escape(v)}"]`)) {
            const opt = document.createElement('option');
            opt.value = v;
            opt.textContent = `${v} (ไม่มีในข้อมูลพื้นฐานแล้ว)`;
            sel.appendChild(opt);
        }
        sel.value = v;
    };

    const npSetPillValue = (containerId, targetId, value) => {
        const container = document.getElementById(containerId);
        const target = document.getElementById(targetId);
        if (!container) return;

        // ค่าที่เคยบันทึกไว้อาจถูกลบออกจากข้อมูลพื้นฐานไปแล้ว ถ้าไม่มี pill รองรับ
        // การกดแก้ไขจะเห็นเป็นช่องว่าง แล้วพอกดบันทึกค่าเดิมจะหายไปเงียบๆ
        // จึงเติม pill ชั่วคราวให้ค่านั้นเพื่อให้เห็นและถูกส่งกลับไปตามเดิม
        if (value && !container.querySelector(`.filter-pill[data-value="${CSS.escape(value)}"]`)) {
            const ghost = document.createElement('button');
            ghost.type = 'button';
            ghost.className = `${NP_PILL_BASE} ${NP_PILL_OFF}`;
            ghost.dataset.target = targetId;
            ghost.dataset.value = value;
            ghost.dataset.ghost = '1';
            ghost.title = 'ค่านี้ไม่มีอยู่ในข้อมูลพื้นฐานแล้ว';
            ghost.textContent = value;
            ghost.addEventListener('click', () => {
                const already = ghost.classList.contains('active');
                npSetPillValue(containerId, targetId, already ? '' : value);
            });
            container.appendChild(ghost);
            if (target && !target.querySelector(`option[value="${CSS.escape(value)}"]`)) {
                const opt = document.createElement('option');
                opt.value = value;
                opt.textContent = value;
                target.appendChild(opt);
            }
        }

        container.querySelectorAll('.filter-pill').forEach(p => {
            const on = p.dataset.value === value;
            p.className = `${NP_PILL_BASE} ${on ? NP_PILL_ON : NP_PILL_OFF}`;
            p.classList.toggle('active', on);
            p.setAttribute('aria-pressed', String(on));
        });
        if (target) {
            target.value = value || '';
            target.dispatchEvent(new Event('change'));
        }
    };

    const npRenderPills = (containerId, targetId, items) => {
        const container = document.getElementById(containerId);
        const target = document.getElementById(targetId);
        if (!container || !target) return;

        // <select class="hidden"> ต้องมี option ครบ ไม่งั้น select.value = ... จะไม่ติด
        target.innerHTML = '<option value=""></option>' +
            (items || []).map(i => `<option value="${arEsc(i.name)}">${arEsc(i.name)}</option>`).join('');

        container.innerHTML = '';
        (items || []).forEach(item => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = `${NP_PILL_BASE} ${NP_PILL_OFF}`;
            btn.dataset.target = targetId;
            btn.dataset.value = item.name;
            btn.setAttribute('aria-pressed', 'false');
            btn.textContent = item.name;
            // กด pill ที่เลือกอยู่ซ้ำ = ยกเลิกการเลือก (ฟอร์มนี้ไม่มีปุ่ม "ทั้งหมด")
            btn.addEventListener('click', () => {
                const already = btn.classList.contains('active');
                npSetPillValue(containerId, targetId, already ? '' : item.name);
            });
            container.appendChild(btn);
        });
    };

    // จานสี — สีมาจากตัวแปลงกลาง window.resolveProductColorHex เท่านั้น (ข้อ 11.14)
    const npRenderSwatches = (containerId, targetId, items) => {
        const container = document.getElementById(containerId);
        const target = document.getElementById(targetId);
        if (!container || !target) return;

        target.innerHTML = '<option value=""></option>' +
            (items || []).map(i => `<option value="${arEsc(i.name)}">${arEsc(i.name)}</option>`).join('');

        container.innerHTML = '';
        (items || []).forEach(item => {
            const hex = (typeof window.toSixDigitHex === 'function' && typeof window.resolveProductColorHex === 'function')
                ? window.toSixDigitHex(window.resolveProductColorHex(item.name, item))
                : '#8E8E93';

            const wrap = document.createElement('button');
            wrap.type = 'button';
            wrap.className = 'np-swatch flex flex-col items-center gap-1 shrink-0 cursor-pointer';
            wrap.dataset.value = item.name;
            wrap.setAttribute('aria-pressed', 'false');
            wrap.setAttribute('aria-label', `เลือกสี ${item.name}`);
            wrap.innerHTML = `
                <span class="border-2 border-transparent np-swatch-dot w-7 h-7 rounded-full transition-all"
                      style="background-color:${hex};"></span>
                <span class="np-swatch-label text-[10px] text-body-muted whitespace-nowrap transition-colors">${arEsc(item.name)}</span>`;

            wrap.addEventListener('click', () => {
                const already = wrap.getAttribute('aria-pressed') === 'true';
                npSetSwatchValue(containerId, targetId, already ? '' : item.name);
            });
            container.appendChild(wrap);
        });
    };

    const npSetSwatchValue = (containerId, targetId, value) => {
        const container = document.getElementById(containerId);
        const target = document.getElementById(targetId);
        if (!container) return;

        // เหตุผลเดียวกับ npSetPillValue — สีที่ถูกลบออกจากข้อมูลพื้นฐานต้องยังเห็นและไม่หายตอนบันทึก
        if (value && !container.querySelector(`.np-swatch[data-value="${CSS.escape(value)}"]`)) {
            const hex = (typeof window.toSixDigitHex === 'function' && typeof window.resolveProductColorHex === 'function')
                ? window.toSixDigitHex(window.resolveProductColorHex(value, null))
                : '#8E8E93';
            const ghost = document.createElement('button');
            ghost.type = 'button';
            ghost.className = 'np-swatch flex flex-col items-center gap-1 shrink-0 cursor-pointer';
            ghost.dataset.value = value;
            ghost.dataset.ghost = '1';
            ghost.title = 'สีนี้ไม่มีอยู่ในข้อมูลพื้นฐานแล้ว';
            ghost.setAttribute('aria-pressed', 'false');
            ghost.setAttribute('aria-label', `เลือกสี ${value}`);
            ghost.innerHTML = `
                <span class="border-2 border-transparent np-swatch-dot w-7 h-7 rounded-full transition-all"
                      style="background-color:${hex};"></span>
                <span class="np-swatch-label text-[10px] text-body-muted whitespace-nowrap transition-colors">${arEsc(value)}</span>`;
            ghost.addEventListener('click', () => {
                const already = ghost.getAttribute('aria-pressed') === 'true';
                npSetSwatchValue(containerId, targetId, already ? '' : value);
            });
            container.appendChild(ghost);
            if (target && !target.querySelector(`option[value="${CSS.escape(value)}"]`)) {
                const opt = document.createElement('option');
                opt.value = value;
                opt.textContent = value;
                target.appendChild(opt);
            }
        }

        container.querySelectorAll('.np-swatch').forEach(w => {
            const on = w.dataset.value === value;
            w.setAttribute('aria-pressed', String(on));
            const dot = w.querySelector('.np-swatch-dot');
            const label = w.querySelector('.np-swatch-label');
            if (dot) {
                // เดิม classList.toggle('ring-2', 'ring-accent-ink', on) ส่ง 3 อาร์กิวเมนต์
                // ทั้งที่ toggle() รับแค่ (token, force) — 'ring-accent-ink' เลยกลายเป็นค่า force
                // (string ไม่ว่าง = truthy เสมอ) ring-2 จึงถูกเติมค้างตลอดโดยไม่สนใจ on เลย
                // และ ring-accent-ink ไม่เคยถูกเติมเป็นคลาสจริงสักครั้ง ต้องแยกเรียกทีละคลาส
                dot.classList.toggle('ring-2', on);
                dot.classList.toggle('ring-accent-ink', on);
                dot.classList.toggle('apple-active-neutral', on);
                dot.classList.toggle('border-transparent', !on);
            }
            if (label) {
                label.classList.toggle('text-accent-ink', on);
                label.classList.toggle('text-body-muted', !on);
            }
        });
        if (target) {
            target.value = value || '';
            target.dispatchEvent(new Event('change'));
        }
    };

    // เติมตัวเลือกทั้งฟอร์มจาก masterDataCache
    window.populateArrivalPickers = () => {
        const md = window.masterDataCache;
        if (!md) return;
        // เรนเดอร์ใหม่สร้าง pill ทั้งแถวใหม่หมด จึงต้องจำค่าที่เลือกอยู่แล้วใส่กลับ
        const keepPicked = {};
        ['arrival-type-name', 'arrival-condition-name', 'arrival-color-name',
            'arrival-capacity-name', 'arrival-unit-name'].forEach(id => {
                const el = document.getElementById(id);
                if (el) keepPicked[id] = el.value;
            });
        const sel = document.getElementById('arrival-product-name');
        if (sel) {
            const keep = sel.value;
            sel.innerHTML = '<option value="">ระบุชื่อ</option>' +
                (md.productNames || []).map(i => `<option value="${arEsc(i.name)}">${arEsc(i.name)}</option>`).join('');
            npSetSelectValue('arrival-product-name', keep);
        }

        const supSel = document.getElementById('arrival-supplier-name');
        if (supSel) {
            const keep = supSel.value;
            supSel.innerHTML = '<option value="">เลือก Supplier</option>' +
                (md.suppliers || []).map(i => `<option value="${arEsc(i.name)}">${arEsc(i.name)}</option>`).join('');
            npSetSelectValue('arrival-supplier-name', keep);
        }
        npRenderPills('arrival-type-pills', 'arrival-type-name', md.productTypes);
        npRenderPills('arrival-condition-pills', 'arrival-condition-name', md.productConditions);
        npRenderSwatches('arrival-color-swatches', 'arrival-color-name', md.productColors);
        npRenderPills('arrival-capacity-pills', 'arrival-capacity-name', md.productCapacities);
        npRenderPills('arrival-unit-pills', 'arrival-unit-name', md.productUnits);

        npSetPillValue('arrival-type-pills', 'arrival-type-name', keepPicked['arrival-type-name'] || '');
        npSetPillValue('arrival-condition-pills', 'arrival-condition-name', keepPicked['arrival-condition-name'] || '');
        npSetSwatchValue('arrival-color-swatches', 'arrival-color-name', keepPicked['arrival-color-name'] || '');
        npSetPillValue('arrival-capacity-pills', 'arrival-capacity-name', keepPicked['arrival-capacity-name'] || '');
        npSetPillValue('arrival-unit-pills', 'arrival-unit-name', keepPicked['arrival-unit-name'] || '');
    };

    // ---------- การ์ด "รายการแจ้งล่าสุดของฉัน" ----------
    const NP_STATUS = {
        'รอดำเนินการ': { bg: 'bg-orange-500/[0.12]', text: 'text-orange-400' },
        'อนุมัติแล้ว': { bg: 'bg-state-ok-tint/[0.12]', text: 'text-state-ok' },
        'ปฏิเสธ': { bg: 'bg-state-danger/[0.12]', text: 'text-state-danger' }
    };

    const npInfoRow = (label, value, extra = '') => value
        ? `<p class="text-xs text-ink/70">${arEsc(label)} : ${extra}<span class="text-ink">${arEsc(value)}</span></p>`
        : '';

    // แยกจาก npInfoRow เพราะราคา 0 เป็นค่าที่ถูกต้อง แต่ falsy — npInfoRow จะกลืนหายไป
    const npPriceRow = (label, value) => (value === 0 || value)
        ? `<p class="text-xs text-ink/70">${arEsc(label)} : <span class="text-ink font-mono">฿${Number(value).toLocaleString('th-TH')}</span></p>`
        : '';

    window.renderMyArrivalReports = (list) => {
        const box = document.getElementById('my-arrival-reports');
        if (!box) return;

        if (!list || !list.length) {
            box.innerHTML = '<p class="py-10 text-center text-ink/50 italic text-sm">ยังไม่มีรายการแจ้งของคุณ</p>';
            return;
        }

        box.innerHTML = list.map(item => {
            const imeis = item.imeis || [];
            const shown = imeis.slice(0, 4);
            const rest = imeis.length - shown.length;
            const tone = NP_STATUS[item.status] || NP_STATUS['รอดำเนินการ'];
            // แก้ไข/ลบ ได้เฉพาะรายการที่ยังรอดำเนินการ (ตรงกับที่ฝั่งเซิร์ฟเวอร์บังคับไว้)
            const editable = item.status === 'รอดำเนินการ';

            const colorDot = item.color_name && typeof window.productColorDot === 'function'
                ? window.productColorDot(item.color_name, null)
                : '';

            return `
            <div class="elev-field bg-field rounded-xl p-4">
                <div class="flex items-start justify-between gap-2">
                    <h4 class="text-base font-semibold text-ink truncate" title="${arEsc(item.product_name)}">${arEsc(item.product_name)}</h4>
                    <span class="px-2 py-0.5 rounded-[0.375rem] text-[10px] font-medium shrink-0 ${tone.bg} ${escHtml(tone.text)}">${arEsc(item.status)}</span>
                </div>
                <div class="mt-2 space-y-1">
                    ${npInfoRow('ประเภทสินค้า', item.type_name)}
                    ${npInfoRow('สภาพ', item.condition_name)}
                    ${item.color_name ? `<p class="text-xs text-ink/70 flex items-center gap-1.5">
                        <span>สี :</span>
                        <span class="border border-transparent w-4 h-4 rounded-full shrink-0 border border-gray-400 ring-1 ring-ink/25 flex items-center justify-center">${colorDot}</span>
                        <span class="text-ink">${arEsc(item.color_name)}</span>
                    </p>` : ''}
                    ${npInfoRow('ความจุ', item.capacity_name)}
                    ${npInfoRow('Supplier / แหล่งที่มา', item.supplier_name)}
                    ${npInfoRow('หน่วยนับ', item.unit_name)}
                    ${npPriceRow('ราคาทุน', item.cost_price)}
                    ${npPriceRow('ราคาขาย', item.selling_price)}
                    ${npInfoRow('หมายเหตุ', item.notes)}
                </div>
                ${imeis.length ? `
                <p class="text-xs text-ink/70 mt-3">เลข IMEI :</p>
                <div class="mt-1.5 grid grid-cols-2 gap-1.5">
                    ${shown.map(i => `<span class="elev-modal px-2 py-1 rounded-[0.375rem] bg-elevated text-[11px] font-mono text-ink text-center truncate">${arEsc(i)}</span>`).join('')}
                </div>
                ${rest > 0 ? `
                <details class="mt-1.5 group">
                    <summary class="text-[11px] text-ink/70 hover:text-ink cursor-pointer list-none flex items-center justify-center gap-1">
                        เพิ่มเติม ... <i class="fa-solid fa-chevron-down text-[9px] group-open:rotate-180 transition-transform"></i>
                    </summary>
                    <div class="mt-1.5 grid grid-cols-2 gap-1.5">
                        ${imeis.slice(4).map(i => `<span class="elev-modal px-2 py-1 rounded-[0.375rem] bg-elevated text-[11px] font-mono text-ink text-center truncate">${arEsc(i)}</span>`).join('')}
                    </div>
                </details>` : ''}` : ''}
                ${editable ? `
                <div class="flex items-center justify-end gap-2 mt-3 pt-3 border-t border-line">
                    <button type="button" class="border border-transparent btn-edit-notif px-3 py-1.5 rounded-[0.375rem] bg-state-pending/[0.12] ring-1 ring-state-pending/40 text-state-pending hover:bg-state-pending/20 text-xs font-medium transition-colors inline-flex items-center gap-1.5 cursor-pointer"
                        data-id="${arEsc(item._id)}" aria-label="แก้ไขรายการแจ้ง ${arEsc(item.product_name)}">
                        <i class="fa-solid fa-pen-to-square"></i> แก้ไข
                    </button>
                    <button type="button" class="border border-transparent btn-delete-notif px-3 py-1.5 rounded-[0.375rem] bg-state-danger/[0.12] ring-1 ring-state-danger/40 text-state-danger-soft hover:bg-state-danger/20 text-xs font-medium transition-colors inline-flex items-center gap-1.5 cursor-pointer"
                        data-id="${arEsc(item._id)}" data-name="${arEsc(item.product_name)}"
                        aria-label="ลบรายการแจ้ง ${arEsc(item.product_name)}">
                        <i class="fa-solid fa-trash"></i> ลบ
                    </button>
                </div>` : ''}
            </div>`;
        }).join('');

        const byId = (id) => list.find(x => String(x._id) === String(id));
        box.querySelectorAll('.btn-edit-notif').forEach(b =>
            b.addEventListener('click', () => { const it = byId(b.dataset.id); if (it) npStartEdit(it); }));
        box.querySelectorAll('.btn-delete-notif').forEach(b =>
            b.addEventListener('click', () => npDeleteNotif(b.dataset.id, b.dataset.name)));
    };

    // ---------- แก้ไข / ลบ ----------
    let _npEditingId = null;

    const npSetSubmitLabel = () => {
        const t = document.getElementById('btn-submit-arrival-text');
        if (t) t.textContent = _npEditingId ? 'บันทึกการแก้ไข' : 'แจ้งสินค้าถึงสาขา';
        const c = document.getElementById('btn-cancel-arrival-edit');
        if (c) c.classList.toggle('hidden', !_npEditingId);
        const banner = document.getElementById('arrival-edit-banner');
        if (banner) banner.classList.toggle('hidden', !_npEditingId);
    };

    const npStartEdit = async (item) => {
        _npEditingId = item._id;
        // ต้องมั่นใจว่าตัวเลือกทั้งหมดถูกเรนเดอร์แล้ว ไม่งั้นจะเห็นแต่ค่าเดิมและเลือกอย่างอื่นไม่ได้
        if (typeof window.ensureMasterDataLoaded === 'function') await window.ensureMasterDataLoaded();
        window.npResetPickers();          // ล้างก่อน ไม่งั้น ghost pill ของรายการที่แก้ก่อนหน้าจะค้าง
        window.populateArrivalPickers();
        window.npBindScrollButtons();
        const set = (id, v) => { const el = document.getElementById(id); if (el) el.value = v || ''; };

        npSetSelectValue('arrival-product-name', item.product_name || '');
        set('arrival-imeis', (item.imeis || []).join('\n'));
        set('arrival-notes', item.notes);
        // ราคา 0 ต้องเติมกลับด้วย จึงเทียบกับ null/undefined ตรง ๆ แทนการใช้ set() ที่ตก 0 เป็น ''
        const setPrice = (id, v) => {
            const el = document.getElementById(id);
            if (el) el.value = (v === 0 || v) ? v : '';
        };
        setPrice('arrival-cost-price', item.cost_price);
        setPrice('arrival-selling-price', item.selling_price);
        npSetPillValue('arrival-type-pills', 'arrival-type-name', item.type_name || '');
        npSetPillValue('arrival-condition-pills', 'arrival-condition-name', item.condition_name || '');
        npSetSwatchValue('arrival-color-swatches', 'arrival-color-name', item.color_name || '');
        npSetPillValue('arrival-capacity-pills', 'arrival-capacity-name', item.capacity_name || '');
        npSetSelectValue('arrival-supplier-name', item.supplier_name || '');
        npSetPillValue('arrival-unit-pills', 'arrival-unit-name', item.unit_name || '');
        npSetSubmitLabel();
        const imeiEl = document.getElementById('arrival-imeis');
        if (imeiEl) imeiEl.dispatchEvent(new Event('input', { bubbles: true }));
        const card = document.querySelector('#modal-nonpo-arrival .modal-content');
        if (card) card.scrollTo({ top: 0, behavior: 'smooth' });
        showToast(`กำลังแก้ไขรายการ "${item.product_name}"`);
    };

    window.npCancelEdit = () => { _npEditingId = null; npSetSubmitLabel(); };

    // ออกจากโหมดแก้ไขแล้วล้างฟอร์ม กลับไปเป็นการแจ้งรายการใหม่
    window.npExitEditAndClear = () => {
        window.npCancelEdit();
        ['arrival-product-name', 'arrival-imeis', 'arrival-notes',
            'arrival-cost-price', 'arrival-selling-price'].forEach(id => {
                const el = document.getElementById(id);
                if (el) el.value = '';
            });
        window.npResetPickers();
        const imeiEl = document.getElementById('arrival-imeis');
        if (imeiEl) imeiEl.dispatchEvent(new Event('input', { bubbles: true }));
    };

    // ล้างค่าที่เลือกไว้ในกลุ่ม pill และจานสี หลังส่งฟอร์มสำเร็จ
    window.npResetPickers = () => {
        npSetPillValue('arrival-type-pills', 'arrival-type-name', '');
        npSetPillValue('arrival-condition-pills', 'arrival-condition-name', '');
        npSetSwatchValue('arrival-color-swatches', 'arrival-color-name', '');
        npSetPillValue('arrival-capacity-pills', 'arrival-capacity-name', '');
        npSetSelectValue('arrival-supplier-name', '');
        npSetPillValue('arrival-unit-pills', 'arrival-unit-name', '');
    };
    window.npGetEditingId = () => _npEditingId;

    const npDeleteNotif = (id, name) => {
        showConfirm('ลบรายการแจ้งสินค้า',
            `ต้องการลบรายการแจ้ง <strong class="text-ink">${arEsc(name || '')}</strong> ใช่หรือไม่<br><span class="text-xs text-ink/70">ลบได้เฉพาะรายการที่ยังไม่ถูกอนุมัติ และย้อนกลับไม่ได้</span>`,
            async () => {
                try {
                    const res = await authFetch(`${API_BASE_URL}/import-notifications/${id}`, { method: 'DELETE' });
                    const json = await res.json();
                    if (json.success) {
                        showToast('ลบรายการแจ้งสำเร็จ');
                        if (_npEditingId === id) window.npCancelEdit();
                        if (typeof window.loadMyArrivalReports === 'function') window.loadMyArrivalReports();
                    } else {
                        showToast(json.message || 'ลบรายการแจ้งไม่สำเร็จ', 'error');
                    }
                } catch (err) {
                    console.error(err);
                    showToast('เชื่อมต่อเซิร์ฟเวอร์ไม่สำเร็จ', 'error');
                }
            }, 'ลบรายการ', 'danger');
    };

    // ปุ่มเลื่อนกลุ่ม pill (ผูกครั้งเดียวตอนโหลดหน้า)
    const npBindScrollButtons = () => {
        document.querySelectorAll('.arrival-pill-scroll').forEach(btn => {
            if (btn.dataset.bound) return;
            btn.dataset.bound = '1';
            btn.addEventListener('click', () => {
                const box = document.getElementById(btn.dataset.scroll);
                if (box) box.scrollBy({ left: 150 * Number(btn.dataset.dir || 1), behavior: 'smooth' });
            });
        });
    };
    window.npBindScrollButtons = npBindScrollButtons;

    // ==========================================
    // Connected PO Workflow: ตรวจสอบนำเข้า (Stock Manager / Approver)
    // เดินตามแบบแปลนหน้า #stock ใน DESIGN.md ข้อ 11.5 - 11.7
    // ==========================================
    const AI_COLS = { po: 6, nonpo: 6, histPo: 5, histNonPo: 6, histDirect: 7 };

    // สลับมุมมอง List/Card ของตารางในหน้าตรวจสอบนำเข้าสินค้า (#approve-import) — จำโหมดไว้ข้ามการเข้าหน้า
    // ประกาศไว้ก่อนจุดใช้งานทั้งหมดเสมอ (ดูบทเรียนเรื่อง TDZ ของ let ในหน้า #stock-audit-review)

    const aiEsc = (s) => String(s == null ? '' : s)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    const aiBaht = (n) => `฿${Number(n || 0).toLocaleString('th-TH', { maximumFractionDigits: 0 })}`;
    const aiDate = (d) => d ? new Date(d).toLocaleDateString('th-TH',
        { day: 'numeric', month: 'short', year: 'numeric' }) : '-';
    const aiDateTime = (d) => d ? new Date(d).toLocaleString('th-TH',
        { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '-';

    const aiStateRow = (cols, msg, cls = 'text-ink/50 italic') =>
        `<tr><td colspan="${cols}" class="px-6 py-8 text-center ${cls}">${aiEsc(msg)}</td></tr>`;

    // แถวโครงร่างระหว่างรอข้อมูล — ต้องเรียกก่อน await เสมอ (ข้อ 11.7)
    const aiSkeleton = (tbody, cols, rows = 4) => {
        if (!tbody) return;
        const bar = (w) => `<div class="h-3.5 ${w} rounded-full bg-skeleton animate-pulse"></div>`;
        tbody.innerHTML = Array.from({ length: rows }).map(() =>
            `<tr>${Array.from({ length: cols }).map(() =>
                `<td class="px-6 py-4">${bar('w-full')}</td>`).join('')}</tr>`).join('');
    };

    // โครงร่างการ์ด — ใช้ร่วมกันได้ทุกตารางในกลุ่ม "ตรวจสอบนำเข้าสินค้า" เพราะสัดส่วนบล็อกเหมือนกัน (หัว/เนื้อ 2 คอลัมน์/footer)
    const aiCardSkeleton = (cardsWrap, count = 8) => {
        if (!cardsWrap) return;
        const bar = (w) => `<div class="h-3.5 ${w} rounded-full bg-skeleton animate-pulse"></div>`;
        let html = '';
        for (let i = 0; i < count; i++) {
            html += `
                <div class="elev-card bg-surface-tile-3 rounded-md p-3.5">
                    <div class="flex items-start justify-between gap-2">
                        ${bar('w-24')}
                        ${bar('w-20 h-5')}
                    </div>
                    ${bar('w-32 mt-2.5')}
                    <div class="grid grid-cols-2 gap-2 mt-3.5 pt-3 border-t border-hairline">
                        <div class="space-y-2">${bar('w-16')}${bar('w-20')}</div>
                        <div class="space-y-2">${bar('w-14')}${bar('w-16')}</div>
                    </div>
                    <div class="flex items-center justify-between mt-3.5 pt-3 border-t border-hairline">
                        ${bar('w-16')}
                        ${bar('w-20 h-7')}
                    </div>
                </div>
            `;
        }
        cardsWrap.innerHTML = html;
    };

    // เซลล์สองบรรทัด (สูตร "ชื่อ + คำบรรยาย" ข้อ 11.6) ใช้ยุบคอลัมน์ที่เคยแยกกัน
    const aiTwoLine = (main, sub) => `
        <div>
            <p class="font-medium text-ink">${main}</p>
            <p class="text-xs text-ink/70 mt-0.5">${sub}</p>
        </div>`;

    const aiSetCount = (id, shown, total) => {
        const el = document.getElementById(id);
        if (!el) return;
        el.textContent = total ? `แสดง ${shown} จาก ${total} รายการ` : '';
    };

    // สรุปยอดของใบสั่งซื้อหนึ่งใบ (สแกนแล้ว/สั่งไป และมูลค่ารวม)
    const aiPoTotals = (po) => {
        let ordered = 0, scanned = 0, total = 0;
        (po.items || []).forEach(item => {
            ordered += item.ordered_qty || 0;
            scanned += item.received_qty || 0;
            total += (item.cost_price || 0) * (item.ordered_qty || 0);
        });
        return { ordered, scanned, total: po.grand_total || total };
    };

    // รายการสินค้าในใบ PO — ชื่อสินค้า + สี (แถวละรายการ) ใช้ทั้งตารางและการ์ดของ #approve-import
    const aiPoItemsList = (po, extraClass = '') => {
        const items = po.items || [];
        if (!items.length) return '<span class="text-ink/50">-</span>';
        return items.map(item => {
            const color = item.color ? ` <span class="text-ink/70">· ${aiEsc(item.color)}</span>` : '';
            return `<p class="text-ink ${extraClass}">${aiEsc(item.product_name)}${color}</p>`;
        }).join('');
    };

    // ตัวเลข "สแกนแล้ว x / y" — ครบแล้วเป็นเขียว ยังไม่ครบเป็นส้ม (โทนตามข้อ 11.6)
    const aiScanCell = (scanned, ordered) => {
        const done = ordered > 0 && scanned >= ordered;
        const color = done ? 'text-state-ok' : 'text-orange-400';
        return `<span class="font-mono font-medium ${escHtml(color)}">${scanned}</span>`
            + `<span class="text-ink/70 font-mono"> / ${ordered}</span>`;
    };

    // ปุ่ม "อนุมัตินำเข้าสต็อก" — ใช้ทั้งในแถวตารางและการ์ด ต้องผ่าน showConfirm() ก่อนยิง API เสมอ (ข้อ 11.6)
    const bindFinalizeImportBtn = (btn) => {
        if (!btn) return;
        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            const poId = btn.dataset.id;
            const original = btn.innerHTML;
            showConfirm('ยืนยันนำเข้าสินค้า', 'ยืนยันนำเข้าสินค้าใบสั่งซื้อนี้เข้าสต็อกสาขา?', async () => {
                try {
                    btn.disabled = true;
                    btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> กำลังอนุมัติ...';
                    const finalRes = await authFetch(`${API_BASE_URL}/po/${poId}/finalize-import`, { method: 'POST' });
                    const finalJson = await finalRes.json();
                    if (finalJson.success) {
                        showToast('อนุมัตินำเข้าสต็อกสำเร็จ! เพิ่มยอดสินค้าสั่งซื้อเข้าคลังสาขาเรียบร้อยแล้ว', 'success');
                        loadPOs();
                        if (typeof fetchProducts === 'function') fetchProducts();
                        if (typeof loadDashboardData === 'function') loadDashboardData();
                    } else {
                        showToast(finalJson.message || 'เกิดข้อผิดพลาดในการอนุมัติ', 'error');
                        btn.disabled = false;
                        btn.innerHTML = original;
                    }
                } catch (err) {
                    console.error(err);
                    showToast(err.message || 'เกิดข้อผิดพลาดในการทำรายการอนุมัติ', 'error');
                    btn.disabled = false;
                    btn.innerHTML = original;
                }
            });
        });
    };

    // โหลดรายการ "ตรวจสอบนำเข้า" ใหม่ — ตารางเดียวกับขั้น 1 (ไม่มีตารางรออนุมัติแยกแล้ว)
    // ชื่อเดิมคงไว้เพราะ script.js และปุ่มรีโหลดหลายจุดเรียกผ่าน window.loadApprovePOs
    const loadApprovePOs = () => loadPOs();
    window.loadApprovePOs = loadApprovePOs;


    // Tab toggle logic inside ตรวจสอบนำเข้าสินค้า (Approve Import)
    // แท็บที่เลือกอยู่คือปุ่มทึบเหลืองปุ่มเดียวของหน้านี้ (DESIGN.md ข้อ 6) ที่เหลือเป็นปุ่มขอบ
    const tabBtnApprovePO = document.getElementById('tab-btn-approve-po');
    const tabBtnApproveNonPO = document.getElementById('tab-btn-approve-nonpo');
    const tabContentApprovePO = document.getElementById('tab-content-approve-po');
    const tabContentApproveNonPO = document.getElementById('tab-content-approve-nonpo');

    if (tabBtnApprovePO && tabBtnApproveNonPO
        && tabContentApprovePO && tabContentApproveNonPO) {

        const TAB_BASE = 'elev-chip px-4 py-2.5 rounded-xl text-sm font-bold transition-colors flex items-center gap-2 cursor-pointer';
        const TAB_ON = 'bg-primary text-on-primary ring-1 ring-accent-ink apple-active-accent';
        const TAB_OFF = 'elev-field bg-field text-body-muted hover:ring-1 hover:ring-accent-ink hover:text-ink';

        // ป้ายตัวเลขบนแท็บต้องอ่านออกทั้งตอนพื้นเหลืองและพื้นเข้ม จึงสลับสีตามสถานะแท็บด้วย
        const BADGE_ON = 'px-2 py-0.5 rounded-full text-[10px] font-bold bg-hairline/20';
        const BADGE_OFF_PO = 'px-2 py-0.5 rounded-full text-[10px] font-bold bg-primary/20 text-accent-ink';
        const BADGE_OFF_NONPO = 'px-2 py-0.5 rounded-full text-[10px] font-bold bg-orange-500/[0.12] text-orange-400';

        const setBadge = (el, cls) => {
            if (!el) return;
            const hidden = el.classList.contains('hidden');
            el.className = cls + (hidden ? ' hidden' : '');
        };

        const activate = (which) => {
            const map = {
                po: tabBtnApprovePO, nonpo: tabBtnApproveNonPO
            };
            Object.entries(map).forEach(([key, btn]) => {
                const on = key === which;
                btn.className = `${TAB_BASE} ${on ? TAB_ON : TAB_OFF}`;
                btn.setAttribute('aria-pressed', String(on));
            });
            setBadge(document.getElementById('po-approve-pending-count'),
                which === 'po' ? BADGE_ON : BADGE_OFF_PO);
            setBadge(document.getElementById('nonpo-approve-pending-count'),
                which === 'nonpo' ? BADGE_ON : BADGE_OFF_NONPO);

            tabContentApprovePO.classList.toggle('hidden', which !== 'po');
            tabContentApproveNonPO.classList.toggle('hidden', which !== 'nonpo');
        };

        // มาร์กอัปตั้งต้นของแท็บ "นำเข้าใบสั่งซื้อ (PO)" ยังไม่มีคลาส apple-active-accent
        // (ใส่เฉพาะตอน activate สลับแท็บ) เรียกครั้งแรกให้ตรงกันตั้งแต่เปิดหน้า ไม่งั้นแท็บที่ active
        // อยู่ตั้งแต่ต้นจะยังมีเส้นขอบเดิมค้างอยู่ในโหมดสว่าง
        activate('po');

        tabBtnApprovePO.addEventListener('click', () => { activate('po'); loadApprovePOs(); });
        tabBtnApproveNonPO.addEventListener('click', () => {
            activate('nonpo');
            if (typeof window.loadImportNotifications === 'function') window.loadImportNotifications();
        });
    }

    // Refresh triggers & Navigation linkages
    const btnReloadImportList = document.getElementById('btn-reload-import-list');
    if (btnReloadImportList) {
        btnReloadImportList.addEventListener('click', () => {
            loadApprovePOs();
            if (typeof window.loadImportNotifications === 'function') window.loadImportNotifications();
        });
    }

    // Connect to sidebar clicks
    const navReportArrivalBtn = document.getElementById('nav-report-arrival');
    if (navReportArrivalBtn) {
        navReportArrivalBtn.addEventListener('click', () => {
            loadArrivalPOs();
        });
    }

    const navApproveImportBtn = document.getElementById('nav-approve-import');
    if (navApproveImportBtn) {
        navApproveImportBtn.addEventListener('click', () => {
            populateApproveImportBranchFilter();
            loadApprovePOs();
            if (typeof window.loadImportNotifications === 'function') window.loadImportNotifications();
        });
    }

    // ============================================================================
})();
