// ทะเบียนคู่ค้า (Partner) — ผู้จัดจำหน่าย / ลูกค้าองค์กร / ทั้งสองอย่าง
// สิทธิ์: manage_settings (ข้อมูลหลักของระบบ) ตรวจที่เซิร์ฟเวอร์ทุก route — การซ่อนเมนูไม่ใช่การป้องกัน
// นำเข้า Excel: หน้าเว็บอ่านไฟล์ด้วย SheetJS แล้วส่งแถวเป็น JSON มาที่ POST /import (ไม่อัปโหลดไฟล์ขึ้นเซิร์ฟเวอร์)
const express = require('express');
const router = express.Router();
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const { Partner, Employee, AuditLog } = require('../models');
const { requireActiveAccount } = require('../utils/accountStatus');

function verifyToken(req, res, next) {
    const authHeader = req.headers['authorization'];
    const token = authHeader && authHeader.split(' ')[1];
    if (!token) return res.status(401).json({ success: false, message: 'กรุณาเข้าสู่ระบบ' });
    try {
        req.user = jwt.verify(token, process.env.JWT_SECRET);
        next();
    } catch (err) {
        return res.status(401).json({ success: false, message: 'Token ไม่ถูกต้องหรือหมดอายุ' });
    }
}
router.use(verifyToken);
router.use(requireActiveAccount);
router.use((req, res, next) => {
    const perms = (req.user && req.user.permissions) || {};
    if (!perms.manage_settings) {
        return res.status(403).json({ success: false, message: 'คุณไม่มีสิทธิ์จัดการคู่ค้า (ต้องการสิทธิ์ตั้งค่าระบบ)' });
    }
    next();
});

async function logActivity(req, action, description, targetId, details) {
    try {
        const emp = await Employee.findById(req.user.employee_id);
        await AuditLog.create({
            action, module: 'SETTINGS', description,
            target_id: targetId || null,
            reference_no: '',
            details: details || null,
            ip_address: req.ip,
            user_id: req.user.employee_id,
            user_name: emp ? emp.name : 'ไม่ทราบ',
            branch_id: (emp && emp.branch_id) || req.user.branch_id || null
        });
    } catch (e) { console.error('Log error:', e.message); }
}

const MAX_IMPORT_ROWS = 2000;
const LIMITS = { name: 120, tax_id: 20, contact_name: 120, phone: 40, email: 120, address: 500, note: 500 };
const TYPE_LABELS = { supplier: 'ผู้จัดจำหน่าย', customer: 'ลูกค้าองค์กร', both: 'ทั้งสองอย่าง' };

// แปลงข้อความประเภทคู่ค้า (ไทย/อังกฤษ) เป็นค่าในระบบ — ว่าง = ผู้จัดจำหน่าย · ไม่รู้จัก = null (ให้แถวนั้นแจ้งผิด)
function parseType(v) {
    const s = String(v == null ? '' : v).trim().toLowerCase();
    if (!s) return 'supplier';
    if (['supplier', 'ผู้จัดจำหน่าย', 'ซัพพลายเออร์', 'ผู้ขาย', 'ซัพ'].includes(s)) return 'supplier';
    if (['customer', 'ลูกค้า', 'ลูกค้าองค์กร', 'ลูกค้านิติบุคคล'].includes(s)) return 'customer';
    if (['both', 'ทั้งสอง', 'ทั้งสองอย่าง', 'ทั้งคู่'].includes(s)) return 'both';
    return null;
}

// ทำความสะอาด + ตรวจแถวเดียว — คืน { value } หรือ { error }
function cleanPartner(raw) {
    const r = raw || {};
    const str = (k) => String(r[k] == null ? '' : r[k]).replace(/\s+/g, ' ').trim();
    const v = {
        name: str('name'),
        tax_id: str('tax_id').replace(/[\s-]/g, ''),
        contact_name: str('contact_name'),
        phone: str('phone'),
        email: str('email'),
        address: String(r.address == null ? '' : r.address).trim(),
        note: String(r.note == null ? '' : r.note).trim()
    };
    if (!v.name) return { error: 'ไม่มีชื่อคู่ค้า' };
    for (const [k, max] of Object.entries(LIMITS)) {
        if (v[k].length > max) return { error: `${k === 'name' ? 'ชื่อ' : k === 'tax_id' ? 'เลขผู้เสียภาษี' : k === 'phone' ? 'เบอร์โทร' : k === 'email' ? 'อีเมล' : k === 'address' ? 'ที่อยู่' : k === 'note' ? 'หมายเหตุ' : 'ผู้ติดต่อ'}ยาวเกินกำหนด (ไม่เกิน ${max} ตัวอักษร)` };
    }
    if (v.tax_id && !/^\d{10,13}$/.test(v.tax_id)) return { error: 'เลขผู้เสียภาษีต้องเป็นตัวเลข 10-13 หลัก' };
    if (v.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.email)) return { error: 'รูปแบบอีเมลไม่ถูกต้อง' };
    const type = parseType(r.partner_type);
    if (!type) return { error: 'ประเภทไม่ถูกต้อง (ใช้: ผู้จัดจำหน่าย / ลูกค้าองค์กร / ทั้งสองอย่าง)' };
    v.partner_type = type;
    return { value: v };
}

