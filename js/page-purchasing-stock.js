// ภาพรวมการสั่งซื้อ (เมนู ซื้อ > สรุปสต็อกสำหรับสั่งซื้อ) — ฝ่ายสั่งซื้อดูว่ารุ่น/ความจุไหนที่สาขาไหนใกล้หมด + ยอดขายรายวัน
// โหลดแบบ dynamic เฉพาะตอนเปิดหน้านี้ · พึ่งพา window.authFetch, window.showToast, API_BASE_URL (global จาก script.js)
// ข้อมูลจาก GET /purchasing/stock-summary?date= → { date, branches:[{id,name}], data:[{name,type,capacity,unit,kind,branch_id,branch_name,stock,stock_cost,sold_today,sold_7d,sold_30d}] }
// สถานะ (หมดแล้ว/ใกล้หมด/ปกติ) คำนวณที่หน้าเว็บจากเกณฑ์ที่ผู้ใช้ตั้ง เซิร์ฟเวอร์ส่งแค่ตัวเลขดิบ
// ดูหน้าตาด้วยข้อมูลจำลอง: http://localhost:5000/?mock=1#purchasing-stock (js/dev-dashboard-mock.js)
(function () {
    const $ = (id) => document.getElementById(id);
    const esc = (s) => String(s == null ? '' : s)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    const fmt = (n) => Number(n || 0).toLocaleString('th-TH');
    const baht = (n) => `฿${Math.round(Number(n) || 0).toLocaleString('th-TH')}`;
    const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const set = (id, v) => { const el = $(id); if (el) el.textContent = v; };

    const TH_KEY = 'ps_low_thresholds';
    const DEFAULT_TH = { device: 3, acc: 5 }; // ค่าเดียวกับหน้าสต็อกสาขาเดิม (เครื่อง ≤ 3, อุปกรณ์เสริม ≤ 5)
    const DEFAULT_STATUS = 'all'; // เปิดมาแสดงทุกรายการของทุกสาขา (need = หมดแล้ว + ใกล้หมด)

    let bound = false;
    let reqSeq = 0; // กันผลของคำขอเก่าที่ตอบช้ามาทับผลล่าสุด
    let rows = [];
    let statusFilter = DEFAULT_STATUS;

    // โหมดดูตัวอย่าง: ใส่ ?mock=1 ใน URL จะโหลดข้อมูลจำลอง (ไม่แตะฐานข้อมูล)
    const ensureMock = () => {
        if (!/[?&]mock=1\b/.test(location.search) || window.__dashMockInstalled) return Promise.resolve();
        return new Promise((resolve) => {
            const sc = document.createElement('script');
            sc.src = 'js/dev-dashboard-mock.js?v=' + Date.now();
            sc.onload = sc.onerror = () => resolve();
            document.head.appendChild(sc);
        });
    };

    const readThresholds = () => {
        try {
            const t = JSON.parse(localStorage.getItem(TH_KEY) || '{}');
            return {
                device: Number.isInteger(t.device) && t.device >= 0 ? t.device : DEFAULT_TH.device,
                acc: Number.isInteger(t.acc) && t.acc >= 0 ? t.acc : DEFAULT_TH.acc,
            };
        } catch (e) { return { ...DEFAULT_TH }; }
    };
    const currentThresholds = () => {
        const num = (id, fb) => { const v = Number($(id)?.value); return Number.isInteger(v) && v >= 0 ? v : fb; };
        return { device: num('ps-th-device', DEFAULT_TH.device), acc: num('ps-th-acc', DEFAULT_TH.acc) };
    };

    // out = ไม่เหลือเลย · low = เหลือไม่เกินเกณฑ์ของชนิดนั้น · ok = ปกติ
    const statusOf = (r, th) => {
        if (r.stock <= 0) return 'out';
        return r.stock <= (r.kind === 'accessory' ? th.acc : th.device) ? 'low' : 'ok';
    };
    const RANK = { out: 0, low: 1, ok: 2 };
    const PILL = {
        out: '<span class="st-pill st-pill--danger"><i class="st-dot"></i>หมดแล้ว</span>',
        low: '<span class="st-pill st-pill--warn"><i class="st-dot"></i>ใกล้หมด</span>',
        ok: '<span class="st-pill st-pill--ok"><i class="st-dot"></i>ปกติ</span>',
    };
    const EMPTY_TEXT = {
        all: 'ยังไม่มีข้อมูลสต็อกตามที่เลือก',
        need: 'ไม่มีรายการที่ต้องสั่งซื้อในตอนนี้',
        out: 'ไม่มีรายการที่หมดแล้ว',
        low: 'ไม่มีรายการที่ใกล้หมด',
    };

    // เติมตัวเลือกแบบคงค่าที่เลือกไว้ตอนโหลดใหม่
    const fillSelect = (el, first, items) => {
        if (!el) return;
        const cur = el.value;
        el.innerHTML = `<option value="">${first}</option>` + items.map(([v, label]) => `<option value="${esc(v)}">${esc(label)}</option>`).join('');
        if (items.some(([v]) => v === cur)) el.value = cur;
    };

    const setChips = () => {
        document.querySelectorAll('#ps-status-chips [data-ps-status]').forEach((b) => {
            b.setAttribute('aria-pressed', String(b.dataset.psStatus === statusFilter));
        });
    };

    const tableMsg = (text) => {
        const body = $('ps-body');
        if (body) body.innerHTML = `<tr><td colspan="8" class="pst-empty">${esc(text)}</td></tr>`;
    };
    const salesMsg = (text) => {
        const box = $('ps-sales-body');
        if (box) box.innerHTML = `<div class="pst-empty">${esc(text)}</div>`;
    };

    // สรุปขายรายวัน: รวมแถวรุ่น+ประเภท+ความจุ เดียวกันจากทุกสาขา · เรียงขายมากไปน้อย · อันดับ 1 ตัวเลขสีเหลือง
    const renderSales = (list) => {
        const box = $('ps-sales-body');
        if (!box) return;
        const groups = new Map();
        list.forEach((r) => {
            if (!(r.sold_today > 0)) return;
            const key = [r.name, r.type, r.capacity].join('|');
            let g = groups.get(key);
            if (!g) { g = { name: r.name, type: r.type, capacity: r.capacity, unit: r.unit, qty: 0, branches: new Map() }; groups.set(key, g); }
            g.qty += r.sold_today;
            g.branches.set(r.branch_name, (g.branches.get(r.branch_name) || 0) + r.sold_today);
        });
        const data = [...groups.values()].sort((a, b) => b.qty - a.qty || a.name.localeCompare(b.name, 'th'));
        const total = data.reduce((t, g) => t + g.qty, 0);
        set('ps-sales-count', data.length ? `${fmt(data.length)} รุ่น · ${fmt(total)} ชิ้น` : '');
        if (!data.length) return salesMsg('ยังไม่มีการขายในวันที่เลือก');
        const topQty = data[0].qty;
        box.innerHTML = data.map((g) => {
            const spec = [g.type, g.capacity].filter(Boolean).join(' · ');
            const where = [...g.branches].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'th'))
                .map(([n, q]) => `${n} ${fmt(q)}`).join(' · ');
            const meta = [spec, where].filter(Boolean).join('  —  ');
            return `<div class="pst-srow${g.qty === topQty ? ' is-top' : ''}">
                <div class="pst-srow-main">
                    <div class="pst-srow-name" title="${esc(g.name)}">${esc(g.name)}</div>
                    <div class="pst-srow-meta" title="${esc(meta)}">${esc(meta)}</div>
                </div>
                <div class="pst-srow-qty"><b>${fmt(g.qty)}</b><small>${esc(g.unit || 'ชิ้น')}</small></div>
            </div>`;
        }).join('');
    };

    const render = () => {
        const body = $('ps-body');
        if (!body) return;
        const th = currentThresholds();
        const branch = $('ps-branch')?.value || '';
        const type = $('ps-type')?.value || '';
        const q = ($('ps-search')?.value || '').trim().toLowerCase();

        // ตัวกรองสาขา/ประเภท/คำค้น ใช้กับการ์ดตัวเลข ตาราง และสรุปขาย · ตัวกรองสถานะใช้กับตารางอย่างเดียว
        const base = rows.filter((r) => (!branch || r.branch_id === branch)
            && (!type || r.type === type)
            && (!q || `${r.name} ${r.type} ${r.capacity} ${r.branch_name}`.toLowerCase().includes(q)))
            .map((r) => ({ r, st: statusOf(r, th) }));

        const out = base.filter((x) => x.st === 'out').length;
        const low = base.filter((x) => x.st === 'low').length;
        set('ps-kpi-need', fmt(out + low));
        set('ps-kpi-out', fmt(out));
        set('ps-kpi-low', fmt(low));
        set('ps-kpi-sold', fmt(base.reduce((t, x) => t + x.r.sold_today, 0)));
        set('ps-kpi-sold7', fmt(base.reduce((t, x) => t + x.r.sold_7d, 0)));
        set('ps-kpi-stock', fmt(base.reduce((t, x) => t + x.r.stock, 0)));
        set('ps-kpi-cost', baht(base.reduce((t, x) => t + (x.r.stock > 0 ? x.r.stock_cost : 0), 0)));
        renderSales(base.map((x) => x.r));

        const shown = base.filter((x) => statusFilter === 'all'
            || (statusFilter === 'need' ? x.st !== 'ok' : x.st === statusFilter))
            .sort((a, b) => RANK[a.st] - RANK[b.st]
                || a.r.stock - b.r.stock
                || b.r.sold_7d - a.r.sold_7d
                || a.r.name.localeCompare(b.r.name, 'th')
                || a.r.branch_name.localeCompare(b.r.branch_name, 'th'));

        set('ps-count', base.length ? `${fmt(shown.length)} จาก ${fmt(base.length)} รายการ` : '');
        if (!shown.length) return tableMsg(EMPTY_TEXT[statusFilter] || 'ไม่พบรายการตามที่กรอง');
        body.innerHTML = shown.map(({ r, st }) => {
            return `<tr>
                <td class="pst-name">${esc(r.name)}</td>
                <td>${esc(r.type || '-')}</td>
                <td>${esc(r.capacity || '-')}</td>
                <td>${esc(r.branch_name)}</td>
                <td class="r"><span class="pst-strong">${fmt(r.stock)}</span><span class="pst-unit">${esc(r.unit || '')}</span></td>
                <td class="r">${r.stock > 0 ? baht(r.stock_cost) : '-'}</td>
                <td class="r">${r.stock > 0 ? baht(r.stock_cost / r.stock) : '-'}</td>
                <td>${PILL[st]}</td>
            </tr>`;
        }).join('');
    };

    const KPI_IDS = ['ps-kpi-need', 'ps-kpi-out', 'ps-kpi-low', 'ps-kpi-sold', 'ps-kpi-sold7', 'ps-kpi-stock', 'ps-kpi-cost'];
    const load = async () => {
        const seq = ++reqSeq;
        const btn = $('btn-ps-refresh');
        if (btn) btn.classList.add('is-spin');
        tableMsg('กำลังโหลด...');
        salesMsg('กำลังโหลด...');
        set('ps-count', '');
        set('ps-sales-count', '');
        try {
            await ensureMock();
            const date = $('ps-date')?.value || ymd(new Date());
            const res = await authFetch(`${API_BASE_URL}/purchasing/stock-summary?date=${encodeURIComponent(date)}`);
            const json = await res.json();
            if (seq !== reqSeq) return;
            if (!json.success) throw new Error(json.message || 'โหลดข้อมูลไม่สำเร็จ');
            rows = Array.isArray(json.data) ? json.data : [];
            fillSelect($('ps-branch'), 'ทุกสาขา', (json.branches || []).map((b) => [b.id, b.name]));
            fillSelect($('ps-type'), 'ทุกประเภท', [...new Set(rows.map((r) => r.type).filter(Boolean))]
                .sort((a, b) => a.localeCompare(b, 'th')).map((t) => [t, t]));
            render();
        } catch (e) {
            if (seq !== reqSeq) return;
            console.error(e);
            rows = [];
            tableMsg(`${e.message || 'โหลดข้อมูลไม่สำเร็จ'} — กดรีเฟรชอีกครั้ง`);
            salesMsg('โหลดข้อมูลไม่สำเร็จ กดรีเฟรชอีกครั้ง');
            KPI_IDS.forEach((id) => set(id, '-'));
            if (typeof showToast === 'function') showToast(e.message || 'โหลดข้อมูลไม่สำเร็จ', 'error');
        } finally {
            if (seq === reqSeq && btn) btn.classList.remove('is-spin');
        }
    };

    // ปุ่ม "วันนี้": กลับวันที่วันนี้ + ล้างสาขา/ประเภท/คำค้น/สถานะ (เกณฑ์ใกล้หมดเป็นค่าตั้ง ไม่รีเซ็ต)
    const resetToday = () => {
        if ($('ps-date')) $('ps-date').value = ymd(new Date());
        if ($('ps-branch')) $('ps-branch').value = '';
        if ($('ps-type')) $('ps-type').value = '';
        if ($('ps-search')) $('ps-search').value = '';
        statusFilter = DEFAULT_STATUS;
        setChips();
        load();
    };

    const bind = () => {
        if (bound) return;
        bound = true;
        const th = readThresholds();
        if ($('ps-th-device')) $('ps-th-device').value = th.device;
        if ($('ps-th-acc')) $('ps-th-acc').value = th.acc;
        const saveTh = () => {
            localStorage.setItem(TH_KEY, JSON.stringify(currentThresholds()));
            render();
        };
        $('ps-th-device')?.addEventListener('change', saveTh);
        $('ps-th-acc')?.addEventListener('change', saveTh);
        $('btn-ps-refresh')?.addEventListener('click', load);
        $('btn-ps-today')?.addEventListener('click', resetToday);
        $('ps-date')?.addEventListener('change', load);
        $('ps-branch')?.addEventListener('change', render);
        $('ps-type')?.addEventListener('change', render);
        $('ps-search')?.addEventListener('input', render);
        document.querySelectorAll('#ps-status-chips [data-ps-status]').forEach((b) => b.addEventListener('click', () => {
            statusFilter = b.dataset.psStatus;
            setChips();
            render();
        }));
    };

    window.initPurchasingStock = () => {
        bind();
        if ($('ps-date') && !$('ps-date').value) $('ps-date').value = ymd(new Date());
        setChips();
        load();
    };
})();
