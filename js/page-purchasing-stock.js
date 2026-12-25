// สรุปสต็อกสำหรับสั่งซื้อ (กลุ่มเมนู ซื้อ) — ฝ่ายสั่งซื้อดูว่ารุ่น/ความจุไหนที่สาขาไหนใกล้หมด
// โหลดแบบ dynamic เฉพาะตอนเปิดหน้านี้ · พึ่งพา window.authFetch, window.showToast, API_BASE_URL (global จาก script.js)
// ข้อมูลจาก GET /purchasing/stock-summary?date= → { date, branches:[{id,name}], data:[{name,type,capacity,unit,kind,branch_id,branch_name,stock,sold_today,sold_7d,sold_30d}] }
// สถานะ (หมดแล้ว/ใกล้หมด/ปกติ) คำนวณที่หน้าเว็บจากเกณฑ์ที่ผู้ใช้ตั้ง เซิร์ฟเวอร์ส่งแค่ตัวเลขดิบ
(function () {
    const $ = (id) => document.getElementById(id);
    const esc = (s) => String(s == null ? '' : s)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    const fmt = (n) => Number(n || 0).toLocaleString('th-TH');
    const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

    const TH_KEY = 'ps_low_thresholds';
    const DEFAULT_TH = { device: 3, acc: 5 }; // ค่าเดียวกับหน้าสต็อกสาขาเดิม (เครื่อง ≤ 3, อุปกรณ์เสริม ≤ 5)

    let bound = false;
    let loading = false;
    let rows = [];
    let statusFilter = 'need'; // need = หมดแล้ว + ใกล้หมด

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

    // เติมตัวเลือกแบบคงค่าที่เลือกไว้ตอนโหลดใหม่
    const fillSelect = (el, first, items) => {
        if (!el) return;
        const cur = el.value;
        el.innerHTML = `<option value="">${first}</option>` + items.map(([v, label]) => `<option value="${esc(v)}">${esc(label)}</option>`).join('');
        if (items.some(([v]) => v === cur)) el.value = cur;
    };

    const setChips = () => {
        document.querySelectorAll('#ps-status-chips [data-ps-status]').forEach((b) => {
            const on = b.dataset.psStatus === statusFilter;
            b.setAttribute('aria-pressed', String(on));
            ['ring-2', 'ring-accent-ink', 'text-accent-ink'].forEach((c) => b.classList.toggle(c, on));
            b.classList.toggle('text-ink', !on);
        });
    };

    const render = () => {
        const body = $('ps-body');
        if (!body) return;
        const th = currentThresholds();
        const branch = $('ps-branch')?.value || '';
        const type = $('ps-type')?.value || '';
        const q = ($('ps-search')?.value || '').trim().toLowerCase();

        // ตัวกรองสาขา/ประเภท/คำค้น ใช้กับทั้งการ์ดสรุปและตาราง · ตัวกรองสถานะใช้กับตารางอย่างเดียว (ไม่งั้นตัวเลขบนการ์ดเปลี่ยนตามชิป)
        const base = rows.filter((r) => (!branch || r.branch_id === branch)
            && (!type || r.type === type)
            && (!q || `${r.name} ${r.type} ${r.capacity} ${r.branch_name}`.toLowerCase().includes(q)))
            .map((r) => ({ r, st: statusOf(r, th) }));

        const set = (id, v) => { const el = $(id); if (el) el.textContent = v; };
        set('ps-kpi-out', fmt(base.filter((x) => x.st === 'out').length));
        set('ps-kpi-low', fmt(base.filter((x) => x.st === 'low').length));
        set('ps-kpi-sold', fmt(base.reduce((t, x) => t + x.r.sold_today, 0)));
        set('ps-kpi-stock', fmt(base.reduce((t, x) => t + x.r.stock, 0)));

        const shown = base.filter((x) => statusFilter === 'all'
            || (statusFilter === 'need' ? x.st !== 'ok' : x.st === statusFilter))
            .sort((a, b) => RANK[a.st] - RANK[b.st]
                || a.r.stock - b.r.stock
                || b.r.sold_7d - a.r.sold_7d
                || a.r.name.localeCompare(b.r.name, 'th')
                || a.r.branch_name.localeCompare(b.r.branch_name, 'th'));

        set('ps-count', `แสดง ${fmt(shown.length)} จาก ${fmt(base.length)} รายการ`);
        if (!shown.length) {
            body.innerHTML = `<tr><td colspan="10" class="px-5 py-10 text-center text-body-muted">${
                statusFilter === 'need' ? 'ไม่มีรายการที่ต้องสั่งซื้อในตอนนี้' : 'ไม่พบรายการตามที่กรอง'}</td></tr>`;
            return;
        }
        const num = (n, bold) => `<td class="px-3 py-3 text-right ${n > 0 ? (bold ? 'text-ink font-semibold' : 'text-ink') : 'text-body-muted'}">${fmt(n)}</td>`;
        body.innerHTML = shown.map(({ r, st }) => {
            // พอขายอีกกี่วัน = สต็อก ÷ ยอดขายเฉลี่ยต่อวัน (30 วัน) — ไม่มียอดขายเลยบอกไม่ได้
            const days = r.sold_30d > 0 ? Math.floor(r.stock / (r.sold_30d / 30)) : null;
            return `<tr class="hover:bg-panel/30 transition-colors">
                <td class="px-5 py-3 text-ink font-medium">${esc(r.name)}</td>
                <td class="px-3 py-3 text-body-muted">${esc(r.type || '-')}</td>
                <td class="px-3 py-3 text-body-muted">${esc(r.capacity || '-')}</td>
                <td class="px-3 py-3 text-ink">${esc(r.branch_name)}</td>
                ${num(r.sold_today, true)}${num(r.sold_7d)}${num(r.sold_30d)}
                <td class="px-3 py-3 text-right text-ink font-semibold">${fmt(r.stock)} <span class="text-xs font-normal text-body-muted">${esc(r.unit || '')}</span></td>
                <td class="px-3 py-3 text-right text-body-muted">${days === null ? '-' : `${fmt(days)} วัน`}</td>
                <td class="px-5 py-3">${PILL[st]}</td>
            </tr>`;
        }).join('');
    };

    const load = async () => {
        if (loading) return;
        loading = true;
        const body = $('ps-body');
        if (body) body.innerHTML = '<tr><td colspan="10" class="px-5 py-10 text-center text-body-muted">กำลังโหลด...</td></tr>';
        try {
            const date = $('ps-date')?.value || ymd(new Date());
            const res = await authFetch(`${API_BASE_URL}/purchasing/stock-summary?date=${encodeURIComponent(date)}`);
            const json = await res.json();
            if (!json.success) throw new Error(json.message || 'โหลดข้อมูลไม่สำเร็จ');
            rows = Array.isArray(json.data) ? json.data : [];
            fillSelect($('ps-branch'), 'ทุกสาขา', (json.branches || []).map((b) => [b.id, b.name]));
            fillSelect($('ps-type'), 'ทุกประเภท', [...new Set(rows.map((r) => r.type).filter(Boolean))]
                .sort((a, b) => a.localeCompare(b, 'th')).map((t) => [t, t]));
            render();
        } catch (e) {
            console.error(e);
            rows = [];
            if (body) body.innerHTML = `<tr><td colspan="10" class="px-5 py-10 text-center text-red-400">${esc(e.message || 'โหลดข้อมูลไม่สำเร็จ กดรีเฟรชอีกครั้ง')}</td></tr>`;
            ['ps-kpi-out', 'ps-kpi-low', 'ps-kpi-sold', 'ps-kpi-stock'].forEach((id) => { const el = $(id); if (el) el.textContent = '-'; });
            if (typeof showToast === 'function') showToast(e.message || 'โหลดข้อมูลไม่สำเร็จ', 'error');
        } finally {
            loading = false;
        }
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
