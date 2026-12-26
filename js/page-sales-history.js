// Sales History + Daily Summary + Transaction Detail Modal (ประวัติการขาย + สรุปยอดขายรายวัน + โมดัลรายละเอียดรายการขาย)
// แยกออกมาจาก script.js — โหลดแบบ dynamic เฉพาะตอนเปิดหน้า "ประวัติการขาย", "สรุปยอดขายรายวัน" หรือ "เช็คประกัน" ครั้งแรกเท่านั้น
// (หน้าเช็คประกันก็ต้องพึ่งโมดัลนี้ผ่าน window.viewTransactionDetails ด้วย เพราะกดดูใบเสร็จจากหน้านั้นได้)
// พึ่งพา window.authFetch, window.showToast, window.showPrompt, window.openCheckoutSuccessModal,
// window.ensureMasterDataLoaded, window.fetchProducts, API_BASE_URL (global จาก script.js)
(function () {
    // สีถูกใส่ลงในสตริง SVG ตอนสร้าง จึงตามธีมเองไม่ได้ ต้องอ่านโทเคนตอนวาด
    const shThemeColor = (name, fallback) => {
        const v = getComputedStyle(document.documentElement).getPropertyValue("--color-" + name).trim();
        return v || fallback;
    };
    // DOM elements ที่หน้านี้ใช้ (ดึงเองแยกจาก core เพราะ const เดิมอยู่คนละไฟล์กันแล้ว)
    const salesHistorySearch = document.getElementById('sales-history-search');
    const salesHistoryDate = document.getElementById('sales-history-date');
    const salesHistoryBranch = document.getElementById('sales-history-branch');
    const salesHistoryTableBody = document.getElementById('sales-history-table-body');

    // แถบชิปตัวกรอง + ตัวนับผลลัพธ์ + พาเนลกรองละเอียด (DESIGN.md ข้อ 11.5 / 11.8)
    const salesHistoryActiveFilters = document.getElementById('sales-history-active-filters');
    const salesHistoryResultCount = document.getElementById('sales-history-result-count');
    const salesHistoryFilterPanel = document.getElementById('sales-history-filter-panel');
    const salesHistoryFilterPanelContent = document.getElementById('sales-history-filter-panel-content');
    const btnSalesHistoryFilter = document.getElementById('btn-sales-history-filter');
    const btnSalesHistoryFilterText = document.getElementById('btn-sales-history-filter-text');
    const btnSalesHistoryFilterClose = document.getElementById('btn-sales-history-filter-close');
    const btnSalesHistoryFilterApply = document.getElementById('btn-sales-history-filter-apply');
    const btnSalesHistoryFilterReset = document.getElementById('btn-sales-history-filter-reset');

    // สลับมุมมอง List/Card (เดินตามรูปแบบเดียวกับหน้าการมัดจำ/#transactions) — จำโหมดไว้ข้ามการเข้าหน้า
    const salesHistoryViewListBtn = document.getElementById('sales-history-view-list');
    const salesHistoryViewCardBtn = document.getElementById('sales-history-view-card');
    const salesHistoryViewListWrap = document.getElementById('sales-history-view-list-wrap');
    const salesHistoryViewCardsWrap = document.getElementById('sales-history-view-cards');
    let salesHistoryViewMode = localStorage.getItem('sales_history_view_mode') === 'card' ? 'card' : 'list';
    // แคชผลลัพธ์ล่าสุด — สลับมุมมองแล้ว render ซ้ำจากแคชได้เลย ไม่ต้องยิง API ซ้ำ
    let salesHistoryCache = [];

    // ตัวกรองที่ย้ายเข้าไปอยู่ในพาเนลละเอียด
    const salesHistoryEmployee = document.getElementById('sales-history-employee');
    const salesHistoryPaymentType = document.getElementById('sales-history-payment-type');
    const salesHistoryStatus = document.getElementById('sales-history-status');
    const salesHistoryStartDate = document.getElementById('sales-history-start-date');
    const salesHistoryEndDate = document.getElementById('sales-history-end-date');

    const SALES_HISTORY_COLS = 7;
    const transactionDetailModal = document.getElementById('modal-transaction-details');
    const closeTransactionDetailBtn = document.getElementById('close-transaction-detail-btn');
    const transactionDetailReceipt = document.getElementById('transaction-detail-receipt');
    const transactionDetailBranch = document.getElementById('transaction-detail-branch');
    const transactionDetailEmployee = document.getElementById('transaction-detail-employee');
    const transactionDetailDate = document.getElementById('transaction-detail-date');
    const transactionDetailPayment = document.getElementById('transaction-detail-payment');
    const transactionDetailDownpaymentSection = document.getElementById('transaction-detail-downpayment-section');
    const transactionDetailDownpayment = document.getElementById('transaction-detail-downpayment');
    const transactionDetailBalance = document.getElementById('transaction-detail-balance');
    const transactionDetailItems = document.getElementById('transaction-detail-items');
    const transactionDetailTotal = document.getElementById('transaction-detail-total');
    const transactionDetailMember = document.getElementById('transaction-detail-member');
    const transactionDetailPaymentBreakdown = document.getElementById('transaction-detail-payment-breakdown');
    const transactionDetailFinanceInfo = document.getElementById('transaction-detail-finance-info');
    const transactionDetailFinanceCompany = document.getElementById('transaction-detail-finance-company');
    const btnReprintReceipt = document.getElementById('btn-reprint-receipt');
    const btnCancelTransaction = document.getElementById('btn-cancel-transaction');
    const transactionCancelledAlert = document.getElementById('transaction-cancelled-alert');
    const transactionCancelledReason = document.getElementById('transaction-cancelled-reason');
    const transactionCancelledBy = document.getElementById('transaction-cancelled-by');
    const transactionCancelledAt = document.getElementById('transaction-cancelled-at');

    // ==========================================
    // Sales History (ประวัติการขาย)
    // ==========================================

    let currentTransaction = null;

    const loadSalesHistory = async () => {
        // ชิปต้องอัปเดตทันทีที่ผู้ใช้เปลี่ยนตัวกรอง ไม่ต้องรอ API ตอบ
        renderSalesHistoryChips();
        if (salesHistoryResultCount) salesHistoryResultCount.textContent = '';
        renderSalesHistorySkeleton();

        try {
            // Build query parameters
            const params = new URLSearchParams();
            const searchValue = salesHistorySearch ? salesHistorySearch.value.trim() : '';
            const dateValue = salesHistoryDate ? salesHistoryDate.value : '';
            const branchValue = salesHistoryBranch ? salesHistoryBranch.value : '';

            // Advanced filters
            const empEl = document.getElementById('sales-history-employee');
            const payEl = document.getElementById('sales-history-payment-type');
            const statEl = document.getElementById('sales-history-status');
            const startEl = document.getElementById('sales-history-start-date');
            const endEl = document.getElementById('sales-history-end-date');

            const employeeValue = empEl ? empEl.value : '';
            const paymentValue = payEl ? payEl.value : '';
            const statusValue = statEl ? statEl.value : '';
            const startDateValue = startEl ? startEl.value : '';
            const endDateValue = endEl ? endEl.value : '';

            if (searchValue) params.append('search', searchValue);
            if (dateValue) params.append('date', dateValue);
            if (branchValue) params.append('branch_id', branchValue);
            if (employeeValue) params.append('employee_id', employeeValue);
            if (paymentValue) params.append('payment_type', paymentValue);
            if (statusValue) params.append('status', statusValue);
            if (startDateValue) params.append('startDate', startDateValue);
            if (endDateValue) params.append('endDate', endDateValue);

            const response = await authFetch(`${API_BASE_URL}/transactions?${params.toString()}`);
            const result = await response.json();

            if (result.success) {
                salesHistoryCache = Array.isArray(result.data) ? result.data : [];
                renderSalesHistoryResults();
            } else {
                salesHistoryCache = [];
                renderSalesHistoryResults('เกิดข้อผิดพลาดในการดึงข้อมูล');
                showToast('เกิดข้อผิดพลาดในการดึงข้อมูล: ' + result.message, 'error');
            }
        } catch (error) {
            console.error('Error loading sales history:', error);
            salesHistoryCache = [];
            renderSalesHistoryResults('เกิดข้อผิดพลาดในการดึงข้อมูล');
            showToast('เกิดข้อผิดพลาดในการดึงข้อมูล', 'error');
        }
    };
    window.loadSalesHistory = loadSalesHistory;

    // Load Branches for Sales History Filter
    async function loadBranchesForSalesHistory() {
        if (!salesHistoryBranch) return;

        console.log('[SALES-HISTORY] Loading branches for filter');

        try {
            const response = await authFetch(`${API_BASE_URL}/branches`);
            const result = await response.json();

            console.log('[SALES-HISTORY] Branches API response:', result);

            if (result.success && result.data) {
                salesHistoryBranch.innerHTML = '<option value="">ทุกสาขา</option>';

                result.data.forEach(branch => {
                    const option = document.createElement('option');
                    option.value = branch._id;
                    option.textContent = branch.name;
                    salesHistoryBranch.appendChild(option);
                });
            } else {
                console.error('[SALES-HISTORY] Failed to load branches:', result.message);
            }
        } catch (err) {
            console.error('[SALES-HISTORY] Error loading branches:', err);
        }
    }
    window.loadBranchesForSalesHistory = loadBranchesForSalesHistory;

    // Load Employees for Sales History Filter
    async function loadEmployeesForSalesHistory() {
        const salesHistoryEmployee = document.getElementById('sales-history-employee');
        if (!salesHistoryEmployee) return;

        try {
            const response = await authFetch(`${API_BASE_URL}/employees`);
            const result = await response.json();

            if (result.success && result.data) {
                salesHistoryEmployee.innerHTML = '<option value="">ทุกคน</option>';

                result.data.forEach(emp => {
                    const option = document.createElement('option');
                    option.value = emp._id;
                    option.textContent = emp.name;
                    salesHistoryEmployee.appendChild(option);
                });
            } else {
                console.error('[SALES-HISTORY] Failed to load employees:', result.message);
            }
        } catch (err) {
            console.error('[SALES-HISTORY] Error loading employees:', err);
        }
    }
    window.loadEmployeesForSalesHistory = loadEmployeesForSalesHistory;

    // ==========================================
    // สรุปยอดขายรายวัน (#daily-summary)
    // ใช้ภาษาภาพชุดเดียวกับหน้าแดชบอร์ดผู้บริหาร — การ์ดตัวเลข + โดนัท + ตารางแบบข้อ 11.6
    //
    // ⚠️ ตัวเลขทุกตัวมาจาก /api/sales/daily-summary ที่คำนวณจากบิลจริงของวันนี้เท่านั้น
    //    ส่วนที่แยกตามช่องทางชำระ/รายพนักงาน คิดจาก bills ที่ API ส่งมา ไม่ได้ประมาณค่าเอง
    // ==========================================
    const dsNf = new Intl.NumberFormat('th-TH', { minimumFractionDigits: 0, maximumFractionDigits: 0 });
    const dsBaht = (n) => `฿${dsNf.format(Math.round(n || 0))}`;
    const dsNum = (n) => dsNf.format(Math.round(n || 0));
    const dsEsc = (s) => String(s == null ? '' : s)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

    // สีช่องทางชำระ — โทนเดียวกับกราฟหน้าแดชบอร์ด: ขาว = ซื้อสด · เหลือง = ไฟแนนซ์ · ที่เหลือเป็นเทา (เหลืองสีเดียว)
    const DS_GRAYS = [0.55, 0.38, 0.26];
    const dsPayColor = (label, idx = 0) => {
        if (label === 'ซื้อสด') return shThemeColor('ink', '#FFFFFF');
        if (label === 'จัดไฟแนนซ์') return shThemeColor('accent-ink', '#FFE169');
        const ink = shThemeColor('ink', '#FFFFFF');
        return `color-mix(in srgb, ${ink} ${Math.round(DS_GRAYS[idx % DS_GRAYS.length] * 100)}%, transparent)`;
    };

    // การ์ดตัวเลข — โครงเดียวกับหน้าแดชบอร์ด (ชื่อ+ไอคอนบน · ตัวเลขใหญ่ · คำอธิบาย/แคปซูลล่าง)
    const dsKpiCard = (icon, hero, label, value, extraHtml) => `
        <div class="dash-kpi-card bg-panel/40 rounded-2xl shadow-lg backdrop-blur-sm"${hero ? ' data-kpi-hero' : ''}>
            <div class="dash-kpi-top">
                <p class="dash-kpi-label">${dsEsc(label)}</p>
                <div class="dash-kpi-icon"><i class="bi ${icon}"></i></div>
            </div>
            <p class="dash-kpi-value">${value}</p>
            <div class="ds-detail">${extraHtml || ''}</div>
        </div>`;

    const dsSkelBar = (w) => `<div class="h-3.5 ${w} rounded-full bg-skeleton animate-pulse"></div>`;

    const dsRenderSkeletons = () => {
        const grid = document.getElementById('daily-kpi-grid');
        if (grid && !grid.children.length) {
            grid.innerHTML = Array.from({ length: 3 }).map(() => `
                <div class="dash-kpi-card bg-panel/40 rounded-2xl shadow-lg backdrop-blur-sm">
                    <div class="dash-kpi-top">${dsSkelBar('w-24')}<div class="dash-kpi-icon animate-pulse"></div></div>
                    <div class="space-y-3">${dsSkelBar('w-32 h-6')}${dsSkelBar('w-40')}</div>
                </div>`).join('');
        }
        [['daily-employee-tbody', 4], ['daily-summary-table-body', 6]].forEach(([id, cols]) => {
            const tb = document.getElementById(id);
            if (tb && !tb.children.length) {
                tb.innerHTML = Array.from({ length: 4 }).map(() =>
                    `<tr>${Array.from({ length: cols }).map(() =>
                        `<td class="px-6 py-4">${dsSkelBar('w-full')}</td>`).join('')}</tr>`).join('');
            }
        });
    };

    const dsStateRow = (cols, msg, cls = 'text-ink/50 italic') =>
        `<tr><td colspan="${cols}" class="px-6 py-8 text-center ${cls}">${dsEsc(msg)}</td></tr>`;

    // โหลดไม่สำเร็จ — ล้างแถวโครงร่างแล้วบอกสาเหตุ ไม่ปล่อยให้กระพริบค้าง
    const dsRenderError = (message) => {
        const msg = dsEsc(message);
        const grid = document.getElementById('daily-kpi-grid');
        if (grid) grid.innerHTML = `
            <div class="col-span-full bg-state-danger/[0.12] rounded-2xl px-5 py-4 flex items-center gap-3">
                <i class="bi bi-exclamation-circle text-state-danger"></i>
                <p class="text-sm text-state-danger font-medium">${msg}</p>
            </div>`;
        [['daily-employee-tbody', 4], ['daily-summary-table-body', 6]].forEach(([id, cols]) => {
            const tb = document.getElementById(id);
            if (tb) tb.innerHTML = `<tr><td colspan="${cols}"
                class="px-6 py-8 text-center text-ink/50 italic">${msg}</td></tr>`;
        });
        const pay = document.getElementById('daily-payment-body');
        if (pay) pay.innerHTML = `<p class="py-12 text-center text-ink/50 italic">${msg}</p>`;
        const cnt = document.getElementById('daily-bill-count');
        if (cnt) cnt.textContent = '';
    };

    // โดนัทสัดส่วน — สูตรเดียวกับการ์ดหมวดหมู่สินค้าในหน้าแดชบอร์ด
    const dsRenderPaymentMix = (bills) => {
        const host = document.getElementById('daily-payment-body');
        if (!host) return;

        if (!bills.length) {
            host.innerHTML = `<p class="py-12 text-center text-ink/50 italic">ยังไม่มีบิลขายในช่วงที่เลือก</p>`;
            return;
        }

        const byPay = new Map();
        bills.forEach(t => {
            const key = t.payment_type || t.payment_method || 'ไม่ระบุ';
            if (!byPay.has(key)) byPay.set(key, { label: key, value: 0, count: 0 });
            const r = byPay.get(key);
            r.value += t.total_amount || 0;
            r.count += 1;
        });

        let fb = 0;
        const slices = [...byPay.values()]
            .sort((a, b) => b.value - a.value)
            .map(s => ({ ...s, color: '' }));
        const total = slices.reduce((s, r) => s + r.value, 0);

        const R = 62, SW = 12, C = 2 * Math.PI * R;
        let offset = 0;
        let grayIdx = 0;
        slices.forEach(sl => { sl.color = dsPayColor(sl.label, (sl.label === 'ซื้อสด' || sl.label === 'จัดไฟแนนซ์') ? 0 : grayIdx++); });
        const arcs = total > 0 ? slices.map(s => {
            const len = (s.value / total) * C;
            const seg = `<circle cx="80" cy="80" r="${R}" fill="none" stroke="${escHtml(s.color)}"
                stroke-width="${SW}" stroke-dasharray="${len} ${C - len}"
                stroke-dashoffset="${-offset}" transform="rotate(-90 80 80)" stroke-linecap="butt" />`;
            offset += len;
            return seg;
        }).join('') : '';

        host.innerHTML = `
            <div class="dash-donut-wrap">
                <div class="dash-donut">
                    <svg width="160" height="160" viewBox="0 0 160 160" role="img"
                         aria-label="สัดส่วนยอดขายวันนี้แยกตามช่องทางชำระเงิน">
                        <circle cx="80" cy="80" r="${R}" fill="none" stroke="${shThemeColor('ink', '#FFFFFF')}"
                                stroke-opacity="0.08" stroke-width="${SW}" />
                        ${arcs}
                    </svg>
                    <div class="dash-donut-center">
                        <span class="dash-donut-value">${dsNum(total)}</span>
                        <span class="dash-donut-caption">ยอดขายรวม (บาท)</span>
                    </div>
                </div>
                <div class="dash-legend">
                    ${slices.map(s => `
                        <div class="dash-legend-row">
                            <span class="dash-dot" style="background:${escHtml(s.color)}"></span>
                            <span class="dash-legend-label">${dsEsc(s.label)} <em class="dash-legend-sub">${dsNum(s.count)} บิล</em></span>
                            <span class="dash-legend-pct">${total ? ((s.value / total) * 100).toFixed(1) : '0.0'}%</span>
                            <span class="dash-legend-amt">${dsBaht(s.value)}</span>
                        </div>`).join('')}
                </div>
            </div>`;
    };

    const dsRenderEmployeeTable = (bills) => {
        const tbody = document.getElementById('daily-employee-tbody');
        if (!tbody) return;

        if (!bills.length) { tbody.innerHTML = dsStateRow(4, 'ยังไม่มีบิลขายในช่วงที่เลือก'); return; }

        const byEmp = new Map();
        bills.forEach(t => {
            const name = t.employee_id && t.employee_id.name ? t.employee_id.name : 'ไม่ระบุพนักงาน';
            if (!byEmp.has(name)) byEmp.set(name, { name, sales: 0, bills: 0, devices: 0 });
            const r = byEmp.get(name);
            r.sales += t.total_amount || 0;
            r.bills += 1;
            r.devices += t.devices_count || 0;
        });

        const empRows = [...byEmp.values()].sort((a, b) => b.sales - a.sales);
        const maxEmp = Math.max(...empRows.map(r => r.sales), 1);
        tbody.innerHTML = empRows
            .map((r, i) => `
                <tr class="hover:bg-divider transition-colors">
                    <td class="px-6 py-3.5 text-ink font-medium">
                        <div class="dash-emp">
                            <span class="dash-rank${i === 0 ? ' dash-rank--first' : ''}">${i + 1}</span>
                            <div class="dash-emp-text">${dsEsc(r.name)}
                                <span class="dash-rowbar"><i style="width:${Math.max(2, Math.round((r.sales / maxEmp) * 100))}%"></i></span>
                            </div>
                        </div>
                    </td>
                    <td class="px-6 py-3.5 text-center text-ink">${dsNum(r.bills)}</td>
                    <td class="px-6 py-3.5 text-center text-ink">${dsNum(r.devices)}</td>
                    <td class="px-6 py-3.5 text-right text-ink font-mono">${dsBaht(r.sales)}</td>
                </tr>`).join('');
    };

    const dsRenderBills = (bills) => {
        const tbody = document.getElementById('daily-summary-table-body');
        const countEl = document.getElementById('daily-bill-count');
        if (countEl) countEl.textContent = bills.length ? `ทั้งหมด ${dsNum(bills.length)} บิล` : '';
        if (!tbody) return;

        if (!bills.length) { tbody.innerHTML = dsStateRow(6, 'ไม่มีบิลขายในช่วงที่เลือก'); return; }

        // บิลล่าสุดอยู่บนสุด — ฝ่ายขายมักกลับมาเปิดบิลที่เพิ่งขาย
        const sortedBills = bills.slice().sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
        tbody.innerHTML = sortedBills.map(txn => {
            const timeStr = new Date(txn.created_at).toLocaleTimeString('th-TH',
                { hour: '2-digit', minute: '2-digit' });
            const memberName = txn.member_id
                ? `${txn.member_id.first_name || ''} ${txn.member_id.last_name || ''}`.trim() || 'ลูกค้าทั่วไป'
                : (txn.deposit_customer && txn.deposit_customer.name) || 'ลูกค้าทั่วไป';
            const empName = txn.employee_id && txn.employee_id.name ? txn.employee_id.name : '-';
            const payType = txn.payment_type || txn.payment_method || '-';
            const payClass = payType === 'จัดไฟแนนซ์' ? 'st-pill st-pill--warn' : (payType === 'ซื้อสด' ? 'st-pill st-pill--ok' : 'st-pill st-pill--muted');

            return `
            <tr class="hover:bg-divider transition-colors">
                <td class="px-6 py-4 text-ink/70 font-mono">${timeStr}</td>
                <td class="px-6 py-4"><span class="font-mono font-semibold text-accent-ink">${dsEsc(txn.receipt_number)}</span></td>
                <td class="px-6 py-4">
                    <p class="font-medium text-ink">${dsEsc(empName)}</p>
                    <p class="text-xs text-ink/70 mt-0.5">${dsEsc(memberName)}</p>
                </td>
                <td class="px-6 py-4">
                    <span class="${payClass}"><i class="st-dot"></i>${dsEsc(payType)}</span>
                </td>
                <td class="px-6 py-4 text-right text-ink font-mono">${dsBaht(txn.total_amount)}</td>
                <td class="px-6 py-4 text-right">
                    <button type="button" class="view-daily-txn-btn text-ink hover:text-accent-ink transition-colors p-2"
                        title="ดูรายละเอียดบิล" aria-label="ดูรายละเอียดบิล ${dsEsc(txn.receipt_number)}"
                        data-id="${dsEsc(txn._id)}">
                        <i class="bi bi-eye"></i>
                    </button>
                </td>
            </tr>`;
        }).join('');

        tbody.querySelectorAll('.view-daily-txn-btn').forEach(btn => {
            btn.addEventListener('click', () => viewTransactionDetails(btn.dataset.id));
        });
    };

    // โหมดดูตัวอย่าง: ใส่ ?mock=1 ใน URL จะโหลดข้อมูลจำลอง (ไม่แตะฐานข้อมูล) — ดู js/dev-dashboard-mock.js
    const dsEnsureMock = () => {
        if (!/[?&]mock=1\b/.test(location.search) || window.__dashMockInstalled) return Promise.resolve();
        return new Promise((resolve) => {
            const sc = document.createElement('script');
            sc.src = 'js/dev-dashboard-mock.js?v=' + Date.now();
            sc.onload = sc.onerror = () => resolve();
            document.head.appendChild(sc);
        });
    };

    // ----- ตัวกรองของหน้านี้ (ชุดเดียวกับแดชบอร์ด: สถานะ · สาขา · วันที่เริ่ม/สิ้นสุด · ปุ่ม "วันนี้") -----
    const dsTodayISO = () => {
        const d = new Date();
        const pad = (n) => String(n).padStart(2, '0');
        return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    };
    let dsBranchReady = false; // เติมรายชื่อสาขาแล้วหรือยัง (ก่อนนั้นไม่ส่ง branch_id ให้เซิร์ฟเวอร์ใช้สาขาของผู้ใช้)

    const dsCurrentQuery = () => {
        const p = new URLSearchParams();
        const status = document.getElementById('daily-filter-status')?.value || '';
        const branch = document.getElementById('daily-filter-branch')?.value || '';
        const start = document.getElementById('daily-filter-start')?.value || '';
        const end = document.getElementById('daily-filter-end')?.value || '';
        if (status) p.set('status', status);
        if (dsBranchReady && branch) p.set('branch_id', branch);
        if (start) p.set('start', start);
        if (end || start) p.set('end', end || start);
        return p.toString();
    };

    const dsThaiDate = (iso, opts) => new Date(iso).toLocaleDateString('th-TH', opts);

    const loadDailySummary = async () => {
        // ครั้งแรกตั้งวันที่เป็นวันนี้
        const stEl = document.getElementById('daily-filter-start');
        const enEl = document.getElementById('daily-filter-end');
        if (stEl && !stEl.value) stEl.value = dsTodayISO();
        if (enEl && !enEl.value) enEl.value = stEl ? stEl.value : dsTodayISO();
        dsRenderSkeletons();
        try {
            await dsEnsureMock();
            const qs = dsCurrentQuery();
            const response = await authFetch(`${API_BASE_URL}/sales/daily-summary${qs ? '?' + qs : ''}`);
            const result = await response.json();

            if (!result.success || !result.data) {
                dsRenderError(result.message || 'ดึงข้อมูลสรุปยอดขายรายวันไม่สำเร็จ');
                return;
            }

            const data = result.data;
            const bills = data.bills || [];

            // เติมรายชื่อสาขาครั้งแรกครั้งเดียว · คนที่ดูได้สาขาเดียวล็อกตัวเลือกไว้ตามที่ backend บังคับ
            const branchSel = document.getElementById('daily-filter-branch');
            if (branchSel && !dsBranchReady) {
                branchSel.insertAdjacentHTML('beforeend', (data.branches || [])
                    .map(b => `<option value="${dsEsc(b._id)}">${dsEsc(b.name)}</option>`).join(''));
                branchSel.value = (data.scope && data.scope.branchId) || 'ALL';
                branchSel.dataset.homeBranch = branchSel.value;
                if (data.scope && !data.scope.canFilter) branchSel.disabled = true;
                dsBranchReady = true;
            }

            const cancelledView = !!data.cancelled_view;
            const dateEl = document.getElementById('daily-summary-date');
            if (dateEl) {
                const per = data.period;
                dateEl.textContent = !per ? '' : (per.isSingleDay
                    ? dsThaiDate(per.start, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
                    : `${dsThaiDate(per.start, { day: 'numeric', month: 'short', year: 'numeric' })} – ${dsThaiDate(per.end, { day: 'numeric', month: 'short', year: 'numeric' })}`);
            }

            const salesCash = data.cash_received || 0;
            const outCash = data.cash_disbursed || 0;
            const netCash = salesCash - outCash;

            const grid = document.getElementById('daily-kpi-grid');
            if (grid) {
                const financeBills = bills.filter(t => (t.payment_type || t.payment_method) === 'จัดไฟแนนซ์').length;
                // ทุกใบมีรายละเอียด 2 บรรทัดโครงเดียวกัน (ซ้าย-ขวา) เพื่อให้ความสูงและตำแหน่งตัวเลขตรงกัน
                const row = (l, r) => `<p class="ds-row"><span>${l}</span><span>${r}</span></p>`;
                const salesDetail =
                    row('จำนวนบิล', `<b>${dsNum(bills.length)}</b> บิล`) +
                    row('เครื่องที่ขายได้', `<b>${dsNum(data.devices_sold)}</b> เครื่อง`);
                const cashDetail =
                    row('รับเงินสด', `<b>${dsBaht(salesCash)}</b>`) +
                    row('จ่ายออก', `<b>−${dsBaht(outCash)}</b>`);
                const financeDetail =
                    row('จากบิลจัดไฟแนนซ์', `<b>${dsNum(financeBills)}</b> บิล`) +
                    row('รับเงินโอน (ไม่รวมเงินสด)', `<b>${dsBaht(data.transfer_received || 0)}</b>`);
                grid.innerHTML = [
                    dsKpiCard('bi-cash-stack', false, cancelledView ? 'ยอดบิลที่ยกเลิก' : 'ยอดขายรวม', dsBaht(data.total_sales), salesDetail),
                    dsKpiCard('bi-wallet2', false, 'เงินสดหน้าร้าน (สุทธิ)', dsBaht(netCash), cashDetail),
                    dsKpiCard('bi-bank', false, 'เงินดาวน์ไฟแนนซ์', dsBaht(data.finance_downpayment), financeDetail)
                ].join('');
            }

            dsRenderPaymentMix(bills);
            dsRenderEmployeeTable(bills);
            dsRenderBills(bills);

        } catch (error) {
            console.error('Error loading daily sales summary:', error);
            // เซสชั่นหมดอายุ: script.js เด้งไปหน้าล็อกอินทับอยู่แล้ว แต่ยังต้องล้างโครงร่างทิ้ง
            const expired = String(error && error.message || '').includes('เซสชั่นหมดอายุ');
            dsRenderError(expired
                ? 'เซสชั่นหมดอายุ กรุณาเข้าสู่ระบบใหม่'
                : 'เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ กรุณาลองใหม่อีกครั้ง');
        }
    };
    window.loadDailySummary = loadDailySummary;

    // ผูก event ตัวกรอง (ครั้งเดียว) · ปุ่ม "วันนี้" = รีเซ็ตตัวกรองกลับค่าเริ่มต้นแล้วโหลดใหม่
    if (!window.__dsControlsBound) {
        window.__dsControlsBound = true;
        ['daily-filter-status', 'daily-filter-branch', 'daily-filter-start', 'daily-filter-end'].forEach(id => {
            const el = document.getElementById(id);
            if (el) el.addEventListener('change', () => window.loadDailySummary());
        });
        const btnToday = document.getElementById('btn-refresh-daily-summary');
        if (btnToday) btnToday.addEventListener('click', () => {
            const st = document.getElementById('daily-filter-status');
            const b = document.getElementById('daily-filter-branch');
            const s0 = document.getElementById('daily-filter-start');
            const e0 = document.getElementById('daily-filter-end');
            if (st) st.value = '';
            if (b && !b.disabled) b.value = b.dataset.homeBranch || b.value;
            const t = dsTodayISO();
            if (s0) s0.value = t;
            if (e0) e0.value = t;
            window.loadDailySummary();
        });
    }

    // ==========================================
    // ชิ้นส่วน UI ที่ใช้ซ้ำ — เดินตามแบบแปลนหน้า #stock ใน DESIGN.md ข้อ 11.5 - 11.7
    // ==========================================

    // แถวโครงร่างระหว่างรอข้อมูล — ต้องเรียกก่อน await เสมอ ไม่ปล่อยตารางว่าง (ข้อ 11.7)
    const renderSalesHistoryTableSkeleton = (rowCount = 6) => {
        if (!salesHistoryTableBody) return;
        const bar = (w) => `<div class="h-3.5 ${w} rounded-full bg-skeleton animate-pulse"></div>`;
        const twoLine = (a, b) => `<div class="space-y-2">${bar(a)}${bar(b)}</div>`;
        let html = '';
        for (let i = 0; i < rowCount; i++) {
            html += `
                <tr>
                    <td class="px-6 py-4">${twoLine('w-28', 'w-24')}</td>
                    <td class="px-6 py-4">${twoLine('w-24', 'w-20')}</td>
                    <td class="px-6 py-4">${twoLine('w-32', 'w-24')}</td>
                    <td class="px-6 py-4">${bar('w-20 ml-auto')}</td>
                    <td class="px-6 py-4">${bar('w-16')}</td>
                    <td class="px-6 py-4">${bar('w-20')}</td>
                    <td class="px-6 py-4"><div class="w-8 h-8 rounded-[0.375rem] bg-skeleton animate-pulse ml-auto"></div></td>
                </tr>
            `;
        }
        salesHistoryTableBody.innerHTML = html;
    };

    // โครงร่างการ์ด — สัดส่วนบล็อกเดินตามโครงจริงของ renderSalesHistoryCard ด้านล่าง
    const renderSalesHistoryCardSkeleton = (cardCount = 6) => {
        if (!salesHistoryViewCardsWrap) return;
        const bar = (w) => `<div class="h-3.5 ${w} rounded-full bg-skeleton animate-pulse"></div>`;
        let html = '';
        for (let i = 0; i < cardCount; i++) {
            html += `
                <div class="elev-card bg-surface-tile-3 rounded-md p-4">
                    <div class="flex items-start justify-between gap-2">
                        ${bar('w-24 h-4')}
                        ${bar('w-16 h-5')}
                    </div>
                    ${bar('w-40 mt-4')}
                    ${bar('w-32 mt-4')}
                    <div class="flex items-center justify-between mt-4 pt-3 border-t border-hairline">
                        ${bar('w-20 h-5')}
                        ${bar('w-24 h-5')}
                    </div>
                    <div class="flex items-center justify-between mt-3 pt-3 border-t border-hairline">
                        ${bar('w-28')}
                        <div class="w-8 h-8 rounded-[0.375rem] bg-skeleton animate-pulse"></div>
                    </div>
                </div>
            `;
        }
        salesHistoryViewCardsWrap.innerHTML = html;
    };

    const renderSalesHistorySkeleton = (count = 6) => {
        if (salesHistoryViewMode === 'card') renderSalesHistoryCardSkeleton(count);
        else renderSalesHistoryTableSkeleton(count);
    };

    const salesHistoryStateRow = (message, extraClass = 'text-ink/50 italic') =>
        `<tr><td colspan="${SALES_HISTORY_COLS}" class="px-6 py-8 text-center ${extraClass}">${message}</td></tr>`;

    const salesHistoryStateCard = (message, extraClass = 'text-ink/50 italic') =>
        `<div class="col-span-full py-12 text-center ${extraClass}">${message}</div>`;

    // ป้ายสถานะ: จุดสี + พื้น tint 12% ตามตารางสถานะใน DESIGN.md ข้อ 11.6
    const salesHistoryStatusBadge = (status) => {
        const cancelled = status === 'ยกเลิกแล้ว';
        const dot = cancelled ? 'bg-state-danger' : 'bg-state-ok';
        const bg = cancelled ? 'bg-state-danger/[0.12]' : 'bg-state-ok-tint/[0.12]';
        const text = cancelled ? 'text-state-danger' : 'text-state-ok';
        return `
            <div class="inline-flex items-center gap-2 px-2.5 py-1 rounded-[0.375rem] ${bg}">
                <div class="w-2 h-2 rounded-full ${dot}"></div>
                <span class="${escHtml(text)} font-medium text-xs">${status || 'เสร็จสิ้น'}</span>
            </div>
        `;
    };

    // เซลล์สองบรรทัด: บรรทัดหลัก + คำบรรยายรอง (สูตร "ชื่อ + คำบรรยาย" ข้อ 11.6)
    const twoLineCell = (main, sub) => `
        <div>
            <p class="font-medium text-ink">${main}</p>
            <p class="text-xs text-ink/70 mt-0.5">${sub}</p>
        </div>
    `;

    const selectedOptionText = (el) => {
        if (!el) return '';
        const opt = el.options[el.selectedIndex];
        return opt ? opt.textContent.trim() : '';
    };

    // นับเฉพาะตัวกรองที่อยู่ในพาเนลละเอียด — ไปโชว์บนปุ่ม "เพิ่มเติม (n)"
    const updateSalesHistoryFilterBadge = () => {
        if (!btnSalesHistoryFilterText) return;
        let n = 0;
        if (salesHistoryStartDate && salesHistoryStartDate.value) n++;
        if (salesHistoryEndDate && salesHistoryEndDate.value) n++;
        if (salesHistoryEmployee && salesHistoryEmployee.value) n++;
        if (salesHistoryPaymentType && salesHistoryPaymentType.value) n++;
        if (salesHistoryStatus && salesHistoryStatus.value) n++;
        btnSalesHistoryFilterText.textContent = n > 0 ? `เพิ่มเติม (${n})` : 'เพิ่มเติม';
    };

    const renderSalesHistoryChips = () => {
        if (!salesHistoryActiveFilters) return;
        salesHistoryActiveFilters.innerHTML = '';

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
            salesHistoryActiveFilters.appendChild(chip);
        };

        let active = 0;
        const term = (salesHistorySearch && salesHistorySearch.value || '').trim();
        if (term) {
            active++;
            addChip(`ค้นหา: ${term}`, () => { salesHistorySearch.value = ''; loadSalesHistory(); });
        }
        if (salesHistoryDate && salesHistoryDate.value) {
            active++;
            addChip(`ช่วงเวลา: ${selectedOptionText(salesHistoryDate)}`, () => { salesHistoryDate.value = ''; loadSalesHistory(); });
        }
        if (salesHistoryBranch && salesHistoryBranch.value) {
            active++;
            addChip(`สาขา: ${selectedOptionText(salesHistoryBranch)}`, () => { salesHistoryBranch.value = ''; loadSalesHistory(); });
        }
        if (salesHistoryEmployee && salesHistoryEmployee.value) {
            active++;
            addChip(`พนักงาน: ${selectedOptionText(salesHistoryEmployee)}`, () => { salesHistoryEmployee.value = ''; loadSalesHistory(); });
        }
        if (salesHistoryPaymentType && salesHistoryPaymentType.value) {
            active++;
            addChip(`ชำระ: ${selectedOptionText(salesHistoryPaymentType)}`, () => { salesHistoryPaymentType.value = ''; loadSalesHistory(); });
        }
        if (salesHistoryStatus && salesHistoryStatus.value) {
            active++;
            addChip(`สถานะ: ${selectedOptionText(salesHistoryStatus)}`, () => { salesHistoryStatus.value = ''; loadSalesHistory(); });
        }
        const sd = salesHistoryStartDate && salesHistoryStartDate.value;
        const ed = salesHistoryEndDate && salesHistoryEndDate.value;
        if (sd || ed) {
            active++;
            const thai = (v) => new Date(v).toLocaleDateString('th-TH');
            addChip(`วันที่: ${sd ? thai(sd) : 'ไม่จำกัด'} - ${ed ? thai(ed) : 'ไม่จำกัด'}`, () => {
                if (salesHistoryStartDate) salesHistoryStartDate.value = '';
                if (salesHistoryEndDate) salesHistoryEndDate.value = '';
                loadSalesHistory();
            });
        }

        // ปุ่มล้างทั้งหมดโผล่เมื่อมีตัวกรองมากกว่า 1 ตัวเท่านั้น (ข้อ 11.5)
        if (active > 1) {
            const clearBtn = document.createElement('button');
            clearBtn.type = 'button';
            clearBtn.className = 'px-2.5 py-1 bg-red-500/10 hover:bg-red-500/15 text-red-300 rounded-full text-xs font-medium ring-1 ring-red-500/30 transition-colors';
            clearBtn.textContent = 'ล้างทั้งหมด';
            clearBtn.addEventListener('click', resetAllSalesHistoryFilters);
            salesHistoryActiveFilters.appendChild(clearBtn);
        }

        updateSalesHistoryFilterBadge();
    };

    function resetAllSalesHistoryFilters() {
        [salesHistorySearch, salesHistoryStartDate, salesHistoryEndDate].forEach(el => { if (el) el.value = ''; });
        [salesHistoryDate, salesHistoryBranch, salesHistoryEmployee, salesHistoryPaymentType, salesHistoryStatus]
            .forEach(el => { if (el) el.value = ''; });
        loadSalesHistory();
    }

    // เปิด/ปิดพาเนลกรองละเอียด — สองชั้น: กล่องนอกจางเข้า/ออก กล่องในเลื่อนเข้า/ออก (ข้อ 11.8)
    const openSalesHistoryFilterPanel = () => {
        if (!salesHistoryFilterPanel) return;
        salesHistoryFilterPanel.classList.remove('opacity-0', 'pointer-events-none');
        if (salesHistoryFilterPanelContent) salesHistoryFilterPanelContent.classList.remove('translate-x-full');
    };
    const closeSalesHistoryFilterPanel = () => {
        if (!salesHistoryFilterPanel) return;
        salesHistoryFilterPanel.classList.add('opacity-0', 'pointer-events-none');
        if (salesHistoryFilterPanelContent) salesHistoryFilterPanelContent.classList.add('translate-x-full');
    };

    // ข้อมูลที่คำนวณร่วมกันระหว่างแถวตารางกับการ์ด — แยกออกมาครั้งเดียวเพื่อไม่ให้สองมุมมองเพี้ยนจากกัน
    const buildSalesHistoryRowData = (txn) => {
        const isCancelled = txn.status === 'ยกเลิกแล้ว';
        const dateStr = new Date(txn.created_at).toLocaleString('th-TH', {
            day: '2-digit',
            month: '2-digit',
            year: '2-digit',
            hour: '2-digit',
            minute: '2-digit'
        });
        const paymentType = txn.payment_type || txn.payment_method || '-';
        const dep = txn.deposit_customer;
        const memberCell = txn.member_id
            ? twoLineCell(
                escHtml(`${txn.member_id.first_name} ${txn.member_id.last_name}`),
                `<span class="font-mono">${escHtml(txn.member_id.phone) || '-'}</span>`
            )
            : dep
                ? twoLineCell(dsEsc(dep.name), `<span class="font-mono">${dsEsc(dep.phone || '-')}</span>`)
                : '<span class="text-ink/50">-</span>';
        return { isCancelled, dateStr, paymentType, memberCell };
    };

    const bindSalesHistoryActionHandlers = (el, txn) => {
        const btn = el.querySelector('.view-transaction-btn');
        if (btn) {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                viewTransactionDetails(txn._id);
            });
        }
        const editBtn = el.querySelector('.edit-transaction-btn');
        if (editBtn) {
            editBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                openTransactionEditModal(txn._id);
            });
        }
    };

    // ปุ่มดินสอ (จัดการ/แก้ไขบิล): แสดงเมื่อมีสิทธิ์แก้ไขหรือยกเลิกบิล และบิลยังไม่ถูกยกเลิก
    const getSalesUser = () => {
        try { return JSON.parse(localStorage.getItem('silmin_user') || 'null'); } catch (e) { return null; }
    };
    const isAdminOrManagerUser = (u) => !!u && (u.role === 'Administrator' || u.role === 'ผู้จัดการ' || u.role === 'แอดมิน');
    const canEditSale = () => { const u = getSalesUser(); return isAdminOrManagerUser(u) || !!(u && u.permissions && u.permissions.edit_sale); };
    const canCancelSale = () => { const u = getSalesUser(); return isAdminOrManagerUser(u) || !!(u && u.permissions && u.permissions.cancel_sale); };
    const editButtonMarkup = (txn) => (txn.status !== 'ยกเลิกแล้ว' && (canEditSale() || canCancelSale()))
        ? `<button type="button" class="edit-transaction-btn text-ink hover:text-accent-ink transition-colors p-2"
                data-id="${txn._id}" title="จัดการ/แก้ไขบิล" aria-label="จัดการ/แก้ไขบิล ${escHtml(txn.receipt_number)}">
                <i class="fa-solid fa-pen"></i>
           </button>`
        : '';

    const salesHistoryTableRowMarkup = (txn) => {
        const d = buildSalesHistoryRowData(txn);
        const row = document.createElement('tr');
        // แถวที่ยกเลิกไม่ย้อมพื้นทั้งแถวแล้ว (พื้นแถวมีสีเดียวตามข้อ 11.6)
        // ความหมาย "ยกเลิก" สื่อด้วยป้ายสถานะในคอลัมน์ของมัน + ขีดฆ่าเลขบิลกับยอดเงิน
        row.className = 'hover:bg-divider transition-colors';
        row.innerHTML = `
            <td class="px-6 py-4">
                <div>
                    <p class="font-mono font-semibold text-accent-ink ${d.isCancelled ? 'line-through' : ''}">${txn.receipt_number}</p>
                    <p class="text-xs text-ink/70 mt-0.5">${d.dateStr}</p>
                </div>
            </td>
            <td class="px-6 py-4">
                ${twoLineCell(escHtml(txn.branch_id ? txn.branch_id.name : '-'), escHtml(txn.employee_id ? txn.employee_id.name : '-'))}
            </td>
            <td class="px-6 py-4">${d.memberCell}</td>
            <td class="px-6 py-4 text-right text-ink font-mono ${d.isCancelled ? 'line-through text-ink/50' : ''}">฿${txn.total_amount.toLocaleString()}</td>
            <td class="px-6 py-4">
                <span class="px-2.5 py-1 bg-line text-ink/70 rounded-[0.375rem] text-xs font-medium">${d.paymentType}</span>
            </td>
            <td class="px-6 py-4">${salesHistoryStatusBadge(txn.status)}</td>
            <td class="px-6 py-4 text-right">
                <div class="flex items-center justify-end gap-1">
                    <button type="button" class="view-transaction-btn text-ink hover:text-indigo-400 transition-colors p-2"
                            data-id="${txn._id}" title="ดูรายละเอียด (ดูอย่างเดียว)" aria-label="ดูรายละเอียดบิล ${escHtml(txn.receipt_number)}">
                        <i class="fa-solid fa-eye"></i>
                    </button>
                    ${editButtonMarkup(txn)}
                </div>
            </td>
        `;
        bindSalesHistoryActionHandlers(row, txn);
        return row;
    };

    // การ์ด — โครง: หัว (เลขที่บิล+วันที่ / สถานะ) · สาขา+พนักงาน · สมาชิก/ลูกค้า · ชำระ+ยอดรวม · footer (ปุ่มดูรายละเอียด)
    const renderSalesHistoryCard = (txn) => {
        const d = buildSalesHistoryRowData(txn);
        const card = document.createElement('div');
        card.className = 'elev-card pos-card bg-surface-tile-3 rounded-md p-4 transition-all hover:-translate-y-1 border-none cursor-pointer';
        card.innerHTML = `
            <div class="flex items-start justify-between gap-2">
                <div class="min-w-0">
                    <p class="font-mono font-semibold text-accent-ink truncate ${d.isCancelled ? 'line-through' : ''}">${txn.receipt_number}</p>
                    <p class="text-xs text-ink/70 mt-0.5">${d.dateStr}</p>
                </div>
                <div class="shrink-0">${salesHistoryStatusBadge(txn.status)}</div>
            </div>

            <div class="mt-3 pt-3 border-t border-hairline">
                ${twoLineCell(escHtml(txn.branch_id ? txn.branch_id.name : '-'), escHtml(txn.employee_id ? txn.employee_id.name : '-'))}
            </div>

            <div class="mt-3">
                <p class="text-[10px] text-ink/60 uppercase tracking-wide">สมาชิก / ลูกค้า</p>
                <div class="mt-1">${d.memberCell}</div>
            </div>

            <div class="flex items-center justify-between mt-3.5 pt-3 border-t border-hairline">
                <span class="px-2.5 py-1 bg-line text-ink/70 rounded-[0.375rem] text-xs font-medium">${d.paymentType}</span>
                <span class="text-base font-mono font-bold ${d.isCancelled ? 'line-through text-ink/50' : 'text-ink'}">฿${txn.total_amount.toLocaleString()}</span>
            </div>

            <div class="flex items-center justify-end gap-1 mt-3 pt-3 border-t border-hairline">
                <button type="button" class="view-transaction-btn text-ink hover:text-indigo-400 transition-colors p-2"
                        data-id="${txn._id}" title="ดูรายละเอียด (ดูอย่างเดียว)" aria-label="ดูรายละเอียดบิล ${escHtml(txn.receipt_number)}">
                    <i class="fa-solid fa-eye"></i>
                </button>
                ${editButtonMarkup(txn)}
            </div>
        `;
        bindSalesHistoryActionHandlers(card, txn);
        card.addEventListener('click', () => viewTransactionDetails(txn._id));
        return card;
    };

    // จุดเดียวที่ตัดสินว่าจะ render ตารางหรือการ์ด — ใช้ทั้งตอน fetch เสร็จและตอนแค่สลับมุมมอง (อ่านจาก salesHistoryCache)
    const renderSalesHistoryResults = (errorMessage = null) => {
        if (!salesHistoryTableBody) return;

        if (salesHistoryViewListWrap) salesHistoryViewListWrap.classList.toggle('hidden', salesHistoryViewMode !== 'list');
        if (salesHistoryViewCardsWrap) salesHistoryViewCardsWrap.classList.toggle('hidden', salesHistoryViewMode !== 'card');

        if (errorMessage) {
            salesHistoryTableBody.innerHTML = salesHistoryStateRow(errorMessage, 'text-red-400');
            if (salesHistoryViewCardsWrap) salesHistoryViewCardsWrap.innerHTML = salesHistoryStateCard(errorMessage, 'text-red-400');
            if (salesHistoryResultCount) salesHistoryResultCount.textContent = '';
            return;
        }

        if (salesHistoryCache.length > 0) {
            if (salesHistoryViewMode === 'card') {
                const frag = document.createDocumentFragment();
                salesHistoryCache.forEach(txn => frag.appendChild(renderSalesHistoryCard(txn)));
                salesHistoryViewCardsWrap.innerHTML = '';
                salesHistoryViewCardsWrap.appendChild(frag);
            } else {
                const frag = document.createDocumentFragment();
                salesHistoryCache.forEach(txn => frag.appendChild(salesHistoryTableRowMarkup(txn)));
                salesHistoryTableBody.innerHTML = '';
                salesHistoryTableBody.appendChild(frag);
            }
            if (salesHistoryResultCount) salesHistoryResultCount.textContent = `แสดง ${salesHistoryCache.length} รายการ`;
        } else {
            salesHistoryTableBody.innerHTML = salesHistoryStateRow('ไม่พบประวัติการขายตามตัวเลือก');
            if (salesHistoryViewCardsWrap) salesHistoryViewCardsWrap.innerHTML = salesHistoryStateCard('ไม่พบประวัติการขายตามตัวเลือก');
            if (salesHistoryResultCount) salesHistoryResultCount.textContent = '';
        }
    };

    // ซิงก์คลาส active/idle ของปุ่มสลับมุมมองให้ตรงกับ salesHistoryViewMode ปัจจุบัน (ไม่ render ข้อมูล)
    const syncSalesHistoryViewButtons = (mode) => window.syncViewToggleButtons(salesHistoryViewListBtn, salesHistoryViewCardBtn, mode);

    // สลับมุมมอง List/Card — re-render จาก salesHistoryCache ทันที ไม่ยิง API ซ้ำ
    const applySalesHistoryViewMode = (mode) => {
        salesHistoryViewMode = mode;
        localStorage.setItem('sales_history_view_mode', mode);
        syncSalesHistoryViewButtons(mode);
        renderSalesHistoryResults();
    };

    if (salesHistoryViewListBtn) salesHistoryViewListBtn.addEventListener('click', () => applySalesHistoryViewMode('list'));
    if (salesHistoryViewCardBtn) salesHistoryViewCardBtn.addEventListener('click', () => applySalesHistoryViewMode('card'));
    // ซิงก์ปุ่มให้ตรงกับโหมดที่จำไว้ตั้งแต่โหลดสคริปต์ครั้งแรก — ก่อน loadSalesHistory() ที่ script.js เรียกตอนเข้าเพจ
    syncSalesHistoryViewButtons(salesHistoryViewMode);
    if (salesHistoryViewListWrap) salesHistoryViewListWrap.classList.toggle('hidden', salesHistoryViewMode !== 'list');
    if (salesHistoryViewCardsWrap) salesHistoryViewCardsWrap.classList.toggle('hidden', salesHistoryViewMode !== 'card');

    const viewTransactionDetails = async (txnId) => {
        try {
            await ensureMasterDataLoaded();
            const response = await authFetch(`${API_BASE_URL}/transactions/${txnId}`);
            const result = await response.json();

            if (result.success) {
                currentTransaction = result.data;
                populateTransactionDetails(result.data);
                openTransactionDetailModal();
            } else {
                showToast('เกิดข้อผิดพลาดในการดึงข้อมูล: ' + result.message, 'error');
            }
        } catch (error) {
            console.error('Error viewing transaction details:', error);
            showToast('เกิดข้อผิดพลาดในการดึงข้อมูล', 'error');
        }
    };
    // เปิดให้สคริปต์หน้าอื่นที่โหลดแยก (เช่น js/page-warranty-check.js) เรียกดูใบเสร็จได้
    window.viewTransactionDetails = viewTransactionDetails;

    const populateTransactionDetails = (txn) => {
        if (!transactionDetailReceipt) return;

        transactionDetailReceipt.textContent = txn.receipt_number;
        const statusEl = document.getElementById('transaction-detail-status');
        if (statusEl) {
            const cancelled = txn.status === 'ยกเลิกแล้ว';
            statusEl.textContent = txn.status || 'เสร็จสิ้น';
            statusEl.style.background = cancelled ? 'rgba(239,68,68,0.15)' : 'rgba(52,211,153,0.15)';
            statusEl.style.color = cancelled ? '#f87171' : '#34d399';
        }
        transactionDetailBranch.textContent = txn.branch_id ? txn.branch_id.name : '-';
        transactionDetailEmployee.textContent = txn.employee_id ? txn.employee_id.name : '-';
        transactionDetailDate.textContent = new Date(txn.created_at).toLocaleString('th-TH');
        transactionDetailPayment.textContent = txn.payment_type || txn.payment_method;
        transactionDetailTotal.textContent = `฿${txn.total_amount.toLocaleString(undefined, { minimumFractionDigits: 2 })}`;

        // Additional Fees Details Rendering
        const detailContractRow = document.getElementById('detail-contract-row');
        const transactionDetailContract = document.getElementById('transaction-detail-contract');
        if (detailContractRow && transactionDetailContract) {
            if (txn.contract_fee > 0) {
                detailContractRow.classList.remove('hidden');
                detailContractRow.classList.add('flex');
                transactionDetailContract.textContent = `฿${txn.contract_fee.toLocaleString(undefined, { minimumFractionDigits: 2 })}`;
            } else {
                detailContractRow.classList.add('hidden');
                detailContractRow.classList.remove('flex');
            }
        }

        const detailIcloudRow = document.getElementById('detail-icloud-row');
        const transactionDetailIcloud = document.getElementById('transaction-detail-icloud');
        if (detailIcloudRow && transactionDetailIcloud) {
            if (txn.icloud_fee > 0) {
                detailIcloudRow.classList.remove('hidden');
                detailIcloudRow.classList.add('flex');
                transactionDetailIcloud.textContent = `฿${txn.icloud_fee.toLocaleString(undefined, { minimumFractionDigits: 2 })}`;
            } else {
                detailIcloudRow.classList.add('hidden');
                detailIcloudRow.classList.remove('flex');
            }
        }

        // มัดจำที่หัก / ส่วนลดท้ายบิล — เซิร์ฟเวอร์คำนวณมาให้ (deposit_applied_display, discount_display) แสดงเฉพาะเมื่อมีค่า
        const showAmountRow = (rowId, valueId, amount, prefix = '') => {
            const row = document.getElementById(rowId);
            const valueEl = document.getElementById(valueId);
            if (!row || !valueEl) return;
            const n = Number(amount) || 0;
            row.classList.toggle('hidden', n <= 0);
            row.classList.toggle('flex', n > 0);
            if (n > 0) valueEl.textContent = `${prefix}฿${n.toLocaleString(undefined, { minimumFractionDigits: 2 })}`;
        };
        showAmountRow('detail-deposit-row', 'transaction-detail-deposit', txn.deposit_applied_display, '−');
        showAmountRow('detail-discount-row', 'transaction-detail-discount', txn.discount_display, '−');

        // VAT: ราคาในบิลรวม VAT แล้ว แสดงประเภทและยอดภาษีที่แยกออกมา (บิลเก่า = ไม่มี VAT)
        const vatEl = document.getElementById('transaction-detail-vat');
        if (vatEl) {
            const vt = txn.vat_type || 'NO_VAT';
            vatEl.textContent = vt === 'VAT_7'
                ? `VAT 7% (รวมในราคาแล้ว) ฿${(Number(txn.vat_amount) || 0).toLocaleString(undefined, { minimumFractionDigits: 2 })}`
                : vt === 'VAT_0' ? 'VAT 0%' : 'ไม่มี VAT';
        }

        // Member Details
        if (transactionDetailMember) {
            if (txn.member_id) {
                const m = txn.member_id;
                transactionDetailMember.innerHTML = `${escHtml(m.prefix) || ''}${escHtml(m.first_name)} ${escHtml(m.last_name)} <span class="text-body-muted text-xs font-mono">(${escHtml(m.phone) || 'ไม่ทราบเบอร์'} | ${escHtml(m.member_number) || 'ไม่มีเลขสมาชิก'})</span>`;
            } else if (txn.deposit_customer) {
                const d = txn.deposit_customer;
                transactionDetailMember.textContent = `${d.name} (${d.phone || 'ไม่ทราบเบอร์'} | ลูกค้ามัดจำ)`;
            } else {
                transactionDetailMember.textContent = 'ไม่ระบุสมาชิก (ขายเงินสด)';
            }
        }

        // Handle payment breakdown and downpayment
        const isFinancing = (txn.payment_type === 'จัดไฟแนนซ์');
        if (transactionDetailDownpaymentSection) {
            transactionDetailDownpaymentSection.classList.remove('hidden');

            const paidTotal = isFinancing ? (Number(txn.down_payment) || 0) : txn.total_amount;
            transactionDetailDownpayment.textContent = `฿${paidTotal.toLocaleString()}`;

            // ยอดที่ลูกค้าจ่ายมาแล้วทั้งหมด = จ่ายที่หน้าร้าน + มัดจำที่จ่ายไว้ก่อน (แสดงเฉพาะบิลที่มีมัดจำ · ตัวเลขช่องบนยังเป็นยอดหน้าร้านเหมือนเดิม)
            const paidWithDepositRow = document.getElementById('detail-paid-with-deposit-row');
            const paidWithDepositEl = document.getElementById('transaction-detail-paid-with-deposit');
            if (paidWithDepositRow && paidWithDepositEl) {
                const depositPaid = Number(txn.deposit_applied_display) || 0;
                paidWithDepositRow.classList.toggle('hidden', depositPaid <= 0);
                paidWithDepositRow.classList.toggle('flex', depositPaid > 0);
                if (depositPaid > 0) paidWithDepositEl.textContent = `฿${(paidTotal + depositPaid).toLocaleString()}`;
            }

            if (transactionDetailPaymentBreakdown) {
                let breakdownHTML = '';
                // บิลไฟแนนซ์ = ดาวน์ + ค่าธรรมเนียม + เงินที่รับหน้าร้านเพิ่ม (เช่น ค่าอุปกรณ์เสริม) แยกสด/โอนด้วยกติกาเดียวกับเซิร์ฟเวอร์
                // (splitFinanceReceived ใน routes/api.js) ให้ตรงกับหน้าสรุปรายวันและยอดในบัญชี
                // ใช้ยอดที่เซิร์ฟเวอร์คำนวณให้ (received_cash / received_transfer) ไม่คำนวณซ้ำในเบราว์เซอร์ — กติกาอยู่ที่ splitFinanceReceived ที่เดียว
                // (ถ้าเซิร์ฟเวอร์ยังเป็นเวอร์ชันเก่าที่ไม่ส่งมา ใช้ cash_amount / transfer_amount ตามเดิม)
                const cash = txn.received_cash != null ? Number(txn.received_cash) || 0
                    : (isFinancing ? (txn.finance_down_payment_cash || 0) : (txn.cash_amount || 0));
                const transfer = txn.received_transfer != null ? Number(txn.received_transfer) || 0
                    : (isFinancing ? (txn.finance_down_payment_transfer || 0) : (txn.transfer_amount || 0));

                if (cash > 0) breakdownHTML += `<div class="flex items-center justify-between gap-3 text-sm text-body-muted"><span>เงินสด</span><span class="font-mono">฿${cash.toLocaleString()}</span></div>`;
                if (transfer > 0) breakdownHTML += `<div class="flex items-center justify-between gap-3 text-sm text-body-muted"><span>เงินโอน</span><span class="font-mono">฿${transfer.toLocaleString()}</span></div>`;

                transactionDetailPaymentBreakdown.innerHTML = breakdownHTML;
                transactionDetailPaymentBreakdown.classList.toggle('hidden', breakdownHTML === '');
            }

            // รูปหลักฐานการชำระเงิน (สลิปโอน/เงินสด) — บิลเก่าก่อนมีฟีเจอร์นี้จะไม่มีรูป จึงซ่อนส่วนนี้
            const proofBox = document.getElementById('transaction-detail-proof');
            const proofPhotos = document.getElementById('transaction-detail-proof-photos');
            const proofKind = document.getElementById('transaction-detail-proof-kind');
            if (proofBox && proofPhotos) {
                const urls = (txn.payment_proof_urls || []).filter(u => typeof u === 'string' && u.startsWith('https://'));
                proofPhotos.innerHTML = '';
                proofBox.classList.toggle('hidden', urls.length === 0);
                proofBox.classList.toggle('block', urls.length > 0);
                if (proofKind) {
                    const kindLabel = { 'โอน': 'เงินโอน', 'เงินสด': 'เงินสด', 'เงินสด+โอน': 'เงินสด+เงินโอน' }[txn.payment_proof_kind] || txn.payment_proof_kind || '';
                    proofKind.textContent = kindLabel;
                    proofKind.classList.toggle('hidden', !kindLabel);
                }
                const proofCount = document.getElementById('transaction-detail-proof-count');
                if (proofCount) proofCount.textContent = `${urls.length} รูป`;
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
                    img.style.cssText = 'width:96px;height:96px;object-fit:cover;border-radius:10px;display:block;';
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

            if (isFinancing) {
                // ยอดคงเหลือ = ยอดที่ไฟแนนซ์ต้องโอนให้ร้าน (ตรงกับลูกหนี้จัดไฟแนนซ์) จึงหักค่าสัญญาและค่า iCloud ที่ร้านเก็บจากลูกค้าแล้วด้วย
                const balance = Math.max(0, txn.total_amount - (Number(txn.down_payment) || 0)
                    - (Number(txn.icloud_fee) || 0) - (Number(txn.contract_fee) || 0));
                transactionDetailBalance.textContent = `฿${balance.toLocaleString()}`;
                transactionDetailBalance.parentElement.classList.remove('hidden');

                // Populate Finance Details
                if (transactionDetailFinanceInfo) {
                    transactionDetailFinanceInfo.classList.remove('hidden');
                    transactionDetailFinanceInfo.classList.add('flex');
                    if (transactionDetailFinanceCompany) {
                        let compName = txn.finance_company || '-';
                        if (window.masterDataCache && window.masterDataCache.financeCompanies) {
                            const matchingCompany = window.masterDataCache.financeCompanies.find(c => c._id === txn.finance_company);
                            if (matchingCompany) {
                                compName = matchingCompany.name;
                            }
                        }
                        transactionDetailFinanceCompany.textContent = compName;
                    }
                }
            } else {
                transactionDetailBalance.textContent = `฿0`;
                transactionDetailBalance.parentElement.classList.add('hidden');
                if (transactionDetailFinanceInfo) transactionDetailFinanceInfo.classList.remove('flex');
                if (transactionDetailFinanceInfo) transactionDetailFinanceInfo.classList.add('hidden');
            }
        }

        // Populate items table
        if (transactionDetailItems) {
            transactionDetailItems.innerHTML = '';
            (txn.items || []).forEach(item => {
                const productCode = (item.product_id && item.product_id.product_code) || item.product_code || '';
                const itemRow = document.createElement('tr');
                itemRow.className = 'border-t border-hairline';
                const isGift = item.is_gift === true;
                const condText = (window.condModelText ? window.condModelText(item.condition_name, item.model_origin) : '');
                itemRow.innerHTML = `
                    <td class="py-2.5 pr-2 text-ink">
                        ${escHtml(item.product_name)}
                        ${isGift ? '<span class="ml-2 px-1.5 py-0.5 text-[10px] font-bold bg-amber-500/20 text-amber-400 rounded">ของแถม</span>' : ''}
                        ${condText ? `<span class="block text-xs text-body-muted mt-0.5">${escHtml(condText)}</span>` : ''}
                    </td>
                    <td class="py-2.5 px-2 text-center">${productCode ? `<span class="font-mono font-bold text-accent-ink tracking-wide">${productCode}</span>` : '<span class="text-body-muted">-</span>'}</td>
                    <td class="py-2.5 px-2 text-center text-body-muted">${item.quantity}</td>
                    <td class="py-2.5 pl-2 text-right text-ink font-mono">${isGift ? '<span class="text-amber-400 font-bold">ของแถม</span>' : `฿${item.price.toLocaleString()}`}</td>
                `;
                transactionDetailItems.appendChild(itemRow);
            });
        }

        // Handle Cancel Button and Alert Box visibility
        const isCancelled = txn.status === 'ยกเลิกแล้ว';
        const userStr = localStorage.getItem('silmin_user');
        const user = userStr ? JSON.parse(userStr) : null;
        const hasCancelPerm = user && (user.role === 'Administrator' || user.role === 'ผู้จัดการ' || user.role === 'แอดมิน' || (user.permissions && user.permissions.cancel_sale));

        if (isCancelled) {
            if (transactionCancelledAlert) transactionCancelledAlert.classList.remove('hidden');
            if (transactionCancelledReason) transactionCancelledReason.textContent = txn.cancel_reason || '-';
            if (transactionCancelledBy) transactionCancelledBy.textContent = txn.cancelled_by ? txn.cancelled_by.name || 'Admin' : 'Admin';
            if (transactionCancelledAt) transactionCancelledAt.textContent = new Date(txn.cancelled_at || txn.updated_at).toLocaleString('th-TH');

            if (btnCancelTransaction) btnCancelTransaction.classList.add('hidden');
        } else {
            if (transactionCancelledAlert) transactionCancelledAlert.classList.add('hidden');

            if (btnCancelTransaction) {
                if (hasCancelPerm) {
                    btnCancelTransaction.classList.remove('hidden');
                } else {
                    btnCancelTransaction.classList.add('hidden');
                }
            }
        }
    };

    const openTransactionDetailModal = () => {
        if (!transactionDetailModal) return;
        transactionDetailModal.classList.remove('opacity-0', 'pointer-events-none');
        const modalContent = transactionDetailModal.querySelector('.modal-content');
        if (modalContent) modalContent.classList.remove('scale-95');
    };

    const closeTransactionDetailModal = () => {
        // ปุ่มยกเลิก/พิมพ์ซ้ำอยู่ในหน้าต่างจัดการบิล จึงปิดหน้าต่างนั้นด้วยทุกครั้งที่ปิดจากโค้ดเดิม
        closeTransactionEditModal();
        if (!transactionDetailModal) return;
        transactionDetailModal.classList.add('opacity-0', 'pointer-events-none');
        const modalContent = transactionDetailModal.querySelector('.modal-content');
        if (modalContent) modalContent.classList.add('scale-95');
        // Do not set currentTransaction = null here, as it might be needed for Reprint
    };

    // ==========================================
    // หน้าต่างจัดการ/แก้ไขบิล (ไอคอนดินสอ)
    // ==========================================
    const txEditModal = document.getElementById('modal-transaction-edit');
    // ให้ popup อยู่บนสุดของหน้าจริง ๆ: ย้ายไปเป็นลูกของ <body> โดยตรง (ไม่ติดอยู่ในกรอบ/stacking context ของหน้า)
    // และยกชั้นให้สูงกว่าแถบบน/เมนู แต่ยังต่ำกว่ากล่องถามเหตุผลตอนยกเลิกบิล (#custom-prompt-modal = z-100)
    if (txEditModal) {
        if (txEditModal.parentElement !== document.body) document.body.appendChild(txEditModal);
        // ใช้ inline style เพราะ tailwind.css คอมไพล์ไว้ล่วงหน้า คลาส z-[62]/z-[90] ไม่มีอยู่ในไฟล์ (มีแค่ที่ใช้ตอน build)
        txEditModal.style.zIndex = '90';
    }
    const txEl = (id) => document.getElementById(id);
    let txEditSaving = false;
    let txEditMemberId = null; // null = ไม่มีสมาชิก

    const closeTransactionEditModal = () => {
        if (!txEditModal) return;
        txEditModal.classList.add('opacity-0', 'pointer-events-none');
        const c = txEditModal.querySelector('.modal-content');
        if (c) c.classList.add('scale-95');
    };

    const txEditNum = (id) => Math.max(0, parseFloat((txEl(id) || {}).value) || 0);
    const txFormatBaht = (n) => `฿${(Number(n) || 0).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

    // ยอดสุทธิหลังแก้ (แสดงให้ดูเฉย ๆ — เซิร์ฟเวอร์คำนวณซ้ำเองทุกครั้งตอนบันทึก)
    const txEditRecalc = () => {
        const t = currentTransaction;
        if (!t) return;
        const itemsSubtotal = (t.items || []).reduce((s, it) => s + (Number(it.price) || 0) * (Number(it.quantity) || 1), 0);
        const deposit = Number(t.applied_deposit_amount) || 0;
        const total = Math.max(0, itemsSubtotal - txEditNum('tx-edit-discount') - deposit + txEditNum('tx-edit-contract-fee') + txEditNum('tx-edit-icloud-fee'));
        txEl('tx-edit-total').textContent = txFormatBaht(total);
        // เงินทอน = เงินที่รับ − ยอดสุทธิ · พนักงานกรอกเองว่าทอนเป็นสด/โอนเท่าไร
        const hint = txEl('tx-edit-change-hint');
        if (hint) {
            const change = Math.round((txEditNum('tx-edit-cash') + txEditNum('tx-edit-transfer') - total) * 100) / 100;
            const entered = txEditNum('tx-edit-change-cash') + txEditNum('tx-edit-change-transfer');
            hint.textContent = change > 0.005
                ? `ต้องทอน ${txFormatBaht(change)} (กรอกแล้ว ${txFormatBaht(entered)})`
                : 'ไม่มีเงินทอน';
            hint.classList.toggle('text-red-500', change > 0.005 && Math.abs(entered - change) > 0.01);
        }
        const vt = txEl('tx-edit-vat').value;
        txEl('tx-edit-vat-summary').textContent = vt === 'VAT_7'
            ? `VAT 7% (รวมในราคาแล้ว) ${txFormatBaht(Math.round(total * 7 / 107 * 100) / 100)}`
            : vt === 'VAT_0' ? 'VAT 0%' : 'ไม่มี VAT';
    };

    const txEditSyncPaymentBlocks = () => {
        const fin = txEl('tx-edit-payment-type').value === 'จัดไฟแนนซ์';
        txEl('tx-edit-cash-block').classList.toggle('hidden', fin);
        txEl('tx-edit-finance-block').classList.toggle('hidden', !fin);
    };

    const txEditShowError = (msg) => {
        const el = txEl('tx-edit-error');
        if (!el) return;
        el.textContent = msg || '';
        el.classList.toggle('hidden', !msg);
    };

    const txEditSetMember = (id, label) => {
        txEditMemberId = id || null;
        txEl('tx-edit-member-name').textContent = label || 'ไม่ระบุสมาชิก';
        txEl('tx-edit-member-clear').classList.toggle('hidden', !id);
    };

    const openTransactionEditModal = async (txnId) => {
        if (!txEditModal) return;
        try {
            await ensureMasterDataLoaded();
            const response = await authFetch(`${API_BASE_URL}/transactions/${txnId}`);
            const result = await response.json();
            if (!result.success) {
                showToast('เกิดข้อผิดพลาดในการดึงข้อมูล: ' + result.message, 'error');
                return;
            }
            const txn = result.data;
            currentTransaction = txn;
            populateTransactionDetails(txn); // จัดการการโชว์/ซ่อนปุ่มยกเลิกบิลตามสิทธิ์ให้เหมือนเดิม

            txEl('tx-edit-receipt').textContent = txn.receipt_number || '';
            txEl('tx-edit-items').innerHTML = (txn.items || []).map(it => {
                const condText = (window.condModelText ? window.condModelText(it.condition_name, it.model_origin) : '');
                return `<div class="flex justify-between gap-3"><span class="min-w-0"><span class="block truncate">${escHtml(it.product_name)}${it.imei_sold ? ` <span class="text-body-muted font-mono text-xs">${escHtml(it.imei_sold)}</span>` : ''} × ${Number(it.quantity) || 1}</span>${condText ? `<span class="block text-xs text-body-muted">${escHtml(condText)}</span>` : ''}</span><span class="font-mono shrink-0">${txFormatBaht(it.price)}</span></div>`;
            }).join('') || '<span class="text-body-muted">-</span>';

            // สมาชิก
            const m = txn.member_id;
            if (m && typeof m === 'object') {
                txEditSetMember(m._id, `${m.prefix || ''}${m.first_name || ''} ${m.last_name || ''}`.trim() + (m.phone ? ` (${m.phone})` : ''));
            } else if (txn.deposit_customer) {
                txEditSetMember(null, `${txn.deposit_customer.name} (ลูกค้ามัดจำ — ยังไม่ผูกสมาชิก)`);
            } else {
                txEditSetMember(null, '');
            }
            txEl('tx-edit-member-search').value = '';
            txEl('tx-edit-member-results').classList.add('hidden');

            // VAT / ส่วนลด / ค่าธรรมเนียม
            txEl('tx-edit-vat').value = txn.vat_type || 'NO_VAT';
            txEl('tx-edit-discount').value = String(Number(txn.discount_display != null ? txn.discount_display : txn.discount_amount) || 0);
            txEl('tx-edit-contract-fee').value = String(Number(txn.contract_fee) || 0);
            txEl('tx-edit-icloud-fee').value = String(Number(txn.icloud_fee) || 0);

            // วิธีชำระเงิน
            const type = (txn.payment_type || txn.payment_method) === 'จัดไฟแนนซ์' ? 'จัดไฟแนนซ์' : 'ซื้อสด';
            txEl('tx-edit-payment-type').value = type;
            txEl('tx-edit-cash').value = String(Number(txn.cash_amount) || 0);
            txEl('tx-edit-transfer').value = String(Number(txn.transfer_amount) || 0);
            txEl('tx-edit-change-cash').value = '0';
            txEl('tx-edit-change-transfer').value = '0';
            const companies = (window.masterDataCache && window.masterDataCache.financeCompanies) || [];
            const sel = txEl('tx-edit-finance-company');
            const names = companies.map(c => c.name);
            if (txn.finance_company && !names.includes(txn.finance_company)) names.push(txn.finance_company);
            sel.innerHTML = '<option value="">เลือกบริษัทไฟแนนซ์...</option>' + names.map(n => `<option value="${escHtml(n)}">${escHtml(n)}</option>`).join('');
            sel.value = txn.finance_company || '';
            txEl('tx-edit-down-cash').value = String(Number(txn.finance_down_payment_cash) || 0);
            txEl('tx-edit-down-transfer').value = String(Number(txn.finance_down_payment_transfer) || 0);
            txEl('tx-edit-fee-cash').value = String(Number(txn.finance_fee_cash) || 0);
            txEl('tx-edit-fee-transfer').value = String(Number(txn.finance_fee_transfer) || 0);
            // ไม่เคยระบุ = ส่วนลดทั้งก้อนเป็นของเครื่อง
            txEl('tx-edit-discount-device').value = String(txn.discount_device != null
                ? (Number(txn.discount_device) || 0)
                : (Number(txn.discount_display != null ? txn.discount_display : txn.discount_amount) || 0));
            txEl('tx-edit-extra-cash').value = String(Number(txn.finance_extra_cash) || 0);
            txEl('tx-edit-extra-transfer').value = String(Number(txn.finance_extra_transfer) || 0);
            txEl('tx-edit-reason').value = '';
            txEditShowError('');
            txEditSyncPaymentBlocks();
            txEditRecalc();

            // ไม่มีสิทธิ์แก้ไข (มีแค่สิทธิ์ยกเลิก) = ล็อกฟอร์ม ซ่อนปุ่มบันทึก
            const editable = canEditSale();
            txEditModal.querySelectorAll('input, select').forEach(el => { el.disabled = !editable; });
            const clearBtn = txEl('tx-edit-member-clear');
            if (clearBtn) clearBtn.disabled = !editable;
            txEl('btn-save-transaction-edit').classList.toggle('hidden', !editable);

            txEditModal.classList.remove('opacity-0', 'pointer-events-none');
            const c = txEditModal.querySelector('.modal-content');
            if (c) c.classList.remove('scale-95');
        } catch (error) {
            console.error('Error opening transaction edit modal:', error);
            showToast('เกิดข้อผิดพลาดในการดึงข้อมูล', 'error');
        }
    };

    if (txEditModal) {
        const closeBtn = txEl('close-transaction-edit-btn');
        if (closeBtn) closeBtn.addEventListener('click', closeTransactionEditModal);
        ['tx-edit-vat', 'tx-edit-discount', 'tx-edit-contract-fee', 'tx-edit-icloud-fee', 'tx-edit-cash', 'tx-edit-transfer', 'tx-edit-change-cash', 'tx-edit-change-transfer'].forEach(id => {
            const el = txEl(id);
            if (el) { el.addEventListener('input', txEditRecalc); el.addEventListener('change', txEditRecalc); }
        });
        txEl('tx-edit-payment-type').addEventListener('change', txEditSyncPaymentBlocks);
        txEl('tx-edit-member-clear').addEventListener('click', () => txEditSetMember(null, ''));

        // ค้นหาสมาชิกใหม่
        let txMemberTimer;
        const txMemberSearch = txEl('tx-edit-member-search');
        const txMemberResults = txEl('tx-edit-member-results');
        txMemberSearch.addEventListener('input', () => {
            clearTimeout(txMemberTimer);
            const q = txMemberSearch.value.trim();
            if (q.length < 2) { txMemberResults.classList.add('hidden'); return; }
            txMemberTimer = setTimeout(async () => {
                try {
                    const r = await authFetch(`${API_BASE_URL}/members/search?q=${encodeURIComponent(q)}`);
                    const j = await r.json();
                    if (!j.success || !j.data || !j.data.length) { txMemberResults.classList.add('hidden'); return; }
                    txMemberResults.innerHTML = j.data.slice(0, 20).map(mm => {
                        const label = `${mm.prefix || ''}${mm.first_name || ''} ${mm.last_name || ''}`.trim();
                        return `<button type="button" class="tx-member-pick w-full text-left px-4 py-3 hover:bg-surface-chip text-sm text-ink"
                            data-id="${escHtml(mm._id)}" data-label="${escHtml(label + (mm.phone ? ` (${mm.phone})` : ''))}">
                            ${escHtml(label)} <span class="text-xs text-body-muted font-mono">${escHtml(mm.phone || '')}</span></button>`;
                    }).join('');
                    txMemberResults.classList.remove('hidden');
                } catch (e) { console.error('Member search error:', e); }
            }, 300);
        });
        txMemberResults.addEventListener('click', (e) => {
            const pick = e.target.closest('.tx-member-pick');
            if (!pick) return;
            txEditSetMember(pick.dataset.id, pick.dataset.label);
            txMemberSearch.value = '';
            txMemberResults.classList.add('hidden');
        });

        // บันทึกการแก้ไข — ส่งทุกช่องที่เกี่ยวข้อง เซิร์ฟเวอร์เทียบกับของเดิมและคำนวณยอด/บัญชี/ลูกหนี้ให้เอง
        txEl('btn-save-transaction-edit').addEventListener('click', async () => {
            if (txEditSaving || !currentTransaction) return;
            const reason = txEl('tx-edit-reason').value.trim();
            if (!reason) { txEditShowError('กรุณาระบุเหตุผลที่แก้ไข'); txEl('tx-edit-reason').focus(); return; }
            const type = txEl('tx-edit-payment-type').value;
            const body = {
                reason,
                member_id: txEditMemberId || '',
                vat_type: txEl('tx-edit-vat').value,
                discount_amount: txEditNum('tx-edit-discount'),
                contract_fee: txEditNum('tx-edit-contract-fee'),
                icloud_fee: txEditNum('tx-edit-icloud-fee'),
                payment_type: type
            };
            if (type === 'จัดไฟแนนซ์') {
                body.finance_company = txEl('tx-edit-finance-company').value;
                body.finance_down_payment_cash = txEditNum('tx-edit-down-cash');
                body.finance_down_payment_transfer = txEditNum('tx-edit-down-transfer');
                body.finance_fee_cash = txEditNum('tx-edit-fee-cash');
                body.finance_fee_transfer = txEditNum('tx-edit-fee-transfer');
                body.discount_device = Math.min(txEditNum('tx-edit-discount-device'), txEditNum('tx-edit-discount'));
                // เงินรับหน้าร้านเพิ่ม (เช่น ค่าอุปกรณ์เสริม) — พนักงานกรอกเองว่าสด/โอนเท่าไร
                body.finance_extra_cash = txEditNum('tx-edit-extra-cash');
                body.finance_extra_transfer = txEditNum('tx-edit-extra-transfer');
            } else {
                body.cash_amount = txEditNum('tx-edit-cash');
                body.transfer_amount = txEditNum('tx-edit-transfer');
                // เงินทอน — พนักงานระบุเองว่าทอนเป็นเงินสด/เงินโอนเท่าไร
                body.change_cash = txEditNum('tx-edit-change-cash');
                body.change_transfer = txEditNum('tx-edit-change-transfer');
            }
            const btn = txEl('btn-save-transaction-edit');
            const original = btn.innerHTML;
            txEditSaving = true;
            btn.disabled = true;
            btn.innerHTML = '<i class="fa-solid fa-circle-notch fa-spin"></i> กำลังบันทึก...';
            txEditShowError('');
            try {
                // PUT ห้าม retry อัตโนมัติ (authFetch retry เฉพาะ GET) — ส่งครั้งเดียว
                const response = await authFetch(`${API_BASE_URL}/transactions/${currentTransaction._id}`, {
                    method: 'PUT',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(body)
                });
                const result = await response.json();
                if (result.success) {
                    showToast(result.message || 'แก้ไขบิลสำเร็จ', result.message && result.message.includes('ไม่สำเร็จ') ? 'warning' : 'success');
                    closeTransactionEditModal();
                    loadSalesHistory();
                } else {
                    txEditShowError(result.message || 'แก้ไขบิลไม่สำเร็จ');
                }
            } catch (err) {
                console.error(err);
                txEditShowError('เกิดข้อผิดพลาดในการเชื่อมต่อ');
            } finally {
                txEditSaving = false;
                btn.disabled = false;
                btn.innerHTML = original;
            }
        });
    }

    // Advanced Filters DOM Elements
    // (ตัวกรองในพาเนลละเอียดถูกประกาศไว้ด้านบนสุดของไฟล์แล้ว)

    // Event listeners for filters
    if (salesHistorySearch) {
        let searchTimeout;
        salesHistorySearch.addEventListener('input', () => {
            clearTimeout(searchTimeout);
            searchTimeout = setTimeout(() => {
                loadSalesHistory();
            }, 500);
        });
    }

    if (salesHistoryDate) {
        salesHistoryDate.addEventListener('change', () => {
            // เลือก "กำหนดเอง" = ต้องไประบุช่วงวันที่ ซึ่งย้ายไปอยู่ในพาเนลละเอียดแล้ว จึงเปิดให้เลย
            if (salesHistoryDate.value === 'custom') openSalesHistoryFilterPanel();
            loadSalesHistory();
        });
    }

    if (salesHistoryBranch) {
        salesHistoryBranch.addEventListener('change', loadSalesHistory);
    }

    // ตัวกรองในพาเนลละเอียด — ไม่ยิงทันทีตอนเปลี่ยน รอกด "ตกลง"
    // (ไวยากรณ์เดียวกับพาเนลกรองหน้า #stock และหน้าการมัดจำ)
    if (btnSalesHistoryFilter) btnSalesHistoryFilter.addEventListener('click', openSalesHistoryFilterPanel);

    // ส่งออกบิลที่แสดงอยู่ (ตามตัวกรองปัจจุบัน) เป็น Excel / PDF
    window.bindExportMenu('sales-history-export-wrap', (format) => {
        const VAT = { NO_VAT: 'ไม่มี VAT', VAT_0: 'VAT 0%', VAT_7: 'VAT 7%' };
        window.exportTableData(format, {
            title: 'ประวัติการขาย',
            sheetName: 'ประวัติการขาย',
            header: ['เลขที่บิล', 'วันที่', 'สาขา', 'พนักงานขาย', 'สมาชิก/ลูกค้า', 'เบอร์โทร', 'ยอดรวม', 'ส่วนลด', 'VAT', 'ยอด VAT', 'วิธีชำระเงิน', 'สถานะ'],
            numCols: [6, 7, 9],
            rows: salesHistoryCache.map(t => {
                const d = buildSalesHistoryRowData(t);
                const dep = t.deposit_customer;
                const name = t.member_id ? `${t.member_id.first_name || ''} ${t.member_id.last_name || ''}`.trim() : (dep ? dep.name : '');
                const phone = t.member_id ? t.member_id.phone : (dep ? dep.phone : '');
                return [
                    t.receipt_number || '', d.dateStr, t.branch_id ? t.branch_id.name : '', t.employee_id ? t.employee_id.name : '',
                    name || '', phone || '', Number(t.total_amount) || 0, Number(t.discount_amount) || 0,
                    VAT[t.vat_type || 'NO_VAT'] || '', Number(t.vat_amount) || 0, d.paymentType, t.status || 'เสร็จสิ้น'
                ];
            })
        });
    });
    if (btnSalesHistoryFilterClose) btnSalesHistoryFilterClose.addEventListener('click', closeSalesHistoryFilterPanel);
    if (btnSalesHistoryFilterApply) {
        btnSalesHistoryFilterApply.addEventListener('click', () => {
            closeSalesHistoryFilterPanel();
            loadSalesHistory();
        });
    }
    if (btnSalesHistoryFilterReset) {
        btnSalesHistoryFilterReset.addEventListener('click', () => {
            closeSalesHistoryFilterPanel();
            resetAllSalesHistoryFilters();
        });
    }
    // คลิกพื้นที่มืดนอกพาเนล = ปิด (ไม่ใช้ค่าที่เพิ่งเลือก)
    if (salesHistoryFilterPanel) {
        salesHistoryFilterPanel.addEventListener('click', (e) => {
            if (e.target === salesHistoryFilterPanel) closeSalesHistoryFilterPanel();
        });
    }

    // Transaction detail modal close button
    if (closeTransactionDetailBtn) {
        closeTransactionDetailBtn.addEventListener('click', closeTransactionDetailModal);
    }

    // Reprint receipt button
    if (btnReprintReceipt) {
        btnReprintReceipt.addEventListener('click', () => {
            if (currentTransaction) {
                const txnToPrint = currentTransaction;
                closeTransactionDetailModal();
                setTimeout(() => {
                    openCheckoutSuccessModal(txnToPrint);
                }, 300);
            } else {
                showToast('ไม่พบข้อมูลรายการที่จะพิมพ์', 'error');
            }
        });
    }

    // ปุ่มดูใบเสร็จรับเงิน (A4, receipt-rc.html) — เปิดตรงจาก popup ไม่ต้องผ่านขั้นพิมพ์ใบเสร็จไฟล์แยก
    // currentTransaction มาจาก GET /transactions/:id ชุดเดียวกับที่ printReceipt() ใช้ จึงส่งต่อได้เลย
    // ต้อง window.open() ในจังหวะคลิกนี้ (ห้าม await ก่อน) ไม่งั้น popup blocker จะบล็อก
    const btnViewReceiptRc = document.getElementById('btn-view-receipt-rc');
    if (btnViewReceiptRc) {
        btnViewReceiptRc.addEventListener('click', () => {
            if (!currentTransaction) {
                showToast('ไม่พบข้อมูลรายการที่จะแสดง', 'error');
                return;
            }
            if (typeof window.openReceiptRcWindow !== 'function') {
                showToast('ไม่สามารถเปิดใบเสร็จรับเงินได้ กรุณารีเฟรชหน้า', 'error');
                return;
            }
            window.openReceiptRcWindow(currentTransaction, { autoPrint: false });
        });
    }

    // Cancel transaction button
    // กันกดซ้ำระหว่างรอผล: ยกเลิกบิล = คืนสต็อก ส่งซ้ำไม่ได้ (เซิร์ฟเวอร์จองสถานะแบบ atomic อีกชั้น ได้ 409 ถ้าซ้ำ)
    let cancelInFlight = false;
    if (btnCancelTransaction) {
        btnCancelTransaction.addEventListener('click', () => {
            if (currentTransaction && !cancelInFlight) {
                showPrompt('ระบุเหตุผลที่ต้องการยกเลิกบิลนี้:', '', async (reason) => {
                    if (!reason || reason.trim() === '') {
                        showToast('กรุณาระบุเหตุผล', 'warning');
                        return;
                    }
                    if (cancelInFlight) return;
                    cancelInFlight = true;
                    const originalHtml = btnCancelTransaction.innerHTML;
                    btnCancelTransaction.disabled = true;
                    btnCancelTransaction.innerHTML = '<i class="fa-solid fa-circle-notch fa-spin"></i> กำลังยกเลิก...';
                    try {
                        const response = await authFetch(`${API_BASE_URL}/transactions/${currentTransaction._id}/cancel`, {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ reason: reason.trim() })
                        });
                        const result = await response.json();
                        if (result.success) {
                            // ยกเลิกสำเร็จแต่คืนสต็อกไม่ครบ: เซิร์ฟเวอร์ส่งรายการที่ต้องปรับเองมาในข้อความ ต้องให้ผู้ใช้เห็น
                            const partial = result.message && result.message.includes('ไม่สำเร็จ');
                            showToast(partial ? result.message : 'ยกเลิกบิลขายสำเร็จ', partial ? 'warning' : 'success');
                            closeTransactionDetailModal();
                            loadSalesHistory();
                            if (typeof fetchProducts === 'function') fetchProducts();
                        } else {
                            showToast(result.message || 'เกิดข้อผิดพลาดในการยกเลิก', 'error');
                            // 409 = มีคนยกเลิกบิลนี้ไปก่อนแล้ว — โหลดรายการใหม่ให้สถานะบนจอตรงกับระบบ
                            if (response.status === 409) {
                                closeTransactionDetailModal();
                                loadSalesHistory();
                            }
                        }
                    } catch (err) {
                        console.error(err);
                        showToast('เกิดข้อผิดพลาดในการเชื่อมต่อ', 'error');
                    } finally {
                        cancelInFlight = false;
                        btnCancelTransaction.disabled = false;
                        btnCancelTransaction.innerHTML = originalHtml;
                    }
                });
            }
        });
    }

})();
