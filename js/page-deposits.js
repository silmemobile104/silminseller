// DEPOSIT MODULE (การมัดจำสินค้า)
// แยกออกมาจาก script.js — โหลดแบบ dynamic เฉพาะตอนเปิดหน้า "การมัดจำสินค้า" ครั้งแรกเท่านั้น
// พึ่งพา window.authFetch, window.showToast, window.masterDataCache, allProductsCache (จาก script.js), API_BASE_URL
(function () {
    // ==========================================
    // DEPOSIT MODULE (การมัดจำสินค้า)
    // ==========================================
    const depositFilterBranch = document.getElementById('deposit-filter-branch');
    const depositFilterStatus = document.getElementById('deposit-filter-status');
    const depositFilterStage = document.getElementById('deposit-filter-stage');
    const depositFilterStartDate = document.getElementById('deposit-filter-start-date');
    const depositFilterEndDate = document.getElementById('deposit-filter-end-date');
    const depositFilterSearch = document.getElementById('deposit-filter-search');
    const btnOpenCreateDeposit = document.getElementById('btn-open-create-deposit');
    const depositTableBody = document.getElementById('deposit-table-body');
    const depositBranchHeader = document.getElementById('deposit-branch-header');

    // แถบชิปตัวกรอง + ตัวนับผลลัพธ์ + พาเนลกรองละเอียด (DESIGN.md ข้อ 11.5 / 11.8)
    const depositActiveFilters = document.getElementById('deposit-active-filters');
    const depositResultCount = document.getElementById('deposit-result-count');
    const depositFilterPanel = document.getElementById('deposit-filter-panel');
    const depositFilterPanelContent = document.getElementById('deposit-filter-panel-content');
    const btnDepositFilter = document.getElementById('btn-deposit-filter');
    const btnDepositFilterText = document.getElementById('btn-deposit-filter-text');
    const btnDepositFilterClose = document.getElementById('btn-deposit-filter-close');
    const btnDepositFilterApply = document.getElementById('btn-deposit-filter-apply');
    const btnDepositFilterReset = document.getElementById('btn-deposit-filter-reset');

    // สลับมุมมอง List/Card (เดินตามรูปแบบ pos-view-grid/list ของหน้า #transactions ใน script.js)
    const depositViewListBtn = document.getElementById('deposit-view-list');
    const depositViewCardBtn = document.getElementById('deposit-view-card');
    const depositViewListWrap = document.getElementById('deposit-view-list-wrap');
    const depositViewCardsWrap = document.getElementById('deposit-view-cards');

    const DEPOSIT_TABLE_COLS = 10;

    // Create Modal Elements
    const modalCreateDeposit = document.getElementById('modal-create-deposit');
    const depositForm = document.getElementById('deposit-form');
    const editDepositId = document.getElementById('edit-deposit-id');
    const depositModalTitle = document.getElementById('deposit-modal-title');
    const modalDepositCustomerName = document.getElementById('modal-deposit-customer-name');
    const modalDepositCustomerPhone = document.getElementById('modal-deposit-customer-phone');
    const modalDepositProductId = document.getElementById('modal-deposit-product-id');
    const modalDepositCustomName = document.getElementById('modal-deposit-custom-name');
    const modalDepositColorReq = document.getElementById('modal-deposit-color-req');
    const modalDepositCapacityReq = document.getElementById('modal-deposit-capacity-req');
    const modalDepositColor = document.getElementById('modal-deposit-color');
    const modalDepositCapacity = document.getElementById('modal-deposit-capacity');
    const modalDepositImei = document.getElementById('modal-deposit-imei');
    const modalDepositProductPrice = document.getElementById('modal-deposit-product-price');
    const modalDepositAmount = document.getElementById('modal-deposit-amount');
    const modalDepositRemaining = document.getElementById('modal-deposit-remaining');
    const modalDepositPaymentMethod = document.getElementById('modal-deposit-payment-method');
    const modalDepositAppointment = document.getElementById('modal-deposit-appointment');
    const modalDepositCashAmount = document.getElementById('modal-deposit-cash-amount');
    const modalDepositTransferAmount = document.getElementById('modal-deposit-transfer-amount');
    const depositSplitRow = document.getElementById('deposit-split-row');
    const modalDepositStage = document.getElementById('modal-deposit-stage');
    const modalDepositNotes = document.getElementById('modal-deposit-notes');
    const btnCloseCreateDeposit = document.getElementById('btn-close-create-deposit');
    const btnCancelCreateDeposit = document.getElementById('btn-cancel-create-deposit');

    // Details Modal Elements
    const modalDepositDetails = document.getElementById('modal-deposit-details');
    const btnCloseDepositDetails = document.getElementById('btn-close-deposit-details');
    const btnCloseDepositDetailModal = document.getElementById('btn-close-deposit-detail-modal');
    const btnDepositDetailPrint = document.getElementById('btn-deposit-detail-print');

    // Details Info
    const detailDepositNumber = document.getElementById('detail-deposit-number');
    const detailDepositStatus = document.getElementById('detail-deposit-status');
    const detailDepositCustomer = document.getElementById('detail-deposit-customer');
    const detailDepositPhone = document.getElementById('detail-deposit-phone');
    const detailDepositProduct = document.getElementById('detail-deposit-product');
    const detailDepositImeiText = document.getElementById('detail-deposit-imei-text');
    const detailDepositPrice = document.getElementById('detail-deposit-price');
    const detailDepositPaid = document.getElementById('detail-deposit-paid');
    const detailDepositRemaining = document.getElementById('detail-deposit-remaining');
    const detailDepositDates = document.getElementById('detail-deposit-dates');
    const detailDepositSender = document.getElementById('detail-deposit-sender');

    // Complete section
    const detailActionCompleteSection = document.getElementById('detail-action-complete-section');
    const detailAssignImeiRow = document.getElementById('detail-assign-imei-row');
    const detailAssignImeiSelect = document.getElementById('detail-assign-imei-select');
    const detailPickupPaymentMethod = document.getElementById('detail-pickup-payment-method');
    const detailPickupToPay = document.getElementById('detail-pickup-to-pay');
    const detailPickupSplitRow = document.getElementById('detail-pickup-split-row');
    const detailPickupCashAmount = document.getElementById('detail-pickup-cash-amount');
    const detailPickupTransferAmount = document.getElementById('detail-pickup-transfer-amount');
    const btnSubmitCompleteDeposit = document.getElementById('btn-submit-complete-deposit');

    // Cancel section
    const detailActionCancelSection = document.getElementById('detail-action-cancel-section');
    const detailCancelReason = document.getElementById('detail-cancel-reason');
    const btnSubmitCancelDeposit = document.getElementById('btn-submit-cancel-deposit');
    const detailActionForfeitSection = document.getElementById('detail-action-forfeit-section');
    const detailForfeitReason = document.getElementById('detail-forfeit-reason');
    const btnSubmitForfeitDeposit = document.getElementById('btn-submit-forfeit-deposit');
    const detailActionAccessorySection = document.getElementById('detail-action-accessory-section');
    const btnStartAccessorySale = document.getElementById('btn-start-accessory-sale');

    // History section
    const detailHistoryInfoSection = document.getElementById('detail-history-info-section');
    const detailHistoryCompletedByLabel = document.getElementById('detail-history-completed-by-label');
    const detailHistoryCompletedBy = document.getElementById('detail-history-completed-by');
    const detailHistoryCompletedAtLabel = document.getElementById('detail-history-completed-at-label');
    const detailHistoryCompletedAt = document.getElementById('detail-history-completed-at');
    const detailHistoryBillRow = document.getElementById('detail-history-bill-row');
    const detailHistoryBill = document.getElementById('detail-history-bill');
    const detailHistoryReasonRow = document.getElementById('detail-history-reason-row');
    const detailHistoryReason = document.getElementById('detail-history-reason');

    let activeDeposit = null;

    // มุมมองตาราง/การ์ด — จำค่าไว้ข้ามการเข้าหน้า (ต่างจาก posViewMode ในหน้า #transactions ที่รีเซ็ตทุกครั้ง
    // เพราะหน้านี้เป็นหน้าจัดการข้อมูลที่ผู้ใช้กลับมาดูซ้ำทุกวัน ไม่ใช่โหมดขายหน้าร้านที่เปิดปิดบ่อย)
    let depositViewMode = localStorage.getItem('deposit_view_mode') === 'card' ? 'card' : 'list';
    // แคชผลลัพธ์ล่าสุดจาก API — สลับมุมมองแล้ว render ซ้ำจากแคชได้เลย ไม่ต้องยิง /api/deposits ซ้ำ
    let depositCache = [];

    const getLoggedUserBranchId = () => {
        try {
            const userStr = localStorage.getItem('silmin_user');
            if (!userStr) return '';
            const user = JSON.parse(userStr);
            if (!user || !user.branch) return '';
            return user.branch._id || user.branch;
        } catch (e) {
            console.error('Error parsing logged user info:', e);
            return '';
        }
    };

    async function loadBranchesForDeposits() {
        if (!depositFilterBranch) return;
        try {
            const response = await authFetch(`${API_BASE_URL}/branches`);
            const json = await response.json();
            if (json.success && json.data) {
                depositFilterBranch.innerHTML = '<option value="ALL">ทุกสาขา</option>';
                json.data.forEach(branch => {
                    const opt = document.createElement('option');
                    opt.value = branch._id;
                    opt.textContent = branch.name;
                    depositFilterBranch.appendChild(opt);
                });
            }
        } catch (e) {
            console.error('Error loading branches for deposits filter:', e);
        }
    }

    // ==========================================
    // ตัวเลือกในโมดัล "บันทึกรายการจองมัดจำใหม่"
    //
    // คลาสทุกตัวด้านล่างลอกมาจากโมดัล "เพิ่มสินค้าใหม่" (#add-product-modal) ให้หน้าตาตรงกัน
    // ต่างกันจุดเดียวคือ "ค่าที่เขียนลง hidden input":
    //   หน้าสต็อกเก็บ _id ของ master data
    //   ใบมัดจำเก็บ "ชื่อ" เพราะตอน submit มันเอาชื่อสินค้า + ความจุ + สี มาต่อกันเป็น product_name
    //   (ดู const product_name = [productNameInput, capacityName, colorName].join(' '))
    // และต้อง dispatch 'change' เองด้วย เพราะ <input type="hidden"> ไม่ยิง event ให้อัตโนมัติ
    // ถ้าไม่ยิง handleDepositVariationChange จะไม่ทำงาน = ราคาไม่เติมให้อัตโนมัติ
    // ==========================================

    const setDepositPickerValue = (hiddenInput, name) => {
        if (!hiddenInput) return;
        hiddenInput.value = name;
        hiddenInput.dispatchEvent(new Event('change'));
    };

    // ค่าพิเศษของตัวเลือก "สินค้าที่ยังไม่มีในรายการ" — ใช้พิมพ์ชื่อเอง จองสินค้าที่ยังไม่มีในระบบได้
    const CUSTOM_PRODUCT = '__custom__';
    const isCustomDepositProduct = () => !!modalDepositProductId && modalDepositProductId.value === CUSTOM_PRODUCT;

    // สินค้าพิมพ์เอง: สีกับความจุเป็นตัวเลือก (ไม่บังคับ) — สลับดาว * ตามโหมด
    const syncDepositCustomMode = () => {
        const custom = isCustomDepositProduct();
        if (modalDepositCustomName) {
            modalDepositCustomName.classList.toggle('hidden', !custom);
            if (!custom) modalDepositCustomName.value = '';
        }
        if (modalDepositColorReq) modalDepositColorReq.classList.toggle('hidden', custom);
        if (modalDepositCapacityReq) modalDepositCapacityReq.classList.toggle('hidden', custom);
    };

    const populateDepositProducts = () => {
        const select = document.getElementById('modal-deposit-product-id');
        if (!select) return;
        const names = (window.masterDataCache && Array.isArray(window.masterDataCache.productNames))
            ? window.masterDataCache.productNames : [];
        select.innerHTML = '<option value="">-- เลือกสินค้าที่จอง --</option>'
            + names.map(p => `<option value="${escHtml(p.name)}">${escHtml(p.name)}</option>`).join('')
            + `<option value="${CUSTOM_PRODUCT}">+ สินค้าที่ยังไม่มีในรายการ (พิมพ์ชื่อเอง)</option>`;
    };

    // Swatch สี — โครงเดียวกับ renderCustomColorSwatches ใน script.js
    const renderDepositColorSwatches = () => {
        const container = document.getElementById('modal-deposit-color-container');
        const hiddenInput = document.getElementById('modal-deposit-color');
        if (!container || !hiddenInput) return;
        container.innerHTML = '';

        const colors = (window.masterDataCache && Array.isArray(window.masterDataCache.productColors))
            ? window.masterDataCache.productColors : [];

        colors.forEach(item => {
            const wrapper = document.createElement('div');
            wrapper.className = 'flex flex-col items-center gap-1 cursor-pointer custom-swatch-wrapper';
            wrapper.dataset.value = item.name;

            const swatch = document.createElement('div');
            swatch.className = 'elev-chip w-7 h-7 rounded-full border border-gray-400 transition-all custom-swatch';
            swatch.style.backgroundColor = window.resolveProductColorHex
                ? window.resolveProductColorHex(item.name, item)
                : '#8E8E93';

            const label = document.createElement('span');
            label.className = 'text-[10px] text-body-muted whitespace-nowrap custom-swatch-label transition-colors';
            label.textContent = item.name;

            wrapper.appendChild(swatch);
            wrapper.appendChild(label);

            wrapper.addEventListener('click', () => {
                Array.from(container.children).forEach(child => {
                    const sw = child.querySelector('.custom-swatch');
                    const lb = child.querySelector('.custom-swatch-label');
                    if (sw) { sw.classList.remove('ring-2', 'ring-accent-ink', 'apple-active-neutral'); sw.classList.add('border-transparent'); }
                    if (lb) { lb.classList.remove('text-accent-ink', 'text-[13px]'); lb.classList.add('text-body-muted', 'text-[10px]'); }
                });
                swatch.classList.remove('border-transparent');
                swatch.classList.add('ring-2', 'ring-accent-ink', 'apple-active-neutral');
                label.classList.remove('text-body-muted', 'text-[10px]');
                label.classList.add('text-accent-ink', 'text-[13px]');
                setDepositPickerValue(hiddenInput, item.name);
            });

            container.appendChild(wrapper);
        });
    };

    // Pill ความจุ — โครงเดียวกับ renderCustomSelectPills ใน script.js
    const renderDepositCapacityPills = () => {
        const container = document.getElementById('modal-deposit-capacity-container');
        const hiddenInput = document.getElementById('modal-deposit-capacity');
        if (!container || !hiddenInput) return;
        container.innerHTML = '';

        const caps = (window.masterDataCache && Array.isArray(window.masterDataCache.productCapacities))
            ? window.masterDataCache.productCapacities : [];

        caps.forEach(item => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'elev-field custom-pill flex-shrink-0 px-4 py-2.5 bg-field rounded-xl text-body-muted text-sm hover:ring-1 hover:ring-accent-ink hover:text-ink transition-colors';
            btn.dataset.value = item.name;
            btn.textContent = item.name;

            btn.addEventListener('click', () => {
                Array.from(container.children).forEach(child => {
                    child.classList.remove('ring-2', 'ring-accent-ink', 'text-accent-ink', 'apple-active-neutral');
                    child.classList.add('border-line', 'text-body-muted');
                });
                btn.classList.remove('border-line', 'text-body-muted');
                btn.classList.add('ring-2', 'ring-accent-ink', 'text-accent-ink', 'apple-active-neutral');
                setDepositPickerValue(hiddenInput, item.name);
            });

            container.appendChild(btn);
        });
    };

    // เดิมฟังก์ชันนี้เติม <datalist> ให้ช่องพิมพ์ ตอนนี้เปลี่ยนเป็น swatch/pill ตามดีไซน์โมดัลเพิ่มสินค้า
    // เรียกใหม่ทุกครั้งที่เปิดโมดัล ซึ่งเท่ากับล้างสถานะ "ที่เลือกไว้" ของครั้งก่อนไปในตัว
    // (depositForm.reset() ล้างค่าใน hidden input ให้ แต่ล้างสีขอบ/ตัวหนังสือของ pill ไม่ได้)
    const populateDepositColorAndCapacity = () => {
        renderDepositColorSwatches();
        renderDepositCapacityPills();
    };

    const populateAssignImeiSelect = (productName) => {
        if (!detailAssignImeiSelect) return;
        detailAssignImeiSelect.innerHTML = '<option value="">-- กรุณาเลือก IMEI เครื่องที่ต้องการส่งมอบ --</option>';
        if (typeof allProductsCache === 'undefined') return;

        const currentBranchId = getLoggedUserBranchId();
        const matchingProducts = allProductsCache.filter(p => p.name === productName);

        matchingProducts.forEach(product => {
            if (!product.stock_balances) return;
            const bal = product.stock_balances.find(b => b.branch_id && (b.branch_id._id || b.branch_id) === currentBranchId);
            if (bal && Array.isArray(bal.imeis)) {
                bal.imeis.forEach(imei => {
                    const opt = document.createElement('option');
                    opt.value = imei;
                    const capacityStr = product.capacity_id ? ` ${product.capacity_id.name || product.capacity_id}` : '';
                    const colorStr = product.color_id ? ` ${product.color_id.name || product.color_id}` : '';
                    opt.textContent = `${imei} (${capacityStr}${colorStr})`;
                    detailAssignImeiSelect.appendChild(opt);
                });
            }
        });
    };

    const updateDepositRemaining = (priceInput, amountInput, remainingInput) => {
        const price = Number(priceInput.value) || 0;
        const deposit = Number(amountInput.value) || 0;
        remainingInput.value = Math.max(0, price - deposit);
    };

    const handlePaymentMethodChange = (selectEl, splitRowEl, cashInput, transferInput, totalAmount = 0) => {
        if (selectEl.value === 'ผสม') {
            splitRowEl.classList.remove('hidden');
            cashInput.required = true;
            transferInput.required = true;
            if (totalAmount > 0) {
                cashInput.value = Math.floor(totalAmount / 2);
                transferInput.value = totalAmount - Math.floor(totalAmount / 2);
            }
        } else {
            splitRowEl.classList.add('hidden');
            cashInput.required = false;
            transferInput.required = false;
            cashInput.value = '';
            transferInput.value = '';
        }
    };

    // ==========================================
    // ชิ้นส่วน UI ที่ใช้ซ้ำ — เดินตามแบบแปลนหน้า #stock ใน DESIGN.md ข้อ 11.5 - 11.7
    // ==========================================

    // แถวโครงร่างระหว่างรอข้อมูล — ต้องเรียกก่อน await เสมอ ไม่ปล่อยตารางว่าง (ข้อ 11.7)
    const renderDepositTableSkeleton = (rowCount = 6) => {
        const bar = (widthClass) => `<div class="h-3.5 ${widthClass} rounded-full bg-skeleton animate-pulse"></div>`;
        const twoLine = (w1, w2) => `<div class="space-y-2">${bar(w1)}${bar(w2)}</div>`;
        let html = '';
        for (let i = 0; i < rowCount; i++) {
            html += `
                <tr>
                    <td class="px-6 py-4">${twoLine('w-24', 'w-20')}</td>
                    <td class="px-6 py-4">${twoLine('w-32', 'w-24')}</td>
                    <td class="px-6 py-4">${twoLine('w-36', 'w-28')}</td>
                    <td class="px-6 py-4">${bar('w-16 ml-auto')}</td>
                    <td class="px-6 py-4">${bar('w-16 ml-auto')}</td>
                    <td class="px-6 py-4">${bar('w-16 ml-auto')}</td>
                    <td class="px-6 py-4">${bar('w-20')}</td>
                    <td class="px-6 py-4">${twoLine('w-24', 'w-28')}</td>
                    <td class="px-6 py-4">${twoLine('w-24', 'w-20')}</td>
                    <td class="px-6 py-4">
                        <div class="flex items-center justify-end gap-2">
                            <div class="w-8 h-8 rounded-[0.375rem] bg-skeleton animate-pulse"></div>
                            <div class="w-8 h-8 rounded-[0.375rem] bg-skeleton animate-pulse"></div>
                        </div>
                    </td>
                </tr>
            `;
        }
        depositTableBody.innerHTML = html;
    };

    // โครงร่างการ์ด — สัดส่วนบล็อกเดินตามโครงจริงของ renderDepositCard ด้านล่าง (หัว/ลูกค้า/สินค้า/การเงิน/footer)
    const renderDepositCardSkeleton = (cardCount = 6) => {
        const bar = (widthClass) => `<div class="h-3.5 ${widthClass} rounded-full bg-skeleton animate-pulse"></div>`;
        let html = '';
        for (let i = 0; i < cardCount; i++) {
            html += `
                <div class="elev-card bg-surface-tile-3 rounded-md p-4">
                    <div class="flex items-start justify-between gap-2">
                        ${bar('w-24 h-4')}
                        ${bar('w-16 h-5')}
                    </div>
                    ${bar('w-32 mt-3')}
                    ${bar('w-40 mt-4')}
                    <div class="grid grid-cols-3 gap-2 mt-4">
                        ${bar('w-full h-8')}${bar('w-full h-8')}${bar('w-full h-8')}
                    </div>
                    <div class="flex items-center justify-between mt-4 pt-3 border-t border-hairline">
                        ${bar('w-20')}
                        <div class="flex items-center gap-1.5">
                            <div class="w-8 h-8 rounded-[0.375rem] bg-skeleton animate-pulse"></div>
                            <div class="w-8 h-8 rounded-[0.375rem] bg-skeleton animate-pulse"></div>
                        </div>
                    </div>
                </div>
            `;
        }
        if (depositViewCardsWrap) depositViewCardsWrap.innerHTML = html;
    };

    const renderDepositSkeleton = (count = 6) => {
        if (depositViewMode === 'card') renderDepositCardSkeleton(count);
        else renderDepositTableSkeleton(count);
    };

    const depositStateRow = (message, extraClass = 'text-ink/50 italic') =>
        `<tr><td colspan="${DEPOSIT_TABLE_COLS}" class="px-6 py-8 text-center ${extraClass}">${message}</td></tr>`;

    const depositStateCard = (message, extraClass = 'text-ink/50 italic') =>
        `<div class="col-span-full py-12 text-center ${extraClass}">${message}</div>`;

    // ป้ายสถานะ: จุดสี + พื้น tint 12% ตามตารางสถานะใน DESIGN.md ข้อ 11.6
    const depositStatusBadge = (status) => {
        let dot = 'bg-orange-500', bg = 'bg-orange-500/[0.12]', text = 'text-orange-400';
        if (status === 'สำเร็จ') {
            dot = 'bg-state-ok'; bg = 'bg-state-ok-tint/[0.12]'; text = 'text-state-ok';
        } else if (status === 'ยกเลิก') {
            dot = 'bg-state-danger'; bg = 'bg-state-danger/[0.12]'; text = 'text-state-danger';
        } else if (status === 'ยึดมัดจำ') {
            // ปิดรายการแล้วแต่ไม่ใช่การยกเลิก (เงินเป็นรายได้ของร้าน) จึงใช้โทนกลาง ไม่ใช้สีแดง
            dot = 'bg-ink/40'; bg = 'bg-chip/60'; text = 'text-ink';
        }
        return `
            <div class="inline-flex items-center gap-2 px-2.5 py-1 rounded-[0.375rem] ${bg}">
                <div class="w-2 h-2 rounded-full ${dot}"></div>
                <span class="${escHtml(text)} font-medium text-xs">${status}</span>
            </div>
        `;
    };

    // เลยกำหนด = ใบที่ยังรอดำเนินการ และวันนี้อยู่หลังวันนัดรับเครื่อง (ต้องเป็นกฎเดียวกับ isDepositOverdue ใน routes/api.js)
    // appointment_date เป็นเที่ยงคืน UTC ของวันที่เลือก จึงเทียบเป็นสตริง YYYY-MM-DD แทนการเทียบ Date
    const isDepositOverdue = (deposit) => {
        if (!deposit || deposit.status !== 'รอดำเนินการ' || !deposit.appointment_date) return false;
        const due = String(deposit.appointment_date).slice(0, 10);
        const now = new Date();
        const today = now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0') + '-' + String(now.getDate()).padStart(2, '0');
        return today > due;
    };

    // ไอคอนสินค้าประจำแถว — สูตรเดียวกับคอลัมน์ "ชื่อสินค้า" หน้า #stock (ตัวสร้างอยู่ใน script.js ที่เดียว)
    //
    // ใบมัดจำไม่ได้เก็บ color_id / type_id แยกไว้ — schema มีแค่ product_name ที่เป็นสตริงรวม
    // (เช่น "iPhone 15 128 Black") และ product_id ที่ /api/deposits ไม่ได้ populate มาให้
    // จึงหาข้อมูลสินค้าจากสองทาง เรียงตามความแม่นยำ:
    //   1) จับคู่ product_id กับ allProductsCache ที่ script.js โหลดไว้แล้ว — ได้ color_id/type_id ของจริง
    //   2) ถ้าไม่มีในแคช (เข้าหน้านี้ตรงๆ โดยไม่ผ่านหน้าสต็อก) ให้อ่านจากชื่อสินค้าแทน
    //      resolveProductColorHex จับคำแบบ substring อยู่แล้ว "…128 Black" จึงได้ #000000
    //      ส่วนใบที่มี IMEI ถือเป็นเครื่องแน่นอน ยัดเข้า imeis ให้ checkIsDevice ตัดสินได้
    const findCachedProduct = (productId) => {
        if (!productId || !Array.isArray(window.allProductsCache)) return null;
        const id = String(productId);
        return window.allProductsCache.find(p => String(p._id) === id) || null;
    };

    // จุดสี 16px แทนไอคอนวงกลม 40px เดิม — ตามข้อ 11.14 (สีเครื่องอย่างเดียว ไม่ต้องแยกประเภทสินค้า)
    // ไม่ต้องใช้ probe/type_id แล้วเพราะ productColorDot ไม่สนใจว่าเป็นเครื่องหรือกล่อง
    const depositProductIcon = (item) => {
        if (!window.productColorDot) return '';
        const cached = findCachedProduct(item.product_id);
        const colorName = (cached && cached.color_id && cached.color_id.name)
            ? cached.color_id.name
            : item.product_name;
        return window.productColorDot(colorName, cached ? cached.color_id : null);
    };

    // เซลล์สองบรรทัด: บรรทัดหลัก + คำบรรยายรอง (สูตร "ชื่อ + คำบรรยาย" ข้อ 11.6)
    // ใช้ยุบคอลัมน์ที่เคยแยกกัน (ลูกค้า+เบอร์โทร, สินค้า+IMEI, ผู้ทำรายการ+สาขา) โดยไม่ทำข้อมูลหาย
    const twoLineCell = (main, sub) => `
        <div>
            <p class="font-medium text-ink">${main}</p>
            <p class="text-xs text-ink/70 mt-0.5">${sub}</p>
        </div>
    `;

    const selectedOptionText = (selectEl) => {
        if (!selectEl) return '';
        const opt = selectEl.options[selectEl.selectedIndex];
        return opt ? opt.textContent.trim() : '';
    };

    // นับตัวกรองที่ "อยู่ในพาเนลละเอียด" เท่านั้น (ขั้นตอนย้ายขึ้นแถบควบคุมแล้ว จึงไม่นับ) — ตัวเลขนี้ไปโชว์บนปุ่ม "เพิ่มเติม (n)"
    const countDrawerFilters = () => {
        let n = 0;
        if (depositFilterStartDate && depositFilterStartDate.value) n++;
        if (depositFilterEndDate && depositFilterEndDate.value) n++;
        return n;
    };

    const updateDepositFilterBadge = () => {
        if (!btnDepositFilterText) return;
        const n = countDrawerFilters();
        btnDepositFilterText.textContent = n > 0 ? `เพิ่มเติม (${n})` : 'เพิ่มเติม';
    };

    const renderDepositChips = () => {
        if (!depositActiveFilters) return;
        depositActiveFilters.innerHTML = '';

        const addChip = (label, onRemove) => {
            const chip = document.createElement('button');
            chip.type = 'button';
            chip.className = 'elev-card px-4 py-2.5 rounded-xl bg-panel/40 text-ink text-sm font-medium transition-colors flex items-center gap-2';
            chip.innerHTML = `<span>${escHtml(label)}</span><i class="fa-solid fa-xmark text-[10px] opacity-80"></i>`;
            chip.addEventListener('click', (e) => {
                // ลบได้เฉพาะตอนคลิกที่กากบาท ตัวชิปเองไม่ตอบสนอง (ข้อ 11.5)
                if (!e.target.closest('i.fa-xmark')) return;
                onRemove();
            });
            depositActiveFilters.appendChild(chip);
        };

        let activeCount = 0;

        const term = (depositFilterSearch && depositFilterSearch.value || '').trim();
        if (term) {
            activeCount++;
            addChip(`ค้นหา: ${term}`, () => { depositFilterSearch.value = ''; loadDeposits(); });
        }
        // ฟิลเตอร์สาขาถูกล็อกไว้สำหรับคนที่ไม่มีสิทธิ์ข้ามสาขา — ล็อกอยู่ก็ไม่ต้องมีชิปให้กดลบ
        if (depositFilterBranch && depositFilterBranch.value !== 'ALL' && !depositFilterBranch.disabled) {
            activeCount++;
            addChip(`สาขา: ${selectedOptionText(depositFilterBranch)}`, () => {
                depositFilterBranch.value = 'ALL';
                loadDeposits();
            });
        }
        if (depositFilterStatus && depositFilterStatus.value !== 'ALL') {
            activeCount++;
            addChip(`สถานะ: ${selectedOptionText(depositFilterStatus)}`, () => {
                depositFilterStatus.value = 'ALL';
                loadDeposits();
            });
        }
        if (depositFilterStage && depositFilterStage.value !== 'ALL') {
            activeCount++;
            addChip(`ขั้นตอน: ${selectedOptionText(depositFilterStage)}`, () => {
                depositFilterStage.value = 'ALL';
                loadDeposits();
            });
        }
        const startVal = depositFilterStartDate && depositFilterStartDate.value;
        const endVal = depositFilterEndDate && depositFilterEndDate.value;
        if (startVal || endVal) {
            activeCount++;
            const thaiDate = (v) => new Date(v).toLocaleDateString('th-TH');
            const from = startVal ? thaiDate(startVal) : 'ไม่จำกัด';
            const to = endVal ? thaiDate(endVal) : 'ไม่จำกัด';
            addChip(`นัดรับ: ${from} - ${to}`, () => {
                if (depositFilterStartDate) depositFilterStartDate.value = '';
                if (depositFilterEndDate) depositFilterEndDate.value = '';
                loadDeposits();
            });
        }

        // ปุ่มล้างทั้งหมดโผล่เมื่อมีตัวกรองมากกว่า 1 ตัวเท่านั้น (ข้อ 11.5)
        if (activeCount > 1) {
            const clearBtn = document.createElement('button');
            clearBtn.type = 'button';
            clearBtn.className = 'px-2.5 py-1 bg-red-500/10 hover:bg-red-500/15 text-red-300 rounded-full text-xs font-medium ring-1 ring-red-500/30 transition-colors';
            clearBtn.textContent = 'ล้างทั้งหมด';
            clearBtn.addEventListener('click', resetAllDepositFilters);
            depositActiveFilters.appendChild(clearBtn);
        }

        updateDepositFilterBadge();
    };

    function resetAllDepositFilters() {
        if (depositFilterSearch) depositFilterSearch.value = '';
        // สาขาที่ถูกล็อกต้องคงค่าเดิมไว้ ไม่งั้นผู้ใช้ที่ดูได้แค่สาขาตัวเองจะเห็นข้ามสาขา
        if (depositFilterBranch && !depositFilterBranch.disabled) depositFilterBranch.value = 'ALL';
        if (depositFilterStatus) depositFilterStatus.value = 'ALL';
        if (depositFilterStage) depositFilterStage.value = 'ALL';
        if (depositFilterStartDate) depositFilterStartDate.value = '';
        if (depositFilterEndDate) depositFilterEndDate.value = '';
        loadDeposits();
    }

    // เปิด/ปิดพาเนลกรองละเอียด — สองชั้น: กล่องนอกจางเข้า/ออก กล่องในเลื่อนเข้า/ออก (ข้อ 11.8)
    const openDepositFilterPanel = () => {
        if (!depositFilterPanel) return;
        depositFilterPanel.classList.remove('opacity-0', 'pointer-events-none');
        if (depositFilterPanelContent) depositFilterPanelContent.classList.remove('translate-x-full');
    };
    const closeDepositFilterPanel = () => {
        if (!depositFilterPanel) return;
        depositFilterPanel.classList.add('opacity-0', 'pointer-events-none');
        if (depositFilterPanelContent) depositFilterPanelContent.classList.add('translate-x-full');
    };

    // ข้อมูลที่คำนวณร่วมกันระหว่างแถวตารางกับการ์ด — แยกออกมาครั้งเดียวเพื่อไม่ให้สองมุมมองเพี้ยนจากกัน
    // (รูปแบบเดียวกับ buildPosCardData ในหน้า #transactions, script.js)
    const buildDepositRowData = (item) => {
        const dateStr = new Date(item.createdAt).toLocaleDateString('th-TH', { hour: '2-digit', minute: '2-digit' }) + ' น.';
        const apptStr = item.appointment_date ? new Date(item.appointment_date).toLocaleDateString('th-TH') : 'ไม่ระบุ';
        const imeiStr = item.imei
            ? `<span class="font-mono">${escHtml(item.imei)}</span>`
            : '<span class="italic">IMEI: ยังไม่ระบุ</span>';
        // เลขที่บิล POS มีเฉพาะรายการที่ส่งมอบแล้ว จึงเกาะไปกับบรรทัดขั้นตอนแทนที่จะกินคอลัมน์ของตัวเอง
        const stageStr = item.bill_number ? `${item.stage} · บิล ${item.bill_number}` : item.stage;
        const remaining = item.remaining_amount || 0;
        // ใบที่เลยวันนัดแล้วติดป้าย เพื่อให้พนักงานหาใบที่ต้องตามหรือยึดมัดจำได้จากรายการ
        const overdueTag = isDepositOverdue(item) ? ' <span class="text-state-danger text-xs font-medium">เลยกำหนด</span>' : '';
        return { dateStr, apptStr: apptStr + overdueTag, imeiStr, stageStr, remaining };
    };

    // ป้าย "แก้ไขเมื่อ …" ใต้สถานะของใบที่เคยถูกแก้ — กดกางดูว่าแก้อะไรจากอะไรเป็นอะไรในครั้งล่าสุด
    const editedLogMarkup = (item) => {
        const changes = item.last_edit && Array.isArray(item.last_edit.changes) ? item.last_edit.changes : [];
        if (!item.edited_at || !changes.length) return '';
        const when = new Date(item.edited_at).toLocaleString('th-TH', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) + ' น.';
        const by = item.edited_by && item.edited_by.name ? item.edited_by.name : '-';
        const times = Number(item.edit_count) > 1 ? ` · แก้ไขแล้ว ${Number(item.edit_count)} ครั้ง` : '';
        return `<div class="mt-2 deposit-edit-log">
            <button type="button" class="btn-deposit-edit-log inline-flex items-center gap-1.5 text-xs text-accent-ink hover:underline cursor-pointer" aria-expanded="false">
                <i class="fa-solid fa-pen-to-square text-[10px]"></i>
                <span>แก้ไขเมื่อ ${escHtml(when)}</span>
                <i class="fa-solid fa-chevron-down text-[9px] deposit-edit-log-chevron" style="transition:transform .2s"></i>
            </button>
            <div class="deposit-edit-log-body hidden mt-2 rounded-lg bg-field p-3 space-y-1.5 text-xs text-ink/80 whitespace-normal">
                <p class="text-ink/60">แก้ไขล่าสุดโดย <span class="text-ink font-medium">${escHtml(by)}</span>${escHtml(times)}</p>
                ${changes.map(c => `<p><span class="text-ink font-medium">${escHtml(c.label)}</span> : <span class="text-ink/60">${escHtml(c.from)}</span> <span class="text-ink/50">→</span> <span class="text-ink">${escHtml(c.to)}</span></p>`).join('')}
            </div>
        </div>`;
    };

    // ปุ่มดินสอ = จัดการ/แก้ไขใบ — ตาดูอย่างเดียว · แก้ได้เฉพาะใบที่ยัง "รอดำเนินการ" (ฝั่งเซิร์ฟเวอร์บังคับอีกชั้น)
    const editButtonMarkup = (item) => item.status === 'รอดำเนินการ'
        ? `<button type="button" class="btn-edit-deposit text-ink hover:text-amber-400 transition-colors p-2" title="จัดการ / แก้ไขใบมัดจำ" aria-label="จัดการ / แก้ไขใบมัดจำ">
                        <i class="fa-solid fa-pen"></i>
                    </button>`
        : '';

    // ผูกปุ่ม view/print + คลิกทั้งชิ้น (แถวหรือการ์ด) ให้ทำงานเหมือนกันทั้งสองมุมมอง
    const bindDepositActionHandlers = (el, item) => {
        el.querySelector('.btn-print-deposit').addEventListener('click', (e) => {
            e.stopPropagation();
            printDepositSlip(item._id);
        });

        // ปุ่มตาเป็นทางเข้าที่คีย์บอร์ดใช้ได้จริง ส่วนคลิกทั้งชิ้นเก็บไว้เป็นทางลัดของเมาส์
        el.querySelector('.btn-view-deposit').addEventListener('click', (e) => {
            e.stopPropagation();
            openDepositDetailsModal(item);
        });

        const logBtn = el.querySelector('.btn-deposit-edit-log');
        if (logBtn) {
            logBtn.addEventListener('click', (e) => {
                e.stopPropagation(); // ไม่ให้คลิกทั้งแถวเปิดหน้าต่างรายละเอียด
                const body = el.querySelector('.deposit-edit-log-body');
                const open = body.classList.toggle('hidden') === false;
                logBtn.setAttribute('aria-expanded', String(open));
                const chev = logBtn.querySelector('.deposit-edit-log-chevron');
                if (chev) chev.style.transform = open ? 'rotate(180deg)' : '';
            });
        }

        const editBtn = el.querySelector('.btn-edit-deposit');
        if (editBtn) {
            editBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                openDepositDetailsModal(item, { manage: true });
            });
        }

        el.addEventListener('click', () => {
            openDepositDetailsModal(item);
        });
    };

    const depositTableRowMarkup = (item) => {
        const d = buildDepositRowData(item);
        const row = document.createElement('tr');
        row.className = 'hover:bg-divider transition-colors cursor-pointer';
        row.innerHTML = `
            <td class="px-6 py-4">
                <div>
                    <p class="font-mono font-semibold text-accent-ink">${item.deposit_number || '-'}</p>
                    <p class="text-xs text-ink/70 mt-0.5">${d.dateStr}</p>
                </div>
            </td>
            <td class="px-6 py-4">
                ${twoLineCell(escHtml(item.customer_name), `<span class="font-mono">${escHtml(item.customer_phone)}</span>`)}
            </td>
            <td class="px-6 py-4">
                <p class="font-medium text-ink flex items-center gap-2">${depositProductIcon(item)}<span>${escHtml(item.product_name)}</span></p>
                <p class="text-xs text-ink/70 pl-6 mt-0.5">${d.imeiStr}</p>
            </td>
            <td class="px-6 py-4 text-right text-ink font-mono">฿${item.product_price.toLocaleString()}</td>
            <td class="px-6 py-4 text-right text-ink font-mono">฿${item.deposit_amount.toLocaleString()}</td>
            <td class="px-6 py-4 text-right font-mono ${d.remaining > 0 ? 'text-state-danger' : 'text-ink'}">฿${d.remaining.toLocaleString()}</td>
            <td class="px-6 py-4 text-ink text-sm">${d.apptStr}</td>
            <td class="px-6 py-4">
                <div>
                    ${depositStatusBadge(item.status)}
                    <p class="text-xs text-ink/70 mt-1">${d.stageStr}</p>
                    ${editedLogMarkup(item)}
                </div>
            </td>
            <td class="px-6 py-4">
                ${twoLineCell(escHtml(item.created_by?.name || '-'), escHtml(item.branch_id?.name || '-'))}
            </td>
            <td class="px-6 py-4 text-right">
                <div class="flex items-center justify-end gap-1">
                    <button type="button" class="btn-view-deposit text-ink hover:text-indigo-400 transition-colors p-2" title="ดูรายละเอียด" aria-label="ดูรายละเอียด">
                        <i class="fa-solid fa-eye"></i>
                    </button>
                    ${editButtonMarkup(item)}
                    <button type="button" class="btn-print-deposit text-ink hover:text-amber-400 transition-colors p-2" data-id="${item._id}" title="พิมพ์ใบมัดจำ">
                        <i class="fa-solid fa-print"></i>
                    </button>
                </div>
            </td>
        `;
        bindDepositActionHandlers(row, item);
        return row;
    };

    // การ์ด — โครง: หัว (เลขที่ใบ+วันที่ / สถานะ) · ลูกค้า · สินค้า · การเงิน 3 ช่อง · นัดรับ+ขั้นตอน · footer (ผู้ทำรายการ/สาขา + ปุ่ม)
    const renderDepositCard = (item) => {
        const d = buildDepositRowData(item);
        const card = document.createElement('div');
        card.className = 'elev-card pos-card bg-surface-tile-3 rounded-md p-4 transition-all hover:-translate-y-1 border-none cursor-pointer';
        card.innerHTML = `
            <div class="flex items-start justify-between gap-2">
                <div class="min-w-0">
                    <p class="font-mono font-semibold text-accent-ink truncate">${item.deposit_number || '-'}</p>
                    <p class="text-xs text-ink/70 mt-0.5">${d.dateStr}</p>
                </div>
                <div class="shrink-0">${depositStatusBadge(item.status)}</div>
            </div>

            <div class="mt-3 pt-3 border-t border-hairline">
                ${twoLineCell(escHtml(item.customer_name), `<span class="font-mono">${escHtml(item.customer_phone)}</span>`)}
            </div>

            <div class="mt-3">
                <p class="font-medium text-ink flex items-center gap-2 min-w-0">${depositProductIcon(item)}<span class="truncate">${escHtml(item.product_name)}</span></p>
                <p class="text-xs text-ink/70 pl-6 mt-0.5">${d.imeiStr}</p>
            </div>

            <div class="grid grid-cols-3 gap-2 mt-3.5 text-center">
                <div class="bg-surface-chip rounded-sm px-2 py-1.5">
                    <p class="text-[10px] text-ink/60">ราคาเต็ม</p>
                    <p class="text-xs font-mono font-semibold text-ink mt-0.5">฿${item.product_price.toLocaleString()}</p>
                </div>
                <div class="bg-surface-chip rounded-sm px-2 py-1.5">
                    <p class="text-[10px] text-ink/60">ยอดมัดจำ</p>
                    <p class="text-xs font-mono font-semibold text-ink mt-0.5">฿${item.deposit_amount.toLocaleString()}</p>
                </div>
                <div class="bg-surface-chip rounded-sm px-2 py-1.5">
                    <p class="text-[10px] text-ink/60">ค้างชำระ</p>
                    <p class="text-xs font-mono font-semibold mt-0.5 ${d.remaining > 0 ? 'text-state-danger' : 'text-ink'}">฿${d.remaining.toLocaleString()}</p>
                </div>
            </div>

            <p class="text-xs text-ink/70 mt-3">
                <i class="fa-solid fa-calendar-day text-[10px] mr-1"></i>นัดรับ: ${d.apptStr} · ${d.stageStr}
            </p>
            ${editedLogMarkup(item)}

            <div class="flex items-center justify-between mt-3.5 pt-3 border-t border-hairline">
                <div class="min-w-0 text-xs text-ink/70 truncate">
                    ${escHtml(item.created_by?.name) || '-'} · ${escHtml(item.branch_id?.name) || '-'}
                </div>
                <div class="flex items-center gap-1 shrink-0">
                    <button type="button" class="btn-view-deposit text-ink hover:text-indigo-400 transition-colors p-2" title="ดูรายละเอียด" aria-label="ดูรายละเอียด">
                        <i class="fa-solid fa-eye"></i>
                    </button>
                    ${editButtonMarkup(item)}
                    <button type="button" class="btn-print-deposit text-ink hover:text-amber-400 transition-colors p-2" data-id="${item._id}" title="พิมพ์ใบมัดจำ">
                        <i class="fa-solid fa-print"></i>
                    </button>
                </div>
            </div>
        `;
        bindDepositActionHandlers(card, item);
        return card;
    };

    // จุดเดียวที่ตัดสินว่าจะ render ตารางหรือการ์ด — ใช้ทั้งตอน fetch เสร็จและตอนแค่สลับมุมมอง (อ่านจาก depositCache)
    const renderDepositResults = (errorMessage = null) => {
        if (!depositTableBody) return;

        if (depositViewListWrap) depositViewListWrap.classList.toggle('hidden', depositViewMode !== 'list');
        if (depositViewCardsWrap) depositViewCardsWrap.classList.toggle('hidden', depositViewMode !== 'card');

        if (errorMessage) {
            depositTableBody.innerHTML = depositStateRow(errorMessage, 'text-red-400');
            if (depositViewCardsWrap) depositViewCardsWrap.innerHTML = depositStateCard(errorMessage, 'text-red-400');
            if (depositResultCount) depositResultCount.textContent = '';
            return;
        }

        if (depositCache.length > 0) {
            if (depositViewMode === 'card') {
                const frag = document.createDocumentFragment();
                depositCache.forEach(item => frag.appendChild(renderDepositCard(item)));
                depositViewCardsWrap.innerHTML = '';
                depositViewCardsWrap.appendChild(frag);
            } else {
                const frag = document.createDocumentFragment();
                depositCache.forEach(item => frag.appendChild(depositTableRowMarkup(item)));
                depositTableBody.innerHTML = '';
                depositTableBody.appendChild(frag);
            }
            if (depositResultCount) depositResultCount.textContent = `แสดง ${depositCache.length} รายการ`;
        } else {
            depositTableBody.innerHTML = depositStateRow('ไม่พบข้อมูลใบมัดจำสินค้าตามตัวเลือก');
            if (depositViewCardsWrap) depositViewCardsWrap.innerHTML = depositStateCard('ไม่พบข้อมูลใบมัดจำสินค้าตามตัวเลือก');
            if (depositResultCount) depositResultCount.textContent = '';
        }
    };

    // ซิงก์คลาส active/idle ของปุ่มสลับมุมมองให้ตรงกับ depositViewMode ปัจจุบัน (ไม่ render ข้อมูล)
    const syncDepositViewButtons = (mode) => window.syncViewToggleButtons(depositViewListBtn, depositViewCardBtn, mode);

    // สลับมุมมอง List/Card — re-render จาก depositCache ทันที ไม่ยิง /api/deposits ซ้ำ
    const applyDepositViewMode = (mode) => {
        depositViewMode = mode;
        localStorage.setItem('deposit_view_mode', mode);
        syncDepositViewButtons(mode);
        renderDepositResults();
    };

    if (depositViewListBtn) depositViewListBtn.addEventListener('click', () => applyDepositViewMode('list'));
    if (depositViewCardBtn) depositViewCardBtn.addEventListener('click', () => applyDepositViewMode('card'));
    // ซิงก์ปุ่มให้ตรงกับโหมดที่จำไว้ตั้งแต่โหลดสคริปต์ครั้งแรก — ก่อน loadDeposits() ที่ script.js เรียกตอนเข้าเพจ
    syncDepositViewButtons(depositViewMode);
    if (depositViewListWrap) depositViewListWrap.classList.toggle('hidden', depositViewMode !== 'list');
    if (depositViewCardsWrap) depositViewCardsWrap.classList.toggle('hidden', depositViewMode !== 'card');

    async function loadDeposits() {
        if (!depositTableBody) return;

        const branchVal = depositFilterBranch ? depositFilterBranch.value : 'ALL';
        const statusVal = depositFilterStatus ? depositFilterStatus.value : 'รอดำเนินการ';
        const stageVal = depositFilterStage ? depositFilterStage.value : 'ALL';
        const startVal = depositFilterStartDate ? depositFilterStartDate.value : '';
        const endVal = depositFilterEndDate ? depositFilterEndDate.value : '';
        const searchVal = depositFilterSearch ? depositFilterSearch.value : '';

        let params = [];
        if (statusVal !== 'ALL') params.push(`status=${statusVal}`);
        if (branchVal !== 'ALL') params.push(`branch_id=${branchVal}`);
        if (stageVal !== 'ALL') params.push(`stage=${stageVal}`);
        if (startVal) params.push(`startDate=${startVal}`);
        if (endVal) params.push(`endDate=${endVal}`);
        if (searchVal) params.push(`search=${encodeURIComponent(searchVal)}`);
        let url = `/api/deposits?` + params.join('&');

        const user = JSON.parse(localStorage.getItem('silmin_user') || '{}');
        const userRole = user.role || '';
        const canFilterBranch = user.permissions && (user.permissions.filter_stock_branch || userRole === 'Administrator' || userRole === 'ผู้จัดการ');

        if (!canFilterBranch) {
            const userBranchId = getLoggedUserBranchId();
            if (depositFilterBranch) {
                depositFilterBranch.value = userBranchId;
                depositFilterBranch.disabled = true;
            }
            if (depositBranchHeader) {
                depositBranchHeader.textContent = `สาขา: ${user.branch?.name || 'สาขาของคุณ'}`;
            }
        } else {
            if (depositFilterBranch) {
                depositFilterBranch.disabled = false;
            }
            if (depositBranchHeader && depositFilterBranch) {
                const selectedText = depositFilterBranch.options[depositFilterBranch.selectedIndex]?.textContent || 'ทั้งหมด';
                depositBranchHeader.textContent = `สาขา: ${selectedText}`;
            }
        }

        // ชิปต้องอัปเดตทันทีที่ผู้ใช้เปลี่ยนตัวกรอง ไม่ต้องรอ API ตอบ
        renderDepositChips();
        if (depositResultCount) depositResultCount.textContent = '';
        renderDepositSkeleton();

        try {
            const token = localStorage.getItem('silmin_token');
            const response = await fetch(url, {
                headers: { 'Authorization': `Bearer ${token}` }
            });
            const result = await response.json();

            depositCache = (result.success && Array.isArray(result.data)) ? result.data : [];
            renderDepositResults();
        } catch (e) {
            console.error('Error loading deposits list:', e);
            depositCache = [];
            renderDepositResults('เกิดข้อผิดพลาดในการโหลดรายการมัดจำ');
            showToast('เกิดข้อผิดพลาดในการโหลดรายการมัดจำ', 'error');
        }
    }

    const openCreateDepositModal = () => {
        if (!depositForm) return;
        depositForm.reset();
        editDepositId.value = '';
        depositModalTitle.innerHTML = 'บันทึกรายการจองมัดจำใหม่';
        depositSplitRow.classList.add('hidden');
        modalDepositRemaining.value = '0';

        populateDepositProducts();
        populateDepositColorAndCapacity();
        syncDepositCustomMode();

        modalCreateDeposit.classList.remove('opacity-0', 'pointer-events-none');
        const content = modalCreateDeposit.querySelector('.modal-content');
        if (content) {
            content.classList.remove('scale-95');
            content.classList.add('scale-100');
        }
    };

    // เปิดฟอร์มเดียวกับการสร้างใบ แต่เติมค่าของใบเดิมและบันทึกด้วย PUT (ดู submit handler)
    let editingDepositOriginal = null; // ใบเดิมที่กำลังแก้ — ใช้กันรหัสสินค้าหลุดถ้าหาสินค้าในแคชไม่เจอ
    const openEditDepositModal = (deposit) => {
        if (!depositForm || !deposit) return;
        openCreateDepositModal(); // ล้างฟอร์ม + เติมรายการสินค้า/สี/ความจุ
        editDepositId.value = deposit._id;
        editingDepositOriginal = deposit;
        depositModalTitle.innerHTML = `แก้ไขใบมัดจำ ${escHtml(deposit.deposit_number)}`;

        modalDepositCustomerName.value = deposit.customer_name || '';
        modalDepositCustomerPhone.value = deposit.customer_phone || '';

        // สินค้า: มีรหัสสินค้าและหาเจอในแคช = เลือกชื่อ/สี/ความจุตามจริง · ไม่เจอ = โหมดพิมพ์ชื่อเอง
        const cached = findCachedProduct(deposit.product_id);
        if (cached && [...modalDepositProductId.options].some(o => o.value === cached.name)) {
            modalDepositProductId.value = cached.name;
            modalDepositProductId.dispatchEvent(new Event('change'));
            const colorName = cached.color_id && (cached.color_id.name || cached.color_id);
            const capName = cached.capacity_id && (cached.capacity_id.name || cached.capacity_id);
            const clickPick = (containerId, value) => {
                if (!value) return;
                const el = [...(document.getElementById(containerId)?.children || [])].find(c => c.dataset.value === value);
                if (el) el.click();
            };
            clickPick('modal-deposit-color-container', colorName);
            clickPick('modal-deposit-capacity-container', capName);
        } else {
            modalDepositProductId.value = CUSTOM_PRODUCT;
            modalDepositProductId.dispatchEvent(new Event('change'));
            if (modalDepositCustomName) modalDepositCustomName.value = deposit.product_name || '';
        }

        // เติมค่าตัวเลขหลังสุด เพราะการเลือกสินค้า/สีจะเติมราคาอัตโนมัติทับ
        modalDepositImei.value = deposit.imei || '';
        modalDepositProductPrice.value = deposit.product_price ?? '';
        modalDepositAmount.value = deposit.deposit_amount ?? '';
        updateDepositRemaining(modalDepositProductPrice, modalDepositAmount, modalDepositRemaining);
        modalDepositPaymentMethod.value = deposit.payment_method || 'เงินสด';
        modalDepositPaymentMethod.dispatchEvent(new Event('change'));
        if (deposit.payment_method === 'ผสม') {
            modalDepositCashAmount.value = deposit.cash_amount || '';
            modalDepositTransferAmount.value = deposit.transfer_amount || '';
        }
        if (deposit.appointment_date) {
            const d = new Date(deposit.appointment_date);
            modalDepositAppointment.value = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
        }
        if (deposit.stage) modalDepositStage.value = deposit.stage;
        modalDepositNotes.value = deposit.notes || '';
    };

    const closeCreateDepositModal = () => {
        modalCreateDeposit.classList.add('opacity-0', 'pointer-events-none');
        const content = modalCreateDeposit.querySelector('.modal-content');
        if (content) {
            content.classList.remove('scale-100');
            content.classList.add('scale-95');
        }
    };

    // opts.manage = เปิดจากปุ่มดินสอ: เห็นปุ่มจัดการ (แก้ไข/ส่งมอบ/ยกเลิก/ยึด) · ไม่ใส่ = ตาดูอย่างเดียว
    const openDepositDetailsModal = (deposit, opts = {}) => {
        const manage = !!opts.manage;
        activeDeposit = deposit;
        const detailTitle = document.getElementById('deposit-details-title');
        if (detailTitle) detailTitle.innerHTML = manage
            ? '<i class="fa-solid fa-pen text-accent-ink"></i> จัดการใบมัดจำสินค้า'
            : '<i class="fa-solid fa-circle-info text-accent-ink"></i> รายละเอียดใบมัดจำสินค้า';
        const editSection = document.getElementById('detail-action-edit-section');
        if (editSection) editSection.classList.toggle('hidden', !(manage && deposit.status === 'รอดำเนินการ'));

        detailDepositNumber.textContent = deposit.deposit_number;
        // ใช้ป้ายสถานะสูตรเดียวกับในตาราง (จุดสี + tint 12%) แทนการสลับคลาสเองทีละชุด
        detailDepositStatus.innerHTML = depositStatusBadge(deposit.status);

        detailDepositCustomer.textContent = deposit.customer_name;
        detailDepositPhone.textContent = deposit.customer_phone;
        detailDepositProduct.textContent = deposit.product_name;
        detailDepositImeiText.textContent = deposit.imei || 'ไม่ระบุ (จองล่วงหน้า/รอสินค้า)';
        detailDepositPrice.textContent = '฿' + deposit.product_price.toLocaleString();
        detailDepositPaid.textContent = '฿' + deposit.deposit_amount.toLocaleString() + ' (' + deposit.payment_method + ')';
        detailDepositRemaining.textContent = '฿' + deposit.remaining_amount.toLocaleString();

        const createdDate = new Date(deposit.createdAt).toLocaleDateString('th-TH', { hour: '2-digit', minute: '2-digit' }) + ' น.';
        const apptDate = deposit.appointment_date ? new Date(deposit.appointment_date).toLocaleDateString('th-TH') : 'ไม่ระบุ';
        detailDepositDates.innerHTML = `วันที่ทำจอง: <span class="text-ink font-medium">${createdDate}</span><br/>นัดรับเครื่อง: <span class="text-ink font-medium">${apptDate}</span>`;

        detailDepositSender.textContent = `${deposit.created_by?.name || '-'} / สาขา: ${deposit.branch_id?.name || '-'}`;

        detailPickupToPay.value = '฿' + deposit.remaining_amount.toLocaleString();
        detailPickupPaymentMethod.value = 'เงินสด';
        detailPickupSplitRow.classList.add('hidden');
        detailPickupCashAmount.value = '';
        detailPickupTransferAmount.value = '';
        detailCancelReason.value = '';
        const refundRadio = document.querySelector('input[name="detail-cancel-refund"][value="refund"]');
        if (refundRadio) refundRadio.checked = true; // ค่าเริ่มต้น = คืนเงิน กันกดยืนยันโดยไม่ได้ตั้งใจเลือกยึด
        if (detailForfeitReason) detailForfeitReason.value = '';

        if (deposit.status === 'รอดำเนินการ' && !manage) {
            // ตาดูอย่างเดียว: ซ่อนปุ่มดำเนินการทั้งหมด
            detailActionCompleteSection.classList.add('hidden');
            detailActionCancelSection.classList.add('hidden');
            if (detailActionForfeitSection) detailActionForfeitSection.classList.add('hidden');
            if (detailActionAccessorySection) detailActionAccessorySection.classList.add('hidden');
            detailHistoryInfoSection.classList.add('hidden');
        } else if (deposit.status === 'รอดำเนินการ') {
            // ใบที่จองสินค้าที่ยังไม่มีในระบบ (ไม่มี product_id) ส่งมอบจากหน้านี้ไม่ได้ — ซ่อนส่วนส่งมอบ ให้ไปขายที่หน้าขายแทน
            detailActionCompleteSection.classList.toggle('hidden', !deposit.product_id);
            detailActionCancelSection.classList.remove('hidden');
            // ยึดมัดจำได้เฉพาะหลังเลยวันนัดรับเครื่อง — ก่อนถึงกำหนดไม่โชว์ส่วนนี้เลย
            if (detailActionForfeitSection) detailActionForfeitSection.classList.toggle('hidden', !isDepositOverdue(deposit));
            // เปลี่ยนเป็นอุปกรณ์เสริม: โชว์กับทุกใบที่ยังรอดำเนินการ — ใบที่เลยกำหนดแล้วพนักงานเลือกเองว่าจะยึดหรืออนุโลมให้ลูกค้า
            if (detailActionAccessorySection) detailActionAccessorySection.classList.remove('hidden');
            const accTitle = document.getElementById('detail-accessory-title');
            const accText = document.getElementById('detail-accessory-text');
            if (accTitle && accText) {
                if (!deposit.product_id) {
                    accTitle.textContent = 'สินค้าที่จองยังไม่มีในระบบ — ส่งมอบที่หน้าขาย';
                    accText.textContent = 'ใบนี้จองสินค้าที่ยังไม่มีในระบบ จึงส่งมอบจากหน้านี้ไม่ได้ เมื่อสินค้าเข้าระบบและลูกค้ามารับ กดปุ่มนี้เพื่อไปหน้าขาย เลือกสินค้า แล้วกดชำระเงิน ระบบจะหักเงินมัดจำนี้ให้เอง (ถ้าลูกค้าขอเปลี่ยนเป็นอุปกรณ์เสริมแทน ก็ทำแบบเดียวกัน)';
                } else {
                    accTitle.textContent = 'ลูกค้าขอเปลี่ยนเป็นอุปกรณ์เสริมแทนเครื่อง';
                    accText.textContent = 'ใช้เมื่อลูกค้ามาตามกำหนดแต่ไม่เอาเครื่อง กดแล้วระบบพาไปหน้าขาย เลือกอุปกรณ์เสริม แล้วกดชำระเงิน เงินมัดจำนี้จะถูกหักให้เอง ถ้ามัดจำเหลือจากราคาอุปกรณ์เสริม ส่วนที่เหลือไม่ทอนคืนและนับเป็นรายได้ของร้าน';
                }
            }
            detailHistoryInfoSection.classList.add('hidden');

            if (deposit.imei && deposit.imei.trim() !== '') {
                detailAssignImeiRow.classList.add('hidden');
            } else {
                detailAssignImeiRow.classList.remove('hidden');
                if (detailAssignImeiSelect) {
                    detailAssignImeiSelect.value = '';
                }
            }
        } else {
            detailActionCompleteSection.classList.add('hidden');
            detailActionCancelSection.classList.add('hidden');
            if (detailActionForfeitSection) detailActionForfeitSection.classList.add('hidden');
            if (detailActionAccessorySection) detailActionAccessorySection.classList.add('hidden');
            detailHistoryInfoSection.classList.remove('hidden');

            if (deposit.status === 'ยึดมัดจำ') {
                detailHistoryCompletedByLabel.textContent = 'ผู้ยึดมัดจำ';
                detailHistoryCompletedAtLabel.textContent = 'วันเวลาที่ยึดมัดจำ';
                detailHistoryCompletedBy.textContent = deposit.forfeited_by?.name || '-';
                detailHistoryCompletedAt.textContent = deposit.forfeited_at ? new Date(deposit.forfeited_at).toLocaleString('th-TH') : '-';
                detailHistoryBillRow.classList.add('hidden');
                detailHistoryReasonRow.classList.remove('hidden');
                detailHistoryReason.textContent = deposit.forfeit_reason || 'ไม่ระบุ';
            } else if (deposit.status === 'สำเร็จ') {
                detailHistoryCompletedByLabel.textContent = 'ผู้ส่งมอบสินค้า';
                detailHistoryCompletedAtLabel.textContent = 'วันเวลาที่ส่งมอบ';
                detailHistoryCompletedBy.textContent = deposit.completed_by?.name || '-';
                detailHistoryCompletedAt.textContent = new Date(deposit.completed_at).toLocaleString('th-TH');
                detailHistoryBillRow.classList.remove('hidden');
                detailHistoryBill.textContent = deposit.bill_number;
                detailHistoryReasonRow.classList.add('hidden');
            } else {
                detailHistoryCompletedByLabel.textContent = 'ผู้ยกเลิกรายการ';
                detailHistoryCompletedAtLabel.textContent = 'วันเวลาที่ยกเลิก';
                detailHistoryCompletedBy.textContent = deposit.cancelled_by?.name || '-';
                detailHistoryCompletedAt.textContent = new Date(deposit.cancelled_at).toLocaleString('th-TH');
                detailHistoryBillRow.classList.add('hidden');
                detailHistoryReasonRow.classList.remove('hidden');
                detailHistoryReason.textContent = deposit.cancel_reason || 'ไม่ระบุ';
            }
        }

        modalDepositDetails.classList.remove('opacity-0', 'pointer-events-none');
        const content = modalDepositDetails.querySelector('.modal-content');
        if (content) {
            content.classList.remove('scale-95');
            content.classList.add('scale-100');
        }
    };

    const closeDepositDetailsModal = () => {
        modalDepositDetails.classList.add('opacity-0', 'pointer-events-none');
        const content = modalDepositDetails.querySelector('.modal-content');
        if (content) {
            content.classList.remove('scale-100');
            content.classList.add('scale-95');
        }
    };

    async function printDepositSlip(depositId) {
        try {
            const token = localStorage.getItem('silmin_token');
            const r = await fetch(`/api/deposits?_id=${depositId}`, {
                headers: { 'Authorization': `Bearer ${token}` }
            });
            const d = await r.json();
            if (!d.success || !d.data || d.data.length === 0) {
                showToast('ไม่สามารถดึงข้อมูลสำหรับพิมพ์ได้', 'error');
                return;
            }
            const deposit = d.data[0];
            const printWindow = window.open('', '_blank', 'width=900,height=1100');

            const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
            const fmt = (n) => Number(n || 0).toLocaleString('en-US');
            // วันที่แบบ วว/ดด/ปป (พ.ศ.) — ใบนัดรับใช้ปี 2 หลัก ใบเสร็จใช้ปี 4 หลัก
            const thDate = (v, shortYear) => {
                const dt = new Date(v);
                const y = String(dt.getFullYear() + 543);
                return String(dt.getDate()).padStart(2, '0') + '/' + String(dt.getMonth() + 1).padStart(2, '0') + '/' + (shortYear ? y.slice(2) : y);
            };
            const issuedStr = thDate(deposit.createdAt) + ' ' + new Date(deposit.createdAt).toLocaleTimeString('en-GB');
            const apptStr = deposit.appointment_date ? thDate(deposit.appointment_date, true) : '-';

            // ใบมัดจำไม่ได้เก็บสีแยก — product_name = ชื่อ + ความจุ + สี จึงแยกสีออกจากท้ายชื่อด้วยรายชื่อสีในระบบ
            let itemName = deposit.product_name || '';
            let colorName = '';
            const colors = (window.masterDataCache && window.masterDataCache.colors) || [];
            const hit = colors
                .map(c => c && c.name)
                .filter(n => n && itemName.toLowerCase().endsWith(n.toLowerCase()))
                .sort((x, y) => y.length - x.length)[0];
            if (hit) {
                colorName = itemName.slice(itemName.length - hit.length);
                itemName = itemName.slice(0, itemName.length - hit.length).trim();
            }

            const total = Number(deposit.deposit_amount) || 0;
            const emptyRows = Array.from({ length: 4 }, () => '<tr class="empty"><td></td><td></td><td></td><td></td></tr>').join('');
            const me = JSON.parse(localStorage.getItem('silmin_user') || '{}');
            const recorderName = me.name || me.username || '-';

            printWindow.document.write(`
                <html>
                <head>
                    <meta charset="utf-8">
                    <title>ใบรับเงินมัดจำ - ${esc(deposit.customer_name)}</title>
                    <link rel="stylesheet" href="/vendor/fonts/fonts.css?v=2">
                    <style>
                        @page { size: A4; margin: 14mm; }
                        * { box-sizing: border-box; }
                        body { font-family: 'Sarabun', 'Prompt', 'Outfit', sans-serif; color: #111; margin: 0; font-size: 13px; line-height: 1.5; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
                        .page { max-width: 760px; margin: 0 auto; padding: 24px 0; }
                        .title-wrap { text-align: center; margin-bottom: 22px; }
                        .title { display: inline-block; border: 2px solid #111; padding: 8px 40px; font-size: 20px; font-weight: 700; }
                        .head { display: flex; justify-content: space-between; align-items: flex-start; padding-bottom: 16px; border-bottom: 3px solid #111; }
                        .co-name { font-size: 18px; font-weight: 700; margin-bottom: 4px; }
                        .co-line { color: #444; font-size: 12px; }
                        .logo { height: 64px; }
                        .meta { display: grid; grid-template-columns: 1fr 1fr; gap: 12px 28px; margin: 22px 0; }
                        .meta .f { display: flex; gap: 6px; border-bottom: 1px solid #ccc; padding-bottom: 3px; }
                        .meta .f b { white-space: nowrap; font-weight: 600; }
                        table.items { width: 100%; border-collapse: collapse; }
                        .items th { border: 1px solid #111; border-bottom-width: 2px; padding: 7px 8px; font-size: 12px; }
                        .items td { border: 1px solid #ccc; padding: 8px; vertical-align: middle; }
                        .items td:nth-child(1) { text-align: center; width: 54px; }
                        .items td:nth-child(3) { text-align: center; width: 150px; }
                        .items td:nth-child(4) { text-align: right; width: 140px; }
                        .items tr.empty td { height: 38px; background: #f5f5f3; }
                        .lower { display: flex; gap: 28px; margin-top: 20px; }
                        .notes { flex: 1; }
                        .notes b { font-size: 12px; }
                        .notes .box { margin-top: 4px; height: 92px; border: 1px solid #ccc; background: #f5f5f3; border-radius: 4px; padding: 6px 8px; font-size: 12px; }
                        .sum { width: 270px; }
                        .sum .r { display: flex; justify-content: space-between; padding: 6px 0; border-bottom: 1px solid #ddd; color: #444; }
                        .sum .r span:last-child { border-bottom: 1px dashed #999; min-width: 110px; text-align: right; color: #111; }
                        .sum .grand { border-top: 2px solid #111; border-bottom: 0; font-weight: 700; color: #111; font-size: 14px; margin-top: 2px; padding-top: 8px; }
                        .terms { margin-top: 24px; border: 1px solid #ccc; border-radius: 10px; padding: 14px 18px; }
                        .terms h4 { margin: 0 0 10px; font-size: 14px; }
                        .terms .t { display: flex; gap: 10px; margin-bottom: 8px; font-size: 12px; }
                        .terms .n { flex: none; width: 16px; height: 16px; border-radius: 50%; background: #111; color: #fff; font-size: 10px; text-align: center; line-height: 16px; margin-top: 3px; }
                        .sign { display: flex; justify-content: space-between; gap: 24px; margin-top: 34px; text-align: center; }
                        .sign > div { flex: 1; }
                        .sign b { font-size: 13px; }
                        .sign .line { margin-top: 48px; border-top: 1px solid #111; padding-top: 6px; font-size: 12px; }
                    </style>
                </head>
                <body>
                    <div class="page">
                        <div class="title-wrap"><div class="title">ใบสั่งจองสินค้า / ใบรับเงินมัดจำ</div></div>
                        <div class="head">
                            <div>
                                <div class="co-name">บริษัท ซิลมีนโมบาย จำกัด</div>
                                <div class="co-line">เลขที่ 883 ถนนสิโรรส ต.สะเตง อ.เมือง จังหวัดยะลา 95000</div>
                                <div class="co-line">เลขผู้เสียภาษี : 0955562000701</div>
                                <div class="co-line">สาขา : <b>${esc(deposit.branch_id?.name || '-')}</b></div>
                            </div>
                            <img class="logo" src="/deposit-logo.png?v=1" alt="">
                        </div>
                        <div class="meta">
                            <div class="f"><b>ชื่อลูกค้า :</b><span>${esc(deposit.customer_name)}</span></div>
                            <div class="f"><b>วันที่นัดรับ :</b><span>${esc(apptStr)}</span></div>
                            <div class="f"><b>เลขที่ใบเสร็จ :</b><span>${esc(deposit.deposit_number)}</span></div>
                            <div class="f"><b>วันที่ออกใบเสร็จ :</b><span>${esc(issuedStr)}</span></div>
                        </div>
                        <table class="items">
                            <thead><tr><th>ลำดับ</th><th>รายการ</th><th>สี</th><th>จำนวนเงิน (บาท)</th></tr></thead>
                            <tbody>
                                <tr><td>1</td><td>ชำระเงินมัดจำ ${esc(itemName)}</td><td>${esc(colorName)}</td><td>${fmt(total)}</td></tr>
                                ${emptyRows}
                            </tbody>
                        </table>
                        <div class="lower">
                            <div class="notes"><b>หมายเหตุ</b><div class="box">${esc(deposit.notes || '')}</div></div>
                            <div class="sum">
                                <div class="r"><span>รวมเงิน</span><span>${fmt(total)}</span></div>
                                <div class="r"><span>ส่วนลด</span><span>0</span></div>
                                <div class="r grand"><span>จำนวนทั้งสิ้น</span><span>${fmt(total)}</span></div>
                            </div>
                        </div>
                        <div class="terms">
                            <h4>เงื่อนไขการมัดจำ</h4>
                            <div class="t"><span class="n">1</span><div><b>การยกเลิกคำสั่งซื้อ:</b> หากลูกค้ายกเลิกคำสั่งซื้อ ทางร้านขอสงวนสิทธิ์ไม่คืนเงินมัดจำในทุกกรณี</div></div>
                            <div class="t"><span class="n">2</span><div><b>การโอนสิทธิ์และการเปลี่ยนสินค้า:</b> เงินมัดจำนี้มีผลสมบูรณ์เฉพาะกับสินค้าและผู้สั่งซื้อที่ระบุไว้ในเอกสารเท่านั้น ไม่สามารถโอนสิทธิ์ให้บุคคลอื่น หรือนำไปใช้เป็นส่วนลดในการซื้อสินค้ารายการอื่นแทนได้</div></div>
                            <div class="t"><span class="n">3</span><div><b>การผิดนัดหมายรับสินค้า:</b> กรณีลูกค้าไม่มารับสินค้าตามวันและเวลาที่กำหนด ทางร้านขอสงวนสิทธิ์ไม่คืนเงินมัดจำ และอาจมีการเรียกเก็บค่าดำเนินการเพิ่มเติมตามความเหมาะสม</div></div>
                        </div>
                        <div class="sign">
                            <div><b>ผู้ชำระเงิน</b><div class="line">( ${esc(deposit.customer_name)} )</div></div>
                            <div><b>ผู้รับเงิน</b><div class="line">( ${esc(deposit.created_by?.name || '-')} )</div></div>
                            <div><b>ผู้บันทึกข้อมูล</b><div class="line">( ${esc(recorderName)} )</div></div>
                        </div>
                    </div>
                    <script>
                        window.onload = function() {
                            window.print();
                            setTimeout(function() { window.close(); }, 500);
                        };
                    <\/script>
                </body>
                </html>
            `);
            printWindow.document.close();
        } catch (e) {
            console.error('Print Error:', e);
            showToast('เกิดข้อผิดพลาดในการพิมพ์', 'error');
        }
    }

    // ตัวกรองบนแถบควบคุม — เปลี่ยนแล้วยิงทันที
    if (depositFilterBranch) depositFilterBranch.addEventListener('change', loadDeposits);
    if (depositFilterStatus) depositFilterStatus.addEventListener('change', loadDeposits);
    if (depositFilterStage) depositFilterStage.addEventListener('change', loadDeposits);

    // ช่องค้นหาต้องหน่วงก่อนยิง — เดิมผูก 'input' กับ loadDeposits ตรงๆ ทำให้ยิง API ทุกตัวอักษรที่พิมพ์
    // คำค้น 10 ตัวอักษร = 10 requests ทั้งที่ผู้ใช้ต้องการผลลัพธ์ชุดเดียว
    let depositSearchTimer = null;
    if (depositFilterSearch) {
        depositFilterSearch.addEventListener('input', () => {
            clearTimeout(depositSearchTimer);
            depositSearchTimer = setTimeout(loadDeposits, 300);
        });
    }

    // ตัวกรองในพาเนลละเอียด — ไม่ยิงทันทีตอนเปลี่ยน รอกด "ตกลง" (ไวยากรณ์เดียวกับพาเนลกรองหน้า #stock)
    if (btnDepositFilter) btnDepositFilter.addEventListener('click', openDepositFilterPanel);
    if (btnDepositFilterClose) btnDepositFilterClose.addEventListener('click', closeDepositFilterPanel);
    if (btnDepositFilterApply) {
        btnDepositFilterApply.addEventListener('click', () => {
            closeDepositFilterPanel();
            loadDeposits();
        });
    }
    if (btnDepositFilterReset) {
        btnDepositFilterReset.addEventListener('click', () => {
            closeDepositFilterPanel();
            resetAllDepositFilters();
        });
    }
    // คลิกพื้นที่มืดนอกพาเนล = ปิด (ไม่ใช้ค่าที่เพิ่งเลือก)
    if (depositFilterPanel) {
        depositFilterPanel.addEventListener('click', (e) => {
            if (e.target === depositFilterPanel) closeDepositFilterPanel();
        });
    }

    // Open/Close Modals Listeners
    if (btnOpenCreateDeposit) btnOpenCreateDeposit.addEventListener('click', openCreateDepositModal);
    const btnDetailEditDeposit = document.getElementById('btn-detail-edit-deposit');
    if (btnDetailEditDeposit) {
        btnDetailEditDeposit.addEventListener('click', () => {
            const dep = activeDeposit;
            if (!dep) return;
            closeDepositDetailsModal();
            openEditDepositModal(dep);
        });
    }

    // ส่งออกรายการมัดจำที่แสดงอยู่ (ตามตัวกรองปัจจุบัน) เป็น Excel / PDF
    window.bindExportMenu('deposit-export-wrap', (format) => {
        const fd = (d, time) => d ? new Date(d).toLocaleString('th-TH', time ? undefined : { dateStyle: 'short' }) : '-';
        window.exportTableData(format, {
            title: 'การมัดจำและจองสินค้า',
            fileName: 'การมัดจำและจองสินค้า',
            sheetName: 'การมัดจำ',
            header: ['เลขที่ใบมัดจำ', 'วันที่ทำรายการ', 'ลูกค้า', 'เบอร์โทร', 'สินค้าจอง', 'IMEI', 'ราคาเต็ม', 'ยอดมัดจำ', 'ค้างชำระ', 'วิธีชำระ', 'นัดรับเครื่อง', 'สถานะ', 'ขั้นตอน', 'เลขที่บิล', 'ผู้ทำรายการ', 'สาขา'],
            numCols: [6, 7, 8],
            rows: depositCache.map(i => [
                i.deposit_number || '', fd(i.createdAt, true), i.customer_name || '', i.customer_phone || '',
                i.product_name || '', i.imei || '', Number(i.product_price) || 0, Number(i.deposit_amount) || 0,
                Number(i.remaining_amount) || 0, i.payment_method || '', fd(i.appointment_date), i.status || '',
                i.stage || '', i.bill_number || '', i.created_by?.name || '', i.branch_id?.name || ''
            ])
        });
    });
    if (btnCloseCreateDeposit) btnCloseCreateDeposit.addEventListener('click', closeCreateDepositModal);
    if (btnCancelCreateDeposit) btnCancelCreateDeposit.addEventListener('click', closeCreateDepositModal);
    if (btnCloseDepositDetails) btnCloseDepositDetails.addEventListener('click', closeDepositDetailsModal);
    if (btnCloseDepositDetailModal) btnCloseDepositDetailModal.addEventListener('click', closeDepositDetailsModal);

    // Split rows on forms toggle
    if (modalDepositProductId) {
        modalDepositProductId.addEventListener('change', (e) => {
            const productName = e.target.value.trim();

            // เลือก "สินค้าที่ยังไม่มีในรายการ": ให้พิมพ์ชื่อเอง ไม่ตรวจกับรายการสินค้าในระบบ
            if (productName === CUSTOM_PRODUCT) {
                syncDepositCustomMode();
                modalDepositProductPrice.value = '';
                populateDepositColorAndCapacity();
                updateDepositRemaining(modalDepositProductPrice, modalDepositAmount, modalDepositRemaining);
                if (modalDepositCustomName) modalDepositCustomName.focus();
                return;
            }
            syncDepositCustomMode();

            const matched = window.masterDataCache && Array.isArray(window.masterDataCache.productNames)
                ? window.masterDataCache.productNames.find(x => x.name.toLowerCase() === productName.toLowerCase())
                : null;

            if (!matched && productName !== '') {
                showToast('ไม่พบสินค้า "' + productName + '" ในการตั้งค่าระบบ', 'error');
                e.target.value = '';
                return;
            }

            modalDepositProductPrice.value = '';
            populateDepositColorAndCapacity();
            updateDepositRemaining(modalDepositProductPrice, modalDepositAmount, modalDepositRemaining);
        });
    }

    const handleDepositVariationChange = () => {
        if (isCustomDepositProduct()) return; // สินค้าพิมพ์เอง: ไม่มีราคาในระบบให้เติม ห้ามล้างราคาที่พนักงานพิมพ์
        const productName = modalDepositProductId.value.trim();
        const colorName = modalDepositColor ? modalDepositColor.value.trim() : '';
        const capacityName = modalDepositCapacity ? modalDepositCapacity.value.trim() : '';

        if (!productName || !colorName || !capacityName) return;
        if (typeof allProductsCache === 'undefined' || !Array.isArray(allProductsCache)) return;

        const matchedProduct = allProductsCache.find(p => {
            if (p.name !== productName) return false;
            const pColorName = p.color_id && (typeof p.color_id === 'object' ? p.color_id.name : p.color_id);
            const pCapName = p.capacity_id && (typeof p.capacity_id === 'object' ? p.capacity_id.name : p.capacity_id);
            return pColorName === colorName && pCapName === capacityName;
        });

        if (matchedProduct) {
            modalDepositProductPrice.value = matchedProduct.price || 0;
            updateDepositRemaining(modalDepositProductPrice, modalDepositAmount, modalDepositRemaining);
        } else {
            // ยังไม่แจ้ง error ทันที เผื่อผู้ใช้ยังพิมพ์ไม่เสร็จ
            modalDepositProductPrice.value = '';
            updateDepositRemaining(modalDepositProductPrice, modalDepositAmount, modalDepositRemaining);
        }
    };

    if (modalDepositColor) {
        modalDepositColor.addEventListener('change', handleDepositVariationChange);
    }

    if (modalDepositCapacity) {
        modalDepositCapacity.addEventListener('change', handleDepositVariationChange);
    }

    // ---------- กรอก IMEI แล้วเติมข้อมูลสินค้าให้อัตโนมัติ ----------
    // ถามเซิร์ฟเวอร์ (GET /deposits/imei-lookup) ตรงตัวเท่านั้น — ไม่ค้นจาก allProductsCache เพราะหน้านี้อาจยังไม่ได้โหลดสต็อก
    // หรือโหลดไว้ก่อนรับเครื่องเข้า ทำให้ขึ้นว่า "ไม่พบ" ทั้งที่มีของจริง
    const lookupImei = async (code) => {
        try {
            const res = await authFetch(`${API_BASE_URL}/deposits/imei-lookup?imei=${encodeURIComponent(code)}`);
            const json = await res.json();
            return json.success ? json : null;
        } catch (err) {
            console.error('[DEPOSIT] imei lookup error:', err);
            return null;
        }
    };

    // เลือกสินค้า/สี/ความจุในฟอร์มตามสินค้าที่เจอ — ใช้ลำดับเดียวกับที่ผู้ใช้กดเอง
    // แล้วตั้งราคาจาก selling_price ที่เซิร์ฟเวอร์ส่งมาทับท้ายสุด (ตัวจัดการสี/ความจุเดิมอ่านจากแคชที่อาจว่าง)
    const applyProductToDepositForm = (d) => {
        if (!modalDepositProductId || ![...modalDepositProductId.options].some(o => o.value === d.name)) return false;
        modalDepositProductId.value = d.name;
        modalDepositProductId.dispatchEvent(new Event('change'));
        const clickPick = (containerId, value) => {
            if (!value) return;
            const el = [...(document.getElementById(containerId)?.children || [])].find(c => c.dataset.value === value);
            if (el) el.click();
        };
        clickPick('modal-deposit-color-container', d.color_name);
        clickPick('modal-deposit-capacity-container', d.capacity_name);
        modalDepositProductPrice.value = d.price || 0;
        updateDepositRemaining(modalDepositProductPrice, modalDepositAmount, modalDepositRemaining);
        return true;
    };

    if (modalDepositImei) {
        let lastAutofillImei = '';
        let lookupSeq = 0; // กันผลของคำถามเก่าตีกับค่าที่พิมพ์ใหม่กว่า
        let lookupTimer = null;
        const runLookup = async (code, { warnIfMissing }) => {
            const seq = ++lookupSeq;
            const json = await lookupImei(code);
            if (seq !== lookupSeq || modalDepositImei.value.trim() !== code) return; // ค่าในช่องเปลี่ยนไปแล้ว
            if (!json) return;
            if (!json.found) {
                if (warnIfMissing) showToast('ไม่พบ IMEI นี้ในสต็อก (อาจขายไปแล้ว) — ถ้าเป็นการจองล่วงหน้าให้เว้นช่อง IMEI ว่างไว้', 'warning');
                return;
            }
            if (code === lastAutofillImei) return;
            if (applyProductToDepositForm(json.data)) {
                lastAutofillImei = code;
                const other = !json.data.in_my_branch;
                showToast(`เติมข้อมูลสินค้าจาก IMEI แล้ว: ${json.data.name}${other ? ` (เครื่องอยู่สาขา ${json.data.branch_name || 'อื่น'})` : ''}`, other ? 'warning' : 'success');
            }
        };
        modalDepositImei.addEventListener('input', () => {
            const code = modalDepositImei.value.trim();
            clearTimeout(lookupTimer);
            if (!code) { lastAutofillImei = ''; return; }
            if (code === lastAutofillImei || code.length < 4) return;
            lookupTimer = setTimeout(() => runLookup(code, { warnIfMissing: false }), 400);
        });
        // ออกจากช่องแล้วยังไม่พบ IMEI ในสต็อก = เตือน (ฝั่งเซิร์ฟเวอร์ปฏิเสธอยู่แล้วถ้าบันทึก)
        modalDepositImei.addEventListener('change', () => {
            const code = modalDepositImei.value.trim();
            clearTimeout(lookupTimer);
            if (code) runLookup(code, { warnIfMissing: true });
        });
    }

    if (modalDepositProductPrice) {
        modalDepositProductPrice.addEventListener('input', () => {
            updateDepositRemaining(modalDepositProductPrice, modalDepositAmount, modalDepositRemaining);
        });
    }

    if (modalDepositAmount) {
        modalDepositAmount.addEventListener('input', (e) => {
            updateDepositRemaining(modalDepositProductPrice, modalDepositAmount, modalDepositRemaining);
            const val = Number(e.target.value) || 0;
            handlePaymentMethodChange(modalDepositPaymentMethod, depositSplitRow, modalDepositCashAmount, modalDepositTransferAmount, val);
        });
    }

    if (modalDepositPaymentMethod) {
        modalDepositPaymentMethod.addEventListener('change', (e) => {
            const val = Number(modalDepositAmount.value) || 0;
            handlePaymentMethodChange(e.target, depositSplitRow, modalDepositCashAmount, modalDepositTransferAmount, val);
        });
    }

    if (detailPickupPaymentMethod) {
        detailPickupPaymentMethod.addEventListener('change', (e) => {
            const val = activeDeposit ? activeDeposit.remaining_amount : 0;
            handlePaymentMethodChange(e.target, detailPickupSplitRow, detailPickupCashAmount, detailPickupTransferAmount, val);
        });
    }

    if (btnDepositDetailPrint) {
        btnDepositDetailPrint.addEventListener('click', () => {
            if (activeDeposit) {
                printDepositSlip(activeDeposit._id);
            }
        });
    }

    // Submit Create Form
    if (depositForm) {
        depositForm.addEventListener('submit', async (e) => {
            e.preventDefault();

            const customer_name = modalDepositCustomerName.value.trim();
            const customer_phone = modalDepositCustomerPhone.value.trim();

            const customProduct = isCustomDepositProduct();
            const productNameInput = customProduct
                ? (modalDepositCustomName ? modalDepositCustomName.value.trim() : '')
                : modalDepositProductId.value.trim();
            const colorNameInput = modalDepositColor ? modalDepositColor.value.trim() : '';
            const capacityNameInput = modalDepositCapacity ? modalDepositCapacity.value.trim() : '';

            // ตรวจช่องบังคับเองทีละช่องตามลำดับที่เห็นบนหน้าจอ แล้วเตือนแบบ inline
            // (ฟอร์มตั้ง novalidate ไว้เหมือนฟอร์มเพิ่มสินค้า จึงต้องตรวจเองทั้งหมด
            //  ไม่งั้นช่องที่ติด required จะไม่ถูกบังคับเลย)
            // ใช้ window.highlightInvalidInput ตัวเดียวกับโมดัล "เพิ่มสินค้าใหม่" หน้า #stock
            const invalid = (el, msg) => {
                if (window.highlightInvalidInput) window.highlightInvalidInput(el, msg);
                else showToast(msg, 'error');
            };

            if (!customer_name) {
                invalid(modalDepositCustomerName, 'กรุณาระบุชื่อลูกค้า');
                return;
            }
            if (!customer_phone) {
                invalid(modalDepositCustomerPhone, 'กรุณาระบุเบอร์โทรลูกค้า');
                return;
            }
            if (customProduct && !productNameInput) {
                invalid(modalDepositCustomName || modalDepositProductId, 'กรุณาพิมพ์ชื่อสินค้าที่จอง');
                return;
            }
            if (!productNameInput) {
                invalid(modalDepositProductId, 'กรุณาเลือกสินค้าที่จอง');
                return;
            }
            // สีและความจุบังคับเฉพาะสินค้าที่เลือกจากรายการ — สินค้าพิมพ์เองจะใส่หรือไม่ใส่ก็ได้
            if (!customProduct && modalDepositColor && !colorNameInput) {
                invalid(modalDepositColor, 'กรุณาเลือกสีสินค้า');
                return;
            }
            if (!customProduct && modalDepositCapacity && !capacityNameInput) {
                invalid(modalDepositCapacity, 'กรุณาเลือกความจุสินค้า');
                return;
            }
            if (!Number(modalDepositProductPrice.value)) {
                invalid(modalDepositProductPrice, 'กรุณาระบุราคาเต็มสินค้า');
                return;
            }
            if (!Number(modalDepositAmount.value)) {
                invalid(modalDepositAmount, 'กรุณาระบุยอดเงินมัดจำ');
                return;
            }
            if (!modalDepositAppointment.value) {
                invalid(modalDepositAppointment, 'กรุณาระบุวันที่นัดรับเครื่อง');
                return;
            }
            if (!modalDepositPaymentMethod.value) {
                invalid(modalDepositPaymentMethod, 'กรุณาเลือกช่องทางการชำระมัดจำ');
                return;
            }
            if (!modalDepositStage.value) {
                invalid(modalDepositStage, 'กรุณาเลือกขั้นตอนการดำเนินงาน');
                return;
            }

            // จับคู่สินค้าในระบบ — ไม่เจอก็บันทึกได้ (product_id ว่าง) เพื่อจองสินค้าที่ยังไม่มีในระบบ
            // สินค้าพิมพ์เองไม่ต้องหาในระบบเลย · ถ้าเลือกจากรายการแต่โหลดสต็อกไม่ได้ ต้องหยุด ไม่งั้นใบจะหลุดการผูกสินค้าที่มีจริง
            let product_id = null;
            if (!customProduct) {
                if (typeof allProductsCache === 'undefined' || !Array.isArray(allProductsCache)) {
                    showToast('ระบบขัดข้อง กรุณาลองใหม่อีกครั้ง', 'error');
                    return;
                }

                // จับคู่ SKU จาก ชื่อสินค้า + สี + ความจุ (ใช้ชื่อแทน _id เพราะ input เป็น text)
                let matchedProduct = allProductsCache.find(p => {
                    if (p.name !== productNameInput) return false;
                    const pColorName = p.color_id && (typeof p.color_id === 'object' ? p.color_id.name : p.color_id);
                    const pCapName = p.capacity_id && (typeof p.capacity_id === 'object' ? p.capacity_id.name : p.capacity_id);
                    return pColorName === colorNameInput && pCapName === capacityNameInput;
                });

                // หากไม่พบ SKU ที่ตรง ให้หา fallback จากชื่อสินค้าเท่านั้น
                if (!matchedProduct) {
                    matchedProduct = allProductsCache.find(p => p.name === productNameInput);
                }
                if (matchedProduct) product_id = matchedProduct._id;
            }
            const colorName = colorNameInput;
            const capacityName = capacityNameInput;
            const product_name = [productNameInput, capacityName, colorName].filter(Boolean).join(' ').trim();

            const product_price = Number(modalDepositProductPrice.value) || 0;
            const deposit_amount = Number(modalDepositAmount.value) || 0;
            const appointment_date = modalDepositAppointment.value;
            const imei = modalDepositImei.value.trim();
            const payment_method = modalDepositPaymentMethod.value;
            const cash_amount = Number(modalDepositCashAmount.value) || 0;
            const transfer_amount = Number(modalDepositTransferAmount.value) || 0;
            const stage = modalDepositStage.value;
            const notes = modalDepositNotes.value.trim();

            if (payment_method === 'ผสม' && (cash_amount + transfer_amount !== deposit_amount)) {
                invalid(modalDepositCashAmount, 'ยอดเงินสดและยอดเงินโอนต้องรวมกันได้เท่ากับยอดมัดจำ');
                return;
            }

            const submitBtn = document.getElementById('btn-submit-deposit');
            submitBtn.disabled = true;
            submitBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> กำลังบันทึก...';

            try {
                let body = {
                    customer_name, customer_phone, product_id, product_name, product_price,
                    deposit_amount, appointment_date, imei, payment_method, stage, notes
                };
                if (payment_method === 'ผสม') {
                    body.cash_amount = cash_amount;
                    body.transfer_amount = transfer_amount;
                } else if (payment_method === 'เงินสด') {
                    body.cash_amount = deposit_amount;
                    body.transfer_amount = 0;
                } else {
                    body.cash_amount = 0;
                    body.transfer_amount = deposit_amount;
                }

                const editingId = editDepositId.value;
                // แก้ใบที่ผูกสินค้าในระบบไว้ แต่หาสินค้านั้นในแคชไม่เจอ (ฟอร์มเลยเป็นโหมดพิมพ์ชื่อเอง) และไม่ได้เปลี่ยนชื่อ
                // = ไม่ส่ง product_id เพื่อคงการผูกเดิมไว้ ไม่งั้นใบจะกลายเป็น "สินค้าที่ยังไม่มีในระบบ" แล้วส่งมอบไม่ได้
                if (editingId && !body.product_id && editingDepositOriginal && editingDepositOriginal.product_id
                    && product_name === editingDepositOriginal.product_name) {
                    delete body.product_id;
                }
                const token = localStorage.getItem('silmin_token');
                // PUT/POST ไม่ retry อัตโนมัติ — ปุ่มบันทึกถูก disable ระหว่างส่ง กันกดซ้ำ
                const response = await fetch(editingId ? `/api/deposits/${editingId}` : '/api/deposits', {
                    method: editingId ? 'PUT' : 'POST',
                    headers: {
                        'Authorization': `Bearer ${token}`,
                        'Content-Type': 'application/json'
                    },
                    body: JSON.stringify(body)
                });

                const result = await response.json();
                if (result.success) {
                    showToast(editingId
                        ? 'แก้ไขใบมัดจำสำเร็จ'
                        : product_id
                        ? 'บันทึกใบมัดจำสินค้าสำเร็จเรียบร้อยแล้ว!'
                        : 'บันทึกใบมัดจำแล้ว (สินค้ายังไม่มีในระบบ) — ตอนลูกค้ามารับ ให้ขายที่หน้าขายแล้วหักมัดจำ', 'success', true);
                    closeCreateDepositModal();
                    loadDeposits();
                } else {
                    showToast(result.message || 'เกิดข้อผิดพลาดในการบันทึก', 'error');
                }
            } catch (err) {
                console.error(err);
                showToast('ไม่สามารถติดต่อเซิร์ฟเวอร์ได้', 'error');
            } finally {
                submitBtn.disabled = false;
                submitBtn.innerHTML = '<i class="fa-solid fa-save"></i> บันทึกข้อมูล';
            }
        });
    }

    // Submit Handover Complete
    if (btnSubmitCompleteDeposit) {
        btnSubmitCompleteDeposit.addEventListener('click', async () => {
            if (!activeDeposit) return;

            const imeiSelect = document.getElementById('detail-assign-imei-select');
            let imeiValue = activeDeposit.imei;
            if ((!imeiValue || imeiValue.trim() === '') && imeiSelect) {
                imeiValue = imeiSelect.value.trim();
                if (!imeiValue) {
                    showToast('กรุณาระบุ IMEI ของเครื่องที่ส่งมอบ', 'error');
                    return;
                }
            }

            const method = detailPickupPaymentMethod.value;
            const cash = Number(detailPickupCashAmount.value) || 0;
            const transfer = Number(detailPickupTransferAmount.value) || 0;
            const remaining = activeDeposit.remaining_amount;

            if (method === 'ผสม' && (cash + transfer !== remaining)) {
                showToast('ยอดเงินสดและยอดเงินโอนต้องรวมกันเท่ากับยอดค้างชำระ: ฿' + remaining.toLocaleString(), 'error');
                return;
            }

            btnSubmitCompleteDeposit.disabled = true;
            btnSubmitCompleteDeposit.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> กำลังส่งมอบ...';

            try {
                let body = {
                    final_payment_method: method,
                    imei: imeiValue
                };
                if (method === 'ผสม') {
                    body.final_cash_amount = cash;
                    body.final_transfer_amount = transfer;
                } else if (method === 'เงินสด') {
                    body.final_cash_amount = remaining;
                    body.final_transfer_amount = 0;
                } else {
                    body.final_cash_amount = 0;
                    body.final_transfer_amount = remaining;
                }

                const token = localStorage.getItem('silmin_token');
                const response = await fetch(`/api/deposits/${activeDeposit._id}/complete`, {
                    method: 'PUT',
                    headers: {
                        'Authorization': `Bearer ${token}`,
                        'Content-Type': 'application/json'
                    },
                    body: JSON.stringify(body)
                });

                const result = await response.json();
                if (result.success) {
                    showToast('ดำเนินการส่งมอบเครื่องและตัดสต็อกสำเร็จเรียบร้อยแล้ว!');
                    closeDepositDetailsModal();
                    loadDeposits();
                } else {
                    showToast(result.message || 'เกิดข้อผิดพลาดในการส่งมอบ', 'error');
                }
            } catch (err) {
                console.error(err);
                showToast('ไม่สามารถติดต่อเซิร์ฟเวอร์ได้', 'error');
            } finally {
                btnSubmitCompleteDeposit.disabled = false;
                btnSubmitCompleteDeposit.innerHTML = '<i class="fa-solid fa-circle-check"></i> ยืนยันส่งมอบและปิดบิลขาย';
            }
        });
    }

    // Submit Cancel Form
    if (btnSubmitCancelDeposit) {
        btnSubmitCancelDeposit.addEventListener('click', async () => {
            if (!activeDeposit) return;
            const reason = detailCancelReason.value.trim();
            if (!reason) {
                showToast('กรุณาระบุเหตุผลในการยกเลิกใบมัดจำ', 'error');
                return;
            }

            const keepDeposit = document.querySelector('input[name="detail-cancel-refund"]:checked')?.value === 'keep';
            const amountText = '฿' + Number(activeDeposit.deposit_amount || 0).toLocaleString();
            if (!confirm(keepDeposit
                ? `ยืนยันยกเลิกใบมัดจำนี้แบบ "ไม่คืนเงิน"?\nร้านจะยึดเงินมัดจำ ${amountText} เป็นรายได้ (ย้อนกลับไม่ได้)`
                : `ยืนยันยกเลิกใบมัดจำนี้และคืนเงินมัดจำ ${amountText} ให้ลูกค้าเต็มจำนวน?`)) return;

            btnSubmitCancelDeposit.disabled = true;
            btnSubmitCancelDeposit.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> กำลังดำเนินการ...';

            try {
                const token = localStorage.getItem('silmin_token');
                const response = await fetch(`/api/deposits/${activeDeposit._id}/cancel`, {
                    method: 'PUT',
                    headers: {
                        'Authorization': `Bearer ${token}`,
                        'Content-Type': 'application/json'
                    },
                    body: JSON.stringify({ reason, refund: !keepDeposit })
                });
                const result = await response.json();
                if (result.success) {
                    showToast(keepDeposit ? 'ยกเลิกใบมัดจำแล้ว (ไม่คืนเงิน ยึดเป็นรายได้)' : 'ยกเลิกใบจองมัดจำสินค้าเรียบร้อยแล้ว (คืนเงินมัดจำ)');
                    closeDepositDetailsModal();
                    loadDeposits();
                } else {
                    showToast(result.message || 'เกิดข้อผิดพลาด', 'error');
                }
            } catch (err) {
                console.error(err);
                showToast('ไม่สามารถติดต่อเซิร์ฟเวอร์ได้', 'error');
            } finally {
                btnSubmitCancelDeposit.disabled = false;
                btnSubmitCancelDeposit.innerHTML = '<i class="fa-solid fa-ban"></i> ยืนยันยกเลิกรายการจอง';
            }
        });
    }

    // ลูกค้าขอเปลี่ยนเป็นอุปกรณ์เสริม — ปิดหน้าต่างนี้แล้วไปหน้าขาย (ใบมัดจำจะถูกใส่ในหน้าชำระเงินให้เอง)
    if (btnStartAccessorySale) {
        btnStartAccessorySale.addEventListener('click', () => {
            if (!activeDeposit || activeDeposit.status !== 'รอดำเนินการ') return;
            if (typeof window.startPosSaleWithDeposit !== 'function') {
                showToast('ยังเปิดหน้าขายไม่ได้ กรุณารีเฟรชหน้าแล้วลองใหม่', 'error');
                return;
            }
            const dep = activeDeposit;
            closeDepositDetailsModal();
            window.startPosSaleWithDeposit(dep);
        });
    }

    // Submit Forfeit — ยึดมัดจำเป็นรายได้ (ปุ่มโผล่เฉพาะใบที่เลยวันนัด และเซิร์ฟเวอร์ตรวจซ้ำ)
    if (btnSubmitForfeitDeposit) {
        btnSubmitForfeitDeposit.addEventListener('click', async () => {
            if (!activeDeposit) return;
            if (!confirm(`ยืนยันยึดมัดจำ ฿${activeDeposit.deposit_amount.toLocaleString()} ของใบ ${activeDeposit.deposit_number} เป็นรายได้?\nทำแล้วย้อนกลับไม่ได้`)) return;

            btnSubmitForfeitDeposit.disabled = true;
            btnSubmitForfeitDeposit.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> กำลังดำเนินการ...';

            try {
                const token = localStorage.getItem('silmin_token');
                const response = await fetch(`/api/deposits/${activeDeposit._id}/forfeit`, {
                    method: 'PUT',
                    headers: {
                        'Authorization': `Bearer ${token}`,
                        'Content-Type': 'application/json'
                    },
                    body: JSON.stringify({ reason: detailForfeitReason ? detailForfeitReason.value.trim() : '' })
                });
                const result = await response.json();
                if (result.success) {
                    showToast('ยึดมัดจำเรียบร้อยแล้ว');
                    closeDepositDetailsModal();
                    loadDeposits();
                } else {
                    showToast(result.message || 'เกิดข้อผิดพลาด', 'error');
                }
            } catch (err) {
                console.error(err);
                showToast('ไม่สามารถติดต่อเซิร์ฟเวอร์ได้', 'error');
            } finally {
                btnSubmitForfeitDeposit.disabled = false;
                btnSubmitForfeitDeposit.innerHTML = '<i class="fa-solid fa-circle-check"></i> ยืนยันยึดมัดจำเป็นรายได้';
            }
        });
    }

    // Expose functions to window
    window.openDepositDetailsModal = openDepositDetailsModal;
    window.printDepositSlip = printDepositSlip;
    window.loadDeposits = loadDeposits;
    window.openCreateDepositModal = openCreateDepositModal;
    window.closeCreateDepositModal = closeCreateDepositModal;
    window.closeDepositDetailsModal = closeDepositDetailsModal;
    window.loadBranchesForDeposits = loadBranchesForDeposits;


})();
