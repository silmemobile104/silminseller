const express = require('express');
const router = express.Router();
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');

const JWT_SECRET = process.env.JWT_SECRET || 'silminseller_jwt_secret_key';

// Import Models
const {
    Employee,
    Product,
    Movement,
    StockIssue,
    StockAdjustment,
    StockRequest,
    AccessoryCount,
    Claim,
    Branch,
    Supplier,
    FinanceCompany,
    ProductType,
    ProductUnit,
    ProductColor,
    ProductCapacity,
    ProductCondition,
    ProductName,
    Transaction,
    Transfer,
    Role,
    ImportNotification,
    Member,
    PurchaseOrder,
    AuditLog,
    CashMovement,
    OtherEntry,
    FinanceReceivable,
    StockAuditSession,
    StockAuditItem,
    Deposit,
    AccountChart,
    DisbursementVoucher,
    Expense,
    AccountDocument,
    AccountBookLink
} = require('../models');

// รายการเดินบัญชี → รหัสเอกสาร (ตั้งค่าที่ #account-doc-links) — ระบบหาสมุดบัญชีจากการเชื่อมที่เปิดใช้งานอยู่
const LEDGER_DOC_CODE = {
    SALE_CASH: '2A',        // ขายสด
    SALE_CREDIT: '2S',      // ขายเชื่อ (ไฟแนนซ์ชำระครบในงวด)
    RECEIPT: '3S',          // รับชำระ (รับเงินไฟแนนซ์ย้อนหลัง)
    PO_CASH: '2B',          // ซื้อสด
    EXPENSE: '2E',          // ค่าใช้จ่าย
    OTHER_INCOME: '2I'      // รายได้อื่น
};

// ใส่ doc_code/doc_name/book_code/book_name ให้ทุกแถว ledger — 3 query ครั้งเดียว ไม่ query ในลูป
async function attachLedgerBooks(ledger) {
    const [docs, links] = await Promise.all([
        AccountDocument.find({ is_active: true }).lean(),
        AccountBookLink.find({ is_active: true }).populate('book_id', 'book_code book_name').lean()
    ]);
    const docByCode = new Map(docs.map(d => [d.doc_code, d]));
    const bookByDoc = new Map();
    links.forEach(l => {
        const key = String(l.document_id);
        if (l.book_id && !bookByDoc.has(key)) bookByDoc.set(key, l.book_id);
    });
    ledger.forEach(item => {
        const doc = docByCode.get(item.doc_code);
        const book = doc ? bookByDoc.get(String(doc._id)) : null;
        item.doc_name = doc ? doc.doc_name : '';
        item.book_code = book ? book.book_code : '';
        item.book_name = book ? book.book_name : '';
    });
}

const { uploadBufferToDriveInFolder, trashDriveFilesByUrls } = require('../utils/googleDrive');
const paymentProof = require('../utils/paymentProof');
const mdCache = require('../utils/masterDataCache');
const { nextDocNo } = require('../utils/docNumber');
const { requireActiveAccount, clearAccountStatusCache } = require('../utils/accountStatus');
// บันทึกยอดเข้า-ออกต่อรายการ (AccountItemEvent) — เรียกหลังเอกสารเปลี่ยน ไม่รอผลและไม่ทำให้เส้นทางหลักล้ม (utils/accountEntries.js)
const { computePnl } = require('../utils/pnlReport');
const { queueRefresh: queueAcctRefresh, analyzeBill, loadTransactionContext, rebuildAll: rebuildAcctEntries } = require('../utils/accountEntries');

// ข้อมูลหลักที่ตัวคำนวณยอดบิลขายอ่าน (หน่วย "เครื่อง" แยกเครื่อง/อุปกรณ์เสริม, ประเภทสินค้า + บริษัทไฟแนนซ์ = % ค่าคอม)
// แก้/ลบแล้วคำนวณยอดบิลขายใหม่ทันทีแบบไม่รอผล — ไม่ปล่อยให้ยอดค้างไม่ตรงจนรอบ reconcile ตี 3:30
// rebuild อื่นวิ่งอยู่ = ลองใหม่อีกครั้งใน 1 นาที (ยังพลาดอีกก็เหลือรอบ reconcile เป็นตาข่าย)
const TXN_ACCT_MASTER = new Set(['productunit', 'producttype', 'financecompany']);
function queueTxnAcctRebuild(collection, retried) {
    if (!TXN_ACCT_MASTER.has(collection)) return;
    rebuildAcctEntries({ dryRun: false, types: ['transaction'] }).catch(err => {
        if (err && err.code === 'REBUILD_BUSY' && !retried) setTimeout(() => queueTxnAcctRebuild(collection, true), 60 * 1000);
        else console.error('[accountEntries] คำนวณยอดบิลขายใหม่หลังแก้ข้อมูลหลักไม่สำเร็จ:', err && err.message);
    });
}

// อัปโหลดรูปหน้าตรงสมาชิก (จากเครื่องอ่านบัตร) ขึ้น Google Drive แทนการเก็บ base64 ดิบใน DB
// - ถ้าเป็น URL อยู่แล้ว (เช่น ส่งค่าเดิมกลับมาตอนแก้ไขข้อมูล) ไม่ต้องอัปโหลดซ้ำ
// - ถ้าอัปโหลดไม่สำเร็จ (Drive ล่ม ฯลฯ) fallback เก็บ base64 เดิมไว้ก่อน ดีกว่าไม่มีรูปเลย
const uploadMemberPhotoIfNeeded = async (photoInput, citizenId) => {
    if (!photoInput || typeof photoInput !== 'string' || photoInput.trim() === '') return '';
    if (photoInput.startsWith('http')) return photoInput;

    try {
        const matches = photoInput.match(/^data:([A-Za-z-+\/]+);base64,([\s\S]+)$/);
        let buffer, mimeType;
        if (matches && matches.length === 3) {
            mimeType = matches[1];
            buffer = Buffer.from(matches[2], 'base64');
        } else {
            mimeType = 'image/jpeg';
            buffer = Buffer.from(photoInput, 'base64');
        }
        const fileName = `MEMBER_PHOTO_${(citizenId || '').trim() || Date.now()}_${Date.now()}.jpg`;
        const folderName = 'รูปสมาชิก';
        return await uploadBufferToDriveInFolder(buffer, mimeType, fileName, folderName);
    } catch (err) {
        console.error('Error uploading member photo to Drive:', err);
        return photoInput; // fallback: เก็บ base64 เดิมไว้แทนที่จะเสียรูปไปเลย
    }
};

// ==========================================
// JWT Verification Middleware (ตรวจสอบ Token)
// ==========================================
const verifyToken = (req, res, next) => {
    // ข้าม middleware สำหรับ route login
    if (req.path === '/auth/login') {
        return next();
    }

    const authHeader = req.headers['authorization'];
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
        return res.status(401).json({
            success: false,
            message: 'กรุณาเข้าสู่ระบบใหม่อีกครั้ง (ไม่พบ Token)'
        });
    }

    const token = authHeader.split(' ')[1];

    try {
        const decoded = jwt.verify(token, JWT_SECRET);
        if (decoded && decoded.permissions) {
            if (decoded.permissions.manage_stock_audit === undefined) {
                decoded.permissions.manage_stock_audit = (decoded.role === 'แอดมิน' || decoded.role === 'ผู้จัดการ' || decoded.permissions.manage_settings || false);
            }
            if (decoded.permissions.do_stock_audit === undefined) {
                decoded.permissions.do_stock_audit = (decoded.role === 'แอดมิน' || decoded.role === 'ผู้จัดการ' || decoded.permissions.do_pos || false);
            }
            // token ที่ออกก่อนมีสิทธิ์ดูประวัติการขาย — ยึดตาม do_pos เหมือนเดิม
            if (decoded.permissions.view_sales_history === undefined) {
                decoded.permissions.view_sales_history = !!decoded.permissions.do_pos;
            }
            // token ที่ออกก่อนมีสิทธิ์การชำระเงินระบบสั่งซื้อ — ยึดตาม manage_finance เหมือนเดิม
            if (decoded.permissions.pay_po === undefined) {
                decoded.permissions.pay_po = !!decoded.permissions.manage_finance;
            }
            if (decoded.permissions.view_po_dashboard === undefined) {
                decoded.permissions.view_po_dashboard = !!decoded.permissions.manage_po;
            }
            // token ที่ออกก่อนมีสิทธิ์ระบบเบิกสินค้าแยก — ยึดตามสิทธิ์ที่เมนูนั้นเคยผูกอยู่
            if (decoded.permissions.request_stock === undefined) {
                decoded.permissions.request_stock = !!decoded.permissions.manage_stock;
            }
            if (decoded.permissions.manage_stock_requests === undefined) {
                decoded.permissions.manage_stock_requests = !!decoded.permissions.manage_po;
            }
            if (decoded.permissions.prepare_stock_requests === undefined) {
                decoded.permissions.prepare_stock_requests = !!decoded.permissions.manage_transfers;
            }
            // token ที่ออกก่อนมีสิทธิ์นับ/ตรวจนับสต็อกอุปกรณ์เสริม — ยึดตามสิทธิ์ตรวจนับสต็อกประจำวันเดิม
            if (decoded.permissions.count_accessory_stock === undefined) {
                decoded.permissions.count_accessory_stock = !!decoded.permissions.do_stock_audit;
            }
            if (decoded.permissions.audit_accessory_stock === undefined) {
                decoded.permissions.audit_accessory_stock = !!decoded.permissions.manage_stock_audit;
            }
        }
        req.user = decoded; // { employee_id, role, branch_id }
        requireActiveAccount(req, res, next);
    } catch (error) {
        console.error('JWT verification failed:', error.message);
        return res.status(401).json({
            success: false,
            message: 'เซสชั่นหมดอายุ กรุณาเข้าสู่ระบบใหม่'
        });
    }
};

// ==========================================
// Helper to log user activities in Audit Trail
// ==========================================
async function logActivity(req, action, module, description, referenceNo = null, targetId = null, details = null) {
    try {
        const userId = req.user ? req.user.employee_id : null;
        if (!userId) {
            console.warn('[AUDIT] No user found in request to log action:', action);
            return;
        }

        // Get employee name
        const emp = await Employee.findById(userId);
        const userName = emp ? emp.name : 'Unknown User';

        const ip = req.headers['x-forwarded-for'] || req.socket.remoteAddress;

        await AuditLog.create({
            action,
            module,
            description,
            target_id: targetId ? targetId.toString() : null,
            reference_no: referenceNo,
            details,
            ip_address: ip,
            user_id: userId,
            user_name: userName,
            branch_id: (emp && emp.branch_id) || req.user.branch_id || null
        });
        console.log(`[AUDIT] Action logged: ${description}`);
    } catch (err) {
        console.error('[AUDIT] Failed to log activity:', err);
    }
}

// ==========================================
// ตัวตรวจสิทธิ์ฝั่งเซิร์ฟเวอร์ (ใช้กับ route เดี่ยว)
// ==========================================
// การซ่อนเมนูบนหน้าจอไม่ใช่การป้องกัน — ใครก็เรียก API ตรงๆ ได้ จึงต้องตรวจจาก req.user.permissions (JWT) เสมอ
// requirePerm('a', 'b') = ผ่านถ้ามีสิทธิ์ใดสิทธิ์หนึ่ง · ไม่ผ่านตอบ 403 ตามกติกา "403 = ไม่มีสิทธิ์ทำสิ่งนี้"
const requirePerm = (...keys) => (req, res, next) => {
    const perms = (req.user && req.user.permissions) || {};
    if (keys.some(k => perms[k])) return next();
    return res.status(403).json({ success: false, message: 'คุณไม่มีสิทธิ์ใช้งานส่วนนี้' });
};
// ข้อมูลหลัก: ต้องมีสิทธิ์ตั้งค่า (manage_settings) · บริษัทไฟแนนซ์แก้ได้จากหน้าตรวจสอบออเดอร์ด้วย (verify_orders)
// ตำแหน่งที่จะมอบให้ผู้อื่น ผู้มอบต้องมีสิทธิ์ครบทุกข้อของตำแหน่งนั้น (กันผู้จัดการสร้าง/เลื่อนใครเป็นแอดมิน)
const canAssignRole = async (req, roleName) => {
    const perms = (req.user && req.user.permissions) || {};
    if (!roleName) return true;
    if (roleName === 'แอดมิน' || roleName === 'Administrator') return !!perms.manage_roles;
    const roleDoc = await Role.findOne({ name: roleName }).lean();
    if (!roleDoc) return true;
    const rp = roleDoc.permissions || {};
    // เทียบเฉพาะสิทธิ์อ่อนไหว (สิทธิ์ใช้งานทั่วไปของหน้าร้านไม่ต้องเทียบ ไม่งั้นผู้จัดการตั้งพนักงานขายไม่ได้)
    const SENSITIVE = ['manage_roles', 'manage_personnel', 'manage_branches', 'manage_settings', 'manage_finance', 'manage_database', 'manage_po', 'pay_po', 'verify_orders', 'delete_stock'];
    return SENSITIVE.every(k => !rp[k] || perms[k]);
};
// เลขบัตรประชาชน: เห็นเต็มเฉพาะผู้มีสิทธิ์จัดการ นอกนั้นปิดเหลือ 3 หลักท้าย
const canSeeFullCitizenId = (req) => {
    const p = (req.user && req.user.permissions) || {};
    return !!(p.manage_personnel || p.manage_settings || p.manage_finance || p.verify_orders || p.manage_roles);
};
const maskCitizenId = (v) => (v && String(v).length > 3) ? 'x'.repeat(String(v).length - 3) + String(v).slice(-3) : v;
const maskMembers = (req, list) => canSeeFullCitizenId(req) ? list : list.map(m => ({ ...m, citizen_id: maskCitizenId(m.citizen_id) }));
const requireMasterWrite = (req, res, next) => {
    const perms = (req.user && req.user.permissions) || {};
    if (perms.manage_settings) return next();
    if (perms.verify_orders && String(req.params.collection || '').toLowerCase() === 'financecompany') return next();
    return res.status(403).json({ success: false, message: 'คุณไม่มีสิทธิ์แก้ไขข้อมูลหลัก' });
};

// ==========================================
// ERP Helpers (Stock Balances + Movement)
// ==========================================
// เจ้าของร้านกำหนด: ข้อมูลใบโอน/รอบตรวจนับ/ประวัติเครื่อง/ประวัติรับเข้า ดูได้เฉพาะสาขาตัวเอง ยกเว้นแอดมินเท่านั้น
// (ต่างจาก getRequestedBranchId ที่ผู้จัดการและ filter_stock_branch ดูได้ทุกสาขา)
const isOwnBranchOrAdmin = (req, ...branches) => {
    if (isAdminRole(req)) return true;
    const own = req.user && req.user.branch_id ? String(req.user.branch_id) : '';
    return !!own && branches.some(b => b && String(b._id || b) === own);
};
const OTHER_BRANCH_DENIED = { success: false, message: 'ดูหรือแก้ไขได้เฉพาะข้อมูลของสาขาตัวเอง' };

const getRequestedBranchId = (req) => {
    const userRole = req.user && req.user.role ? req.user.role : '';
    const userBranchId = req.user && req.user.branch_id ? req.user.branch_id : null;
    const userPermissions = req.user && req.user.permissions ? req.user.permissions : {};

    // Admin/ผู้จัดการ หรือมีสิทธิ์ filter_stock_branch สามารถเลือกสาขาผ่าน query หรือดูทั้งหมดได้
    const canFilterBranch = userPermissions.filter_stock_branch || userRole === 'Administrator' || userRole === 'ผู้จัดการ';

    if (canFilterBranch) {
        if (req.query && req.query.branch_id) return req.query.branch_id;
        return 'ALL'; // แทนที่จะบังคับให้ใช้สาขาตัวเอง ให้คืนค่า 'ALL' เพื่อบอกว่าดูได้ทุกสาขา
    }

    // พนักงานขาย/คนไม่มีสิทธิ์: บังคับสาขาตามตัวเอง
    return userBranchId;
};

// ขายแทนสาขาอื่น + เลือกวันเวลาขายย้อนหลังได้ (การตัดสินใจของเจ้าของ): เฉพาะแอดมินและพนักงานบัญชี
// ตรวจจากบทบาทใน token เท่านั้น — หน้าเว็บแค่ซ่อน/แสดงช่องเลือกให้ตรงกัน (canSellForAnyBranch ใน script.js)
const SELL_ANY_BRANCH_ROLES = ['Administrator', 'แอดมิน', 'พนักงานบัญชี'];
const canSellForAnyBranch = (req) => SELL_ANY_BRANCH_ROLES.includes(req.user && req.user.role);

// ==========================================
// ตรวจสอบออเดอร์ (#order-verification) — ตัวช่วยของฝ่ายบัญชี
// ==========================================
// ซื้อสด = เก็บเงินครบตั้งแต่หน้าร้าน ส่วนจัดไฟแนนซ์ = รอไฟแนนซ์โอนเข้ามา บัญชีถึงจะกดยืนยัน
const resolveDefaultPaymentStatus = (paymentType) =>
    (paymentType === 'จัดไฟแนนซ์' ? 'ยังไม่ชำระ' : 'ชำระแล้ว');

// สถานะการชำระเงินที่หน้าตรวจสอบออเดอร์แสดง — มีความจริงแหล่งเดียวต่อบิลเสมอ:
//   บิลผ่อนที่มีเอกสารลูกหนี้ (FinanceReceivable) -> ยึดสถานะของเอกสารนั้น เพราะหน้า #accounting เขียนที่นั่น
//   บิลซื้อสด / บิลผ่อนเก่าที่ไม่มีเอกสารลูกหนี้    -> ยึด Transaction.payment_status
// ห้าม mirror สองที่ให้ตรงกันเอง — เคยเป็นบ่อเกิดของข้อมูลเงินที่ขัดกันระหว่างสองหน้า
const resolvePaymentStatus = (txn, receivable = null) => {
    if (receivable) {
        return (receivable.status === 'ชำระแล้ว' || receivable.status === 'ได้รับเงินครบแล้ว')
            ? 'ชำระแล้ว'
            : 'ยังไม่ชำระ';
    }
    return txn.payment_status || resolveDefaultPaymentStatus(txn.payment_type || txn.payment_method);
};

// ชีทคำนวณรายได้ต่อบิล — สูตรทั้งหมดยืนยันกับฝ่ายบัญชีแล้ว ห้ามแก้โดยไม่ถาม
//
// บิลจัดไฟแนนซ์:
//   ราคาเต็ม       = ราคาเดิมของเครื่องในบิล (ไม่รวมอุปกรณ์เสริมและค่าธรรมเนียม)
//   เงินรับรวม     = ราคาดาวน์ + ค่าใบสัญญา + ค่าระบบ (iCloud)
//   ทุนเช่าซื้อ     = ราคาเต็ม − ราคาดาวน์
//   ค่าคอม         = ผลรวมของ (ทุนเช่าซื้อรายเครื่อง × % ตามประเภทสินค้าของเครื่องนั้น)
//   สินเชื่อ        = ทุนเช่าซื้อ + ค่าคอม
//   รายได้ซิลมีน    = เงินรับรวม + สินเชื่อ
//
// บิลซื้อสด: ไม่มีไฟแนนซ์มาเกี่ยวเลย จึงไม่มีทุนเช่าซื้อ/ค่าคอม/สินเชื่อ
//   รายได้ซิลมีน    = ยอดที่เก็บจากลูกค้าทั้งบิล
//   ⚠️ ห้ามปล่อยให้บิลซื้อสดวิ่งผ่านสูตรไฟแนนซ์ ไม่งั้นจะได้ค่าคอมจากยอดที่ไม่มีไฟแนนซ์เจ้าไหนจ่ายจริง
const DEFAULT_COMMISSION_RATE = 10;

// % ค่าคอมของประเภทสินค้าหนึ่งๆ ในไฟแนนซ์เจ้าหนึ่ง
// ลำดับการหา: เรตเฉพาะประเภท (commission_rates[]) -> เรตเริ่มต้นของเจ้านั้น (commission_rate) -> 10%
const resolveCommissionRate = (fcDoc, typeId) => {
    const base = fcDoc && Number.isFinite(Number(fcDoc.commission_rate))
        ? Number(fcDoc.commission_rate)
        : DEFAULT_COMMISSION_RATE;

    if (!fcDoc || !typeId || !Array.isArray(fcDoc.commission_rates)) return base;

    const hit = fcDoc.commission_rates.find(r => r && r.type_id && String(r.type_id) === String(typeId));
    return hit && Number.isFinite(Number(hit.rate)) ? Number(hit.rate) : base;
};

// แยก "เงินรับรวม" ของบิลจัดไฟแนนซ์ (ดาวน์ + ค่าใบสัญญา + ค่าระบบ) เป็นเงินสด/เงินโอน
// ผลรวมเท่ากับ receivedTotal เสมอ แม้ฝ่ายบัญชีจะแก้ราคาดาวน์ทีหลัง (ส่วนต่างตกไปที่เงินโอน)
// บิลเก่าไม่ได้บันทึกว่าค่าธรรมเนียมจ่ายด้วยอะไร จึงประมาณตามวิธีจ่ายดาวน์:
// ดาวน์โอนล้วน = ค่าธรรมเนียมโอนด้วย / อย่างอื่น = เงินสด (หน้าขายตัดเงินสดก่อนเสมอ)
const splitFinanceReceived = (txn, receivedTotal) => {
    const downCash = Number(txn.finance_down_payment_cash) || 0;
    const downTrans = Number(txn.finance_down_payment_transfer) || 0;
    // บิลเก่าที่ไม่ได้บันทึกว่าดาวน์จ่ายด้วยอะไรเลย (ไม่มีทั้งสดและโอน) แต่มียอดดาวน์ = ถือเป็นเงินสดทั้งก้อน
    // กติกาเดียวกับหน้าสรุปรายวัน — อยู่ที่นี่ที่เดียวเพื่อให้บัญชี/สรุปรายวัน/ตรวจสอบออเดอร์/ประวัติการขายแยกสด-โอนตรงกัน
    // (ถ้าบิลบันทึกการแยกค่าธรรมเนียมไว้แล้ว ให้ใช้ข้อมูลนั้นต่อ ไม่ข้าม)
    const feeTotal = (Number(txn.contract_fee) || 0) + (Number(txn.icloud_fee) || 0);
    const hasFeeSplit = txn.finance_fee_cash != null || txn.finance_fee_transfer != null;
    // "มีข้อมูลแยกค่าธรรมเนียม" ต่อเมื่อมียอดมากกว่า 0 จริง — การแก้บิลจะเขียน 0/0 ลงทุกครั้ง ซึ่งไม่ใช่ข้อมูลที่บันทึกไว้
    const feeSplitHasAmount = (Number(txn.finance_fee_cash) || 0) > 0 || (Number(txn.finance_fee_transfer) || 0) > 0;
    // บิลเก่าที่ดาวน์ไม่ได้แยกสด/โอน → ดาวน์เป็นเงินสด (กติกาเดิมของหน้าสรุปรายวัน)
    // ส่วนค่าธรรมเนียมใช้การแยกที่บันทึกไว้ถ้ามี ไม่งั้นเป็นเงินสดด้วย
    const legacyDown = Number(txn.down_payment) || 0;
    if (downCash === 0 && downTrans === 0 && legacyDown > 0) {
        const legacyFeeCash = feeSplitHasAmount ? (Number(txn.finance_fee_cash) || 0) : feeTotal;
        const cash = Math.min(receivedTotal, Math.max(0, legacyDown + legacyFeeCash));
        return { cash, transfer: Math.max(0, receivedTotal - cash) };
    }
    const feeCash = hasFeeSplit
        ? (Number(txn.finance_fee_cash) || 0)
        : ((downCash === 0 && downTrans > 0) ? 0 : feeTotal);
    const cash = Math.min(receivedTotal, Math.max(0, downCash + feeCash));
    return { cash, transfer: Math.max(0, receivedTotal - cash) };
};

// การแยกเงินดาวน์เป็นสด/โอนที่ใช้อยู่จริงของบิล — บิลเก่าที่ไม่ได้แยก (0/0 แต่มีดาวน์) = เงินสดทั้งก้อน (ตรงกับ splitFinanceReceived)
const resolveDownSplit = (txn) => {
    const cash = Number(txn.finance_down_payment_cash) || 0;
    const transfer = Number(txn.finance_down_payment_transfer) || 0;
    const down = Number(txn.down_payment) || 0;
    if (cash === 0 && transfer === 0 && down > 0) return { cash: down, transfer: 0 };
    return { cash, transfer };
};

// การแยกค่าธรรมเนียม (ค่าใบสัญญา + ค่าระบบ) เป็นสด/โอนที่ใช้อยู่จริงของบิล — กติกาเดียวกับ splitFinanceReceived
// (บิลที่ไม่ได้บันทึกไว้ใช้การประมาณตามวิธีจ่ายดาวน์) ใช้เติมค่าเริ่มต้นให้ช่องกรอกในหน้าตรวจสอบออเดอร์
const resolveFeeSplit = (txn) => {
    const feeTotal = (Number(txn.contract_fee) || 0) + (Number(txn.icloud_fee) || 0);
    const downCash = Number(txn.finance_down_payment_cash) || 0;
    const downTrans = Number(txn.finance_down_payment_transfer) || 0;
    const hasFeeSplit = txn.finance_fee_cash != null || txn.finance_fee_transfer != null;
    const feeSplitHasAmount = (Number(txn.finance_fee_cash) || 0) > 0 || (Number(txn.finance_fee_transfer) || 0) > 0;
    let cash;
    if (downCash === 0 && downTrans === 0 && (Number(txn.down_payment) || 0) > 0) {
        cash = feeSplitHasAmount ? (Number(txn.finance_fee_cash) || 0) : feeTotal;
    } else {
        cash = hasFeeSplit ? (Number(txn.finance_fee_cash) || 0) : ((downCash === 0 && downTrans > 0) ? 0 : feeTotal);
    }
    cash = Math.min(feeTotal, Math.max(0, cash));
    return { cash, transfer: Math.max(0, Math.round((feeTotal - cash) * 100) / 100) };
};

// ภาพเรตค่าคอมของไฟแนนซ์ ณ ตอนนี้ — เก็บลงบิลตอนขาย
const buildCommissionSnapshot = (fcDoc) => fcDoc ? {
    commission_rate: Number.isFinite(Number(fcDoc.commission_rate)) ? Number(fcDoc.commission_rate) : DEFAULT_COMMISSION_RATE,
    commission_rates: (fcDoc.commission_rates || []).map(r => ({ type_id: r.type_id, rate: Number(r.rate) }))
} : null;

// deviceItems: รายการเครื่องในบิล ({ product_name, type_id, type_name, price, quantity })
// ราคาเต็มและค่าคอมคิดจากอาร์เรย์นี้ตัวเดียว ผู้เรียกจึงไม่ต้องส่ง fullPrice มาซ้ำ
const buildOrderFinanceSheet = (txn, deviceItems, liveFcDoc, receivable = null) => {
    // บิลที่ล็อกเรตไว้ตอนขายใช้เรตนั้นเสมอ ไม่ตามเรตปัจจุบันของไฟแนนซ์
    const fcDoc = txn.commission_snapshot || liveFcDoc;
    const down = Number(txn.down_payment) || 0;
    const contractFee = Number(txn.contract_fee) || 0;
    const icloudFee = Number(txn.icloud_fee) || 0;
    const lineTotal = (it) => (Number(it.price) || 0) * (Number(it.quantity) || 1);
    const fullPrice = (deviceItems || []).reduce((sum, it) => sum + lineTotal(it), 0);

    if ((txn.payment_type || txn.payment_method) !== 'จัดไฟแนนซ์') {
        const receivedTotal = Number(txn.total_amount) || 0;
        return {
            full_price: fullPrice,
            down_payment: down,
            contract_fee: contractFee,
            icloud_fee: icloudFee,
            received_total: receivedTotal,
            hire_purchase: 0,
            down_percent: 0,
            commission_rate: 0,
            commission: 0,
            commission_lines: [],
            commission_mixed: false,
            credit_amount: 0,
            silmin_revenue: receivedTotal,
            outstanding: 0
        };
    }

    const receivedTotal = down + contractFee + icloudFee;
    const hirePurchase = fullPrice - down;
    const baseRate = resolveCommissionRate(fcDoc, null);

    // ค่าคอมคิดแยกรายเครื่อง เพราะไฟแนนซ์เจ้าเดียวกันให้เปอร์เซ็นไม่เท่ากันตามประเภทสินค้า
    // เงินดาวน์ปันส่วนให้แต่ละเครื่องตามสัดส่วนราคา ผลรวมทุนเช่าซื้อรายเครื่องจึงเท่ากับทุนเช่าซื้อทั้งบิลเป๊ะ
    const commissionLines = (fullPrice > 0 ? deviceItems : []).map(it => {
        const linePrice = lineTotal(it);
        const lineHirePurchase = linePrice - (down * (linePrice / fullPrice));
        const rate = resolveCommissionRate(fcDoc, it.type_id);
        return {
            product_name: it.product_name || '',
            type_name: it.type_name || '',
            full_price: linePrice,
            hire_purchase: lineHirePurchase,
            commission_rate: rate,
            commission: lineHirePurchase * (rate / 100)
        };
    });

    // บิลที่หาเครื่องไม่เจอ (สินค้าถูกลบ/ราคาเป็น 0) ยังต้องได้ตัวเลขเดิมเหมือนก่อนมีเรตรายประเภท
    const commission = commissionLines.length
        ? commissionLines.reduce((sum, l) => sum + l.commission, 0)
        : hirePurchase * (baseRate / 100);
    const creditAmount = hirePurchase + commission;

    // เรตที่โชว์บนหน้าจอ: บิลที่ทุกเครื่องเรตเดียวกันก็คือเรตนั้น ส่วนบิลคละประเภทเป็นเรตเฉลี่ยถ่วงน้ำหนัก
    const rates = [...new Set(commissionLines.map(l => l.commission_rate))];
    const effectiveRate = rates.length === 1
        ? rates[0]
        : (hirePurchase !== 0 ? (commission / hirePurchase) * 100 : baseRate);

    return {
        full_price: fullPrice,
        down_payment: down,
        contract_fee: contractFee,
        icloud_fee: icloudFee,
        received_total: receivedTotal,
        hire_purchase: hirePurchase,
        down_percent: fullPrice > 0 ? (down / fullPrice) * 100 : 0,
        commission_rate: effectiveRate,
        commission,
        commission_lines: commissionLines,
        commission_mixed: rates.length > 1,
        credit_amount: creditAmount,
        silmin_revenue: receivedTotal + creditAmount,
        // ยอดที่ไฟแนนซ์ยังค้างจ่ายให้ร้าน = สินเชื่อทั้งก้อน ตราบใดที่ยังไม่กดว่าชำระแล้ว
        outstanding: resolvePaymentStatus(txn, receivable) === 'ชำระแล้ว' ? 0 : creditAmount
    };
};

// เติมข้อมูล Master Data ให้เอกสารสินค้าจากแคชใน RAM แทนการใช้ .populate()
// ให้ผลลัพธ์รูปแบบเดียวกับ .populate(path, 'name') เป๊ะๆ แต่ไม่ต้องยิง query เพิ่มไปที่ Atlas เลย
// (วัดจริง: /products ทุกสาขา 1,516ms -> 131ms)
// ⚠️ ต้องเรียกกับเอกสารที่มาจาก .lean() เท่านั้น เพราะแก้ค่า field ในตัวเอกสารโดยตรง
//
// withStockBranches: เดิม /products กับ /products/global-stock populate stock_balances.branch_id ด้วย
// แต่ /products/search ไม่ populate (ปล่อยเป็น ObjectId ดิบ) — ต้องคงรูปแบบเดิมของแต่ละ endpoint ไว้เป๊ะ
// ไม่งั้น response เปลี่ยนรูปเงียบๆ แล้วฝั่ง frontend ที่อ่าน branch_id อยู่จะพังแบบหาสาเหตุยาก
const hydrateProducts = (products, md, { withStockBranches = true } = {}) => {
    const { maps } = md;
    products.forEach(p => {
        p.type_id = mdCache.resolveRef(maps.productTypes, p.type_id);
        p.unit_id = mdCache.resolveRef(maps.productUnits, p.unit_id);
        p.color_id = mdCache.resolveRef(maps.productColors, p.color_id);
        p.capacity_id = mdCache.resolveRef(maps.productCapacities, p.capacity_id);
        p.condition_id = mdCache.resolveRef(maps.productConditions, p.condition_id);
        p.supplier_id = mdCache.resolveRef(maps.suppliers, p.supplier_id);
        if (withStockBranches && Array.isArray(p.stock_balances)) {
            p.stock_balances.forEach(b => {
                b.branch_id = mdCache.resolveRef(maps.branches, b.branch_id);
            });
        }
    });
    return products;
};

// สภาพเครื่อง + ชนิดโมเดลของรายการสินค้าในเอกสาร (บิลขาย/ใบโอน/ใบจ่ายออก/ใบเคลม) — หน้าเว็บใช้แสดงป้าย "มือสอง · โมเดลไทย"
// แนบ condition_name (ชื่อสภาพ เช่น มือ1, มือ2 สภาพดี) + model_origin ('ไทย' | 'นอก' | '') ลงในรายการที่ส่งมา (แก้ใน memory)
// ค้นสินค้าด้วย query เดียว ($in) ชื่อสภาพเปิดจากแคช RAM · byCode = จับคู่ด้วย product_code (ใบโอนไม่เก็บ product_id)
// หาสินค้าไม่เจอ (ถูกลบไปแล้ว) = ไม่แนบ หน้าเว็บก็ไม่แสดงป้าย
const attachItemCondModel = async (items, md, { byCode = false } = {}) => {
    const keyOf = (it) => {
        if (byCode) return it.product_code ? String(it.product_code) : '';
        const v = it.product_id;
        return v ? String(v._id || v) : '';
    };
    const keys = [...new Set(items.map(keyOf).filter(k => k && (byCode || mongoose.Types.ObjectId.isValid(k))))];
    if (keys.length === 0) return;
    const prods = await Product.find(byCode ? { product_code: { $in: keys } } : { _id: { $in: keys } })
        .select('product_code condition_id model_origin').lean();
    const byKey = new Map();
    prods.forEach(p => { const k = byCode ? String(p.product_code) : String(p._id); if (!byKey.has(k)) byKey.set(k, p); });
    items.forEach(it => {
        const p = byKey.get(keyOf(it));
        if (!p) return;
        const c = p.condition_id ? md.maps.productConditions.get(String(p.condition_id)) : null;
        it.condition_name = c && c.name ? c.name : '';
        it.model_origin = p.model_origin || '';
    });
};

const injectBranchStockVirtuals = (product, branchId) => {
    const p = product.toObject ? product.toObject() : { ...product };
    const bId = branchId ? branchId.toString() : '';
    const balances = Array.isArray(p.stock_balances) ? p.stock_balances : [];
    const bal = balances.find(x => {
        if (!x.branch_id) return false;
        const idStr = x.branch_id._id ? x.branch_id._id.toString() : x.branch_id.toString();
        return idStr === bId;
    });
    p.quantity = bal ? Number(bal.quantity || 0) : 0;
    p.imeis = bal && Array.isArray(bal.imeis) ? bal.imeis : [];
    p.branch_id = bal && bal.branch_id ? bal.branch_id : branchId; // แนบข้อมูลสาขาที่เกี่ยวข้องกลับไปด้วยเพื่อใช้แสดงผลและแก้ไข
    return p;
};

const ensureBranchBalance = (productDoc, branchId) => {
    if (!productDoc.stock_balances) productDoc.stock_balances = [];
    if (!branchId || branchId === 'ALL') {
        throw new Error('กรุณาระบุรหัสสาขาเฉพาะเจาะจงสำหรับการบันทึกยอดสินค้า (ไม่สามารถใช้ "ทุกสาขา" ได้)');
    }
    const bId = branchId.toString();
    if (!mongoose.Types.ObjectId.isValid(bId)) {
        throw new Error('รหัสสาขาไม่ถูกต้อง: ' + bId);
    }
    let bal = productDoc.stock_balances.find(x => x.branch_id && x.branch_id.toString() === bId);
    if (!bal) {
        productDoc.stock_balances.push({ branch_id: branchId, quantity: 0, imeis: [] });
        bal = productDoc.stock_balances[productDoc.stock_balances.length - 1];
    }
    return bal;
};

// จำนวนคงเหลือรวมทุกสาขาของสินค้าหนึ่งตัว
const totalStockQty = (productDoc) =>
    ((productDoc && productDoc.stock_balances) || []).reduce((s, b) => s + (Number(b.quantity) || 0), 0);

// ราคา/จำนวนของสินค้าต้องไม่ติดลบ — คืนข้อความผิดพลาด หรือ '' ถ้าผ่าน (ช่องที่ไม่ส่งมาไม่ตรวจ)
const productNumberError = (data) => {
    const fields = { cost_price: 'ราคาทุน', selling_price: 'ราคาขาย', quantity: 'จำนวน' };
    for (const [key, label] of Object.entries(fields)) {
        const raw = data ? data[key] : undefined;
        if (raw === undefined || raw === null || raw === '') continue;
        const n = Number(raw);
        if (!Number.isFinite(n) || n < 0) return `${label}ต้องเป็นตัวเลขไม่ติดลบ`;
        if (key === 'quantity' && !Number.isInteger(n)) return 'จำนวนต้องเป็นจำนวนเต็ม';
    }
    return '';
};

// บันทึกใบปรับสต็อก (StockAdjustment) จากหน้าจัดการสต็อก แล้วสั่งลงยอดบัญชี — ดูสูตรที่ buildStockAdjustmentEvents (utils/accountEntries.js)
// เรียกหลังบันทึกสินค้าสำเร็จแล้วเท่านั้น · ไม่ throw: สต็อกเปลี่ยนไปแล้ว ใบนี้ล้มต้องไม่ทำให้ผู้ใช้เห็นว่าบันทึกสินค้าไม่สำเร็จ
// (ล้มแล้วยอดบัญชีจะขาด — log ไว้ให้ตามเก็บจาก AuditLog ได้)
const recordStockAdjustment = async (req, { kind, product, branchId, qtyBefore, qtyAfter, costBefore, costAfter, imeis, importSource }) => {
    const qb = Number(qtyBefore) || 0;
    const qa = Number(qtyAfter) || 0;
    const cb = Number(costBefore) || 0;
    const ca = Number(costAfter) || 0;
    // ไม่มีมูลค่าเปลี่ยน (จำนวนเท่าเดิม และราคาทุนเท่าเดิมหรือไม่มีของเหลือให้ปรับราคา) = ไม่ต้องมีใบ
    if (qb === qa && (cb === ca || qb === 0)) return null;
    try {
        const now = new Date();
        const ymd = now.getFullYear() + String(now.getMonth() + 1).padStart(2, '0') + String(now.getDate()).padStart(2, '0');
        const doc = await StockAdjustment.create({
            adjustment_no: `ADJ-${ymd}-${Math.random().toString(36).substring(2, 7).toUpperCase()}`,
            kind,
            import_source: kind === 'receive' ? (importSource || 'MANUAL') : '',
            product_id: product._id,
            product_code: product.product_code || '',
            product_name: product.name || '',
            branch_id: branchId || null,
            qty_before: qb,
            qty_after: qa,
            cost_before: cb,
            cost_after: ca,
            imeis: Array.isArray(imeis) ? imeis : [],
            created_by: req.user.employee_id
        });
        queueAcctRefresh('stock_adjustment', doc._id);
        return doc;
    } catch (err) {
        console.error(`[StockAdjustment] บันทึกใบปรับสต็อกไม่สำเร็จ (${kind} ${product && product._id}):`, err.message);
        return null;
    }
};

// ฟังก์ชันกลางในการประมวลผลอนุมัตินำเข้าสต็อกสำเร็จ (Finalize PO Import)
const executeFinalizeImport = async (poId, employeeId) => {
    const po = await PurchaseOrder.findById(poId);
    if (!po) {
        const err = new Error('ไม่พบใบสั่งซื้อ');
        err.status = 404;
        throw err;
    }

    if (po.status === 'นำเข้าสำเร็จ' || po.status === 'ยกเลิก') {
        const err = new Error('ใบสั่งซื้อนี้ได้ทำการนำเข้าสต็อกเสร็จสมบูรณ์หรือถูกยกเลิกแล้ว');
        err.status = 400;
        throw err;
    }

    if (!po.branch_id) {
        const err = new Error('ใบสั่งซื้อนี้ไม่มีการระบุรหัสสาขาปลายทาง');
        err.status = 400;
        throw err;
    }

    // === Inventory Integration ===
    for (let item of po.items) {
        if (item.track_imei) {
            const imeisScanned = Array.isArray(item.imeis_scanned) ? item.imeis_scanned : [];
            const importedImeis = Array.isArray(item.imported_imeis) ? item.imported_imeis : [];

            // ดึงเฉพาะ IMEI ใหม่ที่ยังไม่เคยนำเข้าสต็อก
            const newImeis = imeisScanned.filter(imei => !importedImeis.includes(imei));
            if (newImeis.length === 0) continue;

            // Resolve master data IDs
            let typeId = null;
            let colorId = null;
            let capacityId = null;
            let conditionId = null;
            let supplierId = null;

            if (item.category) {
                const type = await ProductType.findOne({ name: item.category });
                typeId = type ? type._id : null;
            }
            if (!typeId) {
                const firstType = await ProductType.findOne();
                typeId = firstType ? firstType._id : null;
            }

            if (item.color) {
                const col = await ProductColor.findOne({ name: item.color });
                colorId = col ? col._id : null;
            }

            if (item.capacity) {
                const cap = await ProductCapacity.findOne({ name: item.capacity });
                capacityId = cap ? cap._id : null;
            }

            const cond = await ProductCondition.findOne({ name: item.condition || 'มือ1' })
                || await ProductCondition.findOne({ name: 'มือ1' }) || await ProductCondition.findOne();
            conditionId = cond ? cond._id : null;

            if (po.supplier_name) {
                const supp = await Supplier.findOne({ name: po.supplier_name });
                supplierId = supp ? supp._id : null;
            }

            let unitId = null;
            if (item.unit) {
                const u = await ProductUnit.findOne({ name: item.unit });
                unitId = u ? u._id : null;
            }
            if (!unitId) {
                const defaultUnitName = 'เครื่อง';
                const u = await ProductUnit.findOne({ name: defaultUnitName });
                unitId = u ? u._id : null;
            }

            // For devices tracked by IMEI, create/update a SEPARATE product per IMEI
            for (const imei of newImeis) {
                let product = await Product.findOne({ product_code: imei });
                if (product) {
                    // หากมีสินค้าตัวนี้ในสต็อกแล้ว (เช่น ในกรณีที่เคยนำเข้าบิลอื่นหรือเคยบันทึกไปแล้ว)
                    // ให้บันทึกเข้ารายการ imported_imeis และทำรายการถัดไปโดยไม่โยนข้อผิดพลาด
                    if (!item.imported_imeis.includes(imei)) {
                        item.imported_imeis.push(imei);
                    }
                    continue;
                }
                product = new Product({
                    product_code: imei,
                    name: item.product_name,
                    cost_price: item.cost_price,
                    selling_price: item.selling_price,
                    type_id: typeId,
                    color_id: colorId,
                    capacity_id: capacityId,
                    condition_id: conditionId,
                    model_origin: item.model_origin || '', // ชนิดโมเดลไทย/นอก ของเครื่องมือสอง ติดมากับสินค้า
                    unit_id: unitId,
                    supplier_id: supplierId,
                    stock_balances: []
                });

                const bal = ensureBranchBalance(product, po.branch_id);
                if (!bal.imeis.includes(imei)) {
                    bal.imeis.push(imei);
                }
                bal.quantity = bal.imeis.length > 0 ? bal.imeis.length : 1;

                const savedProduct = await product.save();

                // Log Movement for this separate IMEI product
                await createMovementsForItem({
                    productId: savedProduct._id,
                    action: 'นำเข้าสินค้า (PO)',
                    fromBranch: null,
                    toBranch: po.branch_id,
                    referenceNo: po.po_number,
                    createdBy: employeeId,
                    transitHours: 0,
                    imeis: [imei],
                    quantity: 1
                });

                if (!item.imported_imeis.includes(imei)) {
                    item.imported_imeis.push(imei);
                }
            }
            item.imported_qty = item.imported_imeis.length;
        } else {
            // Accessories (General Products)
            const currentReceived = Number(item.received_qty || 0);
            const prevImported = Number(item.imported_qty || 0);
            const qtyToProcess = currentReceived - prevImported;
            if (qtyToProcess <= 0) continue;

            // Resolve master data IDs
            let typeId = null;
            let colorId = null;
            let capacityId = null;
            let conditionId = null;
            let supplierId = null;

            // แถวที่มาจากแบบฟอร์ม "อุปกรณ์เสริม" ไม่มีหมวดหมู่มาด้วย (normalizePoItem บังคับเป็นค่าว่าง)
            // ถ้าปล่อยให้ตกไปใช้ ProductType ตัวแรกของ collection จะกลายเป็น "IPhone" ซึ่งพังสองต่อ:
            //   1. ไปโผล่ใต้แท็บ IPhone ในหน้าขาย
            //   2. checkIsDevice เห็นชื่อประเภทมีคำว่า iphone แล้วตัดสินว่าเป็น "เครื่อง"
            //      อุปกรณ์เสริมจึงหายไปจากแท็บอุปกรณ์เสริม ทั้งที่มีของอยู่ในสต็อกจริง
            const isAccessoryItem = item.item_kind === 'accessory';

            if (item.category) {
                const type = await ProductType.findOne({ name: item.category });
                typeId = type ? type._id : null;
            }
            if (!typeId && isAccessoryItem) {
                const accType = await ProductType.findOne({ name: 'อุปกรณ์เสริม' });
                typeId = accType ? accType._id : null;
            }
            if (!typeId) {
                const firstType = await ProductType.findOne();
                typeId = firstType ? firstType._id : null;
            }

            if (item.color) {
                const col = await ProductColor.findOne({ name: item.color });
                colorId = col ? col._id : null;
            }

            if (item.capacity) {
                const cap = await ProductCapacity.findOne({ name: item.capacity });
                capacityId = cap ? cap._id : null;
            }

            // สภาพสินค้า (มือ1/มือ2) เป็นเรื่องของเครื่อง ไม่ใช่ของอุปกรณ์เสริม
            // และ checkIsDevice ถือว่า "มี condition_id = เป็นเครื่อง" จึงต้องไม่ตั้งให้อุปกรณ์เสริม
            if (!isAccessoryItem) {
                const cond = await ProductCondition.findOne({ name: item.condition || 'มือ1' })
                    || await ProductCondition.findOne({ name: 'มือ1' }) || await ProductCondition.findOne();
                conditionId = cond ? cond._id : null;
            }

            if (po.supplier_name) {
                const supp = await Supplier.findOne({ name: po.supplier_name });
                supplierId = supp ? supp._id : null;
            }

            let unitId = null;
            if (item.unit) {
                const u = await ProductUnit.findOne({ name: item.unit });
                unitId = u ? u._id : null;
            }
            if (!unitId) {
                const defaultUnitName = 'ชิ้น';
                const u = await ProductUnit.findOne({ name: defaultUnitName });
                unitId = u ? u._id : null;
            }

            // For accessories (quantity-tracked), keep a single Product document with general product_code
            let product = await Product.findOne({ product_code: item.product_code });
            if (!product) {
                product = new Product({
                    product_code: item.product_code,
                    name: item.product_name,
                    cost_price: item.cost_price,
                    selling_price: item.selling_price,
                    type_id: typeId,
                    color_id: colorId,
                    capacity_id: capacityId,
                    condition_id: conditionId,
                    unit_id: unitId,
                    supplier_id: supplierId,
                    stock_balances: []
                });
            }

            const bal = ensureBranchBalance(product, po.branch_id);
            bal.quantity = Number(bal.quantity || 0) + qtyToProcess;

            const savedProduct = await product.save();

            // Log Movement for this accessory product
            await createMovementsForItem({
                productId: savedProduct._id,
                action: 'นำเข้าสินค้า (PO)',
                fromBranch: null,
                toBranch: po.branch_id,
                referenceNo: po.po_number,
                createdBy: employeeId,
                transitHours: 0,
                imeis: [],
                quantity: qtyToProcess
            });

            item.imported_qty = prevImported + qtyToProcess;
        }
    }

    // Check if fully imported
    const isFullyImported = po.items.every(item => {
        const targetQty = item.ordered_qty;
        const currentQty = item.track_imei ? (item.imported_imeis ? item.imported_imeis.length : 0) : (item.imported_qty || 0);
        return currentQty >= targetQty;
    });

    if (isFullyImported) {
        po.status = 'นำเข้าสำเร็จ';
    } else {
        // หากยังนำเข้าไม่ครบ ให้รีเซ็ตกลับสถานะ 'รอจัดส่ง' เพื่อให้สามารถแจ้งของที่เหลือเพิ่มทีหลังได้
        po.status = 'รอจัดส่ง';
    }

    po.received_by = employeeId;
    await po.save();
    queueAcctRefresh('purchase_order', po._id); // ตรวจรับ/นำเข้าสต็อกตาม PO: ยอดรับสินค้าเข้าเปลี่ยน

    // Log successful finalize PO import to Audit Trail
    try {
        const emp = await Employee.findById(employeeId);
        const userName = emp ? emp.name : 'Unknown User';
        await AuditLog.create({
            action: 'APPROVE',
            module: 'PO',
            description: `อนุมัตินำเข้าและตรวจรับสต็อกสินค้าสำเร็จ ใบสั่งซื้อ เลขที่ ${po.po_number}`,
            target_id: po._id.toString(),
            reference_no: po.po_number,
            user_id: employeeId,
            user_name: userName,
            branch_id: (emp && emp.branch_id) || null
        });
    } catch (auditErr) {
        console.error('[AUDIT] Failed to log finalize po import:', auditErr);
    }

    console.log(`[PO] นำเข้าสำเร็จเสร็จสิ้น: PO ${po.po_number} บันทึกคลังสาขาเรียบร้อย`);
    return po;
};

const createMovementsForItem = async ({
    productId,
    action,
    fromBranch,
    toBranch,
    referenceNo,
    createdBy,
    transitHours,
    imeis,
    quantity
}) => {
    const listImeis = Array.isArray(imeis) ? imeis.map(x => x.toString().trim()).filter(Boolean) : [];
    if (listImeis.length > 0) {
        const docs = listImeis.map(imei => ({
            product_id: productId,
            imei,
            action,
            from_branch: fromBranch || null,
            to_branch: toBranch || null,
            reference_no: referenceNo || '',
            transit_hours: Number(transitHours || 0),
            created_by: createdBy,
            created_at: new Date()
        }));
        await Movement.insertMany(docs);
        return;
    }

    await Movement.create({
        product_id: productId,
        imei: '',
        action,
        from_branch: fromBranch || null,
        to_branch: toBranch || null,
        reference_no: referenceNo || '',
        transit_hours: Number(transitHours || 0),
        created_by: createdBy,
        created_at: new Date(),
        quantity: Number(quantity || 0)
    });
};

// ใช้ middleware กับทุก route
router.use(verifyToken);

// 1. GET /api/master-data
// หน้าที่: ดึงข้อมูลจากทุก Master Data collections พร้อมกัน เพื่อไปแสดงผลที่หน้าเว็บ
router.get('/master-data', async (req, res) => {

    try {
        // เสิร์ฟจากแคชใน RAM — ทุกคีย์ตรงกับที่ frontend คาดหวังอยู่แล้ว (ดู utils/masterDataCache.js)
        const md = await mdCache.get();

        res.status(200).json({
            success: true,
            message: 'ดึงข้อมูล Master Data สำเร็จ',
            data: md.lists
        });
    } catch (error) {
        console.error('API Error /api/master-data:', error);
        res.status(500).json({
            success: false,
            message: 'เกิดข้อผิดพลาดในการดึงข้อมูล Master Data จากระบบ'
        });
    }
});

// 2. POST /api/products
// หน้าที่: บันทึกข้อมูลสินค้าใหม่ลงใน collection product
router.post('/products', async (req, res) => {
    try {
        // รับสินค้าเข้าสต็อกตรง = เปลี่ยนมูลค่าสต็อก ต้องมีสิทธิ์จัดการสต็อก (ปุ่มเพิ่มสินค้า/นำเข้า Excel ก็ซ่อนด้วยสิทธิ์นี้)
        if (!req.user.permissions || !req.user.permissions.manage_stock) {
            return res.status(403).json({ success: false, message: 'ไม่มีสิทธิ์เพิ่มสินค้าเข้าสต็อก' });
        }
        const productData = req.body;

        // ตรวจสอบข้อมูลเบื้องต้น
        if (!productData || !productData.name || !productData.type_id) {
            return res.status(400).json({
                success: false,
                message: 'กรุณากรอกข้อมูลสินค้าให้ครบถ้วน'
            });
        }

        const numberError = productNumberError(productData);
        if (numberError) return res.status(400).json({ success: false, message: numberError });

        const branchId = productData.branch_id || (req.user && req.user.branch_id ? req.user.branch_id : null);
        if (!branchId) {
            return res.status(400).json({ success: false, message: 'กรุณาระบุสาขาที่ต้องการรับเข้าสินค้า' });
        }

        // ป้องกันสินค้าซ้ำ: หากข้อมูลสินค้าที่เพิ่มใหม่เหมือนกับสินค้าที่มีอยู่แล้วทุกอย่าง ให้ใช้รายการเดิม (เพื่อบวกจำนวนเพิ่ม)
        // แต่หากต่างกันเพียงแม้แต่ช่องเดียว ให้สร้างรายการสินค้าใหม่ทันที
        let product = null;
        const searchCode = productData.product_code ? productData.product_code.trim() : '';
        const candidates = await Product.find({ product_code: searchCode });

        for (const cand of candidates) {
            const sameSupplier = (cand.supplier_id ? cand.supplier_id.toString() : '') === (productData.supplier_id ? productData.supplier_id.toString() : '');
            const sameName = cand.name === productData.name;
            const sameCost = Number(cand.cost_price) === Number(productData.cost_price);
            const sameSelling = Number(cand.selling_price) === Number(productData.selling_price);
            const sameType = (cand.type_id ? cand.type_id.toString() : '') === (productData.type_id ? productData.type_id.toString() : '');
            const sameColor = (cand.color_id ? cand.color_id.toString() : '') === (productData.color_id ? productData.color_id.toString() : '');
            const sameCapacity = (cand.capacity_id ? cand.capacity_id.toString() : '') === (productData.capacity_id ? productData.capacity_id.toString() : '');
            const sameCondition = (cand.condition_id ? cand.condition_id.toString() : '') === (productData.condition_id ? productData.condition_id.toString() : '');
            const sameUnit = (cand.unit_id ? cand.unit_id.toString() : '') === (productData.unit_id ? productData.unit_id.toString() : '');

            if (sameSupplier && sameName && sameCost && sameSelling && sameType && sameColor && sameCapacity && sameCondition && sameUnit) {
                product = cand;
                break;
            }
        }

        if (!product) {
            product = new Product({
                product_code: productData.product_code || '',
                supplier_id: productData.supplier_id || null,
                name: productData.name,
                cost_price: productData.cost_price,
                selling_price: productData.selling_price,
                type_id: productData.type_id,
                color_id: productData.color_id || null,
                capacity_id: productData.capacity_id || null,
                condition_id: productData.condition_id || null,
                unit_id: productData.unit_id || null,
                stock_balances: []
            });
        }

        const qtyBefore = totalStockQty(product); // สินค้าเดิมที่ตรงทุกช่อง = เพิ่มเข้าตัวเดิม · สินค้าใหม่ = 0
        const bal = ensureBranchBalance(product, branchId);
        const incomingImeis = Array.isArray(productData.imeis) ? productData.imeis.map(x => x.toString().trim()).filter(Boolean) : [];
        const incomingQty = Number(productData.quantity || 0) || incomingImeis.length || 1;

        if (incomingImeis.length > 0) {
            const set = new Set((bal.imeis || []).map(x => x.toString().trim()));
            for (const imei of incomingImeis) {
                if (!set.has(imei)) {
                    bal.imeis.push(imei);
                    set.add(imei);
                }
            }
            bal.quantity = (bal.imeis || []).length;
        } else {
            bal.quantity = Number(bal.quantity || 0) + incomingQty;
        }

        const savedProduct = await product.save();

        // ลงบัญชี: รับเข้าตรง (ราคาทุนเท่าเดิมเสมอ — สินค้าที่ราคาทุนต่างกันถูกสร้างเป็นตัวใหม่ข้างบน)
        await recordStockAdjustment(req, {
            kind: 'receive',
            product: savedProduct,
            branchId,
            qtyBefore,
            qtyAfter: totalStockQty(savedProduct),
            costBefore: savedProduct.cost_price,
            costAfter: savedProduct.cost_price,
            imeis: incomingImeis,
            importSource: productData.import_source === 'EXCEL' ? 'EXCEL' : 'MANUAL'
        });

        // Fetch branch name for logging
        let branchName = 'ไม่ระบุสาขา';
        try {
            const branchObj = await Branch.findById(branchId);
            if (branchObj) {
                branchName = branchObj.name;
            }
        } catch (branchErr) {
            console.error('Failed to fetch branch name for audit log:', branchErr);
        }

        const importSource = productData.import_source === 'EXCEL' ? 'EXCEL' : 'MANUAL';
        const importSourceText = importSource === 'EXCEL' ? 'ผ่าน Excel' : 'แบบปกติ';

        // Log product creation with structured details
        await logActivity(req, 'CREATE', 'STOCK', `รับเข้าสต็อกสินค้าใหม่ (${importSourceText}): ${product.name} (รหัสสินค้า: ${product.product_code || '-'}) จำนวน ${incomingQty}`, product.product_code, savedProduct._id, {
            branch_id: branchId,
            branch_name: branchName,
            import_source: importSource,
            quantity: incomingQty,
            imeis: incomingImeis,
            product_name: product.name,
            product_code: product.product_code
        });

        // Movement: รับเข้าสต็อก
        await createMovementsForItem({
            productId: savedProduct._id,
            action: 'รับเข้าสต็อก',
            fromBranch: null,
            toBranch: branchId,
            referenceNo: '',
            createdBy: req.user.employee_id,
            transitHours: 0,
            imeis: incomingImeis,
            quantity: incomingImeis.length > 0 ? incomingImeis.length : incomingQty
        });

        res.status(201).json({
            success: true,
            message: 'บันทึกข้อมูลสินค้าใหม่สำเร็จ',
            data: injectBranchStockVirtuals(savedProduct, branchId)
        });
    } catch (error) {
        console.error('API Error /api/products:', error);
        res.status(400).json({
            success: false,
            message: error.message || 'ไม่สามารถบันทึกข้อมูลสินค้าได้ กรุณาตรวจสอบข้อมูลอีกครั้ง'
        });
    }
});

// GET /api/products/direct-imports-history
router.get('/products/direct-imports-history', async (req, res) => {
    try {
        if (!req.user.permissions || !req.user.permissions.manage_stock) {
            return res.status(403).json({ success: false, message: 'คุณไม่มีสิทธิ์ดูประวัติรับเข้าสินค้า' });
        }
        const filter = {
            module: 'STOCK',
            action: 'CREATE'
        };

        if (!isAdminRole(req)) {
            // details.branch_id = สาขาที่รับของเข้า (อาจถูกเก็บเป็นข้อความหรือ ObjectId)
            const own = String(req.user.branch_id || '');
            filter['details.branch_id'] = { $in: mongoose.Types.ObjectId.isValid(own) ? [own, new mongoose.Types.ObjectId(own)] : [] };
        }

        // If a search query is provided, search in description or user_name or reference_no
        if (req.query.search && req.query.search.trim() !== '') {
            const searchRegex = new RegExp(escapeRegexText(req.query.search.trim()), 'i');
            filter.$or = [
                { description: searchRegex },
                { user_name: searchRegex },
                { reference_no: searchRegex }
            ];
        }

        const logs = await AuditLog.find(filter)
            .sort({ createdAt: -1 })
            .limit(100)
            .lean();

        res.status(200).json({
            success: true,
            data: logs
        });
    } catch (error) {
        console.error('API Error GET /api/products/direct-imports-history:', error);
        res.status(500).json({
            success: false,
            message: 'เกิดข้อผิดพลาดในการดึงข้อมูลประวัติการนำเข้าโดยตรง'
        });
    }
});

// GET /api/products/check-existence
router.get('/products/check-existence', async (req, res) => {
    try {
        const { code } = req.query;
        if (!code) {
            return res.status(400).json({ success: false, message: 'กรุณาระบุรหัสสินค้า' });
        }

        const trimmedCode = code.trim();
        const exists = await Product.exists({
            $or: [
                { product_code: trimmedCode },
                { 'stock_balances.imeis': trimmedCode }
            ]
        });

        res.status(200).json({
            success: true,
            exists: !!exists
        });
    } catch (error) {
        console.error('API Error GET /api/products/check-existence:', error);
        res.status(500).json({ success: false, message: 'เกิดข้อผิดพลาดในการตรวจสอบรหัสสินค้า' });
    }
});

// POST /api/products/validate-prices
// หน้าที่: ตรวจสอบราคาต้นทุนและราคาขายแนะนำของสินค้าในตะกร้าจากฐานข้อมูลเพื่อความปลอดภัย
router.post('/products/validate-prices', requirePerm('do_pos'), async (req, res) => {
    try {
        const { product_ids } = req.body;
        if (!product_ids || !Array.isArray(product_ids)) {
            return res.status(400).json({ success: false, message: 'กรุณาระบุรายการรหัสสินค้าให้ถูกต้อง' });
        }

        const products = await Product.find({ _id: { $in: product_ids } }, 'cost_price selling_price').lean();
        const priceMap = {};
        products.forEach(p => {
            priceMap[p._id.toString()] = {
                cost_price: p.cost_price,
                selling_price: p.selling_price
            };
        });

        res.status(200).json({
            success: true,
            data: priceMap
        });
    } catch (error) {
        console.error('API Error POST /api/products/validate-prices:', error);
        res.status(500).json({ success: false, message: 'เกิดข้อผิดพลาดในการดึงราคาสินค้าจากฐานข้อมูล' });
    }
});

// 4. GET /api/products
// หน้าที่: ดึงข้อมูลสินค้าทั้งหมดพร้อมข้อมูล Master Data ที่เกี่ยวข้อง
router.get('/products', async (req, res) => {
    try {
        let branchId = getRequestedBranchId(req);
        if (!branchId) {
            return res.status(400).json({ success: false, message: 'ไม่พบข้อมูลสาขาที่ต้องการใช้งาน' });
        }

        // Master Data มาจากแคชใน RAM (ดู utils/masterDataCache.js) ไม่ต้องยิง query ทุกครั้ง
        const md = await mdCache.get();

        // หน้าขาย (#transactions ส่ง ?pos=1): เห็นเฉพาะสินค้าของสาขาตัวเอง ยกเว้นสำนักงานใหญ่ที่เห็นได้ทุกสาขา
        // แม้ผู้ใช้จะมีสิทธิ์ดูหลายสาขา (filter_stock_branch/แอดมิน) หน้าขายก็ล็อกตามสาขาที่ผู้ใช้สังกัด — หน้าสต็อกไม่ส่ง pos จึงไม่กระทบ
        // แอดมิน/พนักงานบัญชีเลือกสาขาที่จะขายแทนได้ (?pos=1&branch_id=) — ต้องเป็นสาขาที่มีอยู่จริง
        const posBranchPick = req.query.pos === '1' && canSellForAnyBranch(req) && req.query.branch_id
            ? String(req.query.branch_id) : '';
        if (posBranchPick) {
            if (!md.maps.branches.get(posBranchPick)) return res.status(400).json({ success: false, message: 'ไม่พบสาขาที่เลือก' });
            branchId = posBranchPick;
        } else if (req.query.pos === '1' && req.user && req.user.branch_id) {
            const own = md.maps.branches.get(String(req.user.branch_id));
            const isHq = !!own && String(own.name || '').trim() === 'สำนักงานใหญ่';
            if (!isHq) branchId = String(req.user.branch_id);
        }
        const branchMap = {};
        md.lists.branches.forEach(b => { branchMap[b._id.toString()] = { _id: b._id, name: b.name }; });

        // Step A: Build In-Transit Map
        // ไม่ populate สาขาแล้ว — เปิดชื่อสาขาจากแคชแทน (สาขาทั้งหมดมีแค่ ~22 แถว)
        // หน้าขาย (pos=1) ไม่รวมของที่กำลังโอน — ปลายทางยังไม่กดรับ จึงต้องไม่เห็นและขายไม่ได้
        const pendingTransfers = req.query.pos === '1' ? [] : await Transfer.find({ status: 'รอดำเนินการ' }).lean();
        const inTransitItems = {};
        const transitCodes = new Set();

        pendingTransfers.forEach(tr => {
            const fromBranch = tr.from_branch ? branchMap[tr.from_branch.toString()] : null;
            const toBranch = tr.to_branch ? branchMap[tr.to_branch.toString()] : null;
            const fromName = fromBranch ? fromBranch.name : 'ต้นทาง';
            const toName = toBranch ? toBranch.name : 'ปลายทาง';
            const toId = toBranch ? toBranch._id.toString() : null;
            const direction = `${fromName} > ${toName}`;

            tr.items.forEach(item => {
                if (item.product_code) {
                    transitCodes.add(item.product_code);
                    if (!inTransitItems[item.product_code]) inTransitItems[item.product_code] = [];
                    inTransitItems[item.product_code].push({
                        to_id: toId,
                        direction,
                        quantity: Number(item.quantity || 0),
                        imeis: item.imeis || []
                    });
                }
            });
        });

        // Step B: Query Filter
        let query = {};
        if (branchId !== 'ALL') {
            query['$or'] = [
                { 'stock_balances.branch_id': branchId },
                { 'product_code': { $in: Array.from(transitCodes) } }
            ];
        }

        // ดึงสินค้าแบบ Master Catalog แล้ว join master data จากแคชใน RAM (แทน 7 populate)
        const productsRaw = hydrateProducts(
            await Product.find(query).sort({ createdAt: -1 }).lean(),
            md
        );

        // Step C & D: Map Products (The Core Fix + Clean Admin View)
        let products = [];

        productsRaw.forEach(p => {
            const po = p;
            const transits = inTransitItems[po.product_code] || [];
            let pushedAnyRow = false;

            // 1. Normal Stock
            if (po.stock_balances && po.stock_balances.length > 0) {
                po.stock_balances.forEach(b => {
                    const bId = b.branch_id ? (b.branch_id._id || b.branch_id).toString() : null;

                    // Filter normal stock if specific branch is requested
                    if (branchId !== 'ALL' && bId !== branchId) return;

                    const qty = Number(b.quantity || 0);

                    // Logic: In Admin view ('ALL'), hide 0-stock branches. For specific branch, show it.
                    if (branchId !== 'ALL' || qty > 0) {
                        const normalRow = { ...po };
                        normalRow.quantity = qty;
                        normalRow.imeis = b.imeis || [];
                        normalRow.branch_id = b.branch_id;
                        normalRow.is_transferring = false;
                        delete normalRow.stock_balances;
                        products.push(normalRow);
                        pushedAnyRow = true;
                    }
                });
            }

            // 2. In-Transit Stock (Synthetic Row)
            transits.forEach(transit => {
                // If specific branch, only append if the branch is the destination
                if (branchId !== 'ALL' && transit.to_id !== branchId) return;

                const syntheticRow = { ...po };
                syntheticRow.quantity = transit.quantity;
                syntheticRow.imeis = transit.imeis;
                syntheticRow.branch_id = { name: transit.direction };
                syntheticRow.is_transferring = true;
                delete syntheticRow.stock_balances;
                products.push(syntheticRow);
                pushedAnyRow = true;
            });

            // 3. Failsafe: If the product is out of stock EVERYWHERE and not transferring
            if (!pushedAnyRow) {
                const failsafeRow = { ...po };
                failsafeRow.quantity = 0;
                failsafeRow.imeis = [];
                failsafeRow.branch_id = null; // Unassigned
                failsafeRow.is_transferring = false;
                delete failsafeRow.stock_balances;
                products.push(failsafeRow);
            }
        });

        // หน้าขาย (pos=1) แนบข้อมูลเครื่องที่ติดใบมัดจำรอดำเนินการ ให้หน้าเว็บเตือนตอนหยิบใส่ตะกร้า
        if (req.query.pos === '1') {
            const deposits = await Deposit.find({ status: 'รอดำเนินการ', imei: { $nin: ['', null] } })
                .select('imei deposit_number customer_name customer_phone product_name deposit_amount').lean();
            const reservedMap = new Map(deposits.map(d => [String(d.imei).trim().toUpperCase(), d]));
            if (reservedMap.size > 0) {
                products.forEach(row => {
                    [...(row.imeis || []), row.product_code].forEach(code => {
                        const key = String(code || '').trim().toUpperCase();
                        const dep = reservedMap.get(key);
                        if (!dep) return;
                        row.reserved_imeis = row.reserved_imeis || {};
                        row.reserved_imeis[key] = {
                            _id: dep._id,
                            deposit_number: dep.deposit_number,
                            customer_name: dep.customer_name,
                            customer_phone: dep.customer_phone,
                            product_name: dep.product_name,
                            deposit_amount: dep.deposit_amount
                        };
                    });
                });
            }
        }

        res.status(200).json({
            success: true,
            message: 'ดึงข้อมูลสินค้าสำเร็จ',
            data: products
        });
    } catch (error) {
        console.error('API Error GET /api/products:', error);
        require('fs').writeFileSync('api_products_error.txt', error.stack || error.toString());
        res.status(500).json({
            success: false,
            message: 'เกิดข้อผิดพลาดในการดึงข้อมูลสินค้า'
        });
    }
});

// GET /api/products/global-stock
// หน้าที่: ดึงข้อมูลสินค้าทั้งหมดทุกสาขา เพื่อใช้สำหรับดูราคากลางและสต็อกรวม (Read-only)
router.get('/products/global-stock', requirePerm('view_branch_inventory', 'manage_stock', 'filter_stock_branch', 'manage_transfers'), async (req, res) => {
    try {
        const productsRaw = hydrateProducts(
            await Product.find({}).sort({ createdAt: -1 }).lean(),
            await mdCache.get()
        );

        // Transform for frontend
        const products = productsRaw.map(p => {
            const po = p;
            let totalQty = 0;
            if (po.stock_balances) {
                po.stock_balances.forEach(b => {
                    totalQty += Number(b.quantity || 0);
                });
            }
            return {
                ...po,
                global_total_quantity: totalQty
            };
        });

        res.status(200).json({
            success: true,
            message: 'ดึงข้อมูลสินค้าส่วนกลางสำเร็จ',
            data: products
        });
    } catch (error) {
        console.error('API Error GET /api/products/global-stock:', error);
        res.status(500).json({
            success: false,
            message: 'เกิดข้อผิดพลาดในการดึงข้อมูลสินค้าส่วนกลาง'
        });
    }
});

// GET /api/products/search
// หน้าที่: ค้นหาสินค้าตาม product_code หรือ IMEI (สำหรับสแกนบาร์โค้ด)
router.get('/products/search', async (req, res) => {
    try {
        const { code } = req.query;
        if (!code) {
            return res.status(400).json({ success: false, message: 'กรุณาระบุรหัสสินค้า' });
        }

        const branchId = getRequestedBranchId(req);
        if (!branchId) {
            return res.status(400).json({ success: false, message: 'ไม่พบข้อมูลสาขาที่ต้องการใช้งาน' });
        }

        const query = {
            $or: [
                { product_code: code },
                { 'stock_balances.imeis': code }
            ]
        };

        // กรองให้เจอเฉพาะสต็อกของสาขาที่ต้องการ (ยกเว้นกรณีดูทั้งหมด)
        if (branchId !== 'ALL') {
            query['stock_balances.branch_id'] = branchId;
        }

        const product = await Product.findOne(query).lean();

        if (!product) {
            return res.status(404).json({ success: false, message: 'ไม่พบสินค้า' });
        }
        // เดิม endpoint นี้ไม่ populate stock_balances.branch_id — คงไว้แบบนั้น
        hydrateProducts([product], await mdCache.get(), { withStockBranches: false });

        res.status(200).json({
            success: true,
            message: 'ค้นหาสินค้าสำเร็จ',
            product: injectBranchStockVirtuals(product, branchId)
        });
    } catch (error) {
        console.error('API Error GET /api/products/search:', error);
        res.status(500).json({
            success: false,
            message: 'เกิดข้อผิดพลาดในการค้นหาสินค้า'
        });
    }
});

// PUT /api/products/:id
// หน้าที่: แก้ไขข้อมูลสินค้า
// ล็อกราคาทุนเดิมลงบิลขายเก่าของสินค้านี้ที่ยังไม่ได้เก็บราคาทุน ณ วันขาย (บิลก่อนเริ่มเก็บ items.cost_price)
// ต้องเรียก "ก่อน" แก้ราคาทุนหรือลบสินค้า: ไม่งั้นรอบคำนวณยอดถัดไปจะเอาราคาทุนใหม่ (หรือ 0 เมื่อสินค้าถูกลบ) ไปเขียนต้นทุนขายย้อนหลัง
// ค่าที่ล็อกเท่ากับที่ใช้คำนวณยอดอยู่แล้ว ยอดบัญชีจึงไม่เปลี่ยนและไม่ต้องสั่งคำนวณใหม่
async function freezeSoldCost(productId, cost) {
    const id = new mongoose.Types.ObjectId(String(productId));
    await Transaction.updateMany(
        { items: { $elemMatch: { product_id: id, cost_price: { $exists: false } } } },
        { $set: { 'items.$[el].cost_price': Number(cost) || 0 } },
        { arrayFilters: [{ 'el.product_id': id, 'el.cost_price': { $exists: false } }] }
    );
}

router.put('/products/:id', async (req, res) => {
    try {
        // แก้จำนวน/ราคาทุน = เปลี่ยนมูลค่าสต็อก ต้องมีสิทธิ์จัดการสต็อก
        if (!req.user.permissions || !req.user.permissions.manage_stock) {
            return res.status(403).json({ success: false, message: 'ไม่มีสิทธิ์แก้ไขสินค้า' });
        }
        const productData = req.body;
        const numberError = productNumberError(productData);
        if (numberError) return res.status(400).json({ success: false, message: numberError });

        const product = await Product.findById(req.params.id);
        if (!product) {
            return res.status(404).json({ success: false, message: 'ไม่พบสินค้าที่ระบุ' });
        }
        // ภาพก่อนแก้ สำหรับใบปรับสต็อก (ยอดรวมทุกสาขา — ย้ายสาขาในฟอร์มนี้ไม่ใช่การปรับยอด)
        const qtyBefore = totalStockQty(product);
        const costBefore = Number(product.cost_price) || 0;

        // ราคาทุนที่ซื้อมาแก้ไขไม่ได้เด็ดขาด
        if ((Number(productData.cost_price) || 0) !== (Number(product.cost_price) || 0)) {
            return res.status(400).json({ success: false, message: 'ราคาต้นทุนที่ซื้อมาแก้ไขไม่ได้' });
        }

        // Update master fields
        product.product_code = productData.product_code || product.product_code || '';
        product.supplier_id = productData.supplier_id || null;
        product.name = productData.name;
        product.selling_price = productData.selling_price;
        product.type_id = productData.type_id;
        product.unit_id = productData.unit_id || null;
        product.color_id = productData.color_id || null;
        product.capacity_id = productData.capacity_id || null;
        product.condition_id = productData.condition_id || null;

        // Update stock for a branch (optional)
        const branchId = productData.branch_id || null;
        const oldBranchId = productData.old_branch_id || null;
        let stockDeltaQty = 0;
        let incomingImeis = [];

        if (branchId) {
            // กรณีมีการเปลี่ยนสาขา (Move Stock)
            if (oldBranchId && oldBranchId !== branchId) {
                const oldBal = product.stock_balances.find(x => x.branch_id && x.branch_id.toString() === oldBranchId.toString());
                if (oldBal) {
                    // เก็บ IMEIs ที่จะย้ายไปไว้ก่อน (ถ้าไม่ได้ส่งมาใหม่ใน payload)
                    const imeisToMove = (productData.imeis && productData.imeis.length > 0)
                        ? productData.imeis
                        : (oldBal.imeis || []);

                    // เคลียร์ค่าที่สาขาเดิม
                    oldBal.quantity = 0;
                    oldBal.imeis = [];

                    // ตั้งค่าสาขาใหม่
                    const newBal = ensureBranchBalance(product, branchId);
                    newBal.quantity = Number(productData.quantity || 0);
                    newBal.imeis = imeisToMove.map(x => x.toString().trim()).filter(Boolean);

                    incomingImeis = newBal.imeis;
                    stockDeltaQty = newBal.quantity;
                }
            } else {
                // กรณีไม่ได้เปลี่ยนสาขา หรือเป็นการเพิ่มสต็อกปกติ
                const bal = ensureBranchBalance(product, branchId);
                const prevQty = Number(bal.quantity || 0);

                incomingImeis = Array.isArray(productData.imeis) ? productData.imeis.map(x => x.toString().trim()).filter(Boolean) : [];
                if (incomingImeis.length > 0) {
                    const set = new Set((bal.imeis || []).map(x => x.toString().trim()));
                    const added = [];
                    for (const imei of incomingImeis) {
                        if (!set.has(imei)) {
                            bal.imeis.push(imei);
                            set.add(imei);
                            added.push(imei);
                        }
                    }
                    bal.quantity = (bal.imeis || []).length;
                    stockDeltaQty = added.length;
                    incomingImeis = added;
                } else if (typeof productData.quantity !== 'undefined') {
                    const nextQty = Number(productData.quantity || 0);
                    stockDeltaQty = nextQty - prevQty;
                    bal.quantity = nextQty;
                }
            }
        }

        const updatedProduct = await product.save();

        // ลงบัญชี: จำนวนรวมเปลี่ยน และ/หรือ ราคาทุนเปลี่ยน (ไม่มีอะไรเปลี่ยน = ไม่สร้างใบ)
        await recordStockAdjustment(req, {
            kind: 'edit',
            product: updatedProduct,
            branchId,
            qtyBefore,
            qtyAfter: totalStockQty(updatedProduct),
            costBefore,
            costAfter: updatedProduct.cost_price,
            imeis: stockDeltaQty > 0 ? incomingImeis : []
        });

        // Log stock/product adjustment
        await logActivity(req, 'UPDATE', 'STOCK', `แก้ไขข้อมูล/ปรับสต็อกสินค้า: ${product.name} (รหัสสินค้า: ${product.product_code || '-'})`, product.product_code, updatedProduct._id);

        // Movement: บันทึกประวัติการเคลื่อนไหว
        if (branchId && stockDeltaQty > 0) {
            await createMovementsForItem({
                productId: updatedProduct._id,
                action: (oldBranchId && oldBranchId !== branchId) ? 'ย้ายสาขา (แก้ไข)' : 'รับเข้าสต็อก',
                fromBranch: (oldBranchId && oldBranchId !== branchId) ? oldBranchId : null,
                toBranch: branchId,
                referenceNo: '',
                createdBy: req.user.employee_id,
                transitHours: 0,
                imeis: incomingImeis,
                quantity: incomingImeis.length > 0 ? incomingImeis.length : stockDeltaQty
            });
        }

        res.status(200).json({
            success: true,
            message: 'แก้ไขข้อมูลสินค้าสำเร็จ',
            data: branchId ? injectBranchStockVirtuals(updatedProduct, branchId) : updatedProduct
        });
    } catch (error) {
        console.error('API Error PUT /api/products/:id:', error);
        res.status(500).json({
            success: false,
            message: 'ไม่สามารถแก้ไขข้อมูลสินค้าได้'
        });
    }
});

// DELETE /api/products/:id
// หน้าที่: ลบข้อมูลสินค้า
router.delete('/products/:id', async (req, res) => {
    try {
        // ลบสินค้า = สต็อกที่เหลือหายทั้งหมด ต้องมีสิทธิ์ลบสินค้า (ปุ่มถังขยะก็ซ่อนด้วยสิทธิ์นี้)
        if (!req.user.permissions || !req.user.permissions.delete_stock) {
            return res.status(403).json({ success: false, message: 'ไม่มีสิทธิ์ลบสินค้า' });
        }
        // บิลเก่าที่ยังอ้างสินค้านี้ต้องเก็บราคาทุนไว้ก่อนลบ ไม่งั้นต้นทุนขายย้อนหลังกลายเป็น 0
        const toDelete = await Product.findById(req.params.id).select('cost_price').lean();
        if (toDelete) await freezeSoldCost(toDelete._id, toDelete.cost_price);
        const deletedProduct = await Product.findByIdAndDelete(req.params.id);

        if (!deletedProduct) {
            return res.status(404).json({ success: false, message: 'ไม่พบสินค้าที่ระบุ' });
        }

        // ลงบัญชี: สต็อกที่เหลือหายไปพร้อมสินค้า = ปรับสต็อกลดตามราคาทุน · สาขาเดียวที่มีของ = ใส่สาขานั้น หลายสาขา = ไม่ระบุสาขา
        const branchesWithStock = (deletedProduct.stock_balances || []).filter(b => (Number(b.quantity) || 0) > 0);
        await recordStockAdjustment(req, {
            kind: 'delete',
            product: deletedProduct,
            branchId: branchesWithStock.length === 1 ? branchesWithStock[0].branch_id : null,
            qtyBefore: totalStockQty(deletedProduct),
            qtyAfter: 0,
            costBefore: deletedProduct.cost_price,
            costAfter: deletedProduct.cost_price
        });

        // Log product deletion
        await logActivity(req, 'DELETE', 'STOCK', `ลบสินค้าออกจากระบบ: ${deletedProduct.name} (รหัสสินค้า: ${deletedProduct.product_code || '-'})`, deletedProduct.product_code, deletedProduct._id);

        res.status(200).json({
            success: true,
            message: 'ลบข้อมูลสินค้าสำเร็จ'
        });
    } catch (error) {
        console.error('API Error DELETE /api/products/:id:', error);
        res.status(500).json({
            success: false,
            message: 'เกิดข้อผิดพลาดในการลบข้อมูลสินค้า'
        });
    }
});

// ==========================================
// จ่ายออกสินค้า (#stock-issue) — ตัดสต็อกระดับ IMEI ที่ไม่ใช่การขาย/โอน
// ==========================================

// สาขาที่ใช้จ่ายออก: ผู้มีสิทธิ์เลือกสาขา (แอดมิน/ผู้จัดการ/filter_stock_branch) เลือกเองได้ นอกนั้นบังคับสาขาตัวเอง
const resolveIssueBranchId = (req, requested) => {
    const picked = getRequestedBranchId({ user: req.user, query: { branch_id: requested || '' } });
    if (picked && picked !== 'ALL') return picked;
    return req.user && req.user.branch_id ? req.user.branch_id : null;
};

// GET /api/stock-issues/lookup?code=<IMEI>&branch_id=
// หน้าที่: ค้นเครื่องจาก IMEI ที่สแกน — ต้องอยู่ในสต็อกของสาขาที่จะจ่ายออกเท่านั้น
router.get('/stock-issues/lookup', async (req, res) => {
    try {
        if (!req.user.permissions || !req.user.permissions.manage_stock) {
            return res.status(403).json({ success: false, message: 'คุณไม่มีสิทธิ์จ่ายออกสินค้า' });
        }
        const code = String(req.query.code || '').trim();
        if (!code) return res.status(400).json({ success: false, message: 'กรุณาสแกนหรือระบุเลข IMEI' });

        const branchId = resolveIssueBranchId(req, req.query.branch_id);
        if (!branchId) return res.status(400).json({ success: false, message: 'ไม่พบข้อมูลสาขา' });

        const product = await Product.findOne({
            stock_balances: { $elemMatch: { branch_id: branchId, imeis: code } }
        }).lean();
        if (!product) {
            return res.status(404).json({ success: false, message: `ไม่พบ IMEI ${code} ในสต็อกของสาขานี้` });
        }
        const md = await mdCache.get();
        hydrateProducts([product], md, { withStockBranches: false });
        res.status(200).json({
            success: true,
            item: {
                product_id: product._id,
                product_code: product.product_code || '',
                product_name: product.name,
                color: product.color_id && product.color_id.name ? product.color_id.name : '',
                capacity: product.capacity_id && product.capacity_id.name ? product.capacity_id.name : '',
                condition_name: product.condition_id && product.condition_id.name ? product.condition_id.name : '',
                model_origin: product.model_origin || '',
                imei: code,
                supplier_id: product.supplier_id && product.supplier_id._id ? product.supplier_id._id : (product.supplier_id || null),
                supplier_name: product.supplier_id && product.supplier_id.name ? product.supplier_id.name : '',
                cost_price: product.cost_price || 0
            }
        });
    } catch (error) {
        console.error('API Error GET /api/stock-issues/lookup:', error);
        res.status(500).json({ success: false, message: 'เกิดข้อผิดพลาดในการค้นหา IMEI' });
    }
});

// GET /api/stock-issues/accessories?q=&branch_id=
// หน้าที่: ค้นอุปกรณ์เสริม (สินค้าที่ไม่ใช่หน่วย "เครื่อง") ที่มีของในสาขาที่จะจ่ายออก — ใช้เลือกในโมดัลจ่ายออก
router.get('/stock-issues/accessories', async (req, res) => {
    try {
        if (!req.user.permissions || !req.user.permissions.manage_stock) {
            return res.status(403).json({ success: false, message: 'คุณไม่มีสิทธิ์จ่ายออกสินค้า' });
        }
        const branchId = resolveIssueBranchId(req, req.query.branch_id);
        if (!branchId) return res.status(400).json({ success: false, message: 'ไม่พบข้อมูลสาขา' });
        const q = String(req.query.q || '').trim();
        const md = await mdCache.get();
        const deviceUnitIds = [...md.maps.productUnits.values()].filter(u => u.name === 'เครื่อง').map(u => u._id);
        const filter = { stock_balances: { $elemMatch: { branch_id: branchId, quantity: { $gt: 0 } } } };
        if (deviceUnitIds.length) filter.unit_id = { $nin: deviceUnitIds };
        if (q) {
            const rx = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
            filter.$or = [{ name: rx }, { product_code: rx }];
        }
        const products = await Product.find(filter).sort({ name: 1 }).limit(30).lean();
        hydrateProducts(products, md, { withStockBranches: false });
        res.status(200).json({
            success: true,
            data: products.map(p => {
                const bal = (p.stock_balances || []).find(b => String(b.branch_id) === String(branchId));
                return {
                    product_id: p._id,
                    product_code: p.product_code || '',
                    product_name: p.name,
                    color: p.color_id && p.color_id.name ? p.color_id.name : '',
                    supplier_id: p.supplier_id && p.supplier_id._id ? p.supplier_id._id : (p.supplier_id || null),
                    supplier_name: p.supplier_id && p.supplier_id.name ? p.supplier_id.name : '',
                    unit_name: p.unit_id && p.unit_id.name ? p.unit_id.name : 'ชิ้น',
                    cost_price: p.cost_price || 0,
                    stock_available: bal ? bal.quantity : 0
                };
            })
        });
    } catch (error) {
        console.error('API Error GET /api/stock-issues/accessories:', error);
        res.status(500).json({ success: false, message: 'เกิดข้อผิดพลาดในการค้นหาอุปกรณ์เสริม' });
    }
});

// POST /api/stock-issues
// หน้าที่: จ่ายออกสินค้า body = { branch_id?, reason, items: [...] } เลือกกรณีเคลม "ต่อชิ้น"
//   เครื่อง        : { kind: 'device', imei, claim_type }
//   อุปกรณ์เสริม  : { kind: 'accessory', product_id, quantity, claim_type }
//   claim_type = goods | cash | discount | loss (loss = จ่ายออกเปล่า ขาดทุน ไม่เปิดใบเคลม)
// ใบเคลมแตกเป็น 1 ใบต่อ (ผู้จัดจำหน่าย + กรณีเคลม + ชนิดสินค้า)
const ISSUE_CLAIM_TYPES = ['goods', 'cash', 'discount', 'loss'];
router.post('/stock-issues', async (req, res) => {
    try {
        if (!req.user.permissions || !req.user.permissions.manage_stock) {
            return res.status(403).json({ success: false, message: 'คุณไม่มีสิทธิ์จ่ายออกสินค้า' });
        }
        const reason = String(req.body.reason || '').trim();
        if (!reason) return res.status(400).json({ success: false, message: 'กรุณาระบุหมายเหตุการจ่ายออก' });

        const rawItems = Array.isArray(req.body.items) ? req.body.items : [];
        if (rawItems.length === 0) return res.status(400).json({ success: false, message: 'กรุณาเพิ่มรายการสินค้าอย่างน้อย 1 รายการ' });

        // ตรวจรูปแบบรายการทั้งหมดก่อนแตะสต็อก
        const reqs = [];
        const seenImei = new Set(), seenAcc = new Set();
        for (const r of rawItems) {
            const claimType = String((r && r.claim_type) || '').trim();
            if (!ISSUE_CLAIM_TYPES.includes(claimType)) {
                return res.status(400).json({ success: false, message: 'กรุณาเลือกกรณีเคลมให้ครบทุกรายการ' });
            }
            if (r.kind === 'accessory') {
                const productId = String(r.product_id || '').trim();
                const qty = Number(r.quantity);
                if (!mongoose.Types.ObjectId.isValid(productId)) return res.status(400).json({ success: false, message: 'ข้อมูลอุปกรณ์เสริมไม่ถูกต้อง' });
                if (!Number.isInteger(qty) || qty < 1) return res.status(400).json({ success: false, message: 'จำนวนอุปกรณ์เสริมต้องเป็นจำนวนเต็มตั้งแต่ 1 ขึ้นไป' });
                const key = `${productId}|${claimType}`;
                if (seenAcc.has(key)) return res.status(400).json({ success: false, message: 'มีอุปกรณ์เสริมรายการเดียวกันซ้ำในใบ กรุณารวมเป็นรายการเดียว' });
                seenAcc.add(key);
                reqs.push({ kind: 'accessory', product_id: productId, quantity: qty, claim_type: claimType });
            } else {
                const imei = String((r && r.imei) || '').trim();
                if (!imei) return res.status(400).json({ success: false, message: 'กรุณาสแกนเลข IMEI' });
                if (seenImei.has(imei)) return res.status(400).json({ success: false, message: `IMEI ${imei} ซ้ำในรายการ` });
                seenImei.add(imei);
                reqs.push({ kind: 'device', imei, quantity: 1, claim_type: claimType });
            }
        }
        const imeis = reqs.filter(x => x.kind === 'device').map(x => x.imei);
        const accReqs = reqs.filter(x => x.kind === 'accessory');

        const branchId = resolveIssueBranchId(req, req.body.branch_id);
        if (!branchId) return res.status(400).json({ success: false, message: 'ไม่พบข้อมูลสาขา' });

        const md = await mdCache.get();
        const mdMaps = md.maps;

        // หาสินค้าของทุก IMEI ในคำสั่งเดียว
        const imeiToProduct = new Map();
        if (imeis.length) {
            const products = await Product.find({
                stock_balances: { $elemMatch: { branch_id: branchId, imeis: { $in: imeis } } }
            }).lean();
            products.forEach(p => {
                const bal = (p.stock_balances || []).find(b => String(b.branch_id) === String(branchId));
                (bal ? bal.imeis : []).forEach(i => { if (imeis.includes(i)) imeiToProduct.set(i, p); });
            });
            const missing = imeis.filter(i => !imeiToProduct.has(i));
            if (missing.length > 0) {
                return res.status(404).json({ success: false, message: `ไม่พบ IMEI ในสต็อกของสาขานี้: ${missing.join(', ')}` });
            }
        }
        // อุปกรณ์เสริม: ต้องเป็นสินค้าที่ไม่ใช่หน่วย "เครื่อง" และมีของพอในสาขา
        const accIdToProduct = new Map();
        if (accReqs.length) {
            const products = await Product.find({ _id: { $in: [...new Set(accReqs.map(x => x.product_id))] } }).lean();
            products.forEach(p => accIdToProduct.set(String(p._id), p));
            for (const r of accReqs) {
                const p = accIdToProduct.get(r.product_id);
                if (!p) return res.status(404).json({ success: false, message: 'ไม่พบอุปกรณ์เสริมที่เลือก' });
                const unit = p.unit_id ? mdMaps.productUnits.get(String(p.unit_id)) : null;
                if (unit && unit.name === 'เครื่อง') {
                    return res.status(400).json({ success: false, message: `"${p.name}" เป็นเครื่อง ต้องจ่ายออกด้วยการสแกน IMEI` });
                }
                const bal = (p.stock_balances || []).find(b => String(b.branch_id) === String(branchId));
                if (!bal || bal.quantity < r.quantity) {
                    return res.status(409).json({ success: false, message: `"${p.name}" มีไม่พอในสต็อกสาขานี้ (คงเหลือ ${bal ? bal.quantity : 0})` });
                }
            }
        }

        // ตัดสต็อกแบบ atomic (เงื่อนไข elemMatch กันตัดซ้ำ/ตัดเกินจากสองคำสั่งที่ชนกัน)
        // ถ้ารายการใดล้มเหลวให้คืนสต็อกรายการที่ตัดไปแล้วทั้งหมด — ไม่ปล่อยให้ตัดค้างครึ่งใบ
        const applied = []; // { kind, imei?, product_id, quantity }
        let failedMsg = null;
        for (const r of reqs) {
            if (r.kind === 'device') {
                const p = imeiToProduct.get(r.imei);
                const u = await Product.updateOne(
                    { _id: p._id, stock_balances: { $elemMatch: { branch_id: branchId, imeis: r.imei } } },
                    { $pull: { 'stock_balances.$.imeis': r.imei }, $inc: { 'stock_balances.$.quantity': -1 } }
                );
                if (u.modifiedCount !== 1) { failedMsg = `IMEI ${r.imei} ถูกตัดสต็อกไปแล้วโดยรายการอื่น กรุณาตรวจสอบแล้วลองใหม่`; break; }
                applied.push({ kind: 'device', imei: r.imei, product_id: p._id, quantity: 1 });
            } else {
                const p = accIdToProduct.get(r.product_id);
                const u = await Product.updateOne(
                    { _id: p._id, stock_balances: { $elemMatch: { branch_id: branchId, quantity: { $gte: r.quantity } } } },
                    { $inc: { 'stock_balances.$.quantity': -r.quantity } }
                );
                if (u.modifiedCount !== 1) { failedMsg = `"${p.name}" มีไม่พอในสต็อก (ถูกตัดไปโดยรายการอื่น) กรุณาตรวจสอบแล้วลองใหม่`; break; }
                applied.push({ kind: 'accessory', product_id: p._id, quantity: r.quantity });
            }
        }
        const restoreApplied = async () => {
            for (const a of applied) {
                try {
                    if (a.kind === 'device') {
                        // คืนเฉพาะ IMEI ที่ยังไม่อยู่ในยอดของสาขา (กันซ้ำถ้ามีการรับเข้า IMEI เดิมระหว่างนั้น)
                        await Product.updateOne(
                            { _id: a.product_id, stock_balances: { $elemMatch: { branch_id: branchId, imeis: { $ne: a.imei } } } },
                            { $push: { 'stock_balances.$.imeis': a.imei }, $inc: { 'stock_balances.$.quantity': 1 } }
                        );
                    } else {
                        await Product.updateOne(
                            { _id: a.product_id, 'stock_balances.branch_id': branchId },
                            { $inc: { 'stock_balances.$.quantity': a.quantity } }
                        );
                    }
                } catch (e) {
                    console.error(`คืนสต็อก ${a.imei || a.product_id} ไม่สำเร็จ (ต้องตรวจสอบด้วยมือ):`, e.message);
                }
            }
        };
        if (failedMsg) {
            await restoreApplied();
            return res.status(409).json({ success: false, message: failedMsg });
        }

        // ตัดสต็อกไปแล้ว — ถ้าสร้างใบจ่ายออกไม่สำเร็จต้องคืนสต็อก ไม่ปล่อยให้สต็อกหายเงียบ ๆ
        let issue, issueNo;
        try {
            const emp = await Employee.findById(req.user.employee_id).select('name').lean();
            const sup = mdMaps.suppliers;
            const items = reqs.map(r => {
                const p = r.kind === 'device' ? imeiToProduct.get(r.imei) : accIdToProduct.get(r.product_id);
                const s = p.supplier_id ? sup.get(String(p.supplier_id)) : null;
                return {
                    product_id: p._id,
                    product_code: p.product_code || '',
                    product_name: p.name,
                    color_name: p.color_id && mdMaps.productColors.get(String(p.color_id)) ? mdMaps.productColors.get(String(p.color_id)).name : '',
                    capacity_name: p.capacity_id && mdMaps.productCapacities.get(String(p.capacity_id)) ? mdMaps.productCapacities.get(String(p.capacity_id)).name : '',
                    item_kind: r.kind,
                    imei: r.kind === 'device' ? r.imei : '',
                    quantity: r.quantity,
                    supplier_id: s ? s._id : null,
                    supplier_name: s ? s.name : '',
                    claim_type: r.claim_type,
                    cost_price: p.cost_price || 0
                };
            });
            const totalQty = items.reduce((t, it) => t + it.quantity, 0);
            const hasClaim = items.some(it => it.claim_type !== 'loss');

            // เลขใบ = วันเวลา + ตัวอักษรสุ่ม และมี unique index — ชนกันให้สุ่มใหม่
            const pad = (n) => String(n).padStart(2, '0');
            for (let attempt = 0; attempt < 5 && !issue; attempt++) {
                const now = new Date();
                issueNo = `OUT${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
                try {
                    issue = await StockIssue.create({
                        issue_no: issueNo,
                        branch_id: branchId,
                        mode: 'multi',
                        reason,
                        is_claim: hasClaim,
                        items,
                        total_qty: totalQty,
                        total_cost: items.reduce((sum, it) => sum + it.cost_price * it.quantity, 0),
                        created_by: req.user.employee_id,
                        created_by_name: emp ? emp.name : ''
                    });
                } catch (e) {
                    if (!(e && e.code === 11000)) throw e;
                }
            }
            if (!issue) throw new Error('สร้างเลขที่ใบจ่ายออกไม่สำเร็จ');

            // แตกใบเคลม 1 ใบต่อ (ผู้จัดจำหน่าย + กรณีเคลม + ชนิดสินค้า) — ของที่เลือก "จ่ายออกเปล่า" ไม่เปิดใบเคลม
            const groups = new Map();
            issue.items.filter(it => it.claim_type !== 'loss').forEach(it => {
                const k = `${it.supplier_id || ''}|${it.claim_type}|${it.item_kind}`;
                if (!groups.has(k)) groups.set(k, []);
                groups.get(k).push(it);
            });
            let seq = 0;
            for (const its of groups.values()) {
                const first = its[0];
                const supDoc = first.supplier_id ? sup.get(String(first.supplier_id)) : null;
                let created = null;
                for (let attempt = 0; attempt < 5 && !created; attempt++) {
                    const now = new Date();
                    const claimNo = `CLM${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}${seq}${Math.random().toString(36).slice(2, 5).toUpperCase()}`;
                    try {
                        created = await Claim.create({
                            claim_no: claimNo,
                            issue_id: issue._id,
                            issue_no: issueNo,
                            branch_id: branchId,
                            supplier_id: supDoc ? supDoc._id : null,
                            supplier_name: supDoc ? supDoc.name : '',
                            claim_type: first.claim_type,
                            item_kind: first.item_kind,
                            items: its.map(it => ({
                                product_id: it.product_id, product_code: it.product_code, product_name: it.product_name,
                                color_name: it.color_name, capacity_name: it.capacity_name || '', imei: it.imei, quantity: it.quantity, cost_price: it.cost_price
                            })),
                            total_qty: its.reduce((t, it) => t + it.quantity, 0),
                            total_cost: its.reduce((t, it) => t + (it.cost_price || 0) * it.quantity, 0),
                            note: reason,
                            created_by: req.user.employee_id,
                            created_by_name: emp ? emp.name : ''
                        });
                    } catch (e) {
                        if (!(e && e.code === 11000)) throw e;
                    }
                }
                if (!created) throw new Error('สร้างเลขที่ใบเคลมไม่สำเร็จ');
                seq++;
            }
        } catch (e) {
            console.error('สร้างใบจ่ายออกไม่สำเร็จ คืนสต็อกทั้งหมด:', e.message);
            // ใบเคลมที่สร้างไปแล้วครึ่งทาง (ถ้ามี) และใบจ่ายออก ต้องลบทิ้งพร้อมคืนสต็อก ไม่ให้ค้างเป็นเคลมผี
            if (issue) {
                await Claim.deleteMany({ issue_id: issue._id }).catch(() => { });
                await StockIssue.deleteOne({ _id: issue._id }).catch(() => { });
            }
            await restoreApplied();
            return res.status(500).json({ success: false, message: 'บันทึกใบจ่ายออกไม่สำเร็จ ระบบคืนสต็อกให้แล้ว กรุณาลองใหม่' });
        }

        // ใบจ่ายออกสร้างสำเร็จ (ผ่านจุดที่อาจคืนสต็อกแล้ว) -> บันทึกยอดขาดทุน (loss) และยอดค้างรับของใบเคลมที่แตกออกมา
        queueAcctRefresh('stock_issue', issue._id);
        Claim.find({ issue_id: issue._id }).select('_id').lean()
            .then(cs => cs.forEach(c => queueAcctRefresh('claim', c._id)))
            .catch(e => console.error('[accountEntries] หาใบเคลมของใบจ่ายออกไม่สำเร็จ:', e.message));

        // บันทึกลง Movement Ledger ให้ค้นประวัติรายเครื่องได้จากหน้า "ประวัติการเคลื่อนไหว"
        // ใบจ่ายออกสร้างแล้วจึงไม่คืนสต็อก — ถ้า ledger พลาดให้ log ไว้และตอบสำเร็จ
        try {
            await Promise.all(applied.map(a => createMovementsForItem({
                productId: a.product_id,
                action: 'จ่ายออก',
                fromBranch: branchId,
                toBranch: null,
                referenceNo: issueNo,
                createdBy: req.user.employee_id,
                imeis: a.kind === 'device' ? [a.imei] : [],
                quantity: a.quantity
            })));
        } catch (e) {
            console.error(`บันทึก Movement ของใบจ่ายออก ${issueNo} ไม่ครบ:`, e.message);
        }

        const totalQtyAll = reqs.reduce((t, r) => t + r.quantity, 0);
        await logActivity(req, 'จ่ายออกสินค้า', 'Stock', `จ่ายออกสินค้า ${totalQtyAll} ชิ้น (${reason})`, issueNo, issue._id, {
            branch_id: String(branchId), imeis, accessories: accReqs.map(a => ({ product_id: a.product_id, quantity: a.quantity })),
            claim_types: reqs.map(r => r.claim_type), reason
        });

        res.status(201).json({ success: true, message: `จ่ายออกสินค้าสำเร็จ ${totalQtyAll} ชิ้น`, issue_no: issueNo });
    } catch (error) {
        console.error('API Error POST /api/stock-issues:', error);
        res.status(500).json({ success: false, message: 'เกิดข้อผิดพลาดในการจ่ายออกสินค้า' });
    }
});

// GET /api/stock-issues
// หน้าที่: ประวัติการจ่ายออก (ล่าสุดก่อน) — ขอบเขตสาขาผ่าน getRequestedBranchId
router.get('/stock-issues', async (req, res) => {
    try {
        if (!req.user.permissions || !req.user.permissions.manage_stock) {
            return res.status(403).json({ success: false, message: 'คุณไม่มีสิทธิ์ดูประวัติการจ่ายออก' });
        }
        const branchId = getRequestedBranchId(req);
        const query = {};
        if (branchId && branchId !== 'ALL') query.branch_id = branchId;
        else if (!branchId) return res.status(400).json({ success: false, message: 'ไม่พบข้อมูลสาขา' });

        const issues = await StockIssue.find(query).sort({ createdAt: -1 }).limit(500).lean();
        const md = await mdCache.get();
        // ใบเคลมของทุกใบจ่ายออก ดึงรอบเดียว (ไม่วนยิงทีละใบ)
        const claimIssueIds = issues.filter(i => i.is_claim).map(i => i._id);
        const claims = claimIssueIds.length ? await Claim.find({ issue_id: { $in: claimIssueIds } }).sort({ createdAt: 1 }).lean() : [];
        // ใบเคลมเก่าที่ยังไม่มีความจุเก็บไว้ ให้ดึงความจุจากสินค้าปัจจุบันมาแสดงเป็นค่าเดิม (ดึงรอบเดียว)
        await fillClaimCapacity(claims.flatMap(c => c.items || []), md.maps.productCapacities);
        await fillClaimCapacity(issues.flatMap(i => i.items || []), md.maps.productCapacities); // ใบจ่ายออกเก่าแสดงความจุด้วย
        await attachItemCondModel([...issues.flatMap(i => i.items || []), ...claims.flatMap(c => c.items || [])], md); // ป้ายมือหนึ่ง/มือสอง · โมเดล
        const claimsByIssue = new Map();
        claims.forEach(c => {
            const k = String(c.issue_id);
            if (!claimsByIssue.has(k)) claimsByIssue.set(k, []);
            claimsByIssue.get(k).push(c);
        });
        // ใบสั่งซื้อที่นำแต่ละเครื่องเข้าคลัง (จับคู่ด้วย IMEI) — ดึงรอบเดียวทั้งหมด; เครื่องที่ไม่ได้เข้าผ่านใบสั่งซื้อจะไม่มีค่า
        const allImeis = [...new Set(issues.flatMap(i => (i.items || []).map(x => x.imei)).filter(Boolean))];
        const imeiToPo = new Map();
        if (allImeis.length) {
            const pos = await PurchaseOrder.find({ 'items.imported_imeis': { $in: allImeis } })
                .select('po_number items.imported_imeis').sort({ createdAt: 1 }).lean();
            pos.forEach(po => (po.items || []).forEach(it => (it.imported_imeis || []).forEach(m => imeiToPo.set(m, po.po_number))));
        }
        issues.forEach(i => {
            const b = md.maps.branches.get(String(i.branch_id));
            i.branch_name = b ? b.name : '-';
            i.claims = claimsByIssue.get(String(i._id)) || [];
            (i.items || []).forEach(x => { x.po_number = imeiToPo.get(x.imei) || ''; });
            i.po_numbers = [...new Set((i.items || []).map(x => x.po_number).filter(Boolean))];
        });
        res.status(200).json({ success: true, data: issues });
    } catch (error) {
        console.error('API Error GET /api/stock-issues:', error);
        res.status(500).json({ success: false, message: 'เกิดข้อผิดพลาดในการดึงประวัติการจ่ายออก' });
    }
});

// ปิด/ปฏิเสธใบเคลม — เปลี่ยนสถานะแบบ atomic (เฉพาะใบที่ยัง 'ส่งเคลมแล้ว') กันกดซ้ำหรือสองคนกดพร้อมกัน
const loadClaimForAction = async (req, res) => {
    if (!req.user.permissions || !req.user.permissions.manage_stock) {
        res.status(403).json({ success: false, message: 'คุณไม่มีสิทธิ์จัดการเคลม' });
        return null;
    }
    const claim = await Claim.findById(req.params.id).lean();
    if (!claim) {
        res.status(404).json({ success: false, message: 'ไม่พบใบเคลม' });
        return null;
    }
    const scope = getRequestedBranchId(req);
    if (scope !== 'ALL' && String(scope) !== String(claim.branch_id)) {
        res.status(403).json({ success: false, message: 'ใบเคลมนี้เป็นของสาขาอื่น' });
        return null;
    }
    return claim;
};

const transitionClaim = async (req, res, toStatus, extra, preloaded) => {
    const claim = preloaded || await loadClaimForAction(req, res);
    if (!claim) return null;
    const emp = await Employee.findById(req.user.employee_id).select('name').lean();
    const updated = await Claim.findOneAndUpdate(
        { _id: claim._id, status: 'ส่งเคลมแล้ว' },
        { $set: { status: toStatus, result_note: String(req.body.result_note || '').trim(), closed_by: req.user.employee_id, closed_by_name: emp ? emp.name : '', closed_at: new Date(), ...extra } },
        { returnDocument: 'after' }
    );
    if (!updated) {
        res.status(409).json({ success: false, message: 'ใบเคลมนี้ถูกดำเนินการไปแล้ว กรุณารีเฟรชหน้า' });
        return null;
    }
    return updated;
};

// เติม capacity_name ให้รายการในใบเคลมที่ยังว่าง (ใบเก่าก่อนมีฟิลด์นี้) จากความจุของสินค้าปัจจุบัน — แก้ใน memory ของ claims ที่ส่งมา
// ใช้ได้ทั้งรายการในใบเคลมและรายการในใบจ่ายออกเก่า (ที่ยังไม่มีฟิลด์ความจุ)
const fillClaimCapacity = async (items, capacityMap) => {
    const need = items.filter(it => !it.capacity_name);
    if (need.length === 0) return;
    const ids = [...new Set(need.map(it => String(it.product_id)))];
    const prods = await Product.find({ _id: { $in: ids } }).select('capacity_id').lean();
    const capOf = new Map(prods.map(p => [String(p._id), p.capacity_id ? (capacityMap.get(String(p.capacity_id)) || {}).name || '' : '']));
    need.forEach(it => { it.capacity_name = capOf.get(String(it.product_id)) || ''; });
};

// PUT /api/claims/:id/close — ปิดเคลมพร้อมบันทึกผลตามกรณีของใบ
//   goods    : received = [{ original_imei, new_imei }] เครื่องที่ได้รับกลับมา -> เข้าสต็อกสาขาเดิม (สินค้าเดิม ต้นทุนเดิม)
//   cash     : cash_amount (> 0), received_date (ไม่ระบุ = วันนี้)
//   discount : discount_amount (> 0), po_number (อ้างอิง ไม่บังคับ — ต้องเป็นของซัพรายเดียวกัน; ระยะนี้ไม่แก้ใบสั่งซื้อ)
router.put('/claims/:id/close', async (req, res) => {
    try {
        const claim = await loadClaimForAction(req, res);
        if (!claim) return;
        if (claim.status !== 'ส่งเคลมแล้ว') {
            return res.status(409).json({ success: false, message: 'ใบเคลมนี้ถูกดำเนินการไปแล้ว กรุณารีเฟรชหน้า' });
        }

        // กรณีเคลมมาจากการตั้งค่าซัพ; ถ้าซัพยังไม่ได้ตั้ง (ใบ claim_type = null) ให้ผู้ใช้เลือกตอนปิด
        const ctype = claim.claim_type || req.body.claim_type;
        if (!['goods', 'cash', 'discount'].includes(ctype)) {
            return res.status(400).json({ success: false, message: 'กรุณาเลือกกรณีเคลม (ได้รับสินค้า / เงินสด / ส่วนลด)' });
        }

        const resolution = {};
        const receivedItems = [];
        const isAccClaim = claim.item_kind === 'accessory';
        if (ctype === 'goods' && isAccClaim) {
            // อุปกรณ์เสริมไม่มี IMEI — ระบุจำนวนที่ได้รับกลับมาต่อรายการ (ไม่เกินจำนวนที่ส่งเคลม)
            const rows = (Array.isArray(req.body.received) ? req.body.received : [])
                .map(r => ({ product_id: String(r && r.product_id || '').trim(), quantity: Number(r && r.quantity) }))
                .filter(r => r.quantity > 0);
            if (rows.length === 0) return res.status(400).json({ success: false, message: 'กรุณาระบุจำนวนที่ได้รับอย่างน้อย 1 รายการ (ถ้าไม่ได้รับของ ให้เลือก "ซัพปฏิเสธ")' });
            const sent = new Map(claim.items.map(it => [String(it.product_id), it.quantity || 1]));
            const seen = new Set();
            for (const r of rows) {
                if (!sent.has(r.product_id)) return res.status(400).json({ success: false, message: 'พบสินค้าที่ไม่อยู่ในใบเคลมนี้' });
                if (seen.has(r.product_id)) return res.status(400).json({ success: false, message: 'สินค้ารายการเดียวกันซ้ำ' });
                if (!Number.isInteger(r.quantity) || r.quantity > sent.get(r.product_id)) {
                    return res.status(400).json({ success: false, message: `จำนวนที่ได้รับต้องเป็นจำนวนเต็มและไม่เกินจำนวนที่ส่งเคลม (${sent.get(r.product_id)})` });
                }
                seen.add(r.product_id);
            }
            receivedItems.push(...rows);
            resolution.received_items = rows;
        } else if (ctype === 'goods') {
            const rows = (Array.isArray(req.body.received) ? req.body.received : [])
                .map(r => ({
                    original_imei: String(r && r.original_imei || '').trim(), new_imei: String(r && r.new_imei || '').trim(),
                    product_name: String(r && r.product_name || '').trim(), color_name: String(r && r.color_name || '').trim(), capacity_name: String(r && r.capacity_name || '').trim()
                }))
                .filter(r => r.new_imei);
            if (rows.length === 0) return res.status(400).json({ success: false, message: 'กรุณาระบุ IMEI เครื่องที่ได้รับอย่างน้อย 1 เครื่อง (ถ้าไม่ได้รับของ ให้เลือก "ซัพปฏิเสธ")' });
            const byOriginal = new Map(claim.items.map(it => [it.imei, it]));
            const seenOrig = new Set(), seenNew = new Set();
            for (const r of rows) {
                if (!byOriginal.has(r.original_imei)) return res.status(400).json({ success: false, message: `ไม่พบ IMEI ${r.original_imei} ในใบเคลมนี้` });
                if (seenOrig.has(r.original_imei)) return res.status(400).json({ success: false, message: `IMEI ${r.original_imei} ซ้ำในรายการ` });
                if (seenNew.has(r.new_imei)) return res.status(400).json({ success: false, message: `IMEI ที่ได้รับ ${r.new_imei} ซ้ำกัน` });
                seenOrig.add(r.original_imei); seenNew.add(r.new_imei);
            }
            // ชื่อรุ่น/สี/ความจุของเครื่องที่ได้รับ — ถ้าต่างจากตอนจ่ายออก ต้องย้าย IMEI ไปรายการสินค้าที่ตรงกับค่าใหม่
            const md = await mdCache.get();
            await fillClaimCapacity(claim.items || [], md.maps.productCapacities); // ใบเก่า: ความจุเดิม = ของสินค้าปัจจุบัน
            const findMdByName = (map, name) => { if (!name) return null; for (const d of map.values()) if (d && d.name === name) return d; return null; };
            for (const r of rows) {
                const orig = byOriginal.get(r.original_imei);
                if (!r.product_name) return res.status(400).json({ success: false, message: `กรุณาระบุชื่อรุ่นของเครื่อง ${r.new_imei}` });
                const colorDoc = findMdByName(md.maps.productColors, r.color_name);
                if (r.color_name && !colorDoc) return res.status(400).json({ success: false, message: `ไม่พบสี "${r.color_name}" ในระบบ (เพิ่มสีในข้อมูลหลักก่อน)` });
                const capDoc = findMdByName(md.maps.productCapacities, r.capacity_name);
                if (r.capacity_name && !capDoc) return res.status(400).json({ success: false, message: `ไม่พบความจุ "${r.capacity_name}" ในระบบ (เพิ่มความจุในข้อมูลหลักก่อน)` });
                r.changed = r.product_name !== (orig.product_name || '') || r.color_name !== (orig.color_name || '') || r.capacity_name !== (orig.capacity_name || '');
                r.target = { color_id: colorDoc ? colorDoc._id : null, capacity_id: capDoc ? capDoc._id : null };
            }
            // IMEI ที่ได้รับต้องไม่อยู่ในสต็อกสาขาใดอยู่แล้ว (เครื่องเดิมที่ซ่อมแล้วคืนใช้ IMEI เดิมได้ เพราะถูกตัดออกตอนส่งเคลม)
            const newImeis = rows.map(r => r.new_imei);
            const clash = await Product.find({ 'stock_balances.imeis': { $in: newImeis } }).select('stock_balances').lean();
            const inStock = new Set();
            clash.forEach(p => (p.stock_balances || []).forEach(b => (b.imeis || []).forEach(i => { if (newImeis.includes(i)) inStock.add(i); })));
            if (inStock.size > 0) {
                return res.status(409).json({ success: false, message: `IMEI ${[...inStock].join(', ')} มีอยู่ในสต็อกแล้ว ใช้ซ้ำไม่ได้` });
            }
            receivedItems.push(...rows);
            resolution.received_items = rows;
        } else if (ctype === 'cash') {
            const amt = Number(req.body.cash_amount);
            if (!Number.isFinite(amt) || amt <= 0) return res.status(400).json({ success: false, message: 'กรุณาระบุจำนวนเงินสดที่ได้รับ (ต้องมากกว่า 0)' });
            const d = req.body.received_date ? new Date(req.body.received_date) : new Date();
            if (isNaN(d.getTime())) return res.status(400).json({ success: false, message: 'วันที่ได้รับเงินไม่ถูกต้อง' });
            resolution.cash_amount = Math.round(amt * 100) / 100;
            resolution.received_date = d;
        } else if (ctype === 'discount') {
            const amt = Number(req.body.discount_amount);
            if (!Number.isFinite(amt) || amt <= 0) return res.status(400).json({ success: false, message: 'กรุณาระบุมูลค่าส่วนลดที่ได้รับ (ต้องมากกว่า 0)' });
            const poNo = String(req.body.po_number || '').trim();
            if (poNo) {
                const po = await PurchaseOrder.findOne({ po_number: poNo }).select('supplier_name').lean();
                if (!po) return res.status(400).json({ success: false, message: `ไม่พบใบสั่งซื้อเลขที่ ${poNo}` });
                if (po.supplier_name !== claim.supplier_name) return res.status(400).json({ success: false, message: `ใบสั่งซื้อ ${poNo} ไม่ใช่ของผู้จัดจำหน่าย ${claim.supplier_name}` });
            }
            resolution.discount_amount = Math.round(amt * 100) / 100;
            resolution.po_number = poNo;
            // ชนิดของส่วนลด = ชนิดสินค้าในใบเคลม (ใบหนึ่งมีชนิดเดียว); ใบเก่าที่ไม่มี item_kind ใช้ค่าที่ส่งมา
            const dk = claim.item_kind || req.body.discount_kind;
            resolution.discount_kind = dk === 'accessory' ? 'accessory' : 'device';
        }

        const updated = await transitionClaim(req, res, 'ปิดเคลม', { resolution, claim_type: ctype }, claim);
        if (!updated) return;
        queueAcctRefresh('claim', updated._id); // ปิดเคลม: ยอดค้างรับหาย → เงินสด/ส่วนลด/สินค้าทดแทนเข้า

        // กรณีได้รับสินค้า: รับเครื่องเข้าสต็อกสาขาเดิม (สถานะเปลี่ยนแล้วจึงไม่เข้าซ้ำ)
        const failed = [];
        if (ctype === 'goods' && isAccClaim) {
            for (const r of receivedItems) {
                try {
                    const up = await Product.updateOne(
                        { _id: r.product_id, 'stock_balances.branch_id': claim.branch_id },
                        { $inc: { 'stock_balances.$.quantity': r.quantity } }
                    );
                    if (up.modifiedCount !== 1) { failed.push(String(r.product_id)); continue; }
                    await createMovementsForItem({
                        productId: r.product_id, action: 'รับเข้าสต็อก (เคลมได้รับสินค้า)', fromBranch: null, toBranch: claim.branch_id,
                        referenceNo: claim.claim_no, createdBy: req.user.employee_id, imeis: [], quantity: r.quantity
                    });
                } catch (e) {
                    console.error(`รับเข้าอุปกรณ์เสริม ${r.product_id} จากใบเคลม ${claim.claim_no} ไม่สำเร็จ (ต้องตรวจสอบด้วยมือ):`, e.message);
                    failed.push(String(r.product_id));
                }
            }
        } else if (ctype === 'goods') {
            const byOriginal = new Map(claim.items.map(it => [it.imei, it]));
            // ดึงสินค้าตั้งต้นของเครื่องที่ชื่อ/สี/ความจุเปลี่ยน ครั้งเดียว (ไม่ยิง query ในลูป)
            const changedIds = [...new Set(receivedItems.filter(r => r.changed).map(r => String(byOriginal.get(r.original_imei).product_id)))];
            const origProducts = changedIds.length
                ? new Map((await Product.find({ _id: { $in: changedIds } }).lean()).map(p => [String(p._id), p]))
                : new Map();
            for (const r of receivedItems) {
                const it = byOriginal.get(r.original_imei);
                try {
                    if (r.changed) {
                        // หาสินค้าที่ตรงกับชื่อ/สี/ความจุใหม่ (ประเภท/เงื่อนไข/ราคาเอาจากสินค้าเดิม) ถ้าไม่มีให้สร้างใหม่
                        const orig = origProducts.get(String(it.product_id));
                        if (!orig) { failed.push(r.new_imei); continue; }
                        let target = await Product.findOne({
                            name: r.product_name, type_id: orig.type_id, condition_id: orig.condition_id || null,
                            color_id: r.target.color_id, capacity_id: r.target.capacity_id
                        });
                        if (!target) {
                            target = new Product({
                                product_code: r.new_imei, supplier_id: orig.supplier_id || null, name: r.product_name,
                                cost_price: orig.cost_price, selling_price: orig.selling_price, type_id: orig.type_id,
                                unit_id: orig.unit_id || null, color_id: r.target.color_id, capacity_id: r.target.capacity_id,
                                condition_id: orig.condition_id || null, model_origin: orig.model_origin || '', stock_balances: []
                            });
                        }
                        const bal = ensureBranchBalance(target, claim.branch_id);
                        if ((bal.imeis || []).includes(r.new_imei)) { failed.push(r.new_imei); continue; }
                        bal.imeis.push(r.new_imei);
                        bal.quantity = (bal.quantity || 0) + 1;
                        await target.save();
                        await createMovementsForItem({
                            productId: target._id, action: 'รับเข้าสต็อก (เคลมได้รับสินค้า)', fromBranch: null, toBranch: claim.branch_id,
                            referenceNo: claim.claim_no, createdBy: req.user.employee_id, imeis: [r.new_imei]
                        });
                        continue;
                    }
                    const up = await Product.updateOne(
                        { _id: it.product_id, stock_balances: { $elemMatch: { branch_id: claim.branch_id, imeis: { $ne: r.new_imei } } } },
                        { $push: { 'stock_balances.$.imeis': r.new_imei }, $inc: { 'stock_balances.$.quantity': 1 } }
                    );
                    if (up.modifiedCount !== 1) { failed.push(r.new_imei); continue; }
                    // เครื่องหนึ่งเครื่อง = หนึ่งเอกสารสินค้า และ product_code คือ IMEI ของเครื่องนั้น (ดู script.js คอลัมน์ "รหัสสินค้า")
                    // เปลี่ยน IMEI แล้วรหัสสินค้าต้องเปลี่ยนตาม — เปลี่ยนเฉพาะเมื่อรหัสเดิมตรงกับ IMEI เดิม กันไปแก้รหัสรุ่นที่ใช้ร่วมกัน
                    if (r.new_imei !== r.original_imei) {
                        await Product.updateOne({ _id: it.product_id, product_code: r.original_imei }, { $set: { product_code: r.new_imei } });
                    }
                    await createMovementsForItem({
                        productId: it.product_id, action: 'รับเข้าสต็อก (เคลมได้รับสินค้า)', fromBranch: null, toBranch: claim.branch_id,
                        referenceNo: claim.claim_no, createdBy: req.user.employee_id, imeis: [r.new_imei]
                    });
                } catch (e) {
                    console.error(`รับเข้า IMEI ${r.new_imei} จากใบเคลม ${claim.claim_no} ไม่สำเร็จ (ต้องตรวจสอบด้วยมือ):`, e.message);
                    failed.push(r.new_imei);
                }
            }
        }

        const summary = ctype === 'goods'
            ? (isAccClaim
                ? `รับสินค้า ${receivedItems.reduce((t, r) => t + r.quantity, 0)}/${claim.total_qty} ชิ้น`
                : `รับสินค้า ${receivedItems.length - failed.length}/${claim.total_qty} เครื่อง`)
            : ctype === 'cash' ? `รับเงินสด ${resolution.cash_amount}` : `รับส่วนลด ${resolution.discount_amount}${resolution.po_number ? ` (อ้างอิง ${resolution.po_number})` : ''}`;
        await logActivity(req, 'CLAIM_CLOSE', 'Stock', `ปิดเคลม ${updated.claim_no} (${updated.supplier_name}): ${summary}`, updated.claim_no, updated._id, { resolution, failed_imeis: failed, result_note: updated.result_note });
        const gotQty = isAccClaim ? receivedItems.reduce((t, r) => t + r.quantity, 0) : receivedItems.length;
        const short = ctype === 'goods' && gotQty < claim.total_qty ? ` (ได้รับไม่ครบ ขาด ${claim.total_qty - gotQty} ${isAccClaim ? 'ชิ้น' : 'เครื่อง'})` : '';
        res.status(200).json({
            success: true,
            message: failed.length ? `ปิดเคลมแล้ว แต่รับเข้าสต็อกไม่สำเร็จ ${failed.length} เครื่อง (${failed.join(', ')}) กรุณาตรวจสอบ` : `ปิดเคลมสำเร็จ — ${summary}${short}`,
            data: updated
        });
    } catch (error) {
        console.error('API Error PUT /api/claims/:id/close:', error);
        res.status(500).json({ success: false, message: 'เกิดข้อผิดพลาดในการปิดเคลม' });
    }
});

// GET /api/suppliers/claim-discounts?supplier_name= — ส่วนลดจากเคลมที่ซัพรายนี้ให้มาแล้ว แยกตามชนิดสินค้า (ใช้แสดงตอนสร้างใบสั่งซื้อ)
// นับทุกใบเคลมกรณีส่วนลดที่ปิดแล้ว — po_number บนใบเคลมเป็นแค่เลขอ้างอิง ส่วนที่ถูกหักจริงดูจาก applied_po (ว่าง = ยังใช้ได้) หน้าสร้างใบสั่งซื้อกรองเอง
// ใบเก่าที่ไม่มี discount_kind ตีความเป็น device เพราะตอนนั้นเคลมได้เฉพาะเครื่องที่มี IMEI
router.get('/suppliers/claim-discounts', async (req, res) => {
    try {
        const perms = req.user.permissions || {};
        if (!perms.manage_po && !perms.manage_stock && !perms.manage_finance) {
            return res.status(403).json({ success: false, message: 'คุณไม่มีสิทธิ์ดูส่วนลดเคลม' });
        }
        // ไม่ส่ง supplier_name = ทุกราย (หน้าตั้งค่าผู้จัดจำหน่าย) -> data เป็น map { [ชื่อ]: { device, accessory } }
        const name = String(req.query.supplier_name || '').trim();
        const filter = { claim_type: 'discount', status: 'ปิดเคลม', 'resolution.discount_amount': { $gt: 0 } };
        if (name) filter.supplier_name = name; else filter.supplier_name = { $ne: '' };
        const rows = await Claim.find(filter).sort({ closed_at: 1 }).select('claim_no supplier_name resolution closed_at items').lean();
        const blank = () => ({ device: { total: 0, claims: [] }, accessory: { total: 0, claims: [] } });
        const bySupplier = {};
        rows.forEach(c => {
            const g = bySupplier[c.supplier_name] || (bySupplier[c.supplier_name] = blank());
            const k = c.resolution.discount_kind === 'accessory' ? 'accessory' : 'device';
            g[k].total += c.resolution.discount_amount;
            g[k].claims.push({ id: String(c._id), claim_no: c.claim_no, amount: c.resolution.discount_amount, po_number: c.resolution.po_number || '', applied_po: c.resolution.applied_po_number || '', closed_at: c.closed_at,
                items: (c.items || []).map(it => ({ product_name: it.product_name, color_name: it.color_name, imei: it.imei || '', quantity: it.quantity || 1 })) });
        });
        const data = name ? (bySupplier[name] || blank()) : bySupplier;
        res.status(200).json({ success: true, data });
    } catch (error) {
        console.error('API Error GET /api/suppliers/claim-discounts:', error);
        res.status(500).json({ success: false, message: 'เกิดข้อผิดพลาดในการดึงส่วนลดเคลม' });
    }
});

// GET /api/claims/:id/suggest-po — ใบสั่งซื้อที่อ้างอิงหักส่วนลดเคลม
// 1) ใบสั่งซื้อที่นำเครื่องในใบเคลมนี้เข้าคลัง (imported_imeis ตรงกับ IMEI ในใบ) — ถ้าหลายใบ เลือกใบที่ตรงมากที่สุด/ล่าสุด
// 2) ไม่พบ (เช่น เครื่องรับเข้าแบบไม่ผ่านใบสั่งซื้อ) -> ใบล่าสุดของซัพรายเดียวกันที่ยังไม่ยกเลิกและยังชำระไม่ครบ
router.get('/claims/:id/suggest-po', async (req, res) => {
    try {
        const claim = await loadClaimForAction(req, res);
        if (!claim) return;
        const imeis = claim.items.map(it => it.imei);
        const pos = await PurchaseOrder.find({ status: { $ne: 'ยกเลิก' }, 'items.imported_imeis': { $in: imeis } })
            .select('po_number supplier_name payment_status items.imported_imeis createdAt').sort({ createdAt: -1 }).lean();
        let best = null, bestHits = 0;
        pos.forEach(po => {
            const hits = new Set();
            (po.items || []).forEach(i => (i.imported_imeis || []).forEach(m => { if (imeis.includes(m)) hits.add(m); }));
            if (hits.size > bestHits) { best = po; bestHits = hits.size; }
        });
        if (best) {
            return res.status(200).json({ success: true, data: { po_number: best.po_number, source: 'item', matched: bestHits, total: imeis.length, payment_status: best.payment_status } });
        }
        const po = claim.supplier_name ? await PurchaseOrder.findOne({
            supplier_name: claim.supplier_name,
            status: { $ne: 'ยกเลิก' },
            payment_status: { $ne: 'ชำระเงินแล้ว' }
        }).sort({ createdAt: -1 }).select('po_number payment_status').lean() : null;
        res.status(200).json({ success: true, data: po ? { po_number: po.po_number, source: 'supplier', payment_status: po.payment_status } : null });
    } catch (error) {
        console.error('API Error GET /api/claims/:id/suggest-po:', error);
        res.status(500).json({ success: false, message: 'เกิดข้อผิดพลาดในการหาใบสั่งซื้อ' });
    }
});

// PUT /api/claims/:id/reject — ซัพปฏิเสธเคลม; return_to_stock=true คืนเครื่องเข้าสต็อกสาขาเดิม, false = ตัดทิ้ง (สต็อกไม่กลับ)
router.put('/claims/:id/reject', async (req, res) => {
    try {
        if (!String(req.body.result_note || '').trim()) {
            return res.status(400).json({ success: false, message: 'กรุณาระบุเหตุผลที่ซัพปฏิเสธเคลม' });
        }
        const returnToStock = req.body.return_to_stock === true || req.body.return_to_stock === 'true';
        const updated = await transitionClaim(req, res, 'ปฏิเสธ', { returned_to_stock: returnToStock });
        if (!updated) return;
        queueAcctRefresh('claim', updated._id); // ซัพปฏิเสธ: ตัดทิ้ง (ขาดทุน) หรือคืนเข้าสต็อก

        const failed = [];
        if (returnToStock) {
            // คืนเฉพาะ IMEI ที่ยังไม่อยู่ในยอดสาขา (กันซ้ำถ้ามีการรับเข้า IMEI เดิมระหว่างนั้น)
            for (const it of updated.items) {
                try {
                    if (updated.item_kind === 'accessory') {
                        const r = await Product.updateOne(
                            { _id: it.product_id, 'stock_balances.branch_id': updated.branch_id },
                            { $inc: { 'stock_balances.$.quantity': it.quantity || 1 } }
                        );
                        if (r.modifiedCount !== 1) { failed.push(it.product_name); continue; }
                        await createMovementsForItem({
                            productId: it.product_id, action: 'คืนสต็อก (ซัพปฏิเสธเคลม)', fromBranch: null, toBranch: updated.branch_id,
                            referenceNo: updated.claim_no, createdBy: req.user.employee_id, imeis: [], quantity: it.quantity || 1
                        });
                        continue;
                    }
                    const r = await Product.updateOne(
                        { _id: it.product_id, stock_balances: { $elemMatch: { branch_id: updated.branch_id, imeis: { $ne: it.imei } } } },
                        { $push: { 'stock_balances.$.imeis': it.imei }, $inc: { 'stock_balances.$.quantity': 1 } }
                    );
                    if (r.modifiedCount !== 1) { failed.push(it.imei); continue; }
                    await createMovementsForItem({
                        productId: it.product_id, action: 'คืนสต็อก (ซัพปฏิเสธเคลม)', fromBranch: null, toBranch: updated.branch_id,
                        referenceNo: updated.claim_no, createdBy: req.user.employee_id, imeis: [it.imei]
                    });
                } catch (e) {
                    console.error(`คืนสต็อก IMEI ${it.imei} จากใบเคลม ${updated.claim_no} ไม่สำเร็จ (ต้องตรวจสอบด้วยมือ):`, e.message);
                    failed.push(it.imei);
                }
            }
        }
        await logActivity(req, 'CLAIM_REJECT', 'Stock', `ซัพปฏิเสธเคลม ${updated.claim_no} (${updated.supplier_name}) ${returnToStock ? 'คืนสต็อก' : 'ตัดทิ้ง'}`, updated.claim_no, updated._id, { result_note: updated.result_note, return_to_stock: returnToStock, failed_imeis: failed });
        res.status(200).json({
            success: true,
            message: failed.length ? `บันทึกแล้ว แต่คืนสต็อกไม่สำเร็จ ${failed.length} เครื่อง (${failed.join(', ')}) กรุณาตรวจสอบ` : 'บันทึกการปฏิเสธเคลมสำเร็จ',
            data: updated
        });
    } catch (error) {
        console.error('API Error PUT /api/claims/:id/reject:', error);
        res.status(500).json({ success: false, message: 'เกิดข้อผิดพลาดในการบันทึกการปฏิเสธเคลม' });
    }
});

// ==========================================
// Movement Ledger APIs (ระบบประวัติการเคลื่อนไหว)
// ==========================================

// GET /api/movements/search
// หน้าที่: ค้นหาประวัติการเคลื่อนไหวของสินค้า/IMEI
router.get('/movements/search', async (req, res) => {
    try {
        if (!req.user.permissions || !req.user.permissions.manage_stock) {
            return res.status(403).json({ success: false, message: 'คุณไม่มีสิทธิ์ดูประวัติการเคลื่อนไหวสินค้า' });
        }
        const { query } = req.query;
        if (!query) {
            return res.status(400).json({ success: false, message: 'กรุณาระบุรหัสสินค้า หรือ IMEI ที่ต้องการค้นหา' });
        }

        // ค้นหาว่าเป็น IMEI หรือ Product Code
        // ลองค้นหาด้วย Product Code ก่อน
        let product = await Product.findOne({ product_code: query })
            .populate('type_id', 'name')
            .populate('color_id', 'name')
            .populate('capacity_id', 'name')
            .populate('condition_id', 'name')
            .lean();

        let isImeiSearch = false;

        // ถ้าไม่เจอด้วย Product Code ให้ค้นหาด้วย IMEI (ค้นจากสต็อกทุกสาขา หรือจาก Movement)
        if (!product) {
            product = await Product.findOne({ 'stock_balances.imeis': query })
                .populate('type_id', 'name')
                .populate('color_id', 'name')
                .populate('capacity_id', 'name')
                .populate('condition_id', 'name')
                .lean();
            if (product) isImeiSearch = true;
        }

        // ถ้าค้นจาก Product ไม่เจอเลย ลองค้นจากประวัติ Movement โดยตรงเผื่อขายออกไปแล้ว
        if (!product) {
            const movementWithImei = await Movement.findOne({ imei: query }).populate('product_id').lean();
            if (movementWithImei && movementWithImei.product_id) {
                product = await Product.findById(movementWithImei.product_id._id)
                    .populate('type_id', 'name')
                    .populate('color_id', 'name')
                    .populate('capacity_id', 'name')
                    .populate('condition_id', 'name')
                    .lean();
                isImeiSearch = true;
            }
        }

        if (!product) {
            return res.status(404).json({ success: false, message: 'ไม่พบประวัติการเคลื่อนไหวของรหัสหรือ IMEI นี้' });
        }

        // สร้างเงื่อนไขการดึงข้อมูล Movement
        const movementQuery = { product_id: product._id };
        if (isImeiSearch) {
            movementQuery.imei = query;
        }
        if (!isAdminRole(req)) {
            const own = req.user.branch_id || null;
            if (!own) return res.status(403).json(OTHER_BRANCH_DENIED);
            movementQuery.$or = [{ from_branch: own }, { to_branch: own }];
        }

        const movements = await Movement.find(movementQuery)
            .populate('from_branch', 'name')
            .populate('to_branch', 'name')
            .populate('created_by', 'name')
            .sort({ created_at: -1 })
            .lean();

        if (!isAdminRole(req) && movements.length === 0) {
            return res.status(404).json({ success: false, message: 'ไม่พบประวัติการเคลื่อนไหวของรหัสหรือ IMEI นี้ในสาขาของคุณ' });
        }

        res.status(200).json({
            success: true,
            message: 'ค้นหาประวัติการเคลื่อนไหวสำเร็จ',
            data: {
                product: {
                    _id: product._id,
                    name: product.name,
                    product_code: product.product_code,
                    type: product.type_id ? product.type_id.name : '',
                    color: product.color_id ? product.color_id.name : '',
                    capacity: product.capacity_id ? product.capacity_id.name : '',
                    condition: product.condition_id ? product.condition_id.name : ''
                },
                is_imei_search: isImeiSearch,
                searched_query: query,
                movements: movements
            }
        });
    } catch (error) {
        console.error('API Error GET /api/movements/search:', error);
        res.status(500).json({
            success: false,
            message: 'เกิดข้อผิดพลาดในการค้นหาประวัติการเคลื่อนไหว'
        });
    }
});

// ==========================================
// Authentication APIs (ระบบยืนยันตัวตน JWT)
// ==========================================

// POST /api/auth/login
// หน้าที่: ตรวจสอบพนักงาน → ส่งคืน JWT Token
// จำกัดการเดารหัสผ่าน: ต่อ (เครื่อง + รหัสพนักงาน) ลองได้ 5 ครั้งใน 5 นาที เข้าสำเร็จแล้วเริ่มนับใหม่
// นับก่อนตรวจรหัส คำขอที่ยิงพร้อมกันจึงหลบไม่ได้ · เก็บใน RAM (รีสตาร์ทเซิร์ฟเวอร์แล้วนับใหม่)
const LOGIN_MAX_TRIES = 5;
const LOGIN_WINDOW_MS = 5 * 60 * 1000;
const loginTries = new Map();
const loginLimiter = (req, res, next) => {
    const now = Date.now();
    const key = `${req.socket.remoteAddress}|${String((req.body && req.body.username) || '').trim().toLowerCase()}`;
    if (loginTries.size > 5000) loginTries.forEach((v, k) => { if (now - v.since > LOGIN_WINDOW_MS) loginTries.delete(k); });
    let t = loginTries.get(key);
    if (!t || now - t.since > LOGIN_WINDOW_MS) { t = { count: 0, since: now }; loginTries.set(key, t); }
    if (t.count >= LOGIN_MAX_TRIES) {
        const mins = Math.ceil((LOGIN_WINDOW_MS - (now - t.since)) / 60000);
        return res.status(429).json({ success: false, message: `ลองเข้าสู่ระบบผิดหลายครั้งเกินไป กรุณารออีก ${mins} นาที` });
    }
    t.count++;
    res.on('finish', () => { if (res.statusCode === 200) loginTries.delete(key); });
    next();
};

router.post('/auth/login', loginLimiter, async (req, res) => {
    try {
        const { username, password } = req.body;

        if (!username || !password) {
            return res.status(400).json({
                success: false,
                message: 'กรุณากรอกรหัสพนักงานและรหัสผ่าน'
            });
        }

        // ค้นหาพนักงานจากรหัสพนักงาน (emp_id)
        const employee = await Employee.findOne({ emp_id: username }).populate('branch_id', 'name');

        if (!employee) {
            return res.status(401).json({
                success: false,
                message: 'รหัสพนักงานหรือรหัสผ่านไม่ถูกต้อง'
            });
        }

        // เช็ครหัสผ่านด้วย bcrypt
        const isMatch = await bcrypt.compare(password, employee.password);
        if (!isMatch) {
            return res.status(401).json({
                success: false,
                message: 'รหัสพนักงานหรือรหัสผ่านไม่ถูกต้อง'
            });
        }

        // ตรวจสอบสถานะการระงับบัญชี
        if (employee.status === 'ระงับ') {
            return res.status(403).json({
                success: false,
                message: 'บัญชีของคุณถูกระงับ'
            });
        }

        // ค้นหา Role เพื่อดึง permissions
        const roleDoc = await Role.findOne({ name: employee.role });
        const defaultPermissions = {
            view_dashboard: false, manage_stock: false, delete_stock: false,
            do_pos: false, manage_personnel: false, manage_branches: false,
            manage_settings: false, manage_roles: false, filter_stock_branch: false,
            cancel_sale: false, report_arrival: false, approve_import: false,
            view_audit_logs: false, view_daily_summary: true
        };
        const dbPerms = roleDoc ? roleDoc.permissions.toObject() : {};
        // Merge: DB values override defaults. For old roles missing new fields,
        // fall back to related existing permissions (do_pos → report_arrival, manage_stock → approve_import)
        const permissions = {
            ...defaultPermissions,
            ...dbPerms,
            report_arrival: dbPerms.report_arrival !== undefined ? dbPerms.report_arrival : (dbPerms.do_pos || false),
            approve_import: dbPerms.approve_import !== undefined ? dbPerms.approve_import : (dbPerms.manage_stock || false),
            view_audit_logs: dbPerms.view_audit_logs !== undefined ? dbPerms.view_audit_logs : (dbPerms.manage_settings || false),
            view_daily_summary: dbPerms.view_daily_summary !== undefined ? dbPerms.view_daily_summary : true,
            manage_stock_audit: dbPerms.manage_stock_audit !== undefined ? dbPerms.manage_stock_audit : (employee.role === 'แอดมิน' || employee.role === 'ผู้จัดการ' || dbPerms.manage_settings || false),
            do_stock_audit: dbPerms.do_stock_audit !== undefined ? dbPerms.do_stock_audit : (employee.role === 'แอดมิน' || employee.role === 'ผู้จัดการ' || dbPerms.do_pos || false),
            verify_orders: dbPerms.verify_orders !== undefined ? dbPerms.verify_orders : (dbPerms.manage_finance || false),
            view_sales_history: dbPerms.view_sales_history !== undefined && dbPerms.view_sales_history !== null ? dbPerms.view_sales_history : (dbPerms.do_pos || false),
            pay_po: dbPerms.pay_po !== undefined && dbPerms.pay_po !== null ? dbPerms.pay_po : (dbPerms.manage_finance || false),
            view_po_dashboard: dbPerms.view_po_dashboard !== undefined && dbPerms.view_po_dashboard !== null ? dbPerms.view_po_dashboard : (dbPerms.manage_po || false),
            request_stock: dbPerms.request_stock !== undefined && dbPerms.request_stock !== null ? dbPerms.request_stock : (dbPerms.manage_stock || false),
            manage_stock_requests: dbPerms.manage_stock_requests !== undefined && dbPerms.manage_stock_requests !== null ? dbPerms.manage_stock_requests : (dbPerms.manage_po || false),
            prepare_stock_requests: dbPerms.prepare_stock_requests !== undefined && dbPerms.prepare_stock_requests !== null ? dbPerms.prepare_stock_requests : (dbPerms.manage_transfers || false),
            count_accessory_stock: dbPerms.count_accessory_stock !== undefined && dbPerms.count_accessory_stock !== null ? dbPerms.count_accessory_stock : (dbPerms.do_stock_audit !== undefined ? !!dbPerms.do_stock_audit : (employee.role === 'แอดมิน' || employee.role === 'ผู้จัดการ' || dbPerms.do_pos || false)),
            audit_accessory_stock: dbPerms.audit_accessory_stock !== undefined && dbPerms.audit_accessory_stock !== null ? dbPerms.audit_accessory_stock : (dbPerms.manage_stock_audit !== undefined ? !!dbPerms.manage_stock_audit : (employee.role === 'แอดมิน' || employee.role === 'ผู้จัดการ' || dbPerms.manage_settings || false))
        };
        // หาตำแหน่งไม่เจอ (ถูกลบ/เปลี่ยนชื่อ) = ไม่ให้สิทธิ์ใดเลย
        if (!roleDoc) Object.keys(permissions).forEach(k => { permissions[k] = false; });

        // สร้าง JWT Token (รวม permissions)
        const tokenPayload = {
            employee_id: employee._id,
            emp_id: employee.emp_id,
            name: employee.name,
            role: employee.role,
            permissions,
            branch_id: employee.branch_id ? employee.branch_id._id : null
        };

        const token = jwt.sign(tokenPayload, JWT_SECRET, { expiresIn: '24h' });

        console.log(`[AUTH] เข้าสู่ระบบสำเร็จ: ${employee.name} (${employee.role})`);

        // Log successful login to Audit Trail
        const ip = req.headers['x-forwarded-for'] || req.socket.remoteAddress;
        await AuditLog.create({
            action: 'LOGIN',
            module: 'AUTH',
            description: `เข้าสู่ระบบสำเร็จ: พนักงาน ${employee.name} (${employee.role})`,
            target_id: employee._id.toString(),
            ip_address: ip,
            user_id: employee._id,
            user_name: employee.name,
            branch_id: employee.branch_id ? (employee.branch_id._id || employee.branch_id) : null
        }).catch(err => console.error('[AUDIT] Failed to log login activity:', err));

        res.status(200).json({
            success: true,
            message: 'เข้าสู่ระบบสำเร็จ',
            token,
            data: {
                id: employee._id,
                name: employee.name,
                emp_id: employee.emp_id,
                role: employee.role,
                permissions,
                branch: employee.branch_id
            }
        });

    } catch (error) {
        console.error('API Error POST /api/auth/login:', error);
        res.status(500).json({
            success: false,
            message: 'เกิดข้อผิดพลาดในการเข้าสู่ระบบ กรุณาลองใหม่อีกครั้ง'
        });
    }
});

// GET /api/auth/me
router.get('/auth/me', async (req, res) => {
    try {
        if (!req.user || !req.user.employee_id) {
            return res.status(401).json({
                success: false,
                message: 'ไม่พบข้อมูลผู้เข้าใช้ระบบ'
            });
        }

        const employee = await Employee.findById(req.user.employee_id).populate('branch_id', 'name');
        if (!employee) {
            return res.status(404).json({
                success: false,
                message: 'ไม่พบพนักงานในระบบ'
            });
        }

        // ค้นหา Role เพื่อดึง permissions
        const roleDoc = await Role.findOne({ name: employee.role });
        const defaultPermissions = {
            view_dashboard: false, manage_stock: false, delete_stock: false,
            do_pos: false, manage_personnel: false, manage_branches: false,
            manage_settings: false, manage_roles: false, filter_stock_branch: false,
            cancel_sale: false, report_arrival: false, approve_import: false,
            view_audit_logs: false, view_daily_summary: true
        };
        const dbPerms = roleDoc ? roleDoc.permissions.toObject() : {};
        const permissions = {
            ...defaultPermissions,
            ...dbPerms,
            report_arrival: dbPerms.report_arrival !== undefined ? dbPerms.report_arrival : (dbPerms.do_pos || false),
            approve_import: dbPerms.approve_import !== undefined ? dbPerms.approve_import : (dbPerms.manage_stock || false),
            view_audit_logs: dbPerms.view_audit_logs !== undefined ? dbPerms.view_audit_logs : (dbPerms.manage_settings || false),
            view_daily_summary: dbPerms.view_daily_summary !== undefined ? dbPerms.view_daily_summary : true,
            manage_stock_audit: dbPerms.manage_stock_audit !== undefined ? dbPerms.manage_stock_audit : (employee.role === 'แอดมิน' || employee.role === 'ผู้จัดการ' || dbPerms.manage_settings || false),
            do_stock_audit: dbPerms.do_stock_audit !== undefined ? dbPerms.do_stock_audit : (employee.role === 'แอดมิน' || employee.role === 'ผู้จัดการ' || dbPerms.do_pos || false),
            verify_orders: dbPerms.verify_orders !== undefined ? dbPerms.verify_orders : (dbPerms.manage_finance || false),
            view_sales_history: dbPerms.view_sales_history !== undefined && dbPerms.view_sales_history !== null ? dbPerms.view_sales_history : (dbPerms.do_pos || false),
            pay_po: dbPerms.pay_po !== undefined && dbPerms.pay_po !== null ? dbPerms.pay_po : (dbPerms.manage_finance || false),
            view_po_dashboard: dbPerms.view_po_dashboard !== undefined && dbPerms.view_po_dashboard !== null ? dbPerms.view_po_dashboard : (dbPerms.manage_po || false),
            request_stock: dbPerms.request_stock !== undefined && dbPerms.request_stock !== null ? dbPerms.request_stock : (dbPerms.manage_stock || false),
            manage_stock_requests: dbPerms.manage_stock_requests !== undefined && dbPerms.manage_stock_requests !== null ? dbPerms.manage_stock_requests : (dbPerms.manage_po || false),
            prepare_stock_requests: dbPerms.prepare_stock_requests !== undefined && dbPerms.prepare_stock_requests !== null ? dbPerms.prepare_stock_requests : (dbPerms.manage_transfers || false),
            count_accessory_stock: dbPerms.count_accessory_stock !== undefined && dbPerms.count_accessory_stock !== null ? dbPerms.count_accessory_stock : (dbPerms.do_stock_audit !== undefined ? !!dbPerms.do_stock_audit : (employee.role === 'แอดมิน' || employee.role === 'ผู้จัดการ' || dbPerms.do_pos || false)),
            audit_accessory_stock: dbPerms.audit_accessory_stock !== undefined && dbPerms.audit_accessory_stock !== null ? dbPerms.audit_accessory_stock : (dbPerms.manage_stock_audit !== undefined ? !!dbPerms.manage_stock_audit : (employee.role === 'แอดมิน' || employee.role === 'ผู้จัดการ' || dbPerms.manage_settings || false))
        };
        // หาตำแหน่งไม่เจอ (ถูกลบ/เปลี่ยนชื่อ) = ไม่ให้สิทธิ์ใดเลย
        if (!roleDoc) Object.keys(permissions).forEach(k => { permissions[k] = false; });

        // ออก token ใหม่ที่มีสิทธิ์ล่าสุดด้วย
        // เดิม /auth/me ซิงก์เฉพาะ permissions ลง localStorage แต่ไม่ได้ออก token ใหม่
        // พอเพิ่มสิทธิ์ข้อใหม่ เมนูจะโผล่ (หน้าเว็บอ่านจาก localStorage) แต่เซิร์ฟเวอร์ตอบ 403
        // (เซิร์ฟเวอร์อ่านจาก JWT) จนกว่าผู้ใช้จะออกจากระบบแล้วเข้าใหม่
        //
        // คงเวลาหมดอายุเดิมไว้ ไม่ต่ออายุ session ให้ยาวขึ้นทุกครั้งที่เปิดหน้า
        let refreshedToken = null;
        try {
            const remainingSec = req.user.exp ? req.user.exp - Math.floor(Date.now() / 1000) : 0;
            if (remainingSec > 0) {
                refreshedToken = jwt.sign({
                    employee_id: employee._id,
                    emp_id: employee.emp_id,
                    name: employee.name,
                    role: employee.role,
                    permissions,
                    branch_id: employee.branch_id ? employee.branch_id._id : null
                }, JWT_SECRET, { expiresIn: remainingSec });
            }
        } catch (e) {
            // ออก token ใหม่ไม่สำเร็จไม่ควรทำให้ทั้งหน้าใช้ไม่ได้ — ใช้ token เดิมต่อไป
            console.error('[AUTH] ออก token ใหม่ใน /auth/me ไม่สำเร็จ:', e.message);
        }

        res.status(200).json({
            success: true,
            token: refreshedToken,
            data: {
                id: employee._id,
                name: employee.name,
                emp_id: employee.emp_id,
                role: employee.role,
                permissions,
                branch: employee.branch_id
            }
        });
    } catch (error) {
        console.error('API Error GET /api/auth/me:', error);
        res.status(500).json({
            success: false,
            message: 'เกิดข้อผิดพลาดในการดึงข้อมูลผู้ใช้งาน'
        });
    }
});

// ==========================================
// Employee Management APIs (จัดการพนักงาน)
// ==========================================

// GET /api/employees
router.get('/employees', async (req, res) => {
    try {
        const perms = req.user.permissions || {};
        // ผู้ไม่มีสิทธิ์จัดการบุคลากร เห็นเฉพาะชื่อพนักงานในสาขาตัวเอง (ใช้เป็นตัวกรองรายงาน)
        if (!perms.manage_personnel && !perms.manage_roles) {
            const bid = getRequestedBranchId(req);
            const filter = (bid && bid !== 'ALL') ? { branch_id: bid } : {};
            const rows = await Employee.find(filter).select('name branch_id').lean();
            return res.status(200).json({ success: true, data: rows });
        }
        const employees = await Employee.find()
            .select('-password')
            .populate('branch_id', 'name')
            .sort({ createdAt: -1 })
            .lean();

        res.status(200).json({ success: true, data: employees });
    } catch (error) {
        console.error('API Error GET /api/employees:', error);
        res.status(500).json({ success: false, message: 'เกิดข้อผิดพลาดในการดึงข้อมูลพนักงาน' });
    }
});

// POST /api/employees
router.post('/employees', requirePerm('manage_personnel'), async (req, res) => {
    try {
        const { name, emp_id, password, role, branch_id, status } = req.body;
        if (!(await canAssignRole(req, role))) {
            return res.status(403).json({ success: false, message: 'คุณไม่มีสิทธิ์กำหนดตำแหน่งนี้ (ตำแหน่งนี้มีสิทธิ์สำคัญที่คุณไม่มี)' });
        }

        if (!name || !emp_id || !password) {
            return res.status(400).json({ success: false, message: 'กรุณากรอกข้อมูลให้ครบถ้วน (ชื่อ, รหัสพนักงาน, รหัสผ่าน)' });
        }

        // ตรวจสอบรหัสพนักงานซ้ำ
        const existingEmp = await Employee.findOne({ emp_id });
        if (existingEmp) {
            return res.status(400).json({ success: false, message: 'รหัสพนักงานนี้ถูกใช้งานแล้ว' });
        }

        // Hash รหัสผ่านด้วย bcrypt
        const salt = await bcrypt.genSalt(10);
        const hashedPassword = await bcrypt.hash(password, salt);

        const newEmployee = new Employee({
            name,
            emp_id,
            password: hashedPassword,
            role: role || 'พนักงานขาย',
            branch_id: branch_id || null,
            status: status || 'ปกติ'
        });

        const saved = await newEmployee.save();

        // Log employee creation
        await logActivity(req, 'CREATE', 'PERSONNEL', `เพิ่มพนักงานใหม่: ${name} (รหัสพนักงาน: ${emp_id}, บทบาท: ${role || 'พนักงานขาย'})`, emp_id, saved._id);

        const populatedEmp = await Employee.findById(saved._id).select('-password').populate('branch_id', 'name');

        console.log(`[EMPLOYEE] เพิ่มพนักงานใหม่: ${name} (${emp_id})`);

        res.status(201).json({ success: true, message: 'เพิ่มพนักงานใหม่สำเร็จ', data: populatedEmp });
    } catch (error) {
        console.error('API Error POST /api/employees:', error);
        res.status(500).json({ success: false, message: 'เกิดข้อผิดพลาดในการเพิ่มพนักงาน' });
    }
});

// PUT /api/employees/:id
router.put('/employees/:id', requirePerm('manage_personnel'), async (req, res) => {
    res.on('finish', clearAccountStatusCache); // สถานะบัญชีเปลี่ยนต้องมีผลทันที
    try {
        const { name, emp_id, password, role, branch_id, status } = req.body;

        // ทั้งตำแหน่งใหม่และตำแหน่งเดิมของคนที่ถูกแก้ ต้องอยู่ในขอบเขตสิทธิ์ของผู้แก้
        const before = await Employee.findById(req.params.id).select('role').lean();
        if (before && !(await canAssignRole(req, before.role))) {
            return res.status(403).json({ success: false, message: 'คุณไม่มีสิทธิ์แก้ไขพนักงานตำแหน่งนี้' });
        }
        if (!(await canAssignRole(req, role))) {
            return res.status(403).json({ success: false, message: 'คุณไม่มีสิทธิ์กำหนดตำแหน่งนี้ (ตำแหน่งนี้มีสิทธิ์สำคัญที่คุณไม่มี)' });
        }

        if (!name || !emp_id) {
            return res.status(400).json({ success: false, message: 'กรุณากรอกข้อมูลให้ครบถ้วน' });
        }

        // ตรวจสอบรหัสพนักงานซ้ำ (ยกเว้นตัวเอง)
        const existingEmp = await Employee.findOne({ emp_id, _id: { $ne: req.params.id } });
        if (existingEmp) {
            return res.status(400).json({ success: false, message: 'รหัสพนักงานนี้ถูกใช้งานแล้ว' });
        }

        const updateData = { name, emp_id, role: role || 'พนักงานขาย', branch_id: branch_id || null, status: status || 'ปกติ' };

        // ถ้ามีการส่งรหัสผ่านใหม่มา → Hash ใหม่
        if (password && password.trim() !== '') {
            const salt = await bcrypt.genSalt(10);
            updateData.password = await bcrypt.hash(password, salt);
        }

        const updated = await Employee.findByIdAndUpdate(req.params.id, updateData, { returnDocument: 'after' })
            .select('-password')
            .populate('branch_id', 'name');

        if (!updated) return res.status(404).json({ success: false, message: 'ไม่พบพนักงานที่ระบุ' });

        // Log employee update
        await logActivity(req, 'UPDATE', 'PERSONNEL', `แก้ไขข้อมูลพนักงาน: ${name} (รหัสพนักงาน: ${emp_id}, บทบาท: ${role || 'พนักงานขาย'})`, emp_id, updated._id);

        console.log(`[EMPLOYEE] แก้ไขข้อมูลพนักงาน: ${name} (${emp_id})`);

        res.status(200).json({ success: true, message: 'แก้ไขข้อมูลพนักงานสำเร็จ', data: updated });
    } catch (error) {
        console.error('API Error PUT /api/employees:', error);
        res.status(500).json({ success: false, message: 'เกิดข้อผิดพลาดในการแก้ไขข้อมูลพนักงาน' });
    }
});

// DELETE /api/employees/:id
router.delete('/employees/:id', requirePerm('manage_personnel'), async (req, res) => {
    res.on('finish', clearAccountStatusCache);
    try {
        const deleted = await Employee.findByIdAndDelete(req.params.id);
        if (!deleted) return res.status(404).json({ success: false, message: 'ไม่พบพนักงานที่ระบุ' });

        // Log employee deletion
        await logActivity(req, 'DELETE', 'PERSONNEL', `ลบพนักงานออกจากระบบ: ${deleted.name} (รหัสพนักงาน: ${deleted.emp_id})`, deleted.emp_id, deleted._id);

        console.log(`[EMPLOYEE] ลบพนักงาน: ${deleted.name} (${deleted.emp_id})`);

        res.status(200).json({ success: true, message: 'ลบพนักงานสำเร็จ' });
    } catch (error) {
        console.error('API Error DELETE /api/employees:', error);
        res.status(500).json({ success: false, message: 'เกิดข้อผิดพลาดในการลบพนักงาน' });
    }
});

// ==========================================
// Branch Management APIs
// ==========================================

// GET /api/branches
router.get('/branches', async (req, res) => {
    try {
        const branches = await Branch.find().sort({ createdAt: -1 }).lean();
        res.status(200).json({ success: true, data: branches });
    } catch (error) {
        console.error('API Error GET /api/branches:', error);
        res.status(500).json({ success: false, message: 'เกิดข้อผิดพลาดในการดึงข้อมูลสาขา' });
    }
});

// ชื่อสาขาที่ใช้เทียบว่าซ้ำ: ไม่สนช่องว่างเกินและตัวพิมพ์เล็ก/ใหญ่
const branchNameKey = (name) => String(name || '').normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase();

const isBranchNameTaken = async (name, excludeId) => {
    const key = branchNameKey(name);
    const branches = await Branch.find({}, 'name').lean();
    return branches.some(b => String(b._id) !== String(excludeId || '') && branchNameKey(b.name) === key);
};

// ต่อคิวการบันทึกสาขาทีละรายการ กันกดบันทึกรัว ๆ แล้วผ่านการตรวจชื่อซ้ำพร้อมกัน
let branchWriteQueue = Promise.resolve();
const withBranchWriteLock = (task) => {
    const run = branchWriteQueue.then(task);
    branchWriteQueue = run.catch(() => {});
    return run;
};

// เป้าหมายยอดขายต่อเดือน: ไม่ส่งมา/ว่าง = ไม่แก้ค่าเดิม (undefined) · ต้องเป็นเลข ≥ 0 ไม่เช่นนั้นคืน NaN
const parseBranchTarget = (v) => {
    if (v === undefined || v === null || v === '') return undefined;
    const n = Number(v);
    return Number.isFinite(n) && n >= 0 ? Math.round(n) : NaN;
};

// POST /api/branches
router.post('/branches', requirePerm('manage_branches'), async (req, res) => {
    try {
        const { address, phone } = req.body;
        const name = String(req.body.name || '').trim();
        if (!name) return res.status(400).json({ success: false, message: 'กรุณาระบุชื่อสาขา' });
        const target = parseBranchTarget(req.body.monthly_target);               // เป้ายอดขาย (บาท) — เสริม
        const targetUnits = parseBranchTarget(req.body.monthly_target_units);    // เป้าจำนวนเครื่อง — หลัก
        if (Number.isNaN(target) || Number.isNaN(targetUnits)) return res.status(400).json({ success: false, message: 'เป้าหมายต้องเป็นตัวเลขตั้งแต่ 0 ขึ้นไป' });

        const savedBranch = await withBranchWriteLock(async () => {
            if (await isBranchNameTaken(name)) return null;
            return new Branch({ name, address, phone,
                ...(target !== undefined ? { monthly_target: target } : {}),
                ...(targetUnits !== undefined ? { monthly_target_units: targetUnits } : {}) }).save();
        });
        if (!savedBranch) return res.status(400).json({ success: false, message: `มีสาขาชื่อ "${name}" อยู่แล้ว กรุณาใช้ชื่ออื่น` });

        mdCache.invalidate();
        await logActivity(req, 'CREATE', 'BRANCH', `เพิ่มสาขาใหม่ ${savedBranch.name}`, null, savedBranch._id);
        res.status(201).json({ success: true, message: 'เพิ่มสาขาใหม่สำเร็จ', data: savedBranch });
    } catch (error) {
        console.error('API Error POST /api/branches:', error);
        res.status(500).json({ success: false, message: 'เกิดข้อผิดพลาดในการเพิ่มสาขา' });
    }
});

// PUT /api/branches/:id
router.put('/branches/:id', requirePerm('manage_branches'), async (req, res) => {
    try {
        const { address, phone } = req.body;
        const name = String(req.body.name || '').trim();
        if (!name) return res.status(400).json({ success: false, message: 'กรุณาระบุชื่อสาขา' });
        const target = parseBranchTarget(req.body.monthly_target);               // เป้ายอดขาย (บาท) — เสริม
        const targetUnits = parseBranchTarget(req.body.monthly_target_units);    // เป้าจำนวนเครื่อง — หลัก
        if (Number.isNaN(target) || Number.isNaN(targetUnits)) return res.status(400).json({ success: false, message: 'เป้าหมายต้องเป็นตัวเลขตั้งแต่ 0 ขึ้นไป' });

        let duplicated = false;
        const updatedBranch = await withBranchWriteLock(async () => {
            const current = await Branch.findById(req.params.id, 'name').lean();
            if (!current) return null;
            // ตรวจเฉพาะตอนเปลี่ยนชื่อ สาขาที่ชื่อซ้ำค้างอยู่เดิมยังแก้ที่อยู่/เบอร์โทรได้
            if (branchNameKey(current.name) !== branchNameKey(name) && await isBranchNameTaken(name, req.params.id)) {
                duplicated = true;
                return null;
            }
            return Branch.findByIdAndUpdate(
                req.params.id,
                { name, address, phone,
                    ...(target !== undefined ? { monthly_target: target } : {}),
                    ...(targetUnits !== undefined ? { monthly_target_units: targetUnits } : {}) },
                { returnDocument: 'after' }
            );
        });

        if (duplicated) return res.status(400).json({ success: false, message: `มีสาขาชื่อ "${name}" อยู่แล้ว กรุณาใช้ชื่ออื่น` });
        if (!updatedBranch) return res.status(404).json({ success: false, message: 'ไม่พบสาขาที่ระบุ' });

        mdCache.invalidate();
        await logActivity(req, 'UPDATE', 'BRANCH', `แก้ไขข้อมูลสาขา ${updatedBranch.name}`, null, updatedBranch._id, { name, address, phone, monthly_target: target, monthly_target_units: targetUnits });
        res.status(200).json({ success: true, message: 'แก้ไขข้อมูลสาขาสำเร็จ', data: updatedBranch });
    } catch (error) {
        console.error('API Error PUT /api/branches:', error);
        res.status(500).json({ success: false, message: 'เกิดข้อผิดพลาดในการแก้ไขสาขา' });
    }
});

// DELETE /api/branches/:id
router.delete('/branches/:id', requirePerm('manage_branches'), async (req, res) => {
    try {
        const deletedBranch = await Branch.findByIdAndDelete(req.params.id);
        if (!deletedBranch) return res.status(404).json({ success: false, message: 'ไม่พบสาขาที่ระบุ' });

        mdCache.invalidate();
        await logActivity(req, 'DELETE', 'BRANCH', `ลบสาขา ${deletedBranch.name}`, null, deletedBranch._id);
        res.status(200).json({ success: true, message: 'ลบสาขาสำเร็จ' });
    } catch (error) {
        console.error('API Error DELETE /api/branches:', error);
        res.status(500).json({ success: false, message: 'เกิดข้อผิดพลาดในการลบสาขา' });
    }
});

// ==========================================
// Master Data Management APIs
// ==========================================

// แปลงเปอร์เซ็นค่าคอมรายประเภทสินค้าที่หน้าจัดการไฟแนนซ์ส่งมา ให้อยู่ในรูปที่บันทึกลง FinanceCompany ได้
// รับได้ทั้ง [{ type_id, rate }] และ object แบบ { "<type_id>": rate }
// ประเภทที่ส่ง rate มาเป็นค่าว่าง = ไม่ตั้งเรตเฉพาะ จึงถูกตัดทิ้งเพื่อให้ตกไปใช้ commission_rate เริ่มต้นของเจ้านั้น
const normalizeCommissionRates = async (input) => {
    const raw = Array.isArray(input)
        ? input
        : Object.keys(input || {}).map(k => ({ type_id: k, rate: input[k] }));

    const { maps } = await mdCache.get();
    const seen = new Set();
    const rates = [];

    for (const row of raw) {
        if (!row || row.type_id === undefined || row.type_id === null) continue;
        if (row.rate === '' || row.rate === null || row.rate === undefined) continue;

        const typeId = String(row.type_id);
        if (!mongoose.Types.ObjectId.isValid(typeId) || !maps.productTypes.has(typeId)) {
            return { error: 'ไม่พบประเภทสินค้าที่ระบุในเปอร์เซ็นค่าคอมรายประเภท' };
        }

        const rate = Number(row.rate);
        if (!Number.isFinite(rate) || rate < 0 || rate > 100) {
            return { error: `เปอร์เซ็นค่าคอมของ "${maps.productTypes.get(typeId).name}" ต้องอยู่ระหว่าง 0 - 100` };
        }

        if (seen.has(typeId)) continue; // ประเภทซ้ำ ยึดแถวแรก
        seen.add(typeId);
        rates.push({ type_id: typeId, rate });
    }

    return { rates };
};

// ชื่อข้อมูลหลักที่แสดงใน log
const MASTER_LABELS = {
    producttype: 'ประเภทสินค้า', productunit: 'หน่วยนับ', productcolor: 'สี', productcapacity: 'ความจุ',
    productcondition: 'สภาพสินค้า', productname: 'ชื่อสินค้า', supplier: 'ผู้จัดจำหน่าย', financecompany: 'บริษัทไฟแนนซ์'
};

// 4. POST /api/master/:collection
// หน้าที่: เพิ่มข้อมูล Master Data ใหม่
router.post('/master/:collection', requireMasterWrite, async (req, res) => {
    try {
        const collection = req.params.collection.toLowerCase();
        const { name, code, type_id, color_code, credit_limit, commission_rate, commission_rates } = req.body;

        if (!name) {
            return res.status(400).json({ success: false, message: 'กรุณาระบุชื่อ' });
        }

        let Model;
        switch (collection) {
            case 'producttype': Model = ProductType; break;
            case 'productunit': Model = ProductUnit; break;
            case 'productcolor': Model = ProductColor; break;
            case 'productcapacity': Model = ProductCapacity; break;
            case 'productcondition': Model = ProductCondition; break;
            case 'productname': Model = ProductName; break;
            case 'supplier': Model = Supplier; break;
            case 'financecompany': Model = FinanceCompany; break;
            default:
                return res.status(400).json({ success: false, message: 'ไม่พบประเภทข้อมูลที่ระบุ' });
        }

        console.log(`[MASTER] กำลังเพิ่มข้อมูลใหม่ใน ${collection}: "${name}"`);
        const payload = { name };
        if (collection === 'productname' && code !== undefined) {
            payload.code = code;
        }
        if (collection === 'productname' && type_id !== undefined) {
            const t = await resolveProductNameTypeId(type_id);
            if (t.error) return res.status(400).json({ success: false, message: t.error });
            payload.type_id = t.value;
        }
        if (collection === 'productcolor' && color_code !== undefined) {
            const c = normalizeColorCode(color_code);
            if (c.error) return res.status(400).json({ success: false, message: c.error });
            payload.color_code = c.value;
        }
        if (collection === 'supplier') {
            // วงเงินบังคับสำหรับผู้จัดจำหน่ายที่เพิ่มใหม่
            const l = parseCreditLimit(credit_limit);
            if (l.error) return res.status(400).json({ success: false, message: l.error });
            payload.credit_limit = l.value;
            const c = await checkSupplierCode(code);
            if (c.error) return res.status(400).json({ success: false, message: c.error });
            payload.code = c.value;
        }
        if (collection === 'financecompany' && commission_rate !== undefined) {
            const rate = Number(commission_rate);
            if (!Number.isFinite(rate) || rate < 0 || rate > 100) {
                return res.status(400).json({ success: false, message: 'เปอร์เซ็นค่าคอมต้องอยู่ระหว่าง 0 - 100' });
            }
            payload.commission_rate = rate;
        }
        if (collection === 'financecompany' && commission_rates !== undefined) {
            const normalized = await normalizeCommissionRates(commission_rates);
            if (normalized.error) {
                return res.status(400).json({ success: false, message: normalized.error });
            }
            payload.commission_rates = normalized.rates;
        }
        const newItem = new Model(payload);
        const savedItem = await newItem.save();

        mdCache.invalidate();
        console.log(`[MASTER] เพิ่มข้อมูลสำเร็จ: ${collection} -> ${name} (ID: ${savedItem._id})`);
        await logActivity(req, 'CREATE', 'MASTER', `เพิ่ม${MASTER_LABELS[collection] || collection} "${savedItem.name}"`, null, savedItem._id, { collection });
        res.status(201).json({
            success: true,
            message: 'เพิ่มข้อมูลสำเร็จ',
            data: savedItem
        });
    } catch (error) {
        console.error(`API Error POST /api/master/${req.params.collection}:`, error);

        // Handle duplicate key error
        if (error.code === 11000) {
            if (req.params.collection.toLowerCase() === 'supplier') return res.status(400).json({ success: false, message: 'รหัสผู้จัดจำหน่ายนี้ถูกใช้แล้ว' });
            return res.status(400).json({ success: false, message: 'ข้อมูลนี้มีอยู่ในระบบแล้ว' });
        }

        res.status(500).json({ success: false, message: 'เกิดข้อผิดพลาดในการเพิ่มข้อมูล: ' + error.message });
    }
});

// ตรวจ type_id ของชื่อสินค้า: ค่าว่าง/null = ยังไม่ระบุประเภท, นอกนั้นต้องเป็น ProductType ที่มีอยู่จริง
const resolveProductNameTypeId = async (raw) => {
    if (raw === null || raw === '') return { value: null };
    if (!mongoose.Types.ObjectId.isValid(raw)) return { error: 'ประเภทสินค้าไม่ถูกต้อง' };
    const exists = await ProductType.exists({ _id: raw });
    return exists ? { value: raw } : { error: 'ไม่พบประเภทสินค้าที่ระบุ' };
};

// รหัสสี: ว่าง = ไม่กำหนด (ใช้สีเดาจากชื่อ), นอกนั้นต้องเป็น #RGB หรือ #RRGGBB (เก็บเป็นตัวพิมพ์ใหญ่ 6 หลัก)
const normalizeColorCode = (raw) => {
    const v = String(raw == null ? '' : raw).trim();
    if (!v) return { value: '' };
    const m = /^#?([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.exec(v);
    if (!m) return { error: 'รหัสสีไม่ถูกต้อง ต้องเป็น hex เช่น #FF3B30' };
    let h = m[1].toUpperCase();
    if (h.length === 3) h = h.split('').map(ch => ch + ch).join('');
    return { value: '#' + h };
};

// วงเงินผู้จัดจำหน่าย: ต้องเป็นตัวเลขมากกว่า 0
// ตรวจรหัสผู้จัดจำหน่าย: ว่างได้ / ถ้ากรอกต้องไม่ซ้ำกับรายอื่น (ไม่สนตัวพิมพ์เล็ก-ใหญ่) — excludeId = รายที่กำลังแก้
const checkSupplierCode = async (raw, excludeId) => {
    const value = String(raw == null ? '' : raw).trim();
    if (!value) return { value: '' };
    if (value.length > 30) return { error: 'รหัสผู้จัดจำหน่ายยาวได้ไม่เกิน 30 ตัวอักษร' };
    const others = await Supplier.find({ code: { $nin: ['', null] } }).select('_id code name').lean();
    const dup = others.find(s => String(s._id) !== String(excludeId || '') && String(s.code).trim().toUpperCase() === value.toUpperCase());
    if (dup) return { error: `รหัส "${value}" ถูกใช้แล้วกับ ${dup.name}` };
    return { value };
};

const parseCreditLimit = (raw) => {
    if (raw === undefined || raw === null || String(raw).trim() === '') {
        return { error: 'กรุณาระบุวงเงินของผู้จัดจำหน่าย' };
    }
    const n = Number(raw);
    if (!Number.isFinite(n) || n <= 0) return { error: 'วงเงินต้องเป็นตัวเลขมากกว่า 0' };
    return { value: Math.round(n * 100) / 100 };
};

// วงเงินที่ใช้ไปของผู้จัดจำหน่าย = ยอด "ค้างจ่าย" ของ PO ที่ไม่ถูกยกเลิก (ราคาสั่งซื้อรวม - จ่ายแล้ว - ส่วนลด)
// สร้าง PO แล้วยังไม่จ่าย → วงเงินที่ใช้ไปเพิ่มทันที, กดชำระ → ลดลงตามยอดที่จ่าย (ส่วนลดตัดยอดค้างเช่นกัน)
const getSupplierCreditUsage = async (supplierNames) => {
    const match = { status: { $ne: 'ยกเลิก' } };
    if (supplierNames) match.supplier_name = { $in: supplierNames };
    const rows = await PurchaseOrder.aggregate([
        { $match: match },
        { $addFields: {
            _total: { $reduce: {
                input: { $ifNull: ['$items', []] },
                initialValue: 0,
                in: { $add: ['$$value', { $multiply: [{ $ifNull: ['$$this.cost_price', 0] }, { $ifNull: ['$$this.ordered_qty', 0] }] }] }
            } }
        } },
        { $addFields: {
            _outstanding: { $cond: [
                { $eq: ['$payment_status', 'ชำระเงินแล้ว'] },
                0,
                { $max: [0, { $subtract: ['$_total', { $add: [{ $ifNull: ['$paid_amount', 0] }, { $ifNull: ['$discount', 0] }] }] }] }
            ] }
        } },
        { $group: { _id: '$supplier_name', used: { $sum: '$_outstanding' }, bill_count: { $sum: 1 }, total_ordered: { $sum: '$_total' } } }
    ]);
    // total_ordered = ยอดสั่งซื้อสะสม (ราคาทุนรวมก่อนหักส่วนลด ไม่นับใบที่ยกเลิก), bill_count = จำนวนครั้งที่สั่ง
    const data = {};
    rows.forEach(r => { if (r._id) data[r._id] = { used: Math.max(0, r.used), bill_count: r.bill_count, total_ordered: r.total_ordered || 0 }; });
    return data;
};

// GET /api/suppliers/credit-usage — รวมทุกรายในรอบเดียวด้วย aggregate ไม่วนยิงทีละราย
router.get('/suppliers/credit-usage', requirePerm('manage_settings', 'manage_po', 'pay_po', 'receive_po', 'view_po_dashboard', 'verify_orders', 'approve_import', 'manage_finance'), async (req, res) => {
    try {
        res.status(200).json({ success: true, data: await getSupplierCreditUsage() });
    } catch (error) {
        console.error('API Error GET /api/suppliers/credit-usage:', error);
        res.status(500).json({ success: false, message: 'เกิดข้อผิดพลาดในการคำนวณวงเงินที่ใช้ไป' });
    }
});

// 5. DELETE /api/master/:collection/:id
// หน้าที่: ลบข้อมูล Master Data
router.delete('/master/:collection/:id', requireMasterWrite, async (req, res) => {
    try {
        const collection = req.params.collection.toLowerCase();
        const id = req.params.id;

        let Model;
        switch (collection) {
            case 'producttype': Model = ProductType; break;
            case 'productunit': Model = ProductUnit; break;
            case 'productcolor': Model = ProductColor; break;
            case 'productcapacity': Model = ProductCapacity; break;
            case 'productcondition': Model = ProductCondition; break;
            case 'productname': Model = ProductName; break;
            case 'supplier': Model = Supplier; break;
            case 'financecompany': Model = FinanceCompany; break;
            default:
                return res.status(400).json({ success: false, message: 'ไม่พบประเภทข้อมูลที่ระบุ' });
        }

        const deletedItem = await Model.findByIdAndDelete(id);

        if (!deletedItem) {
            return res.status(404).json({ success: false, message: 'ไม่พบข้อมูลที่ต้องการลบ' });
        }

        mdCache.invalidate();
        queueTxnAcctRebuild(collection);
        await logActivity(req, 'DELETE', 'MASTER', `ลบ${MASTER_LABELS[collection] || collection} "${deletedItem.name}"`, null, deletedItem._id, { collection });
        res.status(200).json({
            success: true,
            message: 'ลบข้อมูลสำเร็จ'
        });
    } catch (error) {
        console.error(`API Error DELETE /api/master/${req.params.collection}:`, error);
        res.status(500).json({ success: false, message: 'เกิดข้อผิดพลาดในการลบข้อมูล' });
    }
});

// 6. PUT /api/master/:collection/:id
// หน้าที่: แก้ไขข้อมูล Master Data
router.put('/master/:collection/:id', requireMasterWrite, async (req, res) => {
    try {
        const collection = req.params.collection.toLowerCase();
        const id = req.params.id;
        const { name, code, type_id, color_code, credit_limit, commission_rate, commission_rates } = req.body;

        if (!name) {
            return res.status(400).json({ success: false, message: 'กรุณาระบุชื่อ' });
        }

        let Model;
        switch (collection) {
            case 'producttype': Model = ProductType; break;
            case 'productunit': Model = ProductUnit; break;
            case 'productcolor': Model = ProductColor; break;
            case 'productcapacity': Model = ProductCapacity; break;
            case 'productcondition': Model = ProductCondition; break;
            case 'productname': Model = ProductName; break;
            case 'supplier': Model = Supplier; break;
            case 'financecompany': Model = FinanceCompany; break;
            default:
                return res.status(400).json({ success: false, message: 'ไม่พบประเภทข้อมูลที่ระบุ' });
        }

        const updateFields = { name };
        if (collection === 'productname') {
            updateFields.code = code || '';
            // ไม่ส่ง type_id มา = คงประเภทเดิมไว้ (หน้าแก้ชื่อ/รหัสไม่ต้องรู้เรื่องประเภท)
            if (type_id !== undefined) {
                const t = await resolveProductNameTypeId(type_id);
                if (t.error) return res.status(400).json({ success: false, message: t.error });
                updateFields.type_id = t.value;
            }
        }
        if (collection === 'productcolor' && color_code !== undefined) {
            const c = normalizeColorCode(color_code);
            if (c.error) return res.status(400).json({ success: false, message: c.error });
            updateFields.color_code = c.value;
        }
        // ไม่ส่ง credit_limit มา = คงวงเงินเดิม; ส่งมาแล้วต้องถูกต้องเสมอ (ห้ามล้างเป็นว่าง)
        if (collection === 'supplier' && credit_limit !== undefined) {
            const l = parseCreditLimit(credit_limit);
            if (l.error) return res.status(400).json({ success: false, message: l.error });
            updateFields.credit_limit = l.value;
        }
        // ไม่ส่ง code มา = คงรหัสเดิม
        if (collection === 'supplier' && code !== undefined) {
            const c = await checkSupplierCode(code, id);
            if (c.error) return res.status(400).json({ success: false, message: c.error });
            updateFields.code = c.value;
        }
        if (collection === 'financecompany' && commission_rate !== undefined) {
            const rate = Number(commission_rate);
            if (!Number.isFinite(rate) || rate < 0 || rate > 100) {
                return res.status(400).json({ success: false, message: 'เปอร์เซ็นค่าคอมต้องอยู่ระหว่าง 0 - 100' });
            }
            updateFields.commission_rate = rate;
        }
        if (collection === 'financecompany' && commission_rates !== undefined) {
            const normalized = await normalizeCommissionRates(commission_rates);
            if (normalized.error) {
                return res.status(400).json({ success: false, message: normalized.error });
            }
            updateFields.commission_rates = normalized.rates;
        }

        // ผู้จัดจำหน่ายถูกอ้างจาก PO ด้วยชื่อ — ต้องรู้ชื่อเดิมเพื่อย้ายชื่อใน PO ตามเมื่อเปลี่ยนชื่อ (วงเงินที่ใช้ไปจะไม่หลุด)
        const oldSupplier = collection === 'supplier' ? await Supplier.findById(id).select('name').lean() : null;

        const updatedItem = await Model.findByIdAndUpdate(id, updateFields, { returnDocument: 'after' });

        if (!updatedItem) {
            return res.status(404).json({ success: false, message: 'ไม่พบข้อมูลที่ต้องการแก้ไข' });
        }

        if (oldSupplier && oldSupplier.name && oldSupplier.name !== updatedItem.name) {
            await PurchaseOrder.updateMany({ supplier_name: oldSupplier.name }, { $set: { supplier_name: updatedItem.name } });
        }

        mdCache.invalidate();
        queueTxnAcctRebuild(collection);
        await logActivity(req, 'UPDATE', 'MASTER', `แก้ไข${MASTER_LABELS[collection] || collection} "${updatedItem.name}"`, null, updatedItem._id, { collection, fields: Object.keys(updateFields), old_name: oldSupplier ? oldSupplier.name : undefined });
        res.status(200).json({
            success: true,
            message: 'แก้ไขข้อมูลสำเร็จ',
            data: updatedItem
        });
    } catch (error) {
        console.error(`API Error PUT /api/master/${req.params.collection}:`, error);
        if (error.code === 11000 && req.params.collection.toLowerCase() === 'supplier') {
            return res.status(400).json({ success: false, message: 'รหัสผู้จัดจำหน่ายนี้ถูกใช้แล้ว' });
        }
        res.status(500).json({ success: false, message: 'เกิดข้อผิดพลาดในการแก้ไขข้อมูล' });
    }
});

// PUT /api/suppliers/:id/claim-type — กำหนดกรณีเคลมของผู้จัดจำหน่าย (goods | cash | discount | null = ถอดออก)
// 1 ราย = 1 กรณี: เก็บเป็นฟิลด์เดียวบน Supplier การย้ายกรณีจึงเขียนทับของเดิมเสมอ
const CLAIM_TYPE_LABELS = { goods: 'ได้รับสินค้า', cash: 'ได้รับเงินสด', discount: 'ได้รับส่วนลด' };
router.put('/suppliers/:id/claim-type', async (req, res) => {
    try {
        if (!req.user || !req.user.permissions || !req.user.permissions.manage_settings) {
            return res.status(403).json({ success: false, message: 'คุณไม่มีสิทธิ์ตั้งค่าระบบ' });
        }
        const claimType = req.body.claim_type || null;
        if (claimType !== null && !CLAIM_TYPE_LABELS[claimType]) {
            return res.status(400).json({ success: false, message: 'กรณีเคลมไม่ถูกต้อง' });
        }
        const supplier = await Supplier.findByIdAndUpdate(req.params.id, { claim_type: claimType }, { returnDocument: 'after' });
        if (!supplier) return res.status(404).json({ success: false, message: 'ไม่พบผู้จัดจำหน่าย' });

        mdCache.invalidate();
        await logActivity(req, 'UPDATE', 'SETTINGS',
            claimType ? `กำหนดเคลมสินค้าผู้จัดจำหน่าย ${supplier.name}: ${CLAIM_TYPE_LABELS[claimType]}` : `ถอดผู้จัดจำหน่าย ${supplier.name} ออกจากกรณีเคลมสินค้า`,
            null, supplier._id);
        res.status(200).json({ success: true, message: 'บันทึกสำเร็จ', data: supplier });
    } catch (error) {
        console.error('API Error PUT /api/suppliers/:id/claim-type:', error);
        res.status(500).json({ success: false, message: 'เกิดข้อผิดพลาดในการบันทึก' });
    }
});

// ==========================================
// Transaction / POS APIs (รายการขาย)
// ==========================================

// ==========================================
// Transfer APIs (โอนย้ายสินค้าระหว่างสาขา)
// ==========================================

// GET /api/transfers
// หน้าที่: ดึงรายการโอนย้ายที่เกี่ยวข้องกับสาขาของผู้ใช้งาน (ต้นทาง/ปลายทาง)
router.get('/transfers', async (req, res) => {
    try {
        const branchId = req.user && req.user.branch_id ? req.user.branch_id : null;
        if (!branchId) {
            return res.status(400).json({ success: false, message: 'ไม่พบข้อมูลสาขาของผู้ใช้งาน' });
        }

        const transfers = await Transfer.find({
            $or: [
                { from_branch: branchId },
                { to_branch: branchId }
            ]
        })
            .populate('from_branch', 'name address')
            .populate('to_branch', 'name')
            .populate('created_by', 'name emp_id')
            .populate('received_by', 'name emp_id')
            .sort({ createdAt: -1 })
            .lean();

        res.status(200).json({
            success: true,
            message: 'ดึงข้อมูลรายการโอนย้ายสำเร็จ',
            data: transfers
        });
    } catch (error) {
        console.error('เกิดข้อผิดพลาดในการดึงรายการโอนย้าย:', error);
        res.status(500).json({ success: false, message: 'เกิดข้อผิดพลาดในการดึงข้อมูลรายการโอนย้าย' });
    }
});

// GET /api/transfers/pending-count
// หน้าที่: ดึงจำนวนรายการโอนย้ายที่รอรับเข้าของสาขาปัจจุบัน
router.get('/transfers/pending-count', async (req, res) => {
    try {
        const branchId = req.user && req.user.branch_id ? req.user.branch_id : null;
        if (!branchId) {
            return res.status(200).json({ success: true, data: { count: 0, pendingTransfers: [] } });
        }

        const pendingTransfers = await Transfer.find({
            to_branch: branchId,
            status: 'รอดำเนินการ'
        }).populate('from_branch', 'name').sort({ created_at: -1 }).lean();

        const count = pendingTransfers.length;

        res.status(200).json({
            success: true,
            data: {
                count: count,
                pendingTransfers: pendingTransfers.map(t => ({
                    _id: t._id,
                    from_branch_name: t.from_branch ? t.from_branch.name : 'ไม่ทราบสาขา',
                    item_count: t.items.reduce((sum, item) => sum + (item.quantity || 1), 0),
                    created_at: t.created_at
                }))
            }
        });
    } catch (error) {
        console.error('เกิดข้อผิดพลาดในการดึงข้อมูลรอรับเข้า:', error);
        res.status(500).json({ success: false, message: 'เกิดข้อผิดพลาดในการดึงข้อมูลรอรับเข้า' });
    }
});

// GET /api/transfers/:id
// หน้าที่: ดึงรายการโอนย้ายรายการเดียว (สำหรับพิมพ์เอกสาร)
router.get('/transfers/:id', async (req, res) => {
    try {
        const transfer = await Transfer.findById(req.params.id)
            .populate('from_branch', 'name address')
            .populate('to_branch', 'name')
            .populate('created_by', 'name emp_id')
            .populate('received_by', 'name emp_id')
            .lean();

        if (!transfer) {
            return res.status(404).json({ success: false, message: 'ไม่พบรายการโอนย้ายที่ระบุ' });
        }

        if (!isOwnBranchOrAdmin(req, transfer.from_branch, transfer.to_branch)) {
            return res.status(403).json(OTHER_BRANCH_DENIED);
        }

        // ใช้ตรงๆ ได้เลยเพราะ .lean() คืน plain object มาแล้ว
        const transferObj = transfer;

        // สี/ความจุ/สภาพ/หน่วย/ชนิดโมเดล จากข้อมูลสินค้า (ใบโอนเก็บแค่ชื่อ รหัส IMEI จำนวน) — ค้นทุกรายการด้วย query เดียว ชื่อ master data จากแคช
        if (transferObj.items && transferObj.items.length > 0) {
            const codes = [...new Set(transferObj.items.map(it => it.product_code).filter(Boolean))];
            const prods = codes.length ? await Product.find({ product_code: { $in: codes } })
                .select('product_code color_id capacity_id condition_id unit_id model_origin').lean() : [];
            hydrateProducts(prods, await mdCache.get(), { withStockBranches: false });
            const byCode = new Map();
            prods.forEach(p => { if (!byCode.has(p.product_code)) byCode.set(p.product_code, p); });
            transferObj.items.forEach(item => {
                const product = byCode.get(item.product_code);
                if (!product) return;
                if (!item.color) item.color = product.color_id?.name || '';
                if (!item.capacity) item.capacity = product.capacity_id?.name || '';
                if (!item.condition) item.condition = product.condition_id?.name || '';
                if (!item.unit) item.unit = product.unit_id?.name || 'ชิ้น';
                item.model_origin = product.model_origin || '';
            });
        }

        res.status(200).json({
            success: true,
            message: 'ดึงข้อมูลรายการโอนย้ายสำเร็จ',
            data: transferObj
        });
    } catch (error) {
        console.error('เกิดข้อผิดพลาดในการดึงรายการโอนย้าย:', error);
        res.status(500).json({ success: false, message: 'เกิดข้อผิดพลาดในการดึงข้อมูลรายการโอนย้าย' });
    }
});

// POST /api/transfers
// หน้าที่: สร้างรายการโอนย้าย และตัดสต็อกจากสาขาต้นทาง
router.post('/transfers', async (req, res) => {
    try {
        if (!req.user.permissions.manage_transfers) {
            return res.status(403).json({ success: false, message: 'ไม่มีสิทธิ์ในการสร้างรายการโอนย้ายสินค้า' });
        }
        const { to_branch, items } = req.body;
        const note = String(req.body.note || '').trim();
        if (note.length > 500) {
            return res.status(400).json({ success: false, message: 'หมายเหตุต้องไม่เกิน 500 ตัวอักษร' });
        }

        // สาขาต้นทางยึดตามสาขาของผู้ใช้ที่ล็อกอินเสมอ (ไม่รับค่าจาก client)
        const fromBranch = req.user && req.user.branch_id ? req.user.branch_id : null;
        if (!fromBranch) return res.status(400).json({ success: false, message: 'ไม่พบข้อมูลสาขาต้นทางของผู้ใช้งาน' });
        if (!to_branch) return res.status(400).json({ success: false, message: 'กรุณาเลือกสาขาปลายทาง' });
        if (!items || !Array.isArray(items) || items.length === 0) {
            return res.status(400).json({ success: false, message: 'กรุณาเพิ่มสินค้าอย่างน้อย 1 รายการเพื่อทำการโอนย้าย' });
        }

        if (!mongoose.Types.ObjectId.isValid(to_branch)) {
            return res.status(400).json({ success: false, message: 'สาขาปลายทางไม่ถูกต้อง' });
        }
        if (to_branch.toString() === fromBranch.toString()) {
            return res.status(400).json({ success: false, message: 'ไม่สามารถโอนย้ายไปสาขาเดียวกันได้' });
        }

        // สร้างเลขที่โอน: TRF-วันที่-สุ่ม
        const now = new Date();
        const dateStr = now.toISOString().slice(0, 10).replace(/-/g, '');
        const randomStr = Math.random().toString(36).substring(2, 7).toUpperCase();
        const transfer_number = `TRF-${dateStr}-${randomStr}`;

        const normalizedItems = items.map(it => ({
            product_name: (it.product_name || '').toString(),
            product_code: (it.product_code || '').toString(),
            imeis: Array.isArray(it.imeis) ? it.imeis.map(x => x.toString().trim()).filter(Boolean) : [],
            // ไม่ส่งจำนวนมา = 1 แต่ถ้าส่งมาต้องเป็นตัวเลขจริง (0 / ตัวหนังสือ ไม่ถูกแปลงเป็น 1 เงียบๆ)
            quantity: (it.quantity === undefined || it.quantity === null || it.quantity === '') ? 1 : Number(it.quantity),
            unit: (it.unit || 'ชิ้น').toString(),
            color: (it.color || '').toString(),
            capacity: (it.capacity || '').toString(),
            condition: (it.condition || '').toString()
        }));

        // ตรวจทุกรายการก่อนแตะสต็อก
        for (const item of normalizedItems) {
            if (!item.product_code) {
                return res.status(400).json({ success: false, message: 'พบรายการที่ไม่มีรหัสสินค้า' });
            }
            if (!isPositiveIntQty(item.quantity) || item.quantity > MAX_QTY) {
                return res.status(400).json({ success: false, message: `จำนวนโอนของ ${item.product_name || item.product_code} ต้องเป็นจำนวนเต็มตั้งแต่ 1 ขึ้นไป` });
            }
        }

        // ตัดสต็อกจากสาขาต้นทางแบบ atomic — ผิดพลาดกลางทางต้องคืนทุกรายการที่ตัดไปแล้ว
        const applied = [];
        const rollback = async () => {
            for (const a of applied.splice(0)) {
                await restoreBranchStock(a.productId, fromBranch, a.opts)
                    .catch(err => console.error('[โอนย้ายสินค้า] คืนสต็อกไม่สำเร็จ:', err));
            }
            await Movement.deleteMany({ reference_no: transfer_number })
                .catch(err => console.error('[โอนย้ายสินค้า] ลบ movement ไม่สำเร็จ:', err));
        };
        const fail = async (status, message) => {
            await rollback();
            return res.status(status).json({ success: false, message });
        };

        let saved;
        try {
            for (const item of normalizedItems) {
                const product = await Product.findOne({ product_code: item.product_code }).lean();
                if (!product) return await fail(404, `ไม่พบสินค้าในสาขาต้นทาง: ${item.product_name || item.product_code}`);

                const fromBal = (product.stock_balances || []).find(b => String(b.branch_id) === String(fromBranch));
                const hasImeisInStock = !!(fromBal && Array.isArray(fromBal.imeis) && fromBal.imeis.length > 0);
                if (hasImeisInStock) {
                    // โอนแบบระบุ IMEI
                    if (!item.imeis || item.imeis.length === 0) return await fail(400, `กรุณาระบุ IMEI สำหรับสินค้า: ${product.name}`);
                    // กันโอนเกินจำนวน
                    if (item.imeis.length !== item.quantity) return await fail(400, `จำนวน IMEI ไม่ตรงกับจำนวนที่โอนสำหรับสินค้า: ${product.name}`);
                    for (const imei of item.imeis) {
                        if (!(await deductBranchStock(product._id, fromBranch, { imei }))) {
                            return await fail(409, `ไม่พบ IMEI: ${imei} ในสต็อกสาขาต้นทาง (${product.name})`);
                        }
                        applied.push({ productId: product._id, opts: { imei } });
                    }
                } else {
                    // อุปกรณ์เสริม: ตัดตามจำนวน (ตัดได้เฉพาะเมื่อยังเหลือพอ ณ วินาทีที่ตัด)
                    if (!(await deductBranchStock(product._id, fromBranch, { quantity: item.quantity }))) {
                        return await fail(409, `สินค้า ${product.name} มีไม่เพียงพอสำหรับโอนย้าย กรุณาตรวจสอบยอดคงเหลือแล้วลองใหม่`);
                    }
                    applied.push({ productId: product._id, opts: { quantity: item.quantity } });
                }

                // Movement: ส่งโอนย้าย
                await createMovementsForItem({
                    productId: product._id,
                    action: 'ส่งโอนย้าย',
                    fromBranch,
                    toBranch: to_branch,
                    referenceNo: transfer_number,
                    createdBy: req.user.employee_id,
                    transitHours: 0,
                    imeis: item.imeis,
                    quantity: item.imeis && item.imeis.length > 0 ? item.imeis.length : item.quantity
                });
            }

            saved = await new Transfer({
                transfer_number,
                from_branch: fromBranch,
                to_branch,
                items: normalizedItems,
                status: 'รอดำเนินการ',
                note,
                created_by: req.user.employee_id,
                received_by: null,
                created_at: now
            }).save();
        } catch (err) {
            await rollback();
            throw err;
        }

        // Log transfer creation
        await logActivity(req, 'CREATE', 'TRANSFER', `ส่งคำขอโอนย้ายสินค้า เลขที่ ${transfer_number}`, transfer_number, saved._id);

        console.log(`[โอนย้ายสินค้า] สร้างรายการโอนสำเร็จ: ${transfer_number}`);

        res.status(201).json({ success: true, message: 'สร้างรายการโอนย้ายสำเร็จ', data: saved });
    } catch (error) {
        console.error('เกิดข้อผิดพลาดในการสร้างรายการโอนย้าย:', error);
        res.status(500).json({ success: false, message: 'เกิดข้อผิดพลาดในการสร้างรายการโอนย้าย' });
    }
});

// ปิดใบโอน (รับเข้า หรือ ยกเลิก): จองสถานะแบบ atomic ก่อนเติมสต็อก ใบหนึ่งจึงถูกดำเนินการได้ครั้งเดียว
// แม้กดซ้ำหรือสองฝั่งกดพร้อมกัน · เติมไม่สำเร็จกลางทางจะถอยสต็อกและคืนสถานะเป็นรอดำเนินการ
async function settleTransfer(transfer, { status, fields, stockBranch, movement, userId }) {
    const codes = (transfer.items || []).map(i => String(i.product_code || '')).filter(Boolean);
    const products = await Product.find({ product_code: { $in: codes } }).select('product_code').lean();
    const byCode = new Map();
    products.forEach(p => { if (!byCode.has(p.product_code)) byCode.set(p.product_code, p._id); });
    const missing = codes.find(c => !byCode.has(c));
    if (missing) return { status: 400, error: `ไม่พบสินค้าในระบบ: ${missing}` };

    const claimed = await Transfer.findOneAndUpdate(
        { _id: transfer._id, status: 'รอดำเนินการ' },
        { $set: { status, ...fields } },
        { new: true }
    );
    if (!claimed) return { status: 409, error: 'รายการโอนนี้ถูกดำเนินการไปแล้ว กรุณารีเฟรชหน้าจอ' };

    const applied = [];
    const startedAt = new Date();
    try {
        for (const item of transfer.items || []) {
            const productId = byCode.get(String(item.product_code || ''));
            if (!productId) continue;
            const imeis = Array.isArray(item.imeis) ? item.imeis.map(x => x.toString().trim()).filter(Boolean) : [];
            const steps = imeis.length ? imeis.map(imei => ({ imei })) : [{ quantity: Number(item.quantity) }];
            for (const opts of steps) {
                if ((await restoreBranchStock(productId, stockBranch, opts)) === 'restored') applied.push({ productId, opts });
            }
            await createMovementsForItem({
                productId,
                ...movement,
                referenceNo: transfer.transfer_number,
                createdBy: userId,
                imeis,
                quantity: imeis.length > 0 ? imeis.length : Number(item.quantity || 0)
            });
        }
    } catch (err) {
        for (const a of applied) {
            await deductBranchStock(a.productId, stockBranch, a.opts).catch(e => console.error('[โอนย้ายสินค้า] ถอยสต็อกไม่สำเร็จ:', e));
        }
        await Movement.deleteMany({ reference_no: transfer.transfer_number, action: movement.action, created_at: { $gte: startedAt } }).catch(() => { });
        await Transfer.updateOne({ _id: transfer._id, status }, { $set: { status: 'รอดำเนินการ' } }).catch(() => { });
        throw err;
    }
    return claimed;
}

const isAdminRole = (req) => ['Administrator', 'แอดมิน'].includes(req.user && req.user.role);

// PUT /api/transfers/:id/receive
// หน้าที่: รับเข้าสินค้าจากรายการโอนย้าย และเพิ่มสต็อกเข้าที่สาขาปลายทาง
router.put('/transfers/:id/receive', async (req, res) => {
    try {
        if (!req.user.permissions.manage_transfers) {
            return res.status(403).json({ success: false, message: 'ไม่มีสิทธิ์ในการรับรายการโอนย้ายสินค้า' });
        }
        const transfer = await Transfer.findById(req.params.id);
        if (!transfer) return res.status(404).json({ success: false, message: 'ไม่พบรายการโอนย้ายที่ระบุ' });

        if (transfer.status !== 'รอดำเนินการ') {
            return res.status(400).json({ success: false, message: transfer.status === 'รับเข้าแล้ว' ? 'รายการนี้ถูกรับเข้าแล้ว' : 'รายการนี้ถูกยกเลิกไปแล้ว' });
        }

        const userBranchId = req.user && req.user.branch_id ? req.user.branch_id.toString() : '';
        const toBranchId = transfer.to_branch ? transfer.to_branch.toString() : '';

        // กฎของระบบ: สาขาปลายทางเท่านั้นที่กดรับได้ แม้เป็นผู้จัดการ · ยกเว้นแอดมิน (เจ้าของกำหนด) ที่ทำแทนได้ทุกสาขา
        if (!isAdminRole(req) && (!userBranchId || userBranchId !== toBranchId)) {
            return res.status(403).json({ success: false, message: 'คุณไม่มีสิทธิ์รับเข้าสินค้ารายการนี้ (เฉพาะสาขาปลายทางเท่านั้น)' });
        }

        const transitHours = transfer.created_at
            ? (Date.now() - new Date(transfer.created_at).getTime()) / (1000 * 60 * 60)
            : 0;

        const saved = await settleTransfer(transfer, {
            status: 'รับเข้าแล้ว',
            fields: { received_by: req.user.employee_id },
            stockBranch: transfer.to_branch,
            movement: { action: 'รับโอนย้าย', fromBranch: transfer.from_branch, toBranch: transfer.to_branch, transitHours },
            userId: req.user.employee_id
        });
        if (saved.error) return res.status(saved.status).json({ success: false, message: saved.error });

        // Log transfer receipt
        await logActivity(req, 'APPROVE', 'TRANSFER', `รับเข้าสินค้าจากการโอนย้ายสำเร็จ เลขที่ ${transfer.transfer_number}`, transfer.transfer_number, saved._id);

        console.log(`[โอนย้ายสินค้า] รับเข้าสำเร็จ: ${transfer.transfer_number}`);
        res.status(200).json({ success: true, message: 'รับเข้าสินค้าสำเร็จ', data: saved });
    } catch (error) {
        console.error('เกิดข้อผิดพลาดในการรับเข้าสินค้า:', error);
        res.status(500).json({ success: false, message: 'เกิดข้อผิดพลาดในการรับเข้าสินค้า' });
    }
});

// PUT /api/transfers/:id/cancel
// หน้าที่: ยกเลิกรายการโอนย้าย (ทำได้เฉพาะสาขาต้นทาง และต้องยังไม่ถูกรับเข้าที่ปลายทาง) คืนสต็อกกลับสาขาต้นทาง
router.put('/transfers/:id/cancel', async (req, res) => {
    try {
        if (!req.user.permissions.manage_transfers) {
            return res.status(403).json({ success: false, message: 'ไม่มีสิทธิ์ในการยกเลิกรายการโอนย้ายสินค้า' });
        }
        const transfer = await Transfer.findById(req.params.id);
        if (!transfer) return res.status(404).json({ success: false, message: 'ไม่พบรายการโอนย้ายที่ระบุ' });

        if (transfer.status !== 'รอดำเนินการ') {
            return res.status(400).json({
                success: false,
                message: transfer.status === 'รับเข้าแล้ว'
                    ? 'ไม่สามารถยกเลิกได้ เนื่องจากสาขาปลายทางยืนยันรับสินค้าเรียบร้อยแล้ว'
                    : 'รายการนี้ถูกยกเลิกไปแล้ว'
            });
        }

        const userBranchId = req.user && req.user.branch_id ? req.user.branch_id.toString() : '';
        const fromBranchId = transfer.from_branch ? transfer.from_branch.toString() : '';

        // กฎของระบบ: สาขาต้นทางเท่านั้นที่ยกเลิกได้ แม้เป็นผู้จัดการ · ยกเว้นแอดมิน (เจ้าของกำหนด) ที่ทำแทนได้ทุกสาขา
        if (!isAdminRole(req) && (!userBranchId || userBranchId !== fromBranchId)) {
            return res.status(403).json({ success: false, message: 'คุณไม่มีสิทธิ์ยกเลิกรายการโอนย้ายนี้ (เฉพาะสาขาต้นทางเท่านั้น)' });
        }

        // คืนสต็อกกลับเข้าสาขาต้นทาง
        const saved = await settleTransfer(transfer, {
            status: 'ยกเลิกแล้ว',
            fields: { cancelled_by: req.user.employee_id, cancelled_at: new Date() },
            stockBranch: transfer.from_branch,
            movement: { action: 'ยกเลิกการโอนย้ายสินค้า', fromBranch: transfer.to_branch, toBranch: transfer.from_branch, transitHours: 0 },
            userId: req.user.employee_id
        });
        if (saved.error) return res.status(saved.status).json({ success: false, message: saved.error });

        // Log transfer cancellation
        await logActivity(req, 'CANCEL', 'TRANSFER', `ยกเลิกการโอนย้ายสินค้า เลขที่ ${transfer.transfer_number}`, transfer.transfer_number, saved._id);

        console.log(`[โอนย้ายสินค้า] ยกเลิกสำเร็จ: ${transfer.transfer_number}`);
        res.status(200).json({ success: true, message: 'ยกเลิกการโอนย้ายสำเร็จ สินค้ากลับเข้าสต็อกสาขาต้นทางแล้ว', data: saved });
    } catch (error) {
        console.error('เกิดข้อผิดพลาดในการยกเลิกการโอนย้าย:', error);
        res.status(500).json({ success: false, message: 'เกิดข้อผิดพลาดในการยกเลิกการโอนย้าย' });
    }
});

// ตัด/คืนสต็อกสาขาแบบ atomic (เงื่อนไขอยู่ใน filter เดียวกับการเขียน) — ห้ามแก้ stock_balances บนเอกสารที่โหลดค้างไว้แล้ว save()
// เพราะจะเขียนทับการขาย/โอนที่แทรกเข้ามาระหว่างอ่านกับบันทึก · คืน true เมื่อตัดได้จริง
// จำนวนต้องเป็นจำนวนเต็มบวกเสมอ — ถ้าหลุดค่าติดลบมา $inc: -(-5) จะกลายเป็น "เพิ่ม" สต็อกแทน
const isPositiveIntQty = (q) => Number.isInteger(q) && q >= 1;
// รายการในบิลนี้เป็น "เครื่อง" ไหม — ใช้ตัวเดียวทั้งตอนสร้างบิลและแก้บิลไฟแนนซ์ (ของแถมไม่นับ · ไม่มีหน่วยแต่มี IMEI นับเป็นเครื่อง เหมือน utils/accountEntries.js)
const isDeviceItem = (it, unitName) => !!it && !it.is_gift && (unitName === 'เครื่อง' || (!unitName && !!(it.imei_sold || it.imei)));
// ค่าเครื่องที่ไฟแนนซ์จ่ายแทนลูกค้า — ใช้ทั้งตอนขาย (POST) และแก้บิล (PUT) ให้ได้ยอดเดียวกันเสมอ
// หน้าขายนับเฉพาะหน่วย "เครื่อง" ส่วน isDeviceItem นับสินค้าไม่มีหน่วยแต่มี IMEI ด้วย → ใช้ค่าที่น้อยกว่า
// ให้ตรงกับเงินที่หน้าขายเก็บจากลูกค้าจริง (ยอดที่เหลือถือเป็นเงินรับหน้าร้าน ไม่ใช่ยอดไฟแนนซ์)
// unitNameOf คืน null = หาสินค้าไม่เจอ (ไม่มี product_id / สินค้าถูกลบ) → ไม่รู้หน่วยจริง ใช้กฎ IMEI ของ isDeviceItem
// คืน '' = สินค้ามีอยู่แต่ไม่มีหน่วย → หน้าขายคิดเป็นอุปกรณ์เสริม จึงไม่นับเป็นเครื่อง
const financeDevicesTotal = (items, unitNameOf) => {
    const line = (it) => (Number(it.price) || 0) * (Number(it.quantity) || 1);
    let total = 0;
    for (const it of items || []) {
        if (!it || it.is_gift) continue;
        // บิลที่บันทึกไว้ตอนขายว่าเป็นเครื่องไหม (is_device) ใช้ค่านั้นเลย — ไม่ต้องเดา
        if (typeof it.is_device === 'boolean') { if (it.is_device) total += line(it); continue; }
        const unitName = unitNameOf(it);
        const isDevice = unitName === null ? isDeviceItem(it, '') : unitName === 'เครื่อง';
        if (isDevice) total += line(it);
    }
    return total;
};
// ส่วนที่หักออกจากค่าเครื่อง = ส่วนลดที่ย้อนคำนวณ (ส่วนลด + มัดจำ) − ส่วนลดที่พนักงานระบุว่าหักจากอุปกรณ์เสริม
// discountDevice ไม่มี = ส่วนลดทั้งก้อนเป็นของเครื่อง (บิลเก่า/บิลไม่มีอุปกรณ์เสริม) — สูตรเดียวกับหน้าขาย
const deviceDeduction = (inferredDiscount, discountAmount, discountDevice) => {
    if (discountDevice === undefined || discountDevice === null || discountDevice === '') return inferredDiscount;
    const accessoryDiscount = Math.max(0, (Number(discountAmount) || 0) - (Number(discountDevice) || 0));
    return Math.max(0, inferredDiscount - accessoryDiscount);
};
// ทางแก้บิล: สินค้าที่หาไม่เจอในแมป (ถูกลบไปแล้ว) = null เพื่อให้ยังนับเครื่องที่มี IMEI ได้
const unitLookup = (unitOf) => (it) => (it.product_id && unitOf.has(String(it.product_id)) ? unitOf.get(String(it.product_id)) : null);
// จัดรูปตัวเลขเงินบาทในข้อความแจ้งเตือน
const fmtBaht = (n) => `฿${(Number(n) || 0).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
// เพดานกันค่าผิดปกติ (พิมพ์เลขเกิน / ยิง API ตรง): เงินต่อรายการ ≤ 100 ล้านบาท, จำนวนต่อรายการ ≤ 9,999
const MAX_MONEY = 100000000;
const MAX_QTY = 9999;

async function deductBranchStock(productId, branchId, { imei = '', quantity = 1 } = {}) {
    if (!imei && !isPositiveIntQty(quantity)) return false; // ป้องกันชั้นสุดท้าย: ผู้เรียกต้องตรวจมาก่อนแล้ว
    const result = imei
        ? await Product.updateOne(
            { _id: productId, stock_balances: { $elemMatch: { branch_id: branchId, imeis: imei } } },
            { $pull: { 'stock_balances.$.imeis': imei }, $inc: { 'stock_balances.$.quantity': -1 } }
        )
        : await Product.updateOne(
            { _id: productId, stock_balances: { $elemMatch: { branch_id: branchId, quantity: { $gte: quantity } } } },
            { $inc: { 'stock_balances.$.quantity': -quantity } }
        );
    return result.modifiedCount === 1;
}

async function restoreBranchStock(productId, branchId, { imei = '', quantity = 1 } = {}) {
    if (!imei && !isPositiveIntQty(quantity)) {
        throw new Error(`restoreBranchStock: จำนวนไม่ถูกต้อง (${quantity})`);
    }
    // ทุกขั้นเป็น updateOne ที่มีเงื่อนไขอยู่ใน filter — ไม่โหลดเอกสารมาแก้แล้ว save() ทับ
    // คืนค่า: 'restored' = คืนแล้ว · 'already' = IMEI อยู่ในสาขานี้อยู่แล้ว (ไม่นับซ้ำ) · 'no-product' = ไม่พบสินค้า
    const qty = imei ? 1 : quantity;
    for (let attempt = 0; attempt < 2; attempt++) {
        // 1) สาขามีรายการอยู่แล้ว: เติม IMEI (เฉพาะเมื่อยังไม่มี IMEI นี้ จึงไม่บวกจำนวนซ้ำ) หรือเติมจำนวน
        const r = imei
            ? await Product.updateOne(
                { _id: productId, stock_balances: { $elemMatch: { branch_id: branchId, imeis: { $ne: imei } } } },
                { $push: { 'stock_balances.$.imeis': imei }, $inc: { 'stock_balances.$.quantity': 1 } })
            : await Product.updateOne(
                { _id: productId, stock_balances: { $elemMatch: { branch_id: branchId } } },
                { $inc: { 'stock_balances.$.quantity': qty } });
        if (r.modifiedCount === 1) return 'restored';

        // 2) สาขายังไม่มีรายการของสินค้านี้: สร้างรายการใหม่ (เงื่อนไข $ne กันสร้างซ้ำถ้ามีคนสร้างแทรกเข้ามา)
        const created = await Product.updateOne(
            { _id: productId, 'stock_balances.branch_id': { $ne: branchId } },
            { $push: { stock_balances: { branch_id: branchId, quantity: qty, imeis: imei ? [imei] : [] } } });
        if (created.modifiedCount === 1) return 'restored';

        // 3) ไม่ได้ทั้งสองแบบ: ไม่พบสินค้า, IMEI อยู่ในสาขานี้แล้ว หรือมีคนสร้างรายการสาขาแทรกเข้ามา (วนลองข้อ 1 อีกรอบ)
        const doc = await Product.findOne(
            { _id: productId },
            { stock_balances: { $elemMatch: { branch_id: branchId } } }).lean();
        if (!doc) return 'no-product';
        const bal = (doc.stock_balances || [])[0];
        if (imei && bal && (bal.imeis || []).includes(imei)) return 'already';
    }
    throw new Error(`restoreBranchStock: คืนสต็อกไม่สำเร็จ (product ${productId}, branch ${branchId})`);
}

// ==========================================
// แก้บิลทั้งใบ (แอดมิน/พนักงานบัญชี) — หัวบิล + รายการสินค้า/IMEI
// ใช้กับ PUT /transactions/:id เมื่อส่ง full_edit: true
// ==========================================
const WARRANTY_MONTHS = { '1 เดือน': 1, '2 เดือน': 2, '3 เดือน': 3, '1 ปี': 12 };
const warrantyExpiryFrom = (start, period) => {
    const m = WARRANTY_MONTHS[period];
    if (!m) return null;
    const d = new Date(start);
    d.setMonth(d.getMonth() + m);
    return d;
};
// ลายเซ็นของรายการที่มีผลกับสต็อก — เทียบว่ารายการเปลี่ยนจริงไหม (ราคาเปลี่ยนอย่างเดียวไม่ต้องสลับสต็อก)
const stockSignature = (items) => (items || [])
    .map(it => `${String(it.product_id || '')}|${(it.imei_sold || '').trim()}|${Number(it.quantity) || 1}`)
    .sort().join(',');

// ตรวจและเตรียมหัวบิล + รายการใหม่ (ยังไม่แตะสต็อก) · คืน { error } หรือ { fe }
async function parseFullEdit(b, txn) {
    const md = await mdCache.get();
    const fe = { changes: [] };

    // วันเวลาขาย — เลือกได้เฉพาะเวลาที่ผ่านมาแล้ว
    fe.createdAt = txn.created_at ? new Date(txn.created_at) : new Date();
    if (b.created_at !== undefined && b.created_at !== null && b.created_at !== '') {
        const d = new Date(b.created_at);
        if (isNaN(d.getTime())) return { error: 'วันเวลาขายไม่ถูกต้อง' };
        if (d.getTime() > Date.now() + 2 * 60 * 1000) return { error: 'วันเวลาขายต้องไม่เกินเวลาปัจจุบัน' };
        fe.createdAt = d;
    }
    const oldAt = txn.created_at ? new Date(txn.created_at).getTime() : 0;
    fe.dateChanged = Math.abs(fe.createdAt.getTime() - oldAt) >= 60 * 1000;
    if (fe.dateChanged) fe.changes.push('วันเวลาขาย');

    // สาขา
    fe.branchId = txn.branch_id ? String(txn.branch_id) : '';
    if (b.branch_id) {
        if (!md.maps.branches.get(String(b.branch_id))) return { error: 'ไม่พบสาขาที่เลือก' };
        fe.branchId = String(b.branch_id);
    }
    if (!fe.branchId) return { error: 'กรุณาเลือกสาขา' };
    fe.branchChanged = fe.branchId !== String(txn.branch_id || '');
    if (fe.branchChanged) {
        const from = txn.branch_id ? md.maps.branches.get(String(txn.branch_id)) : null;
        const to = md.maps.branches.get(fe.branchId);
        fe.changes.push(`สาขา ${from ? from.name : '-'} → ${to ? to.name : '-'}`);
    }

    // พนักงานขาย
    fe.employeeId = txn.employee_id ? String(txn.employee_id) : '';
    if (b.employee_id) {
        if (!mongoose.Types.ObjectId.isValid(b.employee_id) || !(await Employee.exists({ _id: b.employee_id }))) {
            return { error: 'ไม่พบพนักงานขายที่เลือก' };
        }
        fe.employeeId = String(b.employee_id);
    }
    if (fe.employeeId !== String(txn.employee_id || '')) fe.changes.push('พนักงานขาย');

    // รายการสินค้า
    if (!Array.isArray(b.items) || b.items.length === 0) return { error: 'บิลต้องมีสินค้าอย่างน้อย 1 รายการ' };
    if (b.items.length > 200) return { error: 'รายการสินค้าในบิลมากเกินไป' };
    const ids = [];
    for (const it of b.items) {
        if (!it || !mongoose.Types.ObjectId.isValid(it.product_id)) return { error: 'มีรายการสินค้าที่ไม่ถูกต้อง' };
        ids.push(String(it.product_id));
    }
    const products = await Product.find({ _id: { $in: [...new Set(ids)] } }).select('cost_price selling_price unit_id').lean();
    const productMap = new Map(products.map(p => [String(p._id), p]));
    const oldByProduct = new Map();
    (txn.items || []).forEach(it => { if (it.product_id && !oldByProduct.has(String(it.product_id))) oldByProduct.set(String(it.product_id), it); });

    const seenImei = new Set();
    fe.items = [];
    for (const it of b.items) {
        const pid = String(it.product_id);
        const product = productMap.get(pid);
        const old = oldByProduct.get(pid);
        const name = (typeof it.product_name === 'string' && it.product_name.trim())
            ? it.product_name.trim().slice(0, 200)
            : (old ? old.product_name : '');
        if (!product) return { error: `ไม่พบสินค้า ${name || ''} ในระบบ`.trim() };
        const imei = (it.imei_sold == null ? '' : String(it.imei_sold)).trim().slice(0, 100);
        const qty = Number(it.quantity);
        if (!isPositiveIntQty(qty) || qty > MAX_QTY) return { error: `จำนวนของ ${name} ไม่ถูกต้อง (ต้องเป็นจำนวนเต็มตั้งแต่ 1 ถึง ${MAX_QTY.toLocaleString('th-TH')})` };
        if (imei && qty !== 1) return { error: `${name} มี IMEI จึงขายได้ครั้งละ 1 ชิ้นต่อรายการ` };
        if (imei) {
            if (seenImei.has(imei)) return { error: `IMEI ${imei} ซ้ำกันในบิล` };
            seenImei.add(imei);
        }
        const price = Number(it.price);
        if (!Number.isFinite(price) || price < 0 || price > MAX_MONEY) return { error: `ราคาของ ${name} ไม่ถูกต้อง` };
        const isGift = it.is_gift === true;
        const unitDoc = product.unit_id ? md.maps.productUnits.get(String(product.unit_id)) : null;
        const period = (old && old.warranty_period) || '1 เดือน';
        fe.items.push({
            product_id: product._id,
            product_name: name,
            imei_sold: imei,
            quantity: qty,
            price: Math.round(price * 100) / 100,
            // ราคาทุน/ราคาตั้ง ณ วันขาย: สินค้าเดิมในบิลคงค่าเดิมไว้ สินค้าที่เพิ่มใหม่ใช้ค่าปัจจุบัน
            cost_price: old && old.cost_price != null ? old.cost_price : (Number(product.cost_price) || 0),
            list_price: old && old.list_price != null ? old.list_price : (Number(product.selling_price) || 0),
            warranty_period: period,
            warranty_expiry: warrantyExpiryFrom(fe.createdAt, period),
            is_gift: isGift,
            is_device: !isGift && !!unitDoc && unitDoc.name === 'เครื่อง'
            // stock_mode ใส่ตอนตัดสต็อกจริง (swapSaleStock)
        });
    }
    fe.itemsChanged = stockSignature(txn.items) !== stockSignature(fe.items);
    if (fe.itemsChanged) fe.changes.push('รายการสินค้า/IMEI');
    const priceSig = (items) => (items || []).map(it => `${String(it.product_id)}|${(it.imei_sold || '').trim()}|${Number(it.price) || 0}|${it.is_gift === true}`).sort().join(',');
    if (!fe.itemsChanged && priceSig(txn.items) !== priceSig(fe.items)) fe.changes.push('ราคาสินค้า');
    fe.needSwap = fe.itemsChanged || fe.branchChanged;
    return { fe };
}

// สลับสต็อก: คืนของบิลเดิมเข้าสาขาเดิม แล้วตัดรายการใหม่จากสาขาใหม่ · พลาดตรงไหนย้อนกลับทั้งหมด
// คืน { ok, message, restored, deducted } — ใส่ stock_mode ให้ fe.items เมื่อสำเร็จ
async function swapSaleStock(txn, fe) {
    const restored = [];
    const deducted = [];
    const undo = async () => {
        for (const d of deducted) {
            await restoreBranchStock(d.productId, d.branchId, d.opts).catch(err => console.error('[แก้บิล] ย้อนการตัดสต็อกไม่สำเร็จ:', err));
        }
        for (const r of restored) {
            const ok = await deductBranchStock(r.productId, r.branchId, r.opts).catch(() => false);
            if (!ok) console.error(`[แก้บิล] ย้อนการคืนสต็อกไม่สำเร็จ (product ${r.productId}) ต้องตรวจสต็อกเอง`);
        }
    };
    const oldBranch = txn.branch_id;
    try {
        // 1) คืนของเดิม (วิธีเดียวกับยกเลิกบิล)
        if (oldBranch) {
            for (const item of txn.items || []) {
                if (!item.product_id) continue;
                const soldImei = (item.imei_sold || '').trim();
                const opts = (soldImei && item.stock_mode !== 'qty') ? { imei: soldImei } : { quantity: Number(item.quantity) };
                if (!opts.imei && !isPositiveIntQty(opts.quantity)) continue;
                const outcome = await restoreBranchStock(item.product_id, oldBranch, opts);
                if (outcome === 'restored') restored.push({ productId: item.product_id, branchId: oldBranch, opts, name: item.product_name });
            }
        }
        // 2) ตัดรายการใหม่จากสาขาที่เลือก — อ่านสต็อกหลังคืนแล้ว (query เดียว)
        const branchObj = new mongoose.Types.ObjectId(fe.branchId);
        const products = await Product.find({ _id: { $in: fe.items.map(i => i.product_id) } })
            .select({ stock_balances: { $elemMatch: { branch_id: branchObj } } }).lean();
        const balOf = new Map(products.map(p => [String(p._id), (p.stock_balances || [])[0] || null]));
        for (const item of fe.items) {
            const bal = balOf.get(String(item.product_id));
            if (!bal) {
                await undo();
                return { ok: false, message: `สินค้า ${item.product_name} ไม่มีอยู่ในคลังของสาขาที่เลือก` };
            }
            const hasImeis = Array.isArray(bal.imeis) && bal.imeis.length > 0;
            let opts;
            if (hasImeis && item.imei_sold) {
                if (!bal.imeis.includes(item.imei_sold)) {
                    await undo();
                    return { ok: false, message: `ไม่พบ IMEI ${item.imei_sold} ของ ${item.product_name} ในคลังสาขาที่เลือก` };
                }
                opts = { imei: item.imei_sold, quantity: 1 };
            } else {
                opts = { quantity: item.quantity };
            }
            if (!(await deductBranchStock(item.product_id, branchObj, opts))) {
                await undo();
                return {
                    ok: false,
                    message: opts.imei
                        ? `IMEI ${item.imei_sold} ของ ${item.product_name} ถูกขายหรือย้ายไปแล้ว`
                        : `สินค้า ${item.product_name} ในสาขาที่เลือกมีไม่พอ (คงเหลือ ${Number(bal.quantity) || 0})`
                };
            }
            deducted.push({ productId: item.product_id, branchId: branchObj, opts, name: item.product_name });
            item.stock_mode = opts.imei ? 'imei' : 'qty';
        }
        return { ok: true, restored, deducted, undo };
    } catch (err) {
        console.error('[แก้บิล] สลับสต็อกไม่สำเร็จ:', err);
        await undo();
        return { ok: false, message: 'ปรับสต็อกไม่สำเร็จ ระบบคืนสต็อกกลับเหมือนเดิมแล้ว กรุณาลองใหม่' };
    }
}

// POST /api/transactions
// หน้าที่: บันทึกรายการขายและหักสต็อกอัตโนมัติ
router.post('/transactions', async (req, res) => {
    // จองใบมัดจำที่นำมาหักไว้ก่อนตัดสต็อก · ถ้าบิลไม่สำเร็จต้องคืนสถานะ (ใช้ใน early return และ catch)
    let releaseDeposit = async () => { };
    // รายการที่ตัดสต็อกไปแล้วในบิลนี้ — ถ้ารายการถัดไปหรือขั้นตอนหลังล้มเหลว ต้องคืนสต็อกและลบ movement ที่สร้างไป ไม่ให้สต็อกหายโดยไม่มีบิล
    const deductedItems = [];
    let saleReceiptNo = '';
    // รูปหลักฐานที่อัปโหลดขึ้น Drive ไปแล้วแต่บิลยังไม่ถูกบันทึก — ถ้าคำขอนี้จบด้วยข้อผิดพลาด (ทุกเส้นทาง) ย้ายรูปไปถังขยะ ไม่ให้เหลือรูปกำพร้า
    let proofUrlsToClean = [];
    res.once('finish', () => {
        if (res.statusCode >= 400 && proofUrlsToClean.length) {
            const urls = proofUrlsToClean;
            proofUrlsToClean = [];
            trashDriveFilesByUrls(urls).then(n => console.log(`[POS] ขายไม่สำเร็จ ลบรูปหลักฐานที่อัปโหลดไว้ ${n}/${urls.length} รูป`));
        }
    });
    const rollbackSale = async () => {
        if (deductedItems.length) {
            await Promise.all(deductedItems.map(d => restoreBranchStock(d.productId, d.branchId, d.opts)))
                .catch(err => console.error('[POS] คืนสต็อกไม่สำเร็จ:', err));
            if (saleReceiptNo) await Movement.deleteMany({ reference_no: saleReceiptNo }).catch(err => console.error('[POS] ลบ movement ไม่สำเร็จ:', err));
            deductedItems.length = 0;
        }
        await releaseDeposit();
    };
    try {
        // ขายสินค้า = ตัดสต็อกและสร้างบิล ต้องมีสิทธิ์ do_pos (เกณฑ์เดียวกับที่หน้าเว็บใช้เปิดหน้าขาย)
        // ตรวจก่อนอย่างอื่นทั้งหมด จึงไม่มีรูปถูกอัปโหลดหรือใบมัดจำถูกจองไว้ค้าง
        if (!req.user.permissions || !req.user.permissions.do_pos) {
            return res.status(403).json({ success: false, message: 'คุณไม่มีสิทธิ์ทำรายการขาย (POS)' });
        }

        const {
            items, total_amount, payment_method, down_payment, branch_id, member_id,
            payment_type, cash_amount, transfer_amount, finance_company,
            finance_payment_day, finance_months, finance_down_payment_cash, finance_down_payment_transfer,
            finance_fee_cash, finance_fee_transfer, finance_extra_cash, finance_extra_transfer,
            contract_fee, icloud_fee, applied_deposit_id, applied_deposit_amount, discount_amount, discount_device,
            vat_type,
            payment_proof_photos, payment_proof_kind: chosenProofKind,
            sale_branch_id, sale_datetime
        } = req.body;

        // ตรวจสอบข้อมูลเบื้องต้น
        if (!Array.isArray(items) || items.length === 0) {
            return res.status(400).json({ success: false, message: 'กรุณาเพิ่มสินค้าลงในตะกร้าก่อนทำรายการ' });
        }
        if (!payment_method) {
            return res.status(400).json({ success: false, message: 'กรุณาเลือกช่องทางการชำระเงิน' });
        }

        // สาขาที่ตัดสต็อกต้องเป็นสาขาของผู้ขายตาม token เสมอ — ห้ามเชื่อ branch_id จากหน้าเว็บ
        // (หน้าเว็บอ่านจาก localStorage ซึ่งผู้ใช้แก้เองได้ จะกลายเป็นตัดสต็อกสาขาอื่นแล้วลงบิลเป็นของสาขานั้น)
        // หน้าเว็บยังส่ง branch_id มาได้ ใช้แค่จับกรณีหน้าจอแสดงคนละสาขากับบัญชี แล้วปฏิเสธก่อนอัปโหลดรูป/จองมัดจำ
        const userBranchId = req.user && req.user.branch_id ? req.user.branch_id.toString() : '';
        // ข้อยกเว้น: แอดมิน/พนักงานบัญชีขายแทนสาขาอื่นได้ (sale_branch_id) และเลือกวันเวลาขายย้อนหลังได้ (sale_datetime)
        // ส่งมาจากบัญชีอื่น = ปฏิเสธ ไม่เงียบๆ ใช้สาขาตัวเอง (จะได้ไม่ตัดสต็อกผิดสาขาโดยไม่รู้ตัว)
        let saleBranchOverride = '';
        let saleDateOverride = null;
        if (sale_branch_id || sale_datetime) {
            if (!canSellForAnyBranch(req)) {
                return res.status(403).json({ success: false, message: 'เฉพาะแอดมินและพนักงานบัญชีที่ขายแทนสาขาอื่นหรือเลือกวันเวลาขายได้ (ยังไม่ได้บันทึกการขาย)' });
            }
            if (sale_branch_id) {
                const mdBranch = await mdCache.get();
                if (!mongoose.isValidObjectId(String(sale_branch_id)) || !mdBranch.maps.branches.get(String(sale_branch_id))) {
                    return res.status(400).json({ success: false, message: 'ไม่พบสาขาที่เลือกขาย (ยังไม่ได้บันทึกการขาย)' });
                }
                saleBranchOverride = String(sale_branch_id);
            }
            if (sale_datetime) {
                const d = new Date(sale_datetime);
                if (isNaN(d.getTime())) {
                    return res.status(400).json({ success: false, message: 'วันเวลาขายไม่ถูกต้อง (ยังไม่ได้บันทึกการขาย)' });
                }
                // เลือกได้เฉพาะเวลาที่ผ่านมาแล้ว (เผื่อนาฬิกาเครื่องลูกค้าเร็วกว่าเซิร์ฟเวอร์ 2 นาที)
                if (d.getTime() > Date.now() + 2 * 60 * 1000) {
                    return res.status(400).json({ success: false, message: 'เลือกวันเวลาขายในอนาคตไม่ได้ (ยังไม่ได้บันทึกการขาย)' });
                }
                saleDateOverride = d;
            }
        }
        if (!userBranchId && !saleBranchOverride) {
            return res.status(400).json({ success: false, message: 'บัญชีนี้ยังไม่ได้ผูกกับสาขา จึงทำรายการขายไม่ได้ กรุณาติดต่อผู้ดูแลระบบ' });
        }
        if (!saleBranchOverride && branch_id && branch_id.toString() !== userBranchId) {
            return res.status(403).json({ success: false, message: 'สาขาบนหน้าจอไม่ตรงกับสาขาของบัญชีที่เข้าสู่ระบบ กรุณารีเฟรชหน้าแล้วลองใหม่ (ยังไม่ได้บันทึกการขาย)' });
        }

        // ตรวจจำนวน/ราคาของทุกรายการก่อนอัปโหลดรูปหรือจองมัดจำ
        // จำนวนติดลบจะทำให้ตัดสต็อกกลายเป็นเพิ่มสต็อก, ทศนิยมทำให้ยอดคงเหลือเพี้ยน, ราคาติดลบทำให้ยอดบิลลดลง
        // ไม่ส่งจำนวนมา = 1 และไม่ส่งราคามา = 0 (ของแถม) เหมือนพฤติกรรมเดิม
        for (const it of items) {
            const name = (it && it.product_name) || 'ไม่ทราบชื่อ';
            const rawQty = it ? it.quantity : undefined;
            const qty = (rawQty === undefined || rawQty === null || rawQty === '') ? 1 : Number(rawQty);
            if (!isPositiveIntQty(qty) || qty > MAX_QTY) {
                return res.status(400).json({ success: false, message: `จำนวนของ ${name} ไม่ถูกต้อง (ต้องเป็นจำนวนเต็มตั้งแต่ 1 ถึง ${MAX_QTY.toLocaleString('th-TH')})` });
            }
            const rawPrice = it ? it.price : undefined;
            const price = (rawPrice === undefined || rawPrice === null || rawPrice === '') ? 0 : Number(rawPrice);
            if (!Number.isFinite(price) || price < 0 || price > MAX_MONEY) {
                return res.status(400).json({ success: false, message: `ราคาของ ${name} ไม่ถูกต้อง (ต้องไม่ติดลบและไม่เกิน ${MAX_MONEY.toLocaleString('th-TH')} บาท)` });
            }
            // รายการที่ระบุ IMEI ตัดสต็อกได้ครั้งละ 1 เครื่อง — จำนวนมากกว่า 1 จะทำให้บิลกับสต็อกไม่ตรงกัน
            const imei = ((it && (it.imei_sold || it.imei || it.imeiSold || it.serial || it.serial_number)) || '').toString().trim();
            if (imei && qty !== 1) {
                return res.status(400).json({ success: false, message: `${name} ระบุ IMEI ไว้ จำนวนต้องเป็น 1 (แยก 1 IMEI ต่อ 1 รายการ)` });
            }
        }

        // ยอดเงินส่วนอื่นของบิลต้องไม่ติดลบ — ค่าธรรมเนียมหรือยอดหักมัดจำติดลบจะทำให้ยอดบิลเพี้ยน
        const moneyFields = { contract_fee: 'ค่าใบสัญญา', icloud_fee: 'ค่าบริการ iCloud', applied_deposit_amount: 'ยอดหักมัดจำ', discount_amount: 'ส่วนลด', discount_device: 'ส่วนลดที่หักจากค่าเครื่อง' };
        for (const [field, label] of Object.entries(moneyFields)) {
            const raw = req.body[field];
            if (raw === undefined || raw === null || raw === '') continue;
            const n = Number(raw);
            if (!Number.isFinite(n) || n < 0 || n > MAX_MONEY) {
                return res.status(400).json({ success: false, message: `${label}ไม่ถูกต้อง (ต้องเป็นตัวเลขไม่ติดลบและไม่เกิน ${MAX_MONEY.toLocaleString('th-TH')} บาท)` });
            }
        }

        // ประเภทการซื้อต้องเป็นค่าที่ระบบรู้จัก (ไม่งั้นไปพังตอนบันทึกเป็น 500 หลังตัดสต็อกแล้ว)
        if (payment_type && !['ซื้อสด', 'จัดไฟแนนซ์'].includes(payment_type)) {
            return res.status(400).json({ success: false, message: 'ประเภทการซื้อไม่ถูกต้อง (ซื้อสด / จัดไฟแนนซ์)' });
        }

        // ยอดสุทธิคำนวณใหม่ที่เซิร์ฟเวอร์ด้วยสูตรเดียวกับหน้าขาย (script.js ตอนกดยืนยันชำระเงิน):
        // ยอดสินค้า − ส่วนลด − มัดจำที่หัก + ค่าใบสัญญา + ค่า iCloud (ไม่ต่ำกว่า 0)
        // ไม่ตรงกับที่หน้าเว็บส่งมาเกิน 1 สตางค์ = ปฏิเสธ ไม่ให้บันทึกยอดบิลที่ไม่สัมพันธ์กับรายการสินค้า
        // (ไม่ส่งส่วนลดมา = 0 · หน้าเว็บปัจจุบันส่งมาทุกครั้ง)
        {
            const itemsGross = items.reduce((s, it) => {
                const q = (it.quantity === undefined || it.quantity === null || it.quantity === '') ? 1 : Number(it.quantity);
                const pr = (it.price === undefined || it.price === null || it.price === '') ? 0 : Number(it.price);
                return s + pr * q;
            }, 0);
            const expectedTotal = Math.max(0,
                itemsGross
                - (Number(discount_amount) || 0)
                - (Number(applied_deposit_amount) || 0)
                + (Number(contract_fee) || 0)
                + (Number(icloud_fee) || 0));
            const sentTotal = Number(total_amount);
            if (!Number.isFinite(sentTotal) || Math.abs(sentTotal - expectedTotal) > 0.01) {
                return res.status(400).json({
                    success: false,
                    message: `ยอดสุทธิไม่ตรงกับรายการสินค้า (ระบบคำนวณได้ ฿${expectedTotal.toLocaleString('th-TH', { minimumFractionDigits: 2 })}) กรุณารีเฟรชหน้าแล้วทำรายการใหม่ (ยังไม่ได้บันทึกการขาย)`
                });
            }
        }

        // บิลจัดไฟแนนซ์: finance_extra_cash / finance_extra_transfer = เงินที่รับหน้าร้านเกินดาวน์ + ค่าธรรมเนียม (เช่น ค่าอุปกรณ์เสริม)
        // ต้องไม่เกินที่ควรเก็บจริง = ยอดบิล − ยอดที่ไฟแนนซ์จ่าย − ดาวน์ − ค่าธรรมเนียม (สูตรเดียวกับหน้าขายและตัวสร้างลูกหนี้ด้านล่าง)
        // ตรวจก่อนหักสต็อก/อัปโหลดรูป เพื่อไม่ต้องย้อนคืนอะไร · client เก่าไม่ส่งมา = 0
        let financeExtraCash = 0;
        let financeExtraTransfer = 0;
        if ((payment_type || payment_method) === 'จัดไฟแนนซ์') {
            financeExtraCash = Math.max(0, Math.round((Number(finance_extra_cash) || 0) * 100) / 100);
            financeExtraTransfer = Math.max(0, Math.round((Number(finance_extra_transfer) || 0) * 100) / 100);
            {
                const mdExtra = await mdCache.get();
                const productIds = [...new Set(items.map(it => it && it.product_id).filter(Boolean).map(String))];
                const unitDocs = productIds.length ? await Product.find({ _id: { $in: productIds } }).select('unit_id').lean() : [];
                const unitNameOf = new Map(unitDocs.map(p => {
                    const u = p.unit_id ? mdExtra.maps.productUnits.get(String(p.unit_id)) : null;
                    return [String(p._id), u ? u.name : ''];
                }));
                const gross = (list) => list.reduce((s, it) => s + (Number(it.price) || 0) * ((it.quantity === undefined || it.quantity === null || it.quantity === '') ? 1 : Number(it.quantity)), 0);
                const itemsGrossExtra = gross(items);
                // หน้าขายนับเฉพาะหน่วย "เครื่อง" ส่วนเซิร์ฟเวอร์ (isDeviceItem) นับสินค้าไม่มีหน่วยแต่มี IMEI ด้วย
                // ใช้ค่าเครื่องที่น้อยกว่า = เพดานยอดเพิ่มที่ผ่อนกว่า กันปฏิเสธบิลที่หน้าขายคิดถูกไปแล้วหลังรับเงินลูกค้า
                const unitOfItem = (it) => (it && it.product_id ? (unitNameOf.get(String(it.product_id)) || '') : '');
                // บิลจัดไฟแนนซ์ 1 บิล = 1 เครื่อง = 1 สัญญา (หน้าขายกันไว้แล้ว ตรวจซ้ำก่อนอัปโหลดรูป/ตัดสต็อก)
                // นับแบบเดียวกับหน้าขาย: หน่วย "เครื่อง" ที่ไม่ใช่ของแถม (สินค้าไม่มีหน่วยคิดเป็นอุปกรณ์เสริมในยอดจัด จึงไม่นับ)
                const financeDeviceCount = items.reduce((n, it) => n + ((it && !it.is_gift && unitOfItem(it) === 'เครื่อง')
                    ? ((it.quantity === undefined || it.quantity === null || it.quantity === '') ? 1 : Number(it.quantity)) : 0), 0);
                if (financeDeviceCount > 1) {
                    return res.status(400).json({ success: false, message: `จัดไฟแนนซ์ได้ครั้งละ 1 เครื่องต่อบิล (บิลนี้มี ${financeDeviceCount} เครื่อง) กรุณาแยกขายทีละบิล (ยังไม่ได้บันทึกการขาย)` });
                }
                // ค่าเครื่องกฎเดียวกับตัวสร้างลูกหนี้ด้านล่าง (financeDevicesTotal) — ไม่เชื่อ is_device ที่ client ส่งมา
                const devicesGrossExtra = financeDevicesTotal(items.filter(Boolean).map(it => ({ ...it, is_device: undefined })), unitOfItem);
                const feesExtra = (Number(contract_fee) || 0) + (Number(icloud_fee) || 0);
                const totalExtra = Number(total_amount) || 0;
                const inferred = Math.max(0, itemsGrossExtra + feesExtra - totalExtra);
                // ส่วนลดที่หักจากค่าเครื่องต้องไม่เกินส่วนลดทั้งบิล
                if (discount_device !== undefined && discount_device !== null && discount_device !== ''
                    && Number(discount_device) > (Number(discount_amount) || 0) + 0.005) {
                    return res.status(400).json({ success: false, message: 'ส่วนลดที่หักจากค่าเครื่องมากกว่าส่วนลดทั้งบิล (ยังไม่ได้บันทึกการขาย)' });
                }
                const financedExtra = Math.max(0, Math.max(0, devicesGrossExtra - deviceDeduction(inferred, discount_amount, discount_device)) - (Number(down_payment) || 0));
                const maxExtra = Math.max(0, totalExtra - financedExtra - (Number(down_payment) || 0) - feesExtra);
                if (!Number.isFinite(maxExtra)) {
                    return res.status(400).json({ success: false, message: 'คำนวณยอดเงินที่รับหน้าร้านเพิ่มไม่ได้ (ข้อมูลรายการหรือยอดเงินไม่ถูกต้อง) ยังไม่ได้บันทึกการขาย' });
                }
                // หน้าขายเวอร์ชันเก่า (ค้างแคช) ไม่ส่งฟิลด์นี้มาเลย — ถ้าบิลควรมียอดเก็บเพิ่ม (เช่น มีอุปกรณ์เสริม) บันทึกเป็น 0 แล้วเงินจะหายเงียบๆ จึงให้รีเฟรชก่อน
                const extraNotSent = (finance_extra_cash === undefined || finance_extra_cash === null) && (finance_extra_transfer === undefined || finance_extra_transfer === null);
                if (extraNotSent && maxExtra > 0.01) {
                    return res.status(400).json({ success: false, message: 'หน้าขายเป็นเวอร์ชันเก่า ยังไม่ได้ส่งยอดเงินที่รับหน้าร้านเพิ่ม กรุณารีเฟรชหน้า (Ctrl+Shift+R) แล้วทำรายการใหม่ (ยังไม่ได้บันทึกการขาย)' });
                }
                // หน้าขายเก็บเงินหน้าร้าน = ดาวน์ + ค่าธรรมเนียม + ส่วนที่เหลือ (หลังทอนเงิน) ซึ่งเท่ากับเพดานนี้พอดีเสมอ
                // จึงต้องเท่ากัน ไม่ใช่แค่ไม่เกิน — ส่งน้อยกว่า (เช่น 0 ทั้งที่มีอุปกรณ์เสริม) = เงินที่รับจริงหายจากบัญชี
                // เผื่อปัดเศษได้ 2 สตางค์ (หน้าขายปัดเงินสดกับเงินโอนแยกกันช่องละ 1 สตางค์)
                if (!extraNotSent && Math.abs(financeExtraCash + financeExtraTransfer - maxExtra) > 0.02) {
                    return res.status(400).json({ success: false, message: `ยอดเงินที่รับหน้าร้านเพิ่ม (฿${(financeExtraCash + financeExtraTransfer).toLocaleString('th-TH')}) ไม่ตรงกับที่ต้องเก็บ (฿${maxExtra.toLocaleString('th-TH')}) กรุณารีเฟรชหน้าแล้วทำรายการใหม่ (ยังไม่ได้บันทึกการขาย)` });
                }
            }
        }

        // สร้างเลขที่ใบเสร็จอัตโนมัติ: INV-วันที่-สุ่ม
        // วันเวลาขาย = ตอนนี้ หรือเวลาที่แอดมิน/พนักงานบัญชีเลือก — ใช้ค่าเดียวกันทั้งบิล (เลขใบเสร็จ ประกัน เงินเข้า ยอดบัญชี)
        const now = saleDateOverride || new Date();
        const dateStr = now.toISOString().slice(0, 10).replace(/-/g, '');
        const randomStr = Math.random().toString(36).substring(2, 7).toUpperCase();
        const receipt_number = `INV-${dateStr}-${randomStr}`;
        saleReceiptNo = receipt_number;

        // หลักฐานการชำระเงิน: ทุกบิลต้องแนบรูปอย่างน้อย 1 รูป
        // ตรวจและอัปโหลดก่อนหักสต็อก/จองมัดจำ เพื่อให้พลาดแล้วไม่ต้องย้อนคืนอะไร
        const receivedMoney = paymentProof.splitReceivedMoney({
            paymentType: payment_type || payment_method,
            cash: cash_amount,
            transfer: transfer_amount,
            totalAmount: total_amount,
            financeDownCash: finance_down_payment_cash,
            financeDownTransfer: finance_down_payment_transfer,
            financeFeeCash: finance_fee_cash,
            financeFeeTransfer: finance_fee_transfer
        });
        // ทุกบิลต้องมีหลักฐาน: ประเภทให้พนักงานเลือกเอง (client เก่าที่ไม่ส่งมาใช้ประเภทตามยอดที่รับ)
        // เงินที่รับเพิ่มหน้าร้าน (บิลไฟแนนซ์) นับเป็นเงินที่รับจริงด้วย — ใช้ตัดสินประเภทหลักฐานที่ต้องแนบ
        receivedMoney.cash = Math.round((receivedMoney.cash + financeExtraCash) * 100) / 100;
        receivedMoney.transfer = Math.round((receivedMoney.transfer + financeExtraTransfer) * 100) / 100;
        const proofKind = chosenProofKind || paymentProof.proofKindFor(receivedMoney.cash, receivedMoney.transfer);
        if (!proofKind) {
            return res.status(400).json({ success: false, message: 'กรุณาเลือกประเภทหลักฐานการชำระเงิน (เงินสด / เงินโอน / เงินสด+เงินโอน)' });
        }
        if (proofKind && !paymentProof.PROOF_FOLDER_BY_KIND[proofKind]) {
            return res.status(400).json({ success: false, message: 'ประเภทหลักฐานการชำระเงินไม่ถูกต้อง' });
        }
        let paymentProofUrls = [];
        proofUrlsToClean = paymentProofUrls; // อ้างอิงอาเรย์เดียวกัน อัปโหลดไปแล้วกี่รูปก็เก็บกวาดได้ครบ แม้ล้มกลางทาง
        {
            const rawPhotos = Array.isArray(payment_proof_photos) ? payment_proof_photos : [];
            if (rawPhotos.length === 0) {
                return res.status(400).json({ success: false, message: 'กรุณาแนบรูปหลักฐานการชำระเงิน (สลิปโอน/เงินสด) อย่างน้อย 1 รูป' });
            }
            if (rawPhotos.length > paymentProof.MAX_PROOF_PHOTOS) {
                return res.status(400).json({ success: false, message: `แนบรูปหลักฐานได้ไม่เกิน ${paymentProof.MAX_PROOF_PHOTOS} รูป` });
            }
            const parsedPhotos = rawPhotos.map(paymentProof.parseProofImage);
            if (parsedPhotos.some(p => !p)) {
                return res.status(400).json({ success: false, message: 'รูปหลักฐานไม่ถูกต้อง (รองรับ JPG/PNG/WebP และต้องไม่ใหญ่เกินไป)' });
            }
            try {
                const folderPath = paymentProof.proofFolderPath(proofKind, receipt_number, parsedPhotos.length, now);
                // อัปโหลดทีละรูปเพื่อให้ชื่อโฟลเดอร์ถูกสร้างครั้งเดียว ไม่ซ้ำจากการแย่งกันสร้าง
                for (let i = 0; i < parsedPhotos.length; i++) {
                    const p = parsedPhotos[i];
                    paymentProofUrls.push(await uploadBufferToDriveInFolder(
                        p.buffer, p.mimeType, `${receipt_number}_${i + 1}.${p.ext}`, folderPath
                    ));
                }
            } catch (err) {
                console.error('Drive upload error (payment proof):', err.message || err);
                return res.status(500).json({ success: false, message: `อัปโหลดรูปหลักฐานไปยัง Google Drive ไม่สำเร็จ: ${err.message || err} (ยังไม่ได้บันทึกการขาย กรุณาลองใหม่)` });
            }
        }

        // Normalize items to ensure imei/downstream fields are persisted
        const normalizedItems = (items || []).map(it => {
            const period = it.warranty_period || '1 เดือน';
            let expiry = null;
            if (period) {
                expiry = new Date(now);
                if (period === '1 เดือน') expiry.setMonth(expiry.getMonth() + 1);
                else if (period === '2 เดือน') expiry.setMonth(expiry.getMonth() + 2);
                else if (period === '3 เดือน') expiry.setMonth(expiry.getMonth() + 3);
                else if (period === '1 ปี') expiry.setFullYear(expiry.getFullYear() + 1);
            }
            return {
                product_id: it.product_id,
                product_name: it.product_name,
                imei_sold: (it.imei_sold || it.imei || it.imeiSold || it.serial || it.serial_number || '').toString().trim(),
                quantity: Number(it.quantity) || 1,
                price: Number(it.price) || 0,
                warranty_period: period,
                warranty_expiry: expiry,
                is_gift: it.is_gift === true
            };
        });

        // ส่วนลดท้ายบิลมาจากฝั่งหน้าเว็บ: ต้องเป็นตัวเลขไม่ติดลบ และไม่เกินยอดรวมสินค้า + ค่าธรรมเนียม ก่อนหักสต็อก
        if (discount_amount !== undefined && discount_amount !== null && discount_amount !== '') {
            const discountNum = Number(discount_amount);
            const billGross = normalizedItems.reduce((s, it) => s + it.price * it.quantity, 0)
                + (Number(contract_fee) || 0) + (Number(icloud_fee) || 0);
            if (!Number.isFinite(discountNum) || discountNum < 0 || discountNum > billGross + 0.005) {
                return res.status(400).json({ success: false, message: 'ส่วนลดไม่ถูกต้อง (ต้องไม่ติดลบและไม่เกินยอดรวมของบิล)' });
            }
        }

        // มัดจำที่นำมาหัก: ยอดมาจากหน้าเว็บ จึงต้องเทียบกับใบมัดจำจริงก่อนหักสต็อก
        // ใบต้องมีอยู่ ยังรอดำเนินการ (ใช้แล้ว/ยกเลิก/ยึดแล้วห้ามใช้ซ้ำ) และยอดที่หักต้องไม่เกินยอดที่รับมัดจำไว้จริง
        const appliedDepositNum = Number(applied_deposit_amount) || 0;
        if (applied_deposit_id) {
            if (!mongoose.Types.ObjectId.isValid(applied_deposit_id)) {
                return res.status(400).json({ success: false, message: 'รหัสใบมัดจำไม่ถูกต้อง' });
            }
            const depToApply = await Deposit.findById(applied_deposit_id).lean();
            if (!depToApply) {
                return res.status(404).json({ success: false, message: 'ไม่พบใบมัดจำที่นำมาหัก' });
            }
            if (depToApply.status !== 'รอดำเนินการ') {
                return res.status(400).json({ success: false, message: `ใบมัดจำ ${depToApply.deposit_number} อยู่ในสถานะ ${depToApply.status} แล้ว นำมาหักซ้ำไม่ได้` });
            }
            if (appliedDepositNum < 0 || appliedDepositNum > (Number(depToApply.deposit_amount) || 0) + 0.005) {
                return res.status(400).json({ success: false, message: `ยอดมัดจำที่หักเกินยอดที่รับไว้จริง (รับไว้ ฿${Number(depToApply.deposit_amount).toLocaleString()})` });
            }
            // จองแบบ atomic: สองบิลที่ใช้ใบเดียวกันพร้อมกัน มีได้บิลเดียวที่ผ่าน
            const claimedDeposit = await Deposit.findOneAndUpdate(
                { _id: applied_deposit_id, status: 'รอดำเนินการ' },
                { $set: { status: 'สำเร็จ', bill_number: receipt_number, completed_by: req.user.employee_id, completed_at: now } },
                { new: true }
            ).lean();
            if (!claimedDeposit) {
                return res.status(409).json({ success: false, message: `ใบมัดจำ ${depToApply.deposit_number} ถูกใช้หรือเปลี่ยนสถานะไปแล้ว นำมาหักซ้ำไม่ได้` });
            }
            releaseDeposit = async () => {
                await Deposit.updateOne(
                    { _id: applied_deposit_id, status: 'สำเร็จ', bill_number: receipt_number },
                    { $set: { status: 'รอดำเนินการ' }, $unset: { bill_number: '', completed_by: '', completed_at: '' } }
                ).catch(err => console.error('[POS] คืนสถานะใบมัดจำไม่สำเร็จ:', err));
            };
        } else if (appliedDepositNum > 0) {
            return res.status(400).json({ success: false, message: 'มียอดหักมัดจำแต่ไม่ได้ระบุใบมัดจำ' });
        }

        // ==========================================
        // CRITICAL: Stock Deduction Logic (หักสต็อกแยกตามสาขา)
        // ==========================================
        const targetBranchId = saleBranchOverride || userBranchId; // ตรวจไว้แล้วตอนต้น: สาขาจาก token หรือสาขาที่แอดมิน/บัญชีเลือก
        const mdItems = await mdCache.get(); // ชื่อหน่วยสินค้า (RAM) สำหรับบันทึก is_device
        for (const item of normalizedItems) {
            const product = await Product.findById(item.product_id).lean();
            if (!product) {
                await rollbackSale();
                return res.status(404).json({
                    success: false,
                    message: `ไม่พบสินค้า: ${item.product_name} ในระบบ`
                });
            }

            const bId = targetBranchId ? targetBranchId.toString() : '';
            let bal = (product.stock_balances || []).find(x => x.branch_id && x.branch_id.toString() === bId);

            if (!bal) {
                await rollbackSale();
                return res.status(400).json({
                    success: false,
                    message: `สินค้า ${item.product_name} ไม่มีอยู่ในคลังของสาขานี้`
                });
            }

            // ตรวจให้ข้อความชัดเจนจากข้อมูลที่อ่านมา แล้วตัดจริงด้วย atomic update (ตัดไม่ได้ = มีคนตัดตัดหน้าไปแล้ว)
            const hasImeisInStock = Array.isArray(bal.imeis) && bal.imeis.length > 0;
            const soldImei = item.imei_sold ? item.imei_sold.trim() : '';
            let deductOpts;
            if (hasImeisInStock && soldImei) {
                // กรณีมี IMEI (อุปกรณ์มือถือ/แท็บเล็ต): ลบ IMEI ที่ขายออกจาก array ของสาขานี้
                if (!bal.imeis.includes(soldImei)) {
                    await rollbackSale();
                    return res.status(400).json({
                        success: false,
                        message: `ไม่พบ IMEI: ${item.imei_sold} ในคลังสาขานี้ของสินค้า ${item.product_name}`
                    });
                }
                deductOpts = { imei: soldImei, quantity: 1 };
            } else {
                // กรณีไม่มี IMEI (อุปกรณ์เสริม): ลดจำนวนตามที่ซื้อของสาขานี้
                if (bal.quantity < item.quantity) {
                    await rollbackSale();
                    return res.status(400).json({
                        success: false,
                        message: `สินค้า ${item.product_name} ในสาขานี้มีไม่เพียงพอ (คงเหลือ: ${bal.quantity})`
                    });
                }
                deductOpts = { quantity: item.quantity };
            }
            if (!(await deductBranchStock(product._id, bal.branch_id, deductOpts))) {
                await rollbackSale();
                return res.status(409).json({
                    success: false,
                    message: `สต็อกสินค้า ${item.product_name} เพิ่งมีการเปลี่ยนแปลง กรุณาตรวจสอบแล้วทำรายการใหม่`
                });
            }

            deductedItems.push({ productId: product._id, branchId: bal.branch_id, opts: deductOpts });
            // ราคาทุน ณ วันขาย: ต้นทุนขายในบัญชีต้องไม่เปลี่ยนตามเมื่อมีคนแก้ราคาทุนสินค้าทีหลัง
            item.cost_price = Number(product.cost_price) || 0;
            // ราคาตั้งขาย ณ วันขาย — แคชเชียร์แก้ราคาในหน้าชำระเงินได้ จึงเก็บไว้เทียบว่าแก้จากเท่าไรเป็นเท่าไร
            item.list_price = Number(product.selling_price) || 0;
            // จำว่าตอนขายตัดสต็อกแบบไหน — ยกเลิกบิลต้องคืนแบบเดียวกัน
            // (หน้าขายใส่รหัสสินค้าไว้ใน imei_sold ให้เครื่องที่ไม่มี IMEI ด้วย ถ้าเดาจาก imei_sold จะคืนรหัสสินค้าเข้า imeis กลายเป็น IMEI ปลอม)
            item.stock_mode = deductOpts.imei ? 'imei' : 'qty';
            // เป็นเครื่องไหม ณ วันขาย — นับแบบเดียวกับหน้าขาย (หน่วย "เครื่อง" ที่ไม่ใช่ของแถม)
            {
                const unitDoc = product.unit_id ? mdItems.maps.productUnits.get(String(product.unit_id)) : null;
                item.is_device = !item.is_gift && !!unitDoc && unitDoc.name === 'เครื่อง';
            }

            // Movement: ขายออก — บันทึก IMEI เฉพาะที่ตัดออกจาก imeis จริง
            const imeiList = deductOpts.imei ? [deductOpts.imei] : [];
            await createMovementsForItem({
                productId: product._id,
                action: 'ขายออก',
                fromBranch: targetBranchId,
                toBranch: null,
                referenceNo: receipt_number,
                createdBy: req.user.employee_id,
                transitHours: 0,
                imeis: imeiList,
                quantity: imeiList.length > 0 ? imeiList.length : item.quantity
            });
        }

        // ซื้อสด: หน้าขายส่ง "เงินที่ลูกค้ายื่นมา" (รวมเงินทอน) — เก็บเฉพาะเงินที่ร้านได้จริง
        // ส่วนที่เกินยอดบิลคือเงินทอน ทอนเป็นเงินสดก่อน ขาดค่อยหักจากเงินโอน (หลักเดียวกับบิลจัดไฟแนนซ์ฝั่งหน้าขาย)
        let saleCash = Math.max(0, Number(cash_amount) || 0);
        let saleTransfer = Math.max(0, Number(transfer_amount) || 0);
        if ((payment_type || payment_method) !== 'จัดไฟแนนซ์') {
            const saleChange = Math.round((saleCash + saleTransfer - (Number(total_amount) || 0)) * 100) / 100;
            if (saleChange > 0) {
                const fromCash = Math.min(saleCash, saleChange);
                saleCash = Math.round((saleCash - fromCash) * 100) / 100;
                saleTransfer = Math.max(0, Math.round((saleTransfer - (saleChange - fromCash)) * 100) / 100);
            }
        }

        // บันทึกรายการขาย
        const newTransaction = new Transaction({
            receipt_number,
            branch_id: targetBranchId || null,
            employee_id: req.user.employee_id, // เก็บ ID พนักงานที่ขาย
            items: normalizedItems,
            total_amount: Number(total_amount) || 0,
            payment_method,
            down_payment: Number(down_payment) || 0,
            payment_type: payment_type || payment_method,
            cash_amount: saleCash,
            transfer_amount: saleTransfer,
            finance_company: finance_company || '',
            // ล็อกเรตค่าคอมของไฟแนนซ์เจ้านี้ ณ ตอนขาย (เฉพาะบิลจัดไฟแนนซ์)
            commission_snapshot: await (async () => {
                if ((payment_type || payment_method) !== 'จัดไฟแนนซ์' || !finance_company) return null;
                const mdSnap = await mdCache.get();
                const fc = mdSnap.maps.financeCompanies.get(String(finance_company)) ||
                    mdSnap.lists.financeCompanies.find(c => c.name === finance_company) || null;
                return buildCommissionSnapshot(fc);
            })(),
            finance_payment_day: Number(finance_payment_day) || 0,
            finance_months: Number(finance_months) || 0,
            finance_down_payment_cash: Number(finance_down_payment_cash) || 0,
            finance_down_payment_transfer: Number(finance_down_payment_transfer) || 0,
            finance_fee_cash: Number(finance_fee_cash) || 0,
            finance_fee_transfer: Number(finance_fee_transfer) || 0,
            // เงินที่รับหน้าร้านเกินดาวน์ + ค่าธรรมเนียม (บิลไฟแนนซ์เท่านั้น) — บิลซื้อสดไม่ตั้งฟิลด์
            ...((payment_type || payment_method) === 'จัดไฟแนนซ์'
                ? { finance_extra_cash: financeExtraCash, finance_extra_transfer: financeExtraTransfer }
                : {}),
            contract_fee: Number(contract_fee) || 0,
            icloud_fee: Number(icloud_fee) || 0,
            member_id: member_id || null,
            applied_deposit_id: applied_deposit_id || null,
            applied_deposit_amount: Number(applied_deposit_amount) || 0,
            // ส่วนลดท้ายบิลที่แคชเชียร์กรอก — เก็บไว้ลงบัญชี (ยอดสุทธิถูกบีบเป็น 0 เมื่อมัดจำเกินยอดบิล ย้อนคำนวณส่วนลดไม่ได้)
            // ไม่ส่งมา (client เก่า) = ไม่ตั้งฟิลด์ ให้ตัวบันทึกยอดย้อนคำนวณจากยอดบิลเหมือนบิลเก่า
            ...(discount_amount !== undefined && discount_amount !== null && discount_amount !== ''
                ? { discount_amount: Math.max(0, Number(discount_amount) || 0) }
                : {}),
            // ส่วนลดที่หักจากค่าเครื่อง (บิลไฟแนนซ์ที่มีอุปกรณ์เสริม) — ไม่ส่งมา = ทั้งก้อนเป็นของเครื่อง
            ...((payment_type || payment_method) === 'จัดไฟแนนซ์' && discount_device !== undefined && discount_device !== null && discount_device !== ''
                ? { discount_device: Math.max(0, Number(discount_device) || 0) }
                : {}),
            // VAT: ราคาในบิลรวม VAT แล้ว — เซิร์ฟเวอร์คำนวณยอดภาษีเอง (ยอดสุทธิ × 7/107) ไม่เชื่อค่าที่ client ส่งมา
            // ไม่ส่งมา/ค่าแปลก = ไม่มี VAT
            ...(() => {
                const vt = ['NO_VAT', 'VAT_0', 'VAT_7'].includes(vat_type) ? vat_type : 'NO_VAT';
                const netTotal = Number(total_amount) || 0;
                return {
                    vat_type: vt,
                    vat_amount: vt === 'VAT_7' ? Math.round(netTotal * 7 / 107 * 100) / 100 : 0
                };
            })(),
            // ซื้อสด = รับเงินครบหน้าร้านแล้ว / จัดไฟแนนซ์ = รอไฟแนนซ์โอนเงินเข้ามา (ฝ่ายบัญชีเป็นคนกดยืนยันทีหลัง)
            payment_proof_kind: proofKind || '',
            payment_proof_urls: paymentProofUrls,
            payment_status: resolveDefaultPaymentStatus(payment_type || payment_method),
            // ซื้อสดรับเงินครบหน้าร้าน -> คนที่ขายคือคนบันทึกว่า "ชำระแล้ว" (แสดงในหน้าตรวจสอบออเดอร์)
            // จัดไฟแนนซ์ยังไม่ชำระ จึงยังไม่มีผู้บันทึกจนกว่าฝ่ายบัญชีจะกดยืนยัน
            ...(resolveDefaultPaymentStatus(payment_type || payment_method) === 'ชำระแล้ว'
                ? { payment_status_updated_by: req.user.employee_id, payment_status_updated_at: now }
                : {}),
            created_at: now
        });

        const savedTransaction = await newTransaction.save();
        proofUrlsToClean = []; // บิลบันทึกแล้ว รูปหลักฐานต้องอยู่ต่อ
        releaseDeposit = async () => { }; // บิลบันทึกแล้ว ใบมัดจำที่จองไว้ต้องคงสถานะ "สำเร็จ"
        deductedItems.length = 0; // และสต็อกที่ตัดไปต้องคงไว้ด้วย

        // ใบมัดจำถูกจอง/เปลี่ยนเป็น "สำเร็จ" ไปแล้วก่อนตัดสต็อก — ที่นี่เหลือแค่บันทึกประวัติ
        if (applied_deposit_id) {
            await logActivity(req, 'UPDATE', 'DEPOSIT', `หักยอดมัดจำใบจอง ในรายการขาย ${receipt_number}`, null, applied_deposit_id);
        }

        // ===================================================================
        // Split-Accounting for Financing (การแยกบัญชีจัดไฟแนนซ์)
        // ===================================================================
        if (payment_method === 'จัดไฟแนนซ์' || payment_type === 'จัดไฟแนนซ์') {
            const itemsSubtotal = normalizedItems.reduce((sum, item) => sum + (item.price * item.quantity), 0);
            // ค่าเครื่องคิดด้วยกฎเดียวกับตอนแก้บิล (financeDevicesTotal) — ไม่งั้นแก้บิลแล้วยอดเงินสดรับ/ยอดไฟแนนซ์เปลี่ยนเอง
            const mdFin = await mdCache.get();
            const finProducts = await Product.find({ _id: { $in: normalizedItems.map(i => i.product_id).filter(Boolean) } }).select('unit_id').lean();
            const finUnitOf = new Map(finProducts.map(p => {
                const u = p.unit_id ? mdFin.maps.productUnits.get(String(p.unit_id)) : null;
                return [String(p._id), u ? u.name : ''];
            }));
            const devicesTotal = financeDevicesTotal(normalizedItems, it => (it.product_id ? (finUnitOf.get(String(it.product_id)) || '') : ''));

            const inferredDiscount = Math.max(0, itemsSubtotal + (Number(contract_fee) || 0) + (Number(icloud_fee) || 0) - (Number(total_amount) || 0));
            const netDevicesTotal = Math.max(0, devicesTotal - deviceDeduction(inferredDiscount, discount_amount, discount_device));
            const finalFinancedAmount = Math.max(0, netDevicesTotal - (Number(down_payment) || 0));
            const immediateCash = Math.max(0, (Number(total_amount) || 0) - finalFinancedAmount);

            // 1. Immediately create a CashMovement record for immediate cash collected
            const dateStr = now.getFullYear() +
                String(now.getMonth() + 1).padStart(2, '0') +
                String(now.getDate()).padStart(2, '0');
            const todayStart = new Date(now); todayStart.setHours(0, 0, 0, 0);
            const todayEnd = new Date(now); todayEnd.setHours(23, 59, 59, 999);
            const txn_id = await nextDocNo(CashMovement, 'transaction_id', `TXN-${dateStr}-`);

            const cashMove = new CashMovement({
                transaction_id: txn_id,
                type: 'รายรับ',
                category: 'ขายสินค้า',
                amount: immediateCash,
                reference_id: savedTransaction._id,
                recorded_by: req.user.employee_id,
                created_at: now
            });
            await cashMove.save();

            // 2. Create the FinanceReceivable queue tracking entry with remaining balance as financed_amount
            const financeReceivable = new FinanceReceivable({
                transaction_id: savedTransaction._id,
                finance_company: finance_company || '',
                total_finance_price: Number(total_amount) || 0,
                down_payment: Number(down_payment) || 0,
                icloud_fee: Number(icloud_fee) || 0,
                contract_fee: Number(contract_fee) || 0,
                financed_amount: finalFinancedAmount,
                status: 'รออนุมัติ', // stays in รออนุมัติ / ค้างโอน
                recorded_by: req.user.employee_id
            });
            await financeReceivable.save();
        }

        // บันทึกยอดเข้า-ออกต่อรายการ (อยู่หลังสร้างลูกหนี้ไฟแนนซ์แล้ว เพราะยอดไฟแนนซ์อ่านจากเอกสารนั้น)
        queueAcctRefresh('transaction', savedTransaction._id);
        if (applied_deposit_id) queueAcctRefresh('deposit', applied_deposit_id); // ใบมัดจำเพิ่งเปลี่ยนเป็น "สำเร็จ" และผูกกับบิลนี้

        // Log successful transaction
        // ขายแทนสาขาอื่น / เลือกวันเวลาขาย — ระบุไว้ในประวัติให้ตรวจย้อนได้ว่าใครทำแทนใคร
        const overrideNote = [
            saleBranchOverride && saleBranchOverride !== userBranchId ? `ขายแทนสาขา ${((await mdCache.get()).maps.branches.get(saleBranchOverride) || {}).name || saleBranchOverride}` : '',
            saleDateOverride ? `วันเวลาขาย ${saleDateOverride.toLocaleString('th-TH', { timeZone: 'Asia/Bangkok' })}` : ''
        ].filter(Boolean).join(' · ');
        await logActivity(req, 'CREATE', 'POS', `ทำรายการขายสำเร็จ เลขที่ใบเสร็จ ${receipt_number} ยอดรวม ฿${total_amount}${overrideNote ? ` (${overrideNote})` : ''}`, receipt_number, savedTransaction._id);

        // ราคาที่ขายจริงไม่ตรงกับราคาตั้ง (แคชเชียร์แก้ราคา หรือกดเป็นของแถม = 0) — เก็บร่องรอยแยกไว้ให้ตรวจย้อนหลังได้
        const priceOverrides = normalizedItems.filter(it => Math.abs((Number(it.price) || 0) - (Number(it.list_price) || 0)) > 0.005);
        if (priceOverrides.length > 0) {
            const desc = priceOverrides
                .map(it => `${it.product_name || 'สินค้า'}${it.imei_sold ? ` (IMEI ${it.imei_sold})` : ''}: ราคาตั้ง ฿${(Number(it.list_price) || 0).toLocaleString()} → ขาย ฿${(Number(it.price) || 0).toLocaleString()}`)
                .join(', ');
            await logActivity(req, 'UPDATE', 'POS', `แก้ราคาขายในบิล ${receipt_number}: ${desc}`, receipt_number, savedTransaction._id, {
                items: priceOverrides.map(it => ({ product_id: it.product_id, imei: it.imei_sold || '', list_price: it.list_price, sold_price: it.price, quantity: it.quantity }))
            });
        }

        console.log(`[POS] ทำรายการขายสำเร็จ - ใบเสร็จ: ${receipt_number} | ยอดรวม: ฿${total_amount}`);

        res.status(201).json({
            success: true,
            message: 'ทำรายการขายสำเร็จ',
            data: savedTransaction
        });

    } catch (error) {
        await rollbackSale();
        console.error('API Error POST /api/transactions:', error);
        res.status(500).json({
            success: false,
            message: 'เกิดข้อผิดพลาดในการทำรายการขาย กรุณาลองใหม่อีกครั้ง'
        });
    }
});

// บิลที่ไม่ได้เลือกสมาชิกแต่มาจากใบมัดจำ → แนบชื่อ/เบอร์ผู้มัดจำ (deposit_customer) ไว้แสดงผลเท่านั้น ไม่บันทึกลงบิล
// จับคู่ได้สองทาง: บิลจากหน้าขายมี applied_deposit_id · บิลส่งมอบจากหน้ามัดจำ ใบมัดจำจำเลขบิลไว้ใน bill_number
const attachDepositCustomer = async (bills) => {
    const targets = (bills || []).filter(b => b && !b.member_id);
    if (!targets.length) return;
    try {
        const ids = targets.map(b => b.applied_deposit_id).filter(Boolean);
        const receipts = targets.map(b => b.receipt_number).filter(Boolean);
        const deposits = await Deposit.find({ $or: [{ _id: { $in: ids } }, { bill_number: { $in: receipts } }] })
            .select('customer_name customer_phone bill_number').lean();
        if (!deposits.length) return;
        const byId = new Map(deposits.map(d => [String(d._id), d]));
        const byBill = new Map(deposits.filter(d => d.bill_number).map(d => [d.bill_number, d]));
        targets.forEach(b => {
            const dep = (b.applied_deposit_id && byId.get(String(b.applied_deposit_id))) || byBill.get(b.receipt_number);
            if (dep && dep.customer_name) b.deposit_customer = { name: dep.customer_name, phone: dep.customer_phone || '' };
        });
    } catch (e) {
        // หาชื่อไม่ได้ก็ส่งบิลตามปกติ
        console.error('[attachDepositCustomer] ดึงชื่อผู้มัดจำไม่สำเร็จ:', e.message);
    }
};

// เงินสด/เงินโอนที่ร้านรับจริงต่อบิล (แหล่งเดียวให้หน้าจอใช้ ไม่ต้องคำนวณซ้ำฝั่งเบราว์เซอร์)
// บิลไฟแนนซ์ = ดาวน์ + ค่าธรรมเนียม (splitFinanceReceived) + เงินที่รับหน้าร้านเพิ่ม · บิลซื้อสด = cash_amount / transfer_amount ตามเดิม
const attachReceivedSplit = (t) => {
    if ((t.payment_type || t.payment_method) === 'จัดไฟแนนซ์') {
        const fees = (Number(t.contract_fee) || 0) + (Number(t.icloud_fee) || 0);
        const s = splitFinanceReceived(t, (Number(t.down_payment) || 0) + fees);
        t.received_cash = Math.round((s.cash + (Number(t.finance_extra_cash) || 0)) * 100) / 100;
        t.received_transfer = Math.round((s.transfer + (Number(t.finance_extra_transfer) || 0)) * 100) / 100;
    } else {
        t.received_cash = Number(t.cash_amount) || 0;
        t.received_transfer = Number(t.transfer_amount) || 0;
    }
    return t;
};

// GET /api/transactions
// หน้าที่: ดึงประวัติรายการขายทั้งหมด รองรับการกรองข้อมูล
router.get('/transactions', async (req, res) => {
    try {
        // รายการบิลขายทั้งหมดใช้เฉพาะหน้าประวัติการขาย (บิลเดี่ยว /transactions/:id ไม่ได้ผูกสิทธิ์นี้
        // เพราะหน้าตรวจสอบออเดอร์และใบเสร็จหลังขายก็เรียกใช้)
        if (!req.user.permissions.view_sales_history) {
            return res.status(403).json({ success: false, message: 'ไม่มีสิทธิ์ดูประวัติการขาย' });
        }
        const { date, search, employee_id, payment_type, status, startDate, endDate } = req.query;
        let filter = {};

        // Date filtering (presets or custom date range)
        if (startDate || endDate) {
            filter.created_at = {};
            if (startDate) {
                const start = new Date(startDate);
                start.setHours(0, 0, 0, 0);
                filter.created_at.$gte = start;
            }
            if (endDate) {
                const end = new Date(endDate);
                end.setHours(23, 59, 59, 999);
                filter.created_at.$lte = end;
            }
        } else if (date) {
            const now = new Date();
            const todayStart = new Date(now);
            todayStart.setHours(0, 0, 0, 0);
            const todayEnd = new Date(now);
            todayEnd.setHours(23, 59, 59, 999);

            if (date === 'today') {
                filter.created_at = { $gte: todayStart, $lte: todayEnd };
            } else if (date === 'week') {
                const weekStart = new Date(todayStart);
                weekStart.setDate(weekStart.getDate() - weekStart.getDay());
                filter.created_at = { $gte: weekStart, $lte: todayEnd };
            } else if (date === 'month') {
                const monthStart = new Date(todayStart);
                monthStart.setDate(1);
                filter.created_at = { $gte: monthStart, $lte: todayEnd };
            }
        }

        // สาขา: ต้องผ่าน getRequestedBranchId เสมอ — คนที่ไม่มีสิทธิ์เลือกสาขาเห็นเฉพาะบิลสาขาตัวเอง
        const branchScope = getRequestedBranchId(req);
        if (!branchScope) {
            return res.status(403).json({ success: false, message: 'บัญชีนี้ยังไม่ได้ผูกกับสาขา จึงดูประวัติการขายไม่ได้' });
        }
        if (branchScope !== 'ALL') {
            filter.branch_id = branchScope;
        }

        // Employee filtering
        if (employee_id) {
            filter.employee_id = employee_id;
        }

        // Payment type filtering
        if (payment_type) {
            filter.payment_type = payment_type;
        }

        // Status filtering
        if (status) {
            filter.status = status;
        }

        // Search filtering (receipt_number, items.imei_sold, items.product_name, or member details)
        if (search) {
            const searchRegex = { $regex: escapeRegexText(search), $options: 'i' };
            const orQuery = [
                { receipt_number: searchRegex },
                { 'items.imei_sold': searchRegex },
                { 'items.product_name': searchRegex }
            ];

            // Match member by name or phone
            const matchingMembers = await Member.find({
                $or: [
                    { first_name: searchRegex },
                    { last_name: searchRegex },
                    { phone: searchRegex }
                ]
            }).select('_id').lean();

            if (matchingMembers.length > 0) {
                orQuery.push({ member_id: { $in: matchingMembers.map(m => m._id) } });
            }

            filter.$or = orQuery;
        }

        // Pagination แบบไม่ทำลาย backward compat: ไม่ส่ง page/limit มา = คืนพฤติกรรมเดิม (ทั้งหมด)
        // ส่งมาก็จะได้ query.limit(...) ไปทำงานที่ DB แทนการโอนข้อมูลทั้งหมดมา filter ที่ frontend
        const page = parseInt(req.query.page, 10);
        const limit = parseInt(req.query.limit, 10);
        const usePagination = Number.isInteger(page) && page > 0 && Number.isInteger(limit) && limit > 0;

        let transactionsQuery = Transaction.find(filter)
            .populate('branch_id', 'name')
            .populate('employee_id', 'name emp_id')
            .populate('items.product_id', 'name product_code')
            .populate('member_id', 'first_name last_name phone')
            .sort({ created_at: -1 });

        if (usePagination) {
            transactionsQuery = transactionsQuery.skip((page - 1) * limit).limit(limit);
        }

        const [transactions, total] = await Promise.all([
            transactionsQuery.lean(),
            usePagination ? Transaction.countDocuments(filter) : Promise.resolve(null)
        ]);

        const financeCompanies = await FinanceCompany.find({}).lean();
        const companyMap = {};
        financeCompanies.forEach(c => {
            companyMap[c._id.toString()] = c.name;
        });

        const resolvedTransactions = transactions.map(doc => {
            if (companyMap[doc.finance_company]) {
                doc.finance_company = companyMap[doc.finance_company];
            }
            return attachReceivedSplit(doc);
        });
        await attachDepositCustomer(resolvedTransactions);

        res.status(200).json({
            success: true,
            message: 'ดึงข้อมูลรายการขายสำเร็จ',
            data: resolvedTransactions,
            ...(usePagination ? { pagination: { page, limit, total } } : {})
        });
    } catch (error) {
        console.error('API Error GET /api/transactions:', error);
        res.status(500).json({
            success: false,
            message: 'เกิดข้อผิดพลาดในการดึงข้อมูลรายการขาย'
        });
    }
});

// GET /api/transactions/:id - ดึงข้อมูลรายการขายรายใบ
router.get('/transactions/:id', async (req, res) => {
    try {
        const transaction = await Transaction.findById(req.params.id)
            .populate('branch_id')
            .populate('employee_id', 'name emp_id role')
            .populate('items.product_id', 'name product_code condition_id model_origin')
            .populate('member_id', 'prefix first_name last_name first_name_en last_name_en phone address citizen_id member_number')
            .populate('cancelled_by', 'name')
            .lean();

        if (!transaction) {
            return res.status(404).json({ success: false, message: 'ไม่พบรายการที่ต้องการ' });
        }

        // บิลของสาขาอื่นห้ามเปิดดู (มีชื่อ เบอร์ และเลขบัตรลูกค้า) เว้นแต่มีสิทธิ์ดูข้ามสาขา
        const branchScope = getRequestedBranchId(req);
        const txnBranchId = transaction.branch_id ? String(transaction.branch_id._id || transaction.branch_id) : '';
        if (branchScope !== 'ALL' && (!branchScope || txnBranchId !== String(branchScope))) {
            return res.status(403).json({ success: false, message: 'คุณไม่มีสิทธิ์ดูบิลของสาขาอื่น' });
        }

        const doc = transaction;
        if (doc.finance_company && mongoose.Types.ObjectId.isValid(doc.finance_company)) {
            const fc = await FinanceCompany.findById(doc.finance_company).lean();
            if (fc) {
                doc.finance_company = fc.name;
            }
        }

        // มัดจำที่หักในบิล + ส่วนลดท้ายบิล สำหรับ popup รายละเอียดบิล · ใช้ analyzeBill ตัวเดียวกับยอดบัญชี (รวมบิลที่ส่งมอบจากหน้ามัดจำ)
        // คำนวณไม่ได้ก็ส่งบิลตามปกติ แค่ไม่มีสองฟิลด์นี้
        try {
            // doc.items[].product_id ถูก populate เป็นออบเจกต์แล้ว แต่สูตรบัญชีค้นสินค้าด้วย id → ส่งสำเนาที่ย้อนเป็น id
            const forCalc = { ...doc, items: (doc.items || []).map(it => ({ ...it, product_id: it.product_id && it.product_id._id ? it.product_id._id : it.product_id })) };
            const ctx = await loadTransactionContext([forCalc]);
            const a = analyzeBill(forCalc, ctx);
            doc.deposit_applied_display = Math.round((a.posDeposit + a.completeApplied) * 100) / 100;
            doc.discount_display = a.discount;
        } catch (e) {
            console.error('[transactions/:id] คำนวณมัดจำ/ส่วนลดสำหรับแสดงผลไม่สำเร็จ:', e.message);
        }
        attachReceivedSplit(doc);
        await attachDepositCustomer([doc]);
        // สภาพเครื่อง/ชนิดโมเดลของแต่ละรายการ (popup บิล, จัดการบิล, แก้ไขบิล) — สินค้า populate มาแล้ว แค่เปิดชื่อสภาพจากแคช
        const mdTx = await mdCache.get();
        (doc.items || []).forEach(it => {
            const p = it.product_id;
            if (!p || typeof p !== 'object') return;
            const c = p.condition_id ? mdTx.maps.productConditions.get(String(p.condition_id)) : null;
            it.condition_name = c && c.name ? c.name : '';
            it.model_origin = p.model_origin || '';
        });

        res.status(200).json({ success: true, data: doc });
    } catch (error) {
        console.error('API Error GET /api/transactions/:id:', error);
        res.status(500).json({ success: false, message: 'เกิดข้อผิดพลาดในการดึงข้อมูลรายการขาย' });
    }
});

// ==========================================
// Order Verification APIs (ตรวจสอบออเดอร์ — ฝ่ายบัญชี)
// ==========================================

// GET /api/order-verifications
// หน้าที่: รายการบิลขายพร้อมชีทคำนวณรายได้ต่อบิล ให้ฝ่ายบัญชีตรวจว่าพนักงานกรอกข้อมูลถูกต้องไหม
router.get('/order-verifications', async (req, res) => {
    try {
        if (!req.user || !req.user.permissions || !req.user.permissions.verify_orders) {
            return res.status(403).json({ success: false, message: 'คุณไม่มีสิทธิ์ตรวจสอบออเดอร์' });
        }

        const { date, search, employee_id, payment_type, payment_status, product_type, startDate, endDate } = req.query;
        const filter = {};

        // ช่วงวันที่ — ตีความชุดเดียวกับ /transactions เพื่อให้ตัวกรองสองหน้าให้ผลตรงกัน
        if (startDate || endDate) {
            filter.created_at = {};
            if (startDate) {
                const start = new Date(startDate);
                start.setHours(0, 0, 0, 0);
                filter.created_at.$gte = start;
            }
            if (endDate) {
                const end = new Date(endDate);
                end.setHours(23, 59, 59, 999);
                filter.created_at.$lte = end;
            }
        } else if (date) {
            const now = new Date();
            const todayStart = new Date(now);
            todayStart.setHours(0, 0, 0, 0);
            const todayEnd = new Date(now);
            todayEnd.setHours(23, 59, 59, 999);

            if (date === 'today') {
                filter.created_at = { $gte: todayStart, $lte: todayEnd };
            } else if (date === 'week') {
                const weekStart = new Date(todayStart);
                weekStart.setDate(weekStart.getDate() - weekStart.getDay());
                filter.created_at = { $gte: weekStart, $lte: todayEnd };
            } else if (date === 'month') {
                const monthStart = new Date(todayStart);
                monthStart.setDate(1);
                filter.created_at = { $gte: monthStart, $lte: todayEnd };
            }
        }

        // สาขา: ต้องผ่าน getRequestedBranchId เสมอ (กติกาโดเมน — ห้ามอ่าน req.query.branch_id ตรงๆ)
        const branchScope = getRequestedBranchId(req);
        if (branchScope && branchScope !== 'ALL') filter.branch_id = branchScope;

        if (employee_id) filter.employee_id = employee_id;
        if (payment_type) filter.payment_type = payment_type;

        if (search) {
            const searchRegex = { $regex: escapeRegexText(search), $options: 'i' };
            const orQuery = [
                { receipt_number: searchRegex },
                { 'items.imei_sold': searchRegex },
                { 'items.product_name': searchRegex }
            ];
            const matchingMembers = await Member.find({
                $or: [{ first_name: searchRegex }, { last_name: searchRegex }, { phone: searchRegex }]
            }).select('_id').lean();
            if (matchingMembers.length > 0) {
                orQuery.push({ member_id: { $in: matchingMembers.map(m => m._id) } });
            }
            filter.$or = orQuery;
        }

        const transactions = await Transaction.find(filter)
            .populate('employee_id', 'name emp_id')
            .populate('member_id', 'prefix first_name last_name phone')
            .sort({ created_at: -1 })
            .lean();

        // เก็บ id ให้ครบก่อนแล้วยิง $in รอบเดียว — ห้าม await ใน loop (กติกา performance ใน CLAUDE.md)
        const productIds = [];
        const txnIds = [];
        const updaterIds = new Set(); // คนที่บันทึกสถานะการชำระเงิน/สถานะดำเนินการ
        const depositIds = []; // ใบมัดจำที่นำมาหักในบิล — ใช้ดึงชื่อลูกค้าเมื่อบิลไม่ได้ผูกสมาชิก
        transactions.forEach(t => {
            txnIds.push(t._id);
            if (t.applied_deposit_id) depositIds.push(t.applied_deposit_id);
            (t.items || []).forEach(it => { if (it.product_id) productIds.push(it.product_id); });
            if (t.payment_status_updated_by) updaterIds.add(String(t.payment_status_updated_by));
            // บิลซื้อสดเก่า (ก่อนมีการบันทึกผู้ขายเป็นผู้บันทึก) ต้องใช้ข้อมูลพนักงานขายแทน
            if (t.employee_id && t.employee_id._id) updaterIds.add(String(t.employee_id._id));
            if (t.verify_status_updated_by) updaterIds.add(String(t.verify_status_updated_by));
        });

        const [md, products, receivables, updaters, appliedDeposits] = await Promise.all([
            mdCache.get(),
            productIds.length
                ? Product.find({ _id: { $in: productIds } }).select('product_code type_id color_id unit_id cost_price condition_id model_origin').lean()
                : Promise.resolve([]),
            txnIds.length
                ? FinanceReceivable.find({ transaction_id: { $in: txnIds } }).lean()
                : Promise.resolve([]),
            updaterIds.size
                ? Employee.find({ _id: { $in: [...updaterIds] } }).select('name role branch_id').lean()
                : Promise.resolve([]),
            depositIds.length
                ? Deposit.find({ _id: { $in: depositIds } }).select('customer_name customer_phone').lean()
                : Promise.resolve([])
        ]);
        const depositMap = new Map(appliedDeposits.map(d => [String(d._id), d]));

        const { maps, lists } = md;
        const updaterMap = new Map(updaters.map(e => [String(e._id), e]));
        // ผู้บันทึกสถานะ: ชื่อ ตำแหน่ง สาขา (ข้อมูลพนักงานปัจจุบัน) + เวลาที่บันทึก — ยังไม่เคยมีใครบันทึก = null
        const resolveUpdater = (empId, at) => {
            if (!empId) return null;
            const emp = updaterMap.get(String(empId));
            const branchDoc = emp && emp.branch_id ? maps.branches.get(String(emp.branch_id)) : null;
            return {
                name: emp ? emp.name : 'ไม่พบข้อมูลพนักงาน',
                role: emp ? (emp.role || '') : '',
                branch_name: branchDoc ? branchDoc.name : '',
                at: at || null
            };
        };
        const productMap = new Map(products.map(p => [String(p._id), p]));
        const receivableMap = new Map(receivables.map(r => [String(r.transaction_id), r]));

        let rows = transactions.map(t => {
            const rawItems = t.items || [];
            // เก็บ type_id ไว้นอก items เพราะ items เป็นรูป response ที่ frontend อ่านอยู่ — ที่นี่ใช้แค่คิดค่าคอมรายประเภท
            const itemTypeIds = rawItems.map(it => {
                const p = it.product_id ? productMap.get(String(it.product_id)) : null;
                return p && p.type_id ? String(p.type_id) : '';
            });

            const items = rawItems.map(it => {
                const p = it.product_id ? productMap.get(String(it.product_id)) : null;
                const typeDoc = p && p.type_id ? maps.productTypes.get(String(p.type_id)) : null;
                const colorDoc = p && p.color_id ? maps.productColors.get(String(p.color_id)) : null;
                const unitDoc = p && p.unit_id ? maps.productUnits.get(String(p.unit_id)) : null;
                const condDoc = p && p.condition_id ? maps.productConditions.get(String(p.condition_id)) : null;
                return {
                    product_name: it.product_name,
                    product_code: p ? (p.product_code || '') : '',
                    imei_sold: it.imei_sold || '',
                    quantity: Number(it.quantity) || 1,
                    price: Number(it.price) || 0,
                    cost_price: p ? (Number(p.cost_price) || 0) : 0,
                    is_gift: it.is_gift === true,
                    is_device: typeof it.is_device === 'boolean' ? it.is_device : null,
                    type_name: typeDoc ? typeDoc.name : '',
                    color_name: colorDoc ? colorDoc.name : '',
                    unit_name: unitDoc ? unitDoc.name : '',
                    condition_name: condDoc ? condDoc.name : '',
                    model_origin: p ? (p.model_origin || '') : ''
                };
            });

            // "ราคาเต็ม" = ราคาเดิมของเครื่องในบิล — นับเฉพาะหน่วย "เครื่อง" แบบเดียวกับที่ POS ใช้คิดยอดจัดไฟแนนซ์
            // (สินค้าที่ product ถูกลบไปแล้วจะไม่มี unit_name จึงถอยไปดูว่ามี IMEI ไหมแทน)
            const deviceItems = items
                .map((it, i) => ({ ...it, type_id: itemTypeIds[i] }))
                .filter(it => (it.is_device !== null
                    ? it.is_device
                    : (!it.is_gift && (it.unit_name === 'เครื่อง' || (!it.unit_name && !!it.imei_sold)))));

            // finance_company เก็บได้ทั้ง _id และชื่อที่พนักงานพิมพ์เอง จึงหาแบบ id ก่อนแล้วค่อยเทียบชื่อ
            const fcDoc = t.finance_company
                ? (maps.financeCompanies.get(String(t.finance_company)) ||
                    lists.financeCompanies.find(c => c.name === t.finance_company) || null)
                : null;

            const receivable = receivableMap.get(String(t._id)) || null;
            const branchDoc = t.branch_id ? maps.branches.get(String(t.branch_id)) : null;
            const paymentType = t.payment_type || t.payment_method;
            // ส่วนลดท้ายบิล: POS ไม่ได้เก็บเป็นฟิลด์ เก็บแค่ยอดสุทธิใน total_amount
            // สูตรตอนขายคือ total = รายการสินค้า - ส่วนลด - มัดจำ + ค่าใบสัญญา + ค่าระบบ จึงย้อนกลับหาส่วนลดได้
            // (ตรวจกับบิลเก่าทั้งหมดแล้วได้ 0 ตรงกัน — ติดลบถือว่าไม่มีส่วนลด)
            const itemsSubtotal = items.filter(it => !it.is_gift).reduce((sum, it) => sum + it.price * it.quantity, 0);
            const discountAmount = Math.max(0, Math.round((itemsSubtotal
                + (Number(t.contract_fee) || 0) + (Number(t.icloud_fee) || 0)
                - (Number(t.applied_deposit_amount) || 0) - (Number(t.total_amount) || 0)) * 100) / 100);
            const financeSheet = buildOrderFinanceSheet(t, deviceItems, fcDoc, receivable);
            // บิลผ่อน: เงินสด + เงินโอน ต้องเท่ากับเงินรับรวม (ดาวน์ + ค่าใบสัญญา + ค่าระบบ) — ไม่ใช่แค่ดาวน์
            const financeSplit = paymentType === 'จัดไฟแนนซ์'
                ? splitFinanceReceived(t, financeSheet.received_total)
                : null;

            return {
                _id: t._id,
                receipt_number: t.receipt_number,
                created_at: t.created_at,
                branch_name: branchDoc ? branchDoc.name : '-',
                employee_name: t.employee_id ? t.employee_id.name : '-',
                // ชื่อลูกค้า: สมาชิกที่ผูกกับบิลก่อน ถ้าไม่มี (ขายหน้าร้านไม่ได้เลือกสมาชิก) ใช้ชื่อในใบมัดจำที่นำมาหัก
                customer_name: t.member_id
                    ? `${t.member_id.prefix || ''}${t.member_id.first_name || ''} ${t.member_id.last_name || ''}`.trim()
                    : ((depositMap.get(String(t.applied_deposit_id)) || {}).customer_name || ''),
                customer_phone: t.member_id
                    ? (t.member_id.phone || '')
                    : ((depositMap.get(String(t.applied_deposit_id)) || {}).customer_phone || ''),
                status: t.status,
                payment_status: resolvePaymentStatus(t, receivable),
                verify_status: t.verify_status || 'รอตรวจสอบ',
                payment_type: paymentType,
                is_financing: paymentType === 'จัดไฟแนนซ์',
                finance_company_name: fcDoc ? fcDoc.name : (t.finance_company || ''),
                finance_months: Number(t.finance_months) || 0,
                total_amount: Number(t.total_amount) || 0,
                discount_amount: discountAmount,
                vat_type: t.vat_type || 'NO_VAT',
                vat_amount: Number(t.vat_amount) || 0,
                // รูปแบบการชำระเงินของลูกค้า — บิลผ่อนแยกเงินรับรวมเป็นสด/โอน ส่วนบิลซื้อสดใช้ยอดหลัก
                // บิลผ่อนรวมเงินที่รับหน้าร้านเพิ่ม (เช่น ค่าอุปกรณ์เสริม) ด้วย ให้ตรงกับหน้าสรุปรายวันและยอดในบัญชี
                cash_amount: financeSplit ? financeSplit.cash + (Number(t.finance_extra_cash) || 0) : (Number(t.cash_amount) || 0),
                transfer_amount: financeSplit ? financeSplit.transfer + (Number(t.finance_extra_transfer) || 0) : (Number(t.transfer_amount) || 0),
                // ยอดรวมของเงินที่รับหน้าร้านเพิ่ม (บิลผ่อน) — หน้าจอบวกกับ "เงินรับรวม" ให้เท่ากับเงินสด + เงินโอนที่โชว์ (สูตรชีทไฟแนนซ์ไม่แตะ)
                finance_extra_amount: financeSplit ? ((Number(t.finance_extra_cash) || 0) + (Number(t.finance_extra_transfer) || 0)) : 0,
                // เงินดาวน์แยกสด/โอน — ฝ่ายบัญชีแก้สองช่องนี้แทนการแก้ยอดดาวน์รวม
                // เงินรับหน้าร้านเพิ่มแยกสด/โอน — null = บิลเก่าที่ไม่มียอดส่วนนี้ (หน้าจอซ่อนช่อง)
                finance_extra_cash: financeSplit && t.finance_extra_cash != null ? Number(t.finance_extra_cash) || 0 : null,
                finance_extra_transfer: financeSplit && t.finance_extra_transfer != null ? Number(t.finance_extra_transfer) || 0 : null,
                // ค่าธรรมเนียมแยกสด/โอน — ฝ่ายบัญชีแก้ได้ (บิลที่ไม่ได้บันทึกไว้แสดงค่าที่ระบบประมาณ)
                fee_cash: financeSplit ? resolveFeeSplit(t).cash : 0,
                fee_transfer: financeSplit ? resolveFeeSplit(t).transfer : 0,
                down_payment_cash: financeSplit ? resolveDownSplit(t).cash : 0,
                down_payment_transfer: financeSplit ? resolveDownSplit(t).transfer : 0,
                applied_deposit_amount: Number(t.applied_deposit_amount) || 0,
                finance_paid_at: receivable ? (receivable.settled_at || null) : (t.finance_paid_at || null),
                verify_note: t.verify_note || '',
                // หลักฐานการชำระเงินหน้าร้าน (ลิงก์รูปบน Drive) — บิลเก่าไม่มี
                payment_proof_kind: t.payment_proof_kind || '',
                payment_proof_urls: Array.isArray(t.payment_proof_urls) ? t.payment_proof_urls : [],
                // บิลซื้อสดที่ยังไม่มีใครแก้สถานะ: ผู้บันทึก "ชำระแล้ว" คือพนักงานที่ขาย ณ เวลาที่ขาย
                payment_status_by: resolveUpdater(t.payment_status_updated_by, t.payment_status_updated_at)
                    || (paymentType !== 'จัดไฟแนนซ์' && t.employee_id && t.employee_id._id
                        ? resolveUpdater(t.employee_id._id, t.created_at)
                        : null),
                verify_status_by: resolveUpdater(t.verify_status_updated_by, t.verify_status_updated_at),
                // ฝ่ายบัญชีแก้ราคาเครื่องได้เฉพาะบิลที่มีเครื่องรายการเดียว — บิลที่ขายหลายเครื่อง
                // ระบบเดาไม่ได้ว่าจะลงราคาใหม่ให้เครื่องไหน จึงล็อกไว้แทนการเดา
                device_item_count: deviceItems.length,
                device_unit_price: deviceItems.length === 1 ? deviceItems[0].price : null,
                items,
                finance: financeSheet
            };
        });

        // ประเภทสินค้าไม่ได้เก็บอยู่บนบิล ต้อง join ก่อนถึงกรองได้ จึงกรองหลังประกอบแถวเสร็จ
        const typeFilter = (product_type || '').trim();
        if (typeFilter) rows = rows.filter(r => r.items.some(it => it.type_name === typeFilter));

        // สถานะการชำระเงินก็กรองที่นี่เช่นกัน เพราะบิลเก่ายังไม่มีฟิลด์นี้ใน DB (ตีความตอนอ่าน)
        if (payment_status) rows = rows.filter(r => r.payment_status === payment_status);

        res.status(200).json({
            success: true,
            message: 'ดึงข้อมูลตรวจสอบออเดอร์สำเร็จ',
            data: rows
        });
    } catch (error) {
        console.error('API Error GET /api/order-verifications:', error);
        res.status(500).json({ success: false, message: 'เกิดข้อผิดพลาดในการดึงข้อมูลตรวจสอบออเดอร์' });
    }
});

// PATCH /api/order-verifications/:id
// หน้าที่: ฝ่ายบัญชีอัปเดตสถานะการชำระเงิน / สถานะดำเนินการ / วันที่ไฟแนนซ์โอน / หมายเหตุ ของบิลนั้น
router.patch('/order-verifications/:id', async (req, res) => {
    try {
        if (!req.user || !req.user.permissions || !req.user.permissions.verify_orders) {
            return res.status(403).json({ success: false, message: 'คุณไม่มีสิทธิ์ตรวจสอบออเดอร์' });
        }

        const { payment_status, verify_status, finance_paid_at, verify_note, device_price, down_payment, down_payment_cash, down_payment_transfer, finance_extra_cash, finance_extra_transfer, fee_cash, fee_transfer } = req.body;
        if (payment_status && !['ยังไม่ชำระ', 'ชำระแล้ว'].includes(payment_status)) {
            return res.status(400).json({ success: false, message: 'สถานะการชำระเงินไม่ถูกต้อง' });
        }
        if (verify_status && !['รอตรวจสอบ', 'สำเร็จ'].includes(verify_status)) {
            return res.status(400).json({ success: false, message: 'สถานะดำเนินการไม่ถูกต้อง' });
        }
        if (device_price !== undefined && (!Number.isFinite(Number(device_price)) || Number(device_price) < 0)) {
            return res.status(400).json({ success: false, message: 'ราคาเครื่องต้องเป็นตัวเลขไม่ติดลบ' });
        }
        if (down_payment !== undefined && (!Number.isFinite(Number(down_payment)) || Number(down_payment) < 0)) {
            return res.status(400).json({ success: false, message: 'ราคาดาวน์ต้องเป็นตัวเลขไม่ติดลบ' });
        }
        for (const [v, label] of [[down_payment_cash, 'เงินดาวน์ (สด)'], [down_payment_transfer, 'เงินดาวน์ (โอน)']]) {
            if (v !== undefined && (!Number.isFinite(Number(v)) || Number(v) < 0)) {
                return res.status(400).json({ success: false, message: `${label}ต้องเป็นตัวเลขไม่ติดลบ` });
            }
        }
        const downSplitSent = down_payment_cash !== undefined || down_payment_transfer !== undefined;
        for (const [v, label] of [[finance_extra_cash, 'เงินรับหน้าร้านเพิ่ม (สด)'], [finance_extra_transfer, 'เงินรับหน้าร้านเพิ่ม (โอน)']]) {
            if (v !== undefined && v !== null && v !== '' && (!Number.isFinite(Number(v)) || Number(v) < 0)) {
                return res.status(400).json({ success: false, message: `${label}ต้องเป็นตัวเลขไม่ติดลบ` });
            }
        }
        const extraSent = finance_extra_cash !== undefined || finance_extra_transfer !== undefined;
        for (const [v, label] of [[fee_cash, 'ค่าธรรมเนียม (สด)'], [fee_transfer, 'ค่าธรรมเนียม (โอน)']]) {
            if (v !== undefined && (!Number.isFinite(Number(v)) || Number(v) < 0)) {
                return res.status(400).json({ success: false, message: `${label}ต้องเป็นตัวเลขไม่ติดลบ` });
            }
        }
        const feeSplitSent = fee_cash !== undefined || fee_transfer !== undefined;

        const txn = await Transaction.findById(req.params.id);
        if (!txn) {
            return res.status(404).json({ success: false, message: 'ไม่พบบิลที่ต้องการ' });
        }
        // บิลของสาขาอื่นห้ามแก้ — ฝั่ง GET กรองสาขาไว้แล้ว (ดูข้างบน) ฝั่งเขียนต้องกันด้วย
        // ไม่งั้นยิง id ของบิลสาขาอื่นเข้ามาตรงๆ ก็แก้ราคาเครื่อง/ยอดรวม/ลูกหนี้ไฟแนนซ์
        // และรายการเงินสดรับที่เข้า P&L ของสาขานั้นได้ ต้องเช็กก่อนเขียนทุกจุด
        const branchScope = getRequestedBranchId(req);
        if (branchScope && branchScope !== 'ALL' && String(txn.branch_id) !== String(branchScope)) {
            return res.status(403).json({ success: false, message: 'คุณไม่มีสิทธิ์แก้ไขบิลของสาขาอื่น' });
        }
        if (txn.status === 'ยกเลิกแล้ว') {
            return res.status(400).json({ success: false, message: 'บิลนี้ถูกยกเลิกแล้ว แก้ไขสถานะการชำระเงินไม่ได้' });
        }

        const receivable = await FinanceReceivable.findOne({ transaction_id: txn._id });
        const before = resolvePaymentStatus(txn, receivable);
        const paidAt = finance_paid_at ? new Date(finance_paid_at) : new Date();

        // ---------- แก้ราคาเครื่อง / ราคาดาวน์ ----------
        // ตัวเลขสองตัวนี้กระทบยอดรวมบิล เอกสารลูกหนี้ไฟแนนซ์ และรายการเงินสดรับที่เข้า P&L
        // จึงต้องอัปเดตให้ครบทุกที่ในคำขอเดียว ไม่งั้นงบกับบิลจะไม่ตรงกันทันที
        const moneyChanges = [];
        let amountsTouched = false;

        if (device_price !== undefined) {
            const units = await ProductUnit.find({}).lean();
            const unitMap = new Map(units.map(u => [String(u._id), u.name]));
            const products = await Product.find({ _id: { $in: txn.items.map(i => i.product_id).filter(Boolean) } })
                .select('unit_id').lean();
            const unitOf = new Map(products.map(p => [String(p._id), unitMap.get(String(p.unit_id)) || '']));

            const deviceIdx = txn.items.reduce((acc, it, i) => {
                if (it.is_gift) return acc;
                const unitName = it.product_id ? (unitOf.get(String(it.product_id)) || '') : '';
                const isDevice = typeof it.is_device === 'boolean'
                    ? it.is_device
                    : (unitName === 'เครื่อง' || (!unitName && !!it.imei_sold));
                return isDevice ? acc.concat(i) : acc;
            }, []);

            if (deviceIdx.length !== 1) {
                return res.status(400).json({
                    success: false,
                    message: deviceIdx.length === 0
                        ? 'บิลนี้ไม่มีรายการเครื่อง จึงแก้ราคาเครื่องไม่ได้'
                        : 'บิลนี้มีเครื่องหลายรายการ ต้องแก้ราคาที่หน้าแก้ไขบิลโดยตรง'
                });
            }

            const item = txn.items[deviceIdx[0]];
            const oldUnitPrice = Number(item.price) || 0;
            const newUnitPrice = Number(device_price);
            if (oldUnitPrice !== newUnitPrice) {
                const qty = Number(item.quantity) || 1;
                const delta = (newUnitPrice - oldUnitPrice) * qty;
                const newTotal = Math.max(0, (Number(txn.total_amount) || 0) + delta);

                moneyChanges.push(`ราคาเครื่อง ฿${oldUnitPrice.toLocaleString()} → ฿${newUnitPrice.toLocaleString()}`);
                item.price = newUnitPrice;
                txn.total_amount = newTotal;
                amountsTouched = true;
            }
        }

        const isFinanceBill = (txn.payment_type || txn.payment_method) === 'จัดไฟแนนซ์';
        if (downSplitSent) {
            // ฝ่ายบัญชีกรอกเองว่าดาวน์เป็นเงินสด/เงินโอนเท่าไร — ระบบไม่เดาวิธีจ่ายแทน
            if (!isFinanceBill) {
                return res.status(400).json({ success: false, message: 'แก้เงินดาวน์ได้เฉพาะบิลจัดไฟแนนซ์' });
            }
            const r2 = (n) => Math.round(n * 100) / 100;
            const cur = resolveDownSplit(txn);
            const newCash = down_payment_cash !== undefined ? r2(Number(down_payment_cash)) : cur.cash;
            const newTransfer = down_payment_transfer !== undefined ? r2(Number(down_payment_transfer)) : cur.transfer;
            const newDown = r2(newCash + newTransfer);
            if (down_payment !== undefined && Math.abs(Number(down_payment) - newDown) > 0.005) {
                return res.status(400).json({ success: false, message: 'ราคาดาวน์ไม่เท่ากับเงินสด + เงินโอน' });
            }
            const oldDown = Number(txn.down_payment) || 0;
            if (oldDown !== newDown) {
                moneyChanges.push(`ราคาดาวน์ ฿${oldDown.toLocaleString()} → ฿${newDown.toLocaleString()}`);
                txn.down_payment = newDown;
                amountsTouched = true;
            }
            if (cur.cash !== newCash || cur.transfer !== newTransfer) {
                moneyChanges.push(`ดาวน์สด/โอน ฿${cur.cash.toLocaleString()}/฿${cur.transfer.toLocaleString()} → ฿${newCash.toLocaleString()}/฿${newTransfer.toLocaleString()}`);
            }
            txn.finance_down_payment_cash = newCash;
            txn.finance_down_payment_transfer = newTransfer;
        } else if (down_payment !== undefined) {
            if (isFinanceBill) {
                // หน้าจอเวอร์ชันเก่า (ค้างแคช) ส่งมาแค่ยอดรวม — ระบบไม่รู้ว่าดาวน์ใหม่จ่ายด้วยอะไร จึงไม่เดา
                return res.status(400).json({ success: false, message: 'หน้านี้เป็นเวอร์ชันเก่า กรุณารีเฟรชหน้า (Ctrl+Shift+R) แล้วกรอกเงินดาวน์แยกสด/โอนใหม่' });
            }
            const oldDown = Number(txn.down_payment) || 0;
            const newDown = Number(down_payment);
            if (oldDown !== newDown) {
                moneyChanges.push(`ราคาดาวน์ ฿${oldDown.toLocaleString()} → ฿${newDown.toLocaleString()}`);
                txn.down_payment = newDown;
                amountsTouched = true;
            }
        }

        // ---------- ค่าธรรมเนียมแยกสด/โอน — ฝ่ายบัญชีกรอกเอง ผลรวมต้องเท่ากับค่าใบสัญญา + ค่าระบบ ----------
        let feeTouched = false;
        if (feeSplitSent) {
            if ((txn.payment_type || txn.payment_method) !== 'จัดไฟแนนซ์') {
                return res.status(400).json({ success: false, message: 'แก้ค่าธรรมเนียมสด/โอนได้เฉพาะบิลจัดไฟแนนซ์' });
            }
            const r2 = (n) => Math.round(n * 100) / 100;
            const feeTotal = r2((Number(txn.contract_fee) || 0) + (Number(txn.icloud_fee) || 0));
            const cur = resolveFeeSplit(txn);
            const newCash = fee_cash !== undefined ? r2(Number(fee_cash)) : cur.cash;
            const newTransfer = fee_transfer !== undefined ? r2(Number(fee_transfer)) : cur.transfer;
            if (Math.abs(newCash + newTransfer - feeTotal) > 0.01) {
                return res.status(400).json({ success: false, message: `ค่าธรรมเนียม (สด + โอน = ${fmtBaht(newCash + newTransfer)}) ต้องเท่ากับค่าใบสัญญา + ค่าระบบ ${fmtBaht(feeTotal)}` });
            }
            if (newCash !== (Number(txn.finance_fee_cash) || 0) || newTransfer !== (Number(txn.finance_fee_transfer) || 0) || txn.finance_fee_cash == null) {
                if (cur.cash !== newCash || cur.transfer !== newTransfer) {
                    moneyChanges.push(`ค่าธรรมเนียม สด/โอน ${fmtBaht(cur.cash)}/${fmtBaht(cur.transfer)} → ${fmtBaht(newCash)}/${fmtBaht(newTransfer)}`);
                }
                txn.finance_fee_cash = newCash;
                txn.finance_fee_transfer = newTransfer;
                feeTouched = true;
            }
        }

        // ---------- คำนวณยอดไฟแนนซ์ใหม่ + ตรวจเงินรับหน้าร้านเพิ่ม (ก่อนเขียนอะไรลงฐานข้อมูล) ----------
        // (สูตรชุดเดียวกับตอนสร้างบิลใน POST /transactions ห้ามคิดคนละแบบกัน)
        let fin = null;
        let extraTouched = false;
        const isFinanceTxn = (txn.payment_type || txn.payment_method) === 'จัดไฟแนนซ์';
        if (amountsTouched || (extraSent && isFinanceTxn)) {
            const units = await ProductUnit.find({}).lean();
            const unitMap = new Map(units.map(u => [String(u._id), u.name]));
            const products = await Product.find({ _id: { $in: txn.items.map(i => i.product_id).filter(Boolean) } })
                .select('unit_id').lean();
            const unitOf = new Map(products.map(p => [String(p._id), unitMap.get(String(p.unit_id)) || '']));

            const itemsSubtotal = txn.items.reduce((sum, it) => sum + (Number(it.price) || 0) * (Number(it.quantity) || 1), 0);
            // ค่าเครื่องกฎเดียวกับ POST/PUT /transactions (financeDevicesTotal)
            const devicesTotal = financeDevicesTotal(txn.items, unitLookup(unitOf));

            const contractFee = Number(txn.contract_fee) || 0;
            const icloudFee = Number(txn.icloud_fee) || 0;
            const totalAmount = Number(txn.total_amount) || 0;
            const downAmt = Number(txn.down_payment) || 0;
            const inferredDiscount = Math.max(0, itemsSubtotal + contractFee + icloudFee - totalAmount);
            const netDevicesTotal = Math.max(0, devicesTotal - deviceDeduction(inferredDiscount, txn.discount_amount, txn.discount_device));
            // บิลไฟแนนซ์เก่า (ไม่มีฟิลด์ finance_extra_*) ขายตอนที่ไฟแนนซ์จ่ายค่าอุปกรณ์เสริมด้วย → ใช้สูตรเดิม (ยอดบิล − ดาวน์ − ค่าธรรมเนียม)
            const isLegacyFinance = isFinanceTxn && txn.finance_extra_cash == null && txn.finance_extra_transfer == null;
            const financedAmount = isLegacyFinance
                ? Math.max(0, totalAmount - downAmt - contractFee - icloudFee)
                : Math.max(0, netDevicesTotal - downAmt);
            const immediateCash = Math.max(0, totalAmount - financedAmount);
            fin = { contractFee, icloudFee, totalAmount, downAmt, financedAmount, immediateCash };

            // เงินรับหน้าร้านเพิ่ม (เช่น ค่าอุปกรณ์เสริม) — ฝ่ายบัญชีกรอกเองว่าสด/โอนเท่าไร ระบบไม่เดาแทน
            // ผลรวมต้องเท่ากับ ยอดจ่ายทันที − ดาวน์ − ค่าธรรมเนียม พอดี (บิลเก่าไม่มีฟิลด์นี้ = ไม่มียอดส่วนนี้)
            if (isFinanceTxn && !isLegacyFinance) {
                const r2 = (n) => Math.round(n * 100) / 100;
                const needExtra = Math.max(0, r2(immediateCash - downAmt - contractFee - icloudFee));
                const oldCash = Number(txn.finance_extra_cash) || 0;
                const oldTransfer = Number(txn.finance_extra_transfer) || 0;
                const newCash = extraSent ? r2(Number(finance_extra_cash) || 0) : oldCash;
                const newTransfer = extraSent ? r2(Number(finance_extra_transfer) || 0) : oldTransfer;
                if (Math.abs(newCash + newTransfer - needExtra) > 0.02) {
                    return res.status(400).json({
                        success: false,
                        message: extraSent
                            ? `เงินรับหน้าร้านเพิ่ม (สด + โอน = ${fmtBaht(newCash + newTransfer)}) ต้องเท่ากับ ${fmtBaht(needExtra)} (ยอดบิล − ยอดไฟแนนซ์ − ดาวน์ − ค่าธรรมเนียม)`
                            : `ยอดใหม่ทำให้เงินรับหน้าร้านเพิ่มต้องเป็น ${fmtBaht(needExtra)} กรุณากรอกช่องเงินรับหน้าร้านเพิ่ม (สด/โอน) ให้ตรง (ถ้ายังไม่เห็นช่องนี้ ให้รีเฟรชหน้า Ctrl+Shift+R)`
                    });
                }
                if (newCash !== oldCash || newTransfer !== oldTransfer) {
                    moneyChanges.push(`เงินรับหน้าร้านเพิ่ม สด/โอน ${fmtBaht(oldCash)}/${fmtBaht(oldTransfer)} → ${fmtBaht(newCash)}/${fmtBaht(newTransfer)}`);
                    txn.finance_extra_cash = newCash;
                    txn.finance_extra_transfer = newTransfer;
                    extraTouched = true;
                }
            }
        }

        if (payment_status) {
            if (receivable) {
                // บิลผ่อนที่มีเอกสารลูกหนี้: เขียนที่เอกสารนั้นที่เดียว หน้า #accounting จะได้เห็นตรงกัน
                receivable.status = payment_status === 'ชำระแล้ว' ? 'ชำระแล้ว' : 'ค้างโอน';
                receivable.settled_at = payment_status === 'ชำระแล้ว' ? paidAt : null;
                await receivable.save();
            } else {
                txn.payment_status = payment_status;
                txn.finance_paid_at = payment_status === 'ชำระแล้ว' ? paidAt : null;
            }
            txn.payment_status_updated_by = req.user.employee_id;
            txn.payment_status_updated_at = new Date();
        } else if (finance_paid_at !== undefined) {
            if (receivable) {
                receivable.settled_at = finance_paid_at ? new Date(finance_paid_at) : null;
                await receivable.save();
            } else {
                txn.finance_paid_at = finance_paid_at ? new Date(finance_paid_at) : null;
            }
        }

        const verifyBefore = txn.verify_status || 'รอตรวจสอบ';
        if (verify_status && verify_status !== verifyBefore) {
            txn.verify_status = verify_status;
            // popup รายละเอียดออเดอร์แสดงว่าใครเป็นคนบันทึกสถานะนี้ล่าสุด
            txn.verify_status_updated_by = req.user.employee_id;
            txn.verify_status_updated_at = new Date();
        }

        if (verify_note !== undefined) {
            txn.verify_note = String(verify_note).slice(0, 500);
        }

        await txn.save();

        // ยอดเปลี่ยน = เอกสารบัญชีที่ผูกกับบิลนี้ต้องเปลี่ยนตามทันที (ตัวเลขคำนวณไว้แล้วด้านบน)
        if (amountsTouched && fin) {
            const { contractFee, icloudFee, totalAmount, financedAmount, immediateCash } = fin;
            if (receivable) {
                receivable.total_finance_price = totalAmount;
                receivable.down_payment = Number(txn.down_payment) || 0;
                receivable.contract_fee = contractFee;
                receivable.icloud_fee = icloudFee;
                // ต้องตั้งเอง — pre('validate') เติมให้เฉพาะตอนที่ยังไม่มีค่า (เอกสารที่โหลดมามีค่าเสมอ)
                receivable.financed_amount = financedAmount;
                await receivable.save();
            }

            const cashMove = await CashMovement.findOne({ reference_id: txn._id, category: 'ขายสินค้า' });
            if (cashMove) {
                cashMove.amount = immediateCash;
                await cashMove.save();
            }
        }

        // ราคา/ดาวน์/สถานะชำระ/วันที่ไฟแนนซ์โอนเปลี่ยน = ยอดเข้า-ออกของบิลนี้ต้องคำนวณใหม่ (บันทึกทับยอดเดิม ไม่ซ้อน)
        // (ดูที่คำขอ ไม่ใช่ที่ amountsTouched อย่างเดียว: ส่งราคา/ดาวน์มาแต่ค่าเท่าเดิม ก็ให้คำนวณใหม่เพื่อเก็บตกยอดที่เพี้ยนค้างอยู่)
        if (amountsTouched || extraTouched || feeTouched || device_price !== undefined || down_payment !== undefined || downSplitSent || payment_status || finance_paid_at !== undefined) queueAcctRefresh('transaction', txn._id);

        const after = resolvePaymentStatus(txn, receivable);
        const verifyAfter = txn.verify_status || 'รอตรวจสอบ';

        // ทุกการเปลี่ยนสถานะที่กระทบเงินหรือการตรวจสอบต้องตามรอยย้อนหลังได้ (PRODUCT.md ข้อ 3)
        const changes = [...moneyChanges];
        if (payment_status && before !== after) changes.push(`สถานะการชำระเงิน "${before}" → "${after}"`);
        if (verify_status && verifyBefore !== verifyAfter) changes.push(`สถานะดำเนินการ "${verifyBefore}" → "${verifyAfter}"`);
        if (changes.length) {
            await logActivity(
                req, 'UPDATE', 'ACCOUNTING',
                `ตรวจสอบออเดอร์ ${txn.receipt_number}: ${changes.join(', ')}`,
                txn.receipt_number, txn._id,
                {
                    payment_status: after,
                    verify_status: verifyAfter,
                    finance_paid_at: receivable ? receivable.settled_at : txn.finance_paid_at
                }
            );
        }

        res.status(200).json({
            success: true,
            message: 'บันทึกข้อมูลการตรวจสอบแล้ว',
            data: {
                _id: txn._id,
                payment_status: after,
                verify_status: verifyAfter,
                finance_paid_at: receivable ? (receivable.settled_at || null) : (txn.finance_paid_at || null),
                verify_note: txn.verify_note || ''
            }
        });
    } catch (error) {
        console.error('API Error PATCH /api/order-verifications/:id:', error);
        res.status(500).json({ success: false, message: 'เกิดข้อผิดพลาดในการบันทึกข้อมูลการตรวจสอบ' });
    }
});

// ==========================================
// Expense APIs (ค่าใช้จ่าย — แท็บ "ประวัติค่าใช้จ่าย" ในหน้าตรวจสอบออเดอร์)
// ==========================================

// ประเภทค่าใช้จ่ายที่รับได้ — ต้องตรงกับ enum ใน models/index.js
const EXPENSE_CATEGORIES = ['อื่นๆ', 'ทำใบสัญญา'];

// GET /api/expenses — ประวัติค่าใช้จ่าย
router.get('/expenses', async (req, res) => {
    try {
        if (!req.user || !req.user.permissions || !req.user.permissions.verify_orders) {
            return res.status(403).json({ success: false, message: 'คุณไม่มีสิทธิ์ดูข้อมูลค่าใช้จ่าย' });
        }

        const { search, category, finance_company_id, startDate, endDate } = req.query;
        const filter = {};

        // สาขา: ต้องผ่าน getRequestedBranchId เสมอ (กติกาโดเมน — ห้ามอ่าน req.query.branch_id ตรงๆ)
        const branchScope = getRequestedBranchId(req);
        if (branchScope && branchScope !== 'ALL') filter.branch_id = branchScope;

        if (category && EXPENSE_CATEGORIES.includes(category)) filter.category = category;
        if (finance_company_id) filter.finance_company_id = finance_company_id;

        // ช่วงวันที่ — ตีความชุดเดียวกับ /order-verifications เพื่อให้ตัวกรองสองแท็บให้ผลตรงกัน
        if (startDate || endDate) {
            filter.expense_date = {};
            if (startDate) {
                const start = new Date(startDate);
                start.setHours(0, 0, 0, 0);
                filter.expense_date.$gte = start;
            }
            if (endDate) {
                const end = new Date(endDate);
                end.setHours(23, 59, 59, 999);
                filter.expense_date.$lte = end;
            }
        }

        if (search) {
            const searchRegex = { $regex: String(search).trim(), $options: 'i' };
            filter.$or = [
                { description: searchRegex },
                { expense_number: searchRegex }
            ];
        }

        const expenses = await Expense.find(filter).sort({ expense_date: -1 }).lean();

        // ชื่อสาขา/ไฟแนนซ์เอาจากแคชใน RAM แทน .populate() (ดู utils/masterDataCache.js)
        // ส่วนพนักงานไม่ใช่ master data จึงดึงรอบเดียวด้วย $in — ห้าม await ในลูป
        const employeeIds = [...new Set(expenses.map(e => String(e.created_by)).filter(Boolean))];
        const [md, employees] = await Promise.all([
            mdCache.get(),
            employeeIds.length
                ? Employee.find({ _id: { $in: employeeIds } }).select('name').lean()
                : Promise.resolve([])
        ]);
        const employeeMap = new Map(employees.map(e => [String(e._id), e]));

        const data = expenses.map(e => {
            const branchDoc = e.branch_id ? md.maps.branches.get(String(e.branch_id)) : null;
            const fcDoc = e.finance_company_id ? md.maps.financeCompanies.get(String(e.finance_company_id)) : null;
            const empDoc = e.created_by ? employeeMap.get(String(e.created_by)) : null;
            return {
                _id: e._id,
                expense_number: e.expense_number,
                expense_date: e.expense_date,
                description: e.description,
                category: e.category,
                finance_company_id: e.finance_company_id || null,
                finance_company_name: fcDoc ? fcDoc.name : '',
                amount: Number(e.amount) || 0,
                branch_name: branchDoc ? branchDoc.name : '-',
                created_by_name: empDoc ? empDoc.name : '-',
                created_at: e.created_at || e.createdAt
            };
        });

        res.status(200).json({ success: true, message: 'ดึงข้อมูลค่าใช้จ่ายสำเร็จ', data });
    } catch (error) {
        console.error('API Error GET /api/expenses:', error);
        res.status(500).json({ success: false, message: 'เกิดข้อผิดพลาดในการดึงข้อมูลค่าใช้จ่าย' });
    }
});

// POST /api/expenses — บันทึกค่าใช้จ่ายใหม่
router.post('/expenses', async (req, res) => {
    try {
        if (!req.user || !req.user.permissions || !req.user.permissions.verify_orders) {
            return res.status(403).json({ success: false, message: 'คุณไม่มีสิทธิ์บันทึกค่าใช้จ่าย' });
        }

        const { expense_date, description, category, finance_company_id, amount } = req.body;

        const desc = (description || '').trim();
        if (!desc) return res.status(400).json({ success: false, message: 'กรุณากรอกรายการค่าใช้จ่าย' });
        if (!EXPENSE_CATEGORIES.includes(category)) {
            return res.status(400).json({ success: false, message: 'ประเภทค่าใช้จ่ายไม่ถูกต้อง' });
        }

        const amountNum = Number(amount);
        if (!Number.isFinite(amountNum) || amountNum <= 0) {
            return res.status(400).json({ success: false, message: 'จำนวนเงินต้องเป็นตัวเลขมากกว่า 0' });
        }

        const when = expense_date ? new Date(expense_date) : new Date();
        if (Number.isNaN(when.getTime())) {
            return res.status(400).json({ success: false, message: 'วัน/เวลาไม่ถูกต้อง' });
        }

        // ไฟแนนซ์บังคับเฉพาะประเภท "ทำใบสัญญา" — ประเภทอื่นส่งมาก็ไม่เก็บ กันข้อมูลขยะ
        let financeCompanyId = null;
        if (category === 'ทำใบสัญญา') {
            if (!finance_company_id) {
                return res.status(400).json({ success: false, message: 'กรุณาเลือกบริษัทไฟแนนซ์' });
            }
            if (!mongoose.Types.ObjectId.isValid(finance_company_id)) {
                return res.status(400).json({ success: false, message: 'บริษัทไฟแนนซ์ไม่ถูกต้อง' });
            }
            const md = await mdCache.get();
            if (!md.maps.financeCompanies.get(String(finance_company_id))) {
                return res.status(400).json({ success: false, message: 'ไม่พบบริษัทไฟแนนซ์ที่เลือก' });
            }
            financeCompanyId = finance_company_id;
        }

        // สาขาของค่าใช้จ่าย = สาขาของผู้บันทึกเสมอ (แอดมินที่ไม่ผูกสาขาต้องเลือกสาขาผ่านตัวกรองก่อน)
        const branchId = req.user.branch_id || null;
        if (!branchId) {
            return res.status(400).json({ success: false, message: 'ไม่พบข้อมูลสาขาของผู้ใช้งาน' });
        }

        // เลขที่ค่าใช้จ่ายอัตโนมัติ: EXP-YYYYMMDD-XXXX (นับตามวันที่บันทึกจริง ไม่ใช่วันที่ที่ผู้ใช้เลือก)
        const now = new Date();
        const dateStr = now.getFullYear() +
            String(now.getMonth() + 1).padStart(2, '0') +
            String(now.getDate()).padStart(2, '0');
        const todayStart = new Date(now); todayStart.setHours(0, 0, 0, 0);
        const todayEnd = new Date(now); todayEnd.setHours(23, 59, 59, 999);
        const expense_number = await nextDocNo(Expense, 'expense_number', `EXP-${dateStr}-`);

        const saved = await Expense.create({
            expense_number,
            expense_date: when,
            description: desc,
            category,
            finance_company_id: financeCompanyId,
            amount: amountNum,
            branch_id: branchId,
            created_by: req.user.employee_id,
            created_at: now
        });
        queueAcctRefresh('expense', saved._id);

        await logActivity(
            req, 'CREATE', 'EXPENSE',
            `บันทึกค่าใช้จ่าย ${expense_number} (${category}) ${desc} จำนวน ฿${amountNum}`,
            expense_number, saved._id
        );

        res.status(201).json({ success: true, message: 'บันทึกค่าใช้จ่ายสำเร็จ', data: saved });
    } catch (error) {
        console.error('API Error POST /api/expenses:', error);
        res.status(500).json({ success: false, message: 'เกิดข้อผิดพลาดในการบันทึกค่าใช้จ่าย' });
    }
});

// POST /api/transactions/:id/cancel - ยกเลิกการขาย
// PUT /api/transactions/:id — แก้ไขข้อมูลบิลขายจากหน้าประวัติการขาย
// แก้ได้: สมาชิก, VAT, ส่วนลด, ค่าใบสัญญา/iCloud, วิธีชำระเงิน (สด/โอน/ไฟแนนซ์) และรายละเอียดไฟแนนซ์
// แก้ไม่ได้: รายการสินค้า/IMEI/จำนวน (กระทบสต็อก — ถ้าขายผิดเครื่องให้ยกเลิกบิลแล้วขายใหม่) และใบมัดจำที่หัก
// ยอดสุทธิ/VAT คำนวณใหม่ที่เซิร์ฟเวอร์ด้วยสูตรเดียวกับตอนขาย แล้วปรับลูกหนี้ไฟแนนซ์ + เงินสดรับ + บัญชี ให้ตรงบิลที่แก้
router.put('/transactions/:id', async (req, res) => {
    try {
        const userPerms = req.user && req.user.permissions ? req.user.permissions : {};
        const userRole = req.user ? req.user.role : '';
        const isAdminOrManager = userRole === 'Administrator' || userRole === 'ผู้จัดการ' || userRole === 'แอดมิน';
        // แก้ทั้งใบ (หัวบิล + สินค้า/IMEI) ได้เฉพาะแอดมิน/พนักงานบัญชี — กลุ่มเดียวกับที่ขายแทนสาขาได้
        const fullEdit = req.body && req.body.full_edit === true;
        const anyBranch = canSellForAnyBranch(req);
        if (fullEdit && !anyBranch) {
            return res.status(403).json({ success: false, message: 'แก้ไขบิลทั้งใบได้เฉพาะแอดมินและพนักงานบัญชี' });
        }
        if (!fullEdit && !isAdminOrManager && !userPerms.edit_sale) {
            return res.status(403).json({ success: false, message: 'คุณไม่มีสิทธิ์แก้ไขบิลขาย' });
        }
        if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
            return res.status(404).json({ success: false, message: 'ไม่พบรายการที่ต้องการ' });
        }
        const reason = typeof req.body.reason === 'string' ? req.body.reason.trim() : '';
        if (!reason) {
            return res.status(400).json({ success: false, message: 'กรุณาระบุเหตุผลที่แก้ไขบิล' });
        }

        // แก้ได้เฉพาะบิลของสาขาตัวเอง (กฎเดียวกับการยกเลิกบิล — ยึดสาขาของผู้ใช้ก่อนสิทธิ์)
        // แอดมิน/พนักงานบัญชีแก้บิลของสาขาไหนก็ได้
        const userBranchId = req.user && req.user.branch_id ? req.user.branch_id.toString() : '';
        if (!userBranchId && !anyBranch) {
            return res.status(403).json({ success: false, message: 'บัญชีนี้ยังไม่ได้ผูกกับสาขา จึงแก้ไขบิลขายไม่ได้' });
        }
        const txn = await Transaction.findById(req.params.id);
        if (!txn) return res.status(404).json({ success: false, message: 'ไม่พบรายการที่ต้องการ' });
        if (!anyBranch && (!txn.branch_id || String(txn.branch_id) !== userBranchId)) {
            return res.status(403).json({ success: false, message: 'แก้ไขได้เฉพาะบิลขายของสาขาตัวเองเท่านั้น' });
        }
        if (txn.status === 'ยกเลิกแล้ว') {
            return res.status(400).json({ success: false, message: 'บิลนี้ถูกยกเลิกแล้ว แก้ไขไม่ได้' });
        }

        const b = req.body;
        const has = (k) => b[k] !== undefined;

        // แก้ทั้งใบ: ตรวจหัวบิล + รายการใหม่ก่อน (ยังไม่แตะสต็อก) — สูตรเงินด้านล่างคิดจากรายการใหม่
        let fe = null;
        if (fullEdit) {
            const parsed = await parseFullEdit(b, txn);
            if (parsed.error) return res.status(400).json({ success: false, message: parsed.error });
            fe = parsed.fe;
        }
        const calcItems = fe ? fe.items : (txn.items || []);

        // ตรวจตัวเลขเงินทุกช่องที่ส่งมา
        const moneyKeys = {
            discount_amount: 'ส่วนลด', contract_fee: 'ค่าใบสัญญา', icloud_fee: 'ค่าบริการ iCloud',
            cash_amount: 'เงินสด', transfer_amount: 'เงินโอน',
            finance_down_payment_cash: 'เงินดาวน์ (สด)', finance_down_payment_transfer: 'เงินดาวน์ (โอน)',
            finance_fee_cash: 'ค่าธรรมเนียม (สด)', finance_fee_transfer: 'ค่าธรรมเนียม (โอน)',
            finance_extra_cash: 'เงินรับหน้าร้านเพิ่ม (สด)', finance_extra_transfer: 'เงินรับหน้าร้านเพิ่ม (โอน)',
            change_cash: 'เงินทอน (สด)', change_transfer: 'เงินทอน (โอน)',
            discount_device: 'ส่วนลดที่หักจากค่าเครื่อง'
        };
        for (const [k, label] of Object.entries(moneyKeys)) {
            if (!has(k) || b[k] === null || b[k] === '') continue;
            const n = Number(b[k]);
            if (!Number.isFinite(n) || n < 0 || n > MAX_MONEY) {
                return res.status(400).json({ success: false, message: `${label}ไม่ถูกต้อง (ต้องเป็นตัวเลขไม่ติดลบและไม่เกิน ${MAX_MONEY.toLocaleString('th-TH')} บาท)` });
            }
        }
        const numOr = (k, cur) => (has(k) && b[k] !== null && b[k] !== '') ? Number(b[k]) : (Number(cur) || 0);

        if (has('vat_type') && !['NO_VAT', 'VAT_0', 'VAT_7'].includes(b.vat_type)) {
            return res.status(400).json({ success: false, message: 'ประเภท VAT ไม่ถูกต้อง' });
        }
        if (has('payment_type') && !['ซื้อสด', 'จัดไฟแนนซ์'].includes(b.payment_type)) {
            return res.status(400).json({ success: false, message: 'ประเภทการซื้อไม่ถูกต้อง (ซื้อสด / จัดไฟแนนซ์)' });
        }
        let newMemberId = txn.member_id || null;
        if (has('member_id')) {
            if (!b.member_id) {
                newMemberId = null;
            } else {
                if (!mongoose.Types.ObjectId.isValid(b.member_id) || !(await Member.exists({ _id: b.member_id }))) {
                    return res.status(400).json({ success: false, message: 'ไม่พบสมาชิกที่เลือก' });
                }
                newMemberId = b.member_id;
            }
        }

        const oldType = txn.payment_type || txn.payment_method;
        const newType = has('payment_type') ? b.payment_type : oldType;
        const wasFinance = oldType === 'จัดไฟแนนซ์';
        const isFinance = newType === 'จัดไฟแนนซ์';

        const receivable = await FinanceReceivable.findOne({ transaction_id: txn._id, status: { $ne: 'ยกเลิก' } });
        const receivableSettled = !!receivable && ['ชำระแล้ว', 'ได้รับเงินครบแล้ว'].includes(receivable.status);

        // ค่าใหม่ของบิล (ช่องที่ไม่ได้ส่งมา = คงเดิม)
        const itemsSubtotal = calcItems.reduce((s, it) => s + (Number(it.price) || 0) * (Number(it.quantity) || 1), 0);
        const discount = numOr('discount_amount', txn.discount_amount != null ? txn.discount_amount : 0);
        const contractFee = numOr('contract_fee', txn.contract_fee);
        const icloudFee = numOr('icloud_fee', txn.icloud_fee);
        const depositApplied = Number(txn.applied_deposit_amount) || 0;
        if (discount > itemsSubtotal + contractFee + icloudFee + 0.005) {
            return res.status(400).json({ success: false, message: 'ส่วนลดไม่ถูกต้อง (ต้องไม่เกินยอดรวมของบิล)' });
        }
        // ส่วนลดที่หักจากค่าเครื่อง — พนักงานระบุเอง · ไม่ส่งมา = ใช้ค่าเดิม (ไม่เกินส่วนลดใหม่) · ไม่เคยมี = ทั้งก้อนเป็นของเครื่อง
        const discountDevice = (has('discount_device') && b.discount_device !== null && b.discount_device !== '')
            ? Math.round(Number(b.discount_device) * 100) / 100
            : (txn.discount_device != null ? Math.min(Number(txn.discount_device) || 0, discount) : null);
        if (discountDevice != null && discountDevice > discount + 0.005) {
            return res.status(400).json({ success: false, message: 'ส่วนลดที่หักจากค่าเครื่องมากกว่าส่วนลดทั้งบิล' });
        }
        const newTotal = Math.round(Math.max(0, itemsSubtotal - discount - depositApplied + contractFee + icloudFee) * 100) / 100;
        const oldTotal = Number(txn.total_amount) || 0;

        // บิลผ่อนที่ไฟแนนซ์โอนเงินมาแล้ว: เงินเข้าจริงไปแล้ว ห้ามเปลี่ยนยอด/ประเภท/บริษัทไฟแนนซ์ ไม่งั้นบัญชีกับเงินที่รับจริงไม่ตรงกัน
        if (receivableSettled) {
            const companyChanged = has('finance_company') && String(b.finance_company || '') !== String(txn.finance_company || '');
            if (!isFinance || Math.abs(newTotal - oldTotal) > 0.005 || companyChanged || (fe && fe.needSwap)) {
                return res.status(409).json({ success: false, message: 'บิลนี้ไฟแนนซ์โอนเงินมาแล้ว จึงเปลี่ยนยอดบิล วิธีชำระเงิน หรือบริษัทไฟแนนซ์ไม่ได้ (แก้ได้เฉพาะสมาชิกและ VAT)' });
            }
        }

        const vatType = has('vat_type') ? b.vat_type : (txn.vat_type || 'NO_VAT');
        const vatAmount = vatType === 'VAT_7' ? Math.round(newTotal * 7 / 107 * 100) / 100 : 0;

        // เงินที่รับ + รายละเอียดไฟแนนซ์
        let saleCash = 0, saleTransfer = 0;
        let finDownCash = Number(txn.finance_down_payment_cash) || 0, finDownTransfer = Number(txn.finance_down_payment_transfer) || 0;
        let finFeeCash = Number(txn.finance_fee_cash) || 0, finFeeTransfer = Number(txn.finance_fee_transfer) || 0;
        let financeCompany = has('finance_company') ? String(b.finance_company || '') : (txn.finance_company || '');
        let financeDay = has('finance_payment_day') ? (Number(b.finance_payment_day) || 0) : (Number(txn.finance_payment_day) || 0);
        let financeMonths = has('finance_months') ? (Number(b.finance_months) || 0) : (Number(txn.finance_months) || 0);
        let downPayment = 0;
        // เงินที่รับหน้าร้านเพิ่มของบิลไฟแนนซ์ (เช่น ค่าอุปกรณ์เสริม) — บิลเก่าไม่มีฟิลด์ (undefined) = ไม่มียอดส่วนนี้ ห้ามสร้างขึ้นมาเอง
        const hadExtra = txn.finance_extra_cash != null || txn.finance_extra_transfer != null;
        let extraCash = Number(txn.finance_extra_cash) || 0;
        let extraTransfer = Number(txn.finance_extra_transfer) || 0;

        if (isFinance) {
            if (!financeCompany) {
                return res.status(400).json({ success: false, message: 'กรุณาเลือกบริษัทไฟแนนซ์' });
            }
            finDownCash = numOr('finance_down_payment_cash', finDownCash);
            finDownTransfer = numOr('finance_down_payment_transfer', finDownTransfer);
            finFeeCash = numOr('finance_fee_cash', finFeeCash);
            finFeeTransfer = numOr('finance_fee_transfer', finFeeTransfer);
            downPayment = Math.round((finDownCash + finDownTransfer) * 100) / 100;
            saleCash = has('cash_amount') ? numOr('cash_amount', 0) : (wasFinance ? (Number(txn.cash_amount) || 0) : 0);
            saleTransfer = has('transfer_amount') ? numOr('transfer_amount', 0) : (wasFinance ? (Number(txn.transfer_amount) || 0) : 0);
        } else {
            financeCompany = ''; financeDay = 0; financeMonths = 0;
            finDownCash = finDownTransfer = finFeeCash = finFeeTransfer = 0;
            saleCash = numOr('cash_amount', wasFinance ? 0 : txn.cash_amount);
            saleTransfer = numOr('transfer_amount', wasFinance ? 0 : txn.transfer_amount);
            // เงินที่ลูกค้ายื่นมารวมเงินทอน → เก็บเฉพาะที่ร้านได้จริง
            // พนักงานระบุเองว่าทอนเป็นเงินสด/เงินโอนเท่าไร (ระบบไม่เดาแทน) ผลรวมต้องเท่ากับเงินทอนพอดี
            const r2c = (n) => Math.round(n * 100) / 100;
            const received = r2c(saleCash + saleTransfer);
            if (received + 0.01 < newTotal) {
                return res.status(400).json({ success: false, message: `เงินสด + เงินโอน (฿${received.toLocaleString('th-TH')}) น้อยกว่ายอดสุทธิของบิล (฿${newTotal.toLocaleString('th-TH')})` });
            }
            const change = r2c(received - newTotal);
            if (change > 0.005) {
                if (!has('change_cash') && !has('change_transfer')) {
                    return res.status(400).json({ success: false, message: `ต้องทอนเงิน ${fmtBaht(change)} กรุณาระบุว่าทอนเป็นเงินสด/เงินโอนเท่าไร (ถ้ายังไม่เห็นช่องเงินทอน ให้รีเฟรชหน้า Ctrl+Shift+R)` });
                }
                const changeCash = r2c(numOr('change_cash', 0));
                const changeTransfer = r2c(numOr('change_transfer', 0));
                if (Math.abs(changeCash + changeTransfer - change) > 0.01) {
                    return res.status(400).json({ success: false, message: `เงินทอน (สด + โอน = ${fmtBaht(changeCash + changeTransfer)}) ต้องเท่ากับ ${fmtBaht(change)}` });
                }
                if (changeCash > saleCash + 0.005) {
                    return res.status(400).json({ success: false, message: `ทอนเงินสด (${fmtBaht(changeCash)}) มากกว่าเงินสดที่รับ (${fmtBaht(saleCash)})` });
                }
                if (changeTransfer > saleTransfer + 0.005) {
                    return res.status(400).json({ success: false, message: `ทอนเงินโอน (${fmtBaht(changeTransfer)}) มากกว่าเงินโอนที่รับ (${fmtBaht(saleTransfer)})` });
                }
                saleCash = Math.max(0, r2c(saleCash - changeCash));
                saleTransfer = Math.max(0, r2c(saleTransfer - changeTransfer));
            }
        }

        // ยอดจัดไฟแนนซ์ / เงินสดรับ (สูตรเดียวกับ POST /transactions และหน้าตรวจสอบออเดอร์)
        let financedAmount = 0, immediateCash = 0;
        let immediateCashForExtra = 0; // ยอดจ่ายทันทีสำหรับคิดเพดานยอดเพิ่ม — นับเครื่องแบบเดียวกับตอนขาย (ดูด้านล่าง)
        if (isFinance) {
            const units = await ProductUnit.find({}).lean();
            const unitMap = new Map(units.map(u => [String(u._id), u.name]));
            const products = await Product.find({ _id: { $in: calcItems.map(i => i.product_id).filter(Boolean) } }).select('unit_id').lean();
            const unitOf = new Map(products.map(p => [String(p._id), unitMap.get(String(p.unit_id)) || '']));
            // ค่าเครื่องกฎเดียวกับ POST /transactions (financeDevicesTotal) — ใช้ทั้งตัวกันอุปกรณ์เสริมและยอดไฟแนนซ์
            // (ถ้าตัวกันนับแบบ isDeviceItem สินค้าไม่มีหน่วยแต่มี IMEI จะผ่านตัวกัน แต่ไม่ถูกนับในยอดไฟแนนซ์ → เงินหาย)
            const financeDevices = financeDevicesTotal(calcItems, unitLookup(unitOf));
            // เปลี่ยนบิลซื้อสดเป็นจัดไฟแนนซ์ไม่ได้ถ้ามีอุปกรณ์เสริมปนอยู่ — ระบบไม่รู้ว่าเงินที่ลูกค้าจ่ายไปแล้วแบ่งเป็นดาวน์เท่าไร
            // และเป็นค่าอุปกรณ์เท่าไร (ยอดเงินที่รับหน้าร้านเพิ่มจะหายจากบัญชี) · ต้องยกเลิกบิลแล้วขายใหม่เป็นไฟแนนซ์
            // เปลี่ยนเป็นจัดไฟแนนซ์ได้เฉพาะบิล 1 เครื่อง (บิลไฟแนนซ์เก่าที่มีหลายเครื่องอยู่แล้วยังแก้ข้อมูลอื่นได้ตามเดิม)
            const editDeviceCount = calcItems.reduce((n, it) => {
                const unitName = it.product_id ? (unitOf.get(String(it.product_id)) || '') : '';
                return n + (!it.is_gift && unitName === 'เครื่อง' ? (Number(it.quantity) || 1) : 0); // นับแบบเดียวกับหน้าขาย
            }, 0);
            if (!wasFinance && editDeviceCount > 1) {
                return res.status(400).json({ success: false, message: `จัดไฟแนนซ์ได้ครั้งละ 1 เครื่องต่อบิล บิลนี้มี ${editDeviceCount} เครื่อง จึงเปลี่ยนเป็นจัดไฟแนนซ์ไม่ได้` });
            }
            if (!wasFinance && itemsSubtotal - financeDevices > 0.005) {
                return res.status(400).json({ success: false, message: 'บิลนี้มีอุปกรณ์เสริมรวมอยู่ เปลี่ยนจากซื้อสดเป็นจัดไฟแนนซ์ไม่ได้ เพราะระบบแยกเงินที่รับหน้าร้านไม่ได้ กรุณายกเลิกบิลแล้วขายใหม่เป็นจัดไฟแนนซ์' });
            }
            const inferredDiscount = Math.max(0, itemsSubtotal + contractFee + icloudFee - newTotal);
            // บิลไฟแนนซ์เก่า (ไม่มีฟิลด์ finance_extra_*) ขายตอนที่ไฟแนนซ์จ่ายค่าอุปกรณ์เสริมด้วย และไม่มียอดรับหน้าร้านเพิ่ม
            // → คงสูตรเดิม (ยอดบิล − ดาวน์ − ค่าธรรมเนียม) ไม่งั้นแก้แค่ VAT/สมาชิกแล้วค่าอุปกรณ์หายจากลูกหนี้
            financedAmount = (wasFinance && !hadExtra)
                ? Math.max(0, newTotal - downPayment - contractFee - icloudFee)
                : Math.max(0, Math.max(0, financeDevices - deviceDeduction(inferredDiscount, discount, discountDevice)) - downPayment);
            immediateCash = Math.max(0, newTotal - financedAmount);
            immediateCashForExtra = immediateCash;
        }

        // ตรวจเงินที่รับเพิ่มซ้ำหลังแก้: ที่ควรเก็บหน้าร้านจริง = ยอดที่ต้องจ่ายทันที − ดาวน์ − ค่าธรรมเนียม
        // พนักงานกรอกเองว่ายอดนี้รับเป็นเงินสด/เงินโอนเท่าไร (ระบบไม่เดาแทน) และผลรวมต้องเท่ากับยอดที่ควรเก็บพอดี
        // (กติกาเดียวกับ POST /transactions) ไม่งั้น CashMovement ขยับตามยอดใหม่ แต่ยอดแยกสด/โอนไม่ตรง
        // บิลไฟแนนซ์เก่าที่ไม่มีฟิลด์นี้ใช้สูตรเดิม จึงไม่มียอดส่วนนี้ · เปลี่ยนจากซื้อสดเป็นไฟแนนซ์ = บิลแบบใหม่
        const usesExtra = isFinance && (hadExtra || !wasFinance);
        if (!isFinance) {
            extraCash = 0;
            extraTransfer = 0;
        } else if (usesExtra) {
            const needExtra = Math.max(0, Math.round((immediateCashForExtra - downPayment - contractFee - icloudFee) * 100) / 100);
            const extraSent = has('finance_extra_cash') || has('finance_extra_transfer');
            if (extraSent) {
                extraCash = Math.round(numOr('finance_extra_cash', 0) * 100) / 100;
                extraTransfer = Math.round(numOr('finance_extra_transfer', 0) * 100) / 100;
            }
            if (Math.abs(extraCash + extraTransfer - needExtra) > 0.02) {
                return res.status(400).json({
                    success: false,
                    message: extraSent
                        ? `เงินรับหน้าร้านเพิ่ม (สด + โอน = ${fmtBaht(extraCash + extraTransfer)}) ต้องเท่ากับ ${fmtBaht(needExtra)} (ยอดบิล − ยอดไฟแนนซ์ − ดาวน์ − ค่าธรรมเนียม) กรุณากรอกช่องเงินรับหน้าร้านเพิ่มใหม่`
                        : 'หน้านี้เป็นเวอร์ชันเก่า กรุณารีเฟรชหน้า (Ctrl+Shift+R) แล้วกรอกเงินรับหน้าร้านเพิ่มแยกสด/โอน'
                });
            }
        }

        // ---- สรุปสิ่งที่เปลี่ยน (ใช้ทั้งบันทึกประวัติและตัดสินว่าต้องอัปเดตอะไรต่อ) ----
        const changes = [];
        const fmt = (n) => `฿${(Number(n) || 0).toLocaleString('th-TH')}`;
        if (String(txn.member_id || '') !== String(newMemberId || '')) changes.push('สมาชิก/ลูกค้า');
        if ((txn.vat_type || 'NO_VAT') !== vatType) changes.push(`VAT ${txn.vat_type || 'NO_VAT'} → ${vatType}`);
        const oldDiscount = txn.discount_amount != null ? Number(txn.discount_amount) : null;
        if ((oldDiscount == null ? 0 : oldDiscount) !== discount) changes.push(`ส่วนลด ${fmt(oldDiscount)} → ${fmt(discount)}`);
        if (isFinance && (txn.discount_device != null ? Number(txn.discount_device) : null) !== discountDevice) {
            changes.push(`ส่วนลดที่หักจากค่าเครื่อง ${txn.discount_device != null ? fmt(txn.discount_device) : 'ทั้งก้อน'} → ${discountDevice != null ? fmt(discountDevice) : 'ทั้งก้อน'}`);
        }
        if ((Number(txn.contract_fee) || 0) !== contractFee) changes.push(`ค่าใบสัญญา ${fmt(txn.contract_fee)} → ${fmt(contractFee)}`);
        if ((Number(txn.icloud_fee) || 0) !== icloudFee) changes.push(`ค่า iCloud ${fmt(txn.icloud_fee)} → ${fmt(icloudFee)}`);
        if (oldType !== newType) changes.push(`วิธีชำระเงิน ${oldType} → ${newType}`);
        if (Math.abs(oldTotal - newTotal) > 0.005) changes.push(`ยอดสุทธิ ${fmt(oldTotal)} → ${fmt(newTotal)}`);
        if (String(txn.finance_company || '') !== financeCompany) changes.push('บริษัทไฟแนนซ์');
        if ((Number(txn.finance_months) || 0) !== financeMonths || (Number(txn.finance_payment_day) || 0) !== financeDay) changes.push('งวด/วันชำระไฟแนนซ์');
        if ((Number(txn.cash_amount) || 0) !== saleCash || (Number(txn.transfer_amount) || 0) !== saleTransfer) changes.push('ยอดเงินสด/เงินโอน');
        if ((Number(txn.finance_down_payment_cash) || 0) !== finDownCash || (Number(txn.finance_down_payment_transfer) || 0) !== finDownTransfer
            || (Number(txn.finance_fee_cash) || 0) !== finFeeCash || (Number(txn.finance_fee_transfer) || 0) !== finFeeTransfer) changes.push('เงินดาวน์/ค่าธรรมเนียมไฟแนนซ์');
        if ((Number(txn.finance_extra_cash) || 0) !== extraCash || (Number(txn.finance_extra_transfer) || 0) !== extraTransfer) changes.push('เงินที่รับหน้าร้านเพิ่ม (ปรับตามยอดใหม่)');
        if (fe) changes.unshift(...fe.changes);
        if (changes.length === 0) {
            return res.status(200).json({ success: true, message: 'ไม่มีข้อมูลที่เปลี่ยนแปลง', data: txn });
        }

        // ---- บันทึกบิล ----
        const before = {
            member_id: txn.member_id || null, vat_type: txn.vat_type || 'NO_VAT', discount_amount: oldDiscount,
            contract_fee: txn.contract_fee, icloud_fee: txn.icloud_fee, total_amount: oldTotal, payment_type: oldType,
            cash_amount: txn.cash_amount, transfer_amount: txn.transfer_amount, finance_company: txn.finance_company || '',
            finance_extra_cash: txn.finance_extra_cash != null ? txn.finance_extra_cash : null,
            finance_extra_transfer: txn.finance_extra_transfer != null ? txn.finance_extra_transfer : null
        };
        if (fe) {
            before.created_at = txn.created_at;
            before.branch_id = txn.branch_id || null;
            before.employee_id = txn.employee_id || null;
            before.items = (txn.items || []).map(it => ({ product_id: it.product_id, product_name: it.product_name, imei_sold: it.imei_sold, quantity: it.quantity, price: it.price, is_gift: it.is_gift }));
        }
        const typeChanged = oldType !== newType;
        const companyChangedAny = String(txn.finance_company || '') !== financeCompany;

        txn.member_id = newMemberId;
        txn.vat_type = vatType;
        txn.vat_amount = vatAmount;
        txn.discount_amount = discount;
        txn.discount_device = (isFinance && discountDevice != null) ? discountDevice : undefined;
        txn.contract_fee = contractFee;
        txn.icloud_fee = icloudFee;
        txn.total_amount = newTotal;
        txn.payment_type = newType;
        txn.payment_method = newType;
        txn.cash_amount = saleCash;
        txn.transfer_amount = saleTransfer;
        txn.down_payment = downPayment;
        txn.finance_company = financeCompany;
        txn.finance_payment_day = financeDay;
        txn.finance_months = financeMonths;
        txn.finance_down_payment_cash = finDownCash;
        txn.finance_down_payment_transfer = finDownTransfer;
        txn.finance_fee_cash = finFeeCash;
        txn.finance_fee_transfer = finFeeTransfer;
        if (usesExtra) {
            txn.finance_extra_cash = extraCash;
            txn.finance_extra_transfer = extraTransfer;
        } else if (!isFinance) {
            txn.finance_extra_cash = undefined; // ไม่ใช่บิลไฟแนนซ์แล้ว — เอายอดส่วนนี้ออก
            txn.finance_extra_transfer = undefined;
        }
        if (!isFinance) {
            txn.commission_snapshot = null;
        } else if (typeChanged || companyChangedAny || !txn.commission_snapshot) {
            // เรตค่าคอมล็อกต่อบิล — คำนวณใหม่เฉพาะเมื่อเปลี่ยนบริษัทไฟแนนซ์/เพิ่งเปลี่ยนเป็นจัดไฟแนนซ์
            const mdSnap = await mdCache.get();
            const fc = mdSnap.maps.financeCompanies.get(String(financeCompany)) ||
                mdSnap.lists.financeCompanies.find(c => c.name === financeCompany) || null;
            txn.commission_snapshot = buildCommissionSnapshot(fc);
        }
        if (typeChanged) {
            // เปลี่ยนวิธีชำระ = สถานะการชำระเริ่มใหม่ตามประเภท (ซื้อสด = ชำระแล้ว / ไฟแนนซ์ = ยังไม่ชำระ) ฝ่ายบัญชียืนยันใหม่ได้
            txn.payment_status = resolveDefaultPaymentStatus(newType);
            txn.finance_paid_at = null;
            if (txn.payment_status === 'ชำระแล้ว') {
                txn.payment_status_updated_by = req.user.employee_id;
                txn.payment_status_updated_at = new Date();
            } else {
                txn.payment_status_updated_by = undefined;
                txn.payment_status_updated_at = undefined;
            }
        }
        txn.edited_by = req.user.employee_id;
        txn.edited_at = new Date();
        txn.edit_count = (Number(txn.edit_count) || 0) + 1;

        let swap = null;
        if (fe) {
            if (fe.needSwap) {
                swap = await swapSaleStock(txn, fe);
                if (!swap.ok) return res.status(409).json({ success: false, message: `${swap.message} (ยังไม่ได้บันทึกการแก้ไข สต็อกเหมือนเดิม)` });
            } else {
                // รายการเดิม ไม่ได้ตัดสต็อกใหม่ — คงวิธีตัดสต็อกเดิมของแต่ละรายการไว้ (ยกเลิกบิลทีหลังต้องคืนแบบเดิม)
                const modeOf = new Map((txn.items || []).map(it => [`${String(it.product_id)}|${(it.imei_sold || '').trim()}`, it.stock_mode]));
                fe.items.forEach(it => { const m = modeOf.get(`${String(it.product_id)}|${it.imei_sold}`); if (m) it.stock_mode = m; });
            }
            txn.items = fe.items;
            txn.branch_id = fe.branchId;
            txn.employee_id = fe.employeeId;
            txn.created_at = fe.createdAt;
        }
        try {
            await txn.save();
        } catch (saveErr) {
            if (swap && swap.undo) await swap.undo();
            throw saveErr;
        }

        // บันทึกการเคลื่อนไหวสต็อกของการแก้บิล (สต็อกเปลี่ยนแล้ว ถ้าบันทึกพลาดแค่แจ้งใน log)
        if (swap) {
            await Promise.all([
                ...swap.restored.map(r => createMovementsForItem({
                    productId: r.productId, action: 'ยกเลิกการขาย', fromBranch: null, toBranch: r.branchId,
                    referenceNo: txn.receipt_number, createdBy: req.user.employee_id, transitHours: 0,
                    imeis: r.opts.imei ? [r.opts.imei] : [], quantity: r.opts.imei ? 1 : r.opts.quantity
                })),
                ...swap.deducted.map(d => createMovementsForItem({
                    productId: d.productId, action: 'ขายออก', fromBranch: d.branchId, toBranch: null,
                    referenceNo: txn.receipt_number, createdBy: req.user.employee_id, transitHours: 0,
                    imeis: d.opts.imei ? [d.opts.imei] : [], quantity: d.opts.imei ? 1 : d.opts.quantity
                }))
            ]).catch(err => console.error(`[POS] แก้บิล ${txn.receipt_number}: บันทึก movement ไม่สำเร็จ:`, err));
        }

        // ---- ปรับเอกสารที่ผูกกับบิล: ลูกหนี้ไฟแนนซ์ + เงินสดรับ ----
        const warnings = [];
        try {
            const saleIncome = await CashMovement.findOne({ reference_id: txn._id, category: 'ขายสินค้า', type: 'รายรับ' });
            if (isFinance) {
                if (receivable) {
                    receivable.finance_company = financeCompany;
                    receivable.total_finance_price = newTotal;
                    receivable.down_payment = downPayment;
                    receivable.contract_fee = contractFee;
                    receivable.icloud_fee = icloudFee;
                    receivable.financed_amount = financedAmount; // ยอดที่ไฟแนนซ์จ่ายจริง (ไม่รวมเงินรับหน้าร้านเพิ่ม เช่น ค่าอุปกรณ์เสริม)
                    await receivable.save();
                } else {
                    await new FinanceReceivable({
                        transaction_id: txn._id,
                        finance_company: financeCompany,
                        total_finance_price: newTotal,
                        down_payment: downPayment,
                        icloud_fee: icloudFee,
                        contract_fee: contractFee,
                        financed_amount: financedAmount,
                        status: 'รออนุมัติ',
                        recorded_by: req.user.employee_id
                    }).save();
                }
                if (saleIncome) {
                    saleIncome.amount = immediateCash;
                    if (fe && fe.dateChanged) saleIncome.created_at = fe.createdAt;
                    await saleIncome.save();
                } else {
                    const at = new Date();
                    const ymd = at.getFullYear() + String(at.getMonth() + 1).padStart(2, '0') + String(at.getDate()).padStart(2, '0');
                    await CashMovement.create({
                        transaction_id: await nextDocNo(CashMovement, 'transaction_id', `TXN-${ymd}-`),
                        type: 'รายรับ', category: 'ขายสินค้า', amount: immediateCash,
                        reference_id: txn._id, recorded_by: req.user.employee_id, created_at: txn.created_at || at
                    });
                }
            } else {
                // เปลี่ยนจากไฟแนนซ์เป็นซื้อสด: ยกเลิกลูกหนี้ และเอารายการเงินสดรับของไฟแนนซ์ออก (บิลซื้อสดไม่มีรายการนี้)
                if (receivable) {
                    receivable.status = 'ยกเลิก';
                    receivable.settled_at = null;
                    await receivable.save();
                }
                if (saleIncome) await CashMovement.deleteOne({ _id: saleIncome._id });
            }
        } catch (err) {
            console.error(`[POS] แก้บิล ${txn.receipt_number}: ปรับลูกหนี้/เงินสดรับไม่สำเร็จ:`, err);
            warnings.push('ปรับลูกหนี้ไฟแนนซ์/รายการเงินสดรับไม่สำเร็จ ต้องตรวจสอบเอง');
        }

        // คำนวณยอดเข้า-ออกทางบัญชีของบิลนี้ใหม่ (ทับของเดิม ไม่ซ้อน)
        queueAcctRefresh('transaction', txn._id);

        await logActivity(req, 'UPDATE', 'POS',
            `แก้ไขบิลขาย ${txn.receipt_number}: ${changes.join(', ')} · เหตุผล: ${reason}`,
            txn.receipt_number, txn._id,
            { reason, changes, before, after: { member_id: newMemberId, vat_type: vatType, vat_amount: vatAmount, discount_amount: discount, contract_fee: contractFee, icloud_fee: icloudFee, total_amount: newTotal, payment_type: newType, cash_amount: saleCash, transfer_amount: saleTransfer, finance_company: financeCompany, finance_extra_cash: usesExtra ? extraCash : null, finance_extra_transfer: usesExtra ? extraTransfer : null,
                ...(fe ? { created_at: fe.createdAt, branch_id: fe.branchId, employee_id: fe.employeeId, items: fe.items.map(it => ({ product_id: it.product_id, product_name: it.product_name, imei_sold: it.imei_sold, quantity: it.quantity, price: it.price, is_gift: it.is_gift })) } : {}) } });
        if (warnings.length) {
            await logActivity(req, 'UPDATE', 'POS', `แก้ไขบิล ${txn.receipt_number} แล้ว แต่${warnings.join(', ')}`, txn.receipt_number, txn._id);
        }

        res.status(200).json({
            success: true,
            message: warnings.length ? `แก้ไขบิลแล้ว แต่${warnings.join(', ')}` : 'แก้ไขบิลและอัปเดตข้อมูลที่เกี่ยวข้องแล้ว',
            data: txn
        });
    } catch (error) {
        console.error('API Error PUT /api/transactions/:id:', error);
        res.status(500).json({ success: false, message: 'เกิดข้อผิดพลาดในการแก้ไขบิลขาย' });
    }
});

router.post('/transactions/:id/cancel', async (req, res) => {
    try {
        const userPerms = req.user && req.user.permissions ? req.user.permissions : {};
        const userRole = req.user ? req.user.role : '';
        const isAdminOrManager = userRole === 'Administrator' || userRole === 'ผู้จัดการ' || userRole === 'แอดมิน';

        if (!isAdminOrManager && !userPerms.cancel_sale) {
            return res.status(403).json({ success: false, message: 'คุณไม่มีสิทธิ์ยกเลิกบิลขาย' });
        }

        if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
            return res.status(404).json({ success: false, message: 'ไม่พบรายการที่ต้องการ' });
        }

        const reason = typeof req.body.reason === 'string' ? req.body.reason.trim() : '';
        if (!reason) {
            return res.status(400).json({ success: false, message: 'กรุณาระบุเหตุผลที่ยกเลิก' });
        }

        // ยกเลิกได้เฉพาะบิลของสาขาตัวเองเท่านั้น — ใช้กับทุก role รวมแอดมิน/ผู้จัดการ (ยึดสาขาของผู้ใช้ก่อนสิทธิ์ เหมือนกฎการโอน)
        const userBranchId = req.user && req.user.branch_id ? req.user.branch_id.toString() : '';
        if (!userBranchId) {
            return res.status(403).json({ success: false, message: 'บัญชีนี้ยังไม่ได้ผูกกับสาขา จึงยกเลิกบิลขายไม่ได้' });
        }

        // จองการยกเลิกแบบ atomic ก่อนคืนสต็อก: เปลี่ยนสถานะได้เฉพาะบิลของสาขาผู้ใช้ที่ยังไม่ถูกยกเลิก
        // กดซ้ำ/สองคนกดพร้อมกัน มีได้คำขอเดียวที่จองสำเร็จ อีกคำขอได้ 409 และไม่คืนสต็อกซ้ำ
        const transaction = await Transaction.findOneAndUpdate(
            { _id: req.params.id, branch_id: userBranchId, status: { $ne: 'ยกเลิกแล้ว' } },
            { $set: { status: 'ยกเลิกแล้ว', cancel_reason: reason, cancelled_by: req.user.employee_id, cancelled_at: new Date() } },
            { new: true }
        ).lean();
        if (!transaction) {
            // จองไม่ได้ — แยกสาเหตุเพื่อตอบให้ถูกความหมาย (ไม่พบ / ต่างสาขา / ยกเลิกไปแล้ว)
            const existing = await Transaction.findById(req.params.id, { branch_id: 1, status: 1 }).lean();
            if (!existing) {
                return res.status(404).json({ success: false, message: 'ไม่พบรายการที่ต้องการ' });
            }
            if (!existing.branch_id || existing.branch_id.toString() !== userBranchId) {
                return res.status(403).json({ success: false, message: 'ยกเลิกได้เฉพาะบิลขายของสาขาตัวเองเท่านั้น' });
            }
            return res.status(409).json({ success: false, message: 'บิลนี้ถูกยกเลิกไปแล้ว (สต็อกถูกคืนไปแล้วในครั้งก่อน)' });
        }

        // คืนสต็อก
        // คืนแบบ atomic ทีละรายการ (restoreBranchStock) — เดิมโหลด Product มาแก้แล้ว save() ทั้ง array
        // ซึ่งเขียนทับการขาย/โอนที่แทรกเข้ามาระหว่างนั้น ทำให้ IMEI ที่เพิ่งขายไปกลับเข้าสต็อก
        // บิลถูกจองสถานะ "ยกเลิกแล้ว" ไปแล้ว — รายการไหนคืนไม่สำเร็จให้ทำรายการถัดไปต่อ แล้วบันทึกไว้ให้แก้มือ
        // (ห้ามย้อนสถานะบิลกลับ: รายการที่คืนไปแล้วจะถูกคืนซ้ำเมื่อกดยกเลิกอีกรอบ)
        const restoreFailures = [];
        for (const item of transaction.items) {
            if (!item.product_id) continue;
            try {
                // คืนตามวิธีที่ตัดไปตอนขาย: stock_mode = 'qty' แปลว่าตัดแบบนับจำนวน ห้ามคืน imei_sold เข้า imeis
                // (imei_sold อาจเป็นรหัสสินค้าที่หน้าขายใส่แทน IMEI) · บิลเก่าที่ไม่มี stock_mode ใช้วิธีเดิม
                const soldImei = (item.imei_sold && item.imei_sold.trim() !== '') ? item.imei_sold.trim() : '';
                const imeiList = (soldImei && item.stock_mode !== 'qty') ? [soldImei] : [];
                const qty = Number(item.quantity);
                if (imeiList.length === 0 && !isPositiveIntQty(qty)) {
                    // บิลเก่าที่จำนวนผิดปกติ (เช่น ติดลบ) — คืนตามนั้นจะกลายเป็นตัดสต็อก จึงข้ามและบันทึกไว้ตรวจ
                    console.error(`[POS] ข้ามการคืนสต็อก ${item.product_name} ในบิล ${transaction.receipt_number}: จำนวนไม่ถูกต้อง (${item.quantity})`);
                    continue;
                }

                const outcome = await restoreBranchStock(item.product_id, transaction.branch_id,
                    imeiList.length > 0 ? { imei: imeiList[0] } : { quantity: qty });
                if (outcome !== 'restored') {
                    // ไม่พบสินค้า (ถูกลบไปแล้ว) หรือ IMEI อยู่ในสต็อกสาขานี้อยู่แล้ว — ไม่มีอะไรเปลี่ยน จึงไม่สร้าง movement
                    console.warn(`[POS] ยกเลิกบิล ${transaction.receipt_number}: ไม่ได้คืนสต็อก ${item.product_name} (${outcome})`);
                    continue;
                }

                // Movement: ยกเลิกการขาย — สต็อกคืนแล้ว ถ้าบันทึก movement พลาดห้ามนับเป็น "คืนไม่สำเร็จ"
                await createMovementsForItem({
                    productId: item.product_id,
                    action: 'ยกเลิกการขาย',
                    fromBranch: null,
                    toBranch: transaction.branch_id,
                    referenceNo: transaction.receipt_number,
                    createdBy: req.user.employee_id,
                    transitHours: 0,
                    imeis: imeiList,
                    quantity: imeiList.length > 0 ? imeiList.length : item.quantity
                }).catch(err => console.error(`[POS] บันทึก movement ยกเลิกบิล ${transaction.receipt_number} ไม่สำเร็จ:`, err));
            } catch (err) {
                console.error(`[POS] คืนสต็อก ${item.product_name} ในบิล ${transaction.receipt_number} ไม่สำเร็จ:`, err);
                restoreFailures.push(`${item.product_name || 'สินค้า'}${item.imei_sold ? ` (IMEI ${item.imei_sold})` : ''} x${item.quantity}`);
            }
        }

        // บิลที่มีลูกหนี้ไฟแนนซ์/เงินรับในบัญชีหมุนเวียน: ยกเลิกลูกหนี้ และลงรายการเงินออกกลับรายการ (เก็บประวัติเดิมไว้)
        try {
            await FinanceReceivable.updateMany(
                { transaction_id: transaction._id, status: { $ne: 'ยกเลิก' } },
                { $set: { status: 'ยกเลิก', settled_at: null } });
            const incomes = await CashMovement.find({ reference_id: transaction._id, type: 'รายรับ' }).lean();
            for (const income of incomes) {
                const at = new Date();
                const ymd = at.getFullYear() + String(at.getMonth() + 1).padStart(2, '0') + String(at.getDate()).padStart(2, '0');
                await CashMovement.create({
                    transaction_id: await nextDocNo(CashMovement, 'transaction_id', `TXN-${ymd}-`),
                    type: 'รายจ่าย',
                    category: income.category,
                    amount: income.amount,
                    reference_id: transaction._id,
                    recorded_by: req.user.employee_id,
                    created_at: at
                });
            }
        } catch (err) {
            console.error(`[POS] กลับรายการเงิน/ลูกหนี้ของบิล ${transaction.receipt_number} ไม่สำเร็จ:`, err);
            await logActivity(req, 'UPDATE', 'POS', `ยกเลิกบิล ${transaction.receipt_number} แล้ว แต่กลับรายการเงิน/ลูกหนี้ไฟแนนซ์ไม่สำเร็จ ต้องตรวจสอบเอง`, transaction.receipt_number, transaction._id);
        }

        queueAcctRefresh('transaction', transaction._id); // บิลยกเลิก = ยอดของบิลนี้หายทั้งหมด

        // Log cancellation
        await logActivity(req, 'CANCEL', 'POS', `ยกเลิกบิลขาย เลขที่ใบเสร็จ ${transaction.receipt_number} เนื่องจาก: ${reason}`, transaction.receipt_number, transaction._id);

        if (restoreFailures.length > 0) {
            await logActivity(req, 'UPDATE', 'POS',
                `ยกเลิกบิล ${transaction.receipt_number} แล้ว แต่คืนสต็อกไม่สำเร็จ ต้องปรับสต็อกเอง: ${restoreFailures.join(', ')}`,
                transaction.receipt_number, transaction._id, { restore_failures: restoreFailures });
            return res.status(200).json({
                success: true,
                message: `ยกเลิกบิลแล้ว แต่คืนสต็อกไม่สำเร็จบางรายการ: ${restoreFailures.join(', ')} — กรุณาแจ้งผู้ดูแลให้ปรับสต็อก (ห้ามกดยกเลิกซ้ำ)`
            });
        }

        res.status(200).json({ success: true, message: 'ยกเลิกบิลขายและคืนสต็อกสำเร็จ' });
    } catch (error) {
        console.error('API Error POST /api/transactions/:id/cancel:', error);
        res.status(500).json({ success: false, message: 'เกิดข้อผิดพลาดในการยกเลิกบิลขาย' });
    }
});

// เงินสดที่ซัพจ่ายตอนปิดเคลม นับตามวันที่ได้รับเงิน — ปิดเคลมไม่ได้สร้าง CashMovement
// หน้าบัญชีหลักและสรุปรายวันจึงต้องอ่านจากใบเคลมตรง ๆ (แหล่งเดียวกับ claim_cash ใน utils/accountEntries.js)
function findClaimCash(start, end, branchId) {
    const filter = {
        status: 'ปิดเคลม',
        claim_type: 'cash',
        'resolution.cash_amount': { $gt: 0 },
        'resolution.received_date': { $gte: start, $lte: end }
    };
    if (branchId) filter.branch_id = branchId;
    return Claim.find(filter).select('claim_no resolution closed_by_name').lean();
}

// GET /api/sales/daily-summary
// สรุปยอดขายรายวันสำหรับพนักงานขายตามสาขาของตนเอง
router.get('/sales/daily-summary', async (req, res) => {
    try {
        // ตรวจสอบสิทธิ์จาก permissions.view_daily_summary
        if (!req.user || !req.user.permissions || !req.user.permissions.view_daily_summary) {
            return res.status(403).json({
                success: false,
                message: 'ไม่มีสิทธิ์เข้าถึงข้อมูลส่วนนี้ (ต้องการสิทธิ์ดูสรุปยอดขายรายวัน)'
            });
        }

        // ---------- ช่วงเวลา (ค่าเริ่มต้น = วันนี้) ----------
        const parseDay = (str, endOfDay) => {
            if (str !== undefined && str !== null && str !== '' && !/^\d{4}-\d{2}-\d{2}$/.test(String(str))) return null;
            const d = str ? new Date(`${str}T00:00:00`) : new Date();
            if (isNaN(d.getTime())) return null;
            if (endOfDay) d.setHours(23, 59, 59, 999); else d.setHours(0, 0, 0, 0);
            return d;
        };
        const todayStart = parseDay(req.query.start, false);
        const todayEnd = parseDay(req.query.end || req.query.start, true);
        if (!todayStart || !todayEnd || todayEnd < todayStart) {
            return res.status(400).json({ success: false, message: 'ช่วงวันที่ไม่ถูกต้อง' });
        }
        if ((todayEnd - todayStart) > 366 * 24 * 3600 * 1000) {
            return res.status(400).json({ success: false, message: 'เลือกช่วงวันที่ได้ไม่เกิน 1 ปี' });
        }
        const isSingleDay = todayStart.toDateString() === todayEnd.toDateString();

        // ---------- ขอบเขตสาขา ----------
        // ผ่าน getRequestedBranchId เสมอ (ดู CLAUDE.md) · คงพฤติกรรมเดิม: ไม่ระบุสาขา = สาขาของผู้ใช้
        // Admin/ผู้จัดการ/ผู้มีสิทธิ์ filter_stock_branch เลือก "ทุกสาขา" ได้ด้วย branch_id=ALL
        const perms = req.user.permissions || {};
        const canFilterBranch = !!(perms.filter_stock_branch || req.user.role === 'Administrator' || req.user.role === 'ผู้จัดการ');
        const requestedBranch = getRequestedBranchId(req);
        let branchId;
        if (requestedBranch === 'ALL') {
            branchId = req.query.branch_id === 'ALL' ? null : (req.user.branch_id || null);
        } else {
            branchId = requestedBranch || null;
        }
        if (branchId && !mongoose.Types.ObjectId.isValid(branchId)) {
            return res.status(400).json({ success: false, message: 'สาขาไม่ถูกต้อง' });
        }

        // ---------- สถานะบิล ----------
        // ค่าเริ่มต้น = ไม่รวมบิลที่ยกเลิก (เหมือนเดิม) · "ยกเลิกแล้ว" = ดูบิลที่ยกเลิก (ไม่นับเป็นเงินที่รับจริง)
        const statusParam = String(req.query.status || '');
        const cancelledView = statusParam === 'ยกเลิกแล้ว';
        const statusFilter = !statusParam ? { $ne: 'ยกเลิกแล้ว' } : statusParam;

        // ดึงรายการขายในช่วงที่เลือก (กรองตามสาขาถ้าระบุไว้)
        const query = {
            created_at: { $gte: todayStart, $lte: todayEnd },
            status: statusFilter
        };
        if (branchId) {
            query.branch_id = branchId;
        }

        const todayTransactions = await Transaction.find(query)
            .populate('employee_id', 'name emp_id')
            .populate('member_id', 'first_name last_name phone')
            .sort({ created_at: -1 })
            .lean();

        let totalSales = 0;
        let cashReceived = 0;
        let transferReceived = 0; // เงินโอนที่รับวันนี้ (แยกจากเงินสด ไม่เข้าลิ้นชัก)
        let financeDownpayment = 0;
        let devicesSold = 0;

        // ดึงสินค้าที่ขายวันนี้รอบเดียวด้วย $in (เดิมวน findById + populate ทีละชิ้น = N+1)
        // ชื่อหน่วยนับเปิดจากแคช master data ใน RAM จึงไม่ต้อง populate ด้วย
        const soldIds = [...new Set(
            todayTransactions.flatMap(t => (t.items || [])
                .filter(i => i.product_id)
                .map(i => i.product_id.toString()))
        )];
        const soldDocs = soldIds.length
            ? await Product.find({ _id: { $in: soldIds } }, 'unit_id').lean()
            : [];
        const md = await mdCache.get();
        const unitNameById = new Map(soldDocs.map(p => {
            const unit = p.unit_id ? md.maps.productUnits.get(p.unit_id.toString()) : null;
            return [p._id.toString(), unit ? unit.name : ''];
        }));

        for (const txn of todayTransactions) {
            totalSales += txn.total_amount || 0;

            // เงินสดหน้าร้านนับเฉพาะเงินสดจริง เงินโอนไม่เข้าลิ้นชัก
            if (txn.payment_method === 'จัดไฟแนนซ์' || txn.payment_type === 'จัดไฟแนนซ์') {
                const down = Number(txn.down_payment) || 0;
                const fees = (Number(txn.contract_fee) || 0) + (Number(txn.icloud_fee) || 0);
                financeDownpayment += down;
                // กติกาบิลเก่าที่ไม่ได้บันทึกว่าดาวน์จ่ายด้วยอะไร (ถือเป็นเงินสด) อยู่ใน splitFinanceReceived ที่เดียว
                const fin = splitFinanceReceived(txn, down + fees);
                // + เงินที่รับหน้าร้านเกินดาวน์/ค่าธรรมเนียม (เช่น ค่าอุปกรณ์เสริมในบิลไฟแนนซ์)
                cashReceived += fin.cash + (Number(txn.finance_extra_cash) || 0);
                transferReceived += fin.transfer + (Number(txn.finance_extra_transfer) || 0);
            } else {
                // cash_amount คือเงินสดที่หักเงินทอนแล้ว · บิลเก่าที่ไม่มีทั้งยอดสดและยอดโอน ใช้ยอดบิลเว้นแต่ระบุว่าโอน
                const cash = Number(txn.cash_amount) || 0;
                const transfer = Number(txn.transfer_amount) || 0;
                if (cash || transfer) { cashReceived += cash; transferReceived += transfer; }
                else if (txn.payment_method !== 'โอนเงิน') cashReceived += Number(txn.total_amount) || 0;
                else transferReceived += Number(txn.total_amount) || 0;
            }

            // นับจำนวนเครื่องแยกรายบิลไว้ด้วย หน้าสรุปยอดขายรายวันเอาไปรวมเป็นยอดรายพนักงาน
            // (คิดจากลูปเดิมที่มี unitName อยู่แล้ว ไม่ได้ยิง query เพิ่ม)
            let txnDevices = 0;
            for (const item of txn.items) {
                const unitName = item.product_id
                    ? (unitNameById.get(item.product_id.toString()) || '')
                    : '';
                if (unitName === 'เครื่อง') {
                    txnDevices += item.quantity || 0;
                }
            }
            txn.devices_count = txnDevices;
            devicesSold += txnDevices;
        }

        // เงินสดจากการเคลมซัพที่รับวันนี้ เข้าลิ้นชักด้วย (ไม่นับเป็นยอดขาย)
        const claimCashRows = await findClaimCash(todayStart, todayEnd, branchId);
        cashReceived += claimCashRows.reduce((sum, c) => sum + (c.resolution.cash_amount || 0), 0);

        // เงินมัดจำส่วนที่เป็นเงินสดเข้าลิ้นชักวันที่รับ · ใบที่ยกเลิกแบบคืนเงินวันนี้ หักเงินสดที่คืนออกจากลิ้นชัก
        // ใบเก่าที่ไม่ได้แยกยอดสด/โอน ถือตามวิธีชำระ (เงินสด = ทั้งก้อน)
        const depCashPart = (d) => {
            const cash = Number(d.cash_amount) || 0;
            const transfer = Number(d.transfer_amount) || 0;
            if (cash || transfer) return cash;
            return d.payment_method === 'เงินสด' ? (Number(d.deposit_amount) || 0) : 0;
        };
        const depBranch = branchId ? { branch_id: branchId } : {};
        const [depReceivedToday, depRefundedToday] = await Promise.all([
            Deposit.find({ ...depBranch, createdAt: { $gte: todayStart, $lte: todayEnd } }).lean(),
            Deposit.find({ ...depBranch, status: 'ยกเลิก', cancel_refund: { $ne: false }, cancelled_at: { $gte: todayStart, $lte: todayEnd } }).lean()
        ]);
        cashReceived += depReceivedToday.reduce((sum, d) => sum + depCashPart(d), 0);
        cashReceived -= depRefundedToday.reduce((sum, d) => sum + depCashPart(d), 0);
        // เงินโอนของมัดจำ: ใบเก่าที่ไม่แยกยอด ถือตามวิธีชำระ (โอนเงิน = ทั้งก้อน) · ยกเลิกคืนเงินวันนี้หักออก
        const depTransferPart = (d) => {
            const cash = Number(d.cash_amount) || 0;
            const transfer = Number(d.transfer_amount) || 0;
            if (cash || transfer) return transfer;
            return d.payment_method === 'โอนเงิน' ? (Number(d.deposit_amount) || 0) : 0;
        };
        transferReceived += depReceivedToday.reduce((sum, d) => sum + depTransferPart(d), 0);
        transferReceived -= depRefundedToday.reduce((sum, d) => sum + depTransferPart(d), 0);

        const cashAccount = await AccountChart.findOne({ account_code: '111101' }).lean();
        let cashDisbursed = 0;
        if (cashAccount) {
            const dvQuery = {
                payment_date: { $gte: todayStart, $lte: todayEnd },
                credit_account_id: cashAccount._id
            };
            if (branchId) {
                dvQuery.branch_id = branchId;
            }
            const todayDisbursements = await DisbursementVoucher.find(dvQuery).lean();
            // Use net_amount + vat_amount (== voucher total_amount), not the raw `amount`
            // field — for VAT_EXCLUDED vouchers `amount` is only the net portion, so
            // summing it alone understates actual cash paid out by the VAT amount.
            // Fall back to `amount` for legacy vouchers created before net_amount/vat_amount
            // existed, so they don't silently contribute 0 to today's cash-out total.
            cashDisbursed = todayDisbursements.reduce((sum, v) => sum + ((v.net_amount || v.amount || 0) + (v.vat_amount || 0)), 0);
        }

        await attachDepositCustomer(todayTransactions);

        // บิลที่ยกเลิกไม่ใช่เงินที่รับจริง: มุมมอง "ยกเลิกแล้ว" แสดงยอดบิลกับรายการ แต่ตัวเลขเงินสด/โอน/ดาวน์เป็น 0
        res.json({
            success: true,
            data: {
                total_sales: totalSales,
                cash_received: cancelledView ? 0 : cashReceived,
                transfer_received: cancelledView ? 0 : transferReceived,
                finance_downpayment: cancelledView ? 0 : financeDownpayment,
                devices_sold: devicesSold,
                cash_disbursed: cancelledView ? 0 : cashDisbursed,
                bills: todayTransactions,
                period: {
                    start: todayStart.toISOString(),
                    end: todayEnd.toISOString(),
                    isSingleDay
                },
                cancelled_view: cancelledView,
                branches: md.lists.branches
                    .map(b => ({ _id: b._id, name: b.name }))
                    .sort((a, b) => a.name.localeCompare(b.name, 'th')),
                scope: {
                    branchId: branchId ? String(branchId) : '',
                    canFilter: canFilterBranch
                }
            }
        });
    } catch (error) {
        console.error('Error fetching daily sales summary:', error);
        res.status(500).json({
            success: false,
            message: 'เกิดข้อผิดพลาดในการดึงข้อมูลสรุปยอดขายรายวัน'
        });
    }
});

// ==========================================
// Dashboard Statistics API (สถิติแดชบอร์ด)
// ==========================================

// GET /api/dashboard-stats?branch_id=&start=&end=&status=
// หน้าที่: รวมตัวเลขทุกการ์ดของหน้าแดชบอร์ดไว้ใน request เดียว
//
// ⚠️ ทุกตัวเลขที่ส่งออกจาก endpoint นี้ต้องคำนวณจากข้อมูลจริงในฐานข้อมูลเท่านั้น
//    ช่องไหนที่ระบบยังไม่มีข้อมูลต้นทาง (เช่น "เป้าหมายยอดขายรายสาขา" ที่ Branch ไม่มี field เก็บ)
//    ห้ามใส่ค่าสมมติมาแทน — ให้ตัดช่องนั้นออกจากทั้ง API และหน้าจอไปเลย
//
// ช่วงเวลา: start/end เป็น YYYY-MM-DD (ไม่ส่งมา = วันนี้)
// ตัวเลข % เทียบกับ "ช่วงก่อนหน้าที่ยาวเท่ากัน" เสมอ เช่น ช่วงวันนี้ -> เทียบเมื่อวาน
router.get('/dashboard-stats', async (req, res) => {
    try {
        // ตรวจสิทธิ์ฝั่งเซิร์ฟเวอร์ ไม่พึ่งแค่การซ่อนเมนูบนหน้าจอ
        if (!req.user.permissions || !req.user.permissions.view_dashboard) {
            return res.status(403).json({ success: false, message: 'ไม่มีสิทธิ์ดูแดชบอร์ด' });
        }
        const DEVICE_UNIT = 'เครื่อง'; // ProductUnit ที่ถือเป็น "เครื่อง" ที่เหลือนับเป็นอุปกรณ์เสริม

        // ---------- ช่วงเวลา ----------
        const parseDay = (s, endOfDay) => {
            const d = s ? new Date(`${s}T00:00:00`) : new Date();
            if (isNaN(d.getTime())) return null;
            if (endOfDay) d.setHours(23, 59, 59, 999); else d.setHours(0, 0, 0, 0);
            return d;
        };
        const periodStart = parseDay(req.query.start, false) || parseDay(null, false);
        const periodEnd = parseDay(req.query.end || req.query.start, true) || parseDay(null, true);

        // ช่วงก่อนหน้าที่ยาวเท่ากัน (ต่อท้ายกันพอดี ไม่ทับซ้อน)
        const spanMs = periodEnd.getTime() - periodStart.getTime();
        const prevEnd = new Date(periodStart.getTime() - 1);
        const prevStart = new Date(prevEnd.getTime() - spanMs);

        const isSingleDay = periodStart.toDateString() === periodEnd.toDateString();
        const comparisonLabel = isSingleDay ? 'จากเมื่อวาน' : 'จากช่วงก่อนหน้า';

        // ---------- ขอบเขตสาขา ----------
        // ต้องผ่าน getRequestedBranchId เสมอ ห้ามอ่าน req.query.branch_id ตรงๆ (ดู CLAUDE.md)
        const requestedBranch = getRequestedBranchId(req);
        const branchFilter = {};
        if (requestedBranch && requestedBranch !== 'ALL') {
            branchFilter.branch_id = new mongoose.Types.ObjectId(requestedBranch);
        }

        // ---------- สถานะบิล ----------
        const statusFilter = {};
        if (req.query.status) statusFilter.status = req.query.status;

        const txnFields = 'branch_id items total_amount status created_at';
        const txnQuery = (from, to) => Transaction.find({
            created_at: { $gte: from, $lte: to },
            ...branchFilter,
            ...statusFilter
        }, txnFields).lean();

        // ---------- ยิงงานที่ไม่ขึ้นต่อกันพร้อมกันทีเดียว ----------
        const yearStart = new Date(periodEnd.getFullYear(), 0, 1, 0, 0, 0, 0);
        const yearEnd = new Date(periodEnd.getFullYear(), 11, 31, 23, 59, 59, 999);

        const stockBranchMatch = branchFilter.branch_id
            ? [{ $match: { 'stock_balances.branch_id': branchFilter.branch_id } }]
            : [];

        // กำไรสุทธิ: ใช้สูตรเดียวกับหน้า "งบกำไรขาดทุน" (utils/pnlReport.js) ให้ตัวเลขตรงกับบัญชีทุกบาท
        // ขอบวันแปลงเป็นเวลาไทย (+07:00) แบบเดียวกับหน้างบ · สาขาตามขอบเขตของผู้ใช้ (branchFilter) · ไม่ขึ้นกับตัวกรองสถานะบิล
        const localYmd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
        const thaiDay = (d, endOfDay) => new Date(`${localYmd(d)}T${endOfDay ? '23:59:59.999' : '00:00:00.000'}+07:00`);
        const pnlBranch = branchFilter.branch_id ? { branch_id: branchFilter.branch_id } : {};

        const [
            periodTxns, prevTxns, yearTxns,
            stockAgg, newMembers, prevNewMembers,
            recentPOs, cache,
            curPnl, prevPnl
        ] = await Promise.all([
            txnQuery(periodStart, periodEnd),
            txnQuery(prevStart, prevEnd),
            Transaction.find({
                created_at: { $gte: yearStart, $lte: yearEnd },
                ...branchFilter, ...statusFilter
            }, 'branch_id items total_amount created_at').lean(),

            // สต็อก: จำนวนชิ้นรวม + มูลค่าตามราคาทุน (คิดจาก stock_balances เท่านั้น
            // เพราะ Product ไม่มี quantity ระดับบนสุดแล้วหลัง migrateProductsToERP)
            Product.aggregate([
                { $unwind: { path: '$stock_balances', preserveNullAndEmptyArrays: false } },
                ...stockBranchMatch,
                {
                    $group: {
                        _id: null,
                        totalQty: { $sum: { $ifNull: ['$stock_balances.quantity', 0] } },
                        totalValue: {
                            $sum: {
                                $multiply: [
                                    { $ifNull: ['$stock_balances.quantity', 0] },
                                    { $ifNull: ['$cost_price', 0] }
                                ]
                            }
                        }
                    }
                }
            ]),

            Member.countDocuments({ createdAt: { $gte: periodStart, $lte: periodEnd } }),
            Member.countDocuments({ createdAt: { $gte: prevStart, $lte: prevEnd } }),

            PurchaseOrder.find(branchFilter.branch_id ? { branch_id: branchFilter.branch_id } : {},
                'po_number supplier_name status items discount createdAt')
                .sort({ createdAt: -1 }).limit(5).lean(),

            mdCache.get(),

            computePnl({ startDate: thaiDay(periodStart, false), endDate: thaiDay(periodEnd, true), branchMatch: pnlBranch }),
            computePnl({ startDate: thaiDay(prevStart, false), endDate: thaiDay(prevEnd, true), branchMatch: pnlBranch })
        ]);

        // ---------- ต้นทุน/หมวดหมู่ของสินค้าที่ขายไป (query เดียวด้วย $in ไม่วน findById) ----------
        const allTxns = [...periodTxns, ...prevTxns, ...yearTxns];
        const soldIds = [...new Set(
            allTxns.flatMap(t => (t.items || []).filter(i => i.product_id).map(i => String(i.product_id)))
        )];
        const soldProducts = soldIds.length
            ? await Product.find({ _id: { $in: soldIds } }, 'cost_price unit_id').lean()
            : [];

        const unitMap = cache.maps.productUnits;
        const productInfo = new Map(soldProducts.map(p => {
            const unit = p.unit_id ? unitMap.get(String(p.unit_id)) : null;
            return [String(p._id), {
                cost: p.cost_price || 0,
                isDevice: !!(unit && unit.name === DEVICE_UNIT),
                known: !!unit
            }];
        }));

        // ยอดขาย/กำไร/หมวดหมู่ของบิลชุดหนึ่ง
        const summarise = (txns) => {
            let sales = 0, profit = 0, device = 0, accessory = 0, unknown = 0;
            for (const t of txns) {
                sales += t.total_amount || 0;
                for (const item of (t.items || [])) {
                    const line = (item.price || 0) * (item.quantity || 0);
                    const info = item.product_id ? productInfo.get(String(item.product_id)) : null;
                    if (info) {
                        profit += line - (info.cost * (item.quantity || 0));
                        if (!info.known) unknown += line;
                        else if (info.isDevice) device += line;
                        else accessory += line;
                    } else {
                        unknown += line; // สินค้าถูกลบไปแล้ว — นับยอดไว้แต่ไม่เดาหมวดหมู่
                    }
                }
            }
            return { sales, profit, orders: txns.length, device, accessory, unknown };
        };

        const cur = summarise(periodTxns);
        const prev = summarise(prevTxns);

        // เทียบเป็น % — ถ้าช่วงก่อนหน้าเป็น 0 จะหารไม่ได้ ส่ง null ไปให้หน้าจอไม่ต้องแสดงบรรทัดนั้น
        const pctChange = (now, before) => {
            if (!before) return null;
            // หารด้วยค่าสัมบูรณ์: ช่วงก่อนขาดทุน (ติดลบ) แล้วช่วงนี้ดีขึ้น ต้องขึ้นเป็นบวก ไม่ใช่กลับทิศ
            return ((now - before) / Math.abs(before)) * 100;
        };

        // ---------- ยอดขายรายเดือนของปีนี้ แยกเครื่อง/อุปกรณ์เสริม ----------
        const monthly = Array.from({ length: 12 }, (_, i) => ({
            month: i + 1, device: 0, accessory: 0, unknown: 0, total: 0
        }));
        for (const t of yearTxns) {
            const m = new Date(t.created_at).getMonth();
            for (const item of (t.items || [])) {
                const line = (item.price || 0) * (item.quantity || 0);
                const info = item.product_id ? productInfo.get(String(item.product_id)) : null;
                if (info && info.known) {
                    if (info.isDevice) monthly[m].device += line; else monthly[m].accessory += line;
                } else {
                    monthly[m].unknown += line;
                }
            }
            monthly[m].total += t.total_amount || 0;
        }

        // ---------- ผลการดำเนินการรายสาขา (เทียบเป้าหมายรายเดือน) ----------
        // เป้าหมายคือค่า Branch.monthly_target (บาท/เดือน · 0 = ยังไม่ตั้งเป้า) ที่ผู้ดูแลตั้งเองในหน้าจัดการสาขา
        // ยอดเทียบเป้า = ยอดสะสมตั้งแต่ต้นเดือนของ "วันที่สิ้นสุด" ที่เลือก ถึงวันที่สิ้นสุดนั้น
        // (ไม่ขึ้นกับความยาวของช่วงที่เลือก เพราะเป้าเป็นรายเดือน) · ตัวเลขทุกตัวมาจากบิลจริง ไม่มีค่าสมมติ
        const branchMap = cache.maps.branches;
        const monthStart = new Date(periodEnd.getFullYear(), periodEnd.getMonth(), 1, 0, 0, 0, 0);
        const monthSalesByBranch = new Map();
        const monthDevicesByBranch = new Map();
        // จำนวนเครื่องในบิล: นับเฉพาะสินค้าที่หน่วยนับเป็น "เครื่อง" (เหมือนการนับเครื่องที่ขายได้ของหน้าสรุปยอดขายรายวัน)
        const devicesOfTxn = (t) => (t.items || []).reduce((a, it) => {
            const info = it.product_id ? productInfo.get(String(it.product_id)) : null;
            return a + (info && info.isDevice ? (it.quantity || 0) : 0);
        }, 0);
        for (const t of yearTxns) {
            const ts = new Date(t.created_at);
            if (ts < monthStart || ts > periodEnd) continue;
            const key = t.branch_id ? String(t.branch_id) : 'unknown';
            monthSalesByBranch.set(key, (monthSalesByBranch.get(key) || 0) + (t.total_amount || 0));
            monthDevicesByBranch.set(key, (monthDevicesByBranch.get(key) || 0) + devicesOfTxn(t));
        }

        const byBranch = new Map();
        // แสดงทุกสาขา (ตามขอบเขตที่ดูได้) แม้ช่วงนี้ยังไม่มียอด — ผู้บริหารต้องเห็นสาขาที่ยังเงียบอยู่ด้วย
        for (const b of cache.lists.branches) {
            const key = String(b._id);
            if (branchFilter.branch_id && key !== String(branchFilter.branch_id)) continue;
            byBranch.set(key, { branch_id: key, branch: b.name, sales: 0, profit: 0, orders: 0, devices: 0 });
        }
        for (const t of periodTxns) {
            const key = t.branch_id ? String(t.branch_id) : 'unknown';
            if (!byBranch.has(key)) {
                const b = t.branch_id ? branchMap.get(key) : null;
                byBranch.set(key, { branch_id: key, branch: b ? b.name : 'ไม่ระบุสาขา', sales: 0, profit: 0, orders: 0, devices: 0 });
            }
            const row = byBranch.get(key);
            row.sales += t.total_amount || 0;
            row.orders += 1;
            row.devices += devicesOfTxn(t);
            for (const item of (t.items || [])) {
                const info = item.product_id ? productInfo.get(String(item.product_id)) : null;
                if (info) row.profit += ((item.price || 0) - info.cost) * (item.quantity || 0);
            }
        }
        const branchPerformance = [...byBranch.values()].map(row => {
            const b = branchMap.get(row.branch_id);
            return {
                ...row,
                target: b && b.monthly_target ? b.monthly_target : 0,                    // เป้ายอดขาย (บาท) — เสริม
                targetUnits: b && b.monthly_target_units ? b.monthly_target_units : 0,   // เป้าจำนวนเครื่อง — หลัก
                monthSales: monthSalesByBranch.get(row.branch_id) || 0,
                monthDevices: monthDevicesByBranch.get(row.branch_id) || 0
            };
        }).sort((a, b) => b.sales - a.sales || a.branch.localeCompare(b.branch, 'th'));

        // ---------- สินค้าขายดี ----------
        const productSales = new Map();
        for (const t of periodTxns) {
            for (const item of (t.items || [])) {
                const name = item.product_name || 'ไม่ระบุชื่อสินค้า';
                if (!productSales.has(name)) productSales.set(name, { name, qty: 0, amount: 0 });
                const row = productSales.get(name);
                row.qty += item.quantity || 0;
                row.amount += (item.price || 0) * (item.quantity || 0);
            }
        }
        const topProducts = [...productSales.values()].sort((a, b) => b.amount - a.amount).slice(0, 5);

        // ---------- รายรับ - รายจ่าย ----------
        // ใช้ตัวเลขจากงบกำไรขาดทุน (curPnl) ชุดเดียวกับการ์ดกำไรสุทธิ — รวม = รวมรายได้/รวมค่าใช้จ่ายของงบ, กำไรสุทธิ = ท้ายงบ
        const pnlSum = curPnl.summary;
        const detailOf = (section) => curPnl.reportLines
            .filter(l => l.section === section && !l.is_bold && l.amount !== 0)
            .map(l => ({ label: l.display_name, amount: l.amount }));
        const byAmount = (rows) => rows.filter(r => r.amount !== 0).sort((a, b) => b.amount - a.amount);
        const income = {
            total: pnlSum.totalRevenue,
            breakdown: byAmount([
                { label: 'รายได้จากการขายสินค้าและบริการ', amount: pnlSum.salesRevenue },
                { label: 'ค่าคอมมิชชันจากไฟแนนซ์', amount: pnlSum.commission },
                { label: 'รายได้อื่นๆ', amount: pnlSum.otherIncome },
                ...detailOf('revenue')
            ])
        };
        const expense = { total: pnlSum.totalExpense, breakdown: byAmount(detailOf('expense')) };
        const netProfit = pnlSum.netProfit;

        // ---------- ใบสั่งซื้อล่าสุด ----------
        const poRows = recentPOs.map(po => {
            const amount = (po.items || []).reduce(
                (s, i) => s + (i.cost_price || 0) * (i.ordered_qty || 0), 0
            ) - (po.discount || 0);
            return {
                po_number: po.po_number,
                supplier_name: po.supplier_name,
                amount,
                status: po.status,
                created_at: po.createdAt
            };
        });

        res.status(200).json({
            success: true,
            data: {
                period: {
                    start: periodStart, end: periodEnd,
                    isSingleDay, comparisonLabel,
                    generatedAt: new Date()
                },
                kpi: {
                    // การ์ดใบแรก = "รวมรายได้" ของงบกำไรขาดทุน (ยอดขายสุทธิ + ค่าคอมไฟแนนซ์ + รายได้อื่น) ให้ตรงกับหน้างบ
                    sales: { value: curPnl.summary.totalRevenue, changePct: pctChange(curPnl.summary.totalRevenue, prevPnl.summary.totalRevenue) },
                    // ชื่อช่องคงเดิม (grossProfit) กันหน้าจอเดิมพัง แต่ค่าเป็น "กำไรสุทธิ" ตามงบกำไรขาดทุนแล้ว
                    grossProfit: { value: curPnl.summary.netProfit, changePct: pctChange(curPnl.summary.netProfit, prevPnl.summary.netProfit) },
                    orders: { value: cur.orders, changePct: pctChange(cur.orders, prev.orders) },
                    newMembers: { value: newMembers, changePct: pctChange(newMembers, prevNewMembers) },
                    stockQty: stockAgg.length ? stockAgg[0].totalQty : 0,
                    stockValue: stockAgg.length ? stockAgg[0].totalValue : 0
                },
                targetMonth: monthStart.toISOString(),
                monthlySales: monthly,
                branchPerformance,
                categoryMix: {
                    device: cur.device,
                    accessory: cur.accessory,
                    unknown: cur.unknown,
                    total: cur.device + cur.accessory + cur.unknown
                },
                cashflow: { income, expense, netProfit },
                topProducts,
                recentPurchaseOrders: poRows,
                branches: cache.lists.branches
                    .map(b => ({ _id: b._id, name: b.name }))
                    .sort((a, b) => a.name.localeCompare(b.name, 'th')),
                scope: { branchId: requestedBranch === 'ALL' ? '' : String(requestedBranch || '') }
            }
        });

    } catch (error) {
        console.error('API Error GET /api/dashboard-stats:', error);
        res.status(500).json({
            success: false,
            message: 'เกิดข้อผิดพลาดในการดึงข้อมูลสถิติแดชบอร์ด'
        });
    }
});

// ==========================================
// Role Management APIs (จัดการระดับสิทธิ์)
// ==========================================

// GET /api/roles - ดึงรายการ Role ทั้งหมด
router.get('/roles', async (req, res) => {
    try {
        const perms = req.user.permissions || {};
        const roles = await Role.find().sort({ createdAt: 1 }).lean();
        // ผู้ไม่มีสิทธิ์จัดการตำแหน่ง/บุคลากร เห็นแค่ชื่อตำแหน่ง ไม่เห็นตารางสิทธิ์
        if (!perms.manage_roles && !perms.manage_personnel) {
            return res.status(200).json({ success: true, data: roles.map(r => ({ _id: r._id, name: r.name })) });
        }
        res.status(200).json({ success: true, data: roles });
    } catch (error) {
        console.error('API Error GET /api/roles:', error);
        res.status(500).json({ success: false, message: 'เกิดข้อผิดพลาดในการดึงข้อมูลสิทธิ์' });
    }
});

// POST /api/roles - สร้าง Role ใหม่
router.post('/roles', requirePerm('manage_roles'), async (req, res) => {
    try {
        const { name, permissions } = req.body;
        if (!name) return res.status(400).json({ success: false, message: 'กรุณาระบุชื่อตำแหน่ง' });

        const exists = await Role.findOne({ name });
        if (exists) return res.status(400).json({ success: false, message: 'ชื่อตำแหน่งนี้มีอยู่แล้ว' });

        const role = new Role({ name, permissions: permissions || {} });
        await role.save();

        // Log role creation
        await logActivity(req, 'CREATE', 'ROLE', `สร้างระดับสิทธิ์/ตำแหน่งใหม่: ${name}`, null, role._id);

        console.log(`[ROLE] สร้างตำแหน่งใหม่: ${name}`);
        res.status(201).json({ success: true, data: role, message: 'สร้างตำแหน่งสำเร็จ' });
    } catch (error) {
        console.error('API Error POST /api/roles:', error);
        res.status(500).json({ success: false, message: 'เกิดข้อผิดพลาดในการสร้างตำแหน่ง' });
    }
});

// PUT /api/roles/:id - แก้ไข Role
router.put('/roles/:id', requirePerm('manage_roles'), async (req, res) => {
    try {
        const { name, permissions } = req.body;
        const updateData = {};
        if (name) updateData.name = name;
        if (permissions) updateData.permissions = permissions;

        const role = await Role.findByIdAndUpdate(req.params.id, updateData, { new: true });
        if (!role) return res.status(404).json({ success: false, message: 'ไม่พบตำแหน่งที่ต้องการแก้ไข' });

        // Log role update
        await logActivity(req, 'UPDATE', 'ROLE', `แก้ไขระดับสิทธิ์/ตำแหน่ง: ${role.name}`, null, role._id);

        console.log(`[ROLE] แก้ไขตำแหน่ง: ${role.name}`);
        res.status(200).json({ success: true, data: role, message: 'แก้ไขตำแหน่งสำเร็จ' });
    } catch (error) {
        console.error('API Error PUT /api/roles/:id:', error);
        res.status(500).json({ success: false, message: 'เกิดข้อผิดพลาดในการแก้ไขตำแหน่ง' });
    }
});

// DELETE /api/roles/:id - ลบ Role
router.delete('/roles/:id', requirePerm('manage_roles'), async (req, res) => {
    try {
        const role = await Role.findByIdAndDelete(req.params.id);
        if (!role) return res.status(404).json({ success: false, message: 'ไม่พบตำแหน่งที่ต้องการลบ' });

        // Log role deletion
        await logActivity(req, 'DELETE', 'ROLE', `ลบระดับสิทธิ์/ตำแหน่ง: ${role.name}`, null, role._id);

        console.log(`[ROLE] ลบตำแหน่ง: ${role.name}`);
        res.status(200).json({ success: true, message: `ลบตำแหน่ง "${role.name}" สำเร็จ` });
    } catch (error) {
        console.error('API Error DELETE /api/roles/:id:', error);
        res.status(500).json({ success: false, message: 'เกิดข้อผิดพลาดในการลบตำแหน่ง' });
    }
});

// ==========================================
// Audit Logs (ประวัติกิจกรรมพนักงานและระบบ)
// ==========================================
router.get('/audit-logs', async (req, res) => {
    try {
        const userRole = req.user && req.user.role ? req.user.role : '';
        const userPermissions = req.user && req.user.permissions ? req.user.permissions : {};

        // จำกัดสิทธิ์เฉพาะผู้มีสิทธิ์ดูประวัติกิจกรรมระบบเท่านั้น
        const hasAccess = !!userPermissions.view_audit_logs;

        if (!hasAccess) {
            return res.status(403).json({
                success: false,
                message: 'คุณไม่มีสิทธิ์เข้าถึงข้อมูลประวัติการทำงานของระบบ'
            });
        }

        const page = parseInt(req.query.page) || 1;
        const limit = parseInt(req.query.limit) || 50;
        const skip = (page - 1) * limit;

        const filter = {};

        // ค้นหาข้อความ (ครอบคลุม description, reference_no, user_name)
        if (req.query.search && req.query.search.trim() !== '') {
            const searchRegex = new RegExp(escapeRegexText(req.query.search.trim()), 'i');
            filter.$or = [
                { description: searchRegex },
                { reference_no: searchRegex },
                { user_name: searchRegex }
            ];
        }

        // กรองตาม Module
        if (req.query.module && req.query.module.trim() !== '' && req.query.module !== 'ALL') {
            filter.module = req.query.module.trim();
        }

        // กรองตาม Action
        if (req.query.action && req.query.action.trim() !== '' && req.query.action !== 'ALL') {
            filter.action = req.query.action.trim();
        }

        // กรองตามผู้ใช้
        if (req.query.user_name && req.query.user_name.trim() !== '') {
            filter.user_name = new RegExp(escapeRegexText(req.query.user_name.trim()), 'i');
        }

        // กรองตามสาขา — log ใหม่มี branch_id ในตัว ส่วน log เก่าที่บันทึกก่อนมีฟิลด์นี้
        // ยึดตามสาขาปัจจุบันของพนักงานคนนั้นแทน (ใช้ $and เพราะ filter.$or ถูกใช้กับการค้นหาไปแล้ว)
        const branchQuery = String(req.query.branch_id || '').trim();
        if (branchQuery && branchQuery !== 'ALL') {
            if (!mongoose.Types.ObjectId.isValid(branchQuery)) {
                return res.status(400).json({ success: false, message: 'รหัสสาขาไม่ถูกต้อง' });
            }
            const branchEmployees = await Employee.find({ branch_id: branchQuery }).select('_id').lean();
            filter.$and = [{
                $or: [
                    { branch_id: branchQuery },
                    { branch_id: null, user_id: { $in: branchEmployees.map(e => e._id) } }
                ]
            }];
        }

        const [total, logs, md] = await Promise.all([
            AuditLog.countDocuments(filter),
            AuditLog.find(filter)
                .sort({ createdAt: -1 })
                .skip(skip)
                .limit(limit)
                .lean(),
            mdCache.get()
        ]);

        // ข้อมูลพนักงานของทุก log ในหน้านี้ — ดึงครั้งเดียวด้วย $in (ไม่ใช่ทีละแถว)
        //   emp_code / emp_role : รหัสพนักงาน + ตำแหน่ง ให้รู้ว่า "พนักงานขาย" แถวนี้คือใครกันแน่
        //   branch_id           : สาขาปัจจุบัน ใช้กับ log เก่าที่บันทึกก่อนเก็บสาขาในตัว log
        const pageUserIds = [...new Set(logs.filter(l => l.user_id).map(l => String(l.user_id)))];
        const empById = new Map();
        if (pageUserIds.length) {
            const emps = await Employee.find({ _id: { $in: pageUserIds } }).select('emp_id role branch_id').lean();
            emps.forEach(e => empById.set(String(e._id), e));
        }
        logs.forEach(log => {
            const emp = empById.get(String(log.user_id)) || null;
            log.emp_code = emp ? emp.emp_id : null;
            log.emp_role = emp ? emp.role : null;

            const inferred = !log.branch_id;
            const branchId = log.branch_id ? String(log.branch_id) : (emp && emp.branch_id ? String(emp.branch_id) : null);
            const branch = branchId ? md.maps.branches.get(branchId) : null;
            log.branch_name = branch ? branch.name : null;
            log.branch_inferred = inferred && !!branch;
        });

        res.status(200).json({
            success: true,
            data: logs,
            pagination: {
                total,
                page,
                limit,
                pages: Math.ceil(total / limit)
            }
        });
    } catch (error) {
        console.error('API Error GET /api/audit-logs:', error);
        res.status(500).json({
            success: false,
            message: 'เกิดข้อผิดพลาดในการดึงข้อมูลประวัติกิจกรรม'
        });
    }
});

// ==========================================
// Member Management APIs (จัดการสมาชิก)
// ==========================================

// GET /api/members/search - ค้นหาสมาชิก
router.get('/members/search', async (req, res) => {
    try {
        const query = req.query.q || '';
        if (!query || query.length < 2) return res.json({ success: true, data: [] });

        const members = await Member.find({
            $or: [
                { first_name: { $regex: query, $options: 'i' } },
                { last_name: { $regex: query, $options: 'i' } },
                { phone: { $regex: query, $options: 'i' } },
                canSeeFullCitizenId(req) ? { citizen_id: { $regex: query, $options: 'i' } } : { citizen_id: query }, // ผู้ไม่มีสิทธิ์ ค้นด้วยเลขบัตรได้เฉพาะตรงทั้งหมด กันไล่เดาทีละหลัก
                { member_number: { $regex: query, $options: 'i' } }
            ]
        }).limit(10).lean();

        res.json({ success: true, data: maskMembers(req, members) });
    } catch (error) {
        console.error('API Error GET /api/members/search:', error);
        res.status(500).json({ success: false, message: 'Internal Server Error' });
    }
});

// GET /api/members - ดึงข้อมูลสมาชิกทั้งหมด
router.get('/members', async (req, res) => {
    try {
        // Pagination แบบไม่ทำลาย backward compat: ไม่ส่ง page/limit มา = คืนพฤติกรรมเดิม (ทั้งหมด)
        const page = parseInt(req.query.page, 10);
        const limit = parseInt(req.query.limit, 10);
        const usePagination = Number.isInteger(page) && page > 0 && Number.isInteger(limit) && limit > 0;

        let membersQuery = Member.find().sort({ createdAt: -1 });
        if (usePagination) {
            membersQuery = membersQuery.skip((page - 1) * limit).limit(limit);
        }

        const [members, total] = await Promise.all([
            membersQuery.lean(),
            usePagination ? Member.countDocuments() : Promise.resolve(null)
        ]);

        res.status(200).json({
            success: true,
            data: maskMembers(req, members),
            ...(usePagination ? { pagination: { page, limit, total } } : {})
        });
    } catch (error) {
        console.error('API Error GET /api/members:', error);
        res.status(500).json({ success: false, message: 'เกิดข้อผิดพลาดในการดึงข้อมูลสมาชิก' });
    }
});

// POST /api/members - เพิ่มสมาชิกใหม่
router.post('/members', requirePerm('do_pos'), async (req, res) => {
    try {
        const data = req.body;

        const requiredFields = [
            'citizen_id', 'prefix', 'first_name', 'last_name', 'first_name_en', 'last_name_en',
            'birthdate', 'card_expiry', 'gender', 'address', 'zipcode', 'phone',
            'facebook_name', 'facebook_link', 'line_id', 'referral_source', 'photo'
        ];
        for (const field of requiredFields) {
            if (!data[field] || (typeof data[field] === 'string' && data[field].trim() === '')) {
                return res.status(400).json({ success: false, message: 'กรุณากรอกข้อมูลให้ครบถ้วนทุกช่องรวมทั้งอ่านบัตรประชาชนด้วย' });
            }
        }
        if (!data.card_front_photo_base64 || data.card_front_photo_base64.trim() === '') {
            return res.status(400).json({ success: false, message: 'กรุณาแนบรูปถ่ายหน้าบัตรประชาชนด้วยทุกครั้ง' });
        }

        // ค่าที่เป็นตัวเลือกตายตัว (เพศ/ช่องทางที่รู้จัก) ต้องถูกต้องก่อนอัปโหลดรูปขึ้น Drive — ไม่งั้นบันทึกไม่ผ่านแล้วรูปค้างใน Drive
        for (const f of ['gender', 'referral_source']) {
            const allowed = Member.schema.path(f).enumValues || [];
            if (allowed.length && !allowed.includes(data[f])) {
                return res.status(400).json({ success: false, message: `ค่าของช่อง ${f === 'gender' ? 'เพศ' : 'ช่องทางที่รู้จัก'} ไม่ถูกต้อง` });
            }
        }

        // ตรวจสอบเลขบัตรประชาชนซ้ำ (ถ้ามี)
        if (data.citizen_id && data.citizen_id.trim() !== '') {
            const existing = await Member.findOne({ citizen_id: data.citizen_id.trim() });
            if (existing) {
                return res.status(400).json({ success: false, message: 'เลขบัตรประชาชนนี้มีอยู่ในระบบแล้ว' });
            }
        }

        let cardFrontPhotoUrl = '';
        if (data.card_front_photo_base64) {
            try {
                const matches = data.card_front_photo_base64.match(/^data:([A-Za-z-+\/]+);base64,([\s\S]+)$/);
                let buffer, mimeType;
                if (matches && matches.length === 3) {
                    mimeType = matches[1];
                    buffer = Buffer.from(matches[2], 'base64');
                } else {
                    mimeType = 'image/jpeg';
                    buffer = Buffer.from(data.card_front_photo_base64, 'base64');
                }
                const fileName = `ID_CARD_${(data.citizen_id || '').trim() || Date.now()}_FRONT_${Date.now()}.jpg`;
                const folderName = 'รูปหน้าบัตร';
                cardFrontPhotoUrl = await uploadBufferToDriveInFolder(buffer, mimeType, fileName, folderName);
            } catch (err) {
                console.error('Error uploading front card to Drive:', err);
            }
        }

        // อัปโหลดรูปหน้าตรงจากบัตร (data.photo) ขึ้น Drive แทนการเก็บ base64 ดิบใน DB ตรงๆ
        // (เดิมเก็บ base64 ทำให้ทุก query ที่ดึงรายชื่อสมาชิกโอนรูปเต็มมาด้วยทุกครั้ง หนักกับเน็ตช้า)
        const photoUrl = await uploadMemberPhotoIfNeeded(data.photo, data.citizen_id);

        // Auto Generate Member Number: SMXXXXX (เช่น SM00001)
        const member_number = await nextDocNo(Member, 'member_number', 'SM', 5);

        const newMember = new Member({
            member_number: member_number,
            citizen_id: (data.citizen_id || '').trim(),
            prefix: data.prefix || '',
            first_name: data.first_name || '',
            last_name: data.last_name || '',
            first_name_en: data.first_name_en || '',
            last_name_en: data.last_name_en || '',
            birthdate: data.birthdate || '',
            card_expiry: data.card_expiry || '',
            gender: data.gender || '',
            address: data.address || '',
            photo: photoUrl,
            card_front_photo: cardFrontPhotoUrl,
            zipcode: data.zipcode || '',
            phone: data.phone || '',
            facebook_name: data.facebook_name || '',
            facebook_link: data.facebook_link || '',
            line_id: data.line_id || '',
            referral_source: data.referral_source || ''
        });

        const saved = await newMember.save();
        console.log(`[MEMBER] เพิ่มสมาชิกใหม่: ${data.first_name} ${data.last_name}`);
        await logActivity(req, 'CREATE', 'MEMBER', `เพิ่มสมาชิกใหม่ ${saved.first_name} ${saved.last_name} (${saved.member_number})`, saved.member_number, saved._id);
        res.status(201).json({ success: true, message: 'เพิ่มสมาชิกใหม่สำเร็จ', data: saved });
    } catch (error) {
        console.error('API Error POST /api/members:', error);
        if (error.name === 'ValidationError') {
            return res.status(400).json({ success: false, message: 'ข้อมูลสมาชิกไม่ถูกต้อง กรุณาตรวจสอบอีกครั้ง' });
        }
        if (error.code === 11000) {
            return res.status(400).json({ success: false, message: 'เลขบัตรประชาชนนี้มีอยู่ในระบบแล้ว' });
        }
        res.status(500).json({ success: false, message: 'เกิดข้อผิดพลาดในการเพิ่มสมาชิก' });
    }
});

// PUT /api/members/:id - แก้ไขข้อมูลสมาชิก
router.put('/members/:id', requirePerm('do_pos'), async (req, res) => {
    try {
        const data = req.body;
        // ฟอร์มแก้ไขของผู้ที่เห็นเลขบัตรแบบปิดบังจะส่งค่า xxx กลับมา → ใช้เลขเดิมในฐานข้อมูลแทน
        if (typeof data.citizen_id === 'string' && /x/i.test(data.citizen_id)) {
            const cur = await Member.findById(req.params.id).select('citizen_id').lean();
            if (!cur) return res.status(404).json({ success: false, message: 'ไม่พบสมาชิก' });
            data.citizen_id = cur.citizen_id;
        }

        const requiredFields = [
            'citizen_id', 'prefix', 'first_name', 'last_name', 'first_name_en', 'last_name_en',
            'birthdate', 'card_expiry', 'gender', 'address', 'zipcode', 'phone',
            'facebook_name', 'facebook_link', 'line_id', 'referral_source', 'photo'
        ];
        for (const field of requiredFields) {
            if (!data[field] || (typeof data[field] === 'string' && data[field].trim() === '')) {
                return res.status(400).json({ success: false, message: 'กรุณากรอกข้อมูลให้ครบถ้วนทุกช่องรวมทั้งอ่านบัตรประชาชนด้วย' });
            }
        }
        if (!data.card_front_photo && !data.card_front_photo_base64) {
            return res.status(400).json({ success: false, message: 'กรุณาแนบรูปถ่ายหน้าบัตรประชาชนด้วยทุกครั้ง' });
        }

        // ตรวจสอบเลขบัตรประชาชนซ้ำ (ยกเว้นตัวเอง)
        if (data.citizen_id && data.citizen_id.trim() !== '') {
            const existing = await Member.findOne({ citizen_id: data.citizen_id.trim(), _id: { $ne: req.params.id } });
            if (existing) {
                return res.status(400).json({ success: false, message: 'เลขบัตรประชาชนนี้มีอยู่ในระบบแล้ว' });
            }
        }

        let cardFrontPhotoUrl = data.card_front_photo || '';
        if (data.card_front_photo_base64) {
            try {
                const matches = data.card_front_photo_base64.match(/^data:([A-Za-z-+\/]+);base64,([\s\S]+)$/);
                let buffer, mimeType;
                if (matches && matches.length === 3) {
                    mimeType = matches[1];
                    buffer = Buffer.from(matches[2], 'base64');
                } else {
                    mimeType = 'image/jpeg';
                    buffer = Buffer.from(data.card_front_photo_base64, 'base64');
                }
                const fileName = `ID_CARD_${(data.citizen_id || '').trim() || Date.now()}_FRONT_${Date.now()}.jpg`;
                const folderName = 'รูปหน้าบัตร';
                cardFrontPhotoUrl = await uploadBufferToDriveInFolder(buffer, mimeType, fileName, folderName);
            } catch (err) {
                console.error('Error uploading front card to Drive:', err);
            }
        }

        const photoUrl = await uploadMemberPhotoIfNeeded(data.photo, data.citizen_id);

        const updateData = {
            citizen_id: (data.citizen_id || '').trim(),
            prefix: data.prefix || '',
            first_name: data.first_name || '',
            last_name: data.last_name || '',
            first_name_en: data.first_name_en || '',
            last_name_en: data.last_name_en || '',
            birthdate: data.birthdate || '',
            card_expiry: data.card_expiry || '',
            gender: data.gender || '',
            address: data.address || '',
            photo: photoUrl,
            card_front_photo: cardFrontPhotoUrl,
            zipcode: data.zipcode || '',
            phone: data.phone || '',
            facebook_name: data.facebook_name || '',
            facebook_link: data.facebook_link || '',
            line_id: data.line_id || '',
            referral_source: data.referral_source || ''
        };

        const updated = await Member.findByIdAndUpdate(req.params.id, updateData, { new: true });
        if (!updated) return res.status(404).json({ success: false, message: 'ไม่พบสมาชิกที่ระบุ' });

        console.log(`[MEMBER] แก้ไขข้อมูลสมาชิก: ${data.first_name} ${data.last_name}`);
        await logActivity(req, 'UPDATE', 'MEMBER', `แก้ไขข้อมูลสมาชิก ${updated.first_name} ${updated.last_name} (${updated.member_number})`, updated.member_number, updated._id);
        res.status(200).json({ success: true, message: 'แก้ไขข้อมูลสมาชิกสำเร็จ', data: updated });
    } catch (error) {
        console.error('API Error PUT /api/members/:id:', error);
        if (error.code === 11000) {
            return res.status(400).json({ success: false, message: 'เลขบัตรประชาชนนี้มีอยู่ในระบบแล้ว' });
        }
        res.status(500).json({ success: false, message: 'เกิดข้อผิดพลาดในการแก้ไขข้อมูลสมาชิก' });
    }
});

// DELETE /api/members/:id - ลบสมาชิก
router.delete('/members/:id', requirePerm('do_pos'), async (req, res) => {
    try {
        const deleted = await Member.findByIdAndDelete(req.params.id);
        if (!deleted) return res.status(404).json({ success: false, message: 'ไม่พบสมาชิกที่ระบุ' });

        console.log(`[MEMBER] ลบสมาชิก: ${deleted.first_name} ${deleted.last_name}`);
        await logActivity(req, 'DELETE', 'MEMBER', `ลบสมาชิก ${deleted.first_name} ${deleted.last_name} (${deleted.member_number})`, deleted.member_number, deleted._id);
        res.status(200).json({ success: true, message: 'ลบสมาชิกสำเร็จ' });
    } catch (error) {
        console.error('API Error DELETE /api/members/:id:', error);
        res.status(500).json({ success: false, message: 'เกิดข้อผิดพลาดในการลบสมาชิก' });
    }
});


// ==========================================
// Import Notifications (แจ้งสินค้าถึงสาขา / ตรวจสอบนำเข้า)
// ==========================================

// ราคาจากฟอร์มแจ้งเป็นตัวเลือก — ช่องว่างต้องเก็บเป็น null ไม่ใช่ 0
// (0 แปลว่า "ของฟรี" ซึ่งคนละความหมายกับ "ยังไม่ระบุ" และจะไปโผล่ในต้นทุนสต็อก)
const parseOptionalPrice = (v) => {
    if (v === undefined || v === null || v === '') return null;
    const n = Number(v);
    return Number.isFinite(n) && n >= 0 ? n : null;
};

// IMEI ของใบแจ้งสินค้าเข้าต้องไม่ซ้ำกันเอง ไม่อยู่ในสต็อกสาขาใด และไม่ได้อยู่ระหว่างโอนย้าย — คืนข้อความผิดพลาด หรือ '' ถ้าผ่าน
// (เครื่องที่เคยขายออกไปแล้วรับกลับเข้ามาใหม่ได้ เพราะไม่อยู่ในสต็อกแล้ว)
const importImeiError = async (imeis) => {
    if (!imeis.length) return '';
    const repeated = [...new Set(imeis.filter((m, i) => imeis.indexOf(m) !== i))];
    if (repeated.length) return `IMEI ${repeated.join(', ')} ซ้ำกันในรายการ`;
    const [products, transfers] = await Promise.all([
        Product.find({ $or: [{ 'stock_balances.imeis': { $in: imeis } }, { product_code: { $in: imeis } }] }).select('product_code stock_balances').lean(),
        Transfer.find({ status: 'รอดำเนินการ', 'items.imeis': { $in: imeis } }).select('items.imeis').lean()
    ]);
    const wanted = new Set(imeis);
    const inStock = new Set();
    products.forEach(p => (p.stock_balances || []).forEach(b => {
        (b.imeis || []).forEach(m => { if (wanted.has(m)) inStock.add(m); });
        if (wanted.has(p.product_code) && Number(b.quantity) > 0) inStock.add(p.product_code);
    }));
    if (inStock.size) return `IMEI ${[...inStock].join(', ')} มีอยู่ในสต็อกแล้ว รับเข้าซ้ำไม่ได้`;
    const moving = new Set();
    transfers.forEach(t => (t.items || []).forEach(i => (i.imeis || []).forEach(m => { if (wanted.has(m)) moving.add(m); })));
    if (moving.size) return `IMEI ${[...moving].join(', ')} อยู่ระหว่างโอนย้ายสาขา รับเข้าซ้ำไม่ได้`;
    return '';
};

// POST /api/import-notifications - พนักงานขายแจ้งของถึงสาขา
router.post('/import-notifications', requirePerm('report_arrival'), async (req, res) => {
    try {
        const {
            product_name, imeis, color_name, capacity_name,
            type_name, condition_name, supplier_name, unit_name, notes, branch_id,
            cost_price, selling_price
        } = req.body || {};

        if (!product_name) {
            return res.status(400).json({ success: false, message: 'กรุณากรอกชื่อสินค้า' });
        }

        const targetBranchId = branch_id || req.user.branch_id;
        if (!targetBranchId) {
            return res.status(400).json({ success: false, message: 'ไม่พบข้อมูลสาขา กรุณาระบุสาขา' });
        }

        const cleanImeis = Array.isArray(imeis)
            ? imeis.map(x => x.toString().trim()).filter(Boolean)
            : (typeof imeis === 'string' ? imeis.split('\n').map(x => x.trim()).filter(Boolean) : []);
        const imeiError = await importImeiError(cleanImeis);
        if (imeiError) return res.status(409).json({ success: false, message: imeiError });

        const notification = new ImportNotification({
            product_name: product_name.trim(),
            imeis: cleanImeis,
            color_name: color_name || '',
            capacity_name: capacity_name || '',
            type_name: type_name || '',
            condition_name: condition_name || '',
            supplier_name: supplier_name || '',
            unit_name: unit_name || '',
            cost_price: parseOptionalPrice(cost_price),
            selling_price: parseOptionalPrice(selling_price),
            notes: notes || '',
            branch_id: targetBranchId,
            reported_by: req.user.employee_id,
            status: 'รอดำเนินการ'
        });

        await notification.save();
        await logActivity(req, 'CREATE', 'IMPORT', `แจ้งสินค้าถึงสาขา ${notification.product_name} (${cleanImeis.length} IMEI)`, null, notification._id);

        console.log(`[นำเข้า] แจ้งสินค้าถึงสาขาสำเร็จ: ${product_name} (${cleanImeis.length} IMEI) โดย ${req.user.employee_id}`);
        res.status(201).json({ success: true, message: 'แจ้งสินค้าถึงสาขาสำเร็จ', data: notification });
    } catch (error) {
        console.error('API Error POST /api/import-notifications:', error);
        res.status(500).json({ success: false, message: 'เกิดข้อผิดพลาดในการแจ้งสินค้า' });
    }
});

// GET /api/import-notifications - ดึงรายการแจ้งสินค้า
router.get('/import-notifications', async (req, res) => {
    try {
        const { status, branch_id } = req.query;
        const filter = {};
        if (status) filter.status = status;

        // กรองสาขา: Admin/ผู้จัดการ ดูได้ทุกสาขา พนักงานขายดูได้เฉพาะสาขาตัวเอง
        const userPermissions = req.user.permissions || {};
        if (userPermissions.approve_import) {
            if (branch_id) filter.branch_id = branch_id;
        } else {
            filter.branch_id = req.user.branch_id;
        }

        const notifications = await ImportNotification.find(filter)
            .populate('branch_id', 'name')
            .populate('reported_by', 'name emp_id')
            .populate('approved_by', 'name')
            .sort({ createdAt: -1 })
            .lean();

        res.status(200).json({ success: true, message: 'ดึงข้อมูลสำเร็จ', data: notifications });
    } catch (error) {
        console.error('API Error GET /api/import-notifications:', error);
        res.status(500).json({ success: false, message: 'เกิดข้อผิดพลาดในการดึงข้อมูล' });
    }
});

// POST /api/import-notifications/:id/approve - อนุมัตินำเข้าสต็อก
router.post('/import-notifications/:id/approve', requirePerm('approve_import'), async (req, res) => {
    try {
        // Express 5: ถ้าไม่ได้ส่ง body มาเลย req.body จะเป็น undefined (ไม่ใช่ {} เหมือน Express 4)
        // destructure ตรง ๆ จะโยน TypeError กลายเป็น 500 แทนที่จะเป็น 400 ที่บอกสาเหตุได้
        const { cost_price, selling_price, type_id, color_id, capacity_id, condition_id, supplier_id, unit_id, product_code } = req.body || {};

        if (!type_id) {
            return res.status(400).json({ success: false, message: 'กรุณาเลือกหมวดหมู่สินค้า' });
        }

        const notification = await ImportNotification.findById(req.params.id);
        if (!notification) return res.status(404).json({ success: false, message: 'ไม่พบรายการที่ระบุ' });

        // ผู้แจ้งอาจกรอกราคามาแล้วตั้งแต่ตอนแจ้ง — ถ้าผู้อนุมัติไม่ได้แก้ ก็ใช้ค่านั้น
        const finalCostPrice = parseOptionalPrice(cost_price) ?? notification.cost_price;
        const finalSellingPrice = parseOptionalPrice(selling_price) ?? notification.selling_price;
        if (finalCostPrice === null || finalCostPrice === undefined
            || finalSellingPrice === null || finalSellingPrice === undefined) {
            return res.status(400).json({ success: false, message: 'กรุณากรอกราคาทุนและราคาขาย' });
        }
        // สถานะของ ImportNotification คือ 'รอดำเนินการ' | 'อนุมัติแล้ว' | 'ปฏิเสธ'
        // ('นำเข้าสำเร็จ' เป็นสถานะของใบสั่งซื้อ (PO) คนละ enum กัน — ใส่ผิดแล้ว save() ไม่ผ่าน validation)
        if (notification.status === 'อนุมัติแล้ว') {
            return res.status(400).json({ success: false, message: 'รายการนี้ถูกอนุมัติไปแล้ว' });
        }

        let finalUnitId = unit_id;
        if (!finalUnitId && notification.unit_name) {
            const u = await ProductUnit.findOne({ name: notification.unit_name });
            finalUnitId = u ? u._id : null;
        }

        const branchId = notification.branch_id;
        const incomingImeis = notification.imeis || [];
        const imeiError = await importImeiError(incomingImeis);
        if (imeiError) return res.status(409).json({ success: false, message: imeiError });

        // Find or create Product(s)
        const savedProducts = [];
        if (incomingImeis.length > 0) {
            // Create a separate product for each IMEI
            for (const imei of incomingImeis) {
                // ราคาทุนซื้อมาห้ามถูกแก้ทับ: จับคู่เฉพาะสินค้าที่ทุนเท่ากัน ถ้าทุนต่างจะสร้างเป็นสินค้าตัวใหม่
                let product = await Product.findOne({ product_code: imei, cost_price: finalCostPrice });
                if (!product) {
                    product = new Product({
                        product_code: imei,
                        name: notification.product_name,
                        cost_price: finalCostPrice,
                        selling_price: finalSellingPrice,
                        type_id,
                        color_id: color_id || null,
                        capacity_id: capacity_id || null,
                        condition_id: condition_id || null,
                        unit_id: finalUnitId || null,
                        supplier_id: supplier_id || null,
                        stock_balances: []
                    });
                } else {
                    product.selling_price = finalSellingPrice;
                }

                const bal = ensureBranchBalance(product, branchId);
                const set = new Set((bal.imeis || []).map(x => x.toString().trim()));
                if (!set.has(imei)) {
                    bal.imeis.push(imei);
                }
                bal.quantity = bal.imeis.length > 0 ? bal.imeis.length : 1;

                const savedProduct = await product.save();
                savedProducts.push(savedProduct);

                // Log Movement for this single IMEI
                await createMovementsForItem({
                    productId: savedProduct._id,
                    action: 'นำเข้าสินค้า',
                    fromBranch: null,
                    toBranch: branchId,
                    referenceNo: `IMP-${notification._id.toString().slice(-6).toUpperCase()}`,
                    createdBy: req.user.employee_id,
                    transitHours: 0,
                    imeis: [imei],
                    quantity: 1
                });
            }
        } else {
            // No IMEIs, just one product
            let product = null;
            // ราคาทุนซื้อมาห้ามถูกแก้ทับ: จับคู่เฉพาะสินค้าที่ทุนเท่ากัน ถ้าทุนต่างจะสร้างเป็นสินค้าตัวใหม่
            if (product_code) {
                product = await Product.findOne({ product_code, cost_price: finalCostPrice });
            }
            if (!product) {
                const matchQuery = { name: notification.product_name, type_id, cost_price: finalCostPrice };
                if (color_id) matchQuery.color_id = color_id;
                if (capacity_id) matchQuery.capacity_id = capacity_id;
                if (condition_id) matchQuery.condition_id = condition_id;
                product = await Product.findOne(matchQuery);
            }

            if (!product) {
                product = new Product({
                    product_code: product_code || '',
                    name: notification.product_name,
                    cost_price: finalCostPrice,
                    selling_price: finalSellingPrice,
                    type_id,
                    color_id: color_id || null,
                    capacity_id: capacity_id || null,
                    condition_id: condition_id || null,
                    unit_id: finalUnitId || null,
                    supplier_id: supplier_id || null,
                    stock_balances: []
                });
            } else {
                product.selling_price = finalSellingPrice;
            }

            const bal = ensureBranchBalance(product, branchId);
            bal.quantity = Number(bal.quantity || 0) + 1;

            const savedProduct = await product.save();
            savedProducts.push(savedProduct);

            await createMovementsForItem({
                productId: savedProduct._id,
                action: 'นำเข้าสินค้า',
                fromBranch: null,
                toBranch: branchId,
                referenceNo: `IMP-${notification._id.toString().slice(-6).toUpperCase()}`,
                createdBy: req.user.employee_id,
                transitHours: 0,
                imeis: [],
                quantity: 1
            });
        }

        // Mark notification approved
        notification.status = 'อนุมัติแล้ว';
        notification.approved_by = req.user.employee_id;
        notification.approved_at = new Date();
        // เก็บราคาที่อนุมัติจริงลงใบแจ้งด้วย (เดิมอยู่แค่ในบันทึกกิจกรรม) — ใช้บันทึกยอดรับสินค้าเข้าโดยไม่ผ่าน PO
        notification.cost_price = finalCostPrice;
        notification.selling_price = finalSellingPrice;
        if (incomingImeis.length === 0) notification.product_id = savedProducts[0]._id;
        await notification.save();
        queueAcctRefresh('import_notification', notification._id);

        await logActivity(req, 'APPROVE', 'STOCK',
            `อนุมัตินำเข้าสต็อกสินค้านอกระบบ PO: ${notification.product_name} (${incomingImeis.length} IMEI, ${savedProducts.length} รายการ)`,
            `IMP-${notification._id.toString().slice(-6).toUpperCase()}`,
            notification._id,
            {
                product_ids: savedProducts.map(p => p._id),
                imeis: incomingImeis,
                branch_id: branchId,
                cost_price: finalCostPrice,
                selling_price: finalSellingPrice
            });

        console.log(`[นำเข้า] อนุมัตินำเข้าสต็อกสำเร็จ: ${notification.product_name} → สาขา ${branchId} (${savedProducts.length} รายการ)`);
        res.status(200).json({ success: true, message: 'นำเข้าสต็อกสำเร็จ', data: { notification, products: savedProducts } });
    } catch (error) {
        console.error('API Error POST /api/import-notifications/:id/approve:', error);
        res.status(error.status || 500).json({
            success: false,
            message: error.message || 'เกิดข้อผิดพลาดในการอนุมัตินำเข้า'
        });
    }
});

// PUT /api/import-notifications/:id - แก้ไขรายการแจ้งสินค้านอกระบบ PO ของตัวเอง
// แก้ได้เฉพาะรายการที่ยัง "รอดำเนินการ" และเฉพาะคนที่แจ้งเอง
// (อนุมัติแล้ว = สินค้าเข้าสต็อกไปแล้ว แก้ย้อนหลังจะทำให้สต็อกกับใบแจ้งไม่ตรงกัน)
router.put('/import-notifications/:id', requirePerm('report_arrival', 'approve_import'), async (req, res) => {
    try {
        const notification = await ImportNotification.findById(req.params.id);
        if (!notification) {
            return res.status(404).json({ success: false, message: 'ไม่พบรายการแจ้งนี้' });
        }
        if (String(notification.reported_by) !== String(req.user.employee_id)) {
            return res.status(403).json({ success: false, message: 'แก้ไขได้เฉพาะรายการที่คุณแจ้งเองเท่านั้น' });
        }
        if (notification.status !== 'รอดำเนินการ') {
            return res.status(400).json({
                success: false,
                message: `รายการนี้${notification.status}แล้ว จึงแก้ไขไม่ได้`
            });
        }

        const {
            product_name, imeis, color_name, capacity_name,
            type_name, condition_name, supplier_name, unit_name, notes,
            cost_price, selling_price
        } = req.body || {};

        if (!product_name || !product_name.trim()) {
            return res.status(400).json({ success: false, message: 'กรุณากรอกชื่อสินค้า' });
        }

        const cleanImeis = Array.isArray(imeis)
            ? imeis.map(x => x.toString().trim()).filter(Boolean)
            : (typeof imeis === 'string' ? imeis.split('\n').map(x => x.trim()).filter(Boolean) : []);
        const imeiError = await importImeiError(cleanImeis);
        if (imeiError) return res.status(409).json({ success: false, message: imeiError });

        notification.product_name = product_name.trim();
        notification.imeis = cleanImeis;
        notification.color_name = color_name || '';
        notification.capacity_name = capacity_name || '';
        notification.type_name = type_name || '';
        notification.condition_name = condition_name || '';
        notification.supplier_name = supplier_name || '';
        notification.unit_name = unit_name || '';
        notification.cost_price = parseOptionalPrice(cost_price);
        notification.selling_price = parseOptionalPrice(selling_price);
        notification.notes = notes || '';
        await notification.save();

        await logActivity(req, 'UPDATE', 'STOCK',
            `แก้ไขรายการแจ้งสินค้านอกระบบ PO: ${notification.product_name} (${cleanImeis.length} IMEI)`,
            '', notification._id.toString(), { imeis: cleanImeis });

        res.status(200).json({ success: true, message: 'แก้ไขรายการแจ้งสำเร็จ', data: notification });
    } catch (error) {
        console.error('API Error PUT /api/import-notifications/:id:', error);
        res.status(500).json({ success: false, message: 'เกิดข้อผิดพลาดในการแก้ไขรายการแจ้ง' });
    }
});

// DELETE /api/import-notifications/:id - ลบรายการแจ้งสินค้านอกระบบ PO ของตัวเอง
// เงื่อนไขเดียวกับการแก้ไข: เจ้าของรายการ และต้องยัง "รอดำเนินการ" เท่านั้น
router.delete('/import-notifications/:id', requirePerm('report_arrival', 'approve_import', 'manage_po'), async (req, res) => {
    try {
        const notification = await ImportNotification.findById(req.params.id);
        if (!notification) {
            return res.status(404).json({ success: false, message: 'ไม่พบรายการแจ้งนี้' });
        }
        if (String(notification.reported_by) !== String(req.user.employee_id)) {
            return res.status(403).json({ success: false, message: 'ลบได้เฉพาะรายการที่คุณแจ้งเองเท่านั้น' });
        }
        if (notification.status !== 'รอดำเนินการ') {
            return res.status(400).json({
                success: false,
                message: `รายการนี้${notification.status}แล้ว จึงลบไม่ได้`
            });
        }

        const snapshot = {
            product_name: notification.product_name,
            imeis: notification.imeis,
            type_name: notification.type_name,
            condition_name: notification.condition_name,
            color_name: notification.color_name,
            capacity_name: notification.capacity_name,
            supplier_name: notification.supplier_name,
            unit_name: notification.unit_name
        };
        await notification.deleteOne();

        await logActivity(req, 'DELETE', 'STOCK',
            `ลบรายการแจ้งสินค้านอกระบบ PO: ${snapshot.product_name} (${(snapshot.imeis || []).length} IMEI)`,
            '', req.params.id, snapshot);

        res.status(200).json({ success: true, message: 'ลบรายการแจ้งสำเร็จ' });
    } catch (error) {
        console.error('API Error DELETE /api/import-notifications/:id:', error);
        res.status(500).json({ success: false, message: 'เกิดข้อผิดพลาดในการลบรายการแจ้ง' });
    }
});


// GET /api/warranty/check - ตรวจสอบประกัน
router.get('/warranty/check', async (req, res) => {
    try {
        const { q } = req.query;
        if (!q) {
            return res.status(400).json({ success: false, message: 'กรุณาระบุคำค้นหา' });
        }

        const qRegex = new RegExp(escapeRegexText(q), 'i');

        // Find members that match the query
        const members = await Member.find({
            $or: [
                { first_name: qRegex },
                { last_name: qRegex },
                { phone: qRegex }
            ]
        }).select('_id').lean();
        const memberIds = members.map(m => m._id);

        // Find transactions matching member OR IMEI
        const transactions = await Transaction.find({
            status: 'เสร็จสิ้น',
            $or: [
                { member_id: { $in: memberIds } },
                { 'items.imei_sold': qRegex }
            ]
        })
            .populate('branch_id', 'name')
            .populate('member_id', 'first_name last_name phone')
            .sort({ created_at: -1 })
            .lean();

        const results = [];
        transactions.forEach(txn => {
            txn.items.forEach(item => {
                const matchesImei = item.imei_sold && item.imei_sold.match(qRegex);
                const matchesMember = txn.member_id && memberIds.some(id => id.equals(txn.member_id._id));

                if (matchesImei || matchesMember) {
                    if (item.imei_sold && item.warranty_expiry) {
                        results.push({
                            receipt_number: txn.receipt_number,
                            txn_id: txn._id,
                            created_at: txn.created_at,
                            product_name: item.product_name,
                            imei_sold: item.imei_sold,
                            warranty_period: item.warranty_period,
                            warranty_expiry: item.warranty_expiry,
                            member: txn.member_id,
                            branch: txn.branch_id
                        });
                    }
                }
            });
        });

        res.status(200).json({ success: true, message: 'ค้นหาข้อมูลสำเร็จ', data: results });
    } catch (error) {
        console.error('API Error GET /api/warranty/check:', error);
        res.status(500).json({ success: false, message: 'เกิดข้อผิดพลาดในการตรวจสอบประกัน' });
    }
});

// ==========================================
// Purchase Order APIs (ระบบสั่งซื้อ)
// ==========================================

// GET /api/purchasing/stock-summary?date=YYYY-MM-DD
// stock_cost = มูลค่าต้นทุนของของที่เหลือในแถว (ราคาทุนของสินค้า × จำนวนคงเหลือ) — หน้าเว็บหารด้วย stock เป็นราคาเฉลี่ยต่อเครื่อง
// สรุปสต็อกคงเหลือเทียบยอดขาย แยก รุ่น × ประเภท × ความจุ × สาขา — ให้ฝ่ายสั่งซื้อดูว่าสินค้าไหนที่สาขาไหนใกล้หมด
// (รวมอุปกรณ์เสริมด้วย ซึ่งไม่มีความจุ) · ขายวันนี้ = วันที่เลือก, 7 วัน/30 วัน = ย้อนหลังนับรวมวันที่เลือก
// ไม่ตัดสินสถานะ "ใกล้หมด" ที่นี่ — หน้าเว็บให้ผู้ใช้ปรับเกณฑ์เองแล้วคำนวณจาก stock + sold_* ที่ส่งไป
// ใช้ 3 query คงที่ (สินค้าทั้งหมด + บิลย้อนหลัง 30 วัน + master data จากแคช RAM) ไม่ยิง query ในลูป
router.get('/purchasing/stock-summary', async (req, res) => {
    try {
        if (!req.user.permissions.manage_po) {
            return res.status(403).json({ success: false, message: 'ไม่มีสิทธิ์ดูสรุปสำหรับสั่งซื้อ' });
        }
        const dateStr = String(req.query.date || '');
        if (dateStr && !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
            return res.status(400).json({ success: false, message: 'รูปแบบวันที่ไม่ถูกต้อง' });
        }
        const dayStart = dateStr ? new Date(`${dateStr}T00:00:00`) : new Date();
        if (isNaN(dayStart.getTime())) return res.status(400).json({ success: false, message: 'วันที่ไม่ถูกต้อง' });
        dayStart.setHours(0, 0, 0, 0);
        const dayEnd = new Date(dayStart); dayEnd.setHours(23, 59, 59, 999);
        const d7 = new Date(dayStart); d7.setDate(d7.getDate() - 6);
        const d30 = new Date(dayStart); d30.setDate(d30.getDate() - 29);

        const md = await mdCache.get();
        const [products, txns] = await Promise.all([
            Product.find({}).select('name type_id capacity_id condition_id unit_id cost_price stock_balances').lean(),
            Transaction.find({ created_at: { $gte: d30, $lte: dayEnd }, status: { $ne: 'ยกเลิกแล้ว' } })
                .select('branch_id created_at items.product_id items.product_name items.quantity').lean()
        ]);
        hydrateProducts(products, md, { withStockBranches: false });
        const byId = new Map(products.map(p => [String(p._id), p]));

        const ACC_TYPE = 'อุปกรณ์เสริม';
        const describe = (p, fallbackName) => {
            if (!p) return { name: fallbackName || 'ไม่ระบุชื่อ', type: '', capacity: '', unit: '', kind: 'device' };
            const type = p.type_id && p.type_id.name ? p.type_id.name : '';
            return {
                name: p.name || fallbackName || 'ไม่ระบุชื่อ',
                type,
                capacity: p.capacity_id && p.capacity_id.name ? p.capacity_id.name : '',
                unit: p.unit_id && p.unit_id.name ? p.unit_id.name : '',
                // มี condition_id = เครื่อง (ตรงกับ checkIsDevice ฝั่งหน้าเว็บ) · ประเภท "อุปกรณ์เสริม" = อุปกรณ์เสริมเสมอ
                kind: (!p.condition_id || type === ACC_TYPE) ? 'accessory' : 'device'
            };
        };

        const rows = new Map();
        const rowOf = (info, branchId) => {
            const bid = String(branchId || '');
            const key = [info.name, info.type, info.capacity, bid].join('|');
            let r = rows.get(key);
            if (!r) {
                const b = bid ? mdCache.resolveRef(md.maps.branches, bid) : null;
                r = { ...info, branch_id: bid, branch_name: b && b.name ? b.name : 'ไม่ระบุสาขา', stock: 0, stock_cost: 0, sold_today: 0, sold_7d: 0, sold_30d: 0 };
                rows.set(key, r);
            }
            return r;
        };

        // สต็อกคงเหลือ: มี IMEI นับตาม IMEI ไม่งั้นใช้ quantity (เหมือนหน้าสินค้าในสาขา)
        products.forEach(p => {
            const info = describe(p);
            (p.stock_balances || []).forEach(b => {
                const qty = (b.imeis && b.imeis.length > 0) ? b.imeis.length : Number(b.quantity || 0);
                if (qty > 0 && b.branch_id) {
                    const r = rowOf(info, b.branch_id);
                    r.stock += qty;
                    r.stock_cost += qty * (Number(p.cost_price) || 0);
                }
            });
        });

        // ยอดขาย: เฉพาะบิลที่ไม่ถูกยกเลิก · ของแถมก็นับ เพราะตัดสต็อกจริง
        txns.forEach(t => {
            const at = new Date(t.created_at);
            (t.items || []).forEach(it => {
                const qty = Number(it.quantity) || 1;
                const r = rowOf(describe(byId.get(String(it.product_id)), it.product_name), t.branch_id);
                r.sold_30d += qty;
                if (at >= d7) r.sold_7d += qty;
                if (at >= dayStart) r.sold_today += qty;
            });
        });

        const data = [...rows.values()];
        res.json({
            success: true,
            date: `${dayStart.getFullYear()}-${String(dayStart.getMonth() + 1).padStart(2, '0')}-${String(dayStart.getDate()).padStart(2, '0')}`, // วันที่ท้องถิ่น ไม่ใช้ toISOString เพราะแปลงเป็น UTC แล้วถอยไปวันก่อน
            // ตัวเลือกสาขา = ทุกสาขาในระบบ (ไม่ใช่เฉพาะสาขาที่มีของ/ยอดขาย) — ผู้ใช้สั่งให้ทุกหน้าเห็นครบทุกสาขา
            branches: md.lists.branches.map(b => ({ id: String(b._id), name: b.name || '' })).sort((a, b) => a.name.localeCompare(b.name, 'th')),
            data
        });
    } catch (error) {
        console.error('API Error GET /api/purchasing/stock-summary:', error);
        res.status(500).json({ success: false, message: 'เกิดข้อผิดพลาดในการดึงสรุปสำหรับสั่งซื้อ' });
    }
});


// แปลงรายการสินค้าที่หน้าเว็บส่งมา ให้อยู่ในรูปที่บันทึกลง PurchaseOrder.items ได้
// มีจุดเรียกสามที่ (POST /purchase-orders, POST /po/create, POST /purchase-orders/:id/update)
// ซึ่งเคยเขียน map ซ้ำกันคนละชุด จนสองที่แรกลืมเก็บ `unit` — หน่วยนับเลยหายทุกครั้งที่สร้างใบใหม่
// แล้วโผล่กลับมาเฉยๆ ตอนกดแก้ไข รวมไว้ที่เดียวเพื่อไม่ให้หลุดแบบนี้อีก
const normalizePoItem = (item) => {
    const kind = item.item_kind === 'accessory' ? 'accessory' : 'device';
    return {
        product_name: item.product_name,
        product_code: item.product_code,
        item_kind: kind,
        // อุปกรณ์เสริมไม่มีหมวดหมู่/สี/ความจุ และไม่เคยผูก IMEI — บังคับที่เซิร์ฟเวอร์ด้วย
        // ไม่ใช่เชื่อค่าที่หน้าเว็บส่งมาอย่างเดียว
        category: kind === 'accessory' ? '' : item.category,
        color: kind === 'accessory' ? '' : item.color,
        capacity: kind === 'accessory' ? '' : item.capacity,
        // สภาพเครื่อง (มือ1/มือ2) เป็นของเครื่องเท่านั้น — ค่าอื่นนอกจากมือ2 ถือเป็นมือ1
        condition: kind === 'accessory' ? '' : (item.condition === 'มือ2' ? 'มือ2' : 'มือ1'),
        // ชนิดโมเดล (ไทย/นอก) มีเฉพาะเครื่องมือสอง — มือ1 และอุปกรณ์เสริมเก็บเป็นค่าว่าง
        model_origin: (kind === 'device' && item.condition === 'มือ2' && ['ไทย', 'นอก'].includes(item.model_origin)) ? item.model_origin : '',
        unit: item.unit,
        track_imei: kind === 'accessory' ? false : !!item.track_imei,
        ordered_qty: Number(item.ordered_qty),
        cost_price: Number(item.cost_price),
        selling_price: Number(item.selling_price) || 0, // ใบสั่งซื้อไม่กรอกราคาขาย — กำหนดตอนตรวจรับ/อนุมัตินำเข้า
        imeis_scanned: []
    };
};

// แก้ใบสั่งซื้อแล้วรายการถูกสร้างใหม่ทั้งชุด ส่วนลดต่อชิ้นจึงหาย — กระจายส่วนลดเดิมลงรายการใหม่
// แยกตามชนิด (เครื่อง/อุปกรณ์เสริม) เหมือนเดิม ถ้าชนิดนั้นไม่เหลือในใบแล้วให้เฉลี่ยลงทุกรายการแทน
const carryPoItemDiscounts = (oldItems, newItems) => {
    const kindOf = (i) => (i.item_kind === 'accessory' ? 'accessory' : 'device');
    ['device', 'accessory'].forEach(kind => {
        const amount = oldItems.filter(i => kindOf(i) === kind)
            .reduce((t, i) => t + (i.discount_per_unit || 0) * (i.ordered_qty || 0), 0);
        if (!(amount > 0)) return;
        const sameKind = newItems.filter(i => kindOf(i) === kind);
        const rows = sameKind.length ? sameKind : newItems;
        const qty = rows.reduce((t, i) => t + i.ordered_qty, 0);
        rows.forEach(i => { i.discount_per_unit = Math.min(i.cost_price, (i.discount_per_unit || 0) + amount / qty); });
    });
};

// ตรวจรายการใบสั่งซื้อก่อนบันทึก — คืนข้อความผิดพลาดที่บอกว่ารายการไหนขาดอะไร หรือ '' ถ้าผ่าน
const poItemsError = (items) => {
    if (!Array.isArray(items)) return 'รายการสินค้าไม่ถูกต้อง';
    let total = 0;
    for (let i = 0; i < items.length; i++) {
        const it = items[i] || {};
        const label = `รายการที่ ${i + 1}${it.product_name ? ` (${it.product_name})` : ''}`;
        if (!String(it.product_name || '').trim()) return `${label}: กรุณากรอกชื่อสินค้า`;
        if (!String(it.product_code || '').trim()) return `${label}: กรุณากรอกรหัสสินค้า`;
        const qty = Number(it.ordered_qty);
        if (!Number.isInteger(qty) || qty < 1) return `${label}: จำนวนสั่งต้องเป็นจำนวนเต็มตั้งแต่ 1 ขึ้นไป`;
        if (qty > MAX_QTY) return `${label}: จำนวนสั่งต้องไม่เกิน ${MAX_QTY.toLocaleString('th-TH')} ชิ้นต่อรายการ`;
        const cost = Number(it.cost_price);
        if (it.cost_price === '' || !Number.isFinite(cost) || cost < 0) return `${label}: ราคาทุนต้องเป็นตัวเลขไม่ติดลบ`;
        if (cost > MAX_MONEY) return `${label}: ราคาทุนต้องไม่เกิน ${MAX_MONEY.toLocaleString('th-TH')} บาท`;
        const sell = Number(it.selling_price || 0);
        if (!Number.isFinite(sell) || sell < 0) return `${label}: ราคาขายต้องไม่ติดลบ`;
        if (sell > MAX_MONEY) return `${label}: ราคาขายต้องไม่เกิน ${MAX_MONEY.toLocaleString('th-TH')} บาท`;
        if (it.item_kind !== 'accessory' && it.condition === 'มือ2' && !['ไทย', 'นอก'].includes(it.model_origin)) {
            return `${label}: เครื่องมือสองต้องเลือกโมเดลไทยหรือโมเดลนอก`;
        }
        total += cost * qty;
    }
    if (total > MAX_MONEY) return `ยอดรวมของใบสั่งซื้อต้องไม่เกิน ${MAX_MONEY.toLocaleString('th-TH')} บาท`;
    return '';
};

// เตือน (ไม่ห้าม) เมื่อยอดค้างจ่ายของซัพรวมใบที่เพิ่งสร้างแล้วเกินวงเงิน · เรียกหลังบันทึกใบ จึงรวมใบนี้ไว้ในยอดค้างแล้ว
const poCreditWarning = async (supplierName) => {
    try {
        const sup = await Supplier.findOne({ name: supplierName }).select('credit_limit').lean();
        const limit = Number(sup && sup.credit_limit);
        if (!(limit > 0)) return '';
        const usage = await getSupplierCreditUsage([supplierName]);
        const used = (usage[supplierName] && usage[supplierName].used) || 0;
        if (used <= limit) return '';
        const fmt = (n) => Number(n).toLocaleString('th-TH', { maximumFractionDigits: 2 });
        return `ยอดค้างจ่ายของ ${supplierName} รวม ฿${fmt(used)} เกินวงเงิน ฿${fmt(limit)} (เกิน ฿${fmt(used - limit)})`;
    } catch (e) {
        console.error('[PO] ตรวจวงเงินซัพไม่สำเร็จ:', e);
        return '';
    }
};

// แปลง "กำหนดจ่ายวันที่" จาก <input type="date"> (YYYY-MM-DD) เป็น Date
// ค่าว่าง = ไม่กำหนด (null) / รูปแบบไม่ถูกต้อง = undefined ให้ผู้เรียกตอบ 400
// วิธีจ่ายเงิน + หมายเหตุของใบสั่งซื้อ — คืน { payment_method, credit_days, remark } หรือ { error }
// ซื้อสด = credit_days เป็น 0 เสมอ · เครดิตต้องระบุจำนวนวันเป็นจำนวนเต็ม 1-365
const parsePoPayment = (body) => {
    const method = body.payment_method === 'credit' ? 'credit' : 'cash';
    let days = 0;
    if (method === 'credit') {
        days = Number(body.credit_days);
        if (!Number.isInteger(days) || days < 1 || days > 365) return { error: 'เครดิตต้องระบุจำนวนวันเป็นจำนวนเต็ม 1-365 วัน' };
    }
    const remark = String(body.remark || '').trim().slice(0, 1000);
    return { payment_method: method, credit_days: days, remark };
};

const parsePoDueDate = (value) => {
    if (value === undefined || value === null || value === '') return null;
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
    const d = new Date(`${value}T00:00:00.000Z`);
    return isNaN(d.getTime()) ? undefined : d;
};

// หักส่วนลดจากเคลมลงใบสั่งซื้อที่กำลังสร้าง (ผู้ใช้กดปุ่ม "ใช้ส่วนลด" ในฟอร์ม แล้วส่ง claim_ids มา)
// - ส่วนลดชนิด device หักจากยอดของรายการมือถือ/แท็บเล็ต, accessory หักจากยอดอุปกรณ์เสริม — ห้ามข้ามชนิดกัน
// - เก็บลง po.discount (ที่เดียวกับส่วนลดตอนจ่ายเงิน) ยอดค้างจ่าย/บัญชีจึงลดตามเองทุกหน้า และกระจายลง discount_per_unit ของชนิดนั้น
// - จองใบเคลมแบบ atomic (เฉพาะใบที่ยังไม่ถูกใช้) กันสองคนกดใช้ใบเดียวกันพร้อมกัน
// คืน { error, status } ถ้าใช้ไม่ได้ / { claimIds } ที่จองสำเร็จแล้วให้ผู้เรียกคืนค่าเองถ้าบันทึกใบสั่งซื้อไม่สำเร็จ
const applyClaimDiscountsToPO = async (po, rawClaimIds) => {
    const ids = [...new Set((Array.isArray(rawClaimIds) ? rawClaimIds : []).map(String))];
    if (!ids.length) return { claimIds: [] };
    if (!ids.every(id => mongoose.Types.ObjectId.isValid(id))) return { error: 'รหัสส่วนลดเคลมไม่ถูกต้อง', status: 400 };

    const claims = await Claim.find({
        _id: { $in: ids }, claim_type: 'discount', status: 'ปิดเคลม',
        supplier_name: po.supplier_name, 'resolution.applied_po_number': { $in: ['', null] }
    }).select('claim_no resolution').lean();
    if (claims.length !== ids.length) {
        return { error: 'ส่วนลดเคลมบางรายการใช้ไปแล้วหรือไม่ตรงกับ Supplier นี้ กรุณาเลือกใหม่', status: 409 };
    }

    const byKind = { device: 0, accessory: 0 };
    claims.forEach(c => { byKind[c.resolution.discount_kind === 'accessory' ? 'accessory' : 'device'] += c.resolution.discount_amount || 0; });

    const kindOf = (i) => (i.item_kind === 'accessory' ? 'accessory' : 'device');
    const names = { device: 'เครื่อง (มือถือ/แท็บเล็ต)', accessory: 'อุปกรณ์เสริม' };
    for (const kind of ['device', 'accessory']) {
        if (!(byKind[kind] > 0)) continue;
        const rows = po.items.filter(i => kindOf(i) === kind);
        const subtotal = rows.reduce((t, i) => t + i.cost_price * i.ordered_qty, 0);
        if (!rows.length) return { error: `ใช้ส่วนลดสำหรับ${names[kind]}ไม่ได้ เพราะใบสั่งซื้อนี้ไม่มีรายการ${names[kind]}`, status: 400 };
        if (byKind[kind] > subtotal + 0.01) return { error: `ส่วนลดสำหรับ${names[kind]} (฿${byKind[kind].toFixed(2)}) เกินยอดสินค้าชนิดนี้ในใบ (฿${subtotal.toFixed(2)})`, status: 400 };
        const qty = rows.reduce((t, i) => t + i.ordered_qty, 0);
        rows.forEach(i => { i.discount_per_unit = Math.min(i.cost_price, (i.discount_per_unit || 0) + byKind[kind] / qty); });
    }

    // จองใบเคลม — ถ้าจองได้ไม่ครบ (มีคนตัดหน้า) ให้คืนที่จองไปแล้วและแจ้งผู้ใช้
    const claimed = await Claim.updateMany(
        { _id: { $in: ids }, 'resolution.applied_po_number': { $in: ['', null] } },
        { $set: { 'resolution.applied_po_number': po.po_number } }
    );
    if (claimed.modifiedCount !== ids.length) {
        await Claim.updateMany({ _id: { $in: ids }, 'resolution.applied_po_number': po.po_number }, { $set: { 'resolution.applied_po_number': '' } });
        return { error: 'ส่วนลดเคลมถูกใช้ไปแล้วระหว่างทำรายการ กรุณาเลือกใหม่', status: 409 };
    }

    po.discount = (po.discount || 0) + byKind.device + byKind.accessory;
    const lines = [];
    if (byKind.device > 0) lines.push(`เครื่อง ฿${byKind.device}`);
    if (byKind.accessory > 0) lines.push(`อุปกรณ์เสริม ฿${byKind.accessory}`);
    po.discount_remark = `[ส่วนลดจากเคลม ${lines.join(' + ')}]: ${claims.map(c => c.claim_no).join(', ')}`;
    return { claimIds: ids };
};
const releaseClaimDiscounts = async (poNumber) => {
    const ids = await Claim.distinct('_id', { 'resolution.applied_po_number': poNumber });
    await Claim.updateMany({ _id: { $in: ids } }, { $set: { 'resolution.applied_po_number': '' } });
    ids.forEach(id => queueAcctRefresh('claim', id)); // ส่วนลดกลับไปนับที่ใบเคลมตามเดิม
};

// จดชื่อ+รหัสของอุปกรณ์เสริมที่เพิ่งตั้งใหม่ ลง master data (ProductName) ทันทีที่สร้างใบสั่งซื้อ
//
// ทำไมต้องมี: เอกสาร Product จะถูกสร้างตอน "นำเข้าสต็อก" (executeFinalizeImport) เท่านั้น
// ระหว่างที่ยังรอของมาส่ง รหัสที่พนักงานเพิ่งตั้งจึงยังไม่มีอยู่ที่ไหนเลยนอกจากในใบสั่งซื้อใบนั้น
// สั่งของรุ่นเดิมอีกใบก่อนของถึง จะหาไม่เจอแล้วตั้งรหัสใหม่ซ้ำ กลายเป็นสต็อกแตกสองตัว
//
// กติกาการเขียน — ไม่แตะของที่มีอยู่แล้วเด็ดขาด:
//   ชื่อนี้ยังไม่มีใน master        -> เพิ่มใหม่พร้อมรหัส
//   มีแล้วแต่ยังไม่มีรหัส           -> เติมรหัสให้
//   มีแล้วและมีรหัสอื่นอยู่          -> ปล่อยไว้ ไม่ทับ (ถือว่า master data ที่คนตั้งไว้ถูกกว่า)
// ผูกหมวดหมู่ให้ชื่อสินค้า (มือถือ/แท็บเล็ต) ตอนสร้าง/แก้ใบสั่งซื้อ — เติมเฉพาะชื่อที่ยังไม่มี type_id
// ไม่ทับของที่ผูกไว้แล้ว เพราะ master data ที่คนตั้งไว้ถูกกว่า (เหมือนกติกาของรหัสอุปกรณ์เสริมด้านล่าง)
const linkDeviceNameTypes = async (items) => {
    const rows = (items || [])
        .filter(i => i.item_kind !== 'accessory' && i.category && i.product_name)
        .map(i => ({ name: String(i.product_name).trim(), category: String(i.category).trim() }))
        .filter(i => i.name && i.category);
    if (rows.length === 0) return;
    try {
        const types = await ProductType.find({ name: { $in: [...new Set(rows.map(r => r.category))] } }).select('name').lean();
        const typeByName = new Map(types.map(t => [t.name, t._id]));
        const ops = [];
        const seen = new Set();
        rows.forEach(r => {
            const typeId = typeByName.get(r.category);
            if (!typeId || seen.has(r.name)) return;
            seen.add(r.name);
            ops.push({ updateOne: { filter: { name: r.name, $or: [{ type_id: null }, { type_id: { $exists: false } }] }, update: { $set: { type_id: typeId } } } });
        });
        if (ops.length === 0) return;
        await ProductName.bulkWrite(ops, { ordered: false });
        mdCache.invalidate();
    } catch (err) {
        // ผูกหมวดไม่สำเร็จไม่ควรทำให้สร้างใบสั่งซื้อไม่ได้
        console.error('[PO] ผูกหมวดหมู่ให้ชื่อสินค้าไม่สำเร็จ:', err.message);
    }
};

const registerAccessoryProductNames = async (items) => {
    const rows = (items || [])
        .filter(i => i.item_kind === 'accessory')
        .map(i => ({ name: String(i.product_name || '').trim(), code: String(i.product_code || '').trim() }))
        .filter(i => i.name && i.code);
    if (rows.length === 0) return;

    // ชื่อซ้ำในใบเดียวกันให้เหลือตัวเดียว (ยึดตัวแรก)
    const byName = new Map();
    rows.forEach(r => { if (!byName.has(r.name)) byName.set(r.name, r.code); });

    try {
        // ดึงของเดิมรอบเดียวด้วย $in — ห้าม await ในลูป
        const existing = await ProductName.find({ name: { $in: [...byName.keys()] } })
            .select('name code').lean();
        const existingMap = new Map(existing.map(e => [e.name, e]));

        const ops = [];
        byName.forEach((code, name) => {
            const found = existingMap.get(name);
            if (!found) {
                ops.push({ updateOne: { filter: { name }, update: { $setOnInsert: { name, code } }, upsert: true } });
            } else if (!found.code) {
                ops.push({ updateOne: { filter: { _id: found._id }, update: { $set: { code } } } });
            }
        });

        if (ops.length === 0) return;
        await ProductName.bulkWrite(ops, { ordered: false });
        mdCache.invalidate();
        console.log(`[PO] จดรหัสอุปกรณ์เสริมลง master data ${ops.length} รายการ`);
    } catch (err) {
        // จดไม่สำเร็จไม่ควรทำให้สร้างใบสั่งซื้อไม่ได้ — ใบสั่งซื้อสำคัญกว่า master data
        console.error('[PO] จดรหัสอุปกรณ์เสริมลง master data ไม่สำเร็จ:', err.message);
    }
};

// POST /api/purchase-orders
// หน้าที่: สร้าง PO ใหม่ (ดั้งเดิม)
router.post('/purchase-orders', async (req, res) => {
    try {
        if (!req.user.permissions.manage_po) {
            return res.status(403).json({ success: false, message: 'ไม่มีสิทธิ์ในการสร้างใบสั่งซื้อ' });
        }

        const { supplier_name, branch_id, items } = req.body;
        if (!supplier_name || !branch_id || !items || items.length === 0) {
            return res.status(400).json({ success: false, message: 'กรุณากรอกข้อมูลให้ครบถ้วน' });
        }
        const itemsError = poItemsError(items);
        if (itemsError) return res.status(400).json({ success: false, message: itemsError });
        const payment_due_date = parsePoDueDate(req.body.payment_due_date);
        if (payment_due_date === undefined) {
            return res.status(400).json({ success: false, message: 'รูปแบบวันที่กำหนดจ่ายไม่ถูกต้อง' });
        }
        const expected_arrival = parsePoDueDate(req.body.expected_arrival);
        if (expected_arrival === undefined) {
            return res.status(400).json({ success: false, message: 'รูปแบบวันที่คาดว่าจะได้รับไม่ถูกต้อง' });
        }
        const payment = parsePoPayment(req.body);
        if (payment.error) return res.status(400).json({ success: false, message: payment.error });

        // Auto-generate po_number: PO-YYYYMMDD-XXXX
        const dateStr = new Date().toISOString().slice(0, 10).replace(/-/g, '');
        const po_number = await nextDocNo(PurchaseOrder, 'po_number', `PO-${dateStr}-`);

        const poItems = items.map(item => normalizePoItem(item));

        const newPO = new PurchaseOrder({
            po_number,
            supplier_name,
            branch_id,
            items: poItems,
            payment_due_date,
            expected_arrival,
            payment_method: payment.payment_method,
            credit_days: payment.credit_days,
            remark: payment.remark,
            created_by: req.user.employee_id,
            status: 'รอจัดส่ง'
        });

        const applied = await applyClaimDiscountsToPO(newPO, req.body.claim_ids);
        if (applied.error) return res.status(applied.status).json({ success: false, message: applied.error });
        try {
            await newPO.save();
        } catch (saveErr) {
            if (applied.claimIds.length) await releaseClaimDiscounts(po_number); // บันทึกใบสั่งซื้อไม่สำเร็จ คืนส่วนลดเคลมที่จองไว้
            throw saveErr;
        }
        applied.claimIds.forEach(id => queueAcctRefresh('claim', id)); // ส่วนลดย้ายไปนับที่ใบสั่งซื้อ — คำนวณบัญชีของใบเคลมใหม่
        queueAcctRefresh('purchase_order', newPO._id); // PO ใหม่: ยอดค้างจ่ายนับตั้งแต่สั่งซื้อ (นิยามเดียวกับ ap-summary)
        await registerAccessoryProductNames(poItems);
        await linkDeviceNameTypes(poItems);
        await allocatePoToStockRequests(newPO); // หักยอดคำขอเบิกของสาขาปลายทาง + แจ้งสาขาว่ากำลังสั่งซื้อ

        await logActivity(req, 'CREATE', 'PO', `สร้างใบสั่งซื้อใหม่ เลขที่ ${po_number} สำหรับซัพพลายเออร์ ${supplier_name}`, po_number, newPO._id);

        const credit_warning = await poCreditWarning(supplier_name);
        if (credit_warning) await logActivity(req, 'UPDATE', 'PO', `คำเตือน: ${credit_warning} (ใบ ${po_number})`, po_number, newPO._id);
        res.status(201).json({
            success: true,
            message: 'สร้างใบสั่งซื้อสำเร็จ',
            credit_warning,
            data: newPO
        });
    } catch (error) {
        console.error('API Error POST /api/purchase-orders:', error);
        res.status(500).json({ success: false, message: 'เกิดข้อผิดพลาดในการสร้างใบสั่งซื้อ' });
    }
});

// POST /api/po/create
// หน้าที่: สร้าง PO ใหม่ (Connected Workflow - Purchasing)
router.post('/po/create', async (req, res) => {
    try {
        if (!req.user.permissions.manage_po) {
            return res.status(403).json({ success: false, message: 'ไม่มีสิทธิ์ในการสร้างใบสั่งซื้อ' });
        }

        const { supplier_name, branch_id, items } = req.body;
        if (!supplier_name || !branch_id || !items || items.length === 0) {
            return res.status(400).json({ success: false, message: 'กรุณากรอกข้อมูลให้ครบถ้วน' });
        }
        const itemsError = poItemsError(items);
        if (itemsError) return res.status(400).json({ success: false, message: itemsError });
        const payment_due_date = parsePoDueDate(req.body.payment_due_date);
        if (payment_due_date === undefined) {
            return res.status(400).json({ success: false, message: 'รูปแบบวันที่กำหนดจ่ายไม่ถูกต้อง' });
        }
        const expected_arrival = parsePoDueDate(req.body.expected_arrival);
        if (expected_arrival === undefined) {
            return res.status(400).json({ success: false, message: 'รูปแบบวันที่คาดว่าจะได้รับไม่ถูกต้อง' });
        }
        const payment = parsePoPayment(req.body);
        if (payment.error) return res.status(400).json({ success: false, message: payment.error });

        // Auto-generate po_number: PO-YYYYMMDD-XXXX
        const dateStr = new Date().toISOString().slice(0, 10).replace(/-/g, '');
        const po_number = await nextDocNo(PurchaseOrder, 'po_number', `PO-${dateStr}-`);

        const poItems = items.map(item => normalizePoItem(item));

        const newPO = new PurchaseOrder({
            po_number,
            supplier_name,
            branch_id,
            items: poItems,
            payment_due_date,
            expected_arrival,
            payment_method: payment.payment_method,
            credit_days: payment.credit_days,
            remark: payment.remark,
            created_by: req.user.employee_id,
            status: 'รอจัดส่ง'
        });

        const applied = await applyClaimDiscountsToPO(newPO, req.body.claim_ids);
        if (applied.error) return res.status(applied.status).json({ success: false, message: applied.error });
        try {
            await newPO.save();
        } catch (saveErr) {
            if (applied.claimIds.length) await releaseClaimDiscounts(po_number); // บันทึกใบสั่งซื้อไม่สำเร็จ คืนส่วนลดเคลมที่จองไว้
            throw saveErr;
        }
        applied.claimIds.forEach(id => queueAcctRefresh('claim', id)); // ส่วนลดย้ายไปนับที่ใบสั่งซื้อ — คำนวณบัญชีของใบเคลมใหม่
        queueAcctRefresh('purchase_order', newPO._id);
        await registerAccessoryProductNames(poItems);
        await linkDeviceNameTypes(poItems);
        await allocatePoToStockRequests(newPO); // หักยอดคำขอเบิกของสาขาปลายทาง + แจ้งสาขาว่ากำลังสั่งซื้อ

        await logActivity(req, 'CREATE', 'PO', `สร้างใบสั่งซื้อใหม่ เลขที่ ${po_number} สำหรับซัพพลายเออร์ ${supplier_name}`, po_number, newPO._id);

        const credit_warning = await poCreditWarning(supplier_name);
        if (credit_warning) await logActivity(req, 'UPDATE', 'PO', `คำเตือน: ${credit_warning} (ใบ ${po_number})`, po_number, newPO._id);
        res.status(201).json({
            success: true,
            message: 'สร้างใบสั่งซื้อสำเร็จ',
            credit_warning,
            data: newPO
        });
    } catch (error) {
        console.error('API Error POST /api/po/create:', error);
        res.status(500).json({ success: false, message: 'เกิดข้อผิดพลาดในการสร้างใบสั่งซื้อ' });
    }
});

// GET /api/purchase-orders
// หน้าที่: ดึงข้อมูลใบสั่งซื้อทั้งหมด
router.get('/purchase-orders', async (req, res) => {
    try {
        let query = {};
        if (!req.user.permissions.manage_po && !req.user.permissions.manage_finance && !req.user.permissions.view_finance) {
            // สำหรับพนักงานสาขา / คลังสินค้า / สต็อก / ผู้จัดการ
            if (
                req.user.permissions.receive_po ||
                req.user.permissions.approve_import ||
                req.user.permissions.report_arrival ||
                req.user.role === 'พนักงานขาย' ||
                req.user.role === 'พนักงานสต็อก' ||
                req.user.role === 'พนักงานสาขา' ||
                req.user.role === 'ผู้จัดการ'
            ) {
                // หากมีสิทธิ์ filter_stock_branch (เช่น คลังสินค้าส่วนกลาง) ให้เห็น PO ของทุกสาขา
                if (!req.user.permissions.filter_stock_branch) {
                    query.branch_id = req.user.branch_id;
                }
            } else {
                return res.status(403).json({ success: false, message: 'ไม่มีสิทธิ์ในการดูใบสั่งซื้อ' });
            }
        }

        const pos = await PurchaseOrder.find(query)
            .populate('branch_id', 'name address')
            .populate('created_by', 'name role')
            .populate('received_by', 'name')
            .populate('arrival_reported_by', 'name')
            .sort({ createdAt: -1 })
            .lean();

        res.status(200).json({
            success: true,
            message: 'ดึงข้อมูลใบสั่งซื้อสำเร็จ',
            data: pos
        });
    } catch (error) {
        console.error('API Error GET /api/purchase-orders:', error);
        res.status(500).json({ success: false, message: 'เกิดข้อผิดพลาดในการดึงข้อมูลใบสั่งซื้อ' });
    }
});

// POST /api/purchase-orders/:id/update
// หน้าที่: แก้ไขใบสั่งซื้อ
router.post('/purchase-orders/:id/update', async (req, res) => {
    try {
        if (!req.user.permissions.manage_po) {
            return res.status(403).json({ success: false, message: 'ไม่มีสิทธิ์ในการแก้ไขใบสั่งซื้อ' });
        }

        const po = await PurchaseOrder.findById(req.params.id);
        if (!po) {
            return res.status(404).json({ success: false, message: 'ไม่พบใบสั่งซื้อ' });
        }

        if (po.status !== 'รอจัดส่ง' && po.status !== 'สั่งซื้อแล้ว') {
            return res.status(400).json({ success: false, message: 'ไม่สามารถแก้ไขใบสั่งซื้อที่ถูกจัดส่งหรือนำเข้าคลังแล้วได้' });
        }

        const { supplier_name, branch_id, items } = req.body;
        if (!supplier_name || !branch_id || !items || items.length === 0) {
            return res.status(400).json({ success: false, message: 'กรุณากรอกข้อมูลให้ครบถ้วน' });
        }
        const itemsError = poItemsError(items);
        if (itemsError) return res.status(400).json({ success: false, message: itemsError });
        const payment_due_date = parsePoDueDate(req.body.payment_due_date);
        if (payment_due_date === undefined) {
            return res.status(400).json({ success: false, message: 'รูปแบบวันที่กำหนดจ่ายไม่ถูกต้อง' });
        }
        const expected_arrival = parsePoDueDate(req.body.expected_arrival);
        if (expected_arrival === undefined) {
            return res.status(400).json({ success: false, message: 'รูปแบบวันที่คาดว่าจะได้รับไม่ถูกต้อง' });
        }
        const payment = parsePoPayment(req.body);
        if (payment.error) return res.status(400).json({ success: false, message: payment.error });

        const poItems = items.map(item => normalizePoItem(item));
        carryPoItemDiscounts(po.items, poItems);

        po.supplier_name = supplier_name;
        po.branch_id = branch_id;
        po.items = poItems;
        // ใบที่จ่ายเงินไปแล้ว: ยอดรวมเปลี่ยน ต้องคิดสถานะการจ่ายใหม่ ไม่งั้นส่วนที่แพงขึ้นไม่ขึ้นเป็นยอดค้างจ่าย
        if ((po.paid_amount || 0) > 0) {
            const newTotal = poItems.reduce((t, i) => t + i.cost_price * i.ordered_qty, 0);
            const settled = po.paid_amount + (po.discount || 0);
            po.payment_status = settled >= newTotal - 0.01 ? 'ชำระเงินแล้ว' : 'ชำระเงินบางส่วน';
        }
        po.payment_due_date = payment_due_date;
        po.expected_arrival = expected_arrival;
        po.payment_method = payment.payment_method;
        po.credit_days = payment.credit_days;
        po.remark = payment.remark;

        await po.save();
        // แก้วันที่คาดว่าจะได้รับ → ให้หน้าสาขาที่ขอเบิกเห็นวันใหม่
        await StockRequest.updateMany(
            { 'items.ordered_po_number': po.po_number },
            { $set: { 'items.$[i].ordered_expected_arrival': expected_arrival } },
            { arrayFilters: [{ 'i.ordered_po_number': po.po_number }] }
        ).catch(err => console.error('[PO] อัปเดตวันที่คาดว่าจะได้รับในคำขอเบิกไม่สำเร็จ:', err.message));
        queueAcctRefresh('purchase_order', po._id); // แก้รายการ/ราคา PO = ยอดค้างจ่ายเปลี่ยน
        await registerAccessoryProductNames(poItems);
        await linkDeviceNameTypes(poItems);

        await logActivity(req, 'UPDATE', 'PO', `แก้ไขใบสั่งซื้อ เลขที่ ${po.po_number} ซัพพลายเออร์ ${supplier_name}`, po.po_number, po._id);

        res.status(200).json({
            success: true,
            message: 'แก้ไขใบสั่งซื้อสำเร็จ',
            data: po
        });
    } catch (error) {
        console.error('API Error POST /api/purchase-orders/:id/update:', error);
        res.status(500).json({ success: false, message: 'เกิดข้อผิดพลาดในการแก้ไขใบสั่งซื้อ' });
    }
});

// POST /api/purchase-orders/:id/cancel
// หน้าที่: ยกเลิกใบสั่งซื้อ
router.post('/purchase-orders/:id/cancel', async (req, res) => {
    try {
        if (!req.user.permissions.manage_po) {
            return res.status(403).json({ success: false, message: 'ไม่มีสิทธิ์ในการยกเลิกใบสั่งซื้อ' });
        }

        const po = await PurchaseOrder.findById(req.params.id);
        if (!po) {
            return res.status(404).json({ success: false, message: 'ไม่พบใบสั่งซื้อ' });
        }

        if (po.status !== 'รอจัดส่ง' && po.status !== 'สั่งซื้อแล้ว') {
            return res.status(400).json({ success: false, message: 'ไม่สามารถยกเลิกใบสั่งซื้อที่ถูกจัดส่งหรือนำเข้าคลังแล้วได้' });
        }

        if ((po.paid_amount || 0) > 0) {
            return res.status(400).json({ success: false, message: 'ใบสั่งซื้อนี้จ่ายเงินไปแล้ว ไม่สามารถยกเลิกได้' });
        }

        po.status = 'ยกเลิก';
        await po.save();
        queueAcctRefresh('purchase_order', po._id); // ยกเลิก PO = ยอดของ PO นี้หายทั้งหมด
        await releaseClaimDiscounts(po.po_number); // ส่วนลดเคลมที่ใช้กับใบนี้กลับมาใช้กับใบอื่นได้
        await releasePoFromStockRequests(po.po_number); // คืนยอดคำขอเบิกให้กลับไปค้างสั่ง และเอาข้อความ "กำลังสั่งซื้อ" ออกจากหน้าสาขา

        await logActivity(req, 'CANCEL', 'PO', `ยกเลิกใบสั่งซื้อ เลขที่ ${po.po_number}`, po.po_number, po._id);

        res.status(200).json({
            success: true,
            message: 'ยกเลิกใบสั่งซื้อสำเร็จ',
            data: po
        });
    } catch (error) {
        console.error('API Error POST /api/purchase-orders/:id/cancel:', error);
        res.status(500).json({ success: false, message: 'เกิดข้อผิดพลาดในการยกเลิกใบสั่งซื้อ' });
    }
});

// POST /api/po/:id/report-arrival
// หน้าที่: แจ้งของถึงสาขาแล้ว พร้อมสแกน/ระบุ IMEI ครบถ้วน (Sales / Front Store)
router.post('/po/:id/report-arrival', requirePerm('report_arrival', 'receive_po', 'manage_po'), async (req, res) => {
    try {
        const po = await PurchaseOrder.findById(req.params.id);
        if (!po) {
            return res.status(404).json({ success: false, message: 'ไม่พบใบสั่งซื้อ' });
        }

        const { received_items } = req.body;
        if (!received_items) {
            return res.status(400).json({ success: false, message: 'กรุณากรอกข้อมูลสินค้าและ IMEI' });
        }

        for (let item of po.items) {
            const data = received_items[item._id.toString()] || { imeis: item.imeis_scanned || [], qty: item.received_qty || 0 };

            if (item.track_imei) {
                const listImeis = Array.isArray(data.imeis) ? data.imeis.map(x => x.toString().trim()).filter(Boolean) : [];

                // ตรวจสอบว่าจำนวน IMEI ไม่เกินจำนวนที่สั่งซื้อ
                if (listImeis.length > item.ordered_qty) {
                    return res.status(400).json({
                        success: false,
                        message: `สินค้า ${item.product_name} ได้รับเกินจำนวนที่สั่งซื้อ (${item.ordered_qty} รายการ)`
                    });
                }

                // ตรวจสอบ IMEI ซ้ำกันเองในรายการที่ส่งมา
                const uniqueImeis = [...new Set(listImeis)];
                if (uniqueImeis.length !== listImeis.length) {
                    return res.status(400).json({
                        success: false,
                        message: `พบหมายเลข IMEI ซ้ำกันในสินค้า ${item.product_name}`
                    });
                }

                // ตรวจสอบเฉพาะ IMEI ใหม่ที่ยังไม่เคยสแกนมาก่อน ว่าซ้ำกับในคลังสินค้าหลักหรือไม่
                const prevImeis = Array.isArray(item.imeis_scanned) ? item.imeis_scanned : [];
                const newImeisOnly = listImeis.filter(imei => !prevImeis.includes(imei));

                if (newImeisOnly.length > 0) {
                    const existingProduct = await Product.findOne({
                        $or: [
                            { product_code: { $in: newImeisOnly } },
                            { 'stock_balances.imeis': { $in: newImeisOnly } }
                        ]
                    });
                    if (existingProduct) {
                        return res.status(400).json({
                            success: false,
                            message: `หมายเลข IMEI บางรายการสำหรับ ${item.product_name} มีอยู่ในสต็อกระบบแล้ว กรุณาตรวจสอบ`
                        });
                    }
                }

                item.imeis_scanned = listImeis;
                item.received_qty = listImeis.length;
            } else {
                // สินค้าทั่วไป (ไม่มี IMEI)
                const qty = Number(data.qty || 0);
                if (qty > item.ordered_qty) {
                    return res.status(400).json({
                        success: false,
                        message: `สินค้า ${item.product_name} ได้รับเกินจำนวนที่สั่งซื้อ (${item.ordered_qty} ชิ้น)`
                    });
                }
                item.received_qty = qty;
            }
        }

        po.status = 'ของถึงสาขาแล้ว';
        po.arrival_reported_by = req.user.employee_id;
        po.arrival_reported_at = new Date();
        await po.save();

        // Log to Audit Trail
        await logActivity(req, 'UPDATE', 'PO', `แจ้งของถึงสาขาสำเร็จพร้อมระบุ IMEI ใบสั่งซื้อ เลขที่ ${po.po_number}`, po.po_number, po._id);

        console.log(`[PO] แจ้งของถึงสาขาสำเร็จพร้อมสแกน IMEI: PO ${po.po_number} โดย ${req.user.name}`);
        res.status(200).json({
            success: true,
            message: 'แจ้งสถานะของถึงสาขาและบันทึก IMEI สำเร็จ',
            data: po
        });
    } catch (error) {
        console.error('API Error POST /api/po/:id/report-arrival:', error);
        res.status(500).json({ success: false, message: 'เกิดข้อผิดพลาดในการแจ้งของถึงสาขา' });
    }
});

// POST /api/po/:id/scan-item
// หน้าที่: บันทึกข้อมูลสแกนสินค้าและ IMEI ชั่วคราว (Stock / Receive)
router.post('/po/:id/scan-item', async (req, res) => {
    try {
        if (!req.user.permissions.receive_po && !req.user.permissions.manage_po) {
            return res.status(403).json({ success: false, message: 'ไม่มีสิทธิ์ในการตรวจรับสินค้า' });
        }

        const po = await PurchaseOrder.findById(req.params.id);
        if (!po) {
            return res.status(404).json({ success: false, message: 'ไม่พบใบสั่งซื้อ' });
        }

        if (po.status === 'นำเข้าสำเร็จ' || po.status === 'ยกเลิก') {
            return res.status(400).json({ success: false, message: 'ใบสั่งซื้อนี้ไม่สามารถสแกนตรวจรับได้แล้ว' });
        }

        const { received_items, finalize } = req.body; // { item_id: { qty: X, imeis: [], selling_price?: N } } · finalize=true → นำเข้าสต็อกทันที (ยืนยันครั้งเดียวจบ)
        if (!received_items) {
            return res.status(400).json({ success: false, message: 'ไม่พบข้อมูลตรวจรับสินค้า' });
        }

        // ราคาขายต่อชิ้นแก้ได้จากปุ่ม "แก้ไข" ใน popup ตรวจรับ — ตรวจครบทุกแถวก่อนแตะเอกสาร
        // ราคานี้คือราคาที่จะถูกตั้งให้สินค้าตอนอนุมัตินำเข้าคลัง (executeFinalizeImport)
        const priceChanges = [];
        for (const item of po.items) {
            const data = received_items[item._id.toString()];
            if (!data || data.selling_price === undefined) continue;
            const newPrice = Number(data.selling_price);
            if (!Number.isFinite(newPrice) || newPrice < 0) {
                return res.status(400).json({ success: false, message: `ราคาขายของ ${item.product_name} ต้องเป็นตัวเลขไม่ติดลบ` });
            }
            if (newPrice !== Number(item.selling_price)) {
                priceChanges.push({ item, oldPrice: Number(item.selling_price) || 0, newPrice });
            }
        }

        for (let item of po.items) {
            const data = received_items[item._id.toString()];
            if (data) {
                if (item.track_imei) {
                    const newImeis = Array.isArray(data.imeis) ? data.imeis.map(x => x.toString().trim()).filter(Boolean) : [];

                    // Validate only new IMEIs (not already imported for this item) against the database
                    const importedImeis = Array.isArray(item.imported_imeis) ? item.imported_imeis : [];
                    const actualNewImeis = newImeis.filter(imei => !importedImeis.includes(imei));

                    for (const imei of actualNewImeis) {
                        const exists = await Product.exists({
                            $or: [
                                { product_code: imei },
                                { 'stock_balances.imeis': imei }
                            ]
                        });
                        if (exists) {
                            return res.status(400).json({
                                success: false,
                                message: `รหัสสินค้า/IMEI (${imei}) นี้มีอยู่ในระบบแล้ว ไม่อนุญาตให้ดำเนินการตรวจรับต่อ`
                            });
                        }
                    }

                    item.imeis_scanned = newImeis;
                    item.received_qty = item.imeis_scanned.length;
                } else {
                    item.received_qty = Number(data.qty) || 0;
                }
            }
        }

        priceChanges.forEach(c => { c.item.selling_price = c.newPrice; });

        po.status = 'กำลังตรวจรับ';
        await po.save();

        if (priceChanges.length) {
            const detailText = priceChanges
                .map(c => `${c.item.product_name} ฿${c.oldPrice.toLocaleString()} → ฿${c.newPrice.toLocaleString()}`)
                .join(', ');
            await logActivity(req, 'UPDATE', 'PO', `แก้ไขราคาขายตอนตรวจรับ PO ${po.po_number}: ${detailText}`, po.po_number, po._id, {
                price_changes: priceChanges.map(c => ({
                    item_id: c.item._id, product_name: c.item.product_name, old_price: c.oldPrice, new_price: c.newPrice
                }))
            });
        }

        console.log(`[PO] อัพเดทข้อมูลสแกน: PO ${po.po_number}`);

        // ยืนยันครั้งเดียวจบ: สแกนเสร็จแล้วนำเข้าสต็อกทันที ไม่ต้องรอผู้จัดการอนุมัติอีกขั้น
        if (finalize === true) {
            const finalizedPo = await executeFinalizeImport(po._id, req.user.employee_id);
            return res.status(200).json({
                success: true,
                message: 'ตรวจรับและนำเข้าสต็อกสำเร็จเรียบร้อย',
                data: finalizedPo
            });
        }

        res.status(200).json({
            success: true,
            message: 'บันทึกข้อมูลสแกนชั่วคราวสำเร็จ',
            data: po
        });
    } catch (error) {
        console.error('API Error POST /api/po/:id/scan-item:', error);
        res.status(error.status || 500).json({ success: false, message: error.status ? error.message : 'เกิดข้อผิดพลาดในการบันทึกข้อมูลสแกน' });
    }
});

// POST /api/po/:id/finalize-import
// หน้าที่: ตรวจสอบขั้นตอนสุดท้าย อนุมัตินำเข้าสต็อกสาขาและบันทึกประวัติการย้าย (Stock Finalize)
router.post('/po/:id/finalize-import', async (req, res) => {
    try {
        if (!req.user.permissions.receive_po && !req.user.permissions.manage_po) {
            return res.status(403).json({ success: false, message: 'ไม่มีสิทธิ์ในการตรวจรับสินค้า' });
        }

        const po = await executeFinalizeImport(req.params.id, req.user.employee_id);

        res.status(200).json({
            success: true,
            message: 'ตรวจรับและนำเข้าสต็อกสำเร็จเรียบร้อย',
            data: po
        });
    } catch (error) {
        console.error('API Error POST /api/po/:id/finalize-import:', error);
        res.status(error.status || 500).json({ success: false, message: error.message || 'เกิดข้อผิดพลาดในการนำเข้าสต็อกสินค้า' });
    }
});

// POST /api/purchase-orders/:id/receive
// หน้าที่: ตรวจรับสินค้าจาก PO (ดั้งเดิม - ให้เรียกตรงไปที่ Finalize Import เพื่อไม่ให้กระทบระบบเก่า)
router.post('/purchase-orders/:id/receive', async (req, res) => {
    try {
        if (!req.user.permissions.receive_po && !req.user.permissions.manage_po) {
            return res.status(403).json({ success: false, message: 'ไม่มีสิทธิ์ในการตรวจรับสินค้า' });
        }

        const po = await PurchaseOrder.findById(req.params.id);
        if (!po) {
            return res.status(404).json({ success: false, message: 'ไม่พบใบสั่งซื้อ' });
        }

        if (po.status === 'นำเข้าสำเร็จ' || po.status === 'ยกเลิก') {
            return res.status(400).json({ success: false, message: 'ใบสั่งซื้อนี้ไม่สามารถตรวจรับได้อีก' });
        }

        const { received_items } = req.body; // { item_id: { qty: X, imeis: [] } }

        for (let item of po.items) {
            const receivedData = received_items[item._id.toString()];
            if (receivedData) {
                if (item.track_imei) {
                    const newImeis = Array.isArray(receivedData.imeis) ? receivedData.imeis : [];
                    item.imeis_scanned = newImeis;
                    item.received_qty = item.imeis_scanned.length;
                } else {
                    const qty = Number(receivedData.qty) || 0;
                    item.received_qty = qty;
                }
            }
        }

        po.status = 'กำลังตรวจรับ';
        await po.save();

        // ทริกเกอร์ Finalize Import ทันทีเพื่อให้ระบบเก่ายังทำงานแบบขั้นตอนเดียวจบได้ไร้รอยต่อ!
        const finalizedPo = await executeFinalizeImport(po._id, req.user.employee_id);

        res.status(200).json({
            success: true,
            message: 'ตรวจรับและนำเข้าสต็อกสำเร็จเรียบร้อย',
            data: finalizedPo
        });
    } catch (error) {
        console.error('API Error POST /api/purchase-orders/:id/receive:', error);
        res.status(error.status || 500).json({ success: false, message: error.message || 'เกิดข้อผิดพลาดในการตรวจรับสินค้า' });
    }
});

// ==========================================
// Accounting & Finance Module (ระบบบัญชีและการเงิน)
// ==========================================

// GET /api/accounting/profit-loss
router.get('/accounting/profit-loss', async (req, res) => {
    try {
        if (!req.user.permissions.manage_finance) {
            return res.status(403).json({ success: false, message: 'ไม่มีสิทธิ์เข้าถึงระบบบัญชีและการเงิน' });
        }

        let { startDate, endDate } = req.query;
        let start = startDate ? new Date(startDate) : new Date(new Date().setDate(new Date().getDate() - 30));
        let end = endDate ? new Date(endDate) : new Date();

        start.setHours(0, 0, 0, 0);
        end.setHours(23, 59, 59, 999);

        // 1. Revenue from POS transactions
        const posTxns = await Transaction.find({
            created_at: { $gte: start, $lte: end },
            status: { $ne: 'ยกเลิกแล้ว' }
        }).populate('employee_id', 'name emp_id').lean();

        const txnIds = posTxns.map(t => t._id);
        const receivables = await FinanceReceivable.find({ transaction_id: { $in: txnIds } }).lean();
        const recMap = {};
        receivables.forEach(r => {
            recMap[r.transaction_id.toString()] = r;
        });

        let salesRevenue = 0;
        let ledger = [];

        posTxns.forEach(t => {
            const rec = recMap[t._id.toString()];
            if (t.payment_type === 'จัดไฟแนนซ์' || t.payment_method === 'จัดไฟแนนซ์') {
                // + เงินที่รับหน้าร้านเพิ่ม (เช่น ค่าอุปกรณ์เสริมในบิลไฟแนนซ์) ให้เท่ากับหน้าสรุปรายวันและยอดเงินเข้าในบัญชี
                const immediateCash = (t.down_payment || 0) + (t.icloud_fee || 0) + (t.contract_fee || 0)
                    + (t.finance_extra_cash || 0) + (t.finance_extra_transfer || 0);
                const isSettledInPeriod = rec && (rec.status === 'ชำระแล้ว' || rec.status === 'ได้รับเงินครบแล้ว') && rec.settled_at && rec.settled_at <= end;

                if (isSettledInPeriod) {
                    salesRevenue += (t.total_amount || 0);
                    ledger.push({
                        _id: t._id,
                        transaction_id: t.receipt_number,
                        created_at: t.created_at || t.createdAt,
                        type: 'รายรับ',
                        category: 'ขายสินค้า (จัดไฟแนนซ์ - ชำระเงินครบ)',
                        doc_code: LEDGER_DOC_CODE.SALE_CREDIT,
                        amount: t.total_amount,
                        recorded_by: t.employee_id ? t.employee_id.name : 'พนักงานขาย'
                    });
                } else {
                    salesRevenue += immediateCash;
                    ledger.push({
                        _id: t._id,
                        transaction_id: t.receipt_number,
                        created_at: t.created_at || t.createdAt,
                        type: 'รายรับ',
                        category: 'ขายสินค้า (จัดไฟแนนซ์ - รับเงินดาวน์และค่าธรรมเนียม)',
                        doc_code: LEDGER_DOC_CODE.SALE_CASH,
                        amount: immediateCash,
                        recorded_by: t.employee_id ? t.employee_id.name : 'พนักงานขาย'
                    });
                }
            } else {
                salesRevenue += (t.total_amount || 0);
                ledger.push({
                    _id: t._id,
                    transaction_id: t.receipt_number,
                    created_at: t.created_at || t.createdAt,
                    type: 'รายรับ',
                    category: 'ขายสินค้า',
                    doc_code: LEDGER_DOC_CODE.SALE_CASH,
                    amount: t.total_amount,
                    recorded_by: t.employee_id ? t.employee_id.name : 'พนักงานขาย'
                });
            }
        });

        // 1.2 Revenue from Finance receivables settled in this period (but sold in a previous period)
        const settledReceivablesOutsidePeriod = await FinanceReceivable.find({
            status: { $in: ['ชำระแล้ว', 'ได้รับเงินครบแล้ว'] },
            settled_at: { $gte: start, $lte: end }
        }).populate({
            path: 'transaction_id',
            match: { created_at: { $lt: start } }
        }).populate('recorded_by', 'name emp_id').lean();

        settledReceivablesOutsidePeriod.forEach(r => {
            if (r.transaction_id) {
                salesRevenue += (r.financed_amount || 0);
                ledger.push({
                    _id: r._id,
                    transaction_id: r.transaction_id.receipt_number,
                    created_at: r.settled_at,
                    type: 'รายรับ',
                    category: 'ขายสินค้า (รับชำระยอดค้างโอนไฟแนนซ์)',
                    doc_code: LEDGER_DOC_CODE.RECEIPT,
                    amount: r.financed_amount,
                    recorded_by: r.recorded_by ? r.recorded_by.name : 'ผู้ผ่านรายการ'
                });
            }
        });

        // 2. Other revenues from CashMovement
        const otherRevenuesMovements = await CashMovement.find({
            created_at: { $gte: start, $lte: end },
            type: 'รายรับ',
            category: { $ne: 'ขายสินค้า' }
        }).populate('recorded_by', 'name emp_id').lean();

        // 2.1 เงินสดที่ได้จากการเคลมซัพ (ไม่มี CashMovement ดู findClaimCash)
        const claimCashRows = await findClaimCash(start, end);
        const claimCash = claimCashRows.reduce((sum, c) => sum + (c.resolution.cash_amount || 0), 0);

        const otherRevenue = otherRevenuesMovements.reduce((sum, c) => sum + (c.amount || 0), 0) + claimCash;

        // 3. Purchase Cost from finalized POs
        const finalizedPOs = await PurchaseOrder.find({
            updatedAt: { $gte: start, $lte: end },
            status: 'นำเข้าสำเร็จ'
        }).lean();

        const poCost = finalizedPOs.reduce((sum, po) => {
            const poSum = po.items.reduce((itemSum, item) => itemSum + (item.cost_price * (item.received_qty || 0)), 0);
            return sum + poSum;
        }, 0);

        // 4. Other expenses from CashMovement
        // ไม่นับรายจ่ายหมวด 'ขายสินค้า' — เป็นรายการกลับรายการตอนยกเลิกบิล ซึ่งรายรับของบิลนั้นถูกตัดออกแล้ว
        // (บิลยกเลิกไม่อยู่ในข้อ 1 และข้อ 2 ก็ไม่นับรายรับหมวดนี้) ถ้านับอีกจะหักซ้ำสองรอบ
        const otherExpensesMovements = await CashMovement.find({
            created_at: { $gte: start, $lte: end },
            type: 'รายจ่าย',
            category: { $nin: ['ซื้อสินค้า (PO)', 'ขายสินค้า'] }
        }).populate('recorded_by', 'name emp_id').lean();

        const otherExpenses = otherExpensesMovements.reduce((sum, c) => sum + (c.amount || 0), 0);

        // 5. Calculate VAT metrics
        const salesVat = (salesRevenue * 7) / 107;
        const purchaseVat = (poCost * 7) / 107;
        const taxPayable = Math.max(0, salesVat - purchaseVat);

        const totalRevenue = salesRevenue + otherRevenue;
        const totalExpense = poCost + otherExpenses;
        const netProfit = totalRevenue - totalExpense;

        otherRevenuesMovements.forEach(c => {
            ledger.push({
                _id: c._id,
                transaction_id: c.transaction_id,
                created_at: c.created_at || c.createdAt,
                type: c.type,
                category: c.category,
                doc_code: LEDGER_DOC_CODE.OTHER_INCOME,
                amount: c.amount,
                recorded_by: c.recorded_by ? c.recorded_by.name : 'ผู้บันทึก'
            });
        });

        claimCashRows.forEach(c => {
            ledger.push({
                _id: c._id,
                transaction_id: c.claim_no,
                created_at: c.resolution.received_date,
                type: 'รายรับ',
                category: 'เงินสดจากการเคลมซัพ',
                doc_code: LEDGER_DOC_CODE.OTHER_INCOME,
                amount: c.resolution.cash_amount,
                recorded_by: c.closed_by_name || 'ผู้บันทึก'
            });
        });

        otherExpensesMovements.forEach(c => {
            ledger.push({
                _id: c._id,
                transaction_id: c.transaction_id,
                created_at: c.created_at || c.createdAt,
                type: c.type,
                category: c.category,
                doc_code: LEDGER_DOC_CODE.EXPENSE,
                amount: c.amount,
                recorded_by: c.recorded_by ? c.recorded_by.name : 'ผู้บันทึก'
            });
        });

        // Also add paid PO cash movements if any (category = 'ซื้อสินค้า (PO)')
        const poPaidMovements = await CashMovement.find({
            created_at: { $gte: start, $lte: end },
            category: 'ซื้อสินค้า (PO)'
        }).populate('recorded_by', 'name emp_id').lean();

        poPaidMovements.forEach(c => {
            ledger.push({
                _id: c._id,
                transaction_id: c.transaction_id,
                created_at: c.created_at || c.createdAt,
                type: c.type,
                category: c.category,
                doc_code: LEDGER_DOC_CODE.PO_CASH,
                amount: c.amount,
                recorded_by: c.recorded_by ? c.recorded_by.name : 'ผู้บันทึก'
            });
        });

        await attachLedgerBooks(ledger);

        // Sort by date descending
        ledger.sort((a, b) => new Date(b.created_at) - new Date(a.created_at));

        res.status(200).json({
            success: true,
            data: {
                salesRevenue,
                otherRevenue,
                totalRevenue,
                poCost,
                otherExpenses,
                totalExpense,
                netProfit,
                outputVat: salesVat,
                inputVat: purchaseVat,
                taxPayable,
                ledger
            }
        });
    } catch (error) {
        console.error('API Error GET /api/accounting/profit-loss:', error);
        res.status(500).json({ success: false, message: 'เกิดข้อผิดพลาดในการคำนวณงบกำไรขาดทุน' });
    }
});

// POST /api/accounting/expenses
router.post('/accounting/expenses', async (req, res) => {
    try {
        if (!req.user.permissions.manage_finance) {
            return res.status(403).json({ success: false, message: 'ไม่มีสิทธิ์บันทึกค่าใช้จ่าย' });
        }

        const { category, amount } = req.body;
        if (!category || !amount || Number(amount) <= 0) {
            return res.status(400).json({ success: false, message: 'กรุณากรอกข้อมูลหมวดหมู่และจำนวนเงินให้ถูกต้อง' });
        }

        const validCategories = ['ค่าเช่า', 'ค่าไฟ/น้ำ', 'เงินเดือน', 'อื่นๆ'];
        if (!validCategories.includes(category)) {
            return res.status(400).json({ success: false, message: 'หมวดหมู่ค่าใช้จ่ายไม่ถูกต้อง' });
        }

        // Generate transaction_id: TXN-YYYYMMDD-XXXX
        const now = new Date();
        const dateStr = now.getFullYear() +
            String(now.getMonth() + 1).padStart(2, '0') +
            String(now.getDate()).padStart(2, '0');

        const todayStart = new Date(); todayStart.setHours(0, 0, 0, 0);
        const todayEnd = new Date(); todayEnd.setHours(23, 59, 59, 999);
        const txn_id = await nextDocNo(CashMovement, 'transaction_id', `TXN-${dateStr}-`);

        const newMovement = new CashMovement({
            transaction_id: txn_id,
            type: 'รายจ่าย',
            category,
            amount: Number(amount),
            recorded_by: req.user.employee_id
        });

        const saved = await newMovement.save();
        queueAcctRefresh('cash_movement', saved._id); // ค่าเช่า/ไฟน้ำ/เงินเดือน/อื่นๆ จากหน้า "ระบบบัญชีและการเงิน"

        await logActivity(req, 'CREATE', 'ACCOUNTING', `บันทึกค่าใช้จ่ายทั่วไป หมวดหมู่ ${category} จำนวน ฿${amount}`, txn_id, saved._id);

        res.status(201).json({
            success: true,
            message: 'บันทึกค่าใช้จ่ายสำเร็จ',
            data: saved
        });
    } catch (error) {
        console.error('API Error POST /api/accounting/expenses:', error);
        res.status(500).json({ success: false, message: 'เกิดข้อผิดพลาดในการบันทึกค่าใช้จ่าย' });
    }
});

// PUT /api/accounting/po-pay/:id
router.put('/accounting/po-pay/:id', async (req, res) => {
    try {
        // จ่ายเงินใบสั่งซื้อได้จากทั้งแท็บบัญชีเจ้าหนี้และตารางประวัติการสั่งซื้อ — ใช้สิทธิ์ pay_po ตัวเดียว
        if (!req.user.permissions.pay_po) {
            return res.status(403).json({ success: false, message: 'ไม่มีสิทธิ์ในการชำระเงินใบสั่งซื้อ' });
        }

        const po = await PurchaseOrder.findById(req.params.id);
        if (!po) {
            return res.status(404).json({ success: false, message: 'ไม่พบใบสั่งซื้อสินค้า' });
        }

        if (po.payment_status === 'ชำระเงินแล้ว') {
            return res.status(400).json({ success: false, message: 'ใบสั่งซื้อนี้ชำระเงินเรียบร้อยแล้ว' });
        }

        const discountAmount = req.body.discount_amount !== undefined ? Number(req.body.discount_amount) : 0;
        const discountRemark = req.body.discount_remark || '';

        if (isNaN(discountAmount) || discountAmount < 0) {
            return res.status(400).json({ success: false, message: 'จำนวนส่วนลดไม่ถูกต้อง' });
        }
        if (discountAmount > 0 && !discountRemark.trim()) {
            return res.status(400).json({ success: false, message: 'กรุณาระบุหมายเหตุของส่วนลด' });
        }

        const payDate = req.body.payment_date ? new Date(req.body.payment_date) : new Date();

        // คำนวณราคาทุนรวมของสินค้าในใบ PO
        const totalCost = po.items.reduce((sum, item) => sum + (item.cost_price * item.ordered_qty), 0);
        const currentPaid = po.paid_amount || 0;
        const currentDiscount = po.discount || 0;
        const outstanding = totalCost - currentPaid - currentDiscount;

        if (discountAmount > outstanding + 0.01) {
            return res.status(400).json({
                success: false,
                message: `ส่วนลด (฿${discountAmount.toFixed(2)}) เกินยอดค้างจ่ายปัจจุบัน (฿${outstanding.toFixed(2)})`
            });
        }

        // จ่ายเต็มจำนวนเท่านั้น ไม่แบ่งจ่าย — คำนวณยอดจ่ายที่เซิร์ฟเวอร์เอง (ราคาสั่งซื้อ = ค้างจ่าย - ส่วนลด)
        // ไม่เชื่อ payment_amount จากหน้าเว็บ
        const paymentAmount = Math.max(0, Math.round((outstanding - discountAmount) * 100) / 100);

        // กระจายส่วนลดลงต้นทุนทุกชิ้นเท่ากัน (ส่วนลด ÷ จำนวนชิ้นทั้งใบ) ไม่ให้ต่ำกว่า 0
        const totalQty = po.items.reduce((sum, item) => sum + (item.ordered_qty || 0), 0);
        if (discountAmount > 0 && totalQty > 0) {
            const perUnit = discountAmount / totalQty;
            po.items.forEach(item => {
                item.discount_per_unit = Math.min(item.cost_price, (item.discount_per_unit || 0) + perUnit);
            });
        }

        // อัปเดตข้อมูลการจ่าย
        po.paid_amount = currentPaid + paymentAmount;
        po.discount = currentDiscount + discountAmount;

        if (discountAmount > 0) {
            const dateLabel = payDate.toLocaleDateString('th-TH');
            const remarkText = `[วันที่ ${dateLabel} ลด ฿${discountAmount}]: ${discountRemark}`;
            po.discount_remark = po.discount_remark ? po.discount_remark + '\n' + remarkText : remarkText;
        }

        if (po.paid_amount + po.discount >= totalCost - 0.01) {
            po.payment_status = 'ชำระเงินแล้ว';
            po.paid_at = payDate;
        } else {
            po.payment_status = 'ชำระเงินบางส่วน';
        }

        // เขียนได้เฉพาะเมื่อใบยังไม่ถูกแก้ตั้งแต่ตอนอ่าน — กดจ่ายซ้ำพร้อมกันมีคำขอเดียวที่สำเร็จ
        await po.validate();
        const $set = {};
        // เก็บเฉพาะ path ปลายสุด — ถ้า $set ทั้ง 'items' และ 'items.0.discount_per_unit' Mongo จะ error ชนกัน (จ่ายพร้อมส่วนลดไม่ผ่าน)
        const poPaths = po.modifiedPaths();
        poPaths.filter(p => !poPaths.some(q => q.startsWith(p + '.'))).forEach(p => { $set[p] = po.get(p); });
        const paidOnce = await PurchaseOrder.updateOne(
            { _id: po._id, updatedAt: po.updatedAt, payment_status: { $ne: 'ชำระเงินแล้ว' } },
            { $set });
        if (paidOnce.modifiedCount !== 1) {
            return res.status(409).json({ success: false, message: 'ใบสั่งซื้อนี้เพิ่งถูกชำระหรือแก้ไข กรุณารีเฟรชแล้วตรวจสอบก่อนจ่ายอีกครั้ง' });
        }
        queueAcctRefresh('purchase_order', po._id); // จ่ายเงิน/ส่วนลด: ยอดจ่าย ส่วนลด และค้างจ่ายของ PO เปลี่ยน

        // บันทึก CashMovement เฉพาะถ้ามียอดจ่ายจริง
        if (paymentAmount > 0) {
            const dateStr = payDate.getFullYear() +
                String(payDate.getMonth() + 1).padStart(2, '0') +
                String(payDate.getDate()).padStart(2, '0');

            const todayStart = new Date(payDate); todayStart.setHours(0, 0, 0, 0);
            const todayEnd = new Date(payDate); todayEnd.setHours(23, 59, 59, 999);
            const txn_id = await nextDocNo(CashMovement, 'transaction_id', `TXN-${dateStr}-`);

            const cashMove = new CashMovement({
                transaction_id: txn_id,
                type: 'รายจ่าย',
                category: 'ซื้อสินค้า (PO)',
                amount: paymentAmount,
                reference_id: po._id,
                recorded_by: req.user.employee_id,
                created_at: payDate
            });

            await cashMove.save();
        }

        await logActivity(
            req,
            'UPDATE',
            'ACCOUNTING',
            `บันทึกจ่ายเงินใบ PO เลขที่ ${po.po_number} (จ่ายจริง ฿${paymentAmount.toLocaleString()}, ส่วนลด ฿${discountAmount.toLocaleString()}) สถานะ: ${po.payment_status}`,
            po.po_number,
            po._id
        );

        // วงเงินของผู้จัดจำหน่ายหลังจ่ายครั้งนี้ — ให้หน้าเว็บแจ้งยอดคงเหลือได้ทันที
        let supplierCredit = null;
        try {
            const sup = await Supplier.findOne({ name: po.supplier_name }).lean();
            if (sup && Number(sup.credit_limit) > 0) {
                const usage = (await getSupplierCreditUsage([po.supplier_name]))[po.supplier_name];
                const used = usage ? usage.used : 0;
                supplierCredit = { supplier_name: po.supplier_name, limit: sup.credit_limit, used, remaining: sup.credit_limit - used };
            }
        } catch (e) {
            console.error('คำนวณวงเงินผู้จัดจำหน่ายหลังชำระเงินไม่สำเร็จ:', e.message);
        }

        res.status(200).json({
            success: true,
            message: 'บันทึกการชำระเงินเรียบร้อยแล้ว',
            data: po,
            supplier_credit: supplierCredit
        });
    } catch (error) {
        console.error('API Error PUT /api/accounting/po-pay/:id:', error);
        res.status(500).json({ success: false, message: 'เกิดข้อผิดพลาดในการชำระเงินใบสั่งซื้อ' });
    }
});

// GET /api/accounting/po-payments/:id
router.get('/accounting/po-payments/:id', async (req, res) => {
    try {
        // ประวัติจ่ายเงิน PO: ต้องมีสิทธิ์ด้านการเงิน/PO จริง (เดิมเปิดให้ทั้งตำแหน่งผู้จัดการโดยไม่ดูสิทธิ์)
        const pp = req.user.permissions || {};
        if (!(pp.view_finance || pp.manage_finance || pp.pay_po || pp.manage_po || pp.view_po_dashboard || pp.receive_po)) {
            return res.status(403).json({ success: false, message: 'ไม่มีสิทธิ์ในการดูข้อมูลการชำระเงิน' });
        }

        const payments = await CashMovement.find({ reference_id: req.params.id })
            .populate('recorded_by', 'name')
            .sort({ created_at: 1 });

        res.status(200).json({
            success: true,
            data: payments
        });
    } catch (error) {
        console.error('API Error GET /api/accounting/po-payments/:id:', error);
        res.status(500).json({ success: false, message: 'เกิดข้อผิดพลาดในการดึงข้อมูลประวัติการชำระเงิน' });
    }
});

// GET /api/accounting/receivables
// หน้าที่: ดึงข้อมูลรายการลูกหนี้ไฟแนนซ์ทั้งหมด
router.get('/accounting/receivables', async (req, res) => {
    try {
        if (!req.user.permissions.manage_finance) {
            return res.status(403).json({ success: false, message: 'ไม่มีสิทธิ์เข้าถึงระบบบัญชีและการเงิน' });
        }

        const receivables = await FinanceReceivable.find()
            .populate('transaction_id')
            .populate('recorded_by', 'name emp_id')
            .sort({ createdAt: -1 })
            .lean();

        // Resolve finance company names if stored as ObjectIds
        const financeCompanies = await FinanceCompany.find({}).lean();
        const companyMap = {};
        financeCompanies.forEach(c => {
            companyMap[c._id.toString()] = c.name;
        });

        const resolvedReceivables = receivables.map(doc => {
            if (companyMap[doc.finance_company]) {
                doc.finance_company = companyMap[doc.finance_company];
            }
            return doc;
        });

        res.status(200).json({
            success: true,
            data: resolvedReceivables
        });
    } catch (error) {
        console.error('API Error GET /api/accounting/receivables:', error);
        res.status(500).json({ success: false, message: 'เกิดข้อผิดพลาดในการดึงข้อมูลบัญชีลูกหนี้' });
    }
});

// PUT /api/accounting/receivables/:id/settle
// หน้าที่: ยืนยันยอดโอนสำเร็จและปรับสถานะเป็นชำระเงินแล้ว
router.put('/accounting/receivables/:id/settle', async (req, res) => {
    try {
        if (!req.user.permissions.manage_finance) {
            return res.status(403).json({ success: false, message: 'ไม่มีสิทธิ์เข้าถึงระบบบัญชีและการเงิน' });
        }

        const { status } = req.body;
        const validStatuses = ['รออนุมัติ', 'ค้างโอน', 'ชำระแล้ว', 'ยกเลิก'];
        const targetStatus = status || 'ชำระแล้ว';

        if (!validStatuses.includes(targetStatus)) {
            return res.status(400).json({ success: false, message: 'สถานะไม่ถูกต้อง' });
        }

        const receivable = await FinanceReceivable.findById(req.params.id).populate('transaction_id');
        if (!receivable) {
            return res.status(404).json({ success: false, message: 'ไม่พบรายการลูกหนี้ที่ระบุ' });
        }

        if (receivable.transaction_id && receivable.transaction_id.status === 'ยกเลิกแล้ว') {
            return res.status(400).json({ success: false, message: 'บิลของรายการนี้ถูกยกเลิกแล้ว รับเงินหรือเปลี่ยนสถานะไม่ได้' });
        }

        if (receivable.status === 'ชำระแล้ว' && targetStatus === 'ชำระแล้ว') {
            return res.status(400).json({ success: false, message: 'รายการนี้ได้รับการชำระเงินเรียบร้อยแล้ว' });
        }

        receivable.status = targetStatus;
        if (targetStatus === 'ชำระแล้ว') {
            receivable.settled_at = new Date();
        } else {
            receivable.settled_at = null;
        }

        const savedReceivable = await receivable.save();
        // ไฟแนนซ์โอน/ย้อนสถานะ = ยอดลูกหนี้ ↔ รับชำระ ของบิลนี้เปลี่ยน (transaction_id ถูก populate มาเป็นเอกสาร)
        queueAcctRefresh('transaction', receivable.transaction_id && receivable.transaction_id._id ? receivable.transaction_id._id : receivable.transaction_id);

        // บันทึกกิจกรรมสำเร็จ
        const receiptNo = receivable.transaction_id ? receivable.transaction_id.receipt_number : '';
        await logActivity(req, 'UPDATE', 'ACCOUNTING', `ปรับสถานะรายการลูกหนี้จัดไฟแนนซ์เป็น ${targetStatus} ยอดเงิน ฿${receivable.financed_amount}`, receiptNo, savedReceivable._id);

        res.status(200).json({
            success: true,
            message: 'อัปเดตสถานะลูกหนี้สำเร็จ',
            data: savedReceivable
        });
    } catch (error) {
        console.error('API Error PUT /api/accounting/receivables/:id/settle:', error);
        res.status(500).json({ success: false, message: 'เกิดข้อผิดพลาดในการบันทึกข้อมูลลูกหนี้' });
    }
});

// GET /api/accounting/ap-summary
// หน้าที่: ดึงข้อมูลสรุปยอดเจ้าหนี้ค้างจ่าย (AP) แยกตาม Supplier
router.get('/accounting/ap-summary', async (req, res) => {
    try {
        if (!req.user.permissions.manage_finance) {
            return res.status(403).json({ success: false, message: 'ไม่มีสิทธิ์เข้าถึงระบบบัญชีและการเงิน' });
        }

        const summary = await PurchaseOrder.aggregate([
            {
                $match: {
                    status: { $ne: 'ยกเลิก' },
                    payment_status: { $ne: 'ชำระเงินแล้ว' }
                }
            },
            {
                $project: {
                    supplier_name: 1,
                    paid_amount: 1,
                    discount: 1,
                    po_cost: {
                        $sum: {
                            $map: {
                                input: "$items",
                                as: "item",
                                in: { $multiply: ["$$item.cost_price", { $ifNull: ["$$item.ordered_qty", 0] }] }
                            }
                        }
                    }
                }
            },
            {
                $project: {
                    supplier_name: 1,
                    outstanding: {
                        $subtract: [
                            "$po_cost",
                            { $add: [{ $ifNull: ["$paid_amount", 0] }, { $ifNull: ["$discount", 0] }] }
                        ]
                    }
                }
            },
            {
                $group: {
                    _id: "$supplier_name",
                    supplier_name: { $first: "$supplier_name" },
                    pending_bill_count: { $sum: 1 },
                    total_outstanding: { $sum: "$outstanding" }
                }
            },
            {
                $sort: { supplier_name: 1 }
            }
        ]);

        res.status(200).json({
            success: true,
            data: summary
        });
    } catch (error) {
        console.error('API Error GET /api/accounting/ap-summary:', error);
        res.status(500).json({ success: false, message: 'เกิดข้อผิดพลาดในการคำนวณข้อมูลสรุปบัญชีเจ้าหนี้' });
    }
});

// GET /api/finance/summary
// หน้าที่: ดึงข้อมูลสรุปยอดจัดไฟแนนซ์แยกตามคู่ค้าไฟแนนซ์
router.get('/finance/summary', async (req, res) => {
    try {
        if (!req.user.permissions.manage_finance) {
            return res.status(403).json({ success: false, message: 'ไม่มีสิทธิ์เข้าถึงระบบบัญชีและการเงิน' });
        }

        const summary = await FinanceReceivable.aggregate([
            {
                $group: {
                    _id: "$finance_company",
                    finance_partner_name: { $first: "$finance_company" },
                    total_pending: {
                        $sum: {
                            $cond: [
                                { $in: ["$status", ["รออนุมัติ", "ค้างโอน"]] },
                                "$financed_amount",
                                0
                            ]
                        }
                    },
                    total_settled: {
                        $sum: {
                            $cond: [
                                { $in: ["$status", ["ชำระแล้ว", "ได้รับเงินครบแล้ว"]] },
                                "$financed_amount",
                                0
                            ]
                        }
                    },
                    payout_received: {
                        $sum: {
                            $cond: [
                                { $in: ["$status", ["ชำระแล้ว", "ได้รับเงินครบแล้ว"]] },
                                "$financed_amount",
                                0
                            ]
                        }
                    }
                }
            }
        ]);

        // Resolve finance company names and merge duplicates
        const financeCompanies = await FinanceCompany.find({}).lean();
        const companyMap = {};
        financeCompanies.forEach(c => {
            companyMap[c._id.toString()] = c.name;
        });

        const mergedSummaryMap = {};
        summary.forEach(s => {
            const resolvedName = companyMap[s.finance_partner_name] || s.finance_partner_name;
            if (!mergedSummaryMap[resolvedName]) {
                mergedSummaryMap[resolvedName] = {
                    finance_partner_name: resolvedName,
                    total_pending: 0,
                    total_settled: 0,
                    payout_received: 0
                };
            }
            mergedSummaryMap[resolvedName].total_pending += s.total_pending;
            mergedSummaryMap[resolvedName].total_settled += s.total_settled;
            mergedSummaryMap[resolvedName].payout_received += s.payout_received;
        });

        const finalSummary = Object.values(mergedSummaryMap).sort((a, b) =>
            a.finance_partner_name.localeCompare(b.finance_partner_name, 'th')
        );

        res.status(200).json({
            success: true,
            data: finalSummary
        });
    } catch (error) {
        console.error('API Error GET /api/finance/summary:', error);
        res.status(500).json({ success: false, message: 'เกิดข้อผิดพลาดในการดึงข้อมูลสรุปการเงิน' });
    }
});

// POST /api/finance/payout/:id
// หน้าที่: ยืนยันการรับเงินโอนจากคู่ค้าไฟแนนซ์ ปรับสถานะเป็นได้รับเงินครบแล้ว และเก็บวันเวลาที่รับยอดโอน
router.post('/finance/payout/:id', async (req, res) => {
    try {
        if (!req.user.permissions.manage_finance) {
            return res.status(403).json({ success: false, message: 'ไม่มีสิทธิ์เข้าถึงระบบบัญชีและการเงิน' });
        }

        const receivable = await FinanceReceivable.findById(req.params.id).populate('transaction_id');
        if (!receivable) {
            return res.status(404).json({ success: false, message: 'ไม่พบรายการลูกหนี้ที่ระบุ' });
        }

        if (receivable.transaction_id && receivable.transaction_id.status === 'ยกเลิกแล้ว') {
            return res.status(400).json({ success: false, message: 'บิลของรายการนี้ถูกยกเลิกแล้ว รับเงินหรือเปลี่ยนสถานะไม่ได้' });
        }

        if (receivable.status === 'ได้รับเงินครบแล้ว') {
            return res.status(400).json({ success: false, message: 'รายการนี้ได้รับการชำระเงินเรียบร้อยแล้ว' });
        }

        const settledAt = req.body.settled_at ? new Date(req.body.settled_at) : new Date();
        receivable.status = 'ได้รับเงินครบแล้ว';
        receivable.settled_at = settledAt;

        const savedReceivable = await receivable.save();
        queueAcctRefresh('transaction', receivable.transaction_id && receivable.transaction_id._id ? receivable.transaction_id._id : receivable.transaction_id);

        // บันทึกกิจกรรมสำเร็จ
        const receiptNo = receivable.transaction_id ? receivable.transaction_id.receipt_number : '';
        await logActivity(req, 'UPDATE', 'ACCOUNTING', `เคลียร์ยอดรับเงินโอนจัดไฟแนนซ์สำเร็จ ยอดเงิน ฿${receivable.financed_amount}`, receiptNo, savedReceivable._id);

        res.status(200).json({
            success: true,
            message: 'เคลียร์ยอดโอนจัดไฟแนนซ์สำเร็จ',
            data: savedReceivable
        });
    } catch (error) {
        console.error('API Error POST /api/finance/payout/:id:', error);
        res.status(500).json({ success: false, message: 'เกิดข้อผิดพลาดในการบันทึกข้อมูลการเคลียร์ยอดโอน' });
    }
});

// ==========================================
// Stock Audit APIs (ระบบตรวจนับสต็อกประจำวัน)
// ==========================================

router.post('/stock-audit/sessions', async (req, res) => {
    try {
        if (!req.user.permissions || !req.user.permissions.do_stock_audit) {
            return res.status(403).json({ success: false, message: 'ไม่มีสิทธิ์ตรวจนับสต็อกประจำวัน' });
        }
        const branchId = req.user.branch_id;
        if (!branchId) return res.status(400).json({ success: false, message: 'ไม่พบข้อมูลสาขาของพนักงาน กรุณาตรวจสอบการตั้งค่า' });

        const todayStart = new Date(); todayStart.setHours(0, 0, 0, 0);
        const todayEnd = new Date(); todayEnd.setHours(23, 59, 59, 999);

        // 1 วัน 1 สาขา 1 รอบ — รอบที่อนุมัติ/ปิดแล้วก็นับว่าเปิดไปแล้ว
        const existingToday = await StockAuditSession.findOne({
            branch_id: branchId,
            session_date: { $gte: todayStart, $lte: todayEnd }
        });
        if (existingToday) {
            return res.status(400).json({
                success: false,
                message: 'วันนี้สาขานี้เปิดรอบตรวจนับแล้ว (เปิดได้วันละ 1 รอบ)',
                data: existingToday
            });
        }

        // Auto-close sessions เก่าที่ค้างอยู่
        await StockAuditSession.updateMany(
            { branch_id: branchId, status: { $in: ['กำลังตรวจนับ', 'รอการอนุมัติ'] } },
            { $set: { status: 'ปิดโดยอัตโนมัติ', closed_at: new Date() } }
        );

        // นับ IMEI ที่คาดว่าจะมีในสาขา
        const products = await Product.find({ 'stock_balances': { $elemMatch: { branch_id: branchId } } }).populate('unit_id');
        let totalExpected = 0;
        for (const p of products) {
            const bal = p.stock_balances.find(b => b.branch_id && b.branch_id.toString() === branchId.toString());
            if (bal && p.unit_id && p.unit_id.name === 'เครื่อง' && Array.isArray(bal.imeis)) {
                totalExpected += bal.imeis.length;
            }
        }

        const newSession = await StockAuditSession.create({
            session_date: todayStart, branch_id: branchId, status: 'กำลังตรวจนับ',
            created_by: req.user.employee_id, total_items_expected: totalExpected, total_items_scanned: 0
        });

        await logActivity(req, 'CREATE', 'STOCK_AUDIT', `เปิดรอบตรวจนับสต็อกประจำวัน (คาดหวัง ${totalExpected} เครื่อง)`, null, newSession._id);
        res.status(201).json({ success: true, message: 'เปิดรอบตรวจนับสต็อกสำเร็จ', data: newSession });
    } catch (error) {
        console.error('API Error POST /api/stock-audit/sessions:', error);
        res.status(500).json({ success: false, message: 'เกิดข้อผิดพลาดในการเปิดรอบตรวจนับสต็อก' });
    }
});

// GET /api/stock-audit/sessions/today — ดู session วันนี้ของสาขาตัวเอง
router.get('/stock-audit/sessions/today', async (req, res) => {
    try {
        if (!req.user.permissions || !req.user.permissions.do_stock_audit) {
            return res.status(403).json({ success: false, message: 'ไม่มีสิทธิ์ตรวจนับสต็อกประจำวัน' });
        }
        const branchId = req.user.branch_id;
        const todayStart = new Date(); todayStart.setHours(0, 0, 0, 0);
        const todayEnd = new Date(); todayEnd.setHours(23, 59, 59, 999);

        const session = await StockAuditSession.findOne({
            branch_id: branchId,
            session_date: { $gte: todayStart, $lte: todayEnd }
        }).sort({ createdAt: -1 }).populate('created_by', 'name emp_id').populate('branch_id', 'name');

        if (!session) return res.json({ success: true, data: null });

        const items = await StockAuditItem.find({ session_id: session._id })
            .populate('scanned_by', 'name emp_id').sort({ scanned_at: -1 });

        // Query transactions created in this branch since this session started to find items sold during the audit
        const soldTxns = await Transaction.find({
            branch_id: branchId,
            status: { $ne: 'ยกเลิกแล้ว' },
            createdAt: { $gte: session.createdAt }
        }).lean();

        const soldImeisMap = new Map();
        for (const txn of soldTxns) {
            if (Array.isArray(txn.items)) {
                for (const item of txn.items) {
                    if (item.imei) {
                        soldImeisMap.set(item.imei, {
                            imei: item.imei,
                            product_id: item.product_id,
                            product_name: item.product_name,
                            sold: true,
                            sold_at: txn.createdAt
                        });
                    }
                }
            }
        }

        // รายการ IMEI ที่ควรมีในสาขา — ใช้ populate แบบเดียวกับ /api/products
        const products = await Product.find({ 'stock_balances': { $elemMatch: { branch_id: branchId } } })
            .populate('unit_id', 'name')
            .populate('color_id', 'name')
            .populate('capacity_id', 'name')
            .populate('condition_id', 'name')
            .lean();

        const expectedImeis = [];
        const addedImeis = new Set();

        for (const p of products) {
            const bal = p.stock_balances.find(b => b.branch_id && b.branch_id.toString() === branchId.toString());
            if (bal && p.unit_id && p.unit_id.name === 'เครื่อง' && Array.isArray(bal.imeis)) {
                bal.imeis.forEach(imei => {
                    expectedImeis.push({
                        imei,
                        product_id: p._id,
                        product_name: p.name,
                        color: p.color_id ? p.color_id.name : '',
                        capacity: (p.capacity_id ? p.capacity_id.name : '') + (p.condition_id ? ' / ' + p.condition_id.name : ''),
                        sold: soldImeisMap.has(imei)
                    });
                    addedImeis.add(imei);
                });
            }
        }

        // Add sold items that are no longer in stock balances but were expected because they were sold after the session opened
        for (const [imei, soldData] of soldImeisMap.entries()) {
            if (!addedImeis.has(imei)) {
                let colorStr = '';
                let capacityStr = '';
                const pDoc = products.find(p => p._id.toString() === soldData.product_id?.toString());
                if (pDoc) {
                    colorStr = pDoc.color_id ? pDoc.color_id.name : '';
                    capacityStr = (pDoc.capacity_id ? pDoc.capacity_id.name : '') + (pDoc.condition_id ? ' / ' + pDoc.condition_id.name : '');
                }
                expectedImeis.push({
                    imei,
                    product_id: soldData.product_id,
                    product_name: soldData.product_name,
                    color: colorStr,
                    capacity: capacityStr,
                    sold: true
                });
                addedImeis.add(imei);
            }
        }

        res.json({ success: true, data: { session, items, expectedImeis } });
    } catch (error) {
        console.error('API Error GET /api/stock-audit/sessions/today:', error);
        res.status(500).json({ success: false, message: 'เกิดข้อผิดพลาดในการดึงข้อมูลรอบตรวจนับ' });
    }
});

// GET /api/stock-audit/sessions — ดูรายการ sessions ทั้งหมด (manage_stock_audit)
router.get('/stock-audit/sessions', async (req, res) => {
    try {
        if (!req.user.permissions || !req.user.permissions.manage_stock_audit) {
            return res.status(403).json({ success: false, message: 'ไม่มีสิทธิ์เข้าถึงข้อมูลนี้' });
        }

        // Auto-create missing daily sessions for all branches when reviewer enters the screen
        try {
            const { generateDailySessionsForAllBranches } = require('../utils/cronTasks');
            await generateDailySessionsForAllBranches();
        } catch (cronErr) {
            console.error('Error auto-creating sessions in GET /sessions:', cronErr);
        }

        const { status, branch_id, startDate, endDate } = req.query;
        const filter = {};
        if (status) filter.status = status;
        if (branch_id) filter.branch_id = branch_id;
        if (!isAdminRole(req)) filter.branch_id = req.user.branch_id || null;
        if (startDate || endDate) {
            filter.session_date = {};
            if (startDate) { const s = new Date(startDate); s.setHours(0, 0, 0, 0); filter.session_date.$gte = s; }
            if (endDate) { const e = new Date(endDate); e.setHours(23, 59, 59, 999); filter.session_date.$lte = e; }
        }
        const sessions = await StockAuditSession.find(filter)
            .populate('branch_id', 'name').populate('created_by', 'name emp_id').populate('closed_by', 'name emp_id')
            .sort({ session_date: -1 })
            .lean();
        res.json({ success: true, data: sessions, total: sessions.length });
    } catch (error) {
        console.error('API Error GET /api/stock-audit/sessions:', error);
        res.status(500).json({ success: false, message: 'เกิดข้อผิดพลาดในการดึงรายการรอบตรวจนับ' });
    }
});

// GET /api/stock-audit/sessions/:id — ดูรายละเอียด session + items
router.get('/stock-audit/sessions/:id', async (req, res) => {
    try {
        const session = await StockAuditSession.findById(req.params.id)
            .populate('branch_id', 'name').populate('created_by', 'name emp_id').populate('closed_by', 'name emp_id')
            .lean();
        if (!session) return res.status(404).json({ success: false, message: 'ไม่พบรอบตรวจนับสต็อกที่ระบุ' });
        const perms = req.user.permissions || {};
        if (!perms.do_stock_audit && !perms.manage_stock_audit) {
            return res.status(403).json({ success: false, message: 'ไม่มีสิทธิ์เข้าถึงข้อมูลนี้' });
        }
        if (!isOwnBranchOrAdmin(req, session.branch_id)) return res.status(403).json(OTHER_BRANCH_DENIED);

        const items = await StockAuditItem.find({ session_id: session._id })
            .populate('scanned_by', 'name emp_id').populate('reviewed_by', 'name emp_id').sort({ scanned_at: 1 }).lean();

        const summary = {
            total: items.length,
            passed: items.filter(i => i.scan_status === 'ผ่าน').length,
            failed: items.filter(i => i.scan_status === 'ไม่ผ่าน').length,
            recheck: items.filter(i => i.scan_status === 'ตรวจใหม่').length,
            pending: items.filter(i => i.scan_status === 'รอตรวจสอบ').length
        };
        res.json({ success: true, data: { session, items, summary } });
    } catch (error) {
        console.error('API Error GET /api/stock-audit/sessions/:id:', error);
        res.status(500).json({ success: false, message: 'เกิดข้อผิดพลาดในการดึงรายละเอียดรอบตรวจนับ' });
    }
});

// POST /api/stock-audit/sessions/:id/scan — สแกน IMEI + upload รูปกล่อง
router.post('/stock-audit/sessions/:id/scan', async (req, res) => {
    try {
        if (!req.user.permissions || !req.user.permissions.do_stock_audit) {
            return res.status(403).json({ success: false, message: 'ไม่มีสิทธิ์ตรวจนับสต็อกประจำวัน' });
        }
        const { imei, box_photo_base64, scan_notes } = req.body;
        if (!imei || imei.trim() === '') return res.status(400).json({ success: false, message: 'กรุณาระบุหมายเลข IMEI' });

        const session = await StockAuditSession.findById(req.params.id);
        if (!session) return res.status(404).json({ success: false, message: 'ไม่พบรอบตรวจนับสต็อกที่ระบุ' });
        if (!isOwnBranchOrAdmin(req, session.branch_id)) return res.status(403).json(OTHER_BRANCH_DENIED);
        if (session.status !== 'กำลังตรวจนับ') return res.status(400).json({ success: false, message: `ไม่สามารถสแกนได้ รอบนี้มีสถานะ: ${session.status}` });

        const hasPhotoInput = !!(box_photo_base64 && box_photo_base64.trim() !== '');
        if (!hasPhotoInput && !(scan_notes && scan_notes.trim())) return res.status(400).json({ success: false, message: 'ไม่มีรูปหลักฐาน กรุณากรอกหมายเหตุ' });

        const imeiClean = imei.trim();
        const alreadyScanned = await StockAuditItem.findOne({ session_id: session._id, imei: imeiClean });
        // รายการที่พนักงานสต็อกสั่ง "ตรวจใหม่" ต้องสแกนทับได้ — ลบของเดิมทิ้งแล้วบันทึกใหม่ (ไม่นับซ้ำในยอดสแกน)
        const isRecheck = !!alreadyScanned && alreadyScanned.scan_status === 'ตรวจใหม่';
        if (alreadyScanned && !isRecheck) return res.status(400).json({ success: false, message: `หมายเลข IMEI ${imeiClean} ถูกสแกนไปแล้วในรอบนี้` });

        // ตรวจว่า IMEI อยู่ในสต็อกสาขา
        const branchId = session.branch_id;
        let foundProduct = null; let isExpected = false;
        const allProducts = await Product.find({ 'stock_balances': { $elemMatch: { branch_id: branchId } } });
        for (const p of allProducts) {
            const bal = p.stock_balances.find(b => b.branch_id && b.branch_id.toString() === branchId.toString());
            if (bal && Array.isArray(bal.imeis) && bal.imeis.includes(imeiClean)) { foundProduct = p; isExpected = true; break; }
        }

        // Upload รูปกล่อง → Google Drive
        let boxPhotoUrl = '';
        if (box_photo_base64 && box_photo_base64.trim() !== '') {
            try {
                const matches = box_photo_base64.match(/^data:([A-Za-z-+\/]+);base64,([\s\S]+)$/);
                let buffer, mimeType;
                if (matches && matches.length === 3) { mimeType = matches[1]; buffer = Buffer.from(matches[2], 'base64'); }
                else { mimeType = 'image/jpeg'; buffer = Buffer.from(box_photo_base64, 'base64'); }
                // silminseller/img_check_stock/เดือน/วัน (ตามเวลาไทย)
                boxPhotoUrl = await uploadBufferToDriveInFolder(buffer, mimeType, `AUDIT_${imeiClean}_${Date.now()}.jpg`, paymentProof.stockCheckFolderPath());
            } catch (err) {
                console.error('Drive upload error (audit photo):', err.message || err);
                return res.status(500).json({ success: false, message: `เกิดข้อผิดพลาดในการอัพโหลดภาพถ่ายไปยัง Google Drive: ${err.message || 'Unknown error'}` });
            }
        }

        if (isRecheck) await StockAuditItem.findByIdAndDelete(alreadyScanned._id);
        const newItem = await StockAuditItem.create({
            session_id: session._id,
            product_id: foundProduct ? foundProduct._id : null,
            product_name: foundProduct ? foundProduct.name : `ไม่พบในระบบ: ${imeiClean}`,
            imei: imeiClean, box_photo_url: boxPhotoUrl,
            scanned_by: req.user.employee_id, scanned_at: new Date(),
            scan_notes: scan_notes || '', scan_status: 'รอตรวจสอบ', is_expected: isExpected
        });
        if (!isRecheck) await StockAuditSession.findByIdAndUpdate(session._id, { $inc: { total_items_scanned: 1 } });
        await logActivity(req, 'CREATE', 'STOCK_AUDIT', `${isRecheck ? 'สแกนตรวจใหม่' : 'สแกน'} IMEI ${imeiClean}${isExpected ? '' : ' (ไม่พบในคลังสาขา)'}`, null, newItem._id);

        res.status(201).json({
            success: true,
            message: isExpected ? `สแกน IMEI ${imeiClean} สำเร็จ ✓ พบในระบบ` : `⚠️ IMEI ${imeiClean} ไม่พบในคลังสาขา`,
            data: newItem, is_expected: isExpected
        });
    } catch (error) {
        console.error('API Error POST /api/stock-audit/sessions/:id/scan:', error);
        res.status(500).json({ success: false, message: 'เกิดข้อผิดพลาดในการบันทึกข้อมูลการสแกน' });
    }
});

// DELETE /api/stock-audit/sessions/:id/scan/:imei — ลบรายการที่สแกนผิด
router.delete('/stock-audit/sessions/:id/scan/:imei', async (req, res) => {
    try {
        if (!req.user.permissions || !req.user.permissions.do_stock_audit) {
            return res.status(403).json({ success: false, message: 'ไม่มีสิทธิ์ตรวจนับสต็อกประจำวัน' });
        }
        const session = await StockAuditSession.findById(req.params.id);
        if (!session) return res.status(404).json({ success: false, message: 'ไม่พบรอบตรวจนับสต็อกที่ระบุ' });
        if (!isOwnBranchOrAdmin(req, session.branch_id)) return res.status(403).json(OTHER_BRANCH_DENIED);
        if (session.status !== 'กำลังตรวจนับ') return res.status(400).json({ success: false, message: 'รอบนี้ถูกส่งตรวจแล้ว ไม่สามารถลบรายการได้' });

        const item = await StockAuditItem.findOneAndDelete({ session_id: session._id, imei: req.params.imei });
        if (!item) return res.status(404).json({ success: false, message: 'ไม่พบรายการ IMEI ที่ระบุในรอบนี้' });

        await StockAuditSession.findByIdAndUpdate(session._id, { $inc: { total_items_scanned: -1 } });
        await logActivity(req, 'DELETE', 'STOCK_AUDIT', `ลบรายการสแกน IMEI ${req.params.imei}`, null, item._id);
        res.json({ success: true, message: `ลบรายการ IMEI ${req.params.imei} สำเร็จ` });
    } catch (error) {
        console.error('API Error DELETE /api/stock-audit/sessions/:id/scan/:imei:', error);
        res.status(500).json({ success: false, message: 'เกิดข้อผิดพลาดในการลบรายการ' });
    }
});

// POST /api/stock-audit/sessions/:id/submit — ส่งให้พนักงานสต็อกตรวจ
router.post('/stock-audit/sessions/:id/submit', async (req, res) => {
    try {
        if (!req.user.permissions || !req.user.permissions.do_stock_audit) {
            return res.status(403).json({ success: false, message: 'ไม่มีสิทธิ์ตรวจนับสต็อกประจำวัน' });
        }
        const session = await StockAuditSession.findById(req.params.id);
        if (!session) return res.status(404).json({ success: false, message: 'ไม่พบรอบตรวจนับสต็อกที่ระบุ' });
        if (!isOwnBranchOrAdmin(req, session.branch_id)) return res.status(403).json(OTHER_BRANCH_DENIED);
        if (session.status !== 'กำลังตรวจนับ') return res.status(400).json({ success: false, message: `สถานะปัจจุบัน: ${session.status} ไม่สามารถส่งตรวจได้` });

        const itemCount = await StockAuditItem.countDocuments({ session_id: session._id });
        if (itemCount === 0) return res.status(400).json({ success: false, message: 'ยังไม่มีรายการสแกนใดๆ กรุณาสแกนสินค้าก่อนส่งตรวจ' });

        const recheckLeft = await StockAuditItem.countDocuments({ session_id: session._id, scan_status: 'ตรวจใหม่' });
        if (recheckLeft > 0) return res.status(400).json({ success: false, message: `ยังมีรายการที่ต้องสแกนตรวจใหม่อีก ${recheckLeft} รายการ กรุณาสแกนให้ครบก่อนส่งตรวจ` });

        session.status = 'รอการอนุมัติ';
        await session.save();
        await logActivity(req, 'UPDATE', 'STOCK_AUDIT', `ส่งผลการตรวจนับสต็อกให้ตรวจสอบ (${itemCount} รายการ)`, null, session._id);
        res.json({ success: true, message: 'ส่งผลการตรวจนับสต็อกสำเร็จ รอการอนุมัติ', data: session });
    } catch (error) {
        console.error('API Error POST /api/stock-audit/sessions/:id/submit:', error);
        res.status(500).json({ success: false, message: 'เกิดข้อผิดพลาดในการส่งผลการตรวจนับ' });
    }
});

// POST /api/stock-audit/items/:id/review — ตัดสิน: ผ่าน / ไม่ผ่าน / ตรวจใหม่ (พนักงานสต็อก)
router.post('/stock-audit/items/:id/review', async (req, res) => {
    try {
        if (!req.user.permissions || !req.user.permissions.manage_stock_audit) {
            return res.status(403).json({ success: false, message: 'ไม่มีสิทธิ์ตรวจสอบรายการสต็อก' });
        }
        const { scan_status, review_notes } = req.body;
        const allowed = ['ผ่าน', 'ไม่ผ่าน', 'ตรวจใหม่'];
        if (!scan_status || !allowed.includes(scan_status)) return res.status(400).json({ success: false, message: `สถานะต้องเป็น: ${allowed.join(', ')}` });

        const item = await StockAuditItem.findById(req.params.id).populate('session_id');
        if (!item) return res.status(404).json({ success: false, message: 'ไม่พบรายการที่ระบุ' });

        const session = item.session_id;
        if (!session || (session.status !== 'รอการอนุมัติ' && session.status !== 'กำลังตรวจนับ')) {
            return res.status(400).json({ success: false, message: 'รอบนี้ยังไม่ถูกส่งตรวจ หรืออนุมัติแล้ว' });
        }

        if (!isOwnBranchOrAdmin(req, session.branch_id)) return res.status(403).json(OTHER_BRANCH_DENIED);

        item.scan_status = scan_status;
        item.review_notes = review_notes || '';
        item.reviewed_by = req.user.employee_id;
        item.reviewed_at = new Date();
        await item.save();

        if (scan_status === 'ตรวจใหม่') {
            // เก็บรายการไว้ในสถานะ "ตรวจใหม่" (ไม่ลบ) เพื่อให้หน้าสาขาเห็นว่าชิ้นไหนต้องสแกนซ้ำ
            await StockAuditSession.findByIdAndUpdate(session._id, { status: 'กำลังตรวจนับ' });
            await logActivity(req, 'UPDATE', 'STOCK_AUDIT', `ส่งกลับให้ตรวจใหม่ IMEI ${item.imei}`, null, item._id);
            return res.json({ success: true, message: `ส่งกลับให้ตรวจใหม่: IMEI ${item.imei} — รอบนี้เปิดให้สแกนใหม่แล้ว`, data: item });
        }

        await logActivity(req, 'UPDATE', 'STOCK_AUDIT', `ตรวจสอบ IMEI ${item.imei}: ${scan_status}`, null, item._id);
        res.json({ success: true, message: `บันทึกผล IMEI ${item.imei}: ${scan_status}`, data: item });
    } catch (error) {
        console.error('API Error POST /api/stock-audit/items/:id/review:', error);
        res.status(500).json({ success: false, message: 'เกิดข้อผิดพลาดในการบันทึกผลการตรวจสอบ' });
    }
});

// POST /api/stock-audit/sessions/:id/reopen — ตีกลับทั้งรอบให้พนักงานสาขานับใหม่
// เก็บรายการที่ "ผ่าน" / "รอตรวจสอบ" ไว้ ลบเฉพาะรายการ "ไม่ผ่าน" เพื่อให้สแกนใหม่ได้
router.post('/stock-audit/sessions/:id/reopen', async (req, res) => {
    try {
        if (!req.user.permissions || !req.user.permissions.manage_stock_audit) {
            return res.status(403).json({ success: false, message: 'ไม่มีสิทธิ์ตีกลับรอบตรวจนับสต็อก' });
        }
        const { notes } = req.body || {};
        const session = await StockAuditSession.findById(req.params.id);
        if (!session) return res.status(404).json({ success: false, message: 'ไม่พบรอบตรวจนับสต็อกที่ระบุ' });
        if (!isOwnBranchOrAdmin(req, session.branch_id)) return res.status(403).json(OTHER_BRANCH_DENIED);
        if (session.status !== 'รอการอนุมัติ' && session.status !== 'กำลังตรวจนับ') {
            return res.status(400).json({ success: false, message: `ตีกลับได้เฉพาะรอบที่ยังไม่ปิด (สถานะปัจจุบัน: ${session.status})` });
        }

        const removed = await StockAuditItem.deleteMany({ session_id: session._id, scan_status: 'ไม่ผ่าน' });
        const remaining = await StockAuditItem.countDocuments({ session_id: session._id });

        session.status = 'กำลังตรวจนับ';
        session.total_items_scanned = remaining;
        if (notes) session.notes = notes;
        await session.save();

        await logActivity(req, 'UPDATE', 'STOCK_AUDIT', `ตีกลับรอบตรวจนับให้นับใหม่ (ล้างรายการไม่ผ่าน ${removed.deletedCount || 0} รายการ)`, null, session._id);
        res.json({ success: true, message: `ตีกลับให้นับใหม่แล้ว (ล้างรายการไม่ผ่าน ${removed.deletedCount || 0} รายการ)`, data: session });
    } catch (error) {
        console.error('API Error POST /api/stock-audit/sessions/:id/reopen:', error);
        res.status(500).json({ success: false, message: 'เกิดข้อผิดพลาดในการตีกลับรอบตรวจนับ' });
    }
});

// POST /api/stock-audit/sessions/:id/close — ปิด session (พนักงานสต็อก)
router.post('/stock-audit/sessions/:id/close', async (req, res) => {
    try {
        if (!req.user.permissions || !req.user.permissions.manage_stock_audit) {
            return res.status(403).json({ success: false, message: 'ไม่มีสิทธิ์ปิดรอบตรวจนับสต็อก' });
        }
        const { notes } = req.body;
        const session = await StockAuditSession.findById(req.params.id);
        if (!session) return res.status(404).json({ success: false, message: 'ไม่พบรอบตรวจนับสต็อกที่ระบุ' });
        if (!isOwnBranchOrAdmin(req, session.branch_id)) return res.status(403).json(OTHER_BRANCH_DENIED);
        if (session.status !== 'รอการอนุมัติ' && session.status !== 'กำลังตรวจนับ') {
            return res.status(400).json({ success: false, message: `สถานะปัจจุบัน: ${session.status}` });
        }

        const recheckCount = await StockAuditItem.countDocuments({ session_id: session._id, scan_status: 'ตรวจใหม่' });
        if (recheckCount > 0) return res.status(400).json({ success: false, message: `ยังมีสินค้ารอสแกนตรวจใหม่อีก ${recheckCount} รายการ` });
        const pendingCount = await StockAuditItem.countDocuments({ session_id: session._id, scan_status: 'รอตรวจสอบ' });
        if (pendingCount > 0) return res.status(400).json({ success: false, message: `ยังมีสินค้ารอตรวจสอบอีก ${pendingCount} รายการ` });

        session.status = 'อนุมัติแล้ว';
        session.closed_by = req.user.employee_id;
        session.closed_at = new Date();
        if (notes) session.notes = notes;
        await session.save();

        const items = await StockAuditItem.find({ session_id: session._id });
        const summary = { passed: items.filter(i => i.scan_status === 'ผ่าน').length, failed: items.filter(i => i.scan_status === 'ไม่ผ่าน').length };
        await logActivity(req, 'APPROVE', 'STOCK_AUDIT', `ปิดรอบตรวจนับสต็อก (ผ่าน ${summary.passed} · ไม่ผ่าน ${summary.failed})`, null, session._id, summary);
        res.json({ success: true, message: 'ปิดรอบตรวจนับสต็อกสำเร็จ', data: session, summary });
    } catch (error) {
        console.error('API Error POST /api/stock-audit/sessions/:id/close:', error);
        res.status(500).json({ success: false, message: 'เกิดข้อผิดพลาดในการปิดรอบตรวจนับสต็อก' });
    }
});

// ==========================================
// DEPOSIT MODULE (การมัดจำสินค้า)
// ==========================================

// ใบมัดจำเป็นของสาขาไหน → คนสาขาอื่นที่ไม่มีสิทธิ์ดูทุกสาขาต้องแก้/ส่งมอบ/ยกเลิก/ยึดไม่ได้ (กฎเดียวกับ GET /deposits)
const canAccessDepositBranch = (req, deposit) => {
    const userRole = req.user.role || '';
    const perms = req.user.permissions || {};
    if (perms.filter_stock_branch || userRole === 'Administrator' || userRole === 'ผู้จัดการ') return true;
    const userBranchId = req.user.branch_id ? String(req.user.branch_id) : '';
    return !!userBranchId && String(deposit.branch_id) === userBranchId;
};
const DEPOSIT_BRANCH_DENIED = { success: false, message: 'ไม่มีสิทธิ์ดำเนินการกับใบมัดจำของสาขาอื่น' };

// GET /api/deposits — ดึงข้อมูลรายการมัดจำสินค้า
router.get('/deposits', async (req, res) => {
    try {
        // ฝ่ายบัญชี (verify_orders) ต้องอ่านรายการมัดจำได้ด้วย เพราะหน้าตรวจสอบออเดอร์มีแท็บมัดจำ
        // แต่การสร้าง/แก้/ยกเลิกใบมัดจำยังคงต้องมี manage_deposits เหมือนเดิม
        const depositPerms = req.user.permissions || {};
        if (!depositPerms.manage_deposits && !depositPerms.verify_orders) {
            return res.status(403).json({ success: false, message: 'ไม่มีสิทธิ์เข้าถึงข้อมูลมัดจำสินค้า' });
        }

        const userRole = req.user.role || '';
        const userBranchId = req.user.branch_id ? req.user.branch_id.toString() : '';
        const canFilterBranch = req.user.permissions.filter_stock_branch || userRole === 'Administrator' || userRole === 'ผู้จัดการ';

        const query = {};

        // คัดกรองตามสิทธิ์สาขา
        if (!canFilterBranch) {
            if (!userBranchId) return res.status(400).json({ success: false, message: 'ไม่พบข้อมูลสาขาของผู้ใช้งาน' });
            query.branch_id = userBranchId;
        } else {
            if (req.query.branch_id && req.query.branch_id !== 'ALL') {
                query.branch_id = req.query.branch_id;
            }
        }

        // คัดกรองตามสถานะ
        if (req.query.status && req.query.status !== 'ALL') {
            query.status = req.query.status;
        }

        // คัดกรองตามขั้นตอนย่อย (stage)
        if (req.query.stage && req.query.stage !== 'ALL') {
            query.stage = req.query.stage;
        }

        // คัดกรองตามช่วงวันที่ (วันที่ทำรายการมัดจำ)
        if (req.query.startDate && req.query.endDate) {
            const start = new Date(req.query.startDate);
            start.setHours(0, 0, 0, 0);
            const end = new Date(req.query.endDate);
            end.setHours(23, 59, 59, 999);
            query.createdAt = { $gte: start, $lte: end };
        }

        // ค้นหาตามชื่อลูกค้า หรือเบอร์โทร
        if (req.query.search) {
            const searchRegex = new RegExp(escapeRegexText(req.query.search.trim()), 'i');
            query.$or = [
                { customer_name: searchRegex },
                { customer_phone: searchRegex }
            ];
        }

        const list = await Deposit.find(query)
            .populate('branch_id', 'name')
            .populate('created_by', 'name')
            .populate('completed_by', 'name')
            .populate('cancelled_by', 'name')
            .populate('forfeited_by', 'name')
            .populate('edited_by', 'name')
            .sort({ createdAt: -1 })
            .lean();

        res.json({ success: true, data: list });
    } catch (error) {
        console.error('API Error GET /api/deposits:', error);
        res.status(500).json({ success: false, message: 'เกิดข้อผิดพลาดในการดึงข้อมูลรายการมัดจำ' });
    }
});

// GET /api/deposits/history — ประวัติการมัดจำ: ใบมัดจำแต่ละใบจบอย่างไร และใช้ในบิลขายใบไหนเท่าไร (อ่านอย่างเดียว)
//   scope=closed (ค่าเริ่มต้น: ไม่รวมใบที่ยังรอดำเนินการ) | all
//   outcome = รับเครื่อง | เปลี่ยนเป็นอุปกรณ์เสริม | ยึดมัดจำ | ยกเลิก (คืนเงิน) | รอดำเนินการ | สำเร็จ (ไม่พบบิลขาย)
//   ตัวเลข "ใช้ในบิล/ส่วนเกิน" ใช้ analyzeBill ตัวเดียวกับที่ลงยอดบัญชี (utils/accountEntries.js) ตัวเลขสองที่จึงตรงกัน
const DEPOSIT_HISTORY_LIMIT = 1000;
// เพดานจำนวนใบที่ยอมไล่อ่านต่อ 1 request — กันกรณีไม่ใส่ช่วงวันที่แล้วต้องกวาดทั้งประวัติ (ถึงเพดานจะตั้ง truncated ให้หน้าเว็บแนะนำให้เลือกช่วงวันที่)
const DEPOSIT_HISTORY_SCAN_LIMIT = 10000;
const escapeRegexText = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
router.get('/deposits/history', async (req, res) => {
    try {
        const perms = req.user.permissions || {};
        if (!perms.manage_deposits && !perms.verify_orders) {
            return res.status(403).json({ success: false, message: 'ไม่มีสิทธิ์เข้าถึงข้อมูลมัดจำสินค้า' });
        }

        const userRole = req.user.role || '';
        const userBranchId = req.user.branch_id ? req.user.branch_id.toString() : '';
        const canFilterBranch = perms.filter_stock_branch || userRole === 'Administrator' || userRole === 'ผู้จัดการ';

        const query = {};
        if (!canFilterBranch) {
            if (!userBranchId) return res.status(400).json({ success: false, message: 'ไม่พบข้อมูลสาขาของผู้ใช้งาน' });
            query.branch_id = userBranchId;
        } else if (req.query.branch_id && req.query.branch_id !== 'ALL') {
            query.branch_id = req.query.branch_id;
        }

        if (req.query.scope !== 'all') query.status = { $ne: 'รอดำเนินการ' };

        // กรองผลลัพธ์ที่ฐานข้อมูลก่อนตัดจำนวนแถว ไม่งั้นแถวของผลลัพธ์ที่เลือกอาจถูกตัดทิ้งไปกับแถวอื่น แล้วยอดสรุปไม่ครบ
        // outcome แต่ละแบบผูกกับสถานะใบมัดจำ (รับเครื่อง/อุปกรณ์เสริม/ไม่พบบิล = สำเร็จ) ส่วนผลลัพธ์ย่อยของ "สำเร็จ" ยังกรองต่อหลังจับคู่บิล
        const OUTCOME_STATUS = {
            'รอดำเนินการ': 'รอดำเนินการ',
            'ยึดมัดจำ': 'ยึดมัดจำ',
            'ยกเลิก (คืนเงิน)': 'ยกเลิก',
            'ยกเลิก (ไม่คืนเงิน)': 'ยกเลิก',
            'รับเครื่อง': 'สำเร็จ',
            'เปลี่ยนเป็นอุปกรณ์เสริม': 'สำเร็จ',
            'สำเร็จ (ไม่พบบิลขาย)': 'สำเร็จ'
        };
        const wantedOutcome = String(req.query.outcome || '').trim();
        if (OUTCOME_STATUS[wantedOutcome]) {
            if (query.status && query.status.$ne === OUTCOME_STATUS[wantedOutcome]) {
                query.status = { $in: [] }; // เลือก "รอดำเนินการ" แต่ scope ไม่รวมรอดำเนินการ = ไม่มีแถว
            } else {
                query.status = OUTCOME_STATUS[wantedOutcome];
            }
        }

        // ช่วงวันที่ = วันที่รับมัดจำ (เหมือนหน้า "การมัดจำ")
        if (req.query.startDate || req.query.endDate) {
            query.createdAt = {};
            if (req.query.startDate) query.createdAt.$gte = new Date(req.query.startDate + 'T00:00:00');
            if (req.query.endDate) query.createdAt.$lte = new Date(req.query.endDate + 'T23:59:59.999');
        }

        const search = String(req.query.search || '').trim();
        if (search) {
            const rx = new RegExp(escapeRegexText(search), 'i');
            query.$or = [{ customer_name: rx }, { customer_phone: rx }, { deposit_number: rx }, { bill_number: rx }];
        }

        const outcomeFilter = String(req.query.outcome || '').trim();
        const HISTORY_CHUNK = 500;

        // จับคู่บิลและสรุปผลลัพธ์ของใบมัดจำชุดหนึ่ง (ทำทีละก้อนเพื่อไม่ให้ query บิล/บริบทใหญ่เกินไป)
        const buildRows = async (deposits) => {
            // บิลขายที่ใช้มัดจำ: ผูกด้วย applied_deposit_id (ขายผ่านหน้าขาย) หรือเลขที่บิล (ส่งมอบจากหน้ามัดจำ)
            const depIds = deposits.map(d => d._id);
            const billNos = deposits.map(d => d.bill_number).filter(Boolean);
            const txns = (depIds.length || billNos.length)
                ? await Transaction.find({ $or: [{ applied_deposit_id: { $in: depIds } }, { receipt_number: { $in: billNos } }] }).lean()
                : [];
            const ctx = txns.length ? await loadTransactionContext(txns) : null;
            const txnByDeposit = new Map();
            const txnByReceipt = new Map(txns.map(t => [t.receipt_number, t]));
            txns.forEach(t => { if (t.applied_deposit_id) txnByDeposit.set(String(t.applied_deposit_id), t); });

            const rows = deposits.map(d => {
                const txn = txnByDeposit.get(String(d._id)) || (d.bill_number ? txnByReceipt.get(d.bill_number) : null) || null;
                const amount = Number(d.deposit_amount) || 0;
                let outcome;
                let appliedAmount = 0;
                let excessAmount = 0;
                let billCancelled = false;
                let billNumber = d.bill_number || '';

                if (d.status === 'รอดำเนินการ') outcome = 'รอดำเนินการ';
                else if (d.status === 'ยึดมัดจำ') outcome = 'ยึดมัดจำ';
                else if (d.status === 'ยกเลิก') outcome = d.cancel_refund === false ? 'ยกเลิก (ไม่คืนเงิน)' : 'ยกเลิก (คืนเงิน)';
                else if (!txn) outcome = 'สำเร็จ (ไม่พบบิลขาย)';
                else {
                    billNumber = txn.receipt_number;
                    const a = analyzeBill(txn, ctx);
                    outcome = a.devices.length > 0 ? 'รับเครื่อง' : 'เปลี่ยนเป็นอุปกรณ์เสริม';
                    billCancelled = txn.status === 'ยกเลิกแล้ว';
                    if (!billCancelled) {
                        // ขายผ่านหน้าขาย: ส่วนที่ใช้/ส่วนเกินคิดจากบิล · ส่งมอบจากหน้ามัดจำ: ใช้เต็มจำนวน
                        appliedAmount = txn.applied_deposit_id ? a.posApplied : amount;
                        excessAmount = txn.applied_deposit_id ? a.excess : 0;
                    }
                }

                const closedBy = d.status === 'สำเร็จ' ? d.completed_by : d.status === 'ยกเลิก' ? d.cancelled_by : d.status === 'ยึดมัดจำ' ? d.forfeited_by : null;
                const closedAt = d.status === 'สำเร็จ' ? d.completed_at : d.status === 'ยกเลิก' ? d.cancelled_at : d.status === 'ยึดมัดจำ' ? d.forfeited_at : null;
                return {
                    _id: d._id,
                    deposit_number: d.deposit_number,
                    created_at: d.createdAt,
                    customer_name: d.customer_name,
                    customer_phone: d.customer_phone,
                    product_name: d.product_name,
                    product_price: d.product_price,
                    deposit_amount: amount,
                    payment_method: d.payment_method,
                    appointment_date: d.appointment_date || null,
                    status: d.status,
                    outcome,
                    closed_at: closedAt || null,
                    closed_by_name: closedBy && closedBy.name ? closedBy.name : '',
                    reason: d.status === 'ยกเลิก' ? (d.cancel_reason || '') : d.status === 'ยึดมัดจำ' ? (d.forfeit_reason || '') : '',
                    bill_number: billNumber,
                    bill_cancelled: billCancelled,
                    applied_amount: appliedAmount,
                    excess_amount: excessAmount,
                    forfeited_amount: (d.status === 'ยึดมัดจำ' || (d.status === 'ยกเลิก' && d.cancel_refund === false)) ? amount : 0,
                    refunded_amount: (d.status === 'ยกเลิก' && d.cancel_refund !== false) ? amount : 0,
                    branch_name: d.branch_id && d.branch_id.name ? d.branch_id.name : '',
                    created_by_name: d.created_by && d.created_by.name ? d.created_by.name : ''
                };
            });
            return rows;
        };

        // อ่านทุกใบที่ตรงเงื่อนไขเป็นก้อนๆ: ยอดสรุปนับจากทุกแถวที่ผ่านตัวกรอง ส่วนแถวที่ส่งกลับตัดที่ DEPOSIT_HISTORY_LIMIT
        // (ตัวกรองผลลัพธ์ย่อย เช่น รับเครื่อง/อุปกรณ์เสริม กรองหลังจับคู่บิล จึงต้องผ่านทุกก้อนก่อนสรุป)
        const data = [];
        const totals = { count: 0, received: 0, applied: 0, excess: 0, forfeited: 0, refunded: 0 };
        let truncated = false;
        for (let skip = 0; ; skip += HISTORY_CHUNK) {
            if (skip >= DEPOSIT_HISTORY_SCAN_LIMIT) { truncated = true; break; }
            const deposits = await Deposit.find(query)
                .populate('branch_id', 'name')
                .populate('created_by', 'name')
                .populate('completed_by', 'name')
                .populate('cancelled_by', 'name')
                .populate('forfeited_by', 'name')
                .sort({ createdAt: -1, _id: -1 })
                .skip(skip)
                .limit(HISTORY_CHUNK)
                .lean();
            if (!deposits.length) break;
            const rows = await buildRows(deposits);
            for (const r of rows) {
                if (outcomeFilter && outcomeFilter !== 'ALL' && r.outcome !== outcomeFilter) continue;
                totals.count += 1;
                totals.received += Number(r.deposit_amount) || 0;
                totals.applied += Number(r.applied_amount) || 0;
                totals.excess += Number(r.excess_amount) || 0;
                totals.forfeited += Number(r.forfeited_amount) || 0;
                totals.refunded += Number(r.refunded_amount) || 0;
                if (data.length < DEPOSIT_HISTORY_LIMIT) data.push(r);
                else truncated = true;
            }
            if (deposits.length < HISTORY_CHUNK) break;
        }
        const round2 = (n) => Math.round(n * 100) / 100;

        res.json({
            success: true,
            data,
            truncated,
            summary: {
                count: totals.count,
                received: round2(totals.received),
                applied: round2(totals.applied),
                excess: round2(totals.excess),
                forfeited: round2(totals.forfeited),
                refunded: round2(totals.refunded)
            }
        });
    } catch (error) {
        console.error('API Error GET /api/deposits/history:', error);
        res.status(500).json({ success: false, message: 'เกิดข้อผิดพลาดในการดึงประวัติการมัดจำ' });
    }
});

// POST /api/deposits — บันทึกใบจองมัดจำใหม่
// ยอดเงินของใบมัดจำ: ราคาสินค้าและยอดมัดจำต้องมากกว่า 0 ยอดเงินสด/โอนต้องไม่ติดลบ (ตรวจเฉพาะช่องที่ส่งมา)
const depositAmountError = (data) => {
    const rules = [['product_price', 'ราคาสินค้า', true], ['deposit_amount', 'ยอดมัดจำ', true], ['cash_amount', 'ยอดเงินสด', false], ['transfer_amount', 'ยอดเงินโอน', false]];
    for (const [key, label, positive] of rules) {
        const raw = data[key];
        if (raw === undefined || raw === null || raw === '') continue;
        const n = Number(raw);
        if (!Number.isFinite(n) || n < 0 || (positive && n === 0)) return `${label}ต้องเป็นตัวเลข${positive ? 'มากกว่า 0' : 'ไม่ติดลบ'}`;
        if (n > MAX_MONEY) return `${label}ต้องไม่เกิน ${MAX_MONEY.toLocaleString('th-TH')} บาท`;
    }
    // ข้อความยาวเกินจริง
    const lens = [['customer_name', 'ชื่อลูกค้า', 200], ['customer_phone', 'เบอร์โทร', 20], ['product_name', 'ชื่อสินค้า', 200], ['notes', 'หมายเหตุ', 1000]];
    for (const [key, label, max] of lens) {
        if (data[key] !== undefined && data[key] !== null && String(data[key]).length > max) return `${label}ยาวเกิน ${max} ตัวอักษร`;
    }
    const price = Number(data.product_price), dep = Number(data.deposit_amount);
    if (Number.isFinite(price) && Number.isFinite(dep) && dep > price) return 'ยอดมัดจำต้องไม่มากกว่าราคาสินค้า';
    // ถ้าระบุยอดเงินสด/โอนมา ผลรวมต้องเท่ายอดมัดจำ
    const cash = Number(data.cash_amount) || 0, tr = Number(data.transfer_amount) || 0;
    if ((cash > 0 || tr > 0) && Number.isFinite(dep) && Math.abs(cash + tr - dep) > 0.01) return 'ยอดเงินสด + เงินโอน ต้องเท่ากับยอดมัดจำ';
    return '';
};

// IMEI ที่นำมามัดจำต้องเป็นเครื่องที่ยังอยู่ในสต็อกจริง — เครื่องที่ขายไปแล้วจะถูกดึง IMEI ออกจาก stock_balances[].imeis ตอนขาย
// (ยกเลิกบิลแล้ว IMEI กลับเข้าสต็อก จึงจองได้อีกครั้ง) · ว่าง = จองล่วงหน้า/รอสินค้า ไม่ตรวจ
// คืนข้อความผิดพลาด หรือ '' ถ้าผ่าน
const depositImeiError = async (imei) => {
    const code = String(imei || '').trim();
    if (!code) return '';
    const inStock = await Product.exists({ 'stock_balances.imeis': code });
    if (inStock) return '';
    const sold = await Transaction.findOne({ status: { $ne: 'ยกเลิกแล้ว' }, 'items.imei_sold': code }).select('receipt_number').lean();
    if (sold) return `IMEI ${code} ถูกขายไปแล้ว${sold.receipt_number ? ` (บิล ${sold.receipt_number})` : ''} จึงมัดจำไม่ได้`;
    return `ไม่พบ IMEI ${code} ในสต็อก จึงมัดจำไม่ได้ (ถ้าเป็นการจองล่วงหน้าให้เว้นช่อง IMEI ว่างไว้)`;
};

// GET /api/deposits/imei-lookup?imei=... — หน้ามัดจำใช้เติมข้อมูลสินค้าอัตโนมัติเมื่อกรอก IMEI
// ถามเซิร์ฟเวอร์ตรงๆ แทนการค้นจากรายการสินค้าที่หน้าเว็บโหลดค้างไว้ (หน้านี้อาจยังไม่ได้โหลด หรือโหลดไว้ก่อนรับเครื่องเข้า)
// ตรงตัวเท่านั้น · คืนเฉพาะข้อมูลที่ฟอร์มต้องใช้ ไม่คืนต้นทุน
router.get('/deposits/imei-lookup', async (req, res) => {
    try {
        if (!req.user.permissions || !req.user.permissions.manage_deposits) {
            return res.status(403).json({ success: false, message: 'ไม่มีสิทธิ์ในการจองมัดจำสินค้า' });
        }
        const imei = String(req.query.imei || '').trim();
        if (!imei) return res.status(400).json({ success: false, message: 'กรุณาระบุ IMEI' });

        const p = await Product.findOne({ 'stock_balances.imeis': imei })
            .select('name selling_price color_id capacity_id stock_balances').lean();
        if (!p) return res.json({ success: true, found: false });

        const { maps } = await mdCache.get();
        const myBranch = req.user.branch_id ? String(req.user.branch_id) : '';
        const bal = (p.stock_balances || []).find(b => Array.isArray(b.imeis) && b.imeis.includes(imei));
        const branchId = bal && bal.branch_id ? String(bal.branch_id) : '';
        const color = p.color_id ? maps.productColors.get(String(p.color_id)) : null;
        const capacity = p.capacity_id ? maps.productCapacities.get(String(p.capacity_id)) : null;
        const branch = branchId ? maps.branches.get(branchId) : null;
        res.json({
            success: true,
            found: true,
            data: {
                product_id: p._id,
                name: p.name,
                color_name: color ? color.name : '',
                capacity_name: capacity ? capacity.name : '',
                price: Number(p.selling_price) || 0,
                branch_name: branch ? branch.name : '',
                in_my_branch: !!branchId && branchId === myBranch
            }
        });
    } catch (error) {
        console.error('API Error GET /api/deposits/imei-lookup:', error);
        res.status(500).json({ success: false, message: 'ค้นหา IMEI ไม่สำเร็จ' });
    }
});

router.post('/deposits', async (req, res) => {
    try {
        if (!req.user.permissions || !req.user.permissions.manage_deposits) {
            return res.status(403).json({ success: false, message: 'ไม่มีสิทธิ์ในการจองมัดจำสินค้า' });
        }

        const {
            customer_name, customer_phone, product_id, product_name, product_price,
            deposit_amount, appointment_date, imei, payment_method, cash_amount,
            transfer_amount, stage, notes
        } = req.body;

        // product_id ไม่บังคับ: จองสินค้าที่ยังไม่มีในระบบได้ (ใช้ชื่อสินค้าที่พิมพ์มาแทน)
        if (!customer_name || !customer_phone || !product_name || !product_price || !deposit_amount || !payment_method) {
            return res.status(400).json({ success: false, message: 'กรุณากรอกข้อมูลที่จำเป็นให้ครบถ้วน' });
        }
        if (product_id && !mongoose.Types.ObjectId.isValid(product_id)) {
            return res.status(400).json({ success: false, message: 'รหัสสินค้าไม่ถูกต้อง' });
        }
        const amountError = depositAmountError(req.body);
        if (amountError) return res.status(400).json({ success: false, message: amountError });
        const imeiError = await depositImeiError(imei);
        if (imeiError) return res.status(400).json({ success: false, message: imeiError });

        const userBranchId = req.user.branch_id ? req.user.branch_id.toString() : '';
        if (!userBranchId) return res.status(400).json({ success: false, message: 'ไม่พบข้อมูลสาขาของผู้ใช้' });

        // สร้างเลขที่ใบจองอัตโนมัติ: DEP-YYYYMMDD-XXXX
        const now = new Date();
        const dateStr = now.getFullYear() +
            String(now.getMonth() + 1).padStart(2, '0') +
            String(now.getDate()).padStart(2, '0');
        const todayStart = new Date(now); todayStart.setHours(0, 0, 0, 0);
        const todayEnd = new Date(now); todayEnd.setHours(23, 59, 59, 999);
        const deposit_number = await nextDocNo(Deposit, 'deposit_number', `DEP-${dateStr}-`);

        const remaining_amount = Math.max(0, Number(product_price) - Number(deposit_amount));

        const deposit = new Deposit({
            deposit_number,
            branch_id: userBranchId,
            customer_name,
            customer_phone,
            product_id: product_id || null,
            product_name,
            product_price: Number(product_price),
            deposit_amount: Number(deposit_amount),
            remaining_amount,
            appointment_date: appointment_date ? new Date(appointment_date) : null,
            imei: (imei || '').trim(),
            payment_method,
            cash_amount: Number(cash_amount) || 0,
            transfer_amount: Number(transfer_amount) || 0,
            stage: stage || 'รอลูกค้ารับเครื่อง',
            created_by: req.user.employee_id,
            notes: notes || ''
        });

        const saved = await deposit.save();
        queueAcctRefresh('deposit', saved._id);

        // บันทึกเงินมัดจำลงในตารางเงินบัญชีหมุนเวียน (CashMovement)
        if (Number(deposit_amount) > 0) {
            const txn_id = await nextDocNo(CashMovement, 'transaction_id', `TXN-${dateStr}-`);

            const cashMove = new CashMovement({
                transaction_id: txn_id,
                type: 'รายรับ',
                category: 'อื่นๆ',
                amount: Number(deposit_amount),
                reference_id: saved._id,
                recorded_by: req.user.employee_id,
                created_at: new Date()
            });
            await cashMove.save();
        }

        await logActivity(req, 'CREATE', 'DEPOSIT', `สร้างใบมัดจำสินค้าใหม่ เลขที่ ${deposit_number} ยอดมัดจำ ฿${deposit_amount}`, deposit_number, saved._id);

        res.status(201).json({ success: true, message: 'บันทึกใบมัดจำสินค้าสำเร็จ', data: saved });
    } catch (error) {
        console.error('API Error POST /api/deposits:', error);
        res.status(500).json({ success: false, message: 'เกิดข้อผิดพลาดในการสร้างใบมัดจำสินค้า' });
    }
});

// PUT /api/deposits/:id — แก้ไขข้อมูลใบจองมัดจำ
router.put('/deposits/:id', async (req, res) => {
    try {
        if (!req.user.permissions || !req.user.permissions.manage_deposits) {
            return res.status(403).json({ success: false, message: 'ไม่มีสิทธิ์ในการแก้ไขใบมัดจำ' });
        }

        const {
            customer_name, customer_phone, product_id, product_name, product_price,
            deposit_amount, appointment_date, imei, payment_method, cash_amount,
            transfer_amount, stage, notes
        } = req.body;

        const deposit = await Deposit.findById(req.params.id);
        if (!deposit) return res.status(404).json({ success: false, message: 'ไม่พบรายการมัดจำที่ระบุ' });
        if (!canAccessDepositBranch(req, deposit)) return res.status(403).json(DEPOSIT_BRANCH_DENIED);
        if (deposit.status !== 'รอดำเนินการ') {
            return res.status(400).json({ success: false, message: 'ไม่สามารถแก้ไขใบมัดจำที่เสร็จสมบูรณ์หรือยกเลิกแล้วได้' });
        }

        const amountError = depositAmountError(req.body);
        if (amountError) return res.status(400).json({ success: false, message: amountError });
        // ตรวจเฉพาะตอนเปลี่ยน IMEI — ใบเดิมที่บันทึกไว้แล้วแก้ข้อมูลอื่นได้ตามปกติ
        if (imei !== undefined && String(imei || '').trim() !== (deposit.imei || '')) {
            const imeiError = await depositImeiError(imei);
            if (imeiError) return res.status(400).json({ success: false, message: imeiError });
        }

        if (customer_name) deposit.customer_name = customer_name;
        if (customer_phone) deposit.customer_phone = customer_phone;
        // product_id ส่งมาเป็น null/ว่าง = เปลี่ยนเป็นสินค้าที่ยังไม่มีในระบบ ต้องล้างค่าเดิม ไม่งั้นตอนส่งมอบจะตัดสต็อกสินค้าเดิม
        if (product_id !== undefined) {
            if (!product_id) {
                deposit.product_id = null;
            } else if (mongoose.Types.ObjectId.isValid(product_id)) {
                deposit.product_id = product_id;
            } else {
                return res.status(400).json({ success: false, message: 'รหัสสินค้าไม่ถูกต้อง' });
            }
        }
        if (product_name) deposit.product_name = product_name;
        if (product_price !== undefined) deposit.product_price = Number(product_price);
        // เก็บค่าก่อนแก้ไว้เทียบ เพื่อบันทึกว่าแก้อะไรจากอะไรเป็นอะไร (แสดงในหน้ารายการ)
        const beforeEdit = {
            customer_name: deposit.customer_name, customer_phone: deposit.customer_phone,
            product_name: deposit.product_name, product_price: deposit.product_price,
            deposit_amount: deposit.deposit_amount, imei: deposit.imei || '',
            payment_method: deposit.payment_method,
            appointment_date: deposit.appointment_date ? new Date(deposit.appointment_date).toDateString() : '',
            stage: deposit.stage, notes: deposit.notes || ''
        };
        const oldDepositAmount = Number(deposit.deposit_amount) || 0;
        if (deposit_amount !== undefined) deposit.deposit_amount = Number(deposit_amount);
        if (appointment_date !== undefined) deposit.appointment_date = appointment_date ? new Date(appointment_date) : null;
        if (imei !== undefined) deposit.imei = (imei || '').trim();
        if (payment_method) deposit.payment_method = payment_method;
        if (cash_amount !== undefined) deposit.cash_amount = Number(cash_amount) || 0;
        if (transfer_amount !== undefined) deposit.transfer_amount = Number(transfer_amount) || 0;
        if (stage) deposit.stage = stage;
        if (notes !== undefined) deposit.notes = notes;

        // คืนค่าค้างชำระใหม่
        deposit.remaining_amount = Math.max(0, deposit.product_price - deposit.deposit_amount);

        // สรุปสิ่งที่เปลี่ยน — ไม่มีอะไรเปลี่ยนจริงก็ไม่ติดป้าย "แก้ไข"
        {
            const money = (n) => `฿${(Number(n) || 0).toLocaleString('th-TH')}`;
            const text = (v) => (v === undefined || v === null || String(v).trim() === '') ? '-' : String(v);
            const dateText = (d) => d ? new Date(d).toLocaleDateString('th-TH') : 'ไม่ระบุ';
            const changes = [];
            const same = (key) => beforeEdit[key];
            if (same('customer_name') !== deposit.customer_name) changes.push({ label: 'ชื่อลูกค้า', from: text(beforeEdit.customer_name), to: text(deposit.customer_name) });
            if (same('customer_phone') !== deposit.customer_phone) changes.push({ label: 'เบอร์โทร', from: text(beforeEdit.customer_phone), to: text(deposit.customer_phone) });
            if (same('product_name') !== deposit.product_name) changes.push({ label: 'สินค้า', from: text(beforeEdit.product_name), to: text(deposit.product_name) });
            if (Number(same('product_price')) !== Number(deposit.product_price)) changes.push({ label: 'ราคาเต็ม', from: money(beforeEdit.product_price), to: money(deposit.product_price) });
            if (Number(same('deposit_amount')) !== Number(deposit.deposit_amount)) changes.push({ label: 'ยอดมัดจำ', from: money(beforeEdit.deposit_amount), to: money(deposit.deposit_amount) });
            if (same('imei') !== (deposit.imei || '')) changes.push({ label: 'IMEI', from: text(beforeEdit.imei), to: text(deposit.imei) });
            if (same('payment_method') !== deposit.payment_method) changes.push({ label: 'วิธีชำระมัดจำ', from: text(beforeEdit.payment_method), to: text(deposit.payment_method) });
            if (same('appointment_date') !== (deposit.appointment_date ? new Date(deposit.appointment_date).toDateString() : '')) {
                changes.push({ label: 'วันนัดรับเครื่อง', from: beforeEdit.appointment_date ? dateText(beforeEdit.appointment_date) : 'ไม่ระบุ', to: dateText(deposit.appointment_date) });
            }
            if (same('stage') !== deposit.stage) changes.push({ label: 'ขั้นตอน', from: text(beforeEdit.stage), to: text(deposit.stage) });
            if (same('notes') !== (deposit.notes || '')) changes.push({ label: 'หมายเหตุ', from: text(beforeEdit.notes), to: text(deposit.notes) });
            if (changes.length) {
                deposit.edited_by = req.user.employee_id;
                deposit.edited_at = new Date();
                deposit.edit_count = (Number(deposit.edit_count) || 0) + 1;
                deposit.last_edit = { changes };
            }
        }

        // เขียนเฉพาะฟิลด์ที่แก้ และเฉพาะตอนใบยังรอดำเนินการ — ถ้าระหว่างนี้ใบถูกใช้/ยกเลิก/ยึดไปแล้วจะไม่ไปทับ
        await deposit.validate(); // ตรวจทั้งเอกสารเหมือน save() เดิม (update validator ตรวจเฉพาะฟิลด์ที่อยู่ใน $set)
        const $set = {};
        const depPaths = deposit.modifiedPaths();
        depPaths.filter(p => !depPaths.some(q => q.startsWith(p + '.'))).forEach(p => { $set[p] = deposit.get(p); });
        const updated = await Deposit.findOneAndUpdate(
            { _id: deposit._id, status: 'รอดำเนินการ' },
            { $set },
            { new: true, runValidators: true }
        );
        if (!updated) {
            return res.status(409).json({ success: false, message: 'ใบมัดจำนี้ถูกดำเนินการหรือเปลี่ยนสถานะไปแล้ว แก้ไขไม่ได้ กรุณารีเฟรชหน้าจอ' });
        }
        // ยอดมัดจำเปลี่ยน = แก้รายการเงินรับของใบนี้ให้ตรง ไม่งั้นรายงานเงินหมุนเวียนยังเป็นยอดเดิม
        const newDepositAmount = Number(updated.deposit_amount) || 0;
        if (Math.abs(newDepositAmount - oldDepositAmount) > 0.001) {
            await CashMovement.updateOne({ reference_id: updated._id, type: 'รายรับ' }, { $set: { amount: newDepositAmount } });
        }
        queueAcctRefresh('deposit', updated._id);
        await logActivity(req, 'UPDATE', 'DEPOSIT', `แก้ไขใบมัดจำสินค้า เลขที่ ${deposit.deposit_number}${Math.abs(newDepositAmount - oldDepositAmount) > 0.001 ? ` (ยอดมัดจำ ฿${oldDepositAmount.toLocaleString('th-TH')} → ฿${newDepositAmount.toLocaleString('th-TH')})` : ''}`, deposit.deposit_number, updated._id);

        res.json({ success: true, message: 'แก้ไขข้อมูลสำเร็จ', data: updated });
    } catch (error) {
        console.error('API Error PUT /api/deposits/:id:', error);
        res.status(500).json({ success: false, message: 'เกิดข้อผิดพลาดในการแก้ไขใบมัดจำ' });
    }
});

// PUT /api/deposits/:id/complete — ส่งมอบสินค้าและตัดสต็อกเปลี่ยนเป็นบิล POS
router.put('/deposits/:id/complete', async (req, res) => {
    try {
        if (!req.user.permissions || !req.user.permissions.manage_deposits) {
            return res.status(403).json({ success: false, message: 'ไม่มีสิทธิ์ดำเนินการส่งมอบสินค้า' });
        }
        const { final_payment_method, final_cash_amount, final_transfer_amount, imei } = req.body;

        const deposit = await Deposit.findById(req.params.id);
        if (!deposit) return res.status(404).json({ success: false, message: 'ไม่พบรายการมัดจำที่ระบุ' });
        if (!canAccessDepositBranch(req, deposit)) return res.status(403).json(DEPOSIT_BRANCH_DENIED);
        if (deposit.status !== 'รอดำเนินการ') {
            return res.status(400).json({ success: false, message: `รายการนี้อยู่ในสถานะ ${deposit.status} แล้ว` });
        }

        const selectedImei = (imei || deposit.imei || '').trim();

        // ใบที่จองสินค้าที่ยังไม่มีในระบบ: ไม่มีสินค้าให้ตัดสต็อก ส่งมอบจากหน้านี้ไม่ได้ — ให้ไปขายที่หน้าขายแล้วหักมัดจำ
        if (!deposit.product_id) {
            return res.status(400).json({ success: false, message: 'ใบนี้จองสินค้าที่ยังไม่มีในระบบ ส่งมอบจากหน้านี้ไม่ได้ ให้นำสินค้าเข้าระบบก่อน แล้วกด "ไปหน้าขายพร้อมใส่มัดจำ" เพื่อขายและหักมัดจำ' });
        }

        // 1. ดึงข้อมูลสินค้า (ตรวจสอบว่าสินค้ายังคงมีอยู่ในระบบ)
        let product = await Product.findById(deposit.product_id);
        if (!product) return res.status(404).json({ success: false, message: 'ไม่พบสินค้าในระบบ' });

        // 1.1 ตรวจสต็อกสาขาก่อนสร้างบิล (ตัดจริงก่อนบันทึกบิล) — สต็อกเครื่องเก็บแยกเอกสารตาม IMEI
        // IMEI ที่เลือกอาจอยู่ในเอกสารสินค้าอื่นที่ไม่ใช่เอกสารที่ใบมัดจำจองไว้ → ค้นจาก IMEI ในสาขานี้แทน
        const depBranchKey = String(deposit.branch_id);
        const findBal = (p) => (p.stock_balances || []).find(b => b.branch_id && String(b.branch_id) === depBranchKey);
        if (selectedImei) {
            const inThisDoc = findBal(product) && (findBal(product).imeis || []).includes(selectedImei);
            if (!inThisDoc) {
                const byImei = await Product.findOne({ stock_balances: { $elemMatch: { branch_id: deposit.branch_id, imeis: selectedImei } } });
                if (byImei) product = byImei;
            }
        }
        const stockBal = findBal(product);
        if (!stockBal) {
            return res.status(400).json({ success: false, message: `สินค้า ${deposit.product_name} ไม่มีอยู่ในคลังของสาขานี้` });
        }
        const trackedByImei = Array.isArray(stockBal.imeis) && stockBal.imeis.length > 0;
        if (trackedByImei) {
            if (!selectedImei) return res.status(400).json({ success: false, message: 'สินค้านี้ต้องระบุ IMEI ที่ส่งมอบ' });
            if (!stockBal.imeis.includes(selectedImei)) {
                return res.status(400).json({ success: false, message: `ไม่พบ IMEI: ${selectedImei} ในคลังสาขานี้` });
            }
        } else if ((Number(stockBal.quantity) || 0) < 1) {
            return res.status(400).json({ success: false, message: `สินค้า ${deposit.product_name} ในสาขานี้หมดสต็อก` });
        }

        // 2. สร้างใบเสร็จ Transaction (POS)
        const now = new Date();
        const dateStr = now.toISOString().slice(0, 10).replace(/-/g, '');
        const randomStr = Math.random().toString(36).substring(2, 7).toUpperCase();
        const receipt_number = `INV-${dateStr}-${randomStr}`;

        const period = '1 เดือน'; // ค่าตั้งต้นระยะประกัน
        const expiry = new Date(now);
        expiry.setMonth(expiry.getMonth() + 1);

        // จองใบมัดจำแบบ atomic ก่อนแตะสต็อก: ถ้าระหว่างนี้มีคนกดยึด/ยกเลิก/ใช้ใบนี้ไปแล้ว จะจองไม่ได้และหยุดทันที
        const soldImei = trackedByImei ? selectedImei : '';
        const claimedDeposit = await Deposit.findOneAndUpdate(
            { _id: deposit._id, status: 'รอดำเนินการ' },
            { $set: { status: 'สำเร็จ', bill_number: receipt_number, imei: selectedImei, completed_by: req.user.employee_id, completed_at: now } },
            { new: true }
        );
        if (!claimedDeposit) {
            return res.status(409).json({ success: false, message: 'รายการนี้ถูกดำเนินการหรือเปลี่ยนสถานะไปแล้ว กรุณารีเฟรชหน้าจอ' });
        }
        const releaseClaim = () => Deposit.updateOne(
            { _id: deposit._id, status: 'สำเร็จ', bill_number: receipt_number },
            { $set: { status: 'รอดำเนินการ' }, $unset: { bill_number: '', completed_by: '', completed_at: '' } }
        ).catch(err => console.error('[Deposit] คืนสถานะใบมัดจำไม่สำเร็จ:', err));

        // ตัดสต็อกสาขาแบบ atomic (ก่อนบันทึกบิล เหมือนหน้าขาย) · บันทึกบิลไม่สำเร็จ = คืนสต็อกและสถานะใบมัดจำ แล้วค่อยแจ้งข้อผิดพลาด
        const stockOpts = soldImei ? { imei: soldImei } : { quantity: 1 };
        if (!(await deductBranchStock(product._id, deposit.branch_id, stockOpts))) {
            await releaseClaim();
            return res.status(409).json({ success: false, message: 'สต็อกเพิ่งมีการเปลี่ยนแปลง (IMEI/จำนวนถูกตัดไปแล้ว) กรุณาตรวจสอบแล้วลองใหม่' });
        }

        const depositUnitDoc = product.unit_id ? (await mdCache.get()).maps.productUnits.get(String(product.unit_id)) : null;
        const depositUnitName = depositUnitDoc ? depositUnitDoc.name : '';
        const transaction = new Transaction({
            receipt_number,
            branch_id: deposit.branch_id,
            employee_id: req.user.employee_id,
            items: [{
                product_id: product._id,
                product_name: deposit.product_name,
                imei_sold: selectedImei,
                stock_mode: soldImei ? 'imei' : 'qty', // ตัดแบบเดียวกับ stockOpts ด้านบน — ยกเลิกบิลจะคืนตามนี้
                quantity: 1,
                price: deposit.product_price,
                cost_price: Number(product.cost_price) || 0, // ราคาทุน ณ วันขาย (ต้นทุนขายในบัญชี)
                warranty_period: period,
                warranty_expiry: expiry,
                is_gift: false,
                is_device: depositUnitName === 'เครื่อง' // เป็นเครื่องไหม ณ วันขาย
            }],
            total_amount: deposit.product_price,
            payment_type: 'ซื้อสด',
            payment_method: final_payment_method || deposit.payment_method,
            down_payment: 0,
            cash_amount: (Number(deposit.cash_amount) || 0) + (Number(final_cash_amount) || 0),
            transfer_amount: (Number(deposit.transfer_amount) || 0) + (Number(final_transfer_amount) || 0),
            status: 'เสร็จสิ้น'
        });

        let savedTransaction;
        try {
            savedTransaction = await transaction.save();
        } catch (saveErr) {
            await restoreBranchStock(product._id, deposit.branch_id, stockOpts).catch(err => console.error('[Deposit] คืนสต็อกไม่สำเร็จ:', err));
            await releaseClaim();
            throw saveErr;
        }
        // ขั้นตอนหลังบิลบันทึกแล้ว (movement + เงินรับ): ถ้าพังต้องถอยทั้งชุด — ลบบิลกับรายการที่เพิ่งสร้าง คืนสต็อก คืนสถานะใบมัดจำ
        // ไม่งั้นใบมัดจำเป็น "สำเร็จ" ค้างโดยเงินส่วนต่างไม่ถูกบันทึก และกดซ้ำก็ได้ 409
        try {
            await createMovementsForItem({
                productId: product._id,
                action: 'ขายออก',
                fromBranch: deposit.branch_id,
                toBranch: null,
                referenceNo: receipt_number,
                createdBy: req.user.employee_id,
                transitHours: 0,
                imeis: soldImei ? [soldImei] : [],
                quantity: 1
            });

            // 3. บันทึก CashMovement เฉพาะเงินที่จ่ายเพิ่มวันนี้ (ส่วนต่างค้างชำระ)
            const diffAmount = (Number(final_cash_amount) || 0) + (Number(final_transfer_amount) || 0);
            if (diffAmount > 0) {
                const todayStart = new Date(now); todayStart.setHours(0, 0, 0, 0);
                const todayEnd = new Date(now); todayEnd.setHours(23, 59, 59, 999);
                const txnDateStr = now.getFullYear() + String(now.getMonth() + 1).padStart(2, '0') + String(now.getDate()).padStart(2, '0');
                const txn_id = await nextDocNo(CashMovement, 'transaction_id', `TXN-${txnDateStr}-`);

                const cashMove = new CashMovement({
                    transaction_id: txn_id,
                    type: 'รายรับ',
                    category: 'ขายสินค้า',
                    amount: diffAmount,
                    reference_id: savedTransaction._id,
                    recorded_by: req.user.employee_id,
                    created_at: new Date()
                });
                await cashMove.save();
            }
        } catch (postErr) {
            console.error('[Deposit] ขั้นตอนหลังบันทึกบิลล้มเหลว กำลังถอยทั้งชุด:', postErr);
            await Promise.all([
                Movement.deleteMany({ reference_no: receipt_number }),
                CashMovement.deleteMany({ reference_id: savedTransaction._id }),
                Transaction.deleteOne({ _id: savedTransaction._id })
            ]).catch(err => console.error('[Deposit] ลบบิล/รายการที่สร้างค้างไม่สำเร็จ:', err));
            await restoreBranchStock(product._id, deposit.branch_id, stockOpts).catch(err => console.error('[Deposit] คืนสต็อกไม่สำเร็จ:', err));
            await releaseClaim();
            throw postErr;
        }

        // 5. ใบมัดจำถูกเปลี่ยนเป็น "สำเร็จ" ตั้งแต่ตอนจอง (ข้างบน) แล้ว
        // บิลที่สร้างตอนส่งมอบหามัดจำเจอจากเลขที่บิล (bill_number) ซึ่งบันทึกไว้ตอนจอง — คำนวณบิลหลังจากนี้
        queueAcctRefresh('transaction', savedTransaction._id);
        queueAcctRefresh('deposit', deposit._id); // ใบมัดจำเปลี่ยนเป็น "สำเร็จ" แล้ว ยอดฝั่งมัดจำต้องตามด้วย

        await logActivity(req, 'UPDATE', 'DEPOSIT', `ดำเนินการส่งมอบเครื่องมัดจำสำเร็จ เลขใบเสร็จ: ${receipt_number}`, null, deposit._id);

        res.json({ success: true, message: 'ดำเนินการส่งมอบสินค้าสำเร็จ', data: claimedDeposit });
    } catch (error) {
        console.error('API Error PUT /api/deposits/:id/complete:', error);
        res.status(500).json({ success: false, message: 'เกิดข้อผิดพลาดในการส่งมอบสินค้า' });
    }
});

// PUT /api/deposits/:id/cancel — ยกเลิกรายการจองมัดจำสินค้า
router.put('/deposits/:id/cancel', async (req, res) => {
    try {
        if (!req.user.permissions || !req.user.permissions.manage_deposits) {
            return res.status(403).json({ success: false, message: 'ไม่มีสิทธิ์ในการยกเลิกรายการมัดจำ' });
        }
        const { reason } = req.body;
        // refund: true/ไม่ส่ง = คืนเงินมัดจำเต็มจำนวน · false = ไม่คืน ร้านยึดเป็นรายได้ (ต้องส่งมาชัดเจนว่า false เท่านั้นจึงไม่คืน)
        const refund = !(req.body.refund === false || req.body.refund === 'false');

        const deposit = await Deposit.findById(req.params.id);
        if (!deposit) return res.status(404).json({ success: false, message: 'ไม่พบรายการมัดจำที่ระบุ' });
        if (!canAccessDepositBranch(req, deposit)) return res.status(403).json(DEPOSIT_BRANCH_DENIED);
        if (deposit.status !== 'รอดำเนินการ') {
            return res.status(400).json({ success: false, message: 'ไม่สามารถยกเลิกรายการจองที่ดำเนินการเสร็จสิ้นหรือยกเลิกแล้วได้' });
        }

        // ยกเลิกแบบ atomic: ถ้าระหว่างนี้ใบถูกนำไปขาย/ส่งมอบ/ยึดไปแล้ว จะไม่ทับเป็น "ยกเลิก" (กันคืนเงินซ้ำ)
        const cancelled = await Deposit.findOneAndUpdate(
            { _id: deposit._id, status: 'รอดำเนินการ' },
            { $set: { status: 'ยกเลิก', cancelled_by: req.user.employee_id, cancelled_at: new Date(), cancel_reason: reason || 'ไม่ระบุ', cancel_refund: refund } },
            { new: true }
        );
        if (!cancelled) {
            return res.status(409).json({ success: false, message: 'ใบมัดจำนี้ถูกดำเนินการหรือเปลี่ยนสถานะไปแล้ว ยกเลิกไม่ได้ กรุณารีเฟรชหน้าจอ' });
        }
        // คืนเงินมัดจำ = บันทึกรายจ่ายหักล้างรายรับที่ลงไว้ตอนรับมัดจำ (เหมือนยกเลิกบิลขาย) ไม่งั้นยอดเงินเข้าค้างทั้งที่ใบยกเลิกแล้ว
        try {
            const incomes = await CashMovement.find({ reference_id: deposit._id, type: 'รายรับ' }).lean();
            const reversed = await CashMovement.countDocuments({ reference_id: deposit._id, type: 'รายจ่าย' });
            if (refund && incomes.length && !reversed) {
                const at = new Date();
                const ymd = at.getFullYear() + String(at.getMonth() + 1).padStart(2, '0') + String(at.getDate()).padStart(2, '0');
                for (const income of incomes) {
                    await CashMovement.create({
                        transaction_id: await nextDocNo(CashMovement, 'transaction_id', `TXN-${ymd}-`),
                        type: 'รายจ่าย',
                        category: income.category,
                        amount: income.amount,
                        reference_id: deposit._id,
                        recorded_by: req.user.employee_id,
                        created_at: at
                    });
                }
            }
        } catch (err) {
            console.error(`[DEPOSIT] กลับรายการเงินของใบมัดจำ ${deposit.deposit_number} ไม่สำเร็จ:`, err);
            await logActivity(req, 'UPDATE', 'DEPOSIT', `ยกเลิกใบมัดจำ ${deposit.deposit_number} แล้ว แต่กลับรายการเงินไม่สำเร็จ ต้องตรวจสอบเอง`, deposit.deposit_number, deposit._id);
        }
        queueAcctRefresh('deposit', deposit._id); // ยกเลิก = คืนเงินมัดจำ (รายการ "คืนเงินมัดจำ")

        await logActivity(req, 'CANCEL', 'DEPOSIT', `ยกเลิกใบมัดจำสินค้า เลขที่ ${deposit.deposit_number} (${refund ? 'คืนเงินมัดจำเต็มจำนวน' : 'ไม่คืนเงิน ยึดเป็นรายได้'}) เนื่องจาก: ${reason || 'ไม่ระบุ'}`, deposit.deposit_number, deposit._id);

        res.json({ success: true, message: 'ยกเลิกรายการมัดจำสำเร็จ', data: cancelled });
    } catch (error) {
        console.error('API Error PUT /api/deposits/:id/cancel:', error);
        res.status(500).json({ success: false, message: 'เกิดข้อผิดพลาดในการยกเลิกรายการมัดจำ' });
    }
});

// ฟังก์ชันคำนวณเดิมของหน้าตรวจสอบออเดอร์ ให้ utils/accountEntries.js ใช้สูตรเดียวกัน (ฝ่ายบัญชียืนยันสูตรแล้ว ห้ามเขียนซ้ำ)
// แนบกับ router แทนการ export แยก เพราะ module.exports ของไฟล์นี้คือ router (server.js ใช้งานตรงๆ)
router.accountingHelpers = { buildCommissionSnapshot, buildOrderFinanceSheet, splitFinanceReceived, resolvePaymentStatus };

// ใบมัดจำ "เลยกำหนด" = วันนี้ (เวลาท้องถิ่น) อยู่หลังวันที่นัดรับเครื่อง
// appointment_date เก็บเป็นเที่ยงคืน UTC ของวันที่เลือกในฟอร์ม จึงเทียบเป็นสตริงวันที่ YYYY-MM-DD ไม่ให้เขตเวลาทำวันเลื่อน
const isDepositOverdue = (deposit, now = new Date()) => {
    if (!deposit.appointment_date) return false;
    const due = new Date(deposit.appointment_date).toISOString().slice(0, 10);
    const today = now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0') + '-' + String(now.getDate()).padStart(2, '0');
    return today > due;
};

// PUT /api/deposits/:id/forfeit — ยึดมัดจำ: ลูกค้าไม่มารับสินค้าภายในวันที่นัด เงินมัดจำทั้งก้อนเป็นรายได้
// ยึดได้เฉพาะใบ "รอดำเนินการ" ที่เลยวันนัดแล้วเท่านั้น (ตรวจฝั่งเซิร์ฟเวอร์) และพนักงานต้องกดเอง ระบบไม่ยึดให้อัตโนมัติ
router.put('/deposits/:id/forfeit', async (req, res) => {
    try {
        if (!req.user.permissions || !req.user.permissions.manage_deposits) {
            return res.status(403).json({ success: false, message: 'ไม่มีสิทธิ์ในการยึดมัดจำ' });
        }
        const reason = String(req.body.reason || '').trim().slice(0, 300) || 'ครบกำหนดแล้วลูกค้าไม่มารับสินค้า';

        const deposit = await Deposit.findById(req.params.id);
        if (!deposit) return res.status(404).json({ success: false, message: 'ไม่พบรายการมัดจำที่ระบุ' });
        if (!canAccessDepositBranch(req, deposit)) return res.status(403).json(DEPOSIT_BRANCH_DENIED);
        if (deposit.status !== 'รอดำเนินการ') {
            return res.status(400).json({ success: false, message: `รายการนี้อยู่ในสถานะ ${deposit.status} แล้ว ยึดมัดจำไม่ได้` });
        }
        if (!deposit.appointment_date) {
            return res.status(400).json({ success: false, message: 'ใบมัดจำนี้ไม่มีวันนัดรับเครื่อง กรุณาแก้ไขใบมัดจำและระบุวันที่ก่อนจึงจะยึดได้' });
        }
        if (!isDepositOverdue(deposit)) {
            const dueText = new Date(deposit.appointment_date).toLocaleDateString('th-TH', { timeZone: 'UTC' });
            return res.status(400).json({ success: false, message: `ยังไม่เลยกำหนด (นัดรับเครื่อง ${dueText}) ยึดมัดจำได้หลังจากวันนัดเท่านั้น` });
        }

        // เปลี่ยนสถานะแบบ atomic: กดซ้ำ/อีกเครื่องกดส่งมอบหรือยกเลิกพร้อมกัน จะมีแค่ครั้งเดียวที่สำเร็จ
        const updated = await Deposit.findOneAndUpdate(
            { _id: deposit._id, status: 'รอดำเนินการ' },
            { $set: { status: 'ยึดมัดจำ', forfeited_by: req.user.employee_id, forfeited_at: new Date(), forfeit_reason: reason } },
            { new: true }
        );
        if (!updated) return res.status(400).json({ success: false, message: 'สถานะของรายการนี้เพิ่งเปลี่ยนไป กรุณารีเฟรชแล้วลองใหม่' });
        queueAcctRefresh('deposit', updated._id);

        await logActivity(req, 'UPDATE', 'DEPOSIT', `ยึดมัดจำ เลขที่ ${updated.deposit_number} ฿${updated.deposit_amount} เนื่องจาก: ${reason}`, updated.deposit_number, updated._id);

        res.json({ success: true, message: 'ยึดมัดจำเรียบร้อยแล้ว', data: updated });
    } catch (error) {
        console.error('API Error PUT /api/deposits/:id/forfeit:', error);
        res.status(500).json({ success: false, message: 'เกิดข้อผิดพลาดในการยึดมัดจำ' });
    }
});

// ============================================================
// คำขอเบิกสินค้า (StockRequest) — 3 เมนู: แจ้งเบิก / จัดการคำขอ / รายการเตรียมส่ง
// สิทธิ์ผูกกับสิทธิ์เดิมของระบบ: แจ้งเบิก = manage_stock · จัดการคำขอ = manage_po · เตรียมส่ง = manage_transfers
// ============================================================
const genStockRequestNo = () => {
    const dateStr = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    return `REQ-${dateStr}-${Math.random().toString(36).substring(2, 7).toUpperCase()}`;
};
const cleanText = (v, max) => String(v == null ? '' : v).trim().slice(0, max);
const parseOptionalDate = (v) => {
    if (!v) return { ok: true, value: null };
    const d = new Date(v);
    return isNaN(d.getTime()) ? { ok: false } : { ok: true, value: d };
};
const hasPerm = (req, key) => !!(req.user && req.user.permissions && req.user.permissions[key]);

// GET /api/stock-requests — ผู้แจ้งเบิก: เห็นเฉพาะคำขอของสาขาตัวเอง
router.get('/stock-requests', async (req, res) => {
    try {
        if (!hasPerm(req, 'request_stock')) {
            return res.status(403).json({ success: false, message: 'คุณไม่มีสิทธิ์แจ้งเบิกสินค้า' });
        }
        if (!req.user.branch_id) return res.status(400).json({ success: false, message: 'ไม่พบข้อมูลสาขาของผู้ใช้งาน' });
        const filter = { branch_id: req.user.branch_id };
        if (req.query.status) filter.status = String(req.query.status);
        const rows = await StockRequest.find(filter)
            .sort({ createdAt: -1 }).limit(500)
            .populate('created_by', 'name').lean();
        res.status(200).json({ success: true, data: rows });
    } catch (error) {
        console.error('API Error GET /api/stock-requests:', error);
        res.status(500).json({ success: false, message: 'เกิดข้อผิดพลาดในการดึงรายการแจ้งเบิก' });
    }
});

// จัดกลุ่มสินค้าตามชื่อ พร้อมบอกว่าชื่อนั้นเป็นอุปกรณ์เสริมหรือเครื่อง คืน [{ name, code, is_accessory }]
// เป็นอุปกรณ์เสริมเมื่อ: ประเภทชื่อ "อุปกรณ์เสริม" หรือทุก record ของชื่อนั้นหน่วย "ชิ้น" ไม่มีความจุ สภาพเครื่อง และ IMEI
// (จะดูแค่ชื่อประเภทไม่ได้ เพราะอุปกรณ์เสริมอาจถูกตั้งประเภทอื่น และจะดูแค่หน่วยไม่ได้ เพราะมีเครื่องจริงที่ตั้งหน่วยเป็น "ชิ้น")
const groupProductNamesByKind = async (match) => {
    const md = await mdCache.get();
    const accTypeIds = [...md.maps.productTypes.values()].filter(t => t.name === 'อุปกรณ์เสริม').map(t => t._id);
    const pieceUnitIds = [...md.maps.productUnits.values()].filter(u => u.name === 'ชิ้น').map(u => u._id);
    const isEmpty = (field) => ({ $eq: [{ $ifNull: [field, null] }, null] });
    const imeiCount = { $sum: { $map: {
        input: { $ifNull: ['$stock_balances', []] }, as: 'b',
        in: { $size: { $ifNull: ['$$b.imeis', []] } }
    } } };
    const rows = await Product.aggregate([
        { $match: match },
        { $group: {
            _id: '$name',
            code: { $first: '$product_code' },
            accType: { $max: { $cond: [{ $in: ['$type_id', accTypeIds] }, 1, 0] } },
            allPiece: { $min: { $cond: [{ $and: [
                { $in: ['$unit_id', pieceUnitIds] },
                isEmpty('$capacity_id'),
                isEmpty('$condition_id'),
                { $eq: [imeiCount, 0] }
            ] }, 1, 0] } }
        } },
        { $sort: { _id: 1 } },
        { $limit: 5000 }
    ]);
    return rows.map(r => ({ name: r._id, code: r.code || '', is_accessory: r.accType === 1 || r.allPiece === 1 }));
};

// GET /api/stock-requests/product-options — รายชื่อสินค้าสำหรับ dropdown ค้นหาในฟอร์มแจ้งเบิก (ชื่อ + รหัสเท่านั้น)
router.get('/stock-requests/product-options', async (req, res) => {
    try {
        if (!hasPerm(req, 'request_stock')) {
            return res.status(403).json({ success: false, message: 'คุณไม่มีสิทธิ์แจ้งเบิกสินค้า' });
        }
        const rows = await groupProductNamesByKind({ name: { $nin: [null, ''] } });
        // ตัวเลือกความจุสำหรับฟอร์มแจ้งเบิก เรียงจากน้อยไปมาก (GB ก่อน TB)
        const capRows = await ProductCapacity.find({}).select('name').lean();
        const capGb = (n) => {
            const m = String(n).match(/([\d.]+)\s*(TB|T|GB|G)?/i);
            if (!m) return Infinity;
            return parseFloat(m[1]) * (/^t/i.test(m[2] || '') ? 1024 : 1);
        };
        const capacities = capRows.map(c => c.name).filter(Boolean).sort((a, b) => capGb(a) - capGb(b));
        res.status(200).json({ success: true, data: rows, capacities });
    } catch (error) {
        console.error('API Error GET /api/stock-requests/product-options:', error);
        res.status(500).json({ success: false, message: 'เกิดข้อผิดพลาดในการดึงรายชื่อสินค้า' });
    }
});

// POST /api/stock-requests — สร้างคำขอเบิกจากสาขาของผู้ใช้
router.post('/stock-requests', async (req, res) => {
    try {
        if (!hasPerm(req, 'request_stock')) {
            return res.status(403).json({ success: false, message: 'คุณไม่มีสิทธิ์แจ้งเบิกสินค้า' });
        }
        if (!req.user.branch_id) return res.status(400).json({ success: false, message: 'ไม่พบข้อมูลสาขาของผู้ใช้งาน' });

        // สำนักงานใหญ่เป็นต้นทางของการจัดส่ง จึงแจ้งเบิกเองไม่ได้
        const userBranch = await Branch.findById(req.user.branch_id).select('name').lean();
        if (userBranch && String(userBranch.name || '').trim() === 'สำนักงานใหญ่') {
            return res.status(403).json({ success: false, message: 'สำนักงานใหญ่ไม่สามารถแจ้งเบิกสินค้าได้ เพราะเป็นต้นทางของการจัดส่ง' });
        }

        const title = cleanText(req.body.title, 200);
        const note = cleanText(req.body.note, 500);
        if (!title) return res.status(400).json({ success: false, message: 'กรุณาระบุชื่อรายการแจ้งเบิก' });
        if (String(req.body.title).trim().length > 200) return res.status(400).json({ success: false, message: 'ชื่อรายการแจ้งเบิกยาวเกิน 200 ตัวอักษร' });
        if (String(req.body.note || '').trim().length > 500) return res.status(400).json({ success: false, message: 'หมายเหตุยาวเกิน 500 ตัวอักษร' });

        const rawItems = Array.isArray(req.body.items) ? req.body.items : [];
        const items = rawItems.map(it => ({
            product_code: cleanText(it && it.product_code, 100),
            product_name: cleanText(it && it.product_name, 200),
            capacity_name: cleanText(it && it.capacity_name, 50),
            quantity: Number(it && it.quantity)
        }));
        if (items.length === 0) return res.status(400).json({ success: false, message: 'กรุณาเพิ่มสินค้าอย่างน้อย 1 รายการ' });
        for (const it of items) {
            if (!it.product_name) return res.status(400).json({ success: false, message: 'กรุณาระบุชื่อสินค้าทุกรายการ' });
            if (!Number.isInteger(it.quantity) || it.quantity < 1 || it.quantity > MAX_QTY) {
                return res.status(400).json({ success: false, message: `จำนวนของ ${it.product_name} ต้องเป็นจำนวนเต็มตั้งแต่ 1 ถึง ${MAX_QTY.toLocaleString('th-TH')}` });
            }
        }

        const doc = await StockRequest.create({
            request_no: genStockRequestNo(),
            title,
            branch_id: req.user.branch_id,
            created_by: req.user.employee_id || req.user._id || req.user.id,
            items,
            note
        });
        await logActivity(req, 'CREATE', 'StockRequest', `สร้างคำขอเบิกสินค้า ${doc.request_no}: ${title}`, doc.request_no, doc._id);
        res.status(201).json({ success: true, message: 'ส่งรายการแจ้งเบิกสำเร็จ', data: doc });
    } catch (error) {
        console.error('API Error POST /api/stock-requests:', error);
        res.status(500).json({ success: false, message: 'เกิดข้อผิดพลาดในการสร้างรายการแจ้งเบิก' });
    }
});

// จำนวนที่สำนักงานใหญ่มี นับตาม "ชื่อสินค้า" (สินค้าเก็บเป็นรายเครื่องแยกตาม IMEI คนละ record จึงต้องรวมตามชื่อรุ่น)
async function getCentralStockMap(names) {
    const centralStock = new Map();
    const hq = await Branch.findOne({ name: 'สำนักงานใหญ่' }).select('_id').lean();
    if (names.length && hq) {
        const agg = await Product.aggregate([
            { $match: { name: { $in: names } } },
            { $unwind: '$stock_balances' },
            { $match: { 'stock_balances.branch_id': hq._id } },
            { $group: { _id: '$name', qty: { $sum: '$stock_balances.quantity' } } }
        ]);
        agg.forEach(a => centralStock.set(a._id, Number(a.qty || 0)));
    }
    return centralStock;
}

// ส่วนที่ฝ่ายจัดซื้อยังต้องสั่งของแต่ละรายการ = ที่ส่วนกลางไม่พอ - ที่สั่งซื้อไปแล้ว
const SR_OPEN_STATUSES = ['pending', 'sent_to_tech', 'ordering'];
const srRemainingToOrder = (it) => Math.max(0, Number(it.shortage_quantity || 0) - Number(it.ordered_quantity || 0));

// คำขอที่ฝ่ายจัดซื้อยังไม่ได้กดบันทึกในหน้าจัดการคำขอ ยังไม่มี shortage_quantity — คำนวณจากสต็อกส่วนกลางตอนนี้ให้
// (คำขอเก่าก่อน ใช้สต็อกร่วมกัน) เพื่อให้ตัวเลขในหน้าสร้างใบสั่งซื้อขึ้นทันทีโดยไม่ต้องรอกดบันทึกก่อน
// รับ docs เรียงจากเก่าไปใหม่ ทั้ง lean และ mongoose document
const fillShortageForUnmanaged = async (docs) => {
    const targets = docs.filter(r => r.fulfillment_method !== 'stock');
    if (!targets.length) return;
    const names = [...new Set(targets.flatMap(r => r.items.map(i => i.product_name)).filter(Boolean))];
    const remaining = await getCentralStockMap(names);
    targets.forEach(r => r.items.forEach(it => {
        const have = remaining.get(it.product_name) || 0;
        const send = Math.max(0, Math.min(it.quantity, have));
        remaining.set(it.product_name, have - send);
        it.shortage_quantity = it.quantity - send;
    }));
};

// หักยอดคำขอเบิกของสาขาปลายทางตามใบสั่งซื้อที่เพิ่งสร้าง (จับคู่ตามชื่อสินค้า คำขอเก่าก่อน)
// และบันทึกใบสั่งซื้อ/วันที่คาดว่าจะได้รับลงรายการ เพื่อให้หน้าสาขาเห็นว่ากำลังสั่งซื้อ
// ไม่ throw: ใบสั่งซื้อสำคัญกว่า ถ้าหักยอดไม่สำเร็จให้แค่ log
const allocatePoToStockRequests = async (po) => {
    try {
        const need = new Map();
        (po.items || []).forEach(i => need.set(i.product_name, (need.get(i.product_name) || 0) + Number(i.ordered_qty || 0)));
        if (!need.size) return;
        const reqs = await StockRequest.find({
            branch_id: po.branch_id,
            status: { $in: SR_OPEN_STATUSES },
            'items.product_name': { $in: [...need.keys()] }
        }).sort({ createdAt: 1 });
        await fillShortageForUnmanaged(reqs);
        const changed = [];
        reqs.forEach(r => {
            let touched = false;
            r.items.forEach(it => {
                const left = need.get(it.product_name) || 0;
                const take = Math.min(left, srRemainingToOrder(it));
                if (take <= 0) return;
                need.set(it.product_name, left - take);
                it.ordered_quantity = Number(it.ordered_quantity || 0) + take;
                it.ordered_po_number = po.po_number;
                it.ordered_expected_arrival = po.expected_arrival || null;
                touched = true;
            });
            if (!touched) return;
            if (r.status === 'pending' && !r.items.some(i => i.is_tech) && r.items.every(i => srRemainingToOrder(i) === 0)) {
                r.status = 'ordering';
            }
            changed.push(r.save());
        });
        await Promise.all(changed);
    } catch (err) {
        console.error('[PO] หักยอดคำขอเบิกไม่สำเร็จ:', err.message);
    }
};

// ยกเลิกใบสั่งซื้อ: คืนยอดที่เคยหักจากคำขอเบิก ให้กลับไปค้างสั่งตามเดิม
const releasePoFromStockRequests = async (poNumber) => {
    try {
        const reqs = await StockRequest.find({ 'items.ordered_po_number': poNumber });
        await Promise.all(reqs.map(r => {
            r.items.forEach(it => {
                if (it.ordered_po_number !== poNumber) return;
                it.ordered_quantity = 0;
                it.ordered_po_number = '';
                it.ordered_expected_arrival = null;
            });
            if (r.status === 'ordering') r.status = 'pending';
            return r.save();
        }));
    } catch (err) {
        console.error('[PO] คืนยอดคำขอเบิกไม่สำเร็จ:', err.message);
    }
};

// GET /api/stock-requests/pending-purchase — ฝ่ายจัดซื้อ: คำขอที่ยังต้องสั่งซื้อ จัดกลุ่มตามสาขาปลายทาง
// ตัวเลขต่อสาขา = จำนวนคำขอ (ไม่ใช่จำนวนเครื่อง) ส่วนรายละเอียดแยกเครื่อง/อุปกรณ์เสริมให้ดูในตาราง
router.get('/stock-requests/pending-purchase', async (req, res) => {
    try {
        if (!hasPerm(req, 'manage_po')) {
            return res.status(403).json({ success: false, message: 'คุณไม่มีสิทธิ์จัดการคำขอเบิก' });
        }
        const rows = await StockRequest.find({ status: { $in: SR_OPEN_STATUSES } })
            .sort({ createdAt: 1 }).limit(1000).lean();
        await fillShortageForUnmanaged(rows);

        const open = rows.filter(r => (r.items || []).some(i => srRemainingToOrder(i) > 0));

        // แยกเครื่อง/อุปกรณ์เสริม ด้วยเกณฑ์เดียวกับ dropdown ในฟอร์มแจ้งเบิก
        const names = [...new Set(open.flatMap(r => r.items.map(i => i.product_name)).filter(Boolean))];
        const kindByName = new Map();
        // ความจุ: คำขอเบิกไม่ได้เก็บความจุ จึงดึงจากสินค้าในระบบที่ชื่อตรงกัน (ชื่อเดียวมีหลายความจุ = แสดงทุกค่า)
        const capsByName = new Map();
        if (names.length) {
            const [prods, kinds, caps] = await Promise.all([
                Product.find({ name: { $in: names } }).select('name capacity_id').lean(),
                groupProductNamesByKind({ name: { $in: names } }),
                ProductCapacity.find({}).select('name').lean()
            ]);
            kinds.forEach(k => kindByName.set(k.name, k.is_accessory ? 'accessory' : 'device'));
            const capName = new Map(caps.map(c => [String(c._id), c.name]));
            prods.forEach(p => {
                const cn = p.capacity_id ? capName.get(String(p.capacity_id)) : '';
                if (cn) {
                    if (!capsByName.has(p.name)) capsByName.set(p.name, new Set());
                    capsByName.get(p.name).add(cn);
                }
            });
        }

        const byBranch = new Map();
        const branchMap = (await mdCache.get()).maps.branches;
        open.forEach(r => {
            const key = String(r.branch_id);
            if (!byBranch.has(key)) byBranch.set(key, { branch_id: key, branch_name: branchMap.get(key)?.name || '', count: 0, requests: [] });
            const g = byBranch.get(key);
            g.count += 1;
            g.requests.push({
                _id: r._id,
                request_no: r.request_no,
                createdAt: r.createdAt,
                items: r.items.filter(i => srRemainingToOrder(i) > 0).map(i => ({
                    product_name: i.product_name,
                    product_code: i.product_code || '',
                    kind: kindByName.get(i.product_name) || 'device',
                    // ความจุที่สาขาเลือกไว้ในคำขอ ถ้าไม่ได้เลือก (หรือคำขอเก่า) ใช้ความจุของสินค้าชื่อเดียวกันในระบบแทน
                    capacities: i.capacity_name
                        ? [i.capacity_name]
                        : [...(capsByName.get(i.product_name) || [])].sort((a, b) => a.localeCompare(b, 'en', { numeric: true })),
                    requested: i.quantity,
                    remaining: srRemainingToOrder(i)
                }))
            });
        });
        res.status(200).json({ success: true, data: [...byBranch.values()] });
    } catch (error) {
        console.error('API Error GET /api/stock-requests/pending-purchase:', error);
        res.status(500).json({ success: false, message: 'เกิดข้อผิดพลาดในการดึงคำขอที่ต้องสั่งซื้อ' });
    }
});

// GET /api/stock-requests/manage — ฝ่ายจัดซื้อ: เห็นคำขอของทุกสาขา (กรองสาขาได้)
router.get('/stock-requests/manage', async (req, res) => {
    try {
        if (!hasPerm(req, 'manage_stock_requests')) {
            return res.status(403).json({ success: false, message: 'คุณไม่มีสิทธิ์จัดการคำขอเบิก' });
        }
        const filter = {};
        if (req.query.status) filter.status = String(req.query.status);
        if (req.query.branch_id && req.query.branch_id !== 'ALL') {
            if (!mongoose.Types.ObjectId.isValid(req.query.branch_id)) {
                return res.status(400).json({ success: false, message: 'รหัสสาขาไม่ถูกต้อง' });
            }
            filter.branch_id = req.query.branch_id;
        }
        const rows = await StockRequest.find(filter)
            .sort({ createdAt: -1 }).limit(500)
            .populate('branch_id', 'name')
            .populate('created_by', 'name').lean();

        const names = [...new Set(rows.flatMap(r => (r.items || []).map(i => i.product_name)).filter(Boolean))];
        const centralStock = await getCentralStockMap(names);
        rows.forEach(r => (r.items || []).forEach(i => { i.central_stock = centralStock.get(i.product_name) || 0; }));

        res.status(200).json({ success: true, data: rows });
    } catch (error) {
        console.error('API Error GET /api/stock-requests/manage:', error);
        res.status(500).json({ success: false, message: 'เกิดข้อผิดพลาดในการดึงคำขอเบิกทั้งหมด' });
    }
});

// PUT /api/stock-requests/:id/manage — ฝ่ายจัดซื้อ: เลือกรูปแบบการจัดการ สถานะ เลขพัสดุ และสินค้าที่ให้เทคนิคเตรียม
router.put('/stock-requests/:id/manage', async (req, res) => {
    try {
        if (!hasPerm(req, 'manage_stock_requests')) {
            return res.status(403).json({ success: false, message: 'คุณไม่มีสิทธิ์จัดการคำขอเบิก' });
        }
        if (!mongoose.Types.ObjectId.isValid(req.params.id)) return res.status(400).json({ success: false, message: 'รหัสคำขอไม่ถูกต้อง' });
        const doc = await StockRequest.findById(req.params.id);
        if (!doc) return res.status(404).json({ success: false, message: 'ไม่พบคำขอเบิกที่ระบุ' });
        if (['shipped', 'canceled'].includes(doc.status)) {
            return res.status(400).json({ success: false, message: 'คำขอนี้ปิดแล้ว แก้ไขไม่ได้' });
        }

        // หน้าจัดการคำขอล็อกที่ "เบิกจากส่วนกลาง" เสมอ: ส่งให้ฝ่ายเทคนิคเท่าที่ส่วนกลางมี ส่วนที่ขาดบันทึกไว้ว่ากำลังสั่งเพิ่ม
        if (req.body.status === 'canceled') {
            if (doc.status === 'sent_to_tech') {
                return res.status(400).json({ success: false, message: 'ยกเลิกไม่ได้ เพราะฝ่ายเทคนิคกำลังเตรียมของแล้ว' });
            }
            doc.status = 'canceled';
        } else {
            // จำนวนที่ฝ่ายจัดซื้อปรับ (ไม่ส่งมา = ใช้จำนวนเดิม) ใส่ 0 ได้ = ไม่ส่งรายการนี้
            if (Array.isArray(req.body.items)) {
                const qtyById = new Map(req.body.items.map(x => [String(x && x._id), x && x.quantity]));
                for (const it of doc.items) {
                    if (!qtyById.has(String(it._id))) continue;
                    const q = Number(qtyById.get(String(it._id)));
                    if (!Number.isInteger(q) || q < 0 || q > 9999) {
                        return res.status(400).json({ success: false, message: `จำนวนของ ${it.product_name} ต้องเป็นจำนวนเต็มตั้งแต่ 0 ถึง 9999` });
                    }
                    if (q !== it.quantity && (it.requested_quantity === null || it.requested_quantity === undefined)) {
                        it.requested_quantity = it.quantity; // เก็บจำนวนที่สาขาขอไว้ครั้งแรกที่มีการปรับ
                    }
                    it.quantity = q;
                }
                if (doc.items.every(it => it.quantity === 0)) {
                    return res.status(400).json({ success: false, message: 'ทุกรายการเป็น 0 ถ้าไม่ต้องการส่งเลย ให้กด "ยกเลิกคำขอนี้" แทน' });
                }
            }
            const centralStock = await getCentralStockMap([...new Set(doc.items.map(i => i.product_name).filter(Boolean))]);
            const remainingStock = new Map(centralStock); // รายการชื่อซ้ำกันใช้สต็อกร่วมกัน ไม่นับซ้ำ
            doc.items.forEach(it => {
                const have = remainingStock.get(it.product_name) || 0;
                const send = Math.max(0, Math.min(it.quantity, have));
                remainingStock.set(it.product_name, have - send);
                it.send_quantity = send;
                it.shortage_quantity = it.quantity - send;
                it.is_tech = send > 0;
            });
            doc.fulfillment_method = 'stock';
            const allOrdered = doc.items.every(it => srRemainingToOrder(it) === 0);
            doc.status = doc.items.some(it => it.is_tech) ? 'sent_to_tech' : (allOrdered ? 'ordering' : 'pending');
        }

        await doc.save();
        const adjusted = doc.items.filter(it => it.requested_quantity !== null && it.requested_quantity !== undefined && it.requested_quantity !== it.quantity)
            .map(it => `${it.product_name} ${it.requested_quantity}→${it.quantity}`);
        await logActivity(req, 'UPDATE', 'StockRequest', `จัดการคำขอเบิก ${doc.request_no} สถานะ: ${doc.status}${adjusted.length ? ` (ปรับจำนวน: ${adjusted.join(', ')})` : ''}`, doc.request_no, doc._id);
        res.status(200).json({ success: true, message: 'บันทึกการจัดการคำขอสำเร็จ', data: doc });
    } catch (error) {
        console.error('API Error PUT /api/stock-requests/:id/manage:', error);
        res.status(500).json({ success: false, message: 'เกิดข้อผิดพลาดในการบันทึกคำขอเบิก' });
    }
});

// GET /api/stock-requests/tech — ฝ่ายเทคนิค: คำขอที่ส่งงานให้เตรียม และมีสินค้าของฝ่ายเทคนิค
router.get('/stock-requests/tech', async (req, res) => {
    try {
        if (!hasPerm(req, 'prepare_stock_requests')) {
            return res.status(403).json({ success: false, message: 'คุณไม่มีสิทธิ์เตรียมส่งสินค้า' });
        }
        const rows = await StockRequest.find({ status: 'sent_to_tech', items: { $elemMatch: { is_tech: true } } })
            .sort({ createdAt: 1 }).limit(500)
            .populate('branch_id', 'name')
            .populate('created_by', 'name').lean();
        res.status(200).json({ success: true, data: rows });
    } catch (error) {
        console.error('API Error GET /api/stock-requests/tech:', error);
        res.status(500).json({ success: false, message: 'เกิดข้อผิดพลาดในการดึงรายการเตรียมส่ง' });
    }
});

// GET /api/stock-requests/tech-history — ฝ่ายเทคนิค: ประวัติการเตรียมส่งที่จัดส่งเสร็จแล้ว (ใหม่สุดก่อน)
router.get('/stock-requests/tech-history', async (req, res) => {
    try {
        if (!hasPerm(req, 'prepare_stock_requests')) {
            return res.status(403).json({ success: false, message: 'คุณไม่มีสิทธิ์ดูประวัติการเตรียมส่ง' });
        }
        const rows = await StockRequest.find({ status: 'shipped', items: { $elemMatch: { is_tech: true } } })
            .sort({ shipped_at: -1, updatedAt: -1 }).limit(300)
            .populate('branch_id', 'name')
            .populate('created_by', 'name')
            .populate('shipped_by', 'name')
            .populate('transfer_id', 'transfer_number status').lean();

        // รายการที่จัดส่งก่อนมีการผูก transfer_id: หาใบโอนจากหมายเหตุ "จัดส่งตามคำขอเบิก <เลขที่คำขอ>" ด้วยคำสั่งเดียว
        const unlinked = rows.filter(r => !r.transfer_id);
        if (unlinked.length > 0) {
            const notes = unlinked.map(r => `จัดส่งตามคำขอเบิก ${r.request_no}`);
            const transfers = await Transfer.find({ note: { $in: notes } }).select('transfer_number status note').lean();
            const byNote = new Map(transfers.map(t => [t.note, t]));
            unlinked.forEach(r => { r.transfer_id = byNote.get(`จัดส่งตามคำขอเบิก ${r.request_no}`) || null; });
        }

        // รายการที่จัดส่งก่อนเก็บ shipped_by: หาชื่อผู้ส่งจากบันทึกกิจกรรม (AuditLog) ของการจัดส่งนั้น ด้วยคำสั่งเดียว
        const noSender = rows.filter(r => !r.shipped_by);
        if (noSender.length > 0) {
            const logs = await AuditLog.find({
                module: 'StockRequest',
                reference_no: { $in: noSender.map(r => r.request_no) },
                description: /^จัดส่งตามคำขอ/
            }).sort({ createdAt: 1 }).select('reference_no user_name user_id').lean();
            const senderByNo = new Map(logs.map(l => [l.reference_no, { _id: l.user_id, name: l.user_name }])); // เรียงเก่า→ใหม่ ตัวหลังสุดทับ
            noSender.forEach(r => { r.shipped_by = senderByNo.get(r.request_no) || null; });
        }
        res.status(200).json({ success: true, data: rows });
    } catch (error) {
        console.error('API Error GET /api/stock-requests/tech-history:', error);
        res.status(500).json({ success: false, message: 'เกิดข้อผิดพลาดในการดึงประวัติการเตรียมส่ง' });
    }
});

// PUT /api/stock-requests/:id/ship — ฝ่ายเทคนิคกดจัดส่ง (ต้นทาง = สำนักงานใหญ่เสมอ)
// ไม่ต้องกรอก IMEI: ระบบเลือกเครื่องจากสต็อกสำนักงานใหญ่ให้เองตามลำดับ แล้วตัดสต็อก และสร้างใบโอนไปสาขาผู้ขอ
// สาขาปลายทางจะตรวจรับเองที่หน้ารับสินค้าโอนย้าย ของที่ส่งไม่ครบ สร้างคำขอค้างส่งให้อัตโนมัติ
router.put('/stock-requests/:id/ship', async (req, res) => {
    try {
        if (!hasPerm(req, 'prepare_stock_requests')) {
            return res.status(403).json({ success: false, message: 'คุณไม่มีสิทธิ์เตรียมส่งสินค้า' });
        }
        if (!mongoose.Types.ObjectId.isValid(req.params.id)) return res.status(400).json({ success: false, message: 'รหัสคำขอไม่ถูกต้อง' });

        const hq = await Branch.findOne({ name: 'สำนักงานใหญ่' }).select('_id').lean();
        if (!hq) return res.status(400).json({ success: false, message: 'ไม่พบสาขาสำนักงานใหญ่ในระบบ' });
        const fromBranch = hq._id;

        const doc = await StockRequest.findById(req.params.id);
        if (!doc) return res.status(404).json({ success: false, message: 'ไม่พบคำขอเบิกที่ระบุ' });
        if (doc.status !== 'sent_to_tech') return res.status(400).json({ success: false, message: 'คำขอนี้ไม่อยู่ในสถานะเตรียมส่ง' });
        if (String(doc.branch_id) === String(fromBranch)) {
            return res.status(400).json({ success: false, message: 'สำนักงานใหญ่ไม่สามารถเป็นผู้ขอและต้นทางพร้อมกันได้' });
        }

        const tracking = Array.isArray(req.body.tracking_numbers)
            ? req.body.tracking_numbers.map(x => cleanText(x, 100)).filter(Boolean) : [];
        if (tracking.length === 0) return res.status(400).json({ success: false, message: 'กรุณาระบุเลขพัสดุอย่างน้อย 1 รายการ' });
        // วันที่คาดว่าของจะถึงสาขา (ฝ่ายเทคนิคระบุ ไม่บังคับ) — ถ้าไม่ส่งมาจะคงค่าเดิมไว้
        const arrival = parseOptionalDate(req.body.expected_arrival);
        if (!arrival.ok) return res.status(400).json({ success: false, message: 'วันที่คาดว่าจะถึงไม่ถูกต้อง' });

        // 1) จำนวนที่ส่งของแต่ละรายการ (ของฝ่ายเทคนิคเท่านั้น)
        const inputs = new Map((Array.isArray(req.body.items) ? req.body.items : []).map(x => [String(x._id), x]));
        const lines = [];
        for (const it of doc.items) {
            if (!it.is_tech) continue;
            const inp = inputs.get(String(it._id)) || {};
            const qty = Number(inp.fulfilled_quantity || 0);
            const cap = it.send_quantity > 0 ? it.send_quantity : it.quantity; // ส่งได้ไม่เกินที่ส่วนกลางมีตอนบันทึก
            if (!Number.isInteger(qty) || qty < 0 || qty > cap) {
                return res.status(400).json({ success: false, message: `จำนวนที่ส่งของ ${it.product_name} ต้องอยู่ระหว่าง 0 ถึง ${cap}` });
            }
            if (qty === 0) continue;
            lines.push({ item: it, qty });
        }
        if (lines.length === 0) return res.status(400).json({ success: false, message: 'กรุณาระบุจำนวนที่จัดส่งอย่างน้อย 1 รายการ' });

        // 2) วางแผนการตัดสต็อกจากสำนักงานใหญ่ (ยังไม่บันทึก ถ้าไม่พอจะตอบกลับโดยไม่แก้ข้อมูลใด ๆ)
        const docCache = new Map(); // ชื่อสินค้า -> record สินค้าที่มีของที่ สำนักงานใหญ่ เรียงตามลำดับเข้าระบบ
        const plan = [];
        for (const line of lines) {
            const name = line.item.product_name;
            if (!docCache.has(name)) {
                const found = await Product.find({
                    name,
                    stock_balances: { $elemMatch: { branch_id: fromBranch, quantity: { $gt: 0 } } }
                }).sort({ _id: 1 });
                docCache.set(name, found);
            }
            let remaining = line.qty;
            for (const product of docCache.get(name)) {
                if (remaining <= 0) break;
                const bal = (product.stock_balances || []).find(b => String(b.branch_id) === String(fromBranch));
                if (!bal || Number(bal.quantity || 0) <= 0) continue;
                const hasImeis = Array.isArray(bal.imeis) && bal.imeis.length > 0;
                const take = hasImeis ? Math.min(bal.imeis.length, remaining) : Math.min(Number(bal.quantity), remaining);
                const imeis = hasImeis ? bal.imeis.splice(0, take).map(x => String(x)) : [];
                bal.quantity = Math.max(0, Number(bal.quantity || 0) - take);
                plan.push({ product, name, imeis, quantity: take });
                remaining -= take;
            }
            if (remaining > 0) {
                return res.status(400).json({
                    success: false,
                    message: `สำนักงานใหญ่มี ${name} ไม่พอ (ขอ ${line.qty} มีอยู่ ${line.qty - remaining})`
                });
            }
        }

        // 2.5) อัปโหลดรูปหลักฐานการจัดส่ง (แนบได้หลายรูป ไม่บังคับ) ก่อนตัดสต็อก ถ้าอัปโหลดไม่สำเร็จจะไม่แก้ข้อมูลใด ๆ
        const rawImages = Array.isArray(req.body.images) ? req.body.images.filter(x => typeof x === 'string' && x) : [];
        if (rawImages.length > 10) return res.status(400).json({ success: false, message: 'แนบรูปได้ไม่เกิน 10 รูป' });
        const shipmentImageUrls = [];
        try {
            for (const [idx, img] of rawImages.entries()) {
                const m = img.match(/^data:([A-Za-z-+\/]+);base64,([\s\S]+)$/);
                const mimeType = m ? m[1] : 'image/jpeg';
                if (!mimeType.startsWith('image/')) {
                    return res.status(400).json({ success: false, message: 'ไฟล์ที่แนบต้องเป็นรูปภาพเท่านั้น' });
                }
                const buffer = Buffer.from(m ? m[2] : img, 'base64');
                const url = await uploadBufferToDriveInFolder(buffer, mimeType, `SR_SHIP_${doc.request_no}_${idx + 1}_${Date.now()}.jpg`, 'หลักฐานจัดส่งคำขอเบิก');
                shipmentImageUrls.push(url);
            }
        } catch (err) {
            console.error('Drive upload error (stock request ship):', err.message || err);
            return res.status(500).json({ success: false, message: `อัปโหลดรูปไปยัง Google Drive ไม่สำเร็จ: ${err.message || 'Unknown error'}` });
        }

        // 3) ตัดสต็อกจริง
        const touched = new Set(plan.map(p => p.product));
        for (const product of touched) await product.save();

        // 4) สร้างใบโอนไปยังสาขาผู้ขอ + บันทึกการเคลื่อนไหวสต็อก
        const now = new Date();
        const transferNo = `TRF-${now.toISOString().slice(0, 10).replace(/-/g, '')}-${Math.random().toString(36).substring(2, 7).toUpperCase()}`;
        const transferDoc = await Transfer.create({
            transfer_number: transferNo,
            from_branch: fromBranch,
            to_branch: doc.branch_id,
            items: plan.map(p => ({
                product_name: p.name,
                product_code: p.product.product_code || String(p.product._id),
                imeis: p.imeis,
                quantity: p.quantity
            })),
            status: 'รอดำเนินการ',
            note: `จัดส่งตามคำขอเบิก ${doc.request_no}`,
            created_by: req.user.employee_id || req.user._id,
            received_by: null,
            created_at: now
        });
        for (const p of plan) {
            await createMovementsForItem({
                productId: p.product._id,
                action: 'ส่งโอนย้าย',
                fromBranch,
                toBranch: doc.branch_id,
                referenceNo: transferNo,
                createdBy: req.user.employee_id,
                transitHours: 0,
                imeis: p.imeis,
                quantity: p.imeis.length > 0 ? p.imeis.length : p.quantity
            });
        }

        // 5) อัปเดตคำขอ + สร้างคำขอค้างส่งสำหรับส่วนที่ยังไม่ครบ
        const shippedMap = new Map(lines.map(line => [String(line.item._id), line.qty]));
        for (const it of doc.items) {
            it.fulfilled_quantity = shippedMap.get(String(it._id)) || 0;
        }
        const backorderItems = doc.items
            .map(it => {
                const rest = it.quantity - it.fulfilled_quantity;
                const carried = Math.min(rest, Number(it.ordered_quantity || 0)); // ที่สั่งซื้อไปแล้ว ไม่ต้องให้สั่งซ้ำ
                return {
                    product_code: it.product_code, product_name: it.product_name, quantity: rest,
                    shortage_quantity: carried, ordered_quantity: carried,
                    ordered_po_number: carried ? it.ordered_po_number : '',
                    ordered_expected_arrival: carried ? it.ordered_expected_arrival : null
                };
            })
            .filter(it => it.quantity > 0);
        let backorderNo = null;
        if (backorderItems.length > 0) {
            backorderNo = genStockRequestNo();
            await StockRequest.create({
                request_no: backorderNo,
                title: `${doc.title} (ค้างส่ง)`,
                branch_id: doc.branch_id,
                created_by: doc.created_by,
                items: backorderItems,
                status: backorderItems.every(it => it.ordered_quantity >= it.quantity) ? 'ordering' : 'pending',
                parent_request_id: doc._id,
                note: `สร้างอัตโนมัติจากรายการค้างส่งของ ${doc.request_no}`
            });
        }
        doc.status = 'shipped';
        doc.tracking_numbers = tracking;
        doc.shipment_images = shipmentImageUrls;
        if (arrival.value) doc.expected_arrival = arrival.value;
        doc.shipped_at = now;
        doc.shipped_by = req.user.employee_id || null;
        doc.transfer_id = transferDoc._id;
        await doc.save();

        await logActivity(req, 'UPDATE', 'StockRequest', `จัดส่งตามคำขอ ${doc.request_no} ใบโอน ${transferNo}`, doc.request_no, doc._id);
        res.status(200).json({
            success: true,
            message: 'บันทึกการจัดส่งสำเร็จ',
            data: { request: doc, transfer_number: transferNo, backorder_request_no: backorderNo }
        });
    } catch (error) {
        console.error('API Error PUT /api/stock-requests/:id/ship:', error);
        res.status(500).json({ success: false, message: 'เกิดข้อผิดพลาดในการบันทึกการจัดส่ง' });
    }
});

// ==========================================
// นับสต็อกอุปกรณ์เสริม (#accessory-count) / ตรวจนับสต็อกอุปกรณ์เสริม (#accessory-count-review)
// ==========================================
// สาขานับของจริง → ผู้ตรวจเทียบกับสต็อกในระบบ → "เสร็จสิ้น" หรือส่งกลับ "ตรวจสอบใหม่" ให้สาขานับใหม่
// เป็นการบันทึกผลอย่างเดียว ไม่ปรับสต็อก และช่อง "หักเงิน" ไม่เชื่อมกับบัญชี
const ACC_COUNT_STATUS_LABEL = { waiting: 'รอการนับสต็อก', pending: 'กำลังรอตรวจสอบ', recheck: 'ตรวจสอบใหม่', done: 'เสร็จสิ้น' };
const genAccessoryCountNo = () => {
    const dateStr = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    return `ACC-${dateStr}-${Math.random().toString(36).substring(2, 7).toUpperCase()}`;
};
// วันที่ปัจจุบันตามเวลาไทย (YYYY-MM-DD) — ใช้เป็นวันที่ของใบนับ
const bangkokDateStr = (d = new Date()) => new Date(d.getTime() + 7 * 3600 * 1000).toISOString().slice(0, 10);
// ผลเทียบจำนวนที่นับได้กับสต็อกในระบบ: ok = ครบ, short = ขาด, over = เกิน (diff = นับได้ − ในระบบ)
const accCountResult = (it) => {
    const diff = Number(it.counted_qty || 0) - Number(it.system_qty || 0);
    return { result: diff === 0 ? 'ok' : (diff < 0 ? 'short' : 'over'), diff };
};

// อุปกรณ์เสริมที่สาขามีของจริง (quantity > 0, ไม่ผูก IMEI)
// นับประเภทสินค้า "อุปกรณ์เสริม" และสินค้าประเภทอื่นที่หน่วย "ชิ้น" ไม่มีความจุ สภาพเครื่อง และ IMEI (เกณฑ์เดียวกับฟอร์มแจ้งเบิก)
// ห้ามใช้หน่วยอย่างเดียว เพราะมีเครื่องจริงที่ตั้งหน่วยเป็น "ชิ้น" (เจอตอนทดสอบ: IPhone 11 Pro Max / IPhone 13 สาขาพังงา)
// สินค้าที่ไม่มีประเภทใช้เกณฑ์เดิม: ไม่มีสภาพเครื่อง และหน่วยไม่ใช่ "เครื่อง" (ไม่นับสินค้าที่ไม่มีหน่วยเลย เพราะอาจเป็นเครื่อง)
// คืน Map<productId, { product_id, product_code, product_name, color_name, system_qty }>
const loadBranchAccessories = async (branchId, productIds = null) => {
    const md = await mdCache.get();
    const accTypeIds = [...md.maps.productTypes.values()].filter(t => t.name === 'อุปกรณ์เสริม').map(t => t._id);
    const deviceUnitIds = [...md.maps.productUnits.values()].filter(u => u.name === 'เครื่อง').map(u => u._id);
    const pieceUnitIds = [...md.maps.productUnits.values()].filter(u => u.name === 'ชิ้น').map(u => u._id);
    const bId = new mongoose.Types.ObjectId(String(branchId));
    const filter = {
        stock_balances: { $elemMatch: { branch_id: bId, quantity: { $gt: 0 } } },
        $or: [
            { type_id: { $in: accTypeIds } },
            { type_id: null, condition_id: null, unit_id: { $nin: [...deviceUnitIds, null] } },
            { unit_id: { $in: pieceUnitIds }, capacity_id: null, condition_id: null, 'stock_balances.imeis.0': { $exists: false } }
        ]
    };
    if (productIds) filter._id = { $in: productIds };
    const products = await Product.find(filter)
        .select('name product_code color_id stock_balances')
        .sort({ name: 1 }).limit(2000).lean();
    const out = new Map();
    products.forEach(p => {
        const bal = (p.stock_balances || []).find(b => String(b.branch_id) === String(bId));
        if (!bal || (Array.isArray(bal.imeis) && bal.imeis.length > 0)) return;
        const color = p.color_id ? md.maps.productColors.get(String(p.color_id)) : null;
        out.set(String(p._id), {
            product_id: p._id,
            product_code: p.product_code || '',
            product_name: p.name,
            color_name: color ? color.name : '',
            system_qty: Number(bal.quantity || 0)
        });
    });
    return out;
};

// สต็อกในระบบปัจจุบันของสินค้าที่ระบุในสาขา — ใช้ตอนส่งผลนับใหม่หลัง "ตรวจสอบใหม่"
// (สินค้าอาจขายหมดไปแล้วระหว่างรอ จึงใช้ loadBranchAccessories ที่กรอง > 0 ไม่ได้)
const loadBranchQtyMap = async (branchId, productIds) => {
    const bId = String(branchId);
    const rows = await Product.find({ _id: { $in: productIds } }).select('stock_balances').lean();
    const m = new Map();
    rows.forEach(p => {
        const bal = (p.stock_balances || []).find(b => String(b.branch_id) === bId);
        m.set(String(p._id), bal ? Number(bal.quantity || 0) : 0);
    });
    return m;
};

// ตรวจข้อมูลที่สาขากรอก: จำนวนนับได้เป็นจำนวนเต็ม ≥ 0 และต้องกรอกทุกรายการ, หมายเหตุไม่เกิน 300 ตัวอักษร, ห้ามสินค้าซ้ำ
const parseAccCountItems = (raw) => {
    if (!Array.isArray(raw) || raw.length === 0) return { error: 'ไม่มีรายการอุปกรณ์เสริมให้บันทึก' };
    const seen = new Set();
    const items = [];
    for (const it of raw) {
        const pid = String((it && it.product_id) || '');
        if (!mongoose.Types.ObjectId.isValid(pid)) return { error: 'ข้อมูลสินค้าไม่ถูกต้อง' };
        if (seen.has(pid)) return { error: 'มีสินค้ารายการเดียวกันซ้ำในใบนับ' };
        seen.add(pid);
        const rawQty = it.counted_qty;
        const qty = Number(rawQty);
        if (rawQty === '' || rawQty === null || rawQty === undefined || !Number.isInteger(qty) || qty < 0) {
            return { error: 'จำนวนที่นับได้ต้องเป็นจำนวนเต็มตั้งแต่ 0 ขึ้นไป และต้องกรอกทุกรายการ' };
        }
        items.push({ product_id: pid, counted_qty: qty, note: cleanText(it.note, 300) });
    }
    return { items };
};

// เติมชื่อสาขา/ชื่อพนักงาน และผลเทียบของแต่ละรายการให้หน้าเว็บ
const decorateAccessoryCounts = async (rows) => {
    const md = await mdCache.get();
    const empIds = [...new Set(rows.flatMap(r => [r.counted_by, r.reviewed_by]).filter(Boolean).map(String))];
    const emps = empIds.length ? await Employee.find({ _id: { $in: empIds } }).select('name').lean() : [];
    const empMap = new Map(emps.map(e => [String(e._id), e.name]));
    return rows.map(r => {
        const branch = md.maps.branches.get(String(r.branch_id));
        const items = (r.items || []).map(it => ({ ...it, ...accCountResult(it) }));
        return {
            ...r,
            items,
            branch_name: branch ? branch.name : '-',
            counted_by_name: empMap.get(String(r.counted_by)) || '-',
            reviewed_by_name: r.reviewed_by ? (empMap.get(String(r.reviewed_by)) || '-') : '',
            status_label: ACC_COUNT_STATUS_LABEL[r.status] || r.status,
            summary: {
                total: items.length,
                ok: items.filter(i => i.result === 'ok').length,
                short: items.filter(i => i.result === 'short').length,
                over: items.filter(i => i.result === 'over').length
            }
        };
    });
};

// GET /api/accessory-counts/products — อุปกรณ์เสริมที่สาขาของผู้ใช้มีอยู่ (สำหรับฟอร์มนับ)
// จงใจไม่ส่งจำนวนในระบบกลับไป ให้สาขานับของจริงโดยไม่เห็นตัวเลขของระบบ
router.get('/accessory-counts/products', async (req, res) => {
    try {
        if (!hasPerm(req, 'count_accessory_stock')) {
            return res.status(403).json({ success: false, message: 'คุณไม่มีสิทธิ์นับสต็อกอุปกรณ์เสริม' });
        }
        if (!req.user.branch_id) return res.status(400).json({ success: false, message: 'บัญชีนี้ยังไม่ได้ผูกกับสาขา' });
        const map = await loadBranchAccessories(req.user.branch_id);
        const data = [...map.values()].map(({ system_qty, ...rest }) => rest);
        res.status(200).json({ success: true, data });
    } catch (error) {
        console.error('API Error GET /api/accessory-counts/products:', error);
        res.status(500).json({ success: false, message: 'เกิดข้อผิดพลาดในการดึงรายการอุปกรณ์เสริม' });
    }
});

// GET /api/accessory-counts/review?date=YYYY-MM-DD&status= — คำขอตรวจนับของทุกสาขา (ผู้ตรวจ) ไม่ส่ง date = ทุกวันที่
// ต้องประกาศก่อน /accessory-counts/:id ไม่อย่างนั้น "review" จะถูกจับเป็น :id
router.get('/accessory-counts/review', async (req, res) => {
    try {
        if (!hasPerm(req, 'audit_accessory_stock')) {
            return res.status(403).json({ success: false, message: 'คุณไม่มีสิทธิ์ตรวจนับสต็อกอุปกรณ์เสริม' });
        }
        const filter = {};
        const date = String(req.query.date || '');
        if (date) {
            if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return res.status(400).json({ success: false, message: 'รูปแบบวันที่ไม่ถูกต้อง' });
            filter.count_date = date;
        }
        const status = String(req.query.status || '');
        if (status) {
            if (!ACC_COUNT_STATUS_LABEL[status]) return res.status(400).json({ success: false, message: 'สถานะไม่ถูกต้อง' });
            filter.status = status;
        }
        const rows = await AccessoryCount.find(filter).sort({ submitted_at: -1 }).limit(500).lean();
        res.status(200).json({ success: true, data: await decorateAccessoryCounts(rows) });
    } catch (error) {
        console.error('API Error GET /api/accessory-counts/review:', error);
        res.status(500).json({ success: false, message: 'เกิดข้อผิดพลาดในการดึงคำขอตรวจนับ' });
    }
});

// GET /api/accessory-counts — ประวัติใบนับของสาขาผู้ใช้
// ไม่ส่งจำนวนในระบบ/ผลเทียบ/ยอดหักเงินให้สาขา (ถ้าเห็นตัวเลขระบบ ตอนนับใหม่จะกรอกตามระบบแทนการนับจริง)
router.get('/accessory-counts', async (req, res) => {
    try {
        if (!hasPerm(req, 'count_accessory_stock')) {
            return res.status(403).json({ success: false, message: 'คุณไม่มีสิทธิ์นับสต็อกอุปกรณ์เสริม' });
        }
        if (!req.user.branch_id) return res.status(400).json({ success: false, message: 'บัญชีนี้ยังไม่ได้ผูกกับสาขา' });
        const rows = await AccessoryCount.find({ branch_id: req.user.branch_id })
            .sort({ createdAt: -1 }).limit(300).lean();
        const data = (await decorateAccessoryCounts(rows)).map(({ summary, ...r }) => ({
            ...r,
            items: r.items.map(({ result, diff, system_qty, moved_qty, deduction_amount, ...i }) => i)
        }));
        res.status(200).json({ success: true, data });
    } catch (error) {
        console.error('API Error GET /api/accessory-counts:', error);
        res.status(500).json({ success: false, message: 'เกิดข้อผิดพลาดในการดึงประวัติการนับ' });
    }
});

// GET /api/accessory-counts/open-options — รายชื่อสาขาสำหรับป๊อปอัป "เปิดนับสต็อก" พร้อมบอกว่าสาขาไหนมีใบค้างอยู่ (เปิดซ้อนไม่ได้)
router.get('/accessory-counts/open-options', async (req, res) => {
    try {
        if (!hasPerm(req, 'audit_accessory_stock')) {
            return res.status(403).json({ success: false, message: 'คุณไม่มีสิทธิ์เปิดนับสต็อกอุปกรณ์เสริม' });
        }
        const md = await mdCache.get();
        const openDocs = await AccessoryCount.find({ status: { $in: ['waiting', 'pending', 'recheck'] } }).select('branch_id status').lean();
        const busy = new Map(openDocs.map(d => [String(d.branch_id), d.status]));
        const doneToday = await branchesCountedToday([...md.maps.branches.values()].map(b => b._id));
        const data = [...md.maps.branches.values()]
            .map(b => ({ _id: b._id, name: b.name, busy_status: busy.get(String(b._id)) || (doneToday.has(String(b._id)) ? 'done_today' : ''), busy_label: ACC_COUNT_STATUS_LABEL[busy.get(String(b._id))] || (doneToday.has(String(b._id)) ? 'นับแล้ววันนี้' : '') }))
            .sort((a, b) => String(a.name).localeCompare(String(b.name), 'th'));
        res.status(200).json({ success: true, data });
    } catch (error) {
        console.error('API Error GET /api/accessory-counts/open-options:', error);
        res.status(500).json({ success: false, message: 'เกิดข้อผิดพลาดในการดึงรายชื่อสาขา' });
    }
});

// POST /api/accessory-counts/open — ผู้ตรวจกด "เปิดนับสต็อก": สร้างใบสถานะ "รอการนับสต็อก" ให้สาขา (ยังไม่มีรายการ)
// สาขาเห็นเป็นแถวในหน้านับสต็อก แล้วกด "นับสต็อกใหม่" เพื่อกรอกจำนวน
// เปิดนับทีละคำขอ: กดพร้อมกันคำขอหลังจะเห็นใบค้างที่คำขอแรกสร้าง (คิวใน process เดียว)
// กติกา: นับอุปกรณ์เสริมได้วันละ 1 รอบต่อสาขา (นับตามวันที่ไทย) — คืนชุดสาขาที่มีใบของวันนี้แล้ว ไม่ว่าสถานะไหน
const branchesCountedToday = async (branchIds) => {
    const rows = await AccessoryCount.find({ branch_id: { $in: branchIds }, count_date: bangkokDateStr() }).select('branch_id').lean();
    return new Set(rows.map(r => String(r.branch_id)));
};

let accOpenQueue = Promise.resolve();
const oneAtATime = (req, res, next) => {
    const turn = accOpenQueue;
    accOpenQueue = new Promise(done => turn.then(() => { if (res.destroyed) return done(); res.once('close', done); next(); }));
};

router.post('/accessory-counts/open', oneAtATime, async (req, res) => {
    try {
        if (!hasPerm(req, 'audit_accessory_stock')) {
            return res.status(403).json({ success: false, message: 'คุณไม่มีสิทธิ์เปิดนับสต็อกอุปกรณ์เสริม' });
        }
        // เปิดให้ทุกสาขาในครั้งเดียว — ข้ามสาขาที่มีใบค้างอยู่ (รอนับ/รอตรวจ/ตรวจสอบใหม่) กันใบซ้อนกัน
        const md = await mdCache.get();
        let branches = [...md.maps.branches.values()];
        // ไม่ส่ง branch_ids = ทุกสาขา, ส่งมา = เฉพาะสาขาที่เลือก
        if (req.body.branch_ids !== undefined) {
            const picked = new Set((Array.isArray(req.body.branch_ids) ? req.body.branch_ids : []).map(String));
            branches = branches.filter(b => picked.has(String(b._id)));
            if (!branches.length) return res.status(400).json({ success: false, message: 'กรุณาเลือกสาขาอย่างน้อย 1 สาขา' });
        }
        if (!branches.length) return res.status(404).json({ success: false, message: 'ไม่พบสาขา' });
        const openDocs = await AccessoryCount.find({ status: { $in: ['waiting', 'pending', 'recheck'] } }).select('branch_id').lean();
        const busy = new Set(openDocs.map(d => String(d.branch_id)));
        const doneToday = await branchesCountedToday(branches.map(b => b._id));
        const targets = branches.filter(b => !busy.has(String(b._id)) && !doneToday.has(String(b._id)));
        if (!targets.length) {
            const allToday = branches.every(b => doneToday.has(String(b._id)));
            return res.status(409).json({ success: false, message: allToday
                ? 'สาขาที่เลือกมีใบนับของวันนี้แล้ว นับได้วันละ 1 รอบ เปิดนับใหม่ได้พรุ่งนี้'
                : 'สาขาที่เลือกมีใบนับค้างอยู่แล้ว ต้องปิดใบเดิมก่อนจึงเปิดนับใหม่ได้' });
        }
        const date = bangkokDateStr();
        const docs = await AccessoryCount.insertMany(targets.map(b => ({
            count_no: genAccessoryCountNo(),
            branch_id: b._id,
            count_date: date,
            status: 'waiting',
            items: [],
            opened_by: req.user.employee_id || null,
            submitted_at: new Date()
        })));
        const skipped = branches.length - targets.length;
        await logActivity(req, 'CREATE', 'AccessoryCount', `เปิดนับสต็อกอุปกรณ์เสริมให้ ${docs.length} สาขา${skipped ? ` (ข้าม ${skipped} สาขาที่มีใบค้างอยู่)` : ''}`, docs[0].count_no, docs[0]._id);
        res.status(201).json({
            success: true,
            message: `เปิดนับสต็อกให้ ${docs.length} สาขาแล้ว${skipped ? ` (ข้าม ${skipped} สาขาที่มีใบนับค้างอยู่)` : ''}`,
            data: { opened: docs.length, skipped }
        });
    } catch (error) {
        console.error('API Error POST /api/accessory-counts/open:', error);
        res.status(500).json({ success: false, message: 'เกิดข้อผิดพลาดในการเปิดนับสต็อก' });
    }
});

// POST /api/accessory-counts/close — ผู้ตรวจกด "ปิดนับสต็อก": ยกเลิกใบสถานะ "รอการนับสต็อก" ของสาขาที่เลือก
// ลบได้เฉพาะใบที่สาขายังไม่ได้นับ (ยังไม่มีผลนับ) — ใบที่ส่งผลแล้ว/รอตรวจ/ตรวจสอบใหม่/เสร็จสิ้น ไม่แตะ
router.post('/accessory-counts/close', async (req, res) => {
    try {
        if (!hasPerm(req, 'audit_accessory_stock')) {
            return res.status(403).json({ success: false, message: 'คุณไม่มีสิทธิ์ปิดนับสต็อกอุปกรณ์เสริม' });
        }
        const ids = (Array.isArray(req.body.branch_ids) ? req.body.branch_ids : []).map(String).filter(id => mongoose.Types.ObjectId.isValid(id));
        if (!ids.length) return res.status(400).json({ success: false, message: 'กรุณาเลือกสาขาอย่างน้อย 1 สาขา' });
        const docs = await AccessoryCount.find({ branch_id: { $in: ids }, status: 'waiting' }).select('count_no branch_id').lean();
        if (!docs.length) return res.status(409).json({ success: false, message: 'สาขาที่เลือกไม่มีใบ "รอการนับสต็อก" ให้ปิด (อาจมีสาขานับแล้ว กรุณารีเฟรช)' });
        // กรอง status ซ้ำตอนลบ กันสาขาเพิ่งส่งผลนับระหว่างนี้
        const del = await AccessoryCount.deleteMany({ _id: { $in: docs.map(d => d._id) }, status: 'waiting' });
        const md = await mdCache.get();
        const names = docs.map(d => (md.maps.branches.get(String(d.branch_id)) || {}).name || '-').join(', ');
        await logActivity(req, 'DELETE', 'AccessoryCount', `ปิดนับสต็อกอุปกรณ์เสริม ${del.deletedCount} สาขา (${names})`, docs[0].count_no, docs[0]._id);
        res.status(200).json({ success: true, message: `ปิดนับสต็อก ${del.deletedCount} สาขาแล้ว`, data: { closed: del.deletedCount } });
    } catch (error) {
        console.error('API Error POST /api/accessory-counts/close:', error);
        res.status(500).json({ success: false, message: 'เกิดข้อผิดพลาดในการปิดนับสต็อก' });
    }
});

// POST /api/accessory-counts — ส่งใบนับใหม่ของสาขาผู้ใช้ (สถานะเริ่มต้น "กำลังรอตรวจสอบ")
router.post('/accessory-counts', async (req, res) => {
    try {
        if (!hasPerm(req, 'count_accessory_stock')) {
            return res.status(403).json({ success: false, message: 'คุณไม่มีสิทธิ์นับสต็อกอุปกรณ์เสริม' });
        }
        const branchId = req.user.branch_id;
        if (!branchId) return res.status(400).json({ success: false, message: 'บัญชีนี้ยังไม่ได้ผูกกับสาขา' });

        // ใบที่ยังไม่จบ (รอตรวจ/ตรวจสอบใหม่) ต้องปิดก่อน กันใบซ้อนกันจนผู้ตรวจสับสน
        const open = await AccessoryCount.findOne({ branch_id: branchId, status: { $in: ['waiting', 'pending', 'recheck'] } }).select('count_no status').lean();
        if (open) {
            const msg = open.status === 'waiting'
                ? `ผู้ตรวจเปิดใบนับ ${open.count_no} รอสาขานับอยู่ กรุณากด "นับสต็อกใหม่" ที่แถวนั้นแทนการสร้างใบใหม่`
                : open.status === 'recheck'
                ? `มีใบนับ ${open.count_no} ที่ต้องตรวจสอบใหม่อยู่ กรุณากด "จัดการ" ที่ใบนั้นแทนการสร้างใบใหม่`
                : `ใบนับ ${open.count_no} ยังรอตรวจสอบอยู่ ส่งใบใหม่ได้หลังผู้ตรวจดำเนินการแล้ว`;
            return res.status(409).json({ success: false, message: msg });
        }
        if ((await branchesCountedToday([branchId])).size) {
            return res.status(409).json({ success: false, message: 'สาขานี้มีใบนับอุปกรณ์เสริมของวันนี้แล้ว นับได้วันละ 1 รอบ ส่งใบใหม่ได้พรุ่งนี้' });
        }

        const parsed = parseAccCountItems(req.body.items);
        if (parsed.error) return res.status(400).json({ success: false, message: parsed.error });

        const accMap = await loadBranchAccessories(branchId, parsed.items.map(i => i.product_id));
        const items = [];
        for (const it of parsed.items) {
            const acc = accMap.get(it.product_id);
            if (!acc) return res.status(400).json({ success: false, message: 'รายการอุปกรณ์เสริมของสาขาเปลี่ยนไปแล้ว กรุณาเปิดฟอร์มใหม่' });
            items.push({ ...acc, counted_qty: it.counted_qty, note: it.note });
        }

        const doc = await AccessoryCount.create({
            count_no: genAccessoryCountNo(),
            branch_id: branchId,
            count_date: bangkokDateStr(),
            status: 'pending',
            items,
            note: cleanText(req.body.note, 500),
            counted_by: req.user.employee_id,
            submitted_at: new Date()
        });
        await logActivity(req, 'CREATE', 'AccessoryCount', `ส่งใบนับสต็อกอุปกรณ์เสริม ${doc.count_no} (${items.length} รายการ)`, doc.count_no, doc._id);
        res.status(201).json({ success: true, message: 'ส่งผลการนับสำเร็จ รอผู้ตรวจสอบ', data: { _id: doc._id, count_no: doc.count_no } });
    } catch (error) {
        console.error('API Error POST /api/accessory-counts:', error);
        res.status(500).json({ success: false, message: 'เกิดข้อผิดพลาดในการบันทึกผลการนับ' });
    }
});

// PUT /api/accessory-counts/:id — สาขานับใหม่ตามที่ผู้ตรวจส่งกลับ (เฉพาะสถานะ "ตรวจสอบใหม่" และใบของสาขาตัวเอง)
router.put('/accessory-counts/:id', async (req, res) => {
    try {
        if (!hasPerm(req, 'count_accessory_stock')) {
            return res.status(403).json({ success: false, message: 'คุณไม่มีสิทธิ์นับสต็อกอุปกรณ์เสริม' });
        }
        const branchId = req.user.branch_id;
        if (!branchId) return res.status(400).json({ success: false, message: 'บัญชีนี้ยังไม่ได้ผูกกับสาขา' });
        if (!mongoose.Types.ObjectId.isValid(req.params.id)) return res.status(404).json({ success: false, message: 'ไม่พบใบนับนี้' });

        const doc = await AccessoryCount.findOne({ _id: req.params.id, branch_id: branchId }).lean();
        if (!doc) return res.status(404).json({ success: false, message: 'ไม่พบใบนับนี้ในสาขาของคุณ' });
        const wasWaiting = doc.status === 'waiting';
        if (doc.status !== 'recheck' && !wasWaiting) {
            return res.status(409).json({ success: false, message: 'แก้ไขได้เฉพาะใบที่สถานะ "รอการนับสต็อก" หรือ "ตรวจสอบใหม่" เท่านั้น' });
        }

        const parsed = parseAccCountItems(req.body.items);
        if (parsed.error) return res.status(400).json({ success: false, message: parsed.error });

        let items;
        if (wasWaiting) {
            // ใบที่ผู้ตรวจเพิ่งเปิดยังไม่มีรายการ — ถ่ายรายการและสต็อกในระบบของสาขา ณ ตอนส่ง
            const accMap = await loadBranchAccessories(branchId, parsed.items.map(i => i.product_id));
            items = [];
            for (const it of parsed.items) {
                const acc = accMap.get(it.product_id);
                if (!acc) return res.status(400).json({ success: false, message: 'รายการอุปกรณ์เสริมของสาขาเปลี่ยนไปแล้ว กรุณาเปิดฟอร์มใหม่' });
                items.push({ ...acc, counted_qty: it.counted_qty, note: it.note });
            }
        } else {
            // นับใหม่เฉพาะรายการเดิมในใบ และต้องครบทุกรายการ
            const byId = new Map(parsed.items.map(i => [i.product_id, i]));
            if (byId.size !== doc.items.length || doc.items.some(it => !byId.has(String(it.product_id)))) {
                return res.status(400).json({ success: false, message: 'รายการในใบนับไม่ตรงกับใบเดิม กรุณาเปิดหน้าต่างใหม่' });
            }
            // สต็อกในระบบเปลี่ยนได้ระหว่างรอ (มีขาย/โอน) — ถ่ายค่าใหม่ ณ ตอนส่ง ให้เทียบกับของที่เพิ่งนับ
            const qtyMap = await loadBranchQtyMap(branchId, doc.items.map(it => it.product_id));
            items = doc.items.map(it => {
                const n = byId.get(String(it.product_id));
                return { ...it, counted_qty: n.counted_qty, note: n.note, system_qty: qtyMap.get(String(it.product_id)) || 0 };
            });
        }

        // จองสถานะแบบ atomic กันกดส่งซ้ำ
        const set = {
            items, status: 'pending', count_date: bangkokDateStr(), submitted_at: new Date(),
            note: cleanText(req.body.note !== undefined ? req.body.note : doc.note, 500)
        };
        if (wasWaiting) set.counted_by = req.user.employee_id;
        const updated = await AccessoryCount.findOneAndUpdate(
            { _id: doc._id, branch_id: branchId, status: doc.status },
            { $set: set },
            { new: true }
        ).lean();
        if (!updated) return res.status(409).json({ success: false, message: 'ใบนับนี้ถูกดำเนินการไปแล้ว กรุณารีเฟรช' });

        await logActivity(req, 'UPDATE', 'AccessoryCount', `${wasWaiting ? 'ส่งผลนับ' : 'ส่งผลนับใหม่'}ใบนับอุปกรณ์เสริม ${doc.count_no}`, doc.count_no, doc._id);
        res.status(200).json({ success: true, message: wasWaiting ? 'ส่งผลการนับสำเร็จ รอผู้ตรวจสอบ' : 'ส่งผลการนับใหม่สำเร็จ รอผู้ตรวจสอบ' });
    } catch (error) {
        console.error('API Error PUT /api/accessory-counts/:id:', error);
        res.status(500).json({ success: false, message: 'เกิดข้อผิดพลาดในการบันทึกผลการนับ' });
    }
});

// PUT /api/accessory-counts/:id/review — ผู้ตรวจบันทึกผล: action = 'done' (เสร็จสิ้น) | 'recheck' (ตรวจสอบใหม่)
// body.items = [{ _id, moved_qty, review_note, deduction_amount }] — หักเงินกรอกได้เฉพาะรายการที่ขาด
router.put('/accessory-counts/:id/review', async (req, res) => {
    try {
        if (!hasPerm(req, 'audit_accessory_stock')) {
            return res.status(403).json({ success: false, message: 'คุณไม่มีสิทธิ์ตรวจนับสต็อกอุปกรณ์เสริม' });
        }
        if (!mongoose.Types.ObjectId.isValid(req.params.id)) return res.status(404).json({ success: false, message: 'ไม่พบใบนับนี้' });
        const action = String(req.body.action || '');
        if (action !== 'done' && action !== 'recheck') return res.status(400).json({ success: false, message: 'การดำเนินการไม่ถูกต้อง' });

        const doc = await AccessoryCount.findById(req.params.id).lean();
        if (!doc) return res.status(404).json({ success: false, message: 'ไม่พบใบนับนี้' });
        if (doc.status !== 'pending') {
            return res.status(409).json({ success: false, message: `ใบนับนี้สถานะ "${ACC_COUNT_STATUS_LABEL[doc.status]}" แล้ว ตรวจได้เฉพาะใบที่กำลังรอตรวจสอบ` });
        }

        const isBlank = (v) => v === '' || v === undefined || v === null;
        const input = new Map((Array.isArray(req.body.items) ? req.body.items : []).map(i => [String(i && i._id), i || {}]));
        const items = [];
        for (const it of doc.items) {
            const inp = input.get(String(it._id)) || {};
            const label = it.product_name;
            const moved = isBlank(inp.moved_qty) ? 0 : Number(inp.moved_qty);
            if (!Number.isInteger(moved) || moved < 0) {
                return res.status(400).json({ success: false, message: `จำนวนย้ายสินค้าของ ${label} ต้องเป็นจำนวนเต็มตั้งแต่ 0 ขึ้นไป` });
            }
            const deduction = isBlank(inp.deduction_amount) ? 0 : Number(inp.deduction_amount);
            if (!Number.isFinite(deduction) || deduction < 0) {
                return res.status(400).json({ success: false, message: `ยอดหักเงินของ ${label} ต้องเป็นตัวเลขตั้งแต่ 0 ขึ้นไป` });
            }
            if (accCountResult(it).result !== 'short' && deduction > 0) {
                return res.status(400).json({ success: false, message: `${label} ไม่ได้ขาด จึงกรอกหักเงินไม่ได้` });
            }
            items.push({ ...it, moved_qty: moved, review_note: cleanText(inp.review_note, 300), deduction_amount: Math.round(deduction * 100) / 100 });
        }

        const updated = await AccessoryCount.findOneAndUpdate(
            { _id: doc._id, status: 'pending' },
            { $set: { items, status: action, reviewed_by: req.user.employee_id || null, reviewed_at: new Date() } },
            { new: true }
        ).lean();
        if (!updated) return res.status(409).json({ success: false, message: 'ใบนับนี้ถูกดำเนินการไปแล้ว กรุณารีเฟรช' });

        const short = items.filter(i => accCountResult(i).result === 'short').length;
        const over = items.filter(i => accCountResult(i).result === 'over').length;
        const totalDeduct = items.reduce((s, i) => s + (i.deduction_amount || 0), 0);
        const md = await mdCache.get();
        const branch = md.maps.branches.get(String(doc.branch_id));
        await logActivity(
            req, action === 'done' ? 'APPROVE' : 'UPDATE', 'AccessoryCount',
            `${action === 'done' ? 'ตรวจนับเสร็จสิ้น' : 'ส่งกลับให้ตรวจสอบใหม่'} ใบนับอุปกรณ์เสริม ${doc.count_no} สาขา ${branch ? branch.name : '-'} (ขาด ${short} · เกิน ${over}${totalDeduct ? ` · หักเงิน ${totalDeduct.toLocaleString('th-TH')} บาท` : ''})`,
            doc.count_no, doc._id,
            {
                items: items
                    .filter(i => accCountResult(i).result !== 'ok' || i.moved_qty || i.deduction_amount)
                    .map(i => ({ product_name: i.product_name, counted_qty: i.counted_qty, system_qty: i.system_qty, moved_qty: i.moved_qty, deduction_amount: i.deduction_amount }))
            }
        );
        res.status(200).json({ success: true, message: action === 'done' ? 'บันทึกผลตรวจนับเสร็จสิ้น' : 'ส่งกลับให้สาขาตรวจสอบใหม่แล้ว' });
    } catch (error) {
        console.error('API Error PUT /api/accessory-counts/:id/review:', error);
        res.status(500).json({ success: false, message: 'เกิดข้อผิดพลาดในการบันทึกผลตรวจนับ' });
    }
});

module.exports = router;
