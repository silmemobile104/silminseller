// Order Verification (ตรวจสอบออเดอร์ — ฝ่ายบัญชี)
// โหลดแบบ dynamic เฉพาะตอนเปิดหน้า "ตรวจสอบออเดอร์" ครั้งแรกเท่านั้น
// พึ่งพา window.authFetch, window.showToast, window.showConfirm, window.ensureMasterDataLoaded,
// window.masterDataCache, window.productColorDot, API_BASE_URL (global จาก script.js)
//
// ⚠️ ตัวเลขทุกตัวในโมดัลรายละเอียดคำนวณมาจาก /api/order-verifications ฝั่งเซิร์ฟเวอร์ที่เดียว
//    หน้านี้มีหน้าที่แค่จัดรูปแบบการแสดงผล ห้ามคำนวณสูตรเงินซ้ำที่ฝั่ง frontend
//    ไม่งั้นสองที่จะเพี้ยนจากกันเงียบๆ เวลามีคนแก้สูตรข้างใดข้างหนึ่ง
(function () {
    const OV_COLS = 13;

    const ovSearch = document.getElementById('order-verification-search');
    const ovStatus = document.getElementById('order-verification-status');
    const ovBranch = document.getElementById('order-verification-branch');
    const ovTableBody = document.getElementById('order-verification-table-body');
    const ovActiveFilters = document.getElementById('order-verification-active-filters');
    const ovResultCount = document.getElementById('order-verification-result-count');

    const ovFilterPanel = document.getElementById('order-verification-filter-panel');
    const ovFilterPanelContent = document.getElementById('order-verification-filter-panel-content');
    const btnOvFilter = document.getElementById('btn-order-verification-filter');
    const btnOvFilterText = document.getElementById('btn-order-verification-filter-text');
    const btnOvFilterClose = document.getElementById('btn-order-verification-filter-close');

    const ovStartDate = document.getElementById('order-verification-start-date');
    const ovEndDate = document.getElementById('order-verification-end-date');
    const ovEmployee = document.getElementById('order-verification-employee');
    const ovPaymentType = document.getElementById('order-verification-payment-type');
    const ovProductType = document.getElementById('order-verification-product-type');
    const ovProductTypeContainer = document.getElementById('order-verification-product-type-container');

    const ovStatusMenu = document.getElementById('order-verification-status-menu');

    // โมดัลพิมพ์รายงานสรุปผลการดำเนินงาน (ปุ่ม "ส่งออกรายงาน" บนหัวหน้า)
    const ovReportModal = document.getElementById('modal-ov-report');
    const ovReportPreview = document.getElementById('ov-report-preview');
    const ovReportBranch = document.getElementById('ov-report-branch');
    const ovReportPayment = document.getElementById('ov-report-payment');
    const ovReportStart = document.getElementById('ov-report-start');
    const ovReportEnd = document.getElementById('ov-report-end');
    const ovReportColsBox = document.getElementById('ov-report-cols');
    const btnOvReportOpen = document.getElementById('btn-ov-report-open');
    const btnOvReportClose = document.getElementById('btn-ov-report-close');
    const btnOvReportCancel = document.getElementById('btn-ov-report-cancel');
    const btnOvReportExcel = document.getElementById('btn-ov-report-excel');
    const btnOvReportPrint = document.getElementById('btn-ov-report-print');

    const ovDetailModal = document.getElementById('modal-order-verification-detail');
    const btnOvDetailClose = document.getElementById('btn-order-verification-detail-close');
    const btnOvDetailSave = document.getElementById('btn-order-detail-save');
    const btnOvDetailCancel = document.getElementById('btn-order-detail-cancel');
    const ovDetailNote = document.getElementById('order-detail-note');
    const ovDetailPaymentStatus = document.getElementById('order-detail-payment-status');
    const ovDetailVerifyStatus = document.getElementById('order-detail-verify-status');
    const ovDetailDevicePrice = document.getElementById('order-detail-device-price');
    // เงินดาวน์แก้เป็นสองช่อง (สด/โอน) — ระบบต้องรู้ว่าเงินเข้าลิ้นชักหรือบัญชี จึงไม่ให้แก้แค่ยอดรวม
    const ovDetailDownCash = document.getElementById('order-detail-down-cash-input');
    const ovDetailDownTransfer = document.getElementById('order-detail-down-transfer-input');
    const ovRenderDownSum = () => {
        const sum = (Number(ovDetailDownCash && ovDetailDownCash.value) || 0) + (Number(ovDetailDownTransfer && ovDetailDownTransfer.value) || 0);
        ovSetText('order-detail-down-sum', ovBaht(sum));
    };
    [ovDetailDownCash, ovDetailDownTransfer].forEach(el => { if (el) el.addEventListener('input', ovRenderDownSum); });
    // เงินรับหน้าร้านเพิ่ม (เช่น ค่าอุปกรณ์เสริม) แยกสด/โอน — ฝ่ายบัญชีกรอกเอง
    const ovDetailExtraCash = document.getElementById('order-detail-extra-cash-input');
    const ovDetailExtraTransfer = document.getElementById('order-detail-extra-transfer-input');
    // ค่าธรรมเนียม (ค่าใบสัญญา + ค่าระบบ) แยกสด/โอน — ฝ่ายบัญชีกรอกเอง
    const ovDetailFeeCash = document.getElementById('order-detail-fee-cash-input');
    const ovDetailFeeTransfer = document.getElementById('order-detail-fee-transfer-input');

    // แท็บรายการมัดจำ — อ่านอย่างเดียว ใช้ /deposits ตัวเดียวกับหน้า "การมัดจำ"
    // ปุ่มแท็บ "รายการตรวจสอบออเดอร์" / "รายการมัดจำ" (เดิมเป็น dropdown)
    const ovTabButtons = Array.from(document.querySelectorAll('#ov-tab-buttons .ov-tab-btn'));
    // สไตล์เดียวกับแท็บสถานะหน้า #branch-receive — active พื้นเหลือง / ไม่ active พื้นช่องกรอก
    const OV_TAB_BASE = 'ov-tab-btn elev-chip px-4 py-2.5 rounded-xl text-sm font-bold transition-colors flex items-center gap-2 cursor-pointer whitespace-nowrap';
    const OV_TAB_ON = 'bg-primary text-on-primary ring-1 ring-accent-ink apple-active-accent';
    const OV_TAB_OFF = 'elev-field bg-field text-body-muted hover:ring-1 hover:ring-accent-ink hover:text-ink';
    const ovPanelOrders = document.getElementById('ov-panel-orders');
    const ovPanelDeposits = document.getElementById('ov-panel-deposits');
    const ovControlsOrders = document.getElementById('ov-controls-orders');
    const ovControlsDeposits = document.getElementById('ov-controls-deposits');
    const ovDepositSearch = document.getElementById('ov-deposit-search');
    const ovDepositStatus = document.getElementById('ov-deposit-status');
    const ovDepositBranch = document.getElementById('ov-deposit-branch');
    const ovDepositTableBody = document.getElementById('ov-deposit-table-body');
    const ovDepositResultCount = document.getElementById('ov-deposit-result-count');
    const OV_DEPOSIT_COLS = 7;

    let ovCache = [];
    // เรนเดอร์ทีละ 10 แถว แล้วโหลดเพิ่มเองตอนเลื่อนถึงท้ายตาราง (infinite scroll)
    // API ส่งมาทั้งชุดอยู่แล้ว (กรอง product_type / payment_status ต้องทำหลังประกอบแถว จึง paginate ที่ฝั่ง
    // เซิร์ฟเวอร์ไม่ได้) การหั่นจึงทำที่ฝั่งหน้าเว็บ ซึ่งตัดเวลาเรนเดอร์ DOM ตอนเปิดหน้าได้เต็มๆ
    const OV_PAGE_SIZE = 10;
    let ovRenderedCount = 0;
    let ovOrdersObserver = null;
    let ovCurrentOrder = null;   // บิลที่เปิดอยู่ในโมดัลรายละเอียด
    let ovMenuTargetId = null;   // บิลที่กำลังเปิดเมนูเลือกสถานะอยู่
    let ovActiveTab = 'orders';  // แท็บเริ่มต้นคือรายการตรวจสอบออเดอร์เสมอ ไม่จำค่าข้ามการเข้าหน้า
    let ovDepositsLoaded = false;
    let ovDepositCache = [];

    // สลับมุมมอง List/Card — ใช้ค่าเดียวกันทั้งสองแท็บ และจำไว้ข้ามการเข้าหน้า (เหมือนหน้าอื่นในระบบ)
    const ovViewListBtn = document.getElementById('ov-view-list');
    const ovViewCardBtn = document.getElementById('ov-view-card');
    const ovOrdersListWrap = document.getElementById('ov-orders-list-wrap');
    const ovOrdersCardsWrap = document.getElementById('ov-orders-cards');
    const ovOrdersSentinel = document.getElementById('ov-orders-sentinel');
    const ovDepositViewListBtn = document.getElementById('ov-deposit-view-list');
    const ovDepositViewCardBtn = document.getElementById('ov-deposit-view-card');
    const ovDepositsListWrap = document.getElementById('ov-deposits-list-wrap');
    const ovDepositsCardsWrap = document.getElementById('ov-deposits-cards');
    let ovViewMode = localStorage.getItem('order_verification_view_mode') === 'card' ? 'card' : 'list';

    const ovEsc = (s) => String(s == null ? '' : s)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

    // ตัดหมายเหตุให้เหลือไม่เกิน max ตัวอักษรแล้วต่อ "..." — นับเป็นกลุ่มตัวอักษร (grapheme)
    // เพราะสระบน/ล่างและวรรณยุกต์ไทยเป็นโค้ดพอยต์แยก ถ้าตัดตรงๆ อาจได้พยัญชนะที่วรรณยุกต์หลุดหาย
    const OV_NOTE_MAX = 10;
    const ovShortNote = (s, max = OV_NOTE_MAX) => {
        const text = String(s == null ? '' : s).trim();
        const chars = (typeof Intl !== 'undefined' && Intl.Segmenter)
            ? Array.from(new Intl.Segmenter('th', { granularity: 'grapheme' }).segment(text), x => x.segment)
            : Array.from(text);
        return chars.length > max ? chars.slice(0, max).join('').trimEnd() + '...' : text;
    };

    const ovBaht = (n) => `฿${(Number(n) || 0).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    const ovBahtShort = (n) => `฿${Math.round(Number(n) || 0).toLocaleString('th-TH')}`;
    // เรตเฉลี่ยของบิลคละประเภทมีทศนิยมยาว แต่เรตที่ตั้งไว้ตรงๆ ไม่ควรกลายเป็น "10.00%"
    const ovRate = (n) => {
        const v = Number(n) || 0;
        return Number.isInteger(v) ? String(v) : v.toFixed(2);
    };

    // วันที่แบบไทย (พ.ศ.) ให้ตรงกับที่ใช้ทั้งระบบ
    const ovDateParts = (value) => {
        if (!value) return { time: '-', date: '-' };
        const d = new Date(value);
        if (Number.isNaN(d.getTime())) return { time: '-', date: '-' };
        const pad = (n) => String(n).padStart(2, '0');
        return {
            time: `${pad(d.getHours())}:${pad(d.getMinutes())}`,
            date: `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear() + 543}`
        };
    };

    const ovDateTimeText = (value) => {
        const p = ovDateParts(value);
        return p.date === '-' ? '-' : `${p.date} ${p.time}`;
    };

    // ==========================================
    // ชิ้นส่วน UI ที่ใช้ซ้ำ — เดินตามแบบแปลนหน้า #stock ใน DESIGN.md ข้อ 11.5 - 11.7
    // ==========================================

    const ovStateRow = (message, extraClass = 'text-ink/50 italic') =>
        `<tr><td colspan="${OV_COLS}" class="px-6 py-8 text-center ${extraClass}">${message}</td></tr>`;

    // แถวโครงร่างระหว่างรอข้อมูล — ต้องเรียกก่อน await เสมอ (ข้อ 11.7)
    const renderOvSkeleton = (rowCount = 6) => {
        if (!ovTableBody) return;
        const bar = (w) => `<div class="h-3.5 ${w} rounded-full bg-skeleton animate-pulse"></div>`;
        let html = '';
        for (let i = 0; i < rowCount; i++) {
            html += `
                <tr>
                    <td class="px-6 py-4">${bar('w-32')}</td>
                    <td class="px-6 py-4">${bar('w-28')}</td>
                    <td class="px-6 py-4"><div class="space-y-2">${bar('w-48')}${bar('w-36')}</div></td>
                    <td class="px-6 py-4">${bar('w-28')}</td>
                    <td class="px-6 py-4">${bar('w-8')}</td>
                    <td class="px-6 py-4">${bar('w-24')}</td>
                    <td class="px-6 py-4">${bar('w-20')}</td>
                    <td class="px-6 py-4">${bar('w-20')}</td>
                    <td class="px-6 py-4">${bar('w-24 h-6')}</td>
                    <td class="px-6 py-4">${bar('w-24 h-6')}</td>
                    <td class="px-6 py-4">${bar('w-20')}</td>
                    <td class="px-6 py-4">${bar('w-28')}</td>
                    <td class="px-6 py-4"><div class="flex items-center justify-end gap-1">${bar('w-7 h-7')}${bar('w-7 h-7')}</div></td>
                </tr>
            `;
        }
        ovTableBody.innerHTML = html;
    };

    // ป้ายสถานะการชำระเงิน — กดได้ จึงมีเส้นขอบ + ลูกศรบอกว่าเปลี่ยนค่าได้ (บิลที่ยกเลิกแล้วกดไม่ได้)
    const ovStatusPill = (row) => {
        const paid = row.payment_status === 'ชำระแล้ว';
        const tone = paid
            ? 'bg-state-ok-tint/[0.14] text-state-ok ring-state-ok/40'
            : 'bg-state-danger/[0.14] text-state-danger-soft ring-state-danger/40';
        const cancelled = row.status === 'ยกเลิกแล้ว';

        if (cancelled) {
            return `<div class="inline-flex items-center gap-2 px-2.5 py-1 rounded-[0.375rem] bg-chip/40 ring-1 ring-line-strong">
                        <span class="text-body-muted font-medium text-xs">ยกเลิกแล้ว</span>
                    </div>`;
        }

        return `
            <button type="button" data-status-toggle="${row._id}"
                aria-label="เปลี่ยนสถานะการชำระเงินของบิล ${ovEsc(row.receipt_number)} ปัจจุบันคือ ${row.payment_status}"
                class="inline-flex items-center gap-2 px-2.5 py-1 rounded-[0.375rem] ring-1 ${tone} font-medium text-xs transition-colors cursor-pointer hover:brightness-110">
                <span>${row.payment_status}</span>
                <i class="fa-solid fa-chevron-down text-[9px] opacity-80"></i>
            </button>
        `;
    };

    // ป้ายสถานะดำเนินการ — ป้ายจุด + พื้น tint 12% ตามตารางสถานะใน DESIGN.md ข้อ 11.6
    // (เปลี่ยนค่าได้จากโมดัลรายละเอียดเท่านั้น ในตารางจึงเป็นป้ายอ่านอย่างเดียว)
    const ovVerifyBadge = (row) => {
        const done = row.verify_status === 'สำเร็จ';
        const dot = done ? 'bg-state-ok' : 'bg-state-pending';
        const bg = done ? 'bg-state-ok-tint/[0.12]' : 'bg-state-pending/[0.12]';
        const text = done ? 'text-state-ok' : 'text-state-pending';
        return `
            <div class="inline-flex items-center gap-2 px-2.5 py-1 rounded-[0.375rem] ${bg}">
                <div class="w-2 h-2 rounded-full ${dot}"></div>
                <span class="${escHtml(text)} font-medium text-xs">${row.verify_status || 'รอตรวจสอบ'}</span>
            </div>
        `;
    };

    const ovSaleTypeText = (row) => {
        if (!row.is_financing) return 'ซื้อสด';
        return row.finance_company_name ? `ผ่อนกับ ${row.finance_company_name}` : 'ผ่อน';
    };

    const ovRowMarkup = (row) => {
        const tr = document.createElement('tr');
        tr.className = 'hover:bg-divider transition-colors';

        const firstItem = (row.items || []).find(it => !it.is_gift) || (row.items || [])[0] || null;
        const extraCount = Math.max(0, (row.items || []).length - 1);
        const dot = firstItem && window.productColorDot
            ? window.productColorDot(firstItem.color_name)
            : '';
        const dash = '<span class="text-ink/50">-</span>';
        const t = ovDateParts(row.created_at);
        // ราคาขาย = ราคาเดิมของเครื่องในบิล (ตัวเดียวกับที่ใช้คิดทุนเช่าซื้อ) บิลที่ขายแต่อุปกรณ์เสริมจึงเป็น 0
        const devicePrice = (row.finance && row.finance.full_price) || 0;
        const costPrice = firstItem ? (firstItem.cost_price || 0) : 0;

        tr.innerHTML = `
            <td class="px-6 py-4 text-ink">
                <span class="font-mono">${t.date}</span>
                <span class="font-mono text-ink/70 ml-2">${t.time}</span>
            </td>
            <td class="px-6 py-4 text-ink">${row.customer_name ? ovEsc(row.customer_name) : dash}</td>
            <td class="px-6 py-4">
                <p class="font-medium text-ink flex items-center gap-2">
                    ${dot}<span>${ovEsc(firstItem ? firstItem.product_name : '-')}</span>
                    ${extraCount > 0 ? `<span class="text-xs text-ink/70">และอีก ${extraCount} รายการ</span>` : ''}
                </p>
            </td>
            <td class="px-6 py-4 text-ink font-mono">${firstItem && (firstItem.product_code || firstItem.imei_sold)
                ? `<div>${firstItem.product_code ? ovEsc(firstItem.product_code) : dash}</div>${firstItem.imei_sold ? `<div class="text-xs text-ink/70 mt-0.5">${ovEsc(firstItem.imei_sold)}</div>` : ''}`
                : dash}</td>
            <td class="px-6 py-4 text-ink font-mono text-right">${firstItem ? firstItem.quantity : dash}</td>
            <td class="px-6 py-4 text-ink">${ovEsc(ovSaleTypeText(row))}</td>
            <td class="px-6 py-4 text-ink font-mono">${costPrice > 0 ? ovBahtShort(costPrice) : dash}</td>
            <td class="px-6 py-4 text-ink font-mono">${devicePrice > 0 ? ovBahtShort(devicePrice) : dash}</td>
            <td class="px-6 py-4">${ovStatusPill(row)}</td>
            <td class="px-6 py-4">${ovVerifyBadge(row)}</td>
            <td class="px-6 py-4 text-ink">${ovEsc(row.branch_name || '-')}</td>
            <td class="px-6 py-4 text-ink">
                ${row.verify_note
                    // แสดงไม่เกิน 10 ตัวอักษรแล้วต่อ "..." — ข้อความเต็มดูได้จาก title หรือเปิดรายละเอียด
                    ? `<span title="${ovEsc(row.verify_note)}">${ovEsc(ovShortNote(row.verify_note))}</span>`
                    : '<span class="text-ink/50">-</span>'}
            </td>
            <td class="px-6 py-4">
                <div class="flex items-center justify-end gap-1">
                    <button type="button" data-print="${row._id}" title="พิมพ์ใบเสร็จ"
                        aria-label="พิมพ์ใบเสร็จบิล ${ovEsc(row.receipt_number)}"
                        class="text-ink hover:text-amber-400 transition-colors p-2">
                        <i class="fa-solid fa-print"></i>
                    </button>
                    <button type="button" data-detail="${row._id}" title="ดูรายละเอียด"
                        aria-label="ดูรายละเอียดบิล ${ovEsc(row.receipt_number)}"
                        class="text-ink hover:text-indigo-400 transition-colors p-2">
                        <i class="fa-solid fa-eye"></i>
                    </button>
                    ${row.status !== 'ยกเลิกแล้ว' && ovCanFullEdit() ? `
                    <button type="button" data-edit="${row._id}" title="แก้ไขบิล"
                        aria-label="แก้ไขบิล ${ovEsc(row.receipt_number)}"
                        class="text-ink hover:text-accent-ink transition-colors p-2">
                        <i class="fa-solid fa-pen"></i>
                    </button>` : ''}
                </div>
            </td>
        `;
        return tr;
    };

    // การ์ดออเดอร์ — ข้อมูลชุดเดียวกับแถวตาราง เรียงใหม่ให้อ่านบนจอแคบได้
    const ovOrderCardMarkup = (row) => {
        const card = document.createElement('div');
        card.className = 'bg-panel/40 rounded-2xl p-5 flex flex-col gap-4 transition-colors hover:bg-skeleton';

        const firstItem = (row.items || []).find(it => !it.is_gift) || (row.items || [])[0] || null;
        const extraCount = Math.max(0, (row.items || []).length - 1);
        const dot = firstItem && window.productColorDot ? window.productColorDot(firstItem.color_name) : '';
        const imeiText = firstItem && firstItem.imei_sold
            ? `IMEI : ${ovEsc(firstItem.imei_sold)}`
            : (firstItem && firstItem.product_code ? `รหัส : ${ovEsc(firstItem.product_code)}` : '');
        const t = ovDateParts(row.created_at);
        const devicePrice = (row.finance && row.finance.full_price) || 0;

        card.innerHTML = `
            <div class="flex items-start justify-between gap-3">
                <div class="min-w-0">
                    <p class="font-mono font-semibold text-accent-ink truncate">${ovEsc(row.receipt_number)}</p>
                    <p class="text-xs text-ink/70 mt-1 font-mono">${t.date} ${t.time}</p>
                </div>
                <div class="shrink-0">${ovVerifyBadge(row)}</div>
            </div>

            <p class="text-sm flex items-center gap-2 min-w-0 ${row.customer_name ? 'text-ink font-medium' : 'text-ink/50'}">
                <i class="fa-solid fa-user text-xs text-accent-ink shrink-0" aria-hidden="true"></i>
                <span class="truncate">${row.customer_name ? ovEsc(row.customer_name) : 'ไม่ระบุลูกค้า'}</span>
            </p>

            <div class="bg-field rounded-xl px-4 py-3 min-w-0">
                <p class="font-semibold text-ink flex items-center gap-2 min-w-0">
                    ${dot}<span class="truncate">${ovEsc(firstItem ? firstItem.product_name : '-')}</span>
                </p>
                ${imeiText ? `<p class="text-xs text-ink/70 mt-1 font-mono truncate">${imeiText}</p>` : ''}
                ${extraCount > 0 ? `<p class="text-xs text-accent-ink mt-1">และอีก ${extraCount} รายการ</p>` : ''}
            </div>

            <div class="grid grid-cols-2 gap-3 text-sm">
                <div class="min-w-0">
                    <p class="text-xs text-ink/60">รูปแบบการขาย</p>
                    <p class="text-ink font-medium mt-0.5 truncate">${ovEsc(ovSaleTypeText(row))}</p>
                </div>
                <div class="min-w-0">
                    <p class="text-xs text-ink/60">สาขา</p>
                    <p class="text-ink font-medium mt-0.5 truncate">${ovEsc(row.branch_name || '-')}</p>
                </div>
            </div>

            ${row.verify_note ? `
            <p class="text-xs text-ink/70 break-words" title="${ovEsc(row.verify_note)}"><span class="text-ink/60">หมายเหตุ:</span> ${ovEsc(ovShortNote(row.verify_note))}</p>` : ''}

            <div class="mt-auto pt-4 border-t border-hairline flex items-center justify-between gap-3">
                ${ovStatusPill(row)}
                <span class="text-xl font-mono font-bold text-ink">${devicePrice > 0 ? ovBahtShort(devicePrice) : '-'}</span>
            </div>

            <div class="flex items-center gap-2">
                <button type="button" data-detail="${row._id}" title="ดูรายละเอียด"
                    aria-label="ดูรายละเอียดบิล ${ovEsc(row.receipt_number)}"
                    class="flex-1 h-10 rounded-xl bg-chip hover:bg-skeleton text-ink text-sm font-medium transition-colors inline-flex items-center justify-center gap-2 cursor-pointer">
                    <i class="fa-solid fa-eye" aria-hidden="true"></i> ดูรายละเอียด
                </button>
                <button type="button" data-print="${row._id}" title="พิมพ์ใบเสร็จ"
                    aria-label="พิมพ์ใบเสร็จบิล ${ovEsc(row.receipt_number)}"
                    class="h-10 w-10 rounded-xl bg-chip hover:bg-skeleton text-ink hover:text-accent-ink transition-colors inline-flex items-center justify-center cursor-pointer">
                    <i class="fa-solid fa-print" aria-hidden="true"></i>
                </button>
                ${row.status !== 'ยกเลิกแล้ว' && ovCanFullEdit() ? `
                <button type="button" data-edit="${row._id}" title="แก้ไขบิล"
                    aria-label="แก้ไขบิล ${ovEsc(row.receipt_number)}"
                    class="h-10 w-10 rounded-xl bg-chip hover:bg-skeleton text-ink hover:text-accent-ink transition-colors inline-flex items-center justify-center cursor-pointer">
                    <i class="fa-solid fa-pen" aria-hidden="true"></i>
                </button>` : ''}
            </div>
        `;
        return card;
    };

    // โครงร่างการ์ดระหว่างรอข้อมูล — สัดส่วนบล็อกเดินตามการ์ดจริงด้านบน
    const renderOvCardSkeleton = (cardCount = 8, wrap = ovOrdersCardsWrap) => {
        if (!wrap) return;
        const bar = (w) => `<div class="h-3.5 ${w} rounded-full bg-skeleton animate-pulse"></div>`;
        let html = '';
        for (let i = 0; i < cardCount; i++) {
            html += `
                <div class="elev-card bg-surface-tile-3 rounded-md p-4">
                    <div class="flex items-start justify-between gap-2">
                        <div class="space-y-2">${bar('w-28 h-4')}${bar('w-24')}</div>
                        ${bar('w-20 h-6')}
                    </div>
                    <div class="mt-3 pt-3 border-t border-hairline space-y-2">${bar('w-36')}${bar('w-28')}</div>
                    <div class="mt-3 space-y-2">${bar('w-24')}${bar('w-20')}</div>
                    <div class="flex items-center justify-between mt-3.5 pt-3 border-t border-hairline">
                        ${bar('w-20 h-6')}${bar('w-16 h-5')}
                    </div>
                </div>
            `;
        }
        wrap.innerHTML = html;
    };

    // ชิปตัวกรองที่ใช้อยู่ (ข้อ 11.5 — ลบได้เฉพาะตอนคลิกกากบาท)
    const renderOvChips = () => {
        if (!ovActiveFilters) return;
        ovActiveFilters.innerHTML = '';

        const addChip = (label, onRemove) => {
            const chip = document.createElement('button');
            chip.type = 'button';
            chip.className = 'elev-card px-4 py-2.5 rounded-xl bg-panel/40 text-ink text-sm font-medium transition-colors flex items-center gap-2';
            chip.innerHTML = `<span>${ovEsc(label)}</span><i class="fa-solid fa-xmark text-[10px] opacity-80"></i>`;
            chip.setAttribute('aria-label', `ลบตัวกรอง ${label}`);
            chip.addEventListener('click', (e) => {
                if (!e.target.closest('i.fa-xmark')) return;
                onRemove();
            });
            ovActiveFilters.appendChild(chip);
        };

        let active = 0;

        const term = (ovSearch && ovSearch.value || '').trim();
        if (term) {
            active++;
            addChip(`ค้นหา: ${term}`, () => { ovSearch.value = ''; loadOrderVerifications(); });
        }
        if (ovStatus && ovStatus.value) {
            active++;
            addChip(`สถานะ: ${ovStatus.value}`, () => { ovStatus.value = ''; loadOrderVerifications(); });
        }
        if (ovBranch && ovBranch.value) {
            active++;
            const label = ovBranch.options[ovBranch.selectedIndex] ? ovBranch.options[ovBranch.selectedIndex].text : '';
            addChip(`สาขา: ${label}`, () => { ovBranch.value = ''; loadOrderVerifications(); });
        }
        if (ovPaymentType && ovPaymentType.value) {
            active++;
            addChip(`รูปแบบการขาย: ${ovPaymentType.value}`, () => { ovPaymentType.value = ''; loadOrderVerifications(); });
        }
        if (ovProductType && ovProductType.value) {
            active++;
            addChip(`ประเภทสินค้า: ${ovProductType.value}`, () => {
                ovProductType.value = '';
                syncProductTypePills();
                loadOrderVerifications();
            });
        }
        if (ovStartDate && ovStartDate.value) {
            active++;
            addChip(`ตั้งแต่: ${ovStartDate.value}`, () => { ovStartDate.value = ''; loadOrderVerifications(); });
        }
        if (ovEndDate && ovEndDate.value) {
            active++;
            addChip(`ถึง: ${ovEndDate.value}`, () => { ovEndDate.value = ''; loadOrderVerifications(); });
        }
        if (ovEmployee && ovEmployee.value) {
            active++;
            const label = ovEmployee.options[ovEmployee.selectedIndex] ? ovEmployee.options[ovEmployee.selectedIndex].text : '';
            addChip(`พนักงานขาย: ${label}`, () => { ovEmployee.value = ''; loadOrderVerifications(); });
        }

        // ปุ่มล้างทั้งหมดโผล่เมื่อมีตัวกรองมากกว่า 1 ตัวเท่านั้น (ข้อ 11.5)
        if (active > 1) {
            const clearBtn = document.createElement('button');
            clearBtn.type = 'button';
            clearBtn.className = 'px-2.5 py-1 bg-red-500/10 hover:bg-red-500/15 text-red-300 rounded-full text-xs font-medium border border-red-500/30 transition-colors';
            clearBtn.textContent = 'ล้างทั้งหมด';
            clearBtn.addEventListener('click', resetAllOvFilters);
            ovActiveFilters.appendChild(clearBtn);
        }

        // ป้ายบนปุ่มเปิด drawer ต้องบอกจำนวนตัวกรองที่ใช้อยู่ (ข้อ 11.4)
        const drawerCount = [
            ovPaymentType && ovPaymentType.value,
            ovProductType && ovProductType.value,
            ovStartDate && ovStartDate.value,
            ovEndDate && ovEndDate.value,
            ovEmployee && ovEmployee.value
        ].filter(Boolean).length;
        if (btnOvFilterText) {
            btnOvFilterText.textContent = drawerCount > 0 ? `กรองเพิ่มเติม (${drawerCount})` : 'กรองเพิ่มเติม';
        }
    };

    const resetAllOvFilters = () => {
        if (ovSearch) ovSearch.value = '';
        if (ovStatus) ovStatus.value = '';
        if (ovBranch) ovBranch.value = '';
        if (ovPaymentType) ovPaymentType.value = '';
        if (ovProductType) ovProductType.value = '';
        if (ovStartDate) ovStartDate.value = '';
        if (ovEndDate) ovEndDate.value = '';
        if (ovEmployee) ovEmployee.value = '';
        syncProductTypePills();
        loadOrderVerifications();
    };

    // ==========================================
    // โหลดข้อมูล
    // ==========================================
    // preserveRendered: คงจำนวนแถวที่เรนเดอร์อยู่ไว้ (ใช้ตอนโหลดซ้ำหลังบันทึกสถานะ)
    //                   ถ้าไม่ส่งมา = เริ่มนับใหม่ที่ 10 แถว เช่นตอนเปลี่ยนตัวกรอง
    async function loadOrderVerifications({ preserveRendered = false } = {}) {
        if (!ovTableBody) return;
        const keepCount = preserveRendered ? ovRenderedCount : 0;

        renderOvChips();
        if (ovResultCount) ovResultCount.textContent = '';
        // ซ่อนแถบโหลดเพิ่มระหว่างดึงชุดใหม่ ไม่งั้นจะค้างอยู่ใต้ skeleton
        if (ovOrdersSentinel) ovOrdersSentinel.classList.add('hidden');
        if (ovViewMode === 'card') renderOvCardSkeleton();
        else renderOvSkeleton();

        try {
            const params = new URLSearchParams();
            const append = (key, el) => {
                const v = el && el.value ? el.value.trim() : '';
                if (v) params.append(key, v);
            };
            append('search', ovSearch);
            append('payment_status', ovStatus);
            append('branch_id', ovBranch);
            append('payment_type', ovPaymentType);
            append('product_type', ovProductType);
            append('startDate', ovStartDate);
            append('endDate', ovEndDate);
            append('employee_id', ovEmployee);

            const response = await authFetch(`${API_BASE_URL}/order-verifications?${params.toString()}`);
            const result = await response.json();

            if (!result.success) {
                ovCache = [];
                ovRenderedCount = 0;
                syncOvSentinel();
                ovTableBody.innerHTML = ovStateRow(ovEsc(result.message || 'ไม่สามารถโหลดข้อมูลได้'), 'text-red-400');
                return;
            }

            ovCache = Array.isArray(result.data) ? result.data : [];
            renderOvResults(keepCount);
        } catch (err) {
            console.error('[ORDER-VERIFICATION] Error loading orders:', err);
            ovCache = [];
            ovRenderedCount = 0;
            syncOvSentinel();
            ovTableBody.innerHTML = ovStateRow('เกิดข้อผิดพลาดในการโหลดข้อมูล', 'text-red-400');
        }
    }
    window.loadOrderVerifications = loadOrderVerifications;

    // ซ่อน/แสดงแถบ "กำลังโหลดเพิ่ม" ตามว่ายังมีรายการเหลือให้โหลดอีกไหม
    const syncOvSentinel = () => {
        if (!ovOrdersSentinel) return;
        ovOrdersSentinel.classList.toggle('hidden', ovRenderedCount >= ovCache.length);
    };

    // ต่อแถวชุดถัดไป (ครั้งละ OV_PAGE_SIZE) เข้าไปท้ายตาราง/กริดการ์ดที่แสดงอยู่
    const appendOvChunk = (count = OV_PAGE_SIZE) => {
        const next = ovCache.slice(ovRenderedCount, ovRenderedCount + count);
        if (next.length === 0) {
            syncOvSentinel();
            return;
        }

        const frag = document.createDocumentFragment();
        if (ovViewMode === 'card') {
            next.forEach(row => frag.appendChild(ovOrderCardMarkup(row)));
            if (ovOrdersCardsWrap) ovOrdersCardsWrap.appendChild(frag);
        } else {
            next.forEach(row => frag.appendChild(ovRowMarkup(row)));
            ovTableBody.appendChild(frag);
        }

        ovRenderedCount += next.length;
        if (ovResultCount) ovResultCount.textContent = `แสดง ${ovRenderedCount} จาก ${ovCache.length} รายการ`;
        syncOvSentinel();

        // ถ้าแถวชุดนี้ยังไม่ยาวพอจะดันจุดสังเกตพ้นจอ ต้องโหลดต่อเอง
        // IntersectionObserver ยิงเฉพาะตอนสถานะ "เปลี่ยน" ไม่ยิงซ้ำถ้าจุดสังเกตยังค้างอยู่ในจอ
        if (ovRenderedCount < ovCache.length && ovOrdersSentinel) {
            setTimeout(() => {
                if (ovRenderedCount >= ovCache.length) return;
                if (ovOrdersSentinel.classList.contains('hidden')) return;
                const box = ovOrdersSentinel.getBoundingClientRect();
                // ⚠️ ต้องเช็กว่าถูกวางผังแล้วจริง ก่อนเอา top ไปเทียบ
                //    ตอน switchView เพิ่งฉีด fragment เข้า DOM อิลิเมนต์ยังสูง 0 และ top เป็น 0
                //    ถ้าไม่กันไว้ เงื่อนไขจะผ่านทุกรอบ กลายเป็นเรนเดอร์รวดเดียวครบทุกแถว
                //    (กรณีนั้นปล่อยให้ IntersectionObserver มาโหลดต่อตอนหน้าแสดงผลจริงแทน)
                if (box.height <= 0) return;
                if (box.top <= window.innerHeight) appendOvChunk();
            }, 0);
        }
    };

    // เฝ้าจุดสังเกตท้ายรายการ — เลื่อนมาใกล้เมื่อไหร่ก็โหลดเพิ่มอีกชุด
    // ผูกครั้งเดียวพอ เพราะอิลิเมนต์ไม่เคยถูกสร้างใหม่ (แค่ซ่อน/แสดง)
    const ensureOvOrdersObserver = () => {
        if (ovOrdersObserver || !ovOrdersSentinel || typeof IntersectionObserver === 'undefined') return;
        ovOrdersObserver = new IntersectionObserver((entries) => {
            if (!entries.some(e => e.isIntersecting)) return;
            if (ovRenderedCount >= ovCache.length) return;
            appendOvChunk();
            // rootMargin ต้องเป็น 0 — ถ้าเผื่อระยะไว้ ชุดที่สองจะถูกโหลดตั้งแต่เปิดหน้า
            // กลายเป็นแสดง 20 แถวแรกแทนที่จะเป็น 10 (ข้อมูลอยู่ในหน่วยความจำแล้ว ต่อแถวทันที ไม่มีรอยสะดุดอยู่แล้ว)
        }, { rootMargin: '0px' });
        ovOrdersObserver.observe(ovOrdersSentinel);
    };

    // minCount: จำนวนแถวขั้นต่ำที่ต้องเรนเดอร์ใหม่ ใช้ตอนโหลดข้อมูลซ้ำหลังกดบันทึกสถานะ
    // เพื่อไม่ให้ฝ่ายบัญชีที่เลื่อนลงไปไกลแล้วถูกดีดกลับมาเหลือ 10 แถวแรก
    const renderOvResults = (minCount = OV_PAGE_SIZE) => {
        if (!ovTableBody) return;

        if (ovOrdersListWrap) ovOrdersListWrap.classList.toggle('hidden', ovViewMode !== 'list');
        if (ovOrdersCardsWrap) ovOrdersCardsWrap.classList.toggle('hidden', ovViewMode !== 'card');

        ovRenderedCount = 0;

        if (ovCache.length === 0) {
            ovTableBody.innerHTML = ovStateRow('ไม่พบออเดอร์ตามตัวเลือก');
            if (ovOrdersCardsWrap) ovOrdersCardsWrap.innerHTML = '<div class="col-span-full py-12 text-center text-ink/50 italic">ไม่พบออเดอร์ตามตัวเลือก</div>';
            if (ovResultCount) ovResultCount.textContent = '';
            syncOvSentinel();
            return;
        }

        ovTableBody.innerHTML = '';
        if (ovOrdersCardsWrap) ovOrdersCardsWrap.innerHTML = '';

        ensureOvOrdersObserver();
        appendOvChunk(Math.max(OV_PAGE_SIZE, minCount));
    };

    // ==========================================
    // แท็บรายการมัดจำ
    // ==========================================
    const ovDepositStateRow = (message, extraClass = 'text-ink/50 italic') =>
        `<tr><td colspan="${OV_DEPOSIT_COLS}" class="px-6 py-8 text-center ${extraClass}">${message}</td></tr>`;

    const renderDepositSkeleton = (rowCount = 6) => {
        if (!ovDepositTableBody) return;
        const bar = (w) => `<div class="h-3.5 ${w} rounded-full bg-skeleton animate-pulse"></div>`;
        let html = '';
        for (let i = 0; i < rowCount; i++) {
            html += `
                <tr>
                    <td class="px-6 py-4">${bar('w-32')}</td>
                    <td class="px-6 py-4">${bar('w-28')}</td>
                    <td class="px-6 py-4"><div class="space-y-2">${bar('w-40')}${bar('w-32')}</div></td>
                    <td class="px-6 py-4">${bar('w-20')}</td>
                    <td class="px-6 py-4">${bar('w-20')}</td>
                    <td class="px-6 py-4">${bar('w-24 h-6')}</td>
                    <td class="px-6 py-4">${bar('w-20')}</td>
                </tr>
            `;
        }
        ovDepositTableBody.innerHTML = html;
    };

    // ป้ายสถานะมัดจำ — ชุดสีเดียวกับตารางสถานะใน DESIGN.md ข้อ 11.6
    const ovDepositBadge = (status) => {
        const map = {
            'สำเร็จ': ['bg-state-ok', 'bg-state-ok-tint/[0.12]', 'text-state-ok'],
            'ยกเลิก': ['bg-state-danger', 'bg-state-danger/[0.12]', 'text-state-danger-soft'],
            'รอดำเนินการ': ['bg-state-pending', 'bg-state-pending/[0.12]', 'text-state-pending']
        };
        const [dot, bg, text] = map[status] || map['รอดำเนินการ'];
        return `
            <div class="inline-flex items-center gap-2 px-2.5 py-1 rounded-[0.375rem] ${bg}">
                <div class="w-2 h-2 rounded-full ${dot}"></div>
                <span class="${escHtml(text)} font-medium text-xs">${ovEsc(status || 'รอดำเนินการ')}</span>
            </div>
        `;
    };

    const ovDepositRowMarkup = (dep) => {
        const tr = document.createElement('tr');
        tr.className = 'hover:bg-divider transition-colors';
        const t = ovDateParts(dep.createdAt || dep.created_at);
        const branchName = dep.branch_id && dep.branch_id.name ? dep.branch_id.name : '-';

        tr.innerHTML = `
            <td class="px-6 py-4 text-ink">
                <span class="font-mono">${t.date}</span>
                <span class="font-mono text-ink/70 ml-2">${t.time}</span>
            </td>
            <td class="px-6 py-4"><span class="font-mono font-semibold text-accent-ink">${ovEsc(dep.deposit_number)}</span></td>
            <td class="px-6 py-4">
                <p class="font-medium text-ink">${ovEsc(dep.customer_name)} <span class="text-xs text-ink/70 font-mono ml-1">${ovEsc(dep.customer_phone || '')}</span></p>
                <p class="text-xs text-ink/70 mt-0.5">${ovEsc(dep.product_name || '-')}</p>
            </td>
            <td class="px-6 py-4 text-ink font-mono">${ovBahtShort(dep.deposit_amount)}</td>
            <td class="px-6 py-4 text-ink font-mono">${ovBahtShort(dep.remaining_amount)}</td>
            <td class="px-6 py-4">${ovDepositBadge(dep.status)}</td>
            <td class="px-6 py-4 text-ink">${ovEsc(branchName)}</td>
        `;
        return tr;
    };

    // การ์ดมัดจำ — ข้อมูลชุดเดียวกับแถวตาราง
    const ovDepositCardMarkup = (dep) => {
        const card = document.createElement('div');
        card.className = 'elev-card bg-surface-tile-3 rounded-md p-4 transition-all hover:-translate-y-1';
        const t = ovDateParts(dep.createdAt || dep.created_at);
        const branchName = dep.branch_id && dep.branch_id.name ? dep.branch_id.name : '-';

        card.innerHTML = `
            <div class="flex items-start justify-between gap-2">
                <div class="min-w-0">
                    <p class="font-mono font-semibold text-accent-ink truncate">${ovEsc(dep.deposit_number)}</p>
                    <p class="text-xs text-ink/70 mt-0.5 font-mono">${t.date} ${t.time}</p>
                </div>
                <div class="shrink-0">${ovDepositBadge(dep.status)}</div>
            </div>

            <div class="mt-3 pt-3 border-t border-hairline">
                <p class="font-medium text-ink truncate">${ovEsc(dep.customer_name)}</p>
                <p class="text-xs text-ink/70 mt-0.5 font-mono">${ovEsc(dep.customer_phone || '-')}</p>
            </div>

            <div class="mt-3">
                <p class="text-[10px] text-ink/60 uppercase tracking-wide">สินค้า / สาขา</p>
                <p class="text-sm text-ink mt-1 truncate">${ovEsc(dep.product_name || '-')}</p>
                <p class="text-xs text-ink/70">${ovEsc(branchName)}</p>
            </div>

            <div class="flex items-center justify-between mt-3.5 pt-3 border-t border-hairline gap-2">
                <div>
                    <p class="text-[10px] text-ink/60 uppercase tracking-wide">มัดจำ</p>
                    <p class="text-base font-mono font-bold text-ink">${ovBahtShort(dep.deposit_amount)}</p>
                </div>
                <div class="text-right">
                    <p class="text-[10px] text-ink/60 uppercase tracking-wide">คงเหลือ</p>
                    <p class="text-sm font-mono text-ink/70">${ovBahtShort(dep.remaining_amount)}</p>
                </div>
            </div>
        `;
        return card;
    };

    const renderOvDepositResults = () => {
        if (!ovDepositTableBody) return;

        if (ovDepositsListWrap) ovDepositsListWrap.classList.toggle('hidden', ovViewMode !== 'list');
        if (ovDepositsCardsWrap) ovDepositsCardsWrap.classList.toggle('hidden', ovViewMode !== 'card');

        if (ovDepositCache.length === 0) {
            ovDepositTableBody.innerHTML = ovDepositStateRow('ไม่พบรายการมัดจำตามตัวเลือก');
            if (ovDepositsCardsWrap) ovDepositsCardsWrap.innerHTML = '<div class="col-span-full py-12 text-center text-ink/50 italic">ไม่พบรายการมัดจำตามตัวเลือก</div>';
            if (ovDepositResultCount) ovDepositResultCount.textContent = '';
            return;
        }

        const frag = document.createDocumentFragment();
        if (ovViewMode === 'card') {
            ovDepositCache.forEach(dep => frag.appendChild(ovDepositCardMarkup(dep)));
            ovDepositsCardsWrap.innerHTML = '';
            ovDepositsCardsWrap.appendChild(frag);
        } else {
            ovDepositCache.forEach(dep => frag.appendChild(ovDepositRowMarkup(dep)));
            ovDepositTableBody.innerHTML = '';
            ovDepositTableBody.appendChild(frag);
        }
        if (ovDepositResultCount) ovDepositResultCount.textContent = `แสดง ${ovDepositCache.length} รายการ`;
    };

    async function loadOvDeposits() {
        if (!ovDepositTableBody) return;
        if (ovDepositResultCount) ovDepositResultCount.textContent = '';
        if (ovViewMode === 'card') renderOvCardSkeleton(8, ovDepositsCardsWrap);
        else renderDepositSkeleton();

        try {
            const params = new URLSearchParams();
            const term = ovDepositSearch && ovDepositSearch.value.trim();
            if (term) params.append('search', term);
            if (ovDepositStatus && ovDepositStatus.value) params.append('status', ovDepositStatus.value);
            if (ovDepositBranch && ovDepositBranch.value) params.append('branch_id', ovDepositBranch.value);

            const response = await authFetch(`${API_BASE_URL}/deposits?${params.toString()}`);
            const result = await response.json();

            if (!result.success) {
                ovDepositTableBody.innerHTML = ovDepositStateRow(ovEsc(result.message || 'ไม่สามารถโหลดข้อมูลได้'), 'text-red-400');
                return;
            }

            ovDepositCache = Array.isArray(result.data) ? result.data : [];
            ovDepositsLoaded = true;
            renderOvDepositResults();
        } catch (err) {
            console.error('[ORDER-VERIFICATION] Error loading deposits:', err);
            ovDepositTableBody.innerHTML = ovDepositStateRow('เกิดข้อผิดพลาดในการโหลดข้อมูล', 'text-red-400');
        }
    }

    const switchOvTab = (tab) => {
        ovActiveTab = tab;
        const onOrders = tab === 'orders';
        const onDeposits = tab === 'deposits';

        ovTabButtons.forEach(btn => {
            const on = btn.dataset.tab === tab;
            btn.className = `${OV_TAB_BASE} ${on ? OV_TAB_ON : OV_TAB_OFF}`;
            btn.setAttribute('aria-pressed', String(on));
        });

        if (ovPanelOrders) ovPanelOrders.classList.toggle('hidden', !onOrders);
        if (ovPanelDeposits) ovPanelDeposits.classList.toggle('hidden', !onDeposits);
        // ใช้ flex ไม่ใช่ block เพราะแถบคอนโทรลเป็น flex-wrap
        if (ovControlsOrders) ovControlsOrders.classList.toggle('hidden', !onOrders);
        if (ovControlsDeposits) ovControlsDeposits.classList.toggle('hidden', !onDeposits);
        closeStatusMenu();

        // โหลดครั้งแรกที่สลับมาเท่านั้น ไม่ดึงซ้ำทุกครั้งที่กดสลับไปมา
        if (onDeposits && !ovDepositsLoaded) loadOvDeposits();
    };

    async function loadBranchesForOrderVerification() {
        if (!ovBranch) return;
        try {
            const response = await authFetch(`${API_BASE_URL}/branches`);
            const result = await response.json();
            if (result.success && Array.isArray(result.data)) {
                [ovBranch, ovDepositBranch].forEach(select => {
                    if (!select) return;
                    select.innerHTML = '<option value="">เลือกสาขา</option>';
                    result.data.forEach(branch => {
                        const option = document.createElement('option');
                        option.value = branch._id;
                        option.textContent = branch.name;
                        select.appendChild(option);
                    });
                });
                if (ovReportBranch) {
                    ovReportBranch.innerHTML = '<option value="">-- ทุกสาขา --</option>';
                    result.data.forEach(branch => {
                        const option = document.createElement('option');
                        option.value = branch._id;
                        option.textContent = branch.name;
                        ovReportBranch.appendChild(option);
                    });
                }
            }
        } catch (err) {
            console.error('[ORDER-VERIFICATION] Error loading branches:', err);
        }
    }

    async function loadEmployeesForOrderVerification() {
        if (!ovEmployee) return;
        try {
            const response = await authFetch(`${API_BASE_URL}/employees`);
            const result = await response.json();
            if (result.success && Array.isArray(result.data)) {
                ovEmployee.innerHTML = '<option value="">ทุกคน</option>';
                result.data.forEach(emp => {
                    const option = document.createElement('option');
                    option.value = emp._id;
                    option.textContent = emp.name;
                    ovEmployee.appendChild(option);
                });
            }
        } catch (err) {
            console.error('[ORDER-VERIFICATION] Error loading employees:', err);
        }
    }

    // กลุ่ม pill ประเภทสินค้า — สร้างจากประเภทที่มีจริงในระบบ ไม่ hardcode รายชื่อ
    // (สัญญาของ pill group อยู่ใน DESIGN.md ข้อ 11.9: ค่าจริงเก็บใน input ที่ data-target ชี้ไป)
    const renderProductTypePills = async () => {
        if (!ovProductTypeContainer) return;
        if (typeof ensureMasterDataLoaded === 'function') await ensureMasterDataLoaded();

        const types = (window.masterDataCache && window.masterDataCache.productTypes) || [];
        const options = [{ name: '' }, ...types];

        ovProductTypeContainer.innerHTML = '';
        options.forEach(t => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.dataset.value = t.name || '';
            btn.className = 'flex-shrink-0 px-4 py-2.5 bg-field border rounded-xl text-sm transition-colors filter-pill';
            btn.textContent = t.name || 'ทั้งหมด';
            btn.addEventListener('click', () => {
                // กด pill ที่เลือกอยู่ซ้ำ = กลับไป "ทั้งหมด" (ข้อ 11.9)
                const next = (ovProductType.value === btn.dataset.value) ? '' : btn.dataset.value;
                ovProductType.value = next;
                syncProductTypePills();
                loadOrderVerifications(); // ยิงทันที เหมือนตัวกรองอื่นในพาเนลนี้
            });
            ovProductTypeContainer.appendChild(btn);
        });
        syncProductTypePills();
    };

    // สถานะเลือก = สลับสีขอบ/ตัวอักษร พื้นไม่เปลี่ยน (ข้อ 11.9)
    function syncProductTypePills() {
        if (!ovProductTypeContainer || !ovProductType) return;
        ovProductTypeContainer.querySelectorAll('.filter-pill').forEach(btn => {
            const on = btn.dataset.value === ovProductType.value;
            btn.className = 'flex-shrink-0 px-4 py-2.5 bg-field border rounded-xl text-sm transition-colors filter-pill ' +
                (on ? 'border-accent-ink text-accent-ink' : 'border-line-strong text-body-muted hover:border-accent-ink hover:text-ink');
            btn.setAttribute('aria-pressed', String(on));
        });
    }

    // ==========================================
    // เมนูเลือกสถานะการชำระเงิน
    // ==========================================
    const closeStatusMenu = () => {
        if (!ovStatusMenu) return;
        ovStatusMenu.classList.add('hidden');
        ovMenuTargetId = null;
    };

    const openStatusMenu = (anchorBtn, orderId) => {
        if (!ovStatusMenu) return;
        ovMenuTargetId = orderId;
        const rect = anchorBtn.getBoundingClientRect();
        ovStatusMenu.classList.remove('hidden');
        // จัดตำแหน่งหลังถอด hidden แล้ว ไม่งั้น offsetHeight ยังเป็น 0
        const menuHeight = ovStatusMenu.offsetHeight;
        const spaceBelow = window.innerHeight - rect.bottom;
        const top = spaceBelow < menuHeight + 8 ? rect.top - menuHeight - 6 : rect.bottom + 6;
        ovStatusMenu.style.top = `${Math.max(8, top)}px`;
        ovStatusMenu.style.left = `${Math.min(rect.left, window.innerWidth - ovStatusMenu.offsetWidth - 8)}px`;
    };

    // showConfirm ของระบบนี้รับ callback ไม่ได้คืน Promise — ห้ามเขียนเป็น await
    function updatePaymentStatus(orderId, nextStatus) {
        const row = ovCache.find(r => String(r._id) === String(orderId));
        if (!row || row.payment_status === nextStatus) return;

        showConfirm(
            'ยืนยันเปลี่ยนสถานะการชำระเงิน',
            `เปลี่ยนสถานะบิล <strong>${ovEsc(row.receipt_number)}</strong> จาก "${row.payment_status}" เป็น "${nextStatus}" ใช่ไหม?`,
            () => applyPaymentStatus(orderId, nextStatus)
        );
    }

    async function applyPaymentStatus(orderId, nextStatus) {
        try {
            const response = await authFetch(`${API_BASE_URL}/order-verifications/${orderId}`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ payment_status: nextStatus })
            });
            const result = await response.json();

            if (!result.success) {
                showToast(result.message || 'บันทึกสถานะไม่สำเร็จ', 'error');
                return;
            }

            showToast('บันทึกสถานะการชำระเงินแล้ว');
            // ดึงใหม่ทั้งชุด เพราะยอดค้างชำระถูกคำนวณจากสถานะที่เซิร์ฟเวอร์ ไม่ใช่ที่หน้าเว็บ
            // preserveRendered: คงจำนวนแถวที่เลื่อนดูไว้ ไม่ดีดกลับไปเหลือ 10 แถวแรก
            await loadOrderVerifications({ preserveRendered: true });
            if (ovCurrentOrder && String(ovCurrentOrder._id) === String(orderId)) {
                const fresh = ovCache.find(r => String(r._id) === String(orderId));
                if (fresh) populateOrderDetail(fresh);
            }
        } catch (err) {
            console.error('[ORDER-VERIFICATION] Error updating payment status:', err);
            showToast('เกิดข้อผิดพลาดในการบันทึกสถานะ', 'error');
        }
    }

    // พิมพ์ใบเสร็จ — ใช้โมดัลใบเสร็จตัวเดียวกับ POS และหน้าประวัติการขาย
    // ต้องดึงบิลเต็มจาก /transactions/:id ก่อน เพราะ /order-verifications คืนข้อมูลที่จัดรูปใหม่
    // สำหรับหน้านี้โดยเฉพาะ ไม่ใช่เอกสารบิลดิบที่ตัวพิมพ์ใบเสร็จต้องใช้
    async function printOrderReceipt(orderId) {
        try {
            const response = await authFetch(`${API_BASE_URL}/transactions/${orderId}`);
            const result = await response.json();

            if (!result.success || !result.data) {
                showToast(result.message || 'ไม่พบข้อมูลบิลที่จะพิมพ์', 'error');
                return;
            }
            if (typeof openCheckoutSuccessModal !== 'function') {
                showToast('ไม่พบตัวพิมพ์ใบเสร็จ', 'error');
                return;
            }
            openCheckoutSuccessModal(result.data);
        } catch (err) {
            console.error('[ORDER-VERIFICATION] Error printing receipt:', err);
            showToast('เกิดข้อผิดพลาดในการเปิดใบเสร็จ', 'error');
        }
    }

    // ==========================================
    // โมดัลรายละเอียดออเดอร์ (ปุ่มไอคอนรูปตา)
    // ==========================================
    const ovSetText = (id, text) => {
        const el = document.getElementById(id);
        if (el) el.textContent = text;
    };

    const populateOrderDetail = (row) => {
        ovCurrentOrder = row;
        const f = row.finance || {};

        ovSetText('order-detail-receipt', row.receipt_number || '');
        ovSetText('order-detail-date', ovDateTimeText(row.created_at));
        ovSetText('order-detail-branch', row.branch_name || '-');
        ovSetText('order-detail-employee', row.employee_name || '-');
        ovSetText('order-detail-sale-type', ovSaleTypeText(row));

        // รูปแบบการชำระเงินของลูกค้า — แสดงเฉพาะช่องทางที่มีเงินเข้าจริง
        // บิลผ่อน: เซิร์ฟเวอร์แยกเงินสด/โอนให้รวมกันเท่ากับเงินรับรวม (ดาวน์ + ค่าใบสัญญา + ค่าระบบ) พอดี
        // จึงไม่ต่อท้าย "หักมัดจำ" เพราะมัดจำไม่อยู่ในสูตรเงินรับรวม ใส่ไปแล้วยอดจะไม่ตรงกัน
        const payParts = [];
        if (row.cash_amount > 0) payParts.push(`เงินสด ${ovBahtShort(row.cash_amount)}`);
        if (row.transfer_amount > 0) payParts.push(`เงินโอน ${ovBahtShort(row.transfer_amount)}`);
        if (!row.is_financing && row.applied_deposit_amount > 0) payParts.push(`หักมัดจำ ${ovBahtShort(row.applied_deposit_amount)}`);
        ovSetText('order-detail-customer-payment', payParts.length ? payParts.join(' · ') : '-');

        // รูปหลักฐานการชำระเงิน — กดเปิดดูขนาดใหญ่ในแท็บใหม่ได้
        const proofBox = document.getElementById('order-detail-proof');
        const proofPhotos = document.getElementById('order-detail-proof-photos');
        if (proofBox && proofPhotos) {
            const urls = (row.payment_proof_urls || []).filter(u => typeof u === 'string' && u.startsWith('https://'));
            proofPhotos.innerHTML = '';
            proofBox.classList.toggle('hidden', urls.length === 0);
            ovSetText('order-detail-proof-kind', row.payment_proof_kind ? `(${row.payment_proof_kind})` : '');
            urls.forEach((url, i) => {
                const link = document.createElement('a');
                link.href = url;
                link.target = '_blank';
                link.rel = 'noopener noreferrer';
                link.setAttribute('aria-label', `เปิดรูปหลักฐานที่ ${i + 1} ขนาดใหญ่`);
                const img = document.createElement('img');
                img.src = url;
                img.alt = `หลักฐานการชำระเงินรูปที่ ${i + 1}`;
                img.loading = 'lazy';
                img.referrerPolicy = 'no-referrer';
                img.style.cssText = 'width:80px;height:80px;object-fit:cover;border-radius:8px;display:block;';
                // เปิดเป็น popup ซูมได้ (ถ้าไม่มีตัวเปิด ลิงก์จะเปิดแท็บใหม่ตามปกติ)
                link.addEventListener('click', (e) => {
                    if (typeof window.openImageLightbox !== 'function') return;
                    e.preventDefault();
                    window.openImageLightbox(urls, i);
                });
                link.appendChild(img);
                proofPhotos.appendChild(link);
            });
        }

        const itemsBox = document.getElementById('order-detail-items');
        if (itemsBox) {
            itemsBox.innerHTML = (row.items || []).map(it => {
                const dot = window.productColorDot ? window.productColorDot(it.color_name) : '';
                const sub = it.imei_sold
                    ? `IMEI : ${ovEsc(it.imei_sold)}`
                    : (it.product_code ? `รหัส : ${ovEsc(it.product_code)}` : '');
                const condText = (window.condModelText ? window.condModelText(it.condition_name, it.model_origin) : '');
                const price = it.is_gift
                    ? '<span class="text-amber-400 font-bold">ของแถม</span>'
                    : `<span class="font-mono">${ovBahtShort(it.price * it.quantity)}</span>`;
                return `
                    <div class="flex items-start justify-between gap-4">
                        <div class="min-w-0">
                            <p class="flex items-center gap-2">${dot}<span>${ovEsc(it.product_name)}</span>
                                ${it.quantity > 1 ? `<span class="text-xs text-ink/70">× ${it.quantity}</span>` : ''}</p>
                            ${sub ? `<p class="text-xs text-ink/70 mt-0.5">${sub}</p>` : ''}
                            ${condText ? `<p class="text-xs text-ink/70 mt-0.5">${ovEsc(condText)}</p>` : ''}
                        </div>
                        <div class="text-right shrink-0">${price}</div>
                    </div>
                `;
            }).join('') || '<p class="text-ink/50 italic">ไม่มีรายการสินค้า</p>';
        }

        const discount = Number(row.discount_amount) || 0;
        ovSetText('order-detail-discount', discount > 0 ? `-${ovBaht(discount)}` : ovBaht(0));
        ovSetText('order-detail-contract-fee', ovBaht(f.contract_fee));
        ovSetText('order-detail-icloud-fee', ovBaht(f.icloud_fee));
        // VAT: ราคาในบิลรวม VAT แล้ว แสดงประเภทและยอดภาษีที่แยกออกมา (บิลเก่า = ไม่มี VAT)
        const vatType = row.vat_type || 'NO_VAT';
        const vatText = vatType === 'VAT_7'
            ? `VAT 7% (รวมในราคาแล้ว) ${ovBaht(row.vat_amount)}`
            : vatType === 'VAT_0' ? 'VAT 0%' : 'ไม่มี VAT';
        ovSetText('order-detail-vat', vatText);
        ovSetText('order-detail-down', ovBaht(f.down_payment));
        // เงินรับรวม = ดาวน์ + ค่าธรรมเนียม + เงินที่รับหน้าร้านเพิ่ม (เช่น ค่าอุปกรณ์เสริม) ให้เท่ากับเงินสด + เงินโอนที่โชว์ด้านล่าง
        ovSetText('order-detail-received-total', ovBaht((Number(f.received_total) || 0) + (Number(row.finance_extra_amount) || 0)));

        // แยกยอดเงินสด / เงินโอน — แสดงเฉพาะช่องทางที่มีเงินเข้าจริง
        const cashAmt = Number(row.cash_amount) || 0;
        const transferAmt = Number(row.transfer_amount) || 0;
        ovSetText('order-detail-cash', ovBaht(cashAmt));
        ovSetText('order-detail-transfer', ovBaht(transferAmt));
        const cashRow = document.getElementById('order-detail-cash-row');
        if (cashRow) cashRow.classList.toggle('hidden', !(cashAmt > 0));
        const transferRow = document.getElementById('order-detail-transfer-row');
        if (transferRow) transferRow.classList.toggle('hidden', !(transferAmt > 0));

        // บิลซื้อสดไม่มีเงินดาวน์ และเงินรับรวมคือยอดทั้งบิล ไม่ใช่สูตรของฝั่งไฟแนนซ์
        const downRow = document.getElementById('order-detail-down-row');
        if (downRow) downRow.classList.toggle('hidden', !row.is_financing);
        ovSetText('order-detail-received-caption', row.is_financing
            ? '(ดาวน์ + ค่าใบสัญญา + ค่าระบบ)'
            : '(ยอดที่เก็บจากลูกค้าทั้งบิล)');

        const financeBlock = document.getElementById('order-detail-finance-block');
        if (financeBlock) financeBlock.classList.toggle('hidden', !row.is_financing);

        if (row.is_financing) {
            ovSetText('order-detail-finance-company', row.finance_company_name || '-');
            ovSetText('order-detail-full-price', ovBaht(f.full_price));
            ovSetText('order-detail-down-percent', `${(Number(f.down_percent) || 0).toFixed(2)}%`);
            ovSetText('order-detail-hire-purchase', ovBaht(f.hire_purchase));
            // บิลคละประเภทสินค้าได้เรตไม่เท่ากัน ตัวเลขที่โชว์จึงเป็นเรตเฉลี่ยถ่วงน้ำหนัก — บอกให้ชัดว่าเป็นค่าเฉลี่ย
            const rateText = ovRate(f.commission_rate);
            ovSetText('order-detail-commission-rate', f.commission_mixed
                ? `(เฉลี่ย ${rateText}% ของทุนเช่าซื้อ)`
                : `(${rateText}% ของทุนเช่าซื้อ)`);
            ovSetText('order-detail-commission', ovBaht(f.commission));

            const breakdown = document.getElementById('order-detail-commission-breakdown');
            if (breakdown) {
                breakdown.classList.toggle('hidden', !f.commission_mixed);
                breakdown.innerHTML = f.commission_mixed
                    ? (f.commission_lines || []).map(l => `
                        <div class="flex justify-between gap-4">
                            <span>${ovEsc(l.product_name)}${l.type_name ? ` <span class="text-ink/40">(${ovEsc(l.type_name)})</span>` : ''} · ${ovRate(l.commission_rate)}%</span>
                            <span class="font-mono">${ovBaht(l.commission)}</span>
                        </div>
                    `).join('')
                    : '';
            }
            ovSetText('order-detail-credit', ovBaht(f.credit_amount));
            ovSetText('order-detail-outstanding', ovBaht(f.outstanding));
            ovSetText('order-detail-paid-at', row.finance_paid_at ? ovDateTimeText(row.finance_paid_at) : 'ยังไม่ชำระ');
        }

        // รายได้ร้านรวมเงินที่รับหน้าร้านเพิ่ม (เช่น ค่าอุปกรณ์เสริม) ให้ตรงกับเงินรับรวมด้านบน
        ovSetText('order-detail-revenue', ovBaht((Number(f.silmin_revenue) || 0) + (Number(row.finance_extra_amount) || 0)));

        if (ovDetailNote) ovDetailNote.value = row.verify_note || '';
        // checkbox: ติ๊ก = ชำระแล้ว / ว่าง = ยังไม่ชำระ (บิลที่ยังไม่ชำระจึงเปิดมาเป็นช่องว่างเสมอ)
        if (ovDetailPaymentStatus) ovDetailPaymentStatus.checked = row.payment_status === 'ชำระแล้ว';
        // checkbox: ติ๊ก = สำเร็จ / ว่าง = รอตรวจสอบ (บิลที่ยังไม่ตรวจจึงเปิดมาเป็นช่องว่างเสมอ)
        if (ovDetailVerifyStatus) ovDetailVerifyStatus.checked = row.verify_status === 'สำเร็จ';

        // ใครเป็นคนบันทึกสถานะล่าสุด — ชื่อ · ตำแหน่ง · สาขา · เวลา
        const renderUpdater = (elId, by) => {
            const el = document.getElementById(elId);
            if (!el) return;
            if (!by) {
                el.textContent = 'ยังไม่มีการบันทึก';
                return;
            }
            // ไม่เติมคำว่า "สาขา" นำหน้า — ชื่อสาขาบางแห่งเป็น "สำนักงานใหญ่" หรือมีคำว่าสาขาอยู่แล้ว
            const parts = [by.name, by.role, by.branch_name].filter(Boolean);
            el.innerHTML = `บันทึกโดย <span class="text-ink font-medium">${ovEsc(parts.join(' · '))}</span>`
                + (by.at ? `<br>${ovEsc(ovDateTimeText(by.at))}` : '');
        };
        renderUpdater('order-detail-payment-status-by', row.payment_status_by);
        renderUpdater('order-detail-verify-status-by', row.verify_status_by);

        // บิลที่ถูกยกเลิกแล้วห้ามแก้อะไรทั้งนั้น (เซิร์ฟเวอร์ก็ปฏิเสธซ้ำอีกชั้น)
        const cancelled = row.status === 'ยกเลิกแล้ว';
        [ovDetailPaymentStatus, ovDetailVerifyStatus, ovDetailNote, ovDetailDownCash, ovDetailDownTransfer, ovDetailExtraCash, ovDetailExtraTransfer, ovDetailFeeCash, ovDetailFeeTransfer, btnOvDetailSave].forEach(el => {
            if (el) el.disabled = cancelled;
        });
        const editBtn = document.getElementById('btn-order-detail-edit');
        if (editBtn) editBtn.classList.toggle('hidden', cancelled || !ovCanFullEdit());

        // ราคาดาวน์มีความหมายเฉพาะบิลผ่อน บิลซื้อสดจึงซ่อนช่องนี้ไปเลย
        const downWrap = document.getElementById('order-detail-down-input-wrap');
        if (downWrap) downWrap.classList.toggle('hidden', !row.is_financing);
        if (ovDetailDownCash) ovDetailDownCash.value = Number(row.down_payment_cash) || 0;
        if (ovDetailDownTransfer) ovDetailDownTransfer.value = Number(row.down_payment_transfer) || 0;
        ovRenderDownSum();
        if (ovDetailFeeCash) ovDetailFeeCash.value = Number(row.fee_cash) || 0;
        if (ovDetailFeeTransfer) ovDetailFeeTransfer.value = Number(row.fee_transfer) || 0;
        ovSetText('order-detail-fee-total', ovBaht((Number(f.contract_fee) || 0) + (Number(f.icloud_fee) || 0)));
        // บิลเก่าที่ไม่มียอดรับหน้าร้านเพิ่ม (null) ซ่อนช่องนี้
        const hasExtra = row.finance_extra_cash !== null && row.finance_extra_cash !== undefined;
        const extraWrap = document.getElementById('order-detail-extra-input-wrap');
        if (extraWrap) extraWrap.classList.toggle('hidden', !hasExtra);
        if (ovDetailExtraCash) ovDetailExtraCash.value = Number(row.finance_extra_cash) || 0;
        if (ovDetailExtraTransfer) ovDetailExtraTransfer.value = Number(row.finance_extra_transfer) || 0;

        // ราคาเครื่องแก้ได้เฉพาะบิลที่มีเครื่องรายการเดียว (เซิร์ฟเวอร์เป็นคนบอกมา)
        const priceEditable = !cancelled && row.device_item_count === 1;
        if (ovDetailDevicePrice) {
            ovDetailDevicePrice.value = row.device_unit_price != null ? row.device_unit_price : (f.full_price || 0);
            ovDetailDevicePrice.disabled = !priceEditable;
        }
        const priceHint = document.getElementById('order-detail-device-price-hint');
        if (priceHint) {
            let hint = '';
            if (!cancelled && row.device_item_count === 0) hint = 'บิลนี้ไม่มีรายการเครื่อง';
            else if (!cancelled && row.device_item_count > 1) hint = `บิลนี้มีเครื่อง ${row.device_item_count} รายการ แก้ราคาที่นี่ไม่ได้`;
            priceHint.textContent = hint;
            priceHint.classList.toggle('hidden', !hint);
        }
    };

    const openOrderDetailModal = () => {
        if (!ovDetailModal) return;
        ovDetailModal.classList.remove('opacity-0', 'pointer-events-none');
        const content = ovDetailModal.querySelector('.modal-content');
        if (content) content.classList.remove('scale-95');
    };

    const closeOrderDetailModal = () => {
        if (!ovDetailModal) return;
        ovDetailModal.classList.add('opacity-0', 'pointer-events-none');
        const content = ovDetailModal.querySelector('.modal-content');
        if (content) content.classList.add('scale-95');
        if (ovEditMode) ovSetEditMode(false);
        ovEditDirect = false;
        ovEditTxn = null;
        ovCurrentOrder = null;
    };

    // บันทึกทั้งสองสถานะ + หมายเหตุ ในคำขอเดียว — ถ้าไม่มีอะไรเปลี่ยนก็แค่ปิดหน้าต่าง
    async function saveOrderDetail() {
        if (!ovCurrentOrder) return;

        const note = ovDetailNote ? ovDetailNote.value.trim() : '';
        const paymentStatus = ovDetailPaymentStatus
            ? (ovDetailPaymentStatus.checked ? 'ชำระแล้ว' : 'ยังไม่ชำระ')
            : '';
        const verifyStatus = ovDetailVerifyStatus
            ? (ovDetailVerifyStatus.checked ? 'สำเร็จ' : 'รอตรวจสอบ')
            : '';

        const payload = {};
        if (paymentStatus && paymentStatus !== ovCurrentOrder.payment_status) payload.payment_status = paymentStatus;
        if (verifyStatus && verifyStatus !== (ovCurrentOrder.verify_status || 'รอตรวจสอบ')) payload.verify_status = verifyStatus;
        if (note !== (ovCurrentOrder.verify_note || '')) payload.verify_note = note;

        const f = ovCurrentOrder.finance || {};
        if (ovDetailDevicePrice && !ovDetailDevicePrice.disabled) {
            const price = Number(ovDetailDevicePrice.value);
            if (!Number.isFinite(price) || price < 0) {
                showToast('ราคาเครื่องต้องเป็นตัวเลขไม่ติดลบ', 'error');
                return;
            }
            if (price !== Number(ovCurrentOrder.device_unit_price)) payload.device_price = price;
        }
        if (ovDetailDownCash && ovDetailDownTransfer && ovCurrentOrder.is_financing && !ovDetailDownCash.disabled) {
            const downCash = Number(ovDetailDownCash.value || 0);
            const downTransfer = Number(ovDetailDownTransfer.value || 0);
            if (!Number.isFinite(downCash) || downCash < 0 || !Number.isFinite(downTransfer) || downTransfer < 0) {
                showToast('เงินดาวน์ (สด/โอน) ต้องเป็นตัวเลขไม่ติดลบ', 'error');
                return;
            }
            const feeCash = Number((ovDetailFeeCash && ovDetailFeeCash.value) || 0);
            const feeTransfer = Number((ovDetailFeeTransfer && ovDetailFeeTransfer.value) || 0);
            if (!Number.isFinite(feeCash) || feeCash < 0 || !Number.isFinite(feeTransfer) || feeTransfer < 0) {
                showToast('ค่าธรรมเนียม (สด/โอน) ต้องเป็นตัวเลขไม่ติดลบ', 'error');
                return;
            }
            if (feeCash !== Number(ovCurrentOrder.fee_cash || 0) || feeTransfer !== Number(ovCurrentOrder.fee_transfer || 0)) {
                payload.fee_cash = feeCash;
                payload.fee_transfer = feeTransfer;
            }
            const extraCash = Number((ovDetailExtraCash && ovDetailExtraCash.value) || 0);
            const extraTransfer = Number((ovDetailExtraTransfer && ovDetailExtraTransfer.value) || 0);
            const hasExtra = ovCurrentOrder.finance_extra_cash !== null && ovCurrentOrder.finance_extra_cash !== undefined;
            if (hasExtra) {
                if (!Number.isFinite(extraCash) || extraCash < 0 || !Number.isFinite(extraTransfer) || extraTransfer < 0) {
                    showToast('เงินรับหน้าร้านเพิ่ม (สด/โอน) ต้องเป็นตัวเลขไม่ติดลบ', 'error');
                    return;
                }
                // ส่งเสมอ — แก้ราคา/ดาวน์แล้วเซิร์ฟเวอร์ต้องใช้ยอดที่ฝ่ายบัญชีกรอก ไม่เดาเอง
                if (extraCash !== Number(ovCurrentOrder.finance_extra_cash || 0) || extraTransfer !== Number(ovCurrentOrder.finance_extra_transfer || 0)
                    || payload.device_price !== undefined) {
                    payload.finance_extra_cash = extraCash;
                    payload.finance_extra_transfer = extraTransfer;
                }
            }
            // ส่งทั้งคู่เมื่อมีช่องใดเปลี่ยน — เซิร์ฟเวอร์คิดยอดดาวน์รวมจากสองช่องนี้เอง
            if (downCash !== Number(ovCurrentOrder.down_payment_cash || 0) || downTransfer !== Number(ovCurrentOrder.down_payment_transfer || 0)) {
                payload.down_payment_cash = downCash;
                payload.down_payment_transfer = downTransfer;
                if (hasExtra) {
                    payload.finance_extra_cash = extraCash;
                    payload.finance_extra_transfer = extraTransfer;
                }
            }
        }

        if (Object.keys(payload).length === 0) {
            closeOrderDetailModal();
            return;
        }

        try {
            const response = await authFetch(`${API_BASE_URL}/order-verifications/${ovCurrentOrder._id}`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
            });
            const result = await response.json();

            if (!result.success) {
                showToast(result.message || 'บันทึกไม่สำเร็จ', 'error');
                return;
            }

            showToast('บันทึกข้อมูลการตรวจสอบแล้ว');
            closeOrderDetailModal();
            // ดึงใหม่ทั้งชุด เพราะยอดค้างชำระถูกคำนวณจากสถานะที่เซิร์ฟเวอร์ ไม่ใช่ที่หน้าเว็บ
            // preserveRendered: คงจำนวนแถวที่เลื่อนดูไว้ ไม่ดีดกลับไปเหลือ 10 แถวแรก
            await loadOrderVerifications({ preserveRendered: true });
        } catch (err) {
            console.error('[ORDER-VERIFICATION] Error saving order detail:', err);
            showToast('เกิดข้อผิดพลาดในการบันทึก', 'error');
        }
    }

    // ==========================================
    // แก้ไขบิลทั้งใบ (แอดมิน/พนักงานบัญชี) — หัวบิล, รายการสินค้า/IMEI, เงิน
    // ส่ง PUT /transactions/:id พร้อม full_edit: true · เซิร์ฟเวอร์ตรวจสิทธิ์และสต็อกซ้ำทั้งหมด
    // ==========================================
    const ovViewBody = document.getElementById('order-detail-view-body');
    const ovEditBody = document.getElementById('order-detail-edit-body');
    const ovEditForm = document.getElementById('order-detail-edit-form');
    const btnOvDetailEdit = document.getElementById('btn-order-detail-edit');
    let ovEditMode = false;
    let ovEditTxn = null;          // บิลดิบจาก GET /transactions/:id
    let ovEditItems = [];          // รายการที่กำลังแก้
    let ovEditInit = null;         // ค่าตั้งต้นของช่องที่ส่งเฉพาะเมื่อเปลี่ยน
    let ovEditLists = null;        // { branches, employees, financeCompanies } โหลดครั้งเดียว
    const ovBranchProducts = new Map(); // สินค้าของแต่ละสาขา (สำหรับเพิ่มรายการ)
    let ovAddResults = [];
    let ovAddTimer = null;
    let ovEditSaving = false;
    let ovEditDirect = false;      // เปิดจากปุ่มดินสอ = popup แก้ไขอย่างเดียว (ปุ่มยกเลิกปิดหน้าต่างเลย)

    const OV_INPUT = 'w-full px-3 py-2 rounded-xl bg-field border border-line-strong text-ink focus:border-accent-ink focus:outline-none transition-all text-sm disabled:opacity-50';
    const ovIdOf = (v) => (v && typeof v === 'object' ? String(v._id || '') : String(v || ''));
    const ovNum = (id) => {
        const el = document.getElementById(id);
        const n = el ? Number(el.value || 0) : 0;
        return Number.isFinite(n) ? n : NaN;
    };
    const ovVal = (id) => { const el = document.getElementById(id); return el ? el.value : ''; };
    const ovLocalDT = (d) => {
        const x = d ? new Date(d) : new Date();
        x.setMinutes(x.getMinutes() - x.getTimezoneOffset());
        return x.toISOString().slice(0, 16);
    };
    // บทบาทที่แก้ทั้งใบได้ — ตรงกับ SELL_ANY_BRANCH_ROLES ใน routes/api.js (ตรงนี้แค่ซ่อน/แสดงปุ่ม)
    function ovCanFullEdit() {
        try { return ['Administrator', 'แอดมิน', 'พนักงานบัญชี'].includes(JSON.parse(localStorage.getItem('silmin_user') || '{}').role); } catch (e) { return false; }
    }

    async function ovLoadEditLists() {
        if (ovEditLists) return ovEditLists;
        const getJson = (url) => authFetch(url).then(r => r.json()).catch(() => ({}));
        const [b, e] = await Promise.all([getJson(`${API_BASE_URL}/branches`), getJson(`${API_BASE_URL}/employees`)]);
        if (typeof window.ensureMasterDataLoaded === 'function') await window.ensureMasterDataLoaded();
        ovEditLists = {
            branches: Array.isArray(b.data) ? b.data : [],
            employees: Array.isArray(e.data) ? e.data : [],
            financeCompanies: (window.masterDataCache && window.masterDataCache.financeCompanies) || []
        };
        return ovEditLists;
    }

    async function ovLoadBranchProducts(branchId) {
        if (!branchId) return [];
        if (ovBranchProducts.has(branchId)) return ovBranchProducts.get(branchId);
        const res = await authFetch(`${API_BASE_URL}/products?pos=1&branch_id=${encodeURIComponent(branchId)}`);
        const json = await res.json();
        const list = json.success && Array.isArray(json.data) ? json.data : [];
        ovBranchProducts.set(branchId, list);
        return list;
    }

    const ovField = (id, label, control, wide) => `
        <div class="space-y-1.5${wide ? ' col-span-2' : ''}">
            <label for="${id}" class="text-xs text-body-muted">${label}</label>
            ${control}
        </div>`;
    const ovMoneyInput = (id, value) => `<input type="number" id="${id}" inputmode="decimal" min="0" step="0.01" value="${Number(value) || 0}" class="${OV_INPUT}">`;

    const ovIsFinanceSelected = () => ovVal('ovx-type') === 'จัดไฟแนนซ์';
    const ovShowExtra = () => ovIsFinanceSelected()
        && (ovEditTxn.finance_extra_cash != null || ovEditTxn.finance_extra_transfer != null || !ovEditInit.wasFinance);

    function ovEditTotal() {
        const subtotal = ovEditItems.reduce((s, it) => s + (Number(it.price) || 0) * (Number(it.quantity) || 0), 0);
        const deposit = Number(ovEditTxn.applied_deposit_amount) || 0;
        const total = subtotal - (ovNum('ovx-discount') || 0) - deposit + (ovNum('ovx-contract') || 0) + (ovNum('ovx-icloud') || 0);
        return Math.round(Math.max(0, total) * 100) / 100;
    }

    function ovRenderEditTotal() {
        const total = ovEditTotal();
        ovSetText('ovx-total', ovBaht(total));
        const hint = document.getElementById('ovx-pay-hint');
        if (!hint) return;
        if (ovIsFinanceSelected()) {
            hint.textContent = 'ยอดรับหน้าร้านเพิ่มต้องเท่ากับยอดบิล − ยอดไฟแนนซ์ − ดาวน์ − ค่าธรรมเนียม ถ้าไม่ตรงระบบจะบอกยอดที่ถูกต้องตอนบันทึก';
        } else {
            const paid = Math.round(((ovNum('ovx-cash') || 0) + (ovNum('ovx-transfer') || 0)) * 100) / 100;
            const diff = Math.round((paid - total) * 100) / 100;
            hint.textContent = Math.abs(diff) < 0.01
                ? 'เงินสด + เงินโอน เท่ากับยอดสุทธิแล้ว'
                : `เงินสด + เงินโอน ต้องเท่ากับยอดสุทธิ (ตอนนี้${diff > 0 ? 'เกิน' : 'ขาด'} ${ovBaht(Math.abs(diff))})`;
        }
    }

    function ovSyncPayBlocks() {
        const fin = ovIsFinanceSelected();
        const toggle = (id, show) => { const el = document.getElementById(id); if (el) el.classList.toggle('hidden', !show); };
        toggle('ovx-company-wrap', fin);
        toggle('ovx-fin-wrap', fin);
        toggle('ovx-cash-wrap', !fin);
        toggle('ovx-extra-wrap', ovShowExtra());
        ovRenderEditTotal();
    }

    function ovRenderEditItems() {
        const box = document.getElementById('ovx-items');
        if (!box) return;
        if (ovEditItems.length === 0) {
            box.innerHTML = '<p class="text-body-muted">ยังไม่มีรายการสินค้า เพิ่มจากช่องค้นหาด้านล่าง</p>';
            ovRenderEditTotal();
            return;
        }
        box.innerHTML = ovEditItems.map((it, i) => `
            <div class="rounded-xl border border-hairline p-3 space-y-2">
                <div class="flex items-start justify-between gap-3">
                    <p class="min-w-0"><span class="font-medium">${ovEsc(it.product_name)}</span>${it.product_code ? ` <span class="text-xs text-body-muted">รหัส ${ovEsc(it.product_code)}</span>` : ''}${it.cond_text ? `<span class="block text-xs text-body-muted mt-0.5">${ovEsc(it.cond_text)}</span>` : ''}</p>
                    <button type="button" data-ovx-remove="${i}" aria-label="ลบ ${ovEsc(it.product_name)} ออกจากบิล"
                        class="shrink-0 text-red-500 hover:text-red-400 transition-colors"><i class="fa-solid fa-trash"></i></button>
                </div>
                <div class="grid grid-cols-2 gap-2">
                    ${ovField(`ovx-imei-${i}`, 'IMEI (ว่างได้ถ้าไม่มี)', `<input type="text" id="ovx-imei-${i}" data-ovx-field="imei_sold" data-ovx-i="${i}" value="${ovEsc(it.imei_sold)}" class="${OV_INPUT} font-mono">`, true)}
                    ${ovField(`ovx-qty-${i}`, 'จำนวน', `<input type="number" id="ovx-qty-${i}" data-ovx-field="quantity" data-ovx-i="${i}" min="1" step="1" value="${it.quantity}" class="${OV_INPUT}">`)}
                    ${ovField(`ovx-price-${i}`, 'ราคาต่อชิ้น', `<input type="number" id="ovx-price-${i}" data-ovx-field="price" data-ovx-i="${i}" min="0" step="0.01" inputmode="decimal" value="${it.price}" class="${OV_INPUT}">`)}
                </div>
                <label class="inline-flex items-center gap-2 text-xs text-ink">
                    <input type="checkbox" data-ovx-field="is_gift" data-ovx-i="${i}"${it.is_gift ? ' checked' : ''}> ของแถม
                </label>
            </div>`).join('');
        ovRenderEditTotal();
    }

    function ovRenderAddResults() {
        const box = document.getElementById('ovx-add-results');
        if (!box) return;
        box.innerHTML = ovAddResults.map((r, i) => `
            <button type="button" data-ovx-add="${i}"
                class="w-full flex items-center justify-between gap-3 px-3 py-2 rounded-xl border border-hairline hover:border-accent-ink text-left transition-colors">
                <span class="min-w-0"><span class="font-medium">${ovEsc(r.product.name)}</span>
                    <span class="text-xs text-body-muted">${r.imei ? `IMEI ${ovEsc(r.imei)}` : `รหัส ${ovEsc(r.product.product_code || '-')} · คงเหลือ ${Number(r.product.quantity) || 0}`}</span></span>
                <span class="shrink-0 text-xs text-body-muted"><i class="fa-solid fa-plus"></i> เพิ่ม</span>
            </button>`).join('');
    }

    async function ovSearchAddItems() {
        const q = ovVal('ovx-add-search').trim().toLowerCase();
        ovAddResults = [];
        if (q.length >= 2) {
            try {
                const list = await ovLoadBranchProducts(ovVal('ovx-branch'));
                const used = new Set(ovEditItems.map(it => (it.imei_sold || '').trim()).filter(Boolean));
                for (const p of list) {
                    if (ovAddResults.length >= 8) break;
                    const imeis = (Array.isArray(p.imeis) ? p.imeis : []).filter(x => !used.has(x));
                    const exact = imeis.find(x => String(x).toLowerCase() === q);
                    if (exact) { ovAddResults.unshift({ product: p, imei: exact }); continue; }
                    const hay = `${p.name || ''} ${p.product_code || ''}`.toLowerCase();
                    const imeiHit = imeis.filter(x => String(x).toLowerCase().includes(q));
                    if (hay.includes(q)) {
                        // สินค้ามี IMEI: แยกผลทีละเครื่องให้เลือก IMEI ได้เลย
                        if (imeis.length) imeis.slice(0, 8 - ovAddResults.length).forEach(x => ovAddResults.push({ product: p, imei: x }));
                        else if ((Number(p.quantity) || 0) > 0) ovAddResults.push({ product: p, imei: '' });
                    } else if (imeiHit.length) {
                        imeiHit.slice(0, 8 - ovAddResults.length).forEach(x => ovAddResults.push({ product: p, imei: x }));
                    }
                }
                ovAddResults = ovAddResults.slice(0, 8);
            } catch (err) {
                console.error('[ORDER-VERIFICATION] ค้นสินค้าไม่สำเร็จ:', err);
            }
        }
        ovRenderAddResults();
        const empty = document.getElementById('ovx-add-empty');
        if (empty) empty.classList.toggle('hidden', !(q.length >= 2 && ovAddResults.length === 0));
    }

    function renderOrderEditForm() {
        const t = ovEditTxn;
        const L = ovEditLists;
        const opt = (v, label, sel) => `<option value="${ovEsc(v)}"${sel ? ' selected' : ''}>${ovEsc(label)}</option>`;
        const branchId = ovIdOf(t.branch_id);
        const empId = ovIdOf(t.employee_id);
        const type = t.payment_type || t.payment_method || 'ซื้อสด';
        const fcName = String(t.finance_company || '');
        const fcMatch = L.financeCompanies.find(c => String(c._id) === fcName || c.name === fcName);
        const row = ovCurrentOrder || {};
        ovEditInit = {
            date: ovLocalDT(t.created_at),
            company: fcMatch ? String(fcMatch._id) : '',
            wasFinance: type === 'จัดไฟแนนซ์'
        };
        const branchOpts = L.branches.some(b => String(b._id) === branchId) || !branchId
            ? '' : opt(branchId, (t.branch_id && t.branch_id.name) || 'สาขาเดิม', true);
        const empOpts = L.employees.some(e => String(e._id) === empId) || !empId
            ? '' : opt(empId, (t.employee_id && t.employee_id.name) || 'พนักงานเดิม', true);
        const discount = t.discount_display != null ? t.discount_display : (t.discount_amount || 0);

        ovEditForm.innerHTML = `
            <section class="space-y-3">
                <h4 class="text-xs text-body-muted">ข้อมูลบิล</h4>
                <div class="grid grid-cols-2 gap-3">
                    ${ovField('ovx-date', 'วันเวลาขาย', `<input type="datetime-local" id="ovx-date" max="${ovLocalDT()}" value="${ovEditInit.date}" class="${OV_INPUT}">`)}
                    ${ovField('ovx-branch', 'สาขา', `<select id="ovx-branch" class="${OV_INPUT}">${branchOpts}${L.branches.map(b => opt(b._id, b.name, String(b._id) === branchId)).join('')}</select>`)}
                    ${ovField('ovx-employee', 'พนักงานขาย', `<select id="ovx-employee" class="${OV_INPUT}">${empOpts}${L.employees.map(e => opt(e._id, e.name, String(e._id) === empId)).join('')}</select>`)}
                    ${ovField('ovx-type', 'รูปแบบการขาย', `<select id="ovx-type" class="${OV_INPUT}">${opt('ซื้อสด', 'ซื้อสด', type !== 'จัดไฟแนนซ์')}${opt('จัดไฟแนนซ์', 'จัดไฟแนนซ์', type === 'จัดไฟแนนซ์')}</select>`)}
                    <div id="ovx-company-wrap" class="col-span-2">
                        ${ovField('ovx-company', 'บริษัทไฟแนนซ์', `<select id="ovx-company" class="${OV_INPUT}"><option value="">เลือกบริษัทไฟแนนซ์</option>${L.financeCompanies.map(c => opt(c._id, c.name, fcMatch && String(c._id) === String(fcMatch._id))).join('')}</select>`)}
                    </div>
                    ${ovField('ovx-vat', 'VAT', `<select id="ovx-vat" class="${OV_INPUT}">${opt('NO_VAT', 'ไม่มี VAT', (t.vat_type || 'NO_VAT') === 'NO_VAT')}${opt('VAT_7', 'VAT 7% (รวมในราคา)', t.vat_type === 'VAT_7')}${opt('VAT_0', 'VAT 0%', t.vat_type === 'VAT_0')}</select>`)}
                </div>
            </section>

            <section class="space-y-3">
                <h4 class="text-xs text-body-muted">รายการขาย</h4>
                <div id="ovx-items" class="space-y-2"></div>
                ${ovField('ovx-add-search', 'เพิ่มสินค้า — พิมพ์ IMEI รหัส หรือชื่อสินค้าของสาขาที่เลือก', `<input type="search" id="ovx-add-search" autocomplete="off" placeholder="อย่างน้อย 2 ตัวอักษร" class="${OV_INPUT}">`)}
                <div id="ovx-add-results" class="space-y-1.5"></div>
                <p id="ovx-add-empty" class="hidden text-xs text-body-muted">ไม่พบสินค้าที่มีในสาขานี้</p>
            </section>

            <section class="space-y-3">
                <h4 class="text-xs text-body-muted">ยอดเงิน</h4>
                <div class="grid grid-cols-2 gap-3">
                    ${ovField('ovx-discount', 'ส่วนลด', ovMoneyInput('ovx-discount', discount), true)}
                    ${ovField('ovx-contract', 'ค่าใบสัญญา', ovMoneyInput('ovx-contract', t.contract_fee))}
                    ${ovField('ovx-icloud', 'ค่าระบบ (iCloud)', ovMoneyInput('ovx-icloud', t.icloud_fee))}
                </div>
                <div id="ovx-cash-wrap" class="grid grid-cols-2 gap-3">
                    ${ovField('ovx-cash', 'เงินสด', ovMoneyInput('ovx-cash', ovEditInit.wasFinance ? 0 : t.cash_amount))}
                    ${ovField('ovx-transfer', 'เงินโอน', ovMoneyInput('ovx-transfer', ovEditInit.wasFinance ? 0 : t.transfer_amount))}
                </div>
                <div id="ovx-fin-wrap" class="grid grid-cols-2 gap-3">
                    ${ovField('ovx-down-cash', 'ดาวน์ — เงินสด', ovMoneyInput('ovx-down-cash', row.down_payment_cash))}
                    ${ovField('ovx-down-transfer', 'ดาวน์ — เงินโอน', ovMoneyInput('ovx-down-transfer', row.down_payment_transfer))}
                    ${ovField('ovx-fee-cash', 'ค่าธรรมเนียม — เงินสด', ovMoneyInput('ovx-fee-cash', row.fee_cash))}
                    ${ovField('ovx-fee-transfer', 'ค่าธรรมเนียม — เงินโอน', ovMoneyInput('ovx-fee-transfer', row.fee_transfer))}
                    <div id="ovx-extra-wrap" class="col-span-2 grid grid-cols-2 gap-3">
                        ${ovField('ovx-extra-cash', 'รับหน้าร้านเพิ่ม — เงินสด', ovMoneyInput('ovx-extra-cash', t.finance_extra_cash))}
                        ${ovField('ovx-extra-transfer', 'รับหน้าร้านเพิ่ม — เงินโอน', ovMoneyInput('ovx-extra-transfer', t.finance_extra_transfer))}
                    </div>
                </div>
                <div class="flex justify-between gap-4 pt-1">
                    <span class="text-body-muted">ยอดสุทธิ${Number(t.applied_deposit_amount) > 0 ? ` (หักมัดจำ ${ovBaht(t.applied_deposit_amount)} แล้ว)` : ''}</span>
                    <span id="ovx-total" class="font-mono font-semibold">฿0.00</span>
                </div>
                <p id="ovx-pay-hint" class="text-xs text-body-muted"></p>
            </section>

            <section class="space-y-2">
                ${ovField('ovx-reason', 'เหตุผลที่แก้ไข (จำเป็น)', `<textarea id="ovx-reason" rows="2" placeholder="เช่น พนักงานกรอก IMEI ผิด" class="${OV_INPUT}"></textarea>`)}
            </section>`;
        ovRenderEditItems();
        ovSyncPayBlocks();
    }

    function ovSetEditMode(on) {
        ovEditMode = on;
        if (ovViewBody) ovViewBody.classList.toggle('hidden', on);
        if (ovEditBody) ovEditBody.classList.toggle('hidden', !on);
        if (btnOvDetailSave) {
            btnOvDetailSave.innerHTML = on
                ? '<i class="fa-solid fa-floppy-disk"></i> บันทึกการแก้ไขบิล'
                : '<i class="fa-solid fa-floppy-disk"></i> บันทึก';
            if (!on && ovCurrentOrder) btnOvDetailSave.disabled = ovCurrentOrder.status === 'ยกเลิกแล้ว';
            if (on) btnOvDetailSave.disabled = false;
        }
        if (btnOvDetailCancel) btnOvDetailCancel.textContent = on && !ovEditDirect ? 'กลับ' : 'ยกเลิก';
        if (!on && ovEditForm) ovEditForm.innerHTML = '';
        if (on && ovEditBody) ovEditBody.scrollTop = 0;
    }

    async function enterOrderEditMode({ direct = false } = {}) {
        if (!ovCurrentOrder || !ovEditForm) return;
        const orderId = String(ovCurrentOrder._id);
        if (btnOvDetailEdit) btnOvDetailEdit.disabled = true;
        if (direct) {
            // ปุ่มดินสอ: เปิดเป็นหน้าแก้ไขทันที ระหว่างโหลดโชว์ข้อความแทนหน้ารายละเอียด
            ovEditDirect = true;
            ovSetText('order-detail-edit-receipt', ovCurrentOrder.receipt_number || '');
            ovEditForm.innerHTML = '<p class="text-body-muted">กำลังโหลดข้อมูลบิล...</p>';
            ovSetEditMode(true);
            if (btnOvDetailSave) btnOvDetailSave.disabled = true;
        }
        try {
            const [result] = await Promise.all([
                authFetch(`${API_BASE_URL}/transactions/${orderId}`).then(r => r.json()),
                ovLoadEditLists()
            ]);
            // ปิดหน้าต่างหรือเปิดบิลอื่นไประหว่างโหลด — ไม่ต้องวาดต่อ
            if (!ovCurrentOrder || String(ovCurrentOrder._id) !== orderId) return;
            if (!result.success || !result.data) {
                showToast(result.message || 'โหลดข้อมูลบิลไม่สำเร็จ', 'error');
                if (direct) closeOrderDetailModal();
                return;
            }
            ovEditTxn = result.data;
            ovEditItems = (ovEditTxn.items || []).map(it => ({
                product_id: ovIdOf(it.product_id),
                product_name: it.product_name || (it.product_id && it.product_id.name) || '',
                product_code: (it.product_id && it.product_id.product_code) || '',
                imei_sold: it.imei_sold || '',
                original_imei: it.imei_sold || '',
                quantity: Number(it.quantity) || 1,
                price: Number(it.price) || 0,
                is_gift: it.is_gift === true,
                cond_text: (window.condModelText ? window.condModelText(it.condition_name, it.model_origin) : '') // แสดงอย่างเดียว ไม่ส่งไปบันทึก
            }));
            ovSetText('order-detail-edit-receipt', ovEditTxn.receipt_number || '');
            ovBranchProducts.clear(); // สต็อกอาจเปลี่ยนตั้งแต่เปิดครั้งก่อน
            ovAddResults = [];
            renderOrderEditForm();
            ovSetEditMode(true);
        } catch (err) {
            console.error('[ORDER-VERIFICATION] เปิดโหมดแก้ไขบิลไม่สำเร็จ:', err);
            showToast('เปิดหน้าแก้ไขบิลไม่สำเร็จ กรุณาลองใหม่', 'error');
            if (direct && ovCurrentOrder && String(ovCurrentOrder._id) === orderId) closeOrderDetailModal();
        } finally {
            if (btnOvDetailEdit) btnOvDetailEdit.disabled = false;
        }
    }

    async function saveFullOrderEdit() {
        if (!ovEditTxn || ovEditSaving) return;
        const reason = ovVal('ovx-reason').trim();
        if (!reason) { showToast('กรุณาระบุเหตุผลที่แก้ไขบิล', 'error'); document.getElementById('ovx-reason')?.focus(); return; }
        if (ovEditItems.length === 0) { showToast('บิลต้องมีสินค้าอย่างน้อย 1 รายการ', 'error'); return; }
        for (const it of ovEditItems) {
            if (!Number.isInteger(Number(it.quantity)) || Number(it.quantity) < 1) { showToast(`จำนวนของ ${it.product_name} ต้องเป็นจำนวนเต็มตั้งแต่ 1`, 'error'); return; }
            if (!Number.isFinite(Number(it.price)) || Number(it.price) < 0) { showToast(`ราคาของ ${it.product_name} ไม่ถูกต้อง`, 'error'); return; }
            if (it.imei_sold && Number(it.quantity) !== 1) { showToast(`${it.product_name} มี IMEI จำนวนต้องเป็น 1`, 'error'); return; }
        }
        const dateVal = ovVal('ovx-date');
        if (!dateVal) { showToast('กรุณาเลือกวันเวลาขาย', 'error'); return; }
        if (new Date(dateVal).getTime() > Date.now() + 60 * 1000) { showToast('วันเวลาขายต้องไม่เกินเวลาปัจจุบัน', 'error'); return; }

        const moneyIds = ['ovx-discount', 'ovx-contract', 'ovx-icloud', 'ovx-cash', 'ovx-transfer', 'ovx-down-cash', 'ovx-down-transfer', 'ovx-fee-cash', 'ovx-fee-transfer', 'ovx-extra-cash', 'ovx-extra-transfer'];
        if (moneyIds.some(id => { const n = ovNum(id); return !Number.isFinite(n) || n < 0; })) {
            showToast('ช่องยอดเงินต้องเป็นตัวเลขไม่ติดลบ', 'error');
            return;
        }
        const fin = ovIsFinanceSelected();
        const total = ovEditTotal();
        if (!fin) {
            const paid = Math.round((ovNum('ovx-cash') + ovNum('ovx-transfer')) * 100) / 100;
            if (Math.abs(paid - total) > 0.01) {
                showToast(`เงินสด + เงินโอน (${ovBaht(paid)}) ต้องเท่ากับยอดสุทธิ ${ovBaht(total)}`, 'error');
                return;
            }
        } else if (!ovVal('ovx-company')) {
            showToast('กรุณาเลือกบริษัทไฟแนนซ์', 'error');
            return;
        }

        const payload = {
            full_edit: true,
            reason,
            branch_id: ovVal('ovx-branch'),
            employee_id: ovVal('ovx-employee'),
            items: ovEditItems.map(it => ({
                product_id: it.product_id,
                product_name: it.product_name,
                imei_sold: (it.imei_sold || '').trim(),
                quantity: Number(it.quantity),
                price: Number(it.price),
                is_gift: it.is_gift === true
            })),
            vat_type: ovVal('ovx-vat'),
            payment_type: fin ? 'จัดไฟแนนซ์' : 'ซื้อสด',
            discount_amount: ovNum('ovx-discount'),
            contract_fee: ovNum('ovx-contract'),
            icloud_fee: ovNum('ovx-icloud')
        };
        // ส่งวันเวลาเฉพาะเมื่อแก้ — ไม่งั้นวินาทีเดิมของบิลจะถูกปัดทิ้ง
        if (dateVal !== ovEditInit.date) payload.created_at = new Date(dateVal).toISOString();
        if (fin) {
            payload.finance_down_payment_cash = ovNum('ovx-down-cash');
            payload.finance_down_payment_transfer = ovNum('ovx-down-transfer');
            payload.finance_fee_cash = ovNum('ovx-fee-cash');
            payload.finance_fee_transfer = ovNum('ovx-fee-transfer');
            if (ovShowExtra()) {
                payload.finance_extra_cash = ovNum('ovx-extra-cash');
                payload.finance_extra_transfer = ovNum('ovx-extra-transfer');
            }
            // ส่งบริษัทไฟแนนซ์เฉพาะเมื่อเปลี่ยน (บิลเก่าเก็บเป็นชื่อ ถ้าส่ง id ไปจะนับว่าเปลี่ยนทั้งที่ไม่ได้แก้)
            if (ovVal('ovx-company') !== ovEditInit.company || !ovEditInit.wasFinance) payload.finance_company = ovVal('ovx-company');
            payload.cash_amount = 0;
            payload.transfer_amount = 0;
        } else {
            payload.cash_amount = ovNum('ovx-cash');
            payload.transfer_amount = ovNum('ovx-transfer');
        }

        ovEditSaving = true;
        if (btnOvDetailSave) btnOvDetailSave.disabled = true;
        try {
            // PUT ห้ามลองซ้ำอัตโนมัติ (authFetch ลองซ้ำเฉพาะ GET) — กันสต็อกถูกสลับซ้ำ
            const response = await authFetch(`${API_BASE_URL}/transactions/${ovEditTxn._id}`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
            });
            const result = await response.json();
            if (!result.success) {
                showToast(result.message || 'บันทึกการแก้ไขไม่สำเร็จ', 'error');
                return;
            }
            showToast(result.message || 'แก้ไขบิลแล้ว');
            closeOrderDetailModal();
            await loadOrderVerifications({ preserveRendered: true });
        } catch (err) {
            console.error('[ORDER-VERIFICATION] บันทึกการแก้ไขบิลไม่สำเร็จ:', err);
            showToast('เกิดข้อผิดพลาดในการบันทึก กรุณาเปิดบิลดูอีกครั้งก่อนลองใหม่', 'error');
        } finally {
            ovEditSaving = false;
            if (btnOvDetailSave && ovEditMode) btnOvDetailSave.disabled = false;
        }
    }

    if (btnOvDetailEdit) btnOvDetailEdit.addEventListener('click', enterOrderEditMode);
    if (ovEditForm) {
        ovEditForm.addEventListener('input', (e) => {
            const el = e.target;
            if (el.dataset.ovxField) {
                const it = ovEditItems[Number(el.dataset.ovxI)];
                if (!it) return;
                const f = el.dataset.ovxField;
                it[f] = f === 'is_gift' ? el.checked : (f === 'imei_sold' ? el.value : Number(el.value));
                ovRenderEditTotal();
                return;
            }
            if (el.id === 'ovx-add-search') {
                clearTimeout(ovAddTimer);
                ovAddTimer = setTimeout(ovSearchAddItems, 250);
                return;
            }
            ovRenderEditTotal();
        });
        ovEditForm.addEventListener('change', (e) => {
            const el = e.target;
            if (el.dataset.ovxField === 'is_gift') {
                const it = ovEditItems[Number(el.dataset.ovxI)];
                if (it) it.is_gift = el.checked;
            }
            if (el.id === 'ovx-type') ovSyncPayBlocks();
            if (el.id === 'ovx-branch') {
                // เปลี่ยนสาขา = ต้องเลือกสินค้าจากคลังสาขาใหม่ ล้างผลค้นหาเดิม
                ovAddResults = [];
                ovRenderAddResults();
                showToast('เปลี่ยนสาขาแล้ว ตอนบันทึกระบบจะตัดสต็อกทุกรายการจากสาขานี้ ถ้าไม่มีของจะไม่บันทึก', 'info');
            }
        });
        ovEditForm.addEventListener('click', (e) => {
            const rm = e.target.closest('[data-ovx-remove]');
            if (rm) {
                ovEditItems.splice(Number(rm.dataset.ovxRemove), 1);
                ovRenderEditItems();
                return;
            }
            const add = e.target.closest('[data-ovx-add]');
            if (add) {
                const r = ovAddResults[Number(add.dataset.ovxAdd)];
                if (!r) return;
                ovEditItems.push({
                    product_id: String(r.product._id),
                    product_name: r.product.name || '',
                    product_code: r.product.product_code || '',
                    imei_sold: r.imei || '',
                    original_imei: '',
                    quantity: 1,
                    price: Number(r.product.selling_price) || 0,
                    is_gift: false,
                    cond_text: window.productCondModelText ? window.productCondModelText(r.product) : ''
                });
                const search = document.getElementById('ovx-add-search');
                if (search) search.value = '';
                ovAddResults = [];
                ovRenderAddResults();
                ovRenderEditItems();
            }
        });
    }

    // ==========================================
    // พาเนลกรองละเอียด — เปิด/ปิดสองชั้นเหมือนหน้าอื่น (ข้อ 11.8)
    // ==========================================
    const openOvFilterPanel = () => {
        if (!ovFilterPanel) return;
        ovFilterPanel.classList.remove('opacity-0', 'pointer-events-none');
        if (ovFilterPanelContent) ovFilterPanelContent.classList.remove('translate-x-full');
    };

    const closeOvFilterPanel = () => {
        if (!ovFilterPanel) return;
        ovFilterPanel.classList.add('opacity-0', 'pointer-events-none');
        if (ovFilterPanelContent) ovFilterPanelContent.classList.add('translate-x-full');
    };

    // ==========================================
    // ผูก event
    // ==========================================
    if (ovSearch) {
        let searchTimeout;
        ovSearch.addEventListener('input', () => {
            clearTimeout(searchTimeout);
            searchTimeout = setTimeout(loadOrderVerifications, 500);
        });
    }
    if (ovStatus) ovStatus.addEventListener('change', loadOrderVerifications);
    if (ovBranch) ovBranch.addEventListener('change', loadOrderVerifications);

    // ทั้งสองแท็บใช้โหมดเดียวกัน กดที่ปุ่มคู่ไหนก็เปลี่ยนพร้อมกัน
    const applyOvViewMode = (mode) => {
        ovViewMode = mode;
        localStorage.setItem('order_verification_view_mode', mode);
        window.syncViewToggleButtons(ovViewListBtn, ovViewCardBtn, mode);
        window.syncViewToggleButtons(ovDepositViewListBtn, ovDepositViewCardBtn, mode);
        // คงจำนวนแถวที่โหลดไว้ตอนสลับ list/card ไม่ให้ที่เลื่อนดูมาหายไป
        renderOvResults(ovRenderedCount);
        if (ovDepositsLoaded) renderOvDepositResults();
    };

    if (ovViewListBtn) ovViewListBtn.addEventListener('click', () => applyOvViewMode('list'));
    if (ovViewCardBtn) ovViewCardBtn.addEventListener('click', () => applyOvViewMode('card'));
    if (ovDepositViewListBtn) ovDepositViewListBtn.addEventListener('click', () => applyOvViewMode('list'));
    if (ovDepositViewCardBtn) ovDepositViewCardBtn.addEventListener('click', () => applyOvViewMode('card'));

    // ซิงก์ปุ่มให้ตรงกับโหมดที่จำไว้ตั้งแต่โหลดสคริปต์ครั้งแรก
    window.syncViewToggleButtons(ovViewListBtn, ovViewCardBtn, ovViewMode);
    window.syncViewToggleButtons(ovDepositViewListBtn, ovDepositViewCardBtn, ovViewMode);
    if (ovOrdersListWrap) ovOrdersListWrap.classList.toggle('hidden', ovViewMode !== 'list');
    if (ovOrdersCardsWrap) ovOrdersCardsWrap.classList.toggle('hidden', ovViewMode !== 'card');
    if (ovDepositsListWrap) ovDepositsListWrap.classList.toggle('hidden', ovViewMode !== 'list');
    if (ovDepositsCardsWrap) ovDepositsCardsWrap.classList.toggle('hidden', ovViewMode !== 'card');

    ovTabButtons.forEach(btn => btn.addEventListener('click', () => {
        if (btn.dataset.tab !== ovActiveTab) switchOvTab(btn.dataset.tab);
    }));
    if (ovDepositSearch) {
        let depositTimeout;
        ovDepositSearch.addEventListener('input', () => {
            clearTimeout(depositTimeout);
            depositTimeout = setTimeout(loadOvDeposits, 500);
        });
    }
    if (ovDepositStatus) ovDepositStatus.addEventListener('change', loadOvDeposits);
    if (ovDepositBranch) ovDepositBranch.addEventListener('change', loadOvDeposits);

    // ตัวกรองใน drawer ยิงทันทีที่เปลี่ยนค่า ไม่มีปุ่ม "ตกลง"
    // (ต่างจากแบบแปลน #stock ใน DESIGN.md ข้อ 11.8 ที่รอกดยืนยัน — หน้านี้ตั้งใจให้ต่าง)
    // พาเนลไม่ปิดเองหลังเลือก เพื่อให้ปรับหลายตัวต่อกันได้โดยเห็นผลหลังพาเนลไปเรื่อยๆ
    if (btnOvFilter) btnOvFilter.addEventListener('click', openOvFilterPanel);
    if (btnOvFilterClose) btnOvFilterClose.addEventListener('click', closeOvFilterPanel);
    [ovStartDate, ovEndDate, ovEmployee, ovPaymentType].forEach(el => {
        if (el) el.addEventListener('change', () => loadOrderVerifications());
    });
    if (ovFilterPanel) {
        ovFilterPanel.addEventListener('click', (e) => {
            if (e.target === ovFilterPanel) closeOvFilterPanel();
        });
    }

    // แถว/การ์ดถูกสร้างใหม่ทุกครั้งที่โหลด จึงดักที่กล่องครอบครั้งเดียวแทนการผูกทีละปุ่ม
    const onOrderRowClick = (e) => {
        const statusBtn = e.target.closest('[data-status-toggle]');
        if (statusBtn) {
            e.stopPropagation();
            const id = statusBtn.dataset.statusToggle;
            if (ovMenuTargetId === id) closeStatusMenu();
            else openStatusMenu(statusBtn, id);
            return;
        }

        const printBtn = e.target.closest('[data-print]');
        if (printBtn) {
            printOrderReceipt(printBtn.dataset.print);
            return;
        }

        const editBtn = e.target.closest('[data-edit]');
        if (editBtn) {
            const row = ovCache.find(r => String(r._id) === String(editBtn.dataset.edit));
            if (row) {
                populateOrderDetail(row);
                enterOrderEditMode({ direct: true }); // สลับเป็นหน้าแก้ไขก่อนเปิด ไม่ให้เห็นหน้ารายละเอียดแวบขึ้นมา
                openOrderDetailModal();
            }
            return;
        }

        const detailBtn = e.target.closest('[data-detail]');
        if (detailBtn) {
            const row = ovCache.find(r => String(r._id) === String(detailBtn.dataset.detail));
            if (row) {
                populateOrderDetail(row);
                openOrderDetailModal();
            }
        }
    };

    if (ovTableBody) ovTableBody.addEventListener('click', onOrderRowClick);
    if (ovOrdersCardsWrap) ovOrdersCardsWrap.addEventListener('click', onOrderRowClick);

    if (ovStatusMenu) {
        ovStatusMenu.addEventListener('click', (e) => {
            const btn = e.target.closest('[data-status]');
            if (!btn || !ovMenuTargetId) return;
            const targetId = ovMenuTargetId;
            closeStatusMenu();
            updatePaymentStatus(targetId, btn.dataset.status);
        });
    }

    // ปิดเมนูเมื่อคลิกที่อื่น / เลื่อนจอ / กด Esc
    document.addEventListener('click', (e) => {
        if (!ovStatusMenu || ovStatusMenu.classList.contains('hidden')) return;
        if (e.target.closest('#order-verification-status-menu')) return;
        if (e.target.closest('[data-status-toggle]')) return;
        closeStatusMenu();
    });
    window.addEventListener('scroll', closeStatusMenu, true);
    document.addEventListener('keydown', (e) => {
        if (e.key !== 'Escape') return;
        closeStatusMenu();
        if (ovDetailModal && !ovDetailModal.classList.contains('pointer-events-none')) closeOrderDetailModal();
        if (ovFilterPanel && !ovFilterPanel.classList.contains('pointer-events-none')) closeOvFilterPanel();
    });

    if (btnOvDetailClose) btnOvDetailClose.addEventListener('click', closeOrderDetailModal);
    if (ovDetailModal) {
        ovDetailModal.addEventListener('click', (e) => {
            if (e.target === ovDetailModal) closeOrderDetailModal();
        });
    }
    // โหมดแก้ไขบิล: ปุ่มบันทึกส่งการแก้ทั้งใบ / ปุ่มยกเลิกกลับไปหน้ารายละเอียด
    if (btnOvDetailSave) btnOvDetailSave.addEventListener('click', () => (ovEditMode ? saveFullOrderEdit() : saveOrderDetail()));
    if (btnOvDetailCancel) btnOvDetailCancel.addEventListener('click', () => (ovEditMode && !ovEditDirect ? ovSetEditMode(false) : closeOrderDetailModal()));

    // ==========================================
    // รายงานสรุปผลการดำเนินงาน (รายงานรายละเอียดการขาย)
    // ==========================================
    // ดึงจาก /order-verifications ตัวเดียวกับตาราง แต่ใช้เงื่อนไขของโมดัลเอง (สาขา/ช่วงวันที่) ไม่ผูกกับตัวกรองของหน้า
    // ตัวเลขทุกช่องมาจากข้อมูลบิลตรงๆ: รวมเงิน = จำนวน x ราคา, ต้นทุน = ต้นทุนต่อชิ้น x จำนวน, กำไร = รวมเงิน - ต้นทุน
    // ส่วนลดเป็นระดับบิล (discount_amount จากเซิร์ฟเวอร์) ไม่มีแยกรายรายการ จึงกระจายลงสินค้าตามสัดส่วนราคา
    // เศษสตางค์ตกที่รายการสุดท้ายที่ไม่ใช่ของแถม เพื่อให้ผลรวมส่วนลดทุกแถวเท่ากับส่วนลดของบิลพอดี
    // กำไร = สุทธิ (รวมเงิน - ส่วนลด) - ต้นทุน
    let ovReportLines = [];
    let ovReportAllLines = []; // ทุกบิลก่อนกรองรูปแบบชำระ (ตารางสรุปการชำระเงินใช้ ovReportLines ที่กรองแล้ว)
    let ovReportMeta = { branchText: '-- ทุกสาขา --', paymentText: 'ทุกช่องทาง', dateText: 'ข้อมูลทั้งหมด' };
    let ovReportPage = 1; // หน้าที่โชว์ในพรีวิว (1 = รายละเอียดการขาย, 2 = สรุปการชำระเงิน) — ตอนพิมพ์ออกครบทั้งสองหน้า
    let ovReportSeq = 0; // กันผลของคำขอเก่าทับผลใหม่เวลาเปลี่ยนเงื่อนไขรัวๆ

    // CSS เดียวกันทั้งพรีวิวในโมดัลและหน้าต่างพิมพ์ — ผูกกับ .ovr เพื่อไม่ไปชนสไตล์ของหน้า
    const OV_REPORT_CSS = `
        .ovr { background: #fff; color: #000; padding: 20px 24px; font-family: 'Sarabun', 'Prompt', 'Outfit', -apple-system, BlinkMacSystemFont, sans-serif; }
        .ovr h2 { margin: 0 0 4px; font-size: 22px; font-weight: 700; }
        .ovr h3 { margin: 18px 0 6px; font-size: 15px; font-weight: 700; }
        .ovr .ovr-pay { margin-top: 28px; }
        @media print { .ovr .ovr-pay { page-break-before: always; margin-top: 0; } }
        /* พรีวิว: แสดงทีละหน้า (ตอนพิมพ์ไม่มี class show-p* จึงออกครบทั้งสองหน้า) */
        .ovr.show-p1 .ovr-pay { display: none; }
        .ovr.show-p2 .ovr-p1 { display: none; }
        .ovr.show-p2 .ovr-pay { margin-top: 0; }
        .ovr .ovr-sub { margin: 0 0 14px; font-size: 13px; color: #444; }
        .ovr table { width: 100%; border-collapse: collapse; font-size: 12px; }
        .ovr th, .ovr td { border: 1px solid #000; padding: 5px 7px; vertical-align: middle; }
        .ovr th { text-align: left; font-weight: 700; background: #fff; }
        .ovr td.c { text-align: center; }
        .ovr td.n, .ovr th.n { text-align: right; white-space: nowrap; }
        .ovr td.nw { white-space: nowrap; }
        .ovr tr.grp td { font-weight: 700; }
        .ovr tr.tot td { font-weight: 700; }
        .ovr .ovr-empty { padding: 28px; text-align: center; color: #555; }
        @media print { .ovr { padding: 0; } .ovr tr { page-break-inside: avoid; } }
    `;

    const ovMoney = (n) => (Number(n) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const ovMoneyOrBlank = (n) => (n === null || n === undefined ? '' : ovMoney(n)); // ยอดชำระลงแถวแรกของบิลเท่านั้น
    const ovQty = (n) => (Number(n) || 0).toLocaleString('en-US', { maximumFractionDigits: 0 });

    // นิยามคอลัมน์ของรายงาน — พรีวิว พิมพ์ และ Excel ใช้ชุดเดียวกัน จึงตรงกันเสมอ
    //   key = ชื่อฟิลด์ใน line, cls = class ของ <td>, num = ตัวเลข (ชิดขวา), fmt = ตัวจัดรูปแบบตอนแสดง,
    //   sum = แสดงผลรวมท้ายตาราง, wch = ความกว้างคอลัมน์ใน Excel
    const OV_REPORT_COLS = [
        { key: 'receipt', label: 'เลขที่', wch: 26 },
        { key: 'date', label: 'วันที่', cls: 'c nw', wch: 12 },
        { key: 'doc', label: 'เอกสาร', wch: 26 },
        { key: 'customer', label: 'ลูกค้า', wch: 24 },
        { key: 'phone', label: 'โทร', cls: 'nw', wch: 14 },
        { key: 'payment', label: 'วิธีการชำระ', cls: 'c', wch: 14 },
        { key: 'paid', label: 'จำนวนเงินที่ชำระ', num: true, fmt: ovMoneyOrBlank, sum: true, wch: 16 },
        { key: 'code', label: 'รหัสสินค้า/บริการ', cls: 'nw', wch: 20 },
        { key: 'name', label: 'ชื่อสินค้า/บริการ', wch: 34 },
        { key: 'qty', label: 'จำนวน', num: true, fmt: ovQty, sum: true, wch: 8 },
        { key: 'price', label: 'ราคา', num: true, fmt: ovMoney, wch: 12 },
        { key: 'discount', label: 'ส่วนลด', num: true, fmt: ovMoney, sum: true, wch: 10 },
        { key: 'total', label: 'รวมเงิน', num: true, fmt: ovMoney, sum: true, wch: 14 },
        { key: 'cost', label: 'ต้นทุน', num: true, fmt: ovMoney, sum: true, wch: 14 },
        { key: 'profit', label: 'กำไร/ขาดทุน', num: true, fmt: ovMoney, sum: true, wch: 14 },
        { key: 'net', label: 'สุทธิ', num: true, fmt: ovMoney, sum: true, wch: 14 }
    ];
    // คอลัมน์ที่ผู้ใช้เลือกแสดง/ส่งออก — จำไว้ในเครื่อง (ค่าเริ่มต้น = ทุกคอลัมน์)
    const OV_REPORT_COLS_STORAGE = 'order_verification_report_cols_v2';
    const ovLoadReportCols = () => {
        try {
            const saved = JSON.parse(localStorage.getItem(OV_REPORT_COLS_STORAGE));
            if (Array.isArray(saved)) {
                const keys = new Set(OV_REPORT_COLS.filter(c => saved.includes(c.key)).map(c => c.key));
                if (keys.size > 0) return keys;
            }
        } catch (err) { /* ค่าที่เก็บไว้เสีย → ใช้ค่าเริ่มต้น */ }
        return new Set(OV_REPORT_COLS.map(c => c.key));
    };
    let ovReportSelectedCols = ovLoadReportCols();
    const ovVisibleCols = () => OV_REPORT_COLS.filter(c => ovReportSelectedCols.has(c.key));

    // วันที่แบบ YYYY-MM-DD ตามเวลาท้องถิ่น (รูปแบบเดียวกับต้นแบบรายงาน)
    const ovIsoDate = (value) => {
        const d = new Date(value);
        if (Number.isNaN(d.getTime())) return '-';
        const pad = (x) => String(x).padStart(2, '0');
        return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    };

    const ovReportPaymentText = (row) => {
        if (row.is_financing) return ovSaleTypeText(row);
        const cash = Number(row.cash_amount) || 0;
        const transfer = Number(row.transfer_amount) || 0;
        if (cash > 0 && transfer > 0) return 'เงินสด + เงินโอน';
        return transfer > 0 ? 'โอนเงิน' : 'เงินสด';
    };

    // รายการชำระเงินของบิล แยกตามวิธี: cash | transfer | finance (บิลแบ่งจ่ายได้หลายวิธี)
    //   บิลผ่อน: เงินสด/โอน = เงินรับตอนออกบิล (ดาวน์+ค่าธรรมเนียม), ไฟแนนซ์ = ยอดจัดที่ไฟแนนซ์จ่ายแทน
    const OV_PAY_NAMES = { cash: 'เงินสด', finance: 'ไฟแนนซ์', transfer: 'เงินโอน' };
    const ovReportPaymentEntries = (row) => {
        const entries = [];
        const cash = Number(row.cash_amount) || 0;
        const transfer = Number(row.transfer_amount) || 0;
        if (cash > 0) entries.push({ method: 'cash', amount: cash });
        if (transfer > 0) entries.push({ method: 'transfer', amount: transfer });
        if (row.is_financing) {
            const credit = Number(row.finance && row.finance.hire_purchase) || 0;
            if (credit > 0) entries.push({ method: 'finance', amount: credit }); // ไม่มียอดจัด = ไม่ขึ้นตารางไฟแนนซ์ด้วยยอด 0
        } else if (entries.length === 0) {
            entries.push({ method: 'cash', amount: Number(row.total_amount) || 0 });
        }
        return entries;
    };

    // แตกบิลเป็นแถวรายการสินค้า — ข้ามบิลที่ยกเลิกแล้วเพราะไม่ใช่ยอดขายจริง
    const ovBuildReportLines = (orders) => {
        const lines = [];
        orders.forEach(row => {
            if (row.status === 'ยกเลิกแล้ว') return;
            const items = row.items || [];
            const entries = ovReportPaymentEntries(row);
            const billDiscount = Number(row.discount_amount) || 0;
            const billSubtotal = items.reduce((sum, it) => sum + (it.is_gift ? 0 : (Number(it.quantity) || 0) * (Number(it.price) || 0)), 0);
            let lastPayableIdx = -1;
            items.forEach((it, i) => { if (!it.is_gift) lastPayableIdx = i; });
            let allocated = 0;
            items.forEach((it, idx) => {
                const qty = Number(it.quantity) || 0;
                const price = Number(it.price) || 0;
                const total = qty * price;
                let discount = 0;
                if (!it.is_gift && billDiscount > 0 && billSubtotal > 0) {
                    discount = idx === lastPayableIdx
                        ? Math.round((billDiscount - allocated) * 100) / 100
                        : Math.round(billDiscount * total / billSubtotal * 100) / 100;
                    allocated += discount;
                }
                const cost = (Number(it.cost_price) || 0) * qty;
                lines.push({
                    receipt: row.receipt_number || '-',
                    date: ovIsoDate(row.created_at),
                    doc: row.receipt_number || '-',
                    customer: row.customer_name || '-',
                    phone: row.customer_phone || '-',
                    payment: ovReportPaymentText(row),
                    financeText: row.finance_company_name ? `${OV_PAY_NAMES.finance} (${row.finance_company_name})` : OV_PAY_NAMES.finance,
                    code: it.imei_sold || it.product_code || '-',
                    name: it.product_name || '-',
                    qty, price, discount, total, cost,
                    entries,
                    // ค่าคอมระดับบิล (เฉพาะบิลไฟแนนซ์) ใส่แถวแรกของบิลเท่านั้น กันนับซ้ำ — ใช้ในตารางค่าคอมของหน้าสรุปการชำระเงิน
                    commission: idx === 0 && row.is_financing ? (Number(row.finance && row.finance.commission) || 0) : null,
                    commissionRate: idx === 0 && row.is_financing ? (Number(row.finance && row.finance.commission_rate) || 0) : null,
                    // ยอดชำระระดับบิล ใส่แถวแรกของบิลเท่านั้น กันนับซ้ำ
                    paid: idx === 0 ? entries.reduce((x, e) => x + e.amount, 0) : null,
                    profit: total - discount - cost,
                    net: total - discount
                });
            });
        });
        return lines;
    };

    // ตารางสรุปการชำระเงิน: เงินสด / ไฟแนนซ์ / เงินโอน — คอลัมน์และตัวเลือกคอลัมน์ชุดเดียวกับตารางรายละเอียด
    //   ตารางรายวิธีแสดงเฉพาะยอดของวิธีนั้น (บิลแบ่งจ่ายขึ้นทั้งสองตาราง ยอดชำระแยกตามวิธี)
    const OV_PAY_TABLES = [
        { method: 'cash', title: 'ตารางเงินสด' },
        { method: 'finance', title: 'ตารางไฟแนนซ์' },
        { method: 'transfer', title: 'ตารางเงินโอน' }
    ];
    const ovPayTableLines = (method) => {
        // ใช้ชุดที่กรองช่องทางชำระเงินแล้ว (ovReportLines) ให้ตัวเลขตรงกับตัวกรองที่หัวรายงานบอก
        return ovReportLines.filter(l => l.entries.some(e => e.method === method)).map(l => {
            const e = l.entries.find(x => x.method === method);
            // บิลแบ่งจ่ายหลายวิธีขึ้นหลายตาราง: ถ้าใส่ยอดเต็มทุกตาราง ผลรวมของสามตารางจะเกินยอดขายจริง
            // จึงแบ่งยอดเงินของบรรทัดตามสัดส่วนที่ชำระด้วยวิธีนี้ (บิลวิธีเดียวไม่ถูกแตะ) ผลรวมทุกตารางจึงเท่ากับยอดจริง
            const paidAll = l.entries.reduce((x, en) => x + en.amount, 0);
            const share = l.entries.length > 1 && paidAll > 0 ? e.amount / paidAll : 1;
            const part = (v) => Math.round(v * share * 100) / 100;
            return {
                ...l,
                ...(share === 1 ? {} : { discount: part(l.discount), total: part(l.total), cost: part(l.cost), profit: part(l.profit), net: part(l.net) }),
                payment: method === 'finance' ? l.financeText : OV_PAY_NAMES[method],
                paid: l.paid === null ? null : e.amount
            };
        });
    };

    const ovTableHtml = (lines, cols) => {
        const t = ovReportTotals(lines);
        const rows = lines.map(l => `
            <tr>${cols.map(c => `<td${c.num ? ' class="n"' : (c.cls ? ` class="${c.cls}"` : '')}>${c.num ? c.fmt(l[c.key]) : ovEsc(l[c.key])}</td>`).join('')}</tr>`).join('');
        const headCells = cols.map(c => `<th class="${c.num ? 'n' : ''}">${escHtml(c.label)}</th>`).join('');
        // ผลรวมท้ายตาราง: ใส่เฉพาะคอลัมน์ที่เป็นยอดรวมได้ และเลือกแสดงอยู่
        const totalCells = cols.map(c => c.sum ? `<td class="n">${c.fmt(t[c.key])}</td>` : '<td></td>').join('');
        return `<table>
                <thead><tr>${headCells}</tr></thead>
                <tbody>
                    <tr class="grp"><td colspan="${cols.length}">(${lines.length} items)</td></tr>
                    ${rows}
                    <tr class="tot">${totalCells}</tr>
                </tbody>
            </table>`;
    };

    // หน้าสรุปการชำระเงินไม่แสดงคอลัมน์รายการสินค้าและตัวเลขกำไร — เหลือเฉพาะข้อมูลบิลกับยอดที่ชำระ
    const OV_PAY_HIDDEN_COLS = new Set(['code', 'name', 'qty', 'price', 'discount', 'total', 'cost', 'profit', 'net']);
    const OV_PAY_TOTAL_COL = { key: 'payTotal', label: 'รวม (ชำระ + ค่าคอม)', num: true, fmt: ovMoneyOrBlank, sum: true };
    const OV_COMMISSION_COL = { key: 'commission', label: 'ค่าคอม', num: true, fmt: ovMoneyOrBlank, sum: true };
    const ovPaymentTablesHtml = (allCols) => {
        if (ovReportLines.length === 0) return '';
        const cols = allCols.filter(c => !OV_PAY_HIDDEN_COLS.has(c.key));
        if (cols.length === 0) return '';
        const tables = OV_PAY_TABLES.map(t => {
            const lines = ovPayTableLines(t.method);
            // หน้านี้ไม่มีคอลัมน์สินค้า จึงแสดงบิลละหนึ่งแถว (แถวที่ไม่มียอดชำระคือรายการสินค้าตัวที่ 2 ขึ้นไปของบิลเดียวกัน)
            const billLines = lines.filter(l => l.paid !== null).map(l => ({ ...l, payTotal: (l.paid || 0) + (l.commission || 0) }));
            // ตารางไฟแนนซ์มีคอลัมน์ค่าคอมต่อท้าย (ยอดเดียวกับที่ไฟแนนซ์จ่าย)
            const tCols = t.method === 'finance' ? [...cols, OV_COMMISSION_COL, OV_PAY_TOTAL_COL] : cols;
            return `<h3>${escHtml(t.title)}</h3>` + (billLines.length === 0 ? '<div class="ovr-empty">ไม่มีรายการ</div>' : ovTableHtml(billLines, tCols));
        }).join('');
        return `<div class="ovr-pay"><h2>สรุปการชำระเงิน</h2>${tables}</div>`;
    };

    const ovReportTotals = (lines) => lines.reduce((t, l) => {
        t.qty += l.qty; t.discount += l.discount; t.total += l.total;
        t.cost += l.cost; t.profit += l.profit; t.net += l.net; t.paid += l.paid || 0; t.commission += l.commission || 0; t.payTotal += l.payTotal || 0;
        return t;
    }, { qty: 0, discount: 0, total: 0, cost: 0, profit: 0, net: 0, paid: 0, commission: 0, payTotal: 0 });

    const ovReportSubtitle = () => `สาขา: ${ovReportMeta.branchText} | ช่องทางชำระเงิน: ${ovReportMeta.paymentText} | ${ovReportMeta.dateText}`;

    const ovReportBodyHtml = () => {
        const head = `<h2>รายงานรายละเอียดการขาย</h2><p class="ovr-sub">${ovEsc(ovReportSubtitle())}</p>`;
        if (ovReportLines.length === 0) {
            return `${head}<div class="ovr-empty">ไม่พบข้อมูลการขายตามเงื่อนไขที่เลือก</div>`;
        }
        const cols = ovVisibleCols();
        if (cols.length === 0) {
            return `${head}<div class="ovr-empty">กรุณาเลือกอย่างน้อย 1 คอลัมน์</div>`;
        }
        return `<div class="ovr-p1">${head}
            ${ovTableHtml(ovReportLines, cols)}</div>
            ${ovPaymentTablesHtml(cols)}`;
    };

    const ovSyncReportButtons = () => {
        const empty = ovReportLines.length === 0 || ovReportSelectedCols.size === 0;
        if (btnOvReportExcel) btnOvReportExcel.disabled = empty;
        if (btnOvReportPrint) btnOvReportPrint.disabled = empty;
    };

    // กล่องเลือกคอลัมน์ — เปลี่ยนแล้วพรีวิว/พิมพ์/Excel เปลี่ยนตามทันที (ไม่ต้องโหลดข้อมูลใหม่)
    const renderOvReportColPicker = () => {
        if (!ovReportColsBox) return;
        const boxes = OV_REPORT_COLS.map(c => `
            <label class="flex items-center gap-2 cursor-pointer">
                <input type="checkbox" data-col="${c.key}" style="accent-color:#FFE169"${ovReportSelectedCols.has(c.key) ? ' checked' : ''}>
                <span>${escHtml(c.label)}</span>
            </label>`).join('');
        ovReportColsBox.innerHTML = `
            <span class="font-bold flex items-center gap-2"><i class="fa-solid fa-filter"></i> คอลัมน์ที่จะแสดงและส่งออก:</span>
            ${boxes}
            <button type="button" data-col-all="1" class="font-semibold underline cursor-pointer">เลือกทั้งหมด</button>`;
    };

    const ovSetReportCols = (keys) => {
        ovReportSelectedCols = new Set(keys);
        try {
            localStorage.setItem(OV_REPORT_COLS_STORAGE, JSON.stringify([...ovReportSelectedCols]));
        } catch (err) { /* เก็บค่าไม่ได้ (private window / ปิดการเก็บข้อมูล) → ใช้ได้ในหน้านี้ แค่ไม่จำข้ามครั้ง */ }
        renderOvReportColPicker();
        renderOvReportPreview();
    };

    const renderOvReportPreview = () => {
        if (!ovReportPreview) return;
        const hasData = ovReportLines.length > 0 && ovReportSelectedCols.size > 0;
        const tab = (n, label) => `<button type="button" data-ovr-page="${n}" class="px-4 py-2 rounded-xl text-sm font-semibold cursor-pointer ${ovReportPage === n ? 'bg-primary text-on-primary' : 'bg-field text-ink'}">${label}</button>`;
        ovReportPreview.innerHTML = `<style>${OV_REPORT_CSS}</style>
            ${hasData ? `<div class="flex gap-2 mb-3">${tab(1, 'หน้า 1 รายงานรายละเอียดการขาย')}${tab(2, 'หน้า 2 สรุปการชำระเงิน')}</div>` : ''}
            <div class="ovr${hasData ? ` show-p${ovReportPage}` : ''}">${ovReportBodyHtml()}</div>`;
        ovReportPreview.querySelectorAll('[data-ovr-page]').forEach(b => b.addEventListener('click', () => {
            ovReportPage = Number(b.dataset.ovrPage);
            renderOvReportPreview();
        }));
        ovSyncReportButtons();
    };

    async function loadOvReport() {
        if (!ovReportPreview) return;
        const seq = ++ovReportSeq;
        ovReportLines = [];
        ovReportAllLines = [];
        ovSyncReportButtons();
        ovReportPreview.innerHTML = `<style>${OV_REPORT_CSS}</style><div class="ovr"><div class="ovr-empty"><i class="fa-solid fa-circle-notch fa-spin"></i> กำลังโหลดข้อมูลรายงาน...</div></div>`;

        const branchId = ovReportBranch ? ovReportBranch.value : '';
        const start = ovReportStart ? ovReportStart.value : '';
        const end = ovReportEnd ? ovReportEnd.value : '';
        const paymentFilter = ovReportPayment ? ovReportPayment.value : '';
        ovReportMeta = {
            branchText: branchId && ovReportBranch.options[ovReportBranch.selectedIndex]
                ? ovReportBranch.options[ovReportBranch.selectedIndex].text
                : '-- ทุกสาขา --',
            paymentText: paymentFilter && ovReportPayment.options[ovReportPayment.selectedIndex]
                ? ovReportPayment.options[ovReportPayment.selectedIndex].text
                : 'ทุกช่องทาง',
            dateText: start && end ? `ตั้งแต่ ${start} ถึง ${end}`
                : start ? `ตั้งแต่ ${start}`
                : end ? `ถึง ${end}`
                : 'ข้อมูลทั้งหมด'
        };

        try {
            const params = new URLSearchParams();
            if (branchId) params.append('branch_id', branchId);
            if (start) params.append('startDate', start);
            if (end) params.append('endDate', end);
            const response = await authFetch(`${API_BASE_URL}/order-verifications?${params.toString()}`);
            const result = await response.json();
            if (seq !== ovReportSeq) return;

            if (!result.success) {
                ovReportPreview.innerHTML = `<style>${OV_REPORT_CSS}</style><div class="ovr"><div class="ovr-empty" style="color:#b91c1c">${ovEsc(result.message || 'ไม่สามารถโหลดข้อมูลรายงานได้')}</div></div>`;
                return;
            }
            const orders = Array.isArray(result.data) ? result.data : [];
            ovReportAllLines = ovBuildReportLines(orders);
            // กรองช่องทางแล้ว ยอดชำระของบิลต้องนับเฉพาะวิธีที่เลือก (ไม่ใช่ทุกวิธีรวมกัน) ให้ตรงกับที่หัวรายงานบอก
            ovReportLines = paymentFilter
                ? ovReportAllLines.filter(l => l.entries.some(e => e.method === paymentFilter))
                    .map(l => ({ ...l, paid: l.paid === null ? null : l.entries.find(e => e.method === paymentFilter).amount }))
                : ovReportAllLines;
            renderOvReportPreview();
        } catch (err) {
            if (seq !== ovReportSeq) return;
            console.error('[ORDER-VERIFICATION] Error loading report:', err);
            ovReportPreview.innerHTML = `<style>${OV_REPORT_CSS}</style><div class="ovr"><div class="ovr-empty" style="color:#b91c1c">เกิดข้อผิดพลาดในการโหลดข้อมูลรายงาน</div></div>`;
        }
    }

    const openOvReportModal = () => {
        if (!ovReportModal) return;
        ovReportModal.classList.remove('opacity-0', 'pointer-events-none');
        const content = ovReportModal.querySelector('.modal-content');
        if (content) content.classList.remove('scale-95');
        loadOvReport();
    };

    const closeOvReportModal = () => {
        if (!ovReportModal) return;
        ovReportSeq++; // ทิ้งผลของคำขอที่ยังค้างอยู่
        ovReportModal.classList.add('opacity-0', 'pointer-events-none');
        const content = ovReportModal.querySelector('.modal-content');
        if (content) content.classList.add('scale-95');
    };

    // พิมพ์ผ่านหน้าต่างใหม่ — รูปแบบเดียวกับใบมัดจำใน page-deposits.js (โหลดฟอนต์ self-host จาก /vendor/fonts)
    const printOvReport = () => {
        if (ovReportLines.length === 0) return;
        const printWindow = window.open('', '_blank', 'width=1200,height=800');
        if (!printWindow) {
            showToast('เบราว์เซอร์บล็อกหน้าต่างพิมพ์ กรุณาอนุญาต pop-up แล้วลองใหม่', 'error');
            return;
        }
        printWindow.document.write(`<!DOCTYPE html>
            <html>
            <head>
                <meta charset="utf-8">
                <title>รายงานรายละเอียดการขาย</title>
                <link rel="stylesheet" href="/vendor/fonts/fonts.css?v=2">
                <style>
                    @page { size: A4 landscape; margin: 10mm; }
                    body { margin: 0; }
                    ${OV_REPORT_CSS}
                </style>
            </head>
            <body>
                <div class="ovr">${ovReportBodyHtml()}</div>
                <script>
                    window.onload = function () {
                        setTimeout(function () { window.print(); }, 300);
                    };
                <\/script>
            </body>
            </html>`);
        printWindow.document.close();
    };

    async function exportOvReportExcel() {
        if (ovReportLines.length === 0) return;
        try {
            await window.ensureXlsxLoaded();
            const cols = ovVisibleCols();
            if (cols.length === 0) {
                showToast('กรุณาเลือกอย่างน้อย 1 คอลัมน์ก่อนส่งออก', 'error');
                return;
            }
            const t = ovReportTotals(ovReportLines);
            const aoa = [
                ['รายงานรายละเอียดการขาย'],
                [ovReportSubtitle()],
                [],
                cols.map(c => c.label),
                [`(${ovReportLines.length} items)`],
                ...ovReportLines.map(l => cols.map(c => l[c.key])),
                cols.map(c => c.sum ? t[c.key] : '')
            ];
            const ws = XLSX.utils.aoa_to_sheet(aoa);
            ws['!cols'] = cols.map(c => ({ wch: c.wch }));
            const wb = XLSX.utils.book_new();
            XLSX.utils.book_append_sheet(wb, ws, 'รายงานการขาย');
            OV_PAY_TABLES.forEach(t => {
                const lines = ovPayTableLines(t.method);
                const tt = ovReportTotals(lines);
                const sheet = XLSX.utils.aoa_to_sheet([
                    [t.title],
                    cols.map(c => c.label),
                    ...lines.map(l => cols.map(c => l[c.key])),
                    cols.map(c => c.sum ? tt[c.key] : '')
                ]);
                sheet['!cols'] = cols.map(c => ({ wch: c.wch }));
                XLSX.utils.book_append_sheet(wb, sheet, OV_PAY_NAMES[t.method]);
            });
            XLSX.writeFile(wb, `รายงานรายละเอียดการขาย_${ovIsoDate(new Date()).replace(/-/g, '')}.xlsx`);
        } catch (err) {
            console.error('[ORDER-VERIFICATION] Error exporting report:', err);
            showToast('ไม่สามารถส่งออกไฟล์ Excel ได้', 'error');
        }
    }

    if (btnOvReportOpen) btnOvReportOpen.addEventListener('click', openOvReportModal);
    if (btnOvReportClose) btnOvReportClose.addEventListener('click', closeOvReportModal);
    if (btnOvReportCancel) btnOvReportCancel.addEventListener('click', closeOvReportModal);
    if (btnOvReportPrint) btnOvReportPrint.addEventListener('click', printOvReport);
    if (btnOvReportExcel) btnOvReportExcel.addEventListener('click', exportOvReportExcel);
    [ovReportBranch, ovReportPayment, ovReportStart, ovReportEnd].forEach(el => {
        if (el) el.addEventListener('change', loadOvReport);
    });
    if (ovReportColsBox) {
        renderOvReportColPicker();
        ovReportColsBox.addEventListener('change', (e) => {
            if (!e.target.dataset || !e.target.dataset.col) return;
            ovSetReportCols(OV_REPORT_COLS.filter(c => {
                const box = ovReportColsBox.querySelector(`input[data-col="${c.key}"]`);
                return box && box.checked;
            }).map(c => c.key));
        });
        ovReportColsBox.addEventListener('click', (e) => {
            if (e.target.closest('[data-col-all]')) ovSetReportCols(OV_REPORT_COLS.map(c => c.key));
        });
    }
    if (ovReportModal) {
        ovReportModal.addEventListener('click', (e) => {
            if (e.target === ovReportModal) closeOvReportModal();
        });
    }
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && ovReportModal && !ovReportModal.classList.contains('pointer-events-none')) closeOvReportModal();
    });

    // เรียกจาก switchView ตอนเข้าหน้า — โหลดตัวเลือกของตัวกรองให้พร้อมก่อนดึงรายการ
    async function initOrderVerification() {
        // เข้าหน้าใหม่ทุกครั้งเริ่มที่แท็บออเดอร์เสมอ และล้างสถานะโหลดของแท็บมัดจำ
        // เพื่อไม่ให้เห็นข้อมูลค้างจากรอบก่อน
        ovDepositsLoaded = false;
        switchOvTab('orders');
        await Promise.all([
            loadBranchesForOrderVerification(),
            loadEmployeesForOrderVerification(),
            renderProductTypePills()
        ]);
        await loadOrderVerifications();
    }
    window.initOrderVerification = initOrderVerification;
})();
