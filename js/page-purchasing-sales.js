// ยอดขายรายวัน (เมนู ซื้อ > สรุปการขายรายวัน) — ฝ่ายสั่งซื้อดูว่าวันที่เลือกขายรุ่น/ประเภท/ความจุไหนไปกี่ชิ้น ที่สาขาไหน
// โหลดแบบ dynamic เฉพาะตอนเปิดหน้านี้ · พึ่งพา window.authFetch, window.showToast, API_BASE_URL (global จาก script.js)
// ข้อมูลจาก GET /purchasing/stock-summary?date= (ชุดเดียวกับหน้าสรุปสต็อก) — หน้านี้ใช้แค่ sold_today / sold_7d
// ดูหน้าตาด้วยข้อมูลจำลอง: http://localhost:5000/?mock=1#purchasing-sales (js/dev-dashboard-mock.js)
(function () {
    const $ = (id) => document.getElementById(id);
    const esc = (s) => String(s == null ? '' : s)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    const fmt = (n) => Number(n || 0).toLocaleString('th-TH');
    const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const set = (id, v) => { const el = $(id); if (el) el.textContent = v; };

    let bound = false;
    let reqSeq = 0; // กันผลของคำขอเก่าที่ตอบช้ามาทับผลล่าสุด
    let rows = [];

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

    const fillSelect = (el, first, items) => {
        if (!el) return;
        const cur = el.value;
        el.innerHTML = `<option value="">${first}</option>` + items.map(([v, label]) => `<option value="${esc(v)}">${esc(label)}</option>`).join('');
        if (items.some(([v]) => v === cur)) el.value = cur;
    };

    const tableMsg = (text) => {
        const body = $('pss-body');
        if (body) body.innerHTML = `<tr><td colspan="5" class="pst-empty">${esc(text)}</td></tr>`;
    };
    const KPI_IDS = ['pss-kpi-sold', 'pss-kpi-sold7', 'pss-kpi-models', 'pss-kpi-models-sub', 'pss-kpi-top', 'pss-kpi-top-sub'];

    const render = () => {
        const body = $('pss-body');
        if (!body) return;
        const branch = $('pss-branch')?.value || '';
        const type = $('pss-type')?.value || '';
        const q = ($('pss-search')?.value || '').trim().toLowerCase();

        const base = rows.filter((r) => (!branch || r.branch_id === branch)
            && (!type || r.type === type)
            && (!q || `${r.name} ${r.type} ${r.capacity} ${r.branch_name}`.toLowerCase().includes(q)));

        // รวมแถวรุ่น+ประเภท+ความจุเดียวกันจากทุกสาขา · เรียงขายมากไปน้อย
        const groups = new Map();
        base.forEach((r) => {
            if (!(r.sold_today > 0)) return;
            const key = [r.name, r.type, r.capacity].join('|');
            let g = groups.get(key);
            if (!g) { g = { name: r.name, type: r.type, capacity: r.capacity, unit: r.unit, kind: r.kind, qty: 0, branches: new Map() }; groups.set(key, g); }
            g.qty += r.sold_today;
            g.branches.set(r.branch_name, (g.branches.get(r.branch_name) || 0) + r.sold_today);
        });
        const data = [...groups.values()].sort((a, b) => b.qty - a.qty || a.name.localeCompare(b.name, 'th'));
        const total = data.reduce((t, g) => t + g.qty, 0);
        const devices = data.filter((g) => g.kind !== 'accessory').reduce((t, g) => t + g.qty, 0);

        set('pss-kpi-sold', fmt(total));
        set('pss-kpi-sold7', fmt(base.reduce((t, r) => t + (r.sold_7d || 0), 0)));
        set('pss-kpi-models', fmt(data.length));
        set('pss-kpi-models-sub', data.length ? `เครื่อง ${fmt(devices)} · อุปกรณ์เสริม ${fmt(total - devices)} ชิ้น` : 'ยังไม่มีการขาย');
        set('pss-kpi-top', data.length ? fmt(data[0].qty) : '0');
        set('pss-kpi-top-sub', data.length ? [data[0].name, data[0].capacity].filter(Boolean).join(' ') : 'ยังไม่มีการขาย');

        set('pss-count', data.length ? `${fmt(data.length)} รุ่น · ${fmt(total)} ชิ้น` : '');
        if (!data.length) return tableMsg('ยังไม่มีการขายในวันที่เลือก');
        const topQty = data[0].qty;
        body.innerHTML = data.map((g) => {
            const where = [...g.branches].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'th'))
                .map(([n, qty]) => `${n} ${fmt(qty)}`).join(' · ');
            return `<tr${g.qty === topQty ? ' class="is-top"' : ''}>
                <td class="pst-name">${esc(g.name)}</td>
                <td>${esc(g.type || '-')}</td>
                <td>${esc(g.capacity || '-')}</td>
                <td class="r"><span class="pst-strong">${fmt(g.qty)}</span><span class="pst-unit">${esc(g.unit || 'ชิ้น')}</span></td>
                <td class="pst-where">${esc(where)}</td>
            </tr>`;
        }).join('');
    };

    const load = async () => {
        const seq = ++reqSeq;
        const btn = $('btn-pss-refresh');
        if (btn) btn.classList.add('is-spin');
        tableMsg('กำลังโหลด...');
        set('pss-count', '');
        try {
            await ensureMock();
            const date = $('pss-date')?.value || ymd(new Date());
            const res = await authFetch(`${API_BASE_URL}/purchasing/stock-summary?date=${encodeURIComponent(date)}`);
            const json = await res.json();
            if (seq !== reqSeq) return;
            if (!json.success) throw new Error(json.message || 'โหลดข้อมูลไม่สำเร็จ');
            rows = Array.isArray(json.data) ? json.data : [];
            fillSelect($('pss-branch'), 'ทุกสาขา', (json.branches || []).map((b) => [b.id, b.name]));
            fillSelect($('pss-type'), 'ทุกประเภท', [...new Set(rows.map((r) => r.type).filter(Boolean))]
                .sort((a, b) => a.localeCompare(b, 'th')).map((t) => [t, t]));
            render();
        } catch (e) {
            if (seq !== reqSeq) return;
            console.error(e);
            rows = [];
            tableMsg(`${e.message || 'โหลดข้อมูลไม่สำเร็จ'} — กดรีเฟรชอีกครั้ง`);
            KPI_IDS.forEach((id) => set(id, '-'));
            if (typeof showToast === 'function') showToast(e.message || 'โหลดข้อมูลไม่สำเร็จ', 'error');
        } finally {
            if (seq === reqSeq && btn) btn.classList.remove('is-spin');
        }
    };

    // ปุ่ม "วันนี้": กลับวันที่วันนี้ + ล้างสาขา/ประเภท/คำค้น
    const resetToday = () => {
        if ($('pss-date')) $('pss-date').value = ymd(new Date());
        if ($('pss-branch')) $('pss-branch').value = '';
        if ($('pss-type')) $('pss-type').value = '';
        if ($('pss-search')) $('pss-search').value = '';
        load();
    };

    const bind = () => {
        if (bound) return;
        bound = true;
        $('btn-pss-refresh')?.addEventListener('click', load);
        $('btn-pss-today')?.addEventListener('click', resetToday);
        $('pss-date')?.addEventListener('change', load);
        $('pss-branch')?.addEventListener('change', render);
        $('pss-type')?.addEventListener('change', render);
        $('pss-search')?.addEventListener('input', render);
    };

    window.initPurchasingSales = () => {
        bind();
        if ($('pss-date') && !$('pss-date').value) $('pss-date').value = ymd(new Date());
        load();
    };
})();
