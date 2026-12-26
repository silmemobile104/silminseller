// Branch Inventory Logic (สินค้าในสาขา)
// แยกออกมาจาก script.js — โหลดแบบ dynamic เฉพาะตอนเปิดหน้า "สินค้าในสาขา" ครั้งแรกเท่านั้น
// พึ่งพา window.authFetch, window.masterDataCache, API_BASE_URL (global จาก script.js)
//
// หน้าตา iOS เรียบ + bento: สไตล์อยู่ใน style.css บล็อก .bv-* (ไม่มีแถบเปอร์เซ็นต์ บอกเป็นตัวเลขล้วน)
(function () {
    let isBranchInventoryInitialized = false;

    // ค่าคงที่ของสองแท็บ — ทุกฟังก์ชันด้านล่างรับ key ('mystock' | 'globalstock') แล้วอ่านจากตารางนี้
    // ทำให้ตรรกะค้นหา/ชิป/ตัวนับใช้โค้ดชุดเดียวร่วมกันได้ทั้งสองแท็บ
    const TABS = {
        mystock: {
            search: 'search-branch-mystock',
            type: 'filter-branch-mystock-type',
            condition: 'filter-branch-mystock-condition',
            chips: 'chips-branch-mystock',
            tbody: 'table-body-branch-mystock',
            reload: () => window.loadBranchInventoryMyStock(),
        },
        globalstock: {
            search: 'search-branch-globalstock',
            type: 'filter-branch-globalstock-type',
            condition: 'filter-branch-globalstock-condition',
            branch: 'filter-branch-globalstock-branch',
            chips: 'chips-branch-globalstock',
            tbody: 'table-body-branch-globalstock',
            reload: () => window.loadBranchInventoryGlobalStock(),
        },
    };

    // โหมดดูตัวอย่าง: ใส่ ?mock=1 ใน URL จะโหลดข้อมูลจำลอง (ไม่แตะฐานข้อมูล) — ดู js/dev-dashboard-mock.js
    const ensureMock = () => {
        if (!/[?&]mock=1\b/.test(location.search) || window.__dashMockInstalled) return Promise.resolve();
        return new Promise((resolve) => {
            const sc = document.createElement('script');
            sc.src = 'js/dev-dashboard-mock.js?v=' + Date.now();
            sc.onload = sc.onerror = () => resolve();
            document.head.appendChild(sc);
        });
    };
    // ดึงรายการสินค้า — ตอบไม่สำเร็จถือเป็นข้อผิดพลาด ไม่ปล่อยให้โครงร่างค้างบนจอ
    const getJson = async (url) => {
        await ensureMock();
        const res = await authFetch(url);
        const data = await res.json();
        if (!data.success) throw new Error(data.message || 'load failed');
        return data.data || [];
    };

    // ==========================================
    // ชิ้นส่วน UI ที่ใช้ซ้ำ (ตาม DESIGN.md ข้อ 11.5 - 11.7)
    // ==========================================

    const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

    // จำนวนคอลัมน์ของตาราง (สองแท็บมีไม่เท่ากัน) — อ่านจากหัวตารางจริง ใช้เป็น colspan ของแถวสถานะ/หัวกลุ่ม
    const colCount = (tbody) => {
        const table = tbody.closest('table');
        return table ? table.querySelectorAll('thead th').length : 1;
    };

    // แถวโครงร่างระหว่างรอข้อมูล — ต้องเรียกก่อน await เสมอ ไม่ปล่อยตารางว่าง (ข้อ 11.7)
    const renderSkeleton = (tbody, rowCount = 6) => {
        const bar = (widthClass) => `<div class="h-3.5 ${widthClass} rounded-full bg-skeleton animate-pulse"></div>`;
        const n = colCount(tbody);
        const cells = Array.from({ length: n }, (_, i) => i === 0 ? bar('w-6') : i === 1 ? bar('w-48') : bar(i >= n - 2 ? 'w-16 ml-auto' : 'w-24'));
        let html = '';
        for (let i = 0; i < rowCount; i++) {
            html += `<tr>${cells.map(c => `<td>${c}</td>`).join('')}</tr>`;
        }
        tbody.innerHTML = html;
    };

    // แถวสถานะ (ว่าง / ผิดพลาด) — แถวเดียวกินเต็มความกว้าง (ข้อ 11.7)
    const stateRow = (tbody, message) =>
        `<tr class="bv-staterow"><td colspan="${colCount(tbody)}">${message}</td></tr>`;

    const selectedText = (selectEl) => {
        if (!selectEl) return '';
        const opt = selectEl.options[selectEl.selectedIndex];
        return opt ? opt.textContent.trim() : '';
    };

    const renderChips = (key) => {
        const t = TABS[key];
        const box = document.getElementById(t.chips);
        if (!box) return;
        box.innerHTML = '';

        const searchEl = document.getElementById(t.search);
        const typeEl = document.getElementById(t.type);
        const condEl = document.getElementById(t.condition);
        const branchEl = t.branch ? document.getElementById(t.branch) : null;

        const addChip = (label, onRemove) => {
            const chip = document.createElement('button');
            chip.type = 'button';
            chip.className = 'bv-chip';
            chip.setAttribute('aria-label', `ลบตัวกรอง ${label}`);
            chip.innerHTML = `<span>${escHtml(label)}</span><i class="bi bi-x-lg" aria-hidden="true"></i>`;
            chip.addEventListener('click', onRemove);
            box.appendChild(chip);
        };

        let activeCount = 0;

        const term = (searchEl && searchEl.value || '').trim();
        if (term) {
            activeCount++;
            addChip(`ค้นหา: ${term}`, () => {
                searchEl.value = '';
                applySearch(key);
            });
        }
        if (typeEl && typeEl.value !== 'ALL') {
            activeCount++;
            addChip(`ประเภท: ${selectedText(typeEl)}`, () => {
                typeEl.value = 'ALL';
                t.reload();
            });
        }
        if (branchEl && branchEl.value !== 'ALL') {
            activeCount++;
            addChip(`ที่จัดเก็บ: ${branchEl.value}`, () => {
                branchEl.value = 'ALL';
                t.reload();
            });
        }
        if (condEl && condEl.value !== 'ALL') {
            activeCount++;
            addChip(`สภาพ: ${selectedText(condEl).replace(/^สภาพ:\s*/, '')}`, () => {
                condEl.value = 'ALL';
                t.reload();
            });
        }

        // ตัวกรองจากลิ้นชัก "เพิ่มเติม"
        const a = adv[key];
        const range = (min, max) => `${min !== '' ? Number(min).toLocaleString() : '0'} - ${max !== '' ? Number(max).toLocaleString() : 'ไม่จำกัด'}`;
        const advChip = (label, clear) => { activeCount++; addChip(label, () => { clear(); t.reload(); }); };
        if (a.kind && key !== 'mystock') advChip(`ชนิด: ${a.kind === 'device' ? 'เครื่อง' : 'อุปกรณ์เสริม'}`, () => { a.kind = ''; });
        if (a.model) advChip(`รุ่น: ${a.model}`, () => { a.model = ''; });
        if (a.name) advChip(`ชื่อ: ${a.name}`, () => { a.name = ''; });
        if (a.color) advChip(`สี: ${a.color}`, () => { a.color = ''; });
        if (a.capacity) advChip(`ความจุ: ${a.capacity}`, () => { a.capacity = ''; });
        if (a.priceMin !== '' || a.priceMax !== '') advChip(`ราคาขาย: ฿${range(a.priceMin, a.priceMax)}`, () => { a.priceMin = ''; a.priceMax = ''; });
        if (a.qtyMin !== '' || a.qtyMax !== '') advChip(`จำนวนคงเหลือ: ${range(a.qtyMin, a.qtyMax)}`, () => { a.qtyMin = ''; a.qtyMax = ''; });
        updateAdvBadge(key);

        // ปุ่มล้างทั้งหมดโผล่เมื่อมีตัวกรองมากกว่า 1 ตัวเท่านั้น (ข้อ 11.5)
        if (activeCount > 1) {
            const clearBtn = document.createElement('button');
            clearBtn.type = 'button';
            clearBtn.className = 'bv-chip bv-chip--clear';
            clearBtn.textContent = 'ล้างทั้งหมด';
            clearBtn.addEventListener('click', () => {
                if (searchEl) searchEl.value = '';
                if (typeEl) typeEl.value = 'ALL';
                if (condEl) condEl.value = 'ALL';
                if (branchEl) branchEl.value = 'ALL';
                adv[key] = emptyAdv();
                t.reload();
            });
            box.appendChild(clearBtn);
        }
    };


    // ค้นหาแบบซ่อน/แสดงแถวที่เรนเดอร์ไว้แล้ว (ไม่ยิง API ใหม่)
    // ค้นจาก data-search ของแถว (ชื่อ/รหัส/สาขา/IMEI) ไม่ใช่ข้อความที่เห็น — IMEI ไม่ได้แสดงในตารางแต่ยังค้นเจอ
    const applySearch = (key) => {
        const t = TABS[key];
        const tbody = document.getElementById(t.tbody);
        const input = document.getElementById(t.search);
        if (!tbody || !input) return;

        const term = input.value.toLowerCase().trim();
        tbody.querySelectorAll('tr.item-row').forEach(row => {
            row.style.display = (!term || (row.dataset.search || '').includes(term)) ? '' : 'none';
        });

        applySort(key);
        renumber(key);
        renderChips(key);
    };

    // ==========================================
    // กลุ่ม เครื่อง / อุปกรณ์เสริม + เลขลำดับ
    // ==========================================

    const GROUPS = [
        { kind: 'device', label: 'เครื่อง', icon: 'fa-mobile-screen' },
        { kind: 'accessory', label: 'อุปกรณ์เสริม', icon: 'fa-headphones' },
    ];

    // สินค้าไม่มีฟิลด์ item_kind — ใช้กติกาเดียวกับหน้าขาย (checkIsDevice ใน script.js):
    // เครื่อง = มีความจุ/สภาพ/IMEI หรือชื่อประเภทเป็นยี่ห้อ/รุ่นเครื่อง ที่เหลือคืออุปกรณ์เสริม
    const kindOf = (p) => {
        if (!p) return 'device';
        if (typeof window.checkIsDevice === 'function') {
            return window.checkIsDevice(p.type_id ? p.type_id.name : '', p) ? 'device' : 'accessory';
        }
        return (p.type_id && p.type_id.name === 'อุปกรณ์เสริม') ? 'accessory' : 'device';
    };

    // ==========================================
    // เรียงลำดับด้วยการกดหัวคอลัมน์ (เรียงภายในแต่ละกลุ่ม)
    // ==========================================

    const sortState = { mystock: null, globalstock: null };
    const SORTERS = {
        code: (a, b) => (a.dataset.code || '').localeCompare(b.dataset.code || '', 'th', { numeric: true }),
        name: (a, b) => (a.dataset.name || '').localeCompare(b.dataset.name || '', 'th'),
        price: (a, b) => Number(a.dataset.price) - Number(b.dataset.price),
        qty: (a, b) => Number(a.dataset.qty) - Number(b.dataset.qty),
    };

    const applySort = (key) => {
        const s = sortState[key];
        const tbody = document.getElementById(TABS[key].tbody);
        if (!tbody) return;

        document.querySelectorAll(`#content-branch-${key} th[data-sort]`).forEach(th => {
            const arrow = th.querySelector('.sort-arrow');
            th.setAttribute('aria-sort', s && s.by === th.dataset.sort ? (s.dir === 1 ? 'ascending' : 'descending') : 'none');
            if (arrow) arrow.textContent = s && s.by === th.dataset.sort ? (s.dir === 1 ? '▲' : '▼') : '';
        });
        if (!s) return;

        // แยกเป็นช่วงตามหัวกลุ่ม แล้วเรียงเฉพาะแถวข้อมูลในช่วงนั้น
        const segments = [];
        let cur = null;
        Array.from(tbody.children).forEach(tr => {
            if (tr.classList.contains('group-row')) { cur = { header: tr, rows: [] }; segments.push(cur); }
            else if (tr.classList.contains('item-row') && cur) cur.rows.push(tr);
        });
        segments.forEach(seg => {
            seg.rows.sort((a, b) => s.dir * SORTERS[s.by](a, b)).forEach(tr => tbody.appendChild(tr));
        });
        // เอาหัวกลุ่มกลับมาไว้หน้าแถวของตัวเอง
        segments.forEach(seg => seg.rows.length && tbody.insertBefore(seg.header, seg.rows[0]));
    };

    const groupRow = (g, cols) => {
        const tr = document.createElement('tr');
        tr.className = 'group-row hidden'; // ซ่อนแถวหัวกลุ่ม แต่ยังเก็บไว้ใช้จัดลำดับ เรียง และนับในชื่อการ์ด
        tr.dataset.label = g.label;
        tr.innerHTML = `<td colspan="${cols}" class="px-6 py-3 text-ink font-semibold text-sm">
            <i class="fa-solid ${g.icon} text-body-muted mr-2" aria-hidden="true"></i>${escHtml(g.label)}
            <span class="group-count ml-2 text-xs font-normal text-body-muted"></span></td>`;
        return tr;
    };

    // ใส่แถวทีละกลุ่ม (เครื่องก่อน อุปกรณ์เสริมตามหลัง) โดยคงลำดับเดิมในแต่ละกลุ่ม
    const appendGrouped = (frag, tbody, list, getKind, makeRow) => {
        const cols = colCount(tbody);
        GROUPS.forEach(g => {
            const part = list.filter(x => getKind(x) === g.kind);
            if (!part.length) return;
            frag.appendChild(groupRow(g, cols));
            part.forEach(x => frag.appendChild(makeRow(x)));
        });
    };

    // ตัวเลขลำดับนับใหม่ในแต่ละกลุ่ม เฉพาะแถวที่มองเห็น (หลังค้นหา) และซ่อนหัวกลุ่มที่ไม่มีแถวเหลือ
    const renumber = (key) => {
        const tbody = document.getElementById(TABS[key].tbody);
        if (!tbody) return;
        let header = null, n = 0;
        const parts = []; // ข้างชื่อการ์ด เช่น "เครื่อง 1,130 · อุปกรณ์เสริม 7"
        const closeGroup = () => {
            if (!header) return;
            header.style.display = n ? '' : 'none';
            const c = header.querySelector('.group-count');
            if (c) c.textContent = `${n} รายการ`;
            if (n) parts.push(`${header.dataset.label || ''} ${n.toLocaleString('th-TH')}`);
        };
        Array.from(tbody.children).forEach(tr => {
            if (tr.classList.contains('group-row')) {
                closeGroup();
                header = tr;
                n = 0;
            } else if (tr.classList.contains('item-row') && tr.style.display !== 'none') {
                n++;
                const idx = tr.querySelector('.idx-cell');
                if (idx) idx.textContent = n;
            }
        });
        closeGroup();
        const sum = document.getElementById(`summary-branch-${key}`);
        if (sum) sum.textContent = parts.join(' · ');
    };

    // ==========================================
    // สูตรเซลล์
    // ==========================================

    // จุดสีประจำแถว — ตัวสร้างอยู่ที่ window.productColorDot ใน script.js ที่เดียว ใช้ร่วมกับ #stock
    const colorDot = (colorName, colorDoc) =>
        (window.productColorDot ? window.productColorDot(colorName, colorDoc) : '');

    const idxCell = () => '<td class="idx-cell bv-idx"></td>';
    const codeCell = (p) => `<td class="bv-muted bv-code">${esc(p.product_code || '-')}</td>`;

    // ชื่อสินค้า + ความจุ/สี/สภาพ — ตารางกว้างแยกเป็นคอลัมน์ (.bv-spec) ตารางแคบรวมไว้ใต้ชื่อ (.bv-sub-sm) สลับด้วย CSS
    const nameCell = (p, transferring = false) => {
        const color = nameOf(p, 'color_id', '');
        const cap = nameOf(p, 'capacity_id', ''), type = nameOf(p, 'type_id', '');
        // เครื่องมือสองที่มาจากใบสั่งซื้อจะมีชนิดโมเดล (ไทย/นอก) ติดมาด้วย — แสดงต่อท้ายสภาพ
        const cond = [nameOf(p, 'condition_id', ''), p.model_origin ? `โมเดล${p.model_origin}` : ''].filter(Boolean).join(' · ');
        const dot = colorDot(color, p.color_id);
        const sub = [cap, color, cond, type].filter(Boolean).join(' · ');
        return `
            <td class="bv-namecell"><div class="bv-name">
                <span class="bv-dot-sm">${dot}</span>
                <div><p class="bv-main">${esc(p.name || 'ไม่ระบุชื่อ')}</p><p class="bv-sub bv-type">${esc(type)}</p><p class="bv-sub bv-sub-sm">${esc(sub)}</p><p class="bv-sub bv-code-sm">${esc(p.product_code || '-')}</p></div>
                ${transferring ? '<span class="st-pill st-pill--muted"><i class="st-dot"></i>กำลังโอน</span>' : ''}
            </div></td>
            <td class="bv-spec">${esc(cap || '-')}</td>
            <td class="bv-spec">${color ? `<span class="bv-color">${dot}${esc(color)}</span>` : '-'}</td>
            <td class="bv-spec">${esc(cond || '-')}</td>`;
    };

    // ทั้งสองแท็บแสดงราคาต้นทุน (useCost)
    const unitPrice = (p, useCost) => Number(useCost ? p.cost_price : p.selling_price) || 0;
    const priceCell = (p, useCost) => `<td class="bv-r">฿${unitPrice(p, useCost).toLocaleString()}</td>`;
    // จำนวนคงเหลือ + คอลัมน์ "หน่วยนับ" แยกอีกช่อง (หัวตารางอยู่ใน views/branch-inventory.html ต้องมีคู่กันเสมอ)
    const qtyCell = (qty, unit) => `<td class="bv-r"><b class="bv-qty">${Number(qty).toLocaleString()}</b></td><td class="bv-unit-col">${esc(unit || 'ชิ้น')}</td>`;

    const buildRow = (cells, searchText, p, qty, extra = {}) => {
        const tr = document.createElement('tr');
        // ข้อมูลดิบของแถว ไว้ให้ปุ่มส่งออกใช้ (ไม่ต้องไปแกะจาก HTML)
        const g = GROUPS.find(x => x.kind === kindOf(p));
        tr._rec = { p, qty, group: g ? g.label : '', imeis: extra.imeis || p.imeis || [], branch: extra.branch || '' };
        tr.className = 'item-row';
        tr.dataset.search = searchText.toLowerCase();
        tr.dataset.code = p.product_code || '';
        tr.dataset.name = p.name || '';
        tr.dataset.price = unitPrice(p, extra.useCost);
        tr.dataset.qty = qty;
        tr.innerHTML = cells;
        return tr;
    };

    const byName = (a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'th')
        || String(a.product_code || '').localeCompare(String(b.product_code || ''));

    const matchesFilters = (p, typeFilter, condFilter) => {
        if (typeFilter !== 'ALL' && (p.type_id ? p.type_id.name : '') !== typeFilter) return false;
        if (condFilter !== 'ALL') {
            const condName = p.condition_id ? p.condition_id.name : '';
            if (condName.replace(/\s+/g, '') !== condFilter.replace(/\s+/g, '')) return false;
        }
        return true;
    };

    // ==========================================
    // ตัวกรองเพิ่มเติม (ลิ้นชัก "เพิ่มเติม" เหมือน #stock) + ส่งออกเป็นตาราง
    // ==========================================

    const emptyAdv = () => ({ kind: '', model: '', name: '', color: '', capacity: '', priceMin: '', priceMax: '', qtyMin: '', qtyMax: '' });
    const adv = { mystock: emptyAdv(), globalstock: emptyAdv() };
    const modelNames = { mystock: [], globalstock: [] }; // รุ่นที่มีของจริง ไว้เติมตัวเลือก "รุ่น"
    let advKey = 'mystock'; // แท็บที่ลิ้นชักกำลังแก้ไขอยู่

    const advCount = (key) => {
        const a = adv[key];
        let n = 0;
        const t = TABS[key];
        [t.type, t.condition, t.branch].forEach(id => { const el = id && document.getElementById(id); if (el && el.value !== 'ALL') n++; });
        if (a.kind && key !== 'mystock') n++; // แท็บแรกบอกด้วยปุ่มสลับชนิดอยู่แล้ว ไม่นับซ้ำ
        if (a.model) n++;
        if (a.name) n++;
        if (a.color) n++;
        if (a.capacity) n++;
        if (a.priceMin !== '' || a.priceMax !== '') n++;
        if (a.qtyMin !== '' || a.qtyMax !== '') n++;
        return n;
    };

    const updateAdvBadge = (key) => {
        const el = document.getElementById(`btn-branch-adv-text-${key}`);
        if (!el) return;
        const n = advCount(key);
        el.textContent = n > 0 ? `กรอง (${n})` : 'กรอง';
    };

    // กรองด้วยค่าจากลิ้นชัก — qty คือจำนวนที่ตารางแสดงจริงของแถวนั้น (แท็บ 2 คือจำนวนของสาขานั้น)
    // ตัวกรองเดือน (YYYY-MM) ตามวันที่สินค้าถูกสร้างเข้าระบบ — ว่าง = ทุกเดือน ใช้ร่วมทั้งสองมุมมอง
    const monthKey = (x) => `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}`;
    const monthOf = (d) => { const x = new Date(d); return isNaN(x) ? '' : monthKey(x); };
    let monthFilter = monthKey(new Date()); // ค่าเริ่มต้น = เดือนปัจจุบัน
    const matchesAdv = (p, qty, key, ignoreKind = false) => {
        const a = adv[key];
        if (monthFilter && monthOf(p.createdAt) !== monthFilter) return false;
        if (!ignoreKind && a.kind && kindOf(p) !== a.kind) return false;
        if (a.model && String(p.name || '') !== a.model) return false;
        if (a.name && !String(p.name || '').toLowerCase().includes(a.name.toLowerCase())) return false;
        if (a.color && (p.color_id ? p.color_id.name : '') !== a.color) return false;
        if (a.capacity && (p.capacity_id ? p.capacity_id.name : '') !== a.capacity) return false;
        const price = Number(p.selling_price) || 0;
        if (a.priceMin !== '' && price < Number(a.priceMin)) return false;
        if (a.priceMax !== '' && price > Number(a.priceMax)) return false;
        if (a.qtyMin !== '' && qty < Number(a.qtyMin)) return false;
        if (a.qtyMax !== '' && qty > Number(a.qtyMax)) return false;
        return true;
    };

    const advPanel = () => document.getElementById('branch-adv-panel');
    const advContent = () => document.getElementById('branch-adv-panel-content');

    // ชิปแบบเลือกได้ค่าเดียว (ค่าว่าง = ทั้งหมด) — ค่าที่เลือกดูจาก aria-pressed
    const renderAdvPills = (containerId, items, current, kind) => {
        const box = document.getElementById(containerId);
        if (!box) return;
        const all = [{ value: '', label: 'ทั้งหมด' }, ...items];
        box.innerHTML = all.map(it => {
            const on = it.value === current;
            const swatch = kind === 'color' && it.value
                ? `<span class="w-4 h-4 rounded-full shrink-0 border border-gray-400" style="background-color:${esc(it.hex)}"></span>` : '';
            return `<button type="button" data-value="${esc(it.value)}" aria-pressed="${on}" class="bv-fpill">${swatch}${esc(it.label)}</button>`;
        }).join('');
    };

    // อ่านค่าที่เลือกในกลุ่มชิป — ใช้ aria-pressed เป็นตัวเก็บสถานะ
    const pickedValue = (containerId) => {
        const on = document.querySelector(`#${containerId} button[aria-pressed="true"]`);
        return on ? on.dataset.value : '';
    };

    const fillAdvPanel = (key) => {
        const a = adv[key];
        const md = window.masterDataCache || {};
        const colors = (md.productColors || []).map(c => ({
            value: c.name, label: c.name,
            hex: window.productColorHex ? window.productColorHex(c.name, c) : '#888888',
        }));
        const caps = (md.productCapacities || []).map(c => ({ value: c.name, label: c.name }));
        // ชนิด / กลุ่มสินค้า / สภาพ / ที่จัดเก็บ — ค่าจริงเก็บอยู่ใน <select> ของแท็บ (ซ่อนไว้ในแถบควบคุม)
        const t = TABS[key];
        const fromSelect = (id) => {
            const el = id && document.getElementById(id);
            if (!el) return { items: [], cur: '' };
            return {
                items: Array.from(el.options).filter(o => o.value !== 'ALL').map(o => ({ value: o.value, label: o.textContent.replace(/^[^:]+:\s*/, '') })),
                cur: el.value === 'ALL' ? '' : el.value,
            };
        };
        renderAdvPills('branch-adv-kind', GROUPS.map(g => ({ value: g.kind, label: g.label })), a.kind, 'kind');
        const typeSel = document.getElementById(t.type);
        const types = (window.masterDataCache && window.masterDataCache.productTypes) || [];
        if (typeSel && typeSel.options.length <= 1 && types.length) {
            typeSel.innerHTML = '<option value="ALL">ประเภท: ทั้งหมด</option>' + types.map(x => `<option value="${esc(x.name)}">${esc(x.name)}</option>`).join('');
        }
        const ty = fromSelect(t.type), co = fromSelect(t.condition), br = fromSelect(t.branch);
        renderAdvPills('branch-adv-type', ty.items, ty.cur, 'type');
        renderAdvPills('branch-adv-cond', co.items, co.cur, 'cond');
        const brEl = document.getElementById('branch-adv-branch');
        brEl.innerHTML = '<option value="">ทุกที่จัดเก็บ</option>' + br.items.map(i => `<option value="${esc(i.value)}">${esc(i.label)}</option>`).join('');
        brEl.value = br.cur;
        document.getElementById('branch-adv-branch-wrap')?.classList.toggle('hidden', !t.branch);
        renderAdvPills('branch-adv-color', colors, a.color, 'color');
        renderAdvPills('branch-adv-capacity', caps, a.capacity, 'capacity');
        const modelEl = document.getElementById('branch-adv-model');
        const names = (!a.model || modelNames[key].includes(a.model)) ? modelNames[key] : [a.model, ...modelNames[key]];
        modelEl.innerHTML = '<option value="">ทุกรุ่น</option>' + names.map(n => `<option value="${esc(n)}">${esc(n)}</option>`).join('');
        modelEl.value = a.model;
        document.getElementById('branch-adv-name').value = a.name;
        document.getElementById('branch-adv-price-min').value = a.priceMin;
        document.getElementById('branch-adv-price-max').value = a.priceMax;
        document.getElementById('branch-adv-qty-min').value = a.qtyMin;
        document.getElementById('branch-adv-qty-max').value = a.qtyMax;
        const s = sortState[key];
        document.getElementById('branch-adv-sort').value = s && ['price', 'qty'].includes(s.by) ? `${s.by}:${s.dir}` : '';
    };

    const openAdvPanel = (key) => {
        advKey = key;
        fillAdvPanel(key);
        const panel = advPanel();
        if (!panel) return;
        panel.classList.remove('opacity-0', 'pointer-events-none');
        advContent()?.classList.remove('translate-x-full');
        advContent()?.focus();
    };

    const closeAdvPanel = () => {
        advPanel()?.classList.add('opacity-0', 'pointer-events-none');
        advContent()?.classList.add('translate-x-full');
    };

    const applyAdvPanel = () => {
        const val = (id) => document.getElementById(id).value.trim();
        const t = TABS[advKey];
        const setSel = (id, v) => { const el = id && document.getElementById(id); if (el) el.value = v || 'ALL'; };
        setSel(t.type, pickedValue('branch-adv-type'));
        setSel(t.condition, pickedValue('branch-adv-cond'));
        setSel(t.branch, document.getElementById('branch-adv-branch').value);
        adv[advKey] = {
            kind: pickedValue('branch-adv-kind'),
            model: document.getElementById('branch-adv-model').value,
            name: val('branch-adv-name'),
            color: pickedValue('branch-adv-color'),
            capacity: pickedValue('branch-adv-capacity'),
            priceMin: val('branch-adv-price-min'),
            priceMax: val('branch-adv-price-max'),
            qtyMin: val('branch-adv-qty-min'),
            qtyMax: val('branch-adv-qty-max'),
        };
        const [by, dir] = (document.getElementById('branch-adv-sort').value || '').split(':');
        sortState[advKey] = by ? { by, dir: Number(dir) } : null;
        closeAdvPanel();
        TABS[advKey].reload();
    };

    const resetAdv = (key) => {
        [TABS[key].type, TABS[key].condition, TABS[key].branch].forEach(id => { const el = id && document.getElementById(id); if (el) el.value = 'ALL'; });
        adv[key] = emptyAdv();
        sortState[key] = null;
    };

    // ส่งออกเฉพาะแถวที่มองเห็นอยู่ (หลังกรอง + ค้นหา) ตามลำดับที่เห็นบนจอ เป็นไฟล์ .xlsx
    const exportTable = async (key, format = 'xlsx') => {
        const tbody = document.getElementById(TABS[key].tbody);
        const rows = tbody ? Array.from(tbody.querySelectorAll('tr.item-row')).filter(r => r.style.display !== 'none' && r._rec) : [];
        if (rows.length === 0) {
            if (typeof showToast === 'function') showToast('ไม่มีข้อมูลให้ส่งออก', 'error');
            return;
        }
        const isGlobal = key === 'globalstock';
        const header = ['ลำดับ', 'กลุ่ม', 'รหัสสินค้า', 'ชื่อสินค้า', 'ประเภท', 'ความจุ', 'สี', 'สภาพ',
            ...(isGlobal ? ['ที่จัดเก็บ'] : []), 'คงเหลือ', 'หน่วย', 'ราคาต้นทุน', 'IMEI'];
        let n = 0, lastGroup = '';
        const data = rows.map(tr => {
            const r = tr._rec;
            const p = r.p;
            if (r.group !== lastGroup) { n = 0; lastGroup = r.group; }
            n++;
            return [n, r.group, p.product_code || '', p.name || '',
                p.type_id ? p.type_id.name : '', p.capacity_id ? p.capacity_id.name : '',
                p.color_id ? p.color_id.name : '', p.condition_id ? p.condition_id.name : '',
                ...(isGlobal ? [r.branch] : []),
                r.qty, (p.unit_id && p.unit_id.name) || 'ชิ้น', unitPrice(p, true), (r.imeis || []).join(', ')];
        });
        const stamp = new Date().toISOString().slice(0, 10);
        if (format === 'pdf') {
            // PDF: เปิดหน้าพิมพ์ให้เลือก "บันทึกเป็น PDF" — ใช้ฟอนต์ไทยของระบบ ไม่ต้องฝังฟอนต์เอง
            const title = isGlobal ? 'สินค้าและราคาสาขาอื่น' : 'สินค้าในสาขาของฉัน';
            const num = new Set(['ลำดับ', 'ราคาขาย', 'ราคาต้นทุน', 'คงเหลือ']);
            const w = window.open('', '_blank');
            if (!w) { if (typeof showToast === 'function') showToast('เบราว์เซอร์บล็อกหน้าต่างพิมพ์ กรุณาอนุญาตป๊อปอัป', 'error'); return; }
            const th = header.map(h => `<th class="${num.has(h) ? 'r' : ''}">${esc(h)}</th>`).join('');
            const tr = data.map(d => `<tr>${d.map((v, i) => `<td class="${num.has(header[i]) ? 'r' : ''}">${esc(num.has(header[i]) && typeof v === 'number' ? v.toLocaleString('th-TH') : v)}</td>`).join('')}</tr>`).join('');
            w.document.write(`<!DOCTYPE html><html lang="th"><head><meta charset="utf-8"><title>${esc(title)}_${stamp}</title>
<link rel="stylesheet" href="${location.origin}/vendor/fonts/fonts.css?v=2">
<style>@page{size:A4 landscape;margin:10mm}body{font-family:'Sarabun','Prompt',sans-serif;color:#111;font-size:11px}
h1{font-size:16px;margin:0 0 4px}p{margin:0 0 10px;color:#555}table{width:100%;border-collapse:collapse}
th,td{border:1px solid #bbb;padding:4px 6px;text-align:left}th{background:#eee}thead{display:table-header-group}tr{page-break-inside:avoid}.r{text-align:right}</style></head>
<body><h1>${esc(title)}</h1><p>วันที่ ${esc(new Date().toLocaleDateString('th-TH'))} · ${data.length} รายการ</p>
<table><thead><tr>${th}</tr></thead><tbody>${tr}</tbody></table></body></html>`);
            w.document.close();
            const go = () => { w.focus(); w.print(); };
            (w.document.fonts && w.document.fonts.ready ? w.document.fonts.ready : Promise.resolve()).then(() => setTimeout(go, 300));
            return;
        }
        const fileName = `${isGlobal ? 'สต็อกทุกสาขา' : 'สินค้าในสาขาของฉัน'}_${stamp}.xlsx`;
        try {
            await window.ensureXlsxLoaded();
            const ws = XLSX.utils.aoa_to_sheet([header, ...data]);
            ws['!cols'] = header.map((h, i) => ({ wch: Math.min(40, Math.max(h.length + 2, ...data.map(d => String(d[i] ?? '').length + 2))) }));
            const wb = XLSX.utils.book_new();
            XLSX.utils.book_append_sheet(wb, ws, 'สต็อก');
            XLSX.writeFile(wb, fileName);
            if (typeof showToast === 'function') showToast(`ส่งออก ${data.length} รายการเรียบร้อย`, 'success');
        } catch (err) {
            console.error(err);
            if (typeof showToast === 'function') showToast('ส่งออกไม่สำเร็จ กรุณาลองใหม่', 'error');
        }
    };

    // ==========================================
    // แท็บ 3: แดชบอร์ดสต็อก 
    // บอกเป็นตัวเลขเรียงอันดับ ไม่มีแถบ/เปอร์เซ็นต์ · อันดับ 1 เป็นสีเหลือง
    // ==========================================

    const dash = { scope: 'mine', seq: 0 };
    const fmt = (n) => Number(n || 0).toLocaleString('en-US');
    const baht = (n) => `฿${Math.round(n || 0).toLocaleString('en-US')}`;
    const LOW_DEVICE = 3, LOW_ACCESSORY = 5; // เหลือไม่เกินเท่านี้ = ใกล้หมด
    const thDate = (d) => { const x = new Date(d); return isNaN(x) ? '-' : x.toLocaleDateString('th-TH', { day: 'numeric', month: 'short', year: 'numeric' }); };

    // ดึงข้อมูล: rows = (สินค้า × สาขา) ที่มีของ · products = สินค้าทั้งหมดที่ API ส่งมา (ไว้หาสินค้าหมด)
    // สาขาของผู้ใช้ — แอดมิน/ผู้จัดการเรียก /products เฉยๆ จะได้ "ทุกสาขา" ต้องระบุ branch_id เอง
    const myBranchId = () => {
        try {
            const u = JSON.parse(localStorage.getItem('silmin_user') || '{}');
            const b = u.branch_id || u.branch;
            return b ? String(b._id || b) : '';
        } catch (e) { return ''; }
    };
    const myProductsUrl = () => {
        const id = myBranchId();
        return id ? `${API_BASE_URL}/products?branch_id=${encodeURIComponent(id)}` : `${API_BASE_URL}/products`;
    };

    // ทุกส่วนของแดชบอร์ดนับ "ต่อสาขา" ด้วยกติกาเดียวกันทั้งสองขอบเขต
    // ทุกสาขา = ผลรวมของทุกสาขา → ตัวเลขของสาขาใดสาขาหนึ่งต้องไม่มากกว่าทุกสาขาเสมอ
    //   rows      = (สินค้า × สาขา) ที่มีของ
    //   outRows   = (สินค้า × สาขา) ที่สาขานั้นมีรายการสต็อกแต่เหลือ 0
    //   transfers = สินค้าที่กำลังโอน (แถวสังเคราะห์ is_transferring จาก /products)
    const dashData = async (scope) => {
        if (scope === 'all') {
            // /products ไม่ระบุสาขา: แอดมินได้รายการโอนของทุกสาขา พนักงานทั่วไปได้เฉพาะที่เข้าสาขาตัวเอง
            const [products, live] = await Promise.all([
                getJson(`${API_BASE_URL}/products/global-stock`),
                getJson(`${API_BASE_URL}/products`).catch(() => []),
            ]);
            const outRows = [];
            products.forEach(p => (p.stock_balances || []).forEach(b => {
                if (!(Number(b.quantity) > 0)) outRows.push({ p, branch: b.branch_id ? (b.branch_id.name || 'ไม่ทราบสาขา') : 'ไม่ทราบสาขา' });
            }));
            return { rows: expandBranchRows(products), outRows, transfers: live.filter(p => p.is_transferring === true), products };
        }
        if (!myBranchId()) throw new Error('NO_BRANCH');
        const products = await getJson(myProductsUrl());
        const stockRows = products.filter(p => !p.is_transferring);
        const seen = new Set();
        const outRows = stockRows.filter(p => !(Number(p.quantity) > 0) && !seen.has(String(p._id)) && seen.add(String(p._id))).map(p => ({ p, branch: '' }));
        return {
            rows: stockRows.filter(p => Number(p.quantity || 0) > 0 && myQty(p) > 0).map(p => ({ p, qty: myQty(p), branch: '' })),
            outRows,
            transfers: products.filter(p => p.is_transferring === true),
            products,
        };
    };

    const nameOf = (m, k, fb) => (m && m[k] && m[k].name) || fb;
    const fullName = (p) => [p.name || 'ไม่ระบุชื่อ', nameOf(p, 'capacity_id', ''), nameOf(p, 'condition_id', '')].filter(Boolean).join(' · ');

    const summarize = (rows) => {
        const s = { pieces: 0, value: 0, cost: 0, models: new Map(), cond: new Map(), cap: new Map(), branch: new Map() };
        const bump = (m, k, q, extra) => { const e = m.get(k) || { qty: 0, ...extra }; e.qty += q; m.set(k, e); };
        rows.forEach(({ p, qty, branch }) => {
            const price = Number(p.selling_price) || 0;
            s.pieces += qty;
            s.value += qty * price;
            s.cost += qty * (Number(p.cost_price) || 0);
            bump(s.models, p.name || 'ไม่ระบุชื่อ', qty);
            bump(s.cond, nameOf(p, 'condition_id', 'ไม่ระบุ'), qty);
            bump(s.cap, nameOf(p, 'capacity_id', 'ไม่ระบุ'), qty);
            if (branch) bump(s.branch, branch, qty);
        });
        return s;
    };
    const list = (m) => [...m.entries()].map(([label, e]) => ({ label, ...e }));
    const byQty = (a, b) => b.qty - a.qty || a.label.localeCompare(b.label, 'th');

    // ---- ชิ้นส่วน ----
    // หนึ่งแถว = ชื่อ + ข้อความรองสีเทา ซ้าย / ตัวเลขหรือสถานะ ขวา
    const row = (main, sub, right, cls = '') => `
        <li class="bv-li ${cls}"><div><p class="bv-main">${esc(main)}</p>${sub ? `<p class="bv-sub">${esc(sub)}</p>` : ''}</div>${right}</li>`;
    const num = (n, unit = '') => `<span class="bv-num">${fmt(n)}${unit ? ` <span class="bv-sub">${esc(unit)}</span>` : ''}</span>`;
    const listCard = (span, title, rows, empty, count = null) => `
        <section class="bv-card ${span}">
            <div class="bv-card-head"><h4>${esc(title)}</h4>${count == null ? '' : `<span class="bv-count">${fmt(count)}</span>`}</div>
            ${rows.length
                ? `<ul class="bv-scroll bv-list" tabindex="0" aria-label="${esc(title)}">${rows.join('')}</ul>`
                : `<p class="bv-empty">${esc(empty)}</p>`}
        </section>`;
    const kpiCard = (span, title, icon, value, unit, foot) => `
        <section class="bv-card bv-kpi ${span}">
            <div class="bv-kpi-top"><h4>${esc(title)}</h4><span class="bv-ico"><i class="${icon}" aria-hidden="true"></i></span></div>
            <p class="bv-value"><span>${value}</span>${unit ? `<span class="bv-unit">${esc(unit)}</span>` : ''}</p>
            <p class="bv-foot">${esc(foot)}</p>
        </section>`;
    const stateCard = (message) => `<section class="bv-card bv-s30"><p class="bv-empty">${esc(message)}</p></section>`;

    // สภาพ → กลุ่ม มือ 1 / มือ 2 / ไม่ระบุ (ชื่อสภาพที่ขึ้นต้นด้วย "มือ2" ทุกแบบรวมเป็นมือ 2)
    const condGroup = (name) => { const n = String(name).replace(/\s+/g, ''); return n.startsWith('มือ1') ? 'new' : n.startsWith('มือ2') ? 'used' : 'other'; };
    const capNum = (label) => { const m = String(label).match(/([\d.]+)\s*(T|TB|G|GB)?/i); if (!m) return 1e9; const v = parseFloat(m[1]); return /^T/i.test(m[2] || '') ? v * 1000 : v; };

    const renderDashboard = ({ rows, outRows, transfers }) => {
        const body = document.getElementById('dash-body');
        if (!body) return;
        const isAll = dash.scope === 'all';
        const D = summarize(rows.filter(r => kindOf(r.p) === 'device'));
        const A = summarize(rows.filter(r => kindOf(r.p) === 'accessory'));
        const total = D.pieces + A.pieces;

        // อันดับ 1 เป็นสีเหลือง (จำนวนเท่ากับอันดับ 1 ก็นับ)
        const ranked = (items, unit) => {
            const top = Math.max(0, ...items.map(i => i.qty));
            return items.map(i => row(i.label, i.sub, num(i.qty, unit), i.qty === top ? 'is-top' : ''));
        };

        // ใกล้หมด: นับ "ต่อสาขา" เสมอ — สาขาของฉัน = รุ่นที่สาขานี้เหลือน้อย, ทุกสาขา = รุ่น×สาขา ที่เหลือน้อย
        // ถ้ารวมทุกสาขาก่อนแล้วค่อยเทียบ รุ่นที่สาขาเราเหลือ 1 แต่สาขาอื่นมีเยอะจะหลุดจากรายการ
        const lowOf = (kind, limit, unit) => {
            const m = new Map();
            rows.filter(r => kindOf(r.p) === kind).forEach(r => {
                const name = r.p.name || 'ไม่ระบุชื่อ';
                const k = `${name}\n${isAll ? r.branch : ''}`;
                const e = m.get(k) || { name, sub: isAll ? r.branch : GROUPS.find(g => g.kind === kind).label, qty: 0, unit };
                e.qty += r.qty;
                m.set(k, e);
            });
            return [...m.values()].filter(i => i.qty <= limit);
        };
        const low = [...lowOf('device', LOW_DEVICE, 'เครื่อง'), ...lowOf('accessory', LOW_ACCESSORY, 'ชิ้น')]
            .sort((a, b) => a.qty - b.qty || a.name.localeCompare(b.name, 'th'));
        const out = outRows.map(r => ({ name: fullName(r.p), sub: r.branch || nameOf(r.p, 'type_id', '') }))
            .sort((a, b) => a.name.localeCompare(b.name, 'th'));

        // สภาพ: มือ 1 / มือ 2 แล้วแยกมือ 2 ตามแหล่งที่มา
        const g = { new: 0, used: 0, other: 0 };
        const used = [];
        list(D.cond).forEach(c => {
            const k = condGroup(c.label);
            g[k] += c.qty;
            if (k === 'used') used.push({ label: String(c.label).replace(/\s+/g, '').replace(/^มือ2/, ''), qty: c.qty });
        });
        const usedSub = used.filter(u => u.label).sort((a, b) => b.qty - a.qty).map(u => `${u.label} ${fmt(u.qty)}`).join(' · ');
        const cond = [{ label: 'มือ 1', qty: g.new }, { label: 'มือ 2', qty: g.used, sub: usedSub }, { label: 'ไม่ระบุ', qty: g.other }].filter(x => x.qty > 0);
        const caps = list(D.cap).sort((a, b) => capNum(a.label) - capNum(b.label));

        const branches = new Map();
        [D.branch, A.branch].forEach(m => m.forEach((e, k) => branches.set(k, (branches.get(k) || 0) + e.qty)));
        const brList = [...branches].map(([label, qty]) => ({ label, qty })).sort(byQty);

        const seen = new Set();
        const arrivals = [...rows].sort((a, b) => new Date(b.p.createdAt || 0) - new Date(a.p.createdAt || 0))
            .filter(r => { const k = String(r.p._id); if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, 6);

        // เทียบสาขามีความหมายเฉพาะตอนดูทุกสาขา — ดูสาขาเดียวให้สองใบที่เหลือกว้างขึ้นแทนการ์ดว่าง
        const third = isAll ? 'bv-s10' : 'bv-s15';
        body.innerHTML = kpiCard('bv-s14 bv-kpi--lead', 'มูลค่าต้นทุน', 'bi bi-cash-stack', baht(D.cost + A.cost), '', `${fmt(total)} ชิ้น · ${fmt(D.models.size + A.models.size)} รุ่น`)
            + kpiCard('bv-s8', 'เครื่อง', 'fa-solid fa-mobile-screen', fmt(D.pieces), 'เครื่อง', `ราคาขาย ${baht(D.value)}`)
            + kpiCard('bv-s8', 'อุปกรณ์เสริม', 'bi bi-box-seam', fmt(A.pieces), 'ชิ้น', `ราคาขาย ${baht(A.value)}`)
            + listCard('bv-s15', 'ใกล้หมด', low.map(i => row(i.name, i.sub, `<span class="bv-num"><span class="bv-sub">เหลือ</span> ${fmt(i.qty)} <span class="bv-sub">${esc(i.unit)}</span></span>`)), 'ไม่มีสินค้าใกล้หมด', low.length)
            + listCard('bv-s15', 'หมดแล้ว', out.map(i => row(i.name, i.sub, '')), 'ไม่มีสินค้าที่หมด', out.length)
            + listCard('bv-s15', 'รุ่นที่มีมากสุด', ranked(list(D.models).sort(byQty).slice(0, 10), 'เครื่อง'), 'ไม่มีเครื่องในสต็อก')
            + listCard('bv-s15', 'อุปกรณ์เสริมที่มีมากสุด', ranked(list(A.models).sort(byQty), 'ชิ้น'), 'ไม่มีอุปกรณ์เสริมในสต็อก')
            + listCard(third, 'สภาพเครื่อง', ranked(cond), 'ไม่มีเครื่องในสต็อก')
            + listCard(third, 'ความจุ', ranked(caps), 'ไม่มีเครื่องในสต็อก')
            + (isAll ? listCard(third, 'เทียบสาขา', ranked(brList, 'ชิ้น'), 'ยังไม่มีข้อมูล') : '')
            + listCard('bv-s15', 'กำลังโอน', transfers.map(p => row(fullName(p), nameOf(p, 'branch_id', nameOf(p, 'type_id', '')), '<span class="st-pill st-pill--muted"><i class="st-dot"></i>กำลังโอน</span>')), 'ไม่มีสินค้าที่กำลังโอน', transfers.length)
            + listCard('bv-s15', 'เข้าใหม่', arrivals.map(r => row(fullName(r.p), nameOf(r.p, 'type_id', ''), `<span class="bv-sub">${thDate(r.p.createdAt)}</span>`)), 'ยังไม่มีข้อมูล');
    };

    const dashSkeleton = () => ['bv-s14', 'bv-s8', 'bv-s8', 'bv-s15', 'bv-s15'].map(s => `<div class="bv-card bv-skel ${s} animate-pulse"></div>`).join('');

    const setDashScope = (scope) => {
        dash.scope = scope;
        [['mine', 'dash-scope-mine'], ['all', 'dash-scope-all']].forEach(([k, id]) => {
            const b = document.getElementById(id);
            if (!b) return;
            b.setAttribute('aria-pressed', k === scope);
        });
    };

    window.loadBranchInventoryDashboard = async () => {
        const body = document.getElementById('dash-body');
        if (!body) return;
        setDashScope(dash.scope);
        const my = ++dash.seq; // กันผลของคำขอเก่ามาทับตอนสลับขอบเขตเร็วๆ
        body.innerHTML = dashSkeleton();
        try {
            const data = await dashData(dash.scope);
            if (my !== dash.seq) return;
            renderDashboard(data);
        } catch (err) {
            if (my !== dash.seq) return;
            if (err && err.message === 'NO_BRANCH') {
                body.innerHTML = stateCard('บัญชีนี้ยังไม่ได้ผูกกับสาขา เลือก "ทุกสาขา" แทน');
                return;
            }
            console.error(err);
            body.innerHTML = stateCard('โหลดข้อมูลไม่สำเร็จ กดรีเฟรชอีกครั้ง');
        }
    };

    // ==========================================
    // Init
    // ==========================================

    window.initBranchInventory = () => {
        if (!isBranchInventoryInitialized) {
            // เลือกสาขาจาก dropdown: สาขาของฉัน = ตารางสต็อกสาขาตัวเอง · ทุกสาขา/รายสาขา = ตารางสต็อกทุกสาขา (กรองด้วย select ที่ซ่อนอยู่)
            // (แท็บแดชบอร์ดเดิมถูกถอดออกจากหน้านี้แล้ว โค้ดแดชบอร์ดยังอยู่แต่ไม่มีทางเข้า)
            const contents = {
                mine: document.getElementById('content-branch-mystock'),
                global: document.getElementById('content-branch-globalstock'),
                dash: document.getElementById('content-branch-dashboard'),
            };
            const showContent = (key) => Object.entries(contents).forEach(([k, el]) => el && el.classList.toggle('hidden', k !== key));
            const branchSel = document.getElementById('branch-view-select');
            const reloadCurrent = () => (branchSel && branchSel.value !== 'mine') ? window.loadBranchInventoryGlobalStock() : window.loadBranchInventoryMyStock();
            // เมนูเลือกเดือน (ภาษาไทย พ.ศ.) แสดง 12 เดือนของปีนี้ และ 12 เดือนของปีที่แล้ว เลือกเดือนปัจจุบันไว้ก่อน
            const monthSel = document.getElementById('branch-month-filter');
            if (monthSel) {
                const year = new Date().getFullYear();
                const opts = ['<option value="">ทุกเดือน</option>'];
                [year, year - 1].forEach(y => {
                    for (let m = 11; m >= 0; m--) {
                        const d = new Date(y, m, 1);
                        const label = d.toLocaleDateString('th-TH', { month: 'long', year: 'numeric' });
                        opts.push(`<option value="${monthKey(d)}">${label}</option>`);
                    }
                }
                );
                monthSel.innerHTML = opts.join('');
                monthSel.value = monthFilter;
                monthSel.addEventListener('change', () => { monthFilter = monthSel.value || ''; reloadCurrent(); });
            }

            // เติมชื่อสาขาจาก master data (ถ้ายังโหลดไม่เสร็จตอนเปิดหน้า จะเติมให้อีกครั้งตอนเปิดเมนู)
            const fillBranchOptions = () => {
                if (!branchSel) return;
                const names = ((window.masterDataCache || {}).branches || []).map(x => x && x.name).filter(Boolean)
                    .sort((x, y) => x.localeCompare(y, 'th'));
                if (names.length === branchSel.options.length - 2) return;
                const keep = branchSel.value;
                branchSel.innerHTML = '<option value="mine">สาขาของฉัน</option><option value="all">ทุกสาขา</option>'
                    + names.map(n => `<option value="b:${esc(n)}">${esc(n)}</option>`).join('');
                if ([...branchSel.options].some(o => o.value === keep)) branchSel.value = keep;
            };
            fillBranchOptions();
            branchSel?.addEventListener('mousedown', fillBranchOptions);
            branchSel?.addEventListener('focus', fillBranchOptions);

            showContent('mine');
            branchSel?.addEventListener('change', () => {
                const v = branchSel.value;
                if (v === 'mine') { showContent('mine'); window.loadBranchInventoryMyStock(); return; }
                const want = v.startsWith('b:') ? v.slice(2) : 'ALL';
                const be = document.getElementById('filter-branch-globalstock-branch');
                if (be) {
                    if (want !== 'ALL' && ![...be.options].some(o => o.value === want)) {
                        be.insertAdjacentHTML('beforeend', `<option value="${esc(want)}">ที่จัดเก็บ: ${esc(want)}</option>`);
                    }
                    be.value = want;
                }
                showContent('global');
                window.loadBranchInventoryGlobalStock();
            });

            document.getElementById('dash-scope-mine')?.addEventListener('click', () => { dash.scope = 'mine'; window.loadBranchInventoryDashboard(); });
            document.getElementById('dash-scope-all')?.addEventListener('click', () => { dash.scope = 'all'; window.loadBranchInventoryDashboard(); });
            document.getElementById('btn-refresh-dashboard')?.addEventListener('click', () => window.loadBranchInventoryDashboard());
            setDashScope(dash.scope);

            // เมนูเลือกชนิดสินค้า (ทั้งหมด / เครื่อง / อุปกรณ์เสริม)
            const kindBtn = document.getElementById('btn-kind-mystock');
            const kindMenu = document.getElementById('seg-branch-mystock-kind');
            const setKindMenu = (open) => { kindMenu?.classList.toggle('hidden', !open); kindBtn?.setAttribute('aria-expanded', open); };
            kindBtn?.addEventListener('click', (e) => { e.stopPropagation(); setKindMenu(kindMenu.classList.contains('hidden')); });
            document.addEventListener('click', () => setKindMenu(false));
            document.querySelectorAll('#seg-branch-mystock-kind button').forEach(b => b.addEventListener('click', () => { setKindMenu(false); pickKind(b.dataset.kind); }));
            document.getElementById('btn-refresh-mystock')?.addEventListener('click', () => window.loadBranchInventoryMyStock());
            document.getElementById('btn-refresh-globalstock')?.addEventListener('click', () => window.loadBranchInventoryGlobalStock());

            // ลิ้นชักตัวกรองเพิ่มเติม + ปุ่มส่งออก
            Object.keys(TABS).forEach(key => {
                document.getElementById(`btn-branch-adv-${key}`)?.addEventListener('click', () => openAdvPanel(key));
                const btn = document.getElementById(`btn-export-${key}`);
                const menu = document.getElementById(`menu-export-${key}`);
                const setMenu = (open) => { menu?.classList.toggle('hidden', !open); btn?.setAttribute('aria-expanded', open); };
                btn?.addEventListener('click', (e) => { e.stopPropagation(); setMenu(menu.classList.contains('hidden')); });
                menu?.querySelectorAll('[data-export]').forEach(item => item.addEventListener('click', () => {
                    setMenu(false);
                    exportTable(key, item.dataset.export.split(':')[1]);
                }));
                document.addEventListener('click', () => setMenu(false));
            });
            document.querySelectorAll('[data-qty-preset]').forEach(b => b.addEventListener('click', () => {
                const [mn, mx] = b.dataset.qtyPreset.split(':');
                document.getElementById('branch-adv-qty-min').value = mn;
                document.getElementById('branch-adv-qty-max').value = mx;
            }));
            document.getElementById('btn-branch-adv-close')?.addEventListener('click', closeAdvPanel);
            document.getElementById('btn-branch-adv-apply')?.addEventListener('click', applyAdvPanel);
            document.getElementById('btn-branch-adv-reset')?.addEventListener('click', () => {
                resetAdv(advKey);
                fillAdvPanel(advKey);
                closeAdvPanel();
                TABS[advKey].reload();
            });
            // กดพื้นหลังมืดนอกลิ้นชัก หรือกด Esc เพื่อปิด
            advPanel()?.addEventListener('click', (e) => { if (e.target === advPanel()) closeAdvPanel(); });
            advPanel()?.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeAdvPanel(); });
            // เลือกชิปสี/ความจุ: เลือกได้ค่าเดียว กดซ้ำที่ตัวเดิมไม่ยกเลิก (มี "ทั้งหมด" ให้กดแทน)
            ['branch-adv-kind', 'branch-adv-type', 'branch-adv-cond', 'branch-adv-color', 'branch-adv-capacity'].forEach(id => {
                document.getElementById(id)?.addEventListener('click', (e) => {
                    const btn = e.target.closest('button[data-value]');
                    if (!btn) return;
                    document.querySelectorAll(`#${id} button`).forEach(b => {
                        const on = b === btn;
                        b.setAttribute('aria-pressed', on);
                    });
                });
            });

            // เติมตัวเลือก "ประเภทสินค้า" จาก master data (ต่อสตริงครั้งเดียว ไม่ += ใน loop)
            const md = window.masterDataCache || {};
            const populateTypeFilter = (filterId) => {
                const filter = document.getElementById(filterId);
                if (!filter || !md.productTypes) return;
                filter.innerHTML = '<option value="ALL">ประเภท: ทั้งหมด</option>'
                    + md.productTypes.map(type => `<option value="${escHtml(type.name)}">${escHtml(type.name)}</option>`).join('');
            };
            populateTypeFilter('filter-branch-mystock-type');
            populateTypeFilter('filter-branch-globalstock-type');

            // กดหัวคอลัมน์: ครั้งแรกเรียงขึ้น ครั้งที่สองเรียงลง ครั้งที่สามยกเลิกการเรียง
            Object.keys(TABS).forEach(key => {
                document.querySelectorAll(`#content-branch-${key} th[data-sort]`).forEach(th => {
                    th.addEventListener('click', () => {
                        const by = th.dataset.sort;
                        const s = sortState[key];
                        if (!s || s.by !== by) sortState[key] = { by, dir: 1 };
                        else if (s.dir === 1) sortState[key] = { by, dir: -1 };
                        else sortState[key] = null;
                        applySearch(key);
                    });
                });
            });

            Object.keys(TABS).forEach(key => {
                const t = TABS[key];
                document.getElementById(t.type)?.addEventListener('change', t.reload);
                document.getElementById(t.condition)?.addEventListener('change', t.reload);
                if (t.branch) document.getElementById(t.branch)?.addEventListener('change', t.reload);
                document.getElementById(t.search)?.addEventListener('input', () => applySearch(key));
            });

            isBranchInventoryInitialized = true;
        }

        window.loadBranchInventoryMyStock();
    };


    // ==========================================
    // แท็บ 1: สต็อกในสาขาของฉัน — ตารางแบนเหมือน #stock (1 แถว = 1 รายการสินค้า)
    // ==========================================

    // มูลค่ารวมของสต็อกในสาขา (ราคาต้นทุน) — null = ยังไม่มีตัวเลข (กำลังโหลด / โหลดไม่สำเร็จ)
    // byGroup = { device: {pieces, value}, accessory: {pieces, value} } — สรุปแยกกลุ่มใต้ตัวเลขรวม
    const setMyStockValue = (value, pieces = 0, byGroup = {}, incoming = 0) => {
        const set = (id, text) => { const el = document.getElementById(id); if (el) el.textContent = text; };
        const none = value == null;
        set('value-branch-mystock', none ? '-' : baht(value));
        set('value-branch-mystock-sub', none ? '\u00a0' : `${fmt(pieces)} ชิ้น${incoming ? ` · กำลังโอนเข้า ${fmt(incoming)}` : ''}`);
        GROUPS.forEach(({ kind }) => {
            const g = byGroup[kind] || { pieces: 0, value: 0 };
            set(`value-branch-mystock-${kind}`, none ? '-' : fmt(g.pieces));
            set(`value-branch-mystock-${kind}-sub`, none ? '\u00a0' : `ต้นทุน ${baht(g.value)}`);
        });
    };

    const clearSummary = (key) => { const el = document.getElementById(`summary-branch-${key}`); if (el) el.textContent = ''; };

    const myQty = (p) => {
        const imeiCount = (p.imeis && p.imeis.length) ? p.imeis.length : 0;
        return imeiCount > 0 ? imeiCount : (Number(p.quantity) || 0);
    };

    let myProducts = null; // รายการล่าสุดของสาขา — ให้ปุ่มสลับชนิดกรองได้ทันทีโดยไม่ต้องโหลดใหม่

    const syncKindSeg = () => document.querySelectorAll('#seg-branch-mystock-kind button')
        .forEach(b => {
            const on = b.dataset.kind === (adv.mystock.kind || '');
            b.setAttribute('aria-pressed', on);
            if (on) { const t = document.getElementById('btn-kind-text-mystock'); if (t) t.textContent = b.textContent; }
        });

    const pickKind = (kind) => {
        adv.mystock.kind = kind;
        if (myProducts) renderMyStock(myProducts);
        else window.loadBranchInventoryMyStock();
    };

    const renderMyStock = (products) => {
        const tbody = document.getElementById('table-body-branch-mystock');
        syncKindSeg();
        const baseItems = products.filter(p => Number(p.quantity || 0) > 0 && myQty(p) > 0);
        modelNames.mystock = [...new Set(baseItems.map(p => p.name).filter(Boolean))].sort((x, y) => x.localeCompare(y, 'th'));

        const typeFilter = document.getElementById('filter-branch-mystock-type')?.value || 'ALL';
        const condFilter = document.getElementById('filter-branch-mystock-condition')?.value || 'ALL';
        // ตัวเลขบนการ์ดไม่สนตัวกรอง "ชนิด" ไม่งั้นเลือกเครื่องแล้วการ์ดอุปกรณ์เสริมจะกลายเป็น 0
        const counted = baseItems.filter(p => matchesFilters(p, typeFilter, condFilter) && matchesAdv(p, myQty(p), 'mystock', true));
        let totalValue = 0, totalPieces = 0, incoming = 0; // incoming = กำลังโอนเข้า ยังไม่ถึงสาขา ไม่นับเป็นสต็อก (ตรงกับแดชบอร์ด)
        const byGroup = { device: { pieces: 0, value: 0 }, accessory: { pieces: 0, value: 0 } };
        counted.forEach(p => {
            const qty = myQty(p);
            if (p.is_transferring) { incoming += qty; return; }
            // จำนวนเดียวกับที่ตารางแสดง (IMEI ถ้ามี ไม่งั้น quantity) × ราคาต้นทุนต่อชิ้น
            const lineValue = qty * unitPrice(p, true);
            totalValue += lineValue;
            totalPieces += qty;
            const g = byGroup[kindOf(p)];
            g.pieces += qty;
            g.value += lineValue;
        });
        setMyStockValue(totalValue, totalPieces, byGroup, incoming);

        const items = counted.filter(p => matchesAdv(p, myQty(p), 'mystock')).sort(byName);
        if (items.length === 0) {
            clearSummary('mystock');
            tbody.innerHTML = stateRow(tbody, 'ไม่พบสินค้าคงเหลือในสาขาของคุณ');
            renderChips('mystock');
            return;
        }

        const frag = document.createDocumentFragment();
        appendGrouped(frag, tbody, items, kindOf, (p) => {
            const qty = myQty(p);
            const unit = (p.unit_id && p.unit_id.name) ? p.unit_id.name : 'ชิ้น';
            return buildRow(
                idxCell() + codeCell(p) + nameCell(p, !!p.is_transferring) + qtyCell(qty, unit) + priceCell(p, true),
                [p.name, p.product_code, ...(p.imeis || [])].join(' '),
                p, qty, { useCost: true }
            );
        });
        tbody.innerHTML = '';
        tbody.appendChild(frag);

        // คำค้นที่ค้างอยู่ต้องถูกใช้ซ้ำกับแถวชุดใหม่ ไม่งั้นชิป "ค้นหา: ..." จะโชว์อยู่แต่ตารางไม่ได้กรอง
        applySearch('mystock');
    };

    window.loadBranchInventoryMyStock = async () => {
        const tbody = document.getElementById('table-body-branch-mystock');
        if (!tbody) return;

        myProducts = null;
        syncKindSeg();
        clearSummary('mystock');
        renderChips('mystock');
        setMyStockValue(null);
        renderSkeleton(tbody);

        try {
            if (!myBranchId()) {
                tbody.innerHTML = stateRow(tbody, 'บัญชีนี้ยังไม่ได้ผูกกับสาขา ดูสินค้าสาขาอื่นได้ที่เมนูเลือกสาขาด้านบน');
                setMyStockValue(null);
                return;
            }
            const products = await getJson(myProductsUrl()); // ระบุสาขาตัวเอง — แอดมินจะไม่เห็นของทุกสาขาปนมา
            myProducts = products;
            renderMyStock(products);
        } catch (err) {
            console.error(err);
            setMyStockValue(null);
            tbody.innerHTML = stateRow(tbody, 'โหลดข้อมูลไม่สำเร็จ กดรีเฟรชอีกครั้ง');
        }
    };

    // ==========================================
    // แท็บ 2: สต็อกและราคาอ้างอิงทุกสาขา — 1 แถว = 1 สินค้า × 1 สาขา
    // ==========================================

    // กระจาย stock_balances ของแต่ละสินค้าเป็นแถว (สินค้า × สาขา) เฉพาะสาขาที่มีของ
    const expandBranchRows = (products) => {
        const rows = [];
        products.forEach(p => {
            (p.stock_balances || []).forEach(b => {
                const qty = (b.imeis && b.imeis.length > 0) ? b.imeis.length : (b.quantity || 0);
                if (qty <= 0) return;
                rows.push({ p, qty, imeis: b.imeis || [], branch: b.branch_id ? (b.branch_id.name || 'ไม่ทราบสาขา') : 'ไม่ทราบสาขา' });
            });
        });
        return rows;
    };

    // ชื่อทุกสาขาในระบบ (โหลดครั้งเดียว) — ให้ตัวเลือก "ที่จัดเก็บ" มีครบทุกสาขา ไม่ใช่เฉพาะสาขาที่มีของ
    let allBranchNames = null;
    const loadAllBranchNames = async () => {
        if (allBranchNames) return allBranchNames;
        try {
            allBranchNames = (await getJson(`${API_BASE_URL}/branches`)).map(b => b.name).filter(Boolean);
        } catch (e) { console.error('Error loading branches for storage filter:', e); }
        return allBranchNames || [];
    };

    window.loadBranchInventoryGlobalStock = async () => {
        const tbody = document.getElementById('table-body-branch-globalstock');
        if (!tbody) return;

        clearSummary('globalstock');
        renderChips('globalstock');
        renderSkeleton(tbody);
        setMyStockValue(null);

        try {
            const [products, branchNames] = await Promise.all([getJson(`${API_BASE_URL}/products/global-stock`), loadAllBranchNames()]);

            const baseItems = products.filter(p => Number(p.global_total_quantity || 0) > 0);
            modelNames.globalstock = [...new Set(baseItems.map(p => p.name).filter(Boolean))].sort((x, y) => x.localeCompare(y, 'th'));

            const typeFilter = document.getElementById('filter-branch-globalstock-type')?.value || 'ALL';
            const condFilter = document.getElementById('filter-branch-globalstock-condition')?.value || 'ALL';
            const allRows = expandBranchRows(baseItems.filter(p => matchesFilters(p, typeFilter, condFilter)));

            // ตัวเลือก "ที่จัดเก็บ" = ทุกสาขาในระบบ + ที่จัดเก็บที่มีของจริง (เช่น กำลังโอนย้าย) — คงค่าที่เลือกไว้ตอนรีโหลด
            const branchEl = document.getElementById('filter-branch-globalstock-branch');
            const branchFilter = branchEl?.value || 'ALL';
            if (branchEl) {
                const names = [...new Set([...branchNames, ...expandBranchRows(baseItems).map(r => r.branch), ...(branchFilter !== 'ALL' ? [branchFilter] : [])])].sort((a, b) => a.localeCompare(b, 'th'));
                branchEl.innerHTML = '<option value="ALL">ที่จัดเก็บ: ทั้งหมด</option>'
                    + names.map(n => `<option value="${esc(n)}">ที่จัดเก็บ: ${esc(n)}</option>`).join('');
                branchEl.value = names.includes(branchFilter) ? branchFilter : 'ALL';
            }
            // การ์ดสรุปด้านบน: นับเฉพาะสาขาที่เลือก (ไม่สนตัวกรอง "ชนิด" เหมือนแท็บสาขาของฉัน ไม่งั้นการ์ดอีกใบจะเป็น 0)
            {
                let totalValue = 0, totalPieces = 0;
                const byGroup = { device: { pieces: 0, value: 0 }, accessory: { pieces: 0, value: 0 } };
                allRows.filter(r => (branchFilter === 'ALL' || r.branch === branchFilter) && matchesAdv(r.p, r.qty, 'globalstock', true)).forEach(r => {
                    const lineValue = r.qty * unitPrice(r.p, true);
                    totalValue += lineValue;
                    totalPieces += r.qty;
                    const g = byGroup[kindOf(r.p)];
                    g.pieces += r.qty;
                    g.value += lineValue;
                });
                setMyStockValue(totalValue, totalPieces, byGroup, 0);
            }
            // ให้ dropdown เลือกสาขาตรงกับตัวกรองจริง (กรณีเปลี่ยนสาขาจากลิ้นชัก "กรอง")
            const viewSel = document.getElementById('branch-view-select');
            if (viewSel && viewSel.value !== 'mine') {
                const want = branchFilter === 'ALL' ? 'all' : 'b:' + branchFilter;
                if ([...viewSel.options].some(o => o.value === want)) viewSel.value = want;
            }
            const rows = allRows.filter(r => (branchFilter === 'ALL' || r.branch === branchFilter) && matchesAdv(r.p, r.qty, 'globalstock'))
                .sort((a, b) => byName(a.p, b.p) || a.branch.localeCompare(b.branch, 'th'));

            if (rows.length === 0) {
                tbody.innerHTML = stateRow(tbody, 'ไม่พบข้อมูลสินค้าในระบบ');
                renderChips('globalstock');
                return;
            }

            const frag = document.createDocumentFragment();
            appendGrouped(frag, tbody, rows, (r) => kindOf(r.p), ({ p, qty, imeis, branch }) => {
                const unit = (p.unit_id && p.unit_id.name) ? p.unit_id.name : 'ชิ้น';
                return buildRow(
                    idxCell() + codeCell(p) + nameCell(p)
                    + `<td>${esc(branch)}</td>`
                    + qtyCell(qty, unit) + priceCell(p, true),
                    [p.name, p.product_code, branch, ...imeis].join(' '),
                    p, qty, { imeis, branch, useCost: true }
                );
            });
            tbody.innerHTML = '';
            tbody.appendChild(frag);

            applySearch('globalstock');
        } catch (err) {
            console.error(err);
            setMyStockValue(null);
            tbody.innerHTML = stateRow(tbody, 'โหลดข้อมูลไม่สำเร็จ กดรีเฟรชอีกครั้ง');
        }
    };

})();