const nameKey = (s) => String(s || '').trim().toLowerCase();

// เจอคู่ค้าซ้ำ: เลขผู้เสียภาษีตรงกัน (ถ้ามี) ก่อน ไม่งั้นเทียบชื่อ (ไม่สนตัวพิมพ์เล็ก/ใหญ่)
function buildIndex(list) {
    const byTax = new Map();
    const byName = new Map();
    list.forEach(p => {
        if (p.tax_id) byTax.set(p.tax_id, p);
        byName.set(nameKey(p.name), p);
    });
    return { byTax, byName, find: (v) => (v.tax_id && byTax.get(v.tax_id)) || byName.get(nameKey(v.name)) || null };
}

// GET /api/partners?q=&type=&active=
router.get('/', async (req, res) => {
    try {
        const filter = {};
        if (['supplier', 'customer', 'both'].includes(req.query.type)) filter.partner_type = req.query.type;
        if (req.query.active === 'true') filter.is_active = true;
        if (req.query.active === 'false') filter.is_active = false;
        const partners = await Partner.find(filter).sort({ name: 1 }).limit(5000).lean();
        res.json({ success: true, partners });
    } catch (err) {
        console.error('API Error GET /api/partners:', err);
        res.status(500).json({ success: false, message: 'โหลดรายชื่อคู่ค้าไม่สำเร็จ' });
    }
});

// POST /api/partners
router.post('/', async (req, res) => {
    try {
        const { value, error } = cleanPartner(req.body);
        if (error) return res.status(400).json({ success: false, message: error });
        const all = await Partner.find().select('name tax_id').lean();
        const dup = buildIndex(all).find(value);
        if (dup) return res.status(409).json({ success: false, message: `มีคู่ค้า "${dup.name}" อยู่แล้ว (เลขผู้เสียภาษีหรือชื่อซ้ำ)` });
        const partner = await Partner.create({ ...value, is_active: req.body.is_active !== false, created_by: req.user.employee_id });
        await logActivity(req, 'CREATE', `เพิ่มคู่ค้า ${partner.name} (${TYPE_LABELS[partner.partner_type]})`, partner._id);
        res.status(201).json({ success: true, partner });
    } catch (err) {
        console.error('API Error POST /api/partners:', err);
        res.status(500).json({ success: false, message: 'บันทึกคู่ค้าไม่สำเร็จ' });
    }
});

// PUT /api/partners/:id
router.put('/:id', async (req, res) => {
    try {
        if (!mongoose.Types.ObjectId.isValid(req.params.id)) return res.status(404).json({ success: false, message: 'ไม่พบคู่ค้า' });
        const { value, error } = cleanPartner(req.body);
        if (error) return res.status(400).json({ success: false, message: error });
        const all = await Partner.find({ _id: { $ne: req.params.id } }).select('name tax_id').lean();
        const dup = buildIndex(all).find(value);
        if (dup) return res.status(409).json({ success: false, message: `มีคู่ค้า "${dup.name}" อยู่แล้ว (เลขผู้เสียภาษีหรือชื่อซ้ำ)` });
        const update = { ...value };
        if (typeof req.body.is_active === 'boolean') update.is_active = req.body.is_active;
        const partner = await Partner.findByIdAndUpdate(req.params.id, { $set: update }, { new: true }).lean();
        if (!partner) return res.status(404).json({ success: false, message: 'ไม่พบคู่ค้า' });
        await logActivity(req, 'UPDATE', `แก้ไขคู่ค้า ${partner.name}`, partner._id);
        res.json({ success: true, partner });
    } catch (err) {
        console.error('API Error PUT /api/partners/:id:', err);
        res.status(500).json({ success: false, message: 'แก้ไขคู่ค้าไม่สำเร็จ' });
    }
});

// DELETE /api/partners/:id — ลบเฉพาะทะเบียนคู่ค้า ไม่แตะผู้จัดจำหน่ายเดิม (Supplier) ที่ผูกอยู่
router.delete('/:id', async (req, res) => {
    try {
        if (!mongoose.Types.ObjectId.isValid(req.params.id)) return res.status(404).json({ success: false, message: 'ไม่พบคู่ค้า' });
        const partner = await Partner.findByIdAndDelete(req.params.id).lean();
        if (!partner) return res.status(404).json({ success: false, message: 'ไม่พบคู่ค้า' });
        await logActivity(req, 'DELETE', `ลบคู่ค้า ${partner.name}`, partner._id);
        res.json({ success: true });
    } catch (err) {
        console.error('API Error DELETE /api/partners/:id:', err);
        res.status(500).json({ success: false, message: 'ลบคู่ค้าไม่สำเร็จ' });
    }
});

// POST /api/partners/import   body: { rows: [...], mode: 'skip' | 'update', dry_run: boolean }
// dry_run = ตรวจและสรุปผลให้ดูก่อน ไม่บันทึกอะไร · mode: คู่ค้าที่ซ้ำ skip = ข้าม, update = อัปเดตเฉพาะช่องที่ไฟล์มีค่า
// ไม่เปลี่ยนประเภทของคู่ค้าเดิมเมื่อไฟล์ไม่ได้ระบุประเภท
router.post('/import', async (req, res) => {
    try {
        const rows = Array.isArray(req.body.rows) ? req.body.rows : null;
        if (!rows || rows.length === 0) return res.status(400).json({ success: false, message: 'ไม่พบข้อมูลในไฟล์' });
        if (rows.length > MAX_IMPORT_ROWS) {
            return res.status(400).json({ success: false, message: `นำเข้าได้ครั้งละไม่เกิน ${MAX_IMPORT_ROWS} แถว (ไฟล์นี้มี ${rows.length} แถว) กรุณาแบ่งไฟล์` });
        }
        const mode = req.body.mode === 'update' ? 'update' : 'skip';
        const dryRun = req.body.dry_run === true;

        const existing = await Partner.find().select('name tax_id').lean();
        const idx = buildIndex(existing);
        const seenTax = new Set();
        const seenName = new Set();

        const toCreate = [];
        const toUpdate = []; // { id, set }
        const errors = [];
        let skipped = 0;

        rows.forEach((raw, i) => {
            const rowNo = Number(raw && raw.__row) || (i + 2); // เลขแถวใน Excel (แถวที่ 1 = หัวตาราง)
            const { value, error } = cleanPartner(raw);
            if (error) { errors.push({ row: rowNo, name: String((raw && raw.name) || ''), message: error }); return; }

            // ซ้ำกันเองในไฟล์: เก็บแถวแรก ข้ามแถวหลัง
            const nk = nameKey(value.name);
            if ((value.tax_id && seenTax.has(value.tax_id)) || seenName.has(nk)) {
                errors.push({ row: rowNo, name: value.name, message: 'ซ้ำกับแถวก่อนหน้าในไฟล์ (ข้าม)' });
                return;
            }
            if (value.tax_id) seenTax.add(value.tax_id);
            seenName.add(nk);

            const dup = idx.find(value);
            if (dup) {
                if (mode === 'skip') { skipped++; return; }
                const set = {};
                ['name', 'tax_id', 'contact_name', 'phone', 'email', 'address', 'note'].forEach(k => { if (value[k]) set[k] = value[k]; });
                if (String((raw && raw.partner_type) || '').trim()) set.partner_type = value.partner_type;
                toUpdate.push({ id: dup._id, set });
                return;
            }
            toCreate.push({ ...value, is_active: true, created_by: req.user.employee_id });
        });

        const summary = { total: rows.length, created: toCreate.length, updated: toUpdate.length, skipped, failed: errors.length };
        if (dryRun) return res.json({ success: true, dry_run: true, summary, errors: errors.slice(0, 100) });

        if (toCreate.length) await Partner.insertMany(toCreate, { ordered: false });
        if (toUpdate.length) {
            await Partner.bulkWrite(toUpdate.map(u => ({ updateOne: { filter: { _id: u.id }, update: { $set: u.set } } })));
        }
        await logActivity(req, 'CREATE', `นำเข้าคู่ค้าจาก Excel: เพิ่ม ${summary.created}, อัปเดต ${summary.updated}, ข้าม ${summary.skipped}, ผิดพลาด ${summary.failed}`, null, { summary, mode });
        res.json({ success: true, dry_run: false, summary, errors: errors.slice(0, 100) });
    } catch (err) {
        console.error('API Error POST /api/partners/import:', err);
        res.status(500).json({ success: false, message: 'นำเข้าคู่ค้าไม่สำเร็จ' });
    }
});

module.exports = router;
