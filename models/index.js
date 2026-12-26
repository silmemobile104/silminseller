const mongoose = require('mongoose');
const Member = require('./member');

// ตัวดักจดสำเนายอดบัญชีอัตโนมัติเมื่อเอกสารต้นทางเปลี่ยน — ต้องลงทะเบียนก่อนสร้างโมเดลด้านล่างทั้งหมด (utils/accountHooks.js)
mongoose.plugin(require('../utils/accountHooks').plugin);

// 1. Branch (สาขา)
const branchSchema = new mongoose.Schema({
    name: { type: String, required: true }, // ชื่อสาขา
    address: { type: String }, // ที่อยู่
    phone: { type: String }, // เบอร์โทรติดต่อ
    monthly_target_units: { type: Number, default: 0, min: 0 }, // เป้าหมายจำนวนเครื่องที่ขายได้ต่อเดือน (หลัก) · 0 = ยังไม่ตั้งเป้า
    monthly_target: { type: Number, default: 0, min: 0 } // เป้าหมายยอดขายต่อเดือน (บาท) — ข้อมูลเสริม · 0 = ยังไม่ตั้งเป้า
}, { timestamps: true });
const Branch = mongoose.model('Branch', branchSchema, 'branch');

// 2. Role (ระดับสิทธิ์ & Permissions)
const roleSchema = new mongoose.Schema({
    name: { type: String, required: true, unique: true }, // ชื่อตำแหน่ง
    permissions: {
        view_dashboard: { type: Boolean, default: false },   // อนุญาตให้ดูแดชบอร์ด
        manage_stock: { type: Boolean, default: false },     // อนุญาตให้จัดการสต็อก
        delete_stock: { type: Boolean, default: false },     // อนุญาตให้ลบสินค้า
        do_pos: { type: Boolean, default: false },           // อนุญาตให้ขายสินค้า (POS)
        // อนุญาตดูประวัติการขาย — เดิมผูกกับ do_pos จึงจงใจไม่ใส่ default:
        // ถ้าใส่ default:false บทบาทเก่าที่ยังไม่มีฟิลด์นี้จะถูกอ่านเป็น false ทันที แล้วพนักงานขายจะหาประวัติการขายไม่เจอ
        // ค่าเริ่มต้นของบทบาทเก่ายกมาจาก do_pos ใน seedDefaultRoles และ fallback ตอน login อีกชั้น
        view_sales_history: { type: Boolean },
        manage_personnel: { type: Boolean, default: false }, // อนุญาตให้จัดการพนักงาน
        manage_branches: { type: Boolean, default: false },  // อนุญาตให้จัดการสาขา
        manage_settings: { type: Boolean, default: false },  // อนุญาตให้ตั้งค่าระบบ
        manage_roles: { type: Boolean, default: false },      // อนุญาตให้จัดการสิทธิ์
        filter_stock_branch: { type: Boolean, default: false }, // อนุญาตกรองสาขาในเมนูจัดการสต็อก
        cancel_sale: { type: Boolean, default: false },      // อนุญาตให้ยกเลิกบิลขาย
        report_arrival: { type: Boolean, default: false },   // แจ้งของถึงสาขา
        approve_import: { type: Boolean, default: false },   // อนุมัตินำเข้าสต็อก
        manage_po: { type: Boolean, default: false },        // จัดการ PO (สร้าง/ดูทั้งหมด)
        // การชำระเงินระบบสั่งซื้อ (เห็นคอลัมน์การชำระเงิน + ปุ่มจ่ายเงิน และบันทึกจ่ายเงินใบสั่งซื้อได้)
        // เดิมการจ่ายเงิน PO ผูกกับ manage_finance — จงใจไม่ใส่ default ด้วยเหตุผลเดียวกับ view_sales_history
        // ค่าของบทบาทเก่ายกมาจาก manage_finance ใน seedDefaultRoles และ fallback ตอน login อีกชั้น
        pay_po: { type: Boolean },
        // ดูแดชบอร์ดระบบสั่งซื้อ (หน้าแรกของเมนู #accounting-po) — จงใจไม่ใส่ default เหมือน pay_po
        // ค่าของบทบาทเก่ายกมาจาก manage_po (ใครเข้าเมนูระบบสั่งซื้อได้อยู่แล้วก็เห็นแดชบอร์ด)
        view_po_dashboard: { type: Boolean },
        receive_po: { type: Boolean, default: false },       // ตรวจรับ PO (ที่สาขา)
        manage_transfers: { type: Boolean, default: false }, // โอนย้ายสินค้า
        // ระบบเบิกสินค้า 3 เมนู — เดิมผูกกับ manage_stock / manage_po / manage_transfers ตามลำดับ
        // จงใจไม่ใส่ default เหตุผลเดียวกับ view_sales_history: บทบาทเก่ายกค่าจากสิทธิ์เดิมใน seedDefaultRoles และ fallback ตอน login อีกชั้น
        request_stock: { type: Boolean },          // แจ้งเบิกสินค้า (#stock-request) — ยกจาก manage_stock
        manage_stock_requests: { type: Boolean },  // จัดการคำขอเบิก (#stock-request-manage) — ยกจาก manage_po
        prepare_stock_requests: { type: Boolean }, // รายการเตรียมส่ง (#stock-request-tech) — ยกจาก manage_transfers
        // นับ/ตรวจนับสต็อกอุปกรณ์เสริม — จงใจไม่ใส่ default เหตุผลเดียวกับข้างบน (ยกค่าจาก do_stock_audit / manage_stock_audit)
        count_accessory_stock: { type: Boolean },  // นับสต็อกอุปกรณ์เสริม (#accessory-count) — ยกจาก do_stock_audit
        audit_accessory_stock: { type: Boolean },  // ตรวจนับสต็อกอุปกรณ์เสริม (#accessory-count-review) — ยกจาก manage_stock_audit
        manage_finance: { type: Boolean, default: false },   // อนุญาตให้จัดการระบบบัญชีและการเงิน
        view_audit_logs: { type: Boolean, default: false },  // อนุญาตดูประวัติกิจกรรมระบบ
        view_branch_inventory: { type: Boolean, default: false }, // อนุญาตดูสินค้าในสาขา
        view_daily_summary: { type: Boolean, default: true }, // อนุญาตให้ดูรายงานสรุปยอดขายรายวัน
        manage_stock_audit: { type: Boolean, default: false }, // อนุญาตให้ตรวจสอบและอนุมัติผลการตรวจนับสต็อกประจำวัน
        do_stock_audit: { type: Boolean, default: false }, // อนุญาตให้ตรวจนับสต็อกประจำวัน
        manage_deposits: { type: Boolean, default: false }, // อนุญาตให้จัดการมัดจำสินค้า
        manage_database: { type: Boolean, default: false }, // อนุญาตให้ดูแคตตาล็อกฐานข้อมูล (อ่านอย่างเดียว)
        verify_orders: { type: Boolean, default: false } // อนุญาตให้ตรวจสอบออเดอร์ + จัดการไฟแนนซ์ (ฝ่ายบัญชี)
    }
}, { timestamps: true });
const Role = mongoose.model('Role', roleSchema, 'role');

// Seed Default Roles (สร้างข้อมูลสิทธิ์เริ่มต้น)
const seedDefaultRoles = async () => {
    const defaults = [
        {
            name: 'แอดมิน',
            permissions: {
                view_dashboard: true, manage_stock: true, delete_stock: true,
                do_pos: true, view_sales_history: true, manage_personnel: true, manage_branches: true,
                manage_settings: true, manage_roles: true, filter_stock_branch: true, cancel_sale: true,
                report_arrival: true, approve_import: true, manage_po: true, pay_po: true, view_po_dashboard: true, receive_po: true,
                manage_transfers: true, manage_finance: true, view_audit_logs: true, view_branch_inventory: true,
                view_daily_summary: true, manage_stock_audit: true, do_stock_audit: true, manage_deposits: true,
                manage_database: true, verify_orders: true,
                request_stock: true, manage_stock_requests: true, prepare_stock_requests: true,
                count_accessory_stock: true, audit_accessory_stock: true
            }
        },
        {
            name: 'ผู้จัดการ',
            permissions: {
                view_dashboard: true, manage_stock: true, delete_stock: true,
                do_pos: true, view_sales_history: true, manage_personnel: true, manage_branches: true,
                manage_settings: true, manage_roles: false, filter_stock_branch: true, cancel_sale: true,
                report_arrival: true, approve_import: false, manage_po: true, pay_po: true, view_po_dashboard: true, receive_po: true,
                manage_transfers: true, manage_finance: true, view_audit_logs: true, view_branch_inventory: true,
                view_daily_summary: true, manage_stock_audit: true, do_stock_audit: true, manage_deposits: true,
                manage_database: false, verify_orders: true
            }
        },
        {
            name: 'พนักงานขาย',
            permissions: {
                view_dashboard: false, manage_stock: true, delete_stock: false,
                do_pos: true, view_sales_history: true, manage_personnel: false, manage_branches: false,
                manage_settings: false, manage_roles: false, filter_stock_branch: false, cancel_sale: false,
                report_arrival: true, approve_import: false, manage_po: false, pay_po: false, view_po_dashboard: false, receive_po: true,
                manage_transfers: false, manage_finance: false, view_audit_logs: false, view_branch_inventory: false,
                view_daily_summary: true, manage_stock_audit: false, do_stock_audit: true, manage_deposits: true,
                manage_database: false, verify_orders: false
            }
        }
    ];

    let inserted = 0;
    let updated = 0;
    for (const r of defaults) {
        const existing = await Role.findOne({ name: r.name });
        if (!existing) {
            await Role.create(r);
            inserted++;
        } else {
            let changed = false;
            for (const key of Object.keys(r.permissions)) {
                if (existing.permissions[key] === undefined || existing.permissions[key] === null) {
                    existing.permissions[key] = r.permissions[key];
                    changed = true;
                }
            }
            // Always ensure Admin has all true just in case
            if (r.name === 'แอดมิน') {
                existing.permissions.report_arrival = true;
                existing.permissions.approve_import = true;
                existing.permissions.manage_po = true;
                existing.permissions.receive_po = true;
                existing.permissions.manage_transfers = true;
                existing.permissions.manage_finance = true;
                existing.permissions.view_audit_logs = true;
                existing.permissions.view_branch_inventory = true;
                existing.permissions.manage_stock_audit = true;
                existing.permissions.do_stock_audit = true;
                existing.permissions.manage_deposits = true;
                existing.permissions.manage_database = true;
                existing.permissions.verify_orders = true;
                existing.permissions.view_sales_history = true;
                existing.permissions.pay_po = true;
                existing.permissions.view_po_dashboard = true;
                existing.permissions.request_stock = true;
                existing.permissions.manage_stock_requests = true;
                existing.permissions.prepare_stock_requests = true;
                existing.permissions.count_accessory_stock = true;
                existing.permissions.audit_accessory_stock = true;
                changed = true;
            }
            // Ensure ผู้จัดการ gets manage_stock_audit & do_stock_audit
            if (r.name === 'ผู้จัดการ') {
                if (existing.permissions.manage_stock_audit === undefined || existing.permissions.manage_stock_audit === null) {
                    existing.permissions.manage_stock_audit = true;
                    changed = true;
                }
                if (existing.permissions.do_stock_audit === undefined || existing.permissions.do_stock_audit === null) {
                    existing.permissions.do_stock_audit = true;
                    changed = true;
                }
                // Ensure ผู้จัดการ gets manage_deposits
                if (!existing.permissions.manage_deposits) {
                    existing.permissions.manage_deposits = true;
                    changed = true;
                }
            }
            // Ensure พนักงานขาย gets manage_deposits
            if (r.name === 'พนักงานขาย') {
                if (!existing.permissions.manage_deposits) {
                    existing.permissions.manage_deposits = true;
                    changed = true;
                }
            }
            if (changed) {
                await existing.save();
                updated++;
            }
        }
    }
    // บทบาทที่สร้างเองก่อนมีสิทธิ์ "ดูประวัติการขาย" — ยกค่าจาก do_pos มาให้ (เดิมเมนูนี้ผูกกับ do_pos)
    // ใครเคยเห็นประวัติการขายก็ยังเห็นเหมือนเดิม ไม่มีใครเสียสิทธิ์ไปเงียบๆ ตอนอัปเดต
    // แยกเป็นสองคำสั่งธรรมดา ไม่ใช้ update pipeline — Mongoose 9 ปฏิเสธ pipeline ถ้าไม่ตั้ง updatePipeline
    // ลำดับสำคัญ: ตั้ง true ให้คนที่มี do_pos ก่อน แล้วที่เหลือ (ยังไม่มีฟิลด์) ค่อยเป็น false
    const salesHistoryOn = await Role.updateMany(
        { 'permissions.view_sales_history': { $exists: false }, 'permissions.do_pos': true },
        { $set: { 'permissions.view_sales_history': true } }
    );
    const salesHistoryOff = await Role.updateMany(
        { 'permissions.view_sales_history': { $exists: false } },
        { $set: { 'permissions.view_sales_history': false } }
    );
    const salesHistoryMigrated = salesHistoryOn.modifiedCount + salesHistoryOff.modifiedCount;
    if (salesHistoryMigrated > 0) {
        console.log(`[SEED] เพิ่มสิทธิ์ดูประวัติการขายให้บทบาทเดิม ${salesHistoryMigrated} บทบาท (ยกค่าจาก do_pos)`);
    }

    // บทบาทที่สร้างก่อนมีสิทธิ์ "การชำระเงินระบบสั่งซื้อ" — ยกค่าจาก manage_finance (เดิมการจ่ายเงิน PO ผูกกับสิทธิ์นี้)
    const payPoOn = await Role.updateMany(
        { 'permissions.pay_po': { $exists: false }, 'permissions.manage_finance': true },
        { $set: { 'permissions.pay_po': true } }
    );
    const payPoOff = await Role.updateMany(
        { 'permissions.pay_po': { $exists: false } },
        { $set: { 'permissions.pay_po': false } }
    );
    const payPoMigrated = payPoOn.modifiedCount + payPoOff.modifiedCount;
    if (payPoMigrated > 0) {
        console.log(`[SEED] เพิ่มสิทธิ์การชำระเงินระบบสั่งซื้อให้บทบาทเดิม ${payPoMigrated} บทบาท (ยกค่าจาก manage_finance)`);
    }

    // บทบาทที่สร้างก่อนมีสิทธิ์ "แดชบอร์ดระบบสั่งซื้อ" — ยกค่าจาก manage_po
    const poDashOn = await Role.updateMany(
        { 'permissions.view_po_dashboard': { $exists: false }, 'permissions.manage_po': true },
        { $set: { 'permissions.view_po_dashboard': true } }
    );
    const poDashOff = await Role.updateMany(
        { 'permissions.view_po_dashboard': { $exists: false } },
        { $set: { 'permissions.view_po_dashboard': false } }
    );
    const poDashMigrated = poDashOn.modifiedCount + poDashOff.modifiedCount;
    if (poDashMigrated > 0) {
        console.log(`[SEED] เพิ่มสิทธิ์แดชบอร์ดระบบสั่งซื้อให้บทบาทเดิม ${poDashMigrated} บทบาท (ยกค่าจาก manage_po)`);
    }

    // บทบาทที่สร้างก่อนมีสิทธิ์ระบบเบิกสินค้าแยก 3 ข้อ — ยกค่าจากสิทธิ์ที่เมนูนั้นเคยผูกอยู่ ใครเคยเห็นเมนูไหนก็ยังเห็นเหมือนเดิม
    // (บทบาทเริ่มต้น "ผู้จัดการ" / "พนักงานขาย" ไม่ได้ใส่ค่าไว้ใน defaults ข้างบนโดยตั้งใจ ให้ยกค่าจากสิทธิ์ที่แก้ไว้จริงในฐานข้อมูล)
    const stockRequestPerms = [
        ['request_stock', 'manage_stock', 'แจ้งเบิกสินค้า'],
        ['manage_stock_requests', 'manage_po', 'จัดการคำขอเบิก'],
        ['prepare_stock_requests', 'manage_transfers', 'รายการเตรียมส่ง'],
        ['count_accessory_stock', 'do_stock_audit', 'นับสต็อกอุปกรณ์เสริม'],
        ['audit_accessory_stock', 'manage_stock_audit', 'ตรวจนับสต็อกอุปกรณ์เสริม']
    ];
    for (const [key, fromKey, label] of stockRequestPerms) {
        const on = await Role.updateMany(
            { [`permissions.${key}`]: { $exists: false }, [`permissions.${fromKey}`]: true },
            { $set: { [`permissions.${key}`]: true } }
        );
        const off = await Role.updateMany(
            { [`permissions.${key}`]: { $exists: false } },
            { $set: { [`permissions.${key}`]: false } }
        );
        const migrated = on.modifiedCount + off.modifiedCount;
        if (migrated > 0) console.log(`[SEED] เพิ่มสิทธิ์${label}ให้บทบาทเดิม ${migrated} บทบาท (ยกค่าจาก ${fromKey})`);
    }

    if (inserted > 0 || updated > 0) {
        console.log(`[SEED] จัดการข้อมูลระดับสิทธิ์เริ่มต้นสำเร็จ (เพิ่ม: ${inserted}, อัพเดท: ${updated})`);
    }
};

// 3. Employee (พนักงาน)
const employeeSchema = new mongoose.Schema({
    name: { type: String, required: true }, // ชื่อ-นามสกุล
    emp_id: { type: String, required: true, unique: true }, // รหัสพนักงาน (ใช้เป็น username)
    password: { type: String, required: true }, // รหัสผ่าน (hashed with bcrypt)
    role: { type: String, default: 'พนักงานขาย' }, // ระดับสิทธิ์ (ดึงจาก Role collection)
    branch_id: { type: mongoose.Schema.Types.ObjectId, ref: 'Branch' }, // สังกัดสาขา
    status: { type: String, enum: ['ปกติ', 'ระงับ'], default: 'ปกติ' } // สถานะบัญชี (ปกติ / ระงับ)
}, { timestamps: true });
const Employee = mongoose.model('Employee', employeeSchema, 'employee');

// 4. ProductType (ประเภทสินค้า: iPhone, iPad, อุปกรณ์เสริม)
const productTypeSchema = new mongoose.Schema({
    name: { type: String, required: true, unique: true }
});
const ProductType = mongoose.model('ProductType', productTypeSchema, 'producttype');

// 5. ProductUnit (หน่วยนับ: เครื่อง, ชิ้น)
const productUnitSchema = new mongoose.Schema({
    name: { type: String, required: true, unique: true }
});
const ProductUnit = mongoose.model('ProductUnit', productUnitSchema, 'productunit');

// 6. ProductColor (สี: ดำ, ขาว, เทา)
const productColorSchema = new mongoose.Schema({
    name: { type: String, required: true, unique: true },
    // รหัสสี hex (#RRGGBB) — ตั้งไว้แล้วชนะตารางเดาสีจากชื่อใน resolveProductColorHex ของ script.js
    color_code: { type: String, default: '' }
});
const ProductColor = mongoose.model('ProductColor', productColorSchema, 'productcolor');

// 7. ProductCapacity (ความจุ: 64GB, 128GB...)
const productCapacitySchema = new mongoose.Schema({
    name: { type: String, required: true, unique: true }
});
const ProductCapacity = mongoose.model('ProductCapacity', productCapacitySchema, 'productcapacity');

// 8. ProductCondition (สภาพ: มือ1, มือ2)
const productConditionSchema = new mongoose.Schema({
    name: { type: String, required: true, unique: true }
});
const ProductCondition = mongoose.model('ProductCondition', productConditionSchema, 'productcondition');

// 9. ProductName (ชื่อสินค้า)
const productNameSchema = new mongoose.Schema({
    name: { type: String, required: true, unique: true },
    code: { type: String },
    // หมวดหมู่ของชื่อสินค้า — ใบสั่งซื้อใช้กรองชื่อตามหมวดที่เลือก (ไม่บังคับ: ชื่อที่ยังไม่ผูกแสดงให้ทุกหมวด)
    type_id: { type: mongoose.Schema.Types.ObjectId, ref: 'ProductType', default: null }
});
const ProductName = mongoose.model('ProductName', productNameSchema, 'productname');

// 10. Supplier (ผู้จัดจำหน่าย)
const supplierSchema = new mongoose.Schema({
    name: { type: String, required: true },
    // รหัสผู้จัดจำหน่าย (ไม่บังคับ) — รายเดิมเป็นค่าว่าง, ถ้ากรอกต้องไม่ซ้ำกับรายอื่น (ตรวจที่ routes/api.js)
    code: { type: String, default: '', trim: true },
    // วงเงินเครดิตที่ซื้อจากผู้จัดจำหน่ายรายนี้ได้ (บาท) — บังคับตอนเพิ่มใหม่ผ่านหน้าตั้งค่า
    // รายเดิมที่สร้างก่อนมีฟิลด์นี้เป็น null = ยังไม่ได้ตั้งวงเงิน
    credit_limit: { type: Number, default: null, min: 0 },
    // กรณีเคลมสินค้ากับผู้จัดจำหน่ายรายนี้ — 1 ราย อยู่ได้กรณีเดียว (เก็บเป็นฟิลด์เดียวจึงซ้ำกันไม่ได้)
    // goods = ได้รับสินค้า, cash = ได้รับเงินสด, discount = ได้รับส่วนลด, null = ยังไม่กำหนด
    claim_type: { type: String, enum: ['goods', 'cash', 'discount', null], default: null }
}, { timestamps: true });
// กันรหัสซ้ำอีกชั้นที่ฐานข้อมูล (กรณีสองคนบันทึกพร้อมกัน) — ไม่สนตัวพิมพ์เล็ก-ใหญ่, รายที่ไม่มีรหัสไม่นับ
supplierSchema.index({ code: 1 }, { unique: true, collation: { locale: 'en', strength: 2 }, partialFilterExpression: { code: { $gt: '' } }, name: 'supplier_code_unique' });
const Supplier = mongoose.model('Supplier', supplierSchema, 'supplier');

// Partner (ทะเบียนคู่ค้า) — ผู้จัดจำหน่าย / ลูกค้าองค์กร / ทั้งสองอย่าง เก็บข้อมูลติดต่อและเลขผู้เสียภาษี
// แยกจาก Supplier (ผู้จัดจำหน่ายที่ใช้ซื้อสินค้า/เคลม/วงเงินเครดิต) โดยตั้งใจ: แก้ทะเบียนคู่ค้าแล้ว PO/สต็อก/เคลมไม่กระทบ
// supplier_id = ผูกกับผู้จัดจำหน่ายเดิม (ถ้ามาจากปุ่ม "ดึงจากผู้จัดจำหน่าย") ไม่บังคับ
const partnerSchema = new mongoose.Schema({
    name: { type: String, required: true, trim: true },
    partner_type: { type: String, enum: ['supplier', 'customer', 'both'], default: 'supplier' },
    tax_id: { type: String, default: '', trim: true },
    contact_name: { type: String, default: '', trim: true },
    phone: { type: String, default: '', trim: true },
    email: { type: String, default: '', trim: true },
    address: { type: String, default: '', trim: true },
    note: { type: String, default: '', trim: true },
    is_active: { type: Boolean, default: true },
    supplier_id: { type: mongoose.Schema.Types.ObjectId, ref: 'Supplier', default: null },
    created_by: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee' }
}, { timestamps: true });
partnerSchema.index({ name: 1 });
partnerSchema.index({ tax_id: 1 });
partnerSchema.index({ supplier_id: 1 });
const Partner = mongoose.model('Partner', partnerSchema, 'partner');

// 11. Product (ข้อมูลสินค้าหลัก)
const productSchema = new mongoose.Schema({
    product_code: { type: String, index: true }, // รหัสสินค้า / SKU
    supplier_id: { type: mongoose.Schema.Types.ObjectId, ref: 'Supplier' }, // ผู้จัดจำหน่าย
    name: { type: String, required: true }, // ชื่อสินค้า
    cost_price: { type: Number, required: true }, // ราคาต้นทุน
    selling_price: { type: Number, required: true }, // ราคาขาย

    // Reference IDs (เชื่อมโยงกับ Master Data)
    type_id: { type: mongoose.Schema.Types.ObjectId, ref: 'ProductType', required: true },
    unit_id: { type: mongoose.Schema.Types.ObjectId, ref: 'ProductUnit' },
    color_id: { type: mongoose.Schema.Types.ObjectId, ref: 'ProductColor' },
    capacity_id: { type: mongoose.Schema.Types.ObjectId, ref: 'ProductCapacity' },
    condition_id: { type: mongoose.Schema.Types.ObjectId, ref: 'ProductCondition' },

    // ชนิดโมเดลของเครื่องมือสอง: 'ไทย' | 'นอก' | '' (มือ1/ไม่ระบุ) — ติดมาจากใบสั่งซื้อตอนนำเข้า
    model_origin: { type: String, enum: ['ไทย', 'นอก', ''], default: '' },

    // ERP: Stock per branch (คงเหลือแยกตามสาขา)
    stock_balances: [{
        branch_id: { type: mongoose.Schema.Types.ObjectId, ref: 'Branch', required: true },
        quantity: { type: Number, default: 0 },
        imeis: [{ type: String }]
    }]

}, { timestamps: true });
// ใช้กรองสินค้าตามสาขาใน GET /api/products และ createdAt ใช้ sort ล่าสุดก่อนของ list เดียวกัน
productSchema.index({ 'stock_balances.branch_id': 1 });
productSchema.index({ createdAt: -1 });
const Product = mongoose.model('Product', productSchema, 'product');

// 11.1 Movement Ledger (บันทึกการเคลื่อนไหวสินค้า)
const movementSchema = new mongoose.Schema({
    product_id: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true },
    imei: { type: String, default: '' },
    action: { type: String, required: true },
    from_branch: { type: mongoose.Schema.Types.ObjectId, ref: 'Branch', default: null },
    to_branch: { type: mongoose.Schema.Types.ObjectId, ref: 'Branch', default: null },
    reference_no: { type: String, default: '' },
    transit_hours: { type: Number, default: 0 },
    quantity: { type: Number, default: 0 },
    created_by: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee', required: true },
    created_at: { type: Date, default: Date.now }
}, { timestamps: true });
movementSchema.index({ product_id: 1 });
movementSchema.index({ from_branch: 1 });
movementSchema.index({ to_branch: 1 });
movementSchema.index({ created_at: -1 });
const Movement = mongoose.model('Movement', movementSchema, 'movement');

// 11.2 StockIssue (ใบจ่ายออกสินค้า — ตัดสต็อกที่ไม่ใช่การขาย/โอน เช่น ชำรุด สูญหาย ส่งซ่อม ใช้ภายใน)
// หนึ่งใบ = หนึ่งครั้งที่กดบันทึก จ่ายได้ทีละชิ้น (mode 'single') หรือหลายชิ้น (mode 'multi')
const stockIssueSchema = new mongoose.Schema({
    issue_no: { type: String, required: true, unique: true },
    branch_id: { type: mongoose.Schema.Types.ObjectId, ref: 'Branch', required: true },
    mode: { type: String, enum: ['single', 'multi'], default: 'single' },
    reason: { type: String, required: true }, // หมายเหตุการจ่ายออก
    is_claim: { type: Boolean, default: false }, // เป็นการส่งเคลมผู้จัดจำหน่าย — มีใบเคลมผูกอยู่ (collection claim)
    items: [{
        product_id: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true },
        product_code: { type: String, default: '' },
        product_name: { type: String, default: '' },
        color_name: { type: String, default: '' },
        capacity_name: { type: String, default: '' }, // ความจุ ณ วันจ่ายออก (ใช้เป็นค่าเริ่มต้นตอนปิดเคลม)
        // เครื่อง = มี IMEI จำนวน 1 / อุปกรณ์เสริม = ไม่มี IMEI ระบุเป็นจำนวน (ใบเก่าไม่มีฟิลด์นี้ = เครื่อง)
        item_kind: { type: String, enum: ['device', 'accessory'], default: 'device' },
        imei: { type: String, default: '' },
        quantity: { type: Number, default: 1 },
        supplier_id: { type: mongoose.Schema.Types.ObjectId, ref: 'Supplier', default: null },
        supplier_name: { type: String, default: '' }, // เก็บชื่อไว้ตอนจ่ายออก กันชื่อเปลี่ยนภายหลัง
        // กรณีเคลมของชิ้นนี้ (เลือกต่อชิ้น): goods = ได้รับสินค้า, cash = ได้รับเงินสด, discount = ได้รับส่วนลด,
        // loss = จ่ายออกเปล่า (ขาดทุน ไม่เปิดใบเคลม), null = ใบเก่าก่อนมีการเลือกต่อชิ้น
        claim_type: { type: String, enum: ['goods', 'cash', 'discount', 'loss', null], default: null },
        cost_price: { type: Number, default: 0 } // ต้นทุนต่อหน่วย
    }],
    total_qty: { type: Number, default: 0 },
    total_cost: { type: Number, default: 0 }, // มูลค่าต้นทุนรวมของใบ
    created_by: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee', required: true },
    created_by_name: { type: String, default: '' }
}, { timestamps: true });
stockIssueSchema.index({ branch_id: 1, createdAt: -1 });
stockIssueSchema.index({ 'items.imei': 1 });
const StockIssue = mongoose.model('StockIssue', stockIssueSchema, 'stockissue');

// 11.2.1 StockAdjustment (บันทึกการปรับสต็อกตรงจากหน้าจัดการสต็อก) — เอกสารต้นทางให้ระบบบัญชี (utils/accountEntries.js)
// เกิดจาก POST/PUT/DELETE /products ซึ่งเดิมเปลี่ยนสต็อก/ราคาทุนโดยไม่มีเอกสารให้ลงยอดได้
// 1 ใบ = 1 ครั้งที่กดบันทึก ต่อสินค้า 1 ตัว · เก็บยอด "ทั้งบริษัท" ก่อน/หลัง (ย้ายสาขาในฟอร์มแก้ไขเป็นการโอน ไม่ใช่การปรับยอด)
// มูลค่า: ปรับราคาทุน = จำนวนเดิม × (ทุนใหม่ − ทุนเดิม) · ปรับจำนวน = (จำนวนหลัง − จำนวนก่อน) × ทุนใหม่ → รวมกันเท่ากับมูลค่าสต็อกที่เปลี่ยนพอดี
// เขียนครั้งเดียว ไม่แก้ไม่ลบ — สินค้าถูกลบไปแล้วใบนี้ยังต้องอยู่ (เก็บชื่อ/รหัส/ราคาทุนไว้ในตัว)
const stockAdjustmentSchema = new mongoose.Schema({
    adjustment_no: { type: String, required: true, unique: true }, // ADJ-YYYYMMDD-XXXXX
    kind: { type: String, required: true, enum: ['receive', 'edit', 'delete'] }, // รับเข้าตรง | แก้ไขสินค้า | ลบสินค้า
    import_source: { type: String, enum: ['MANUAL', 'EXCEL', ''], default: '' }, // เฉพาะ receive
    product_id: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true },
    product_code: { type: String, default: '' },
    product_name: { type: String, default: '' },
    branch_id: { type: mongoose.Schema.Types.ObjectId, ref: 'Branch', default: null }, // สาขาที่ทำรายการ (ลบสินค้าที่มีหลายสาขา = null)
    qty_before: { type: Number, default: 0 }, // จำนวนรวมทุกสาขาก่อนบันทึก
    qty_after: { type: Number, default: 0 },  // จำนวนรวมทุกสาขาหลังบันทึก
    cost_before: { type: Number, default: 0 }, // ราคาทุนต่อชิ้นก่อนบันทึก
    cost_after: { type: Number, default: 0 },  // ราคาทุนต่อชิ้นหลังบันทึก
    imeis: [{ type: String }], // IMEI ที่เพิ่มเข้า (receive/edit) ไว้ตามรอย
    created_by: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee', required: true }
}, { timestamps: true });
stockAdjustmentSchema.index({ createdAt: -1 });
stockAdjustmentSchema.index({ product_id: 1 });
const StockAdjustment = mongoose.model('StockAdjustment', stockAdjustmentSchema, 'stockadjustment');

// 11.3 Claim (ใบเคลมสินค้ากับผู้จัดจำหน่าย) — เกิดจากใบจ่ายออกที่ติ๊ก "เคลม" 1 ใบจ่ายออก แตกเป็น 1 ใบเคลมต่อผู้จัดจำหน่าย
// สถานะ: ส่งเคลมแล้ว -> ปิดเคลม (ได้ผลแล้ว) | ปฏิเสธ (ซัพไม่รับ คืนสต็อกหรือตัดทิ้ง)
const claimSchema = new mongoose.Schema({
    claim_no: { type: String, required: true, unique: true },
    issue_id: { type: mongoose.Schema.Types.ObjectId, ref: 'StockIssue', required: true },
    issue_no: { type: String, default: '' },
    branch_id: { type: mongoose.Schema.Types.ObjectId, ref: 'Branch', required: true },
    supplier_id: { type: mongoose.Schema.Types.ObjectId, ref: 'Supplier', default: null },
    supplier_name: { type: String, default: '' },
    // เก็บกรณี ณ วันที่ส่งเคลม — ถ้าภายหลังเปลี่ยนการตั้งค่าซัพ ใบเก่าต้องไม่เปลี่ยนตาม
    // null = ซัพรายนี้ยังไม่ได้ตั้งกรณีเคลม (หรือไม่ระบุซัพ) — เลือกกรณีตอนปิดเคลม
    claim_type: { type: String, enum: ['goods', 'cash', 'discount', null], default: null },
    items: [{
        _id: false,
        product_id: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true },
        product_code: { type: String, default: '' },
        product_name: { type: String, default: '' },
        color_name: { type: String, default: '' },
        capacity_name: { type: String, default: '' },
        imei: { type: String, default: '' },   // อุปกรณ์เสริมไม่มี IMEI
        quantity: { type: Number, default: 1 },
        cost_price: { type: Number, default: 0 } // ต้นทุนต่อหน่วย
    }],
    // ชนิดสินค้าในใบเคลมนี้ (ใบหนึ่งมีชนิดเดียว): ใช้เป็นชนิดของส่วนลดตอนปิดเคลมกรณีส่วนลด; ใบเก่า = device
    item_kind: { type: String, enum: ['device', 'accessory'], default: 'device' },
    total_qty: { type: Number, default: 0 },
    total_cost: { type: Number, default: 0 },
    status: { type: String, enum: ['ส่งเคลมแล้ว', 'ปิดเคลม', 'ปฏิเสธ'], default: 'ส่งเคลมแล้ว' },
    note: { type: String, default: '' },          // หมายเหตุตอนส่งเคลม
    result_note: { type: String, default: '' },   // ผลเคลม / เหตุผลที่ซัพปฏิเสธ
    returned_to_stock: { type: Boolean, default: false }, // ปฏิเสธแล้วคืนเครื่องเข้าสต็อก
    // ผลเคลมตอนปิด — ใช้ฟิลด์ตามกรณี: goods = received_items, cash = cash_amount/received_date, discount = discount_amount/po_number
    resolution: {
        _id: false,
        received_items: [{ _id: false, original_imei: String, new_imei: String, product_id: mongoose.Schema.Types.ObjectId, quantity: Number, product_name: String, color_name: String, capacity_name: String }], // เครื่องที่ได้รับ (ใช้ IMEI เดิมได้ถ้าซ่อมแล้วคืน)
        cash_amount: { type: Number, default: 0 },
        received_date: { type: Date, default: null },
        discount_amount: { type: Number, default: 0 },  // เครดิตส่วนลดจากซัพ — หักลงใบสั่งซื้อตอนสร้างใบ (ดู applied_po_number)
        // ส่วนลดนี้ใช้กับสินค้าชนิดไหนในใบสั่งซื้อ: device = มือถือ/แท็บเล็ต, accessory = อุปกรณ์เสริม (ใบเก่าที่ไม่มีค่า = device)
        discount_kind: { type: String, enum: ['device', 'accessory', null], default: null },
        po_number: { type: String, default: '' },        // ใบสั่งซื้อที่จะใช้หักส่วนลด (อ้างอิง ไม่บังคับ)
        // ใบสั่งซื้อที่หักส่วนลดนี้ไปจริงแล้ว (ตอนสร้างใบสั่งซื้อแล้วกด "ใช้ส่วนลด") — ว่าง = ยังไม่ถูกใช้ ใช้ซ้ำไม่ได้
        // ยกเลิกใบสั่งซื้อแล้วจะถูกเคลียร์เป็นว่างเพื่อให้กลับมาใช้ได้อีก
        applied_po_number: { type: String, default: '' }
    },
    created_by: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee', required: true },
    created_by_name: { type: String, default: '' },
    closed_by: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee', default: null },
    closed_by_name: { type: String, default: '' },
    closed_at: { type: Date, default: null }
}, { timestamps: true });
claimSchema.index({ issue_id: 1 });
claimSchema.index({ branch_id: 1, status: 1, createdAt: -1 });
claimSchema.index({ 'items.imei': 1 });
const Claim = mongoose.model('Claim', claimSchema, 'claim');

// Auto-migration helper (จะถูกเรียกตอนเริ่มรันเซิร์ฟเวอร์)
async function migrateProductsToERP() {
    const products = await Product.find({ stock_balances: { $exists: false } });
    if (!products || products.length === 0) return;

    for (const p of products) {
        const legacyBranchId = p.branch_id;
        const legacyQty = Number(p.quantity || 0);
        const legacyImeis = Array.isArray(p.imeis) ? p.imeis.map(x => x.toString().trim()).filter(Boolean) : [];

        p.stock_balances = [];
        if (legacyBranchId) {
            p.stock_balances.push({
                branch_id: legacyBranchId,
                quantity: legacyQty,
                imeis: legacyImeis
            });
        }

        p.branch_id = undefined;
        p.quantity = undefined;
        p.imeis = undefined;

        await p.save();
    }

    console.log(`[MIGRATE] ย้ายข้อมูลสินค้าเข้าสู่โครงสร้าง ERP สำเร็จ: ${products.length} รายการ`);
}

// 12. Transaction (รายการขาย)
const transactionSchema = new mongoose.Schema({
    receipt_number: { type: String, required: true, unique: true }, // เลขที่ใบเสร็จ (Auto-generated: INV-วันที่-สุ่ม)
    branch_id: { type: mongoose.Schema.Types.ObjectId, ref: 'Branch' }, // สาขาที่ทำรายการ
    member_id: { type: mongoose.Schema.Types.ObjectId, ref: 'Member', default: null }, // สมาชิกที่ซื้อสินค้า
    employee_id: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee' }, // พนักงานที่ทำรายการ
    items: [{
        product_id: { type: mongoose.Schema.Types.ObjectId, ref: 'Product' },
        product_name: { type: String }, // ชื่อสินค้า
        imei_sold: { type: String, default: '' }, // IMEI ที่ขาย (ถ้ามี)
        quantity: { type: Number, default: 1 }, // จำนวน
        price: { type: Number, default: 0 }, // ราคาต่อชิ้น
        // ราคาทุนต่อชิ้น ณ วันขาย (ต้นทุนขายในบัญชี) — ตั้งใจไม่ใส่ default: บิลเก่าไม่มีฟิลด์นี้ = ใช้ราคาทุนของสินค้า (ดู utils/accountEntries.js)
        cost_price: { type: Number },
        // ราคาตั้งขายต่อชิ้น ณ วันขาย — เทียบกับ price เพื่อดูว่าแคชเชียร์แก้ราคาหรือไม่ · บิลเก่าไม่มีฟิลด์นี้ (ตั้งใจไม่ใส่ default)
        list_price: { type: Number },
        // ตอนขายตัดสต็อกแบบไหน: 'imei' = ดึง IMEI ออกจาก imeis, 'qty' = ลดจำนวนอย่างเดียว — ยกเลิกบิลคืนตามนี้
        // บิลเก่าไม่มีฟิลด์นี้ (ตั้งใจไม่ใส่ default) ยกเลิกบิลจะใช้วิธีเดิมคือดูจาก imei_sold
        stock_mode: { type: String, enum: ['imei', 'qty'] },
        warranty_period: { type: String }, // ระยะเวลาประกัน (เช่น "1 เดือน", "1 ปี")
        warranty_expiry: { type: Date }, // วันหมดอายุประกัน
        is_gift: { type: Boolean, default: false }, // เป็นของแถม
        // เป็น "เครื่อง" ไหม ณ วันขาย (หน่วย "เครื่อง" และไม่ใช่ของแถม) — แก้บิลทีหลังใช้ค่านี้ ไม่ต้องเดาจากหน่วย/IMEI ปัจจุบัน
        // ตั้งใจไม่ใส่ default: บิลเก่าไม่มีฟิลด์นี้ = ใช้กฎเดิม (หน่วย หรือ ไม่มีหน่วย + มี IMEI)
        is_device: { type: Boolean }
    }],
    total_amount: { type: Number, required: true }, // ยอดรวมทั้งหมด
    payment_method: { type: String, required: true }, // วิธีชำระเงิน: ซื้อสด, จัดไฟแนนซ์ (และ legacy: เงินสด, โอนเงิน)
    down_payment: { type: Number, default: 0 }, // ยอดเงินดาวน์ / รับเงินมา
    // ข้อมูลการชำระเงินแบบละเอียด
    payment_type: { type: String, enum: ['ซื้อสด', 'จัดไฟแนนซ์'], default: 'ซื้อสด' },
    cash_amount: { type: Number, default: 0 }, // เงินสดที่รับมา (กรณีซื้อสด)
    transfer_amount: { type: Number, default: 0 }, // เงินโอนที่รับมา (กรณีซื้อสด)
    finance_company: { type: String, default: '' }, // ชื่อบริษัทไฟแนนซ์
    // เรตค่าคอม ณ วันที่ขาย { commission_rate, commission_rates[] } — ล็อกไว้ในบิล แก้เรตของไฟแนนซ์ทีหลังต้องไม่กระทบบิลที่ทำไปแล้ว
    commission_snapshot: { type: mongoose.Schema.Types.Mixed, default: null },
    finance_payment_day: { type: Number, default: 0 }, // ชำระเงินทุกวันที่เท่าไหร่
    finance_months: { type: Number, default: 0 }, // ผ่อนชำระกี่เดือน
    finance_down_payment_cash: { type: Number, default: 0 }, // เงินดาวน์ที่เป็นเงินสด
    finance_down_payment_transfer: { type: Number, default: 0 }, // เงินดาวน์ที่เป็นเงินโอน
    // ค่าใบสัญญา + ค่าระบบที่จ่ายเป็นเงินสด/เงินโอน (บิลจัดไฟแนนซ์) — ตั้งใจไม่ใส่ default
    // บิลเก่าที่ไม่มีฟิลด์นี้จะได้แยกออกได้ว่า "ไม่ได้บันทึกไว้" แล้วใช้การประมาณแทน (ดู splitFinanceReceived)
    finance_fee_cash: { type: Number },
    finance_fee_transfer: { type: Number },
    // เงินที่รับหน้าร้านเกินดาวน์ + ค่าธรรมเนียม (เช่น ค่าอุปกรณ์เสริมในบิลจัดไฟแนนซ์) แยกเงินสด/เงินโอน
    // ตั้งใจไม่ใส่ default: บิลเก่าไม่มีฟิลด์นี้ = ไม่มียอดส่วนนี้ (ไม่เอา cash_amount/transfer_amount มาปนเพราะบิลเก่าอาจมีค่าที่ความหมายต่างกัน)
    finance_extra_cash: { type: Number },
    finance_extra_transfer: { type: Number },
    contract_fee: { type: Number, default: 0 }, // ค่าใบสัญญา
    icloud_fee: { type: Number, default: 0 }, // ค่าบริการ iCloud
    applied_deposit_id: { type: mongoose.Schema.Types.ObjectId, ref: 'Deposit', default: null }, // ลิงก์ใบมัดจำที่นำมาหัก
    applied_deposit_amount: { type: Number, default: 0 }, // จำนวนเงินมัดจำที่หักออก
    // ส่วนลดท้ายบิล — ตั้งใจไม่ใส่ default: บิลเก่าไม่ได้เก็บไว้ (ไม่มีฟิลด์นี้ = ย้อนคำนวณจากยอดบิล ดู utils/accountEntries.js)
    discount_amount: { type: Number },
    // ส่วนลดที่หักจากค่าเครื่อง (บิลจัดไฟแนนซ์ที่มีอุปกรณ์เสริม — พนักงานระบุเอง) ที่เหลือของ discount_amount หักจากอุปกรณ์เสริม
    // ตั้งใจไม่ใส่ default: ไม่มีฟิลด์ = ส่วนลดทั้งก้อนเป็นของเครื่อง (บิลเก่า/บิลไม่มีอุปกรณ์เสริม)
    discount_device: { type: Number },
    // VAT ของบิลขาย: ราคาในบิลรวม VAT แล้ว vat_amount คือยอดภาษีที่แยกออกมา (ไม่ได้บวกเพิ่ม) — บิลเก่าไม่มีฟิลด์ = ไม่มี VAT
    vat_type: { type: String, enum: ['NO_VAT', 'VAT_0', 'VAT_7'], default: 'NO_VAT' },
    vat_amount: { type: Number, default: 0 },
    // ร่องรอยการแก้ไขบิลจากหน้าประวัติการขาย (รายละเอียดก่อน-หลังอยู่ใน ActivityLog)
    edited_by: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee' },
    edited_at: { type: Date },
    edit_count: { type: Number, default: 0 },
    // หลักฐานการชำระเงินหน้าร้าน (สลิปโอน/รูปเงินสด) เก็บบน Drive เก็บเฉพาะลิงก์ — บิลเก่าไม่มีฟิลด์นี้
    payment_proof_kind: { type: String, enum: ['', 'โอน', 'เงินสด', 'เงินสด+โอน'], default: '' },
    payment_proof_urls: { type: [String], default: [] },
    status: { type: String, default: 'เสร็จสิ้น', enum: ['เสร็จสิ้น', 'ยกเลิกแล้ว'] }, // สถานะรายการ
    // ===== ฝ่ายบัญชี: ตรวจสอบออเดอร์ (#order-verification) =====
    // ไม่มี default ในสคีมา บิลเก่าที่ยังไม่มีฟิลด์นี้จึงถูกตีความตอนอ่านแทน (ซื้อสด = ชำระแล้ว, จัดไฟแนนซ์ = ยังไม่ชำระ)
    // เพื่อไม่ต้องเขียนทับข้อมูลเดิมทั้งคอลเล็กชัน
    payment_status: { type: String, enum: ['ยังไม่ชำระ', 'ชำระแล้ว'] }, // สถานะการชำระเงินของไฟแนนซ์/ลูกค้า
    // สถานะการตรวจสอบของฝ่ายบัญชี — บิลเก่าที่ไม่มีฟิลด์นี้ถูกตีความเป็น "รอตรวจสอบ" ตอนอ่าน
    verify_status: { type: String, enum: ['รอตรวจสอบ', 'สำเร็จ'], default: 'รอตรวจสอบ' },
    payment_status_updated_by: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee' }, // บัญชีคนที่กดเปลี่ยนสถานะ
    payment_status_updated_at: { type: Date }, // เวลาที่เปลี่ยนสถานะล่าสุด
    verify_status_updated_by: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee' }, // คนที่เปลี่ยนสถานะดำเนินการล่าสุด
    verify_status_updated_at: { type: Date }, // เวลาที่เปลี่ยนสถานะดำเนินการล่าสุด
    // วันที่ไฟแนนซ์โอนเงินเข้ามาจริง — ใช้เฉพาะบิลผ่อนเก่าที่ไม่มีเอกสาร FinanceReceivable คู่กัน
    // บิลผ่อนปกติยึด FinanceReceivable.settled_at เป็นความจริงแหล่งเดียว (หน้า #accounting เขียนที่นั่น)
    finance_paid_at: { type: Date },
    verify_note: { type: String, default: '' }, // หมายเหตุจากฝ่ายบัญชี
    cancel_reason: { type: String }, // เหตุผลที่ยกเลิก
    cancelled_by: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee' }, // ผู้ที่กดยกเลิก
    cancelled_at: { type: Date }, // วันที่ยกเลิก
    created_at: { type: Date, default: Date.now } // วันที่ทำรายการ
}, { timestamps: true });
// ครอบ query ที่ใช้บ่อยสุดใน /api/transactions (กรองตามสาขา + เรียง/กรองตามวันที่)
transactionSchema.index({ branch_id: 1, created_at: -1 });
transactionSchema.index({ employee_id: 1 });
transactionSchema.index({ status: 1 });
transactionSchema.index({ payment_type: 1 });
transactionSchema.index({ payment_status: 1 });
transactionSchema.index({ verify_status: 1 });
const Transaction = mongoose.model('Transaction', transactionSchema, 'transaction');

// 13. Transfer (โอนย้ายสินค้าระหว่างสาขา)
const transferSchema = new mongoose.Schema({
    transfer_number: { type: String, required: true, unique: true }, // เลขที่โอน (TRF-วันที่-สุ่ม)
    from_branch: { type: mongoose.Schema.Types.ObjectId, ref: 'Branch', required: true }, // สาขาต้นทาง
    to_branch: { type: mongoose.Schema.Types.ObjectId, ref: 'Branch', required: true }, // สาขาปลายทาง
    items: [{
        product_name: { type: String, required: true },
        product_code: { type: String, required: true },
        imeis: [{ type: String }],
        quantity: { type: Number, default: 1 }
    }],
    status: { type: String, default: 'รอดำเนินการ' }, // รอดำเนินการ | รับเข้าแล้ว | ยกเลิกแล้ว
    note: { type: String, default: '' }, // หมายเหตุของใบโอน (ผู้สร้างกรอกตอนสร้าง)
    created_by: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee', required: true },
    received_by: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee', default: null },
    cancelled_by: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee', default: null }, // ผู้ที่กดยกเลิก (สาขาต้นทาง)
    cancelled_at: { type: Date, default: null }, // วันที่ยกเลิก
    created_at: { type: Date, default: Date.now }
}, { timestamps: true });
transferSchema.index({ status: 1 });
transferSchema.index({ to_branch: 1 });
transferSchema.index({ from_branch: 1 });
transferSchema.index({ created_at: -1 });
const Transfer = mongoose.model('Transfer', transferSchema, 'transfer');

// 14. Finance Company (บริษัทจัดไฟแนนซ์)
const financeCompanySchema = new mongoose.Schema({
    name: { type: String, required: true, unique: true },
    status: { type: String, default: 'ปกติ' },
    commission_rate: { type: Number, default: 10 }, // % ค่าคอมเริ่มต้นของเจ้านี้ ใช้กับประเภทสินค้าที่ไม่ได้ตั้งเรตเฉพาะไว้
    // เรตเฉพาะรายประเภทสินค้า — ไฟแนนซ์เจ้าเดียวกันให้ไม่เท่ากันได้ (เช่น SG: iPhone 10%, iPad 15%)
    // ประเภทไหนไม่มีแถวในนี้ = ใช้ commission_rate ด้านบน จึงไม่ต้องกรอกครบทุกประเภท
    commission_rates: [{
        _id: false,
        type_id: { type: mongoose.Schema.Types.ObjectId, ref: 'ProductType', required: true },
        rate: { type: Number, required: true }
    }]
}, { timestamps: true });
const FinanceCompany = mongoose.model('FinanceCompany', financeCompanySchema, 'financecompany');

// 15. Import Notification (แจ้งสินค้าเข้า)
const importNotificationSchema = new mongoose.Schema({
    product_name: { type: String, required: true },
    imeis: [{ type: String }],
    color_name: { type: String },
    capacity_name: { type: String },
    type_name: { type: String },
    condition_name: { type: String },
    supplier_name: { type: String },
    unit_name: { type: String },
    cost_price: { type: Number, default: null },    // ผู้แจ้งกรอกได้ ผู้อนุมัติแก้ทับได้ตอนอนุมัติ
    selling_price: { type: Number, default: null },
    notes: { type: String },
    branch_id: { type: mongoose.Schema.Types.ObjectId, ref: 'Branch', required: true },
    reported_by: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee', required: true },
    status: { type: String, enum: ['รอดำเนินการ', 'อนุมัติแล้ว', 'ปฏิเสธ'], default: 'รอดำเนินการ' },
    approved_by: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee' },
    approved_at: { type: Date },
    product_id: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', default: null } // ของไม่มี IMEI: สินค้าที่รับเข้า ใช้หักมูลค่าเมื่อขายออก
}, { timestamps: true });
importNotificationSchema.index({ branch_id: 1, status: 1 });
const ImportNotification = mongoose.model('ImportNotification', importNotificationSchema, 'importnotification');

// 16. Purchase Order (ใบสั่งซื้อ)
const purchaseOrderSchema = new mongoose.Schema({
    po_number: { type: String, required: true, unique: true }, // Auto-generated: PO-YYYYMMDD-XXXX
    supplier_name: { type: String, required: true },
    branch_id: { type: mongoose.Schema.Types.ObjectId, ref: 'Branch', required: true },
    status: { type: String, default: 'รอจัดส่ง', enum: ['รอจัดส่ง', 'ของถึงสาขาแล้ว', 'กำลังตรวจรับ', 'นำเข้าสำเร็จ', 'ยกเลิก'] },
    items: [{
        product_name: { type: String, required: true },
        product_code: { type: String, required: true },
        // ชนิดของรายการ — ตัวบอกว่าตอนแก้ไขใบสั่งซื้อต้องกางฟอร์มแบบไหน
        //   device    = มือถือ/แท็บเล็ต (มีหมวดหมู่ สี ความจุ และเลือกได้ว่าบันทึก IMEI ไหม)
        //   accessory = อุปกรณ์เสริม (มีแค่ รหัส ชื่อ ราคาทุน ราคาขาย จำนวน หน่วยนับ ไม่มี IMEI)
        // เอกสารเก่าที่สร้างก่อนมีฟิลด์นี้ไม่มีค่า ให้ตีความเป็น device เสมอ (ตอนนั้นยังไม่มีอุปกรณ์เสริม)
        item_kind: { type: String, enum: ['device', 'accessory'], default: 'device' },
        category: { type: String },
        color: { type: String },
        capacity: { type: String },
        // สภาพเครื่อง: ชื่อใน ProductCondition ('มือ1' / 'มือ2') — ใบเก่าไม่มีค่า ให้ตีความเป็น มือ1 ตอนนำเข้า
        condition: { type: String },
        // ชนิดโมเดลของเครื่องมือสอง: 'ไทย' | 'นอก' (มือ1 หรือใบเก่าไม่มีค่า = '') — ติดไปกับสินค้า (Product.model_origin) ตอนนำเข้าสต็อก
        model_origin: { type: String, enum: ['ไทย', 'นอก', ''], default: '' },
        unit: { type: String },
        track_imei: { type: Boolean, default: false },
        ordered_qty: { type: Number, required: true },
        received_qty: { type: Number, default: 0 },
        cost_price: { type: Number, required: true },
        // ส่วนลดต่อชิ้น = ส่วนลดท้ายบิลหารจำนวนชิ้นทั้งใบ (สะสมจากทุกรอบที่ชำระ) — ต้นทุนสุทธิ = cost_price - discount_per_unit
        discount_per_unit: { type: Number, default: 0 },
        selling_price: { type: Number, default: 0 }, // กำหนดตอนตรวจรับ/อนุมัตินำเข้า
        imeis_scanned: [{ type: String }],
        imported_qty: { type: Number, default: 0 },
        imported_imeis: [{ type: String }]
    }],
    arrival_reported_at: { type: Date },
    arrival_reported_by: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee' },
    created_by: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee', required: true },
    received_by: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee' },
    payment_status: { type: String, default: 'ยังไม่ได้ชำระ', enum: ['ยังไม่ได้ชำระ', 'ชำระเงินบางส่วน', 'ชำระเงินแล้ว'] },
    // กำหนดจ่าย — วันที่ต้องชำระเงินให้ซัพพลายเออร์ (ไม่บังคับ) เก็บเป็นเที่ยงคืน UTC ของวันนั้น
    payment_due_date: { type: Date, default: null },
    // วันที่คาดว่าจะได้รับของ — แจ้งสาขาปลายทางที่ขอเบิกว่ากำลังสั่งซื้อและจะได้รับวันไหน (ไม่บังคับ)
    expected_arrival: { type: Date, default: null },
    paid_at: { type: Date },
    paid_amount: { type: Number, default: 0 },
    discount: { type: Number, default: 0 },
    discount_remark: { type: String, default: '' },
    // วิธีจ่ายเงินให้ซัพ: cash = ซื้อสด · credit = เครดิต (credit_days วัน เช่น 7/15/30) — ใบเก่าไม่มีค่า ให้ตีความเป็นซื้อสด
    payment_method: { type: String, enum: ['cash', 'credit'], default: 'cash' },
    credit_days: { type: Number, default: 0 },
    remark: { type: String, default: '' } // หมายเหตุของใบสั่งซื้อ
}, { timestamps: true });
purchaseOrderSchema.index({ branch_id: 1, status: 1 });
purchaseOrderSchema.index({ createdAt: -1 });
const PurchaseOrder = mongoose.model('PurchaseOrder', purchaseOrderSchema, 'purchaseorder');

// 17. Audit Log (บันทึกกิจกรรมพนักงานและประวัติการทำงานระบบ)
const auditLogSchema = new mongoose.Schema({
    action: { type: String, required: true }, // ประเภทการกระทำ e.g., 'CREATE', 'UPDATE', 'DELETE', 'LOGIN', 'CANCEL', 'APPROVE'
    module: { type: String, required: true }, // โมดูลที่ทำรายการ e.g., 'PO', 'STOCK', 'POS', 'MEMBER', 'BRANCH', 'AUTH'
    description: { type: String, required: true }, // รายละเอียดกิจกรรมเป็นข้อความเข้าใจง่าย
    target_id: { type: String, default: null }, // ID ของเอกสารหลักที่เกี่ยวข้อง
    reference_no: { type: String, default: null }, // เลขที่เอกสารอ้างอิง e.g., PO Number, Receipt Number
    details: { type: mongoose.Schema.Types.Mixed, default: null }, // รายละเอียดเพิ่มเติมหรือ Change Snapshot
    ip_address: { type: String, default: null }, // IP Address ผู้ทำรายการ
    user_id: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee', required: true }, // รหัสพนักงานผู้ทำรายการ
    user_name: { type: String, required: true }, // ชื่อพนักงานผู้ทำรายการ
    // สาขาของพนักงาน ณ ตอนที่ทำรายการ — เก็บไว้ในตัว log เพราะพนักงานย้ายสาขาได้ภายหลัง
    // log ที่บันทึกก่อนมีฟิลด์นี้ไม่มีค่า: GET /audit-logs จะ fallback ไปใช้สาขาปัจจุบันของพนักงานแทน
    branch_id: { type: mongoose.Schema.Types.ObjectId, ref: 'Branch', default: null }
}, { timestamps: true });
auditLogSchema.index({ createdAt: -1 });
auditLogSchema.index({ branch_id: 1, createdAt: -1 });
auditLogSchema.index({ module: 1 });
auditLogSchema.index({ user_id: 1 });
const AuditLog = mongoose.model('AuditLog', auditLogSchema, 'auditlog');

// 18. Cash Movement (รายการเงินเคลื่อนไหวในระบบบัญชี)
const cashMovementSchema = new mongoose.Schema({
    transaction_id: { type: String, required: true, unique: true }, // TXN-YYYYMMDD-XXXX
    type: { type: String, required: true, enum: ['รายรับ', 'รายจ่าย'] },
    category: { type: String, required: true, enum: ['ขายสินค้า', 'ซื้อสินค้า (PO)', 'ค่าเช่า', 'ค่าไฟ/น้ำ', 'เงินเดือน', 'อื่นๆ'] },
    amount: { type: Number, required: true },
    reference_id: { type: mongoose.Schema.Types.ObjectId, default: null }, // can refer to PurchaseOrder or Transaction (receipt)
    recorded_by: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee', required: true },
    created_at: { type: Date, default: Date.now }
}, { timestamps: true });
cashMovementSchema.index({ created_at: -1 });
cashMovementSchema.index({ type: 1, category: 1 });
const CashMovement = mongoose.model('CashMovement', cashMovementSchema, 'cashmovement');

// 19. Finance Receivable (ระบบบัญชีลูกหนี้จัดไฟแนนซ์)
const financeReceivableSchema = new mongoose.Schema({
    transaction_id: { type: mongoose.Schema.Types.ObjectId, ref: 'Transaction', required: true },
    finance_company: { type: String, required: true },
    total_finance_price: { type: Number, required: true }, // ยอดจัดไฟแนนซ์รวมตั้งต้น
    down_payment: { type: Number, default: 0 }, // เงินดาวน์
    icloud_fee: { type: Number, default: 0 }, // ค่า iCloud
    contract_fee: { type: Number, default: 0 }, // ค่าใบสัญญา
    financed_amount: { type: Number, required: true }, // ยอดคงเหลือค้างโอน (คำนวณอัตโนมัติ)
    status: { type: String, default: 'รออนุมัติ', enum: ['รออนุมัติ', 'ค้างโอน', 'ชำระแล้ว', 'ได้รับเงินครบแล้ว', 'ยกเลิก'] },
    recorded_by: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee', required: true },
    settled_at: { type: Date, default: null } // วันที่ผ่านรายการ/โอนเงินครบ
}, { timestamps: true });

// คำนวณยอดค้างโอนอัตโนมัติก่อนตรวจสอบข้อมูล (Validation)
financeReceivableSchema.pre('validate', function () {
    // ยอดไฟแนนซ์คำนวณจากค่าเครื่องในบิล (POST/PUT /transactions) — ห้ามทับด้วยยอดบิล − ดาวน์ − ค่าธรรมเนียม
    // เพราะสูตรนั้นนับค่าอุปกรณ์เสริมที่ลูกค้าจ่ายหน้าร้านไปแล้วเป็นยอดไฟแนนซ์ซ้ำ · ใช้เป็นค่าสำรองเมื่อไม่ได้ส่งยอดมาเท่านั้น
    if (this.financed_amount == null) {
        this.financed_amount = (this.total_finance_price || 0) - (this.down_payment || 0) - (this.icloud_fee || 0) - (this.contract_fee || 0);
    }
});

const FinanceReceivable = mongoose.model('FinanceReceivable', financeReceivableSchema, 'financereceivable');

// 20. Stock Audit Session (รอบการตรวจนับสต็อกประจำวัน)
const stockAuditSessionSchema = new mongoose.Schema({
    session_date: { type: Date, required: true, index: true },
    branch_id: { type: mongoose.Schema.Types.ObjectId, ref: 'Branch', required: true },
    status: {
        type: String,
        default: 'กำลังตรวจนับ',
        enum: ['กำลังตรวจนับ', 'รอการอนุมัติ', 'อนุมัติแล้ว', 'ปิดโดยอัตโนมัติ']
    },
    created_by: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee', default: null },
    closed_by: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee', default: null },
    closed_at: { type: Date, default: null },
    total_items_expected: { type: Number, default: 0 },
    total_items_scanned: { type: Number, default: 0 },
    notes: { type: String, default: '' }
}, { timestamps: true });
stockAuditSessionSchema.index({ branch_id: 1, status: 1 });
const StockAuditSession = mongoose.model('StockAuditSession', stockAuditSessionSchema, 'stockauditsession');

// 21. Stock Audit Item (รายการสินค้าแต่ละชิ้นในรอบการตรวจนับ)
const stockAuditItemSchema = new mongoose.Schema({
    session_id: { type: mongoose.Schema.Types.ObjectId, ref: 'StockAuditSession', required: true, index: true },
    product_id: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', default: null },
    product_name: { type: String, required: true },
    imei: { type: String, required: true },
    box_photo_url: { type: String, default: '' },
    scanned_by: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee', required: true },
    scanned_at: { type: Date, default: Date.now },
    scan_notes: { type: String, default: '' },
    scan_status: {
        type: String,
        default: 'รอตรวจสอบ',
        enum: ['รอตรวจสอบ', 'ผ่าน', 'ไม่ผ่าน', 'ตรวจใหม่']
    },
    reviewed_by: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee', default: null },
    reviewed_at: { type: Date, default: null },
    review_notes: { type: String, default: '' },
    is_expected: { type: Boolean, default: true }
}, { timestamps: true });
const StockAuditItem = mongoose.model('StockAuditItem', stockAuditItemSchema, 'stockaudititem');

// 22. Deposit (ตารางการมัดจำสินค้า)
const depositSchema = new mongoose.Schema({
    deposit_number: { type: String, required: true, unique: true }, // DEP-YYYYMMDD-XXXX
    branch_id: { type: mongoose.Schema.Types.ObjectId, ref: 'Branch', required: true }, // สาขาที่รับมัดจำ
    customer_name: { type: String, required: true }, // ชื่อลูกค้า
    customer_phone: { type: String, required: true }, // เบอร์โทรศัพท์ลูกค้า
    // รหัสสินค้าอ้างอิง — ว่างได้: จองสินค้าที่ยังไม่มีในระบบ (พิมพ์ชื่อเอง) ใบนี้ส่งมอบจากหน้ามัดจำไม่ได้ ต้องขายผ่านหน้าขายแล้วหักมัดจำ
    product_id: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', default: null },
    product_name: { type: String, required: true }, // รายละเอียดสินค้า (เช่น iPhone 15 128 Black)
    product_price: { type: Number, required: true }, // ราคาขายเต็ม
    deposit_amount: { type: Number, required: true }, // ยอดเงินมัดจำ
    remaining_amount: { type: Number, required: true }, // ยอดค้างชำระ (ราคาเต็ม - มัดจำ)
    appointment_date: { type: Date, default: null }, // วันที่นัดรับเครื่อง
    imei: { type: String, default: '' }, // เลข IMEI เครื่องที่จอง (ถ้ามี)
    payment_method: { type: String, required: true, enum: ['เงินสด', 'โอนเงิน', 'ผสม'] },
    cash_amount: { type: Number, default: 0 },
    transfer_amount: { type: Number, default: 0 },
    // ยึดมัดจำ = ลูกค้าไม่มารับสินค้าภายในวันที่นัดรับเครื่อง (appointment_date) พนักงานกดยึด เงินมัดจำทั้งก้อนเป็นรายได้
    status: { type: String, default: 'รอดำเนินการ', enum: ['รอดำเนินการ', 'สำเร็จ', 'ยกเลิก', 'ยึดมัดจำ'] },
    stage: { type: String, default: 'รอลูกค้ารับเครื่อง', enum: ['รอลูกค้ารับเครื่อง', 'รอโอนย้ายจากสาขาอื่น', 'รอสินค้าเข้า', 'รอฝ่ายจัดซื้อสั่งสินค้า'] },
    bill_number: { type: String, default: '' }, // เลขที่ใบเสร็จขายจริงเมื่อมารับเครื่องสำเร็จ
    created_by: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee', required: true },
    completed_by: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee', default: null },
    completed_at: { type: Date, default: null },
    cancelled_by: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee', default: null },
    cancelled_at: { type: Date, default: null },
    cancel_reason: { type: String, default: '' },
    // ยกเลิกแล้วคืนเงินมัดจำให้ลูกค้าหรือไม่ (true = คืนเต็ม เช่น ของไม่มีตามนัด · false = ร้านยึดเป็นรายได้ เช่น ลูกค้ายกเลิกเอง) ใบเก่าไม่มีฟิลด์นี้ = คืน
    cancel_refund: { type: Boolean, default: true },
    forfeited_by: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee', default: null },
    forfeited_at: { type: Date, default: null },
    forfeit_reason: { type: String, default: '' },
    notes: { type: String, default: '' },
    // ประวัติการแก้ไขล่าสุด — หน้ารายการแสดงเป็น "แก้ไขเมื่อ…" กางดูได้ว่าแก้อะไรจากอะไรเป็นอะไร
    edited_by: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee', default: null },
    edited_at: { type: Date, default: null },
    edit_count: { type: Number, default: 0 },
    last_edit: { type: mongoose.Schema.Types.Mixed, default: null } // { changes: [{ label, from, to }] }
}, { timestamps: true });
depositSchema.index({ branch_id: 1, status: 1 });
depositSchema.index({ createdAt: -1 });

const Deposit = mongoose.model('Deposit', depositSchema, 'deposit');

// ============================================
// Chart of Accounts (COA) System
// ============================================

// AccountCategory (หมวดหมู่บัญชี)
const accountCategorySchema = new mongoose.Schema({
    category_code: { type: String, required: true, unique: true },
    category_name: { type: String, required: true, enum: ['สินทรัพย์', 'หนี้สิน', 'ทุน', 'รายได้', 'ค่าใช้จ่าย'] }
}, { timestamps: true });
const AccountCategory = mongoose.model('AccountCategory', accountCategorySchema, 'accountcategory');

// AccountGroup (กลุ่มบัญชี)
const accountGroupSchema = new mongoose.Schema({
    group_code: { type: String, required: true, unique: true },
    group_name: { type: String, required: true },
    category_id: { type: mongoose.Schema.Types.ObjectId, ref: 'AccountCategory', required: true },
    is_active: { type: Boolean, default: true } // ปิดการใช้งานแทนการลบ — กลุ่มเดิมที่ไม่มีฟิลด์นี้ถือว่าเปิดอยู่
}, { timestamps: true });
const AccountGroup = mongoose.model('AccountGroup', accountGroupSchema, 'accountgroup');

// AccountChart (ผังบัญชี)
const accountChartSchema = new mongoose.Schema({
    account_code: { type: String, required: true, unique: true },
    account_name: { type: String, required: true },
    category_id: { type: mongoose.Schema.Types.ObjectId, ref: 'AccountCategory', required: true },
    // ไม่บังคับ — บัญชีที่สร้างจากหน้า "รหัสบัญชี" ผูกแค่หมวด (category_id) ไม่มีกลุ่ม
    group_id: { type: mongoose.Schema.Types.ObjectId, ref: 'AccountGroup', default: null },
    // สมุดบัญชีที่รหัสนี้อยู่ (ไม่บังคับ) — ต้องเป็นสมุดในหมวดเดียวกับบัญชี (API ตรวจ)
    book_id: { type: mongoose.Schema.Types.ObjectId, ref: 'AccountBook', default: null },
    level: { type: Number, default: 1, min: 1, max: 3 },
    is_system: { type: Boolean, default: false },
    is_active: { type: Boolean, default: true }
}, { timestamps: true });
const AccountChart = mongoose.model('AccountChart', accountChartSchema, 'accountchart');

// AccountBook (สมุดบัญชี) — ข้อมูลตั้งค่าจากเมนู "ตั้งค่าบัญชี > สมุดบัญชี" กรอกแค่ รหัส / ชื่อ
const accountBookSchema = new mongoose.Schema({
    book_code: { type: String, required: true, unique: true, trim: true },
    book_name: { type: String, required: true, trim: true },
    // หมวดบัญชีที่สมุดนี้อยู่ — ใช้กรองในฟอร์ม "รายได้และรายจ่ายอื่นๆ" (หมวด → สมุด → รหัสบัญชี); สมุดเดิมที่ยังไม่กำหนดเป็น null
    category_id: { type: mongoose.Schema.Types.ObjectId, ref: 'AccountCategory', default: null }
}, { timestamps: true });
const AccountBook = mongoose.model('AccountBook', accountBookSchema, 'accountbook');

// AccountDocument (เอกสารบัญชี) — รายชื่อเอกสารที่ใช้ในงานบัญชี ตั้งจากเมนู "ตั้งค่าบัญชี > เชื่อมสมุดบัญชีกับเอกสาร" (แท็บ รายการเอกสาร)
// ปิดการใช้งานแทนการลบ (is_active) เพราะการเชื่อมสมุดบัญชีเดิมยังอ้างถึงเอกสารนี้อยู่
const accountDocumentSchema = new mongoose.Schema({
    doc_code: { type: String, required: true, trim: true }, // รหัสเอกสาร เช่น PV (กรอกเองเหมือนรหัสสมุดบัญชี) — ความไม่ซ้ำดูที่ index ด้านล่าง
    doc_name: { type: String, required: true, unique: true, trim: true },
    is_active: { type: Boolean, default: true }
}, { timestamps: true });
// ⚠️ ห้ามใช้ unique: true ธรรมดากับ doc_code: เอกสารที่สร้างก่อนมีรหัสไม่มีฟิลด์นี้เลย (นับเป็น null ซ้ำกัน)
//    ทำให้ Mongo สร้าง unique index ไม่สำเร็จและเงียบหายไป จึงใช้ partial index — บังคับไม่ซ้ำเฉพาะเอกสารที่มีรหัสแล้ว
//    (เอกสารเก่าถูกบังคับให้กรอกรหัสตอนกดแก้ไขโดย required ข้างบน)
accountDocumentSchema.index({ doc_code: 1 }, { unique: true, partialFilterExpression: { doc_code: { $type: 'string' } } });
const AccountDocument = mongoose.model('AccountDocument', accountDocumentSchema, 'accountdocument');

// AccountBookLink (การเชื่อมสมุดบัญชีกับเอกสาร) — เอกสาร 1 ชนิดเชื่อมได้หลายสมุด แต่คู่ (เอกสาร, สมุด) ซ้ำกันไม่ได้
// is_active = เปิด/ปิดเฉพาะการเชื่อมนี้ (ไม่แตะตัวเอกสารหรือตัวสมุดบัญชี)
const accountBookLinkSchema = new mongoose.Schema({
    document_id: { type: mongoose.Schema.Types.ObjectId, ref: 'AccountDocument', required: true },
    book_id: { type: mongoose.Schema.Types.ObjectId, ref: 'AccountBook', required: true },
    is_active: { type: Boolean, default: true }
}, { timestamps: true });
accountBookLinkSchema.index({ document_id: 1, book_id: 1 }, { unique: true });
accountBookLinkSchema.index({ book_id: 1 }); // ใช้ตอนเช็กว่าสมุดบัญชีถูกเชื่อมอยู่ไหมก่อนลบ
const AccountBookLink = mongoose.model('AccountBookLink', accountBookLinkSchema, 'accountbooklink');

// PnLConfig (ตั้งค่างบกำไรขาดทุน)
const pnlConfigSchema = new mongoose.Schema({
    sort_order: { type: Number, required: true },
    display_name: { type: String, required: true },
    section: { type: String, enum: ['revenue', 'expense'], required: true },
    category_id: { type: mongoose.Schema.Types.ObjectId, ref: 'AccountCategory' },
    group_id: { type: mongoose.Schema.Types.ObjectId, ref: 'AccountGroup' },
    account_ids: [{ type: mongoose.Schema.Types.ObjectId, ref: 'AccountChart' }],
    is_bold: { type: Boolean, default: false },
    is_total_line: { type: Boolean, default: false }
}, { timestamps: true });
const PnLConfig = mongoose.model('PnLConfig', pnlConfigSchema, 'pnlconfig');

// BalanceSheetItem (ตั้งค่างบดุล) — 1 แถว = 1 บรรทัดของงบดุล: อยู่ใต้กลุ่มบัญชี (หมวดดูจากกลุ่ม) ประกอบด้วยรหัสบัญชีหลายตัว
const balanceSheetItemSchema = new mongoose.Schema({
    group_id: { type: mongoose.Schema.Types.ObjectId, ref: 'AccountGroup', required: true },
    sort_order: { type: Number, required: true },
    item_name: { type: String, required: true, trim: true },
    account_ids: [{ type: mongoose.Schema.Types.ObjectId, ref: 'AccountChart' }]
}, { timestamps: true });
balanceSheetItemSchema.index({ group_id: 1 }); // ใช้ตอนเช็กว่ากลุ่มบัญชีถูกใช้ในงบดุลก่อนลบ
const BalanceSheetItem = mongoose.model('BalanceSheetItem', balanceSheetItemSchema, 'balancesheetitem');

// DisbursementVoucher (ใบสำคัญจ่าย)
const disbursementVoucherSchema = new mongoose.Schema({
    voucher_no: { type: String, required: true, unique: true },
    payment_date: { type: Date, required: true, default: Date.now },
    branch_id: { type: mongoose.Schema.Types.ObjectId, ref: 'Branch' },
    debit_account_id: { type: mongoose.Schema.Types.ObjectId, ref: 'AccountChart', required: true },
    credit_account_id: { type: mongoose.Schema.Types.ObjectId, ref: 'AccountChart', required: true },
    amount: { type: Number, required: true },
    vat_type: { type: String, enum: ['NO_VAT', 'VAT_INCLUDED', 'VAT_EXCLUDED'], default: 'NO_VAT' },
    net_amount: { type: Number, default: 0 },
    vat_amount: { type: Number, default: 0 },
    payee_name: { type: String, default: '' },
    remark: { type: String, default: '' },
    proof_image_url: { type: String, default: '' },
    reference_id: { type: mongoose.Schema.Types.ObjectId, default: null },
    reference_type: { type: String, default: '' },
    created_by: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee', required: true },
    created_at: { type: Date, default: Date.now }
}, { timestamps: true });
const DisbursementVoucher = mongoose.model('DisbursementVoucher', disbursementVoucherSchema, 'disbursementvoucher');

// OtherEntry (รายได้และรายจ่ายอื่นๆ) — บันทึกรายได้/รายจ่ายนอกเหนือการขายและใบสำคัญจ่าย จากเมนู "บัญชีและการเงิน > รายได้และรายจ่ายอื่นๆ"
// ผูกหมวด / กลุ่มบัญชี / รหัสบัญชี ด้วย ObjectId (Mongo ไม่บังคับ FK — API ตรวจว่าบัญชีอยู่ในหมวดที่เลือกตอนบันทึก)
const otherEntrySchema = new mongoose.Schema({
    kind: { type: String, enum: ['income', 'expense'], required: true },
    entry_date: { type: Date, required: true, default: Date.now },
    source: { type: String, required: true, trim: true }, // รายได้จาก / รายจ่ายจาก
    amount: { type: Number, required: true, min: 0.01 },
    category_id: { type: mongoose.Schema.Types.ObjectId, ref: 'AccountCategory', required: true },
    group_id: { type: mongoose.Schema.Types.ObjectId, ref: 'AccountGroup', required: true },
    account_id: { type: mongoose.Schema.Types.ObjectId, ref: 'AccountChart', required: true },
    // ช่องทางรับ/จ่ายเงิน: cash = เงินสดในมือ, transfer = เงินโอน/ธนาคาร (รายการเก่าก่อนมีช่องนี้เป็น '' = ไม่นับเข้าเงินสด/ธนาคาร)
    payment_method: { type: String, enum: ['', 'cash', 'transfer'], default: '' },
    remark: { type: String, default: '', trim: true },
    branch_id: { type: mongoose.Schema.Types.ObjectId, ref: 'Branch' },
    created_by: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee', required: true }
}, { timestamps: true });
otherEntrySchema.index({ kind: 1, entry_date: -1 });
otherEntrySchema.index({ account_id: 1 }); // ใช้ตอนเช็กว่าบัญชีถูกใช้ก่อนลบ
const OtherEntry = mongoose.model('OtherEntry', otherEntrySchema, 'otherentry');

// Expense (ค่าใช้จ่าย — บันทึกจากหน้าตรวจสอบออเดอร์)
// แยกจาก DisbursementVoucher โดยตั้งใจ: ใบสำคัญจ่ายต้องผูกคู่บัญชีเดบิต/เครดิตในผังบัญชี
// ส่วนตัวนี้เป็นบันทึกค่าใช้จ่ายหน้างานของฝ่ายบัญชี ที่ต้องกรอกเร็วและไม่ต้องรู้เลขบัญชี
const expenseSchema = new mongoose.Schema({
    expense_number: { type: String, required: true, unique: true },
    expense_date: { type: Date, required: true, default: Date.now }, // วัน/เวลาที่เกิดค่าใช้จ่าย (ผู้ใช้เลือกเองได้)
    description: { type: String, required: true },                   // รายการ — บอกว่าเป็นค่าใช้จ่ายอะไร
    category: { type: String, required: true, enum: ['อื่นๆ', 'ทำใบสัญญา'] },
    // มีค่าเฉพาะประเภท "ทำใบสัญญา" เท่านั้น — บอกว่าเป็นใบสัญญาของไฟแนนซ์เจ้าไหน
    finance_company_id: { type: mongoose.Schema.Types.ObjectId, ref: 'FinanceCompany', default: null },
    amount: { type: Number, required: true, min: 0 },
    branch_id: { type: mongoose.Schema.Types.ObjectId, ref: 'Branch', required: true },
    created_by: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee', required: true },
    created_at: { type: Date, default: Date.now }
}, { timestamps: true });
expenseSchema.index({ expense_date: -1 });
expenseSchema.index({ branch_id: 1 });
expenseSchema.index({ category: 1 });
const Expense = mongoose.model('Expense', expenseSchema, 'expense');

// AccountItemLink (การเชื่อมรายการกับรหัสบัญชี) — พนักงานบัญชีเลือกเองตอนสร้าง/แก้รหัสบัญชี
// item_key คือ key ในแคตตาล็อก utils/accountItems.js (ไม่ใช่ ObjectId เพราะรายการเป็นค่าคงที่ของระบบ ไม่ได้เก็บใน DB)
// 1 รหัสบัญชีเชื่อมได้หลายรายการ แต่ 1 รายการเชื่อมได้แค่ 1 รหัสบัญชีเท่านั้น (ยอดของรายการจึงลงรหัสเดียว ไม่นับซ้ำ)
// กติกานี้บังคับที่ฐานข้อมูลด้วย unique index บน item_key — แม้สองคนกดเชื่อมพร้อมกัน รายการก็ไม่มีทางได้สองรหัส
const accountItemLinkSchema = new mongoose.Schema({
    account_id: { type: mongoose.Schema.Types.ObjectId, ref: 'AccountChart', required: true },
    item_key: { type: String, required: true, trim: true },
    created_by: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee', default: null }
}, { timestamps: true });
accountItemLinkSchema.index({ account_id: 1, item_key: 1 }, { unique: true });
accountItemLinkSchema.index({ item_key: 1 }, { unique: true }); // 1 รายการ = 1 รหัสบัญชี
const AccountItemLink = mongoose.model('AccountItemLink', accountItemLinkSchema, 'accountitemlink');

// index เดิมของ item_key ไม่ unique (ชื่อ item_key_1) — Mongo ไม่ยอมเปลี่ยนชนิด index ตามชื่อเดิมเอง จึงต้องเอาอันเก่าออกก่อนสร้างใหม่
// ทำซ้ำกี่ครั้งก็ได้ · ถ้ามีรายการที่เชื่อมซ้ำหลายรหัสอยู่ในข้อมูล จะสร้าง index ไม่ได้ → แจ้งเตือนใน log แล้วปล่อยให้โค้ดฝั่ง API กันไว้ต่อ ไม่ลบข้อมูลให้เอง
async function ensureAccountItemLinkUnique() {
    try {
        const idx = await AccountItemLink.collection.indexes();
        const old = idx.find(i => i.name === 'item_key_1' && !i.unique);
        if (old) await AccountItemLink.collection.dropIndex('item_key_1');
        await AccountItemLink.createIndexes();
    } catch (err) {
        console.error('สร้าง unique index ของ AccountItemLink.item_key ไม่สำเร็จ (อาจมีรายการเชื่อมซ้ำหลายรหัสค้างอยู่):', err.message);
    }
}

// AccountItemEvent (ยอดเข้า-ออกของแต่ละรายการ) — 1 แถว = 1 รายการ (item_key) ของ 1 เอกสารต้นทาง
// เก็บ "ต่อรายการ" ไม่ใช่ต่อรหัสบัญชี: ยอดต่อรหัสคำนวณตอนอ่านโดย join กับ AccountItemLink จึงเปลี่ยนการเชื่อมแล้วยอดตามทันที
// เขียนโดย utils/accountEntries.js แบบ "ทำให้ตรงกับเอกสารต้นทางตอนนี้" (upsert + ลบที่ไม่เหลือ) ไม่ใช่ append — แก้/ยกเลิกเอกสารแล้วยอดแก้ตามเอง
const accountItemEventSchema = new mongoose.Schema({
    item_key: { type: String, required: true },
    flow: { type: String, required: true, enum: ['in', 'out', 'receivable', 'payable'] },
    amount: { type: Number, required: true },
    event_date: { type: Date, required: true },
    branch_id: { type: mongoose.Schema.Types.ObjectId, ref: 'Branch', default: null },
    // มีค่าเฉพาะยอดที่เอกสารต้นทางระบุรหัสบัญชีเอง (เช่น รายได้/รายจ่ายอื่นๆ) — ยอดนี้ลงรหัสนั้นตรงๆ ไม่ผ่าน AccountItemLink
    account_id: { type: mongoose.Schema.Types.ObjectId, ref: 'AccountChart', default: null },
    source_type: { type: String, required: true },  // 'transaction' | 'deposit' | 'claim' | 'stock_issue' | 'purchase_order' | 'import_notification' | 'expense' | 'cash_movement' | 'voucher' | 'other_entry'
    source_id: { type: mongoose.Schema.Types.ObjectId, required: true },
    source_ref: { type: String, default: '' }       // เลขที่เอกสารไว้โชว์ เช่น INV-..., DEP-..., PO-...
}, { timestamps: true });
accountItemEventSchema.index({ source_type: 1, source_id: 1, item_key: 1 }, { unique: true });
accountItemEventSchema.index({ item_key: 1, event_date: -1 });
accountItemEventSchema.index({ branch_id: 1, event_date: -1 });
const AccountItemEvent = mongoose.model('AccountItemEvent', accountItemEventSchema, 'accountitemevent');

// Seed default COA data
async function seedDefaultCOA() {
    try {
        // หมวดหลัก 5 หมวดต้องมีครบเสมอ — สร้างเฉพาะหมวดที่ยังขาด (ไม่ใช่เฉพาะตอน collection ว่าง)
        const defaultCategories = [
            { category_code: '1', category_name: 'สินทรัพย์' },
            { category_code: '2', category_name: 'หนี้สิน' },
            { category_code: '3', category_name: 'ทุน' },
            { category_code: '4', category_name: 'รายได้' },
            { category_code: '5', category_name: 'ค่าใช้จ่าย' }
        ];
        let categories = await AccountCategory.find();
        const haveCodes = new Set(categories.map(c => c.category_code));
        const missingCategories = defaultCategories.filter(c => !haveCodes.has(c.category_code));
        if (missingCategories.length) {
            console.log('กำลังสร้างหมวดหมู่บัญชีเริ่มต้น:', missingCategories.map(c => c.category_name).join(', '));
            categories = categories.concat(await AccountCategory.insertMany(missingCategories));
        }

        // ไม่ seed กลุ่มบัญชี/รหัสบัญชีเริ่มต้นอีกแล้ว — เพิ่มเองจากหน้า "ประเภทบัญชี" / "รหัสบัญชี"
        // (ถ้า seed ต่อ ข้อมูลที่ลบไปจะกลับมาทุกครั้งที่สตาร์ทเซิร์ฟเวอร์)

        console.log('✅ ตรวจสอบหมวดบัญชีหลักเรียบร้อย');
    } catch (err) {
        console.error('❌ เกิดข้อผิดพลาดในการสร้างผังบัญชี:', err.message);
    }
}

// 34. StockRequest (คำขอเบิกสินค้าของสาขา: แจ้งเบิก → จัดการคำขอ → เตรียมส่ง → จัดส่งแล้ว)
const stockRequestSchema = new mongoose.Schema({
    request_no: { type: String, required: true, unique: true }, // เลขที่คำขอ (REQ-วันที่-สุ่ม)
    title: { type: String, required: true, default: 'รายการแจ้งเบิกสินค้า' },
    branch_id: { type: mongoose.Schema.Types.ObjectId, ref: 'Branch', required: true }, // สาขาผู้ขอ (ปลายทางของการจัดส่ง)
    created_by: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee', required: true },
    items: [{
        product_code: { type: String, default: '' },
        product_name: { type: String, required: true },
        capacity_name: { type: String, default: '' }, // ความจุที่สาขาเลือกตอนแจ้งเบิก ('' = ไม่กำหนดความจุ)
        quantity: { type: Number, default: 1, min: 0 }, // จำนวนที่จะดำเนินการ — ฝ่ายจัดซื้อปรับได้ในหน้าจัดการคำขอ (0 = ไม่ส่งรายการนี้)
        requested_quantity: { type: Number, default: null }, // จำนวนเดิมที่สาขาขอ เก็บไว้เมื่อฝ่ายจัดซื้อปรับจำนวน (null = ยังไม่เคยปรับ)
        is_tech: { type: Boolean, default: false }, // ส่งให้ฝ่ายเทคนิคเตรียมของ
        send_quantity: { type: Number, default: 0 }, // จำนวนที่ส่งให้ฝ่ายเทคนิคเตรียม (เท่าที่ส่วนกลางมี ณ ตอนบันทึก)
        shortage_quantity: { type: Number, default: 0 }, // จำนวนที่ส่วนกลางไม่พอ ซึ่งกำลังสั่งเพิ่ม
        fulfilled_quantity: { type: Number, default: 0 }, // จำนวนที่จัดส่งจริง
        ordered: { type: Boolean, default: false }, // (เดิม) ฝ่ายจัดซื้อกดว่าสั่งของที่ขาดแล้ว — ปัจจุบันใช้ ordered_quantity แทน
        ordered_at: { type: Date, default: null },
        ordered_quantity: { type: Number, default: 0 }, // จำนวนที่ฝ่ายจัดซื้อสั่งซื้อแล้ว (หักจาก shortage_quantity ตอนสร้างใบสั่งซื้อ)
        ordered_po_number: { type: String, default: '' }, // ใบสั่งซื้อล่าสุดที่สั่งของรายการนี้
        ordered_expected_arrival: { type: Date, default: null } // วันที่คาดว่าจะได้รับ ตามใบสั่งซื้อนั้น
    }],
    status: {
        type: String,
        enum: ['pending', 'ordering', 'sent_to_tech', 'shipped', 'canceled'],
        default: 'pending'
    }, // รอตรวจสอบ | กำลังสั่งซื้อ | เทคนิคเตรียมของ | จัดส่งแล้ว | ยกเลิก
    fulfillment_method: { type: String, enum: ['purchase', 'stock', null], default: null }, // purchase = สั่งซื้อใหม่ | stock = เบิกจากส่วนกลาง
    tracking_numbers: [{ type: String }],
    shipment_images: [{ type: String }], // ลิงก์รูปหลักฐานการจัดส่งบน Google Drive (แนบได้หลายรูป)
    expected_arrival: { type: Date, default: null },
    transfer_id: { type: mongoose.Schema.Types.ObjectId, ref: 'Transfer', default: null }, // ใบโอนที่สร้างตอนจัดส่ง
    parent_request_id: { type: mongoose.Schema.Types.ObjectId, ref: 'StockRequest', default: null }, // คำขอแม่ (กรณีค้างส่ง)
    note: { type: String, default: '' },
    shipped_at: { type: Date, default: null },
    shipped_by: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee', default: null } // ผู้กดจัดส่ง (ฝ่ายเทคนิค) ใช้แสดงในประวัติการเตรียมส่ง
}, { timestamps: true });
stockRequestSchema.index({ status: 1 });
stockRequestSchema.index({ branch_id: 1, createdAt: -1 });
const StockRequest = mongoose.model('StockRequest', stockRequestSchema, 'stockrequest');

// 35. AccessoryCount (นับสต็อกอุปกรณ์เสริม: สาขานับ → ผู้ตรวจเทียบกับสต็อกในระบบ → เสร็จสิ้น / ตรวจสอบใหม่)
// บันทึกอย่างเดียว ไม่ปรับสต็อกและไม่เชื่อมบัญชี (รวมถึงช่อง "หักเงิน")
const accessoryCountSchema = new mongoose.Schema({
    count_no: { type: String, required: true, unique: true }, // เลขที่ใบนับ (ACC-วันที่-สุ่ม)
    branch_id: { type: mongoose.Schema.Types.ObjectId, ref: 'Branch', required: true }, // สาขาที่นับ
    count_date: { type: String, required: true }, // วันที่นับ (YYYY-MM-DD เวลาไทย) — ใช้กรองในหน้าตรวจนับ
    status: { type: String, enum: ['waiting', 'pending', 'recheck', 'done'], default: 'pending' }, // รอการนับสต็อก (ผู้ตรวจเปิดให้สาขานับ) | กำลังรอตรวจสอบ | ตรวจสอบใหม่ | เสร็จสิ้น
    items: [{
        product_id: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true },
        product_code: { type: String, default: '' },
        product_name: { type: String, required: true },
        color_name: { type: String, default: '' },
        counted_qty: { type: Number, required: true, min: 0 }, // จำนวนที่สาขานับได้
        note: { type: String, default: '' },                  // หมายเหตุของสาขา
        system_qty: { type: Number, default: 0 },             // สต็อกในระบบของสาขา ณ ตอนส่งใบนับ (ใช้เทียบ)
        moved_qty: { type: Number, default: 0, min: 0 },      // ผู้ตรวจ: จำนวนที่ย้ายออกไป (บันทึกเฉยๆ ไม่นำไปคิดสถานะ)
        review_note: { type: String, default: '' },           // ผู้ตรวจ: หมายเหตุ
        deduction_amount: { type: Number, default: 0, min: 0 } // ผู้ตรวจ: หักเงิน (เฉพาะรายการที่ขาด, บันทึกเฉยๆ)
    }],
    note: { type: String, default: '' }, // หมายเหตุรวมของใบนับ (ไม่บังคับ)
    counted_by: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee', default: null }, // ว่างได้ตอนสถานะ waiting (ยังไม่มีใครนับ)
    opened_by: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee', default: null },  // ผู้ตรวจที่กด "เปิดนับสต็อก"
    submitted_at: { type: Date, default: Date.now }, // ส่งครั้งล่าสุด (ส่งใหม่หลัง "ตรวจสอบใหม่" จะอัปเดต)
    reviewed_by: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee', default: null },
    reviewed_at: { type: Date, default: null }
}, { timestamps: true });
accessoryCountSchema.index({ branch_id: 1, createdAt: -1 });
accessoryCountSchema.index({ count_date: 1 });
const AccessoryCount = mongoose.model('AccessoryCount', accessoryCountSchema, 'accessorycount');

module.exports = {
    Branch,
    Role,
    Employee,
    StockRequest,
    AccessoryCount,
    ProductType,
    ProductUnit,
    ProductColor,
    ProductCapacity,
    ProductCondition,
    ProductName,
    Supplier,
    Product,
    Movement,
    StockIssue,
    StockAdjustment,
    Claim,
    Transaction,
    Transfer,
    Member,
    FinanceCompany,
    ImportNotification,
    PurchaseOrder,
    AuditLog,
    CashMovement,
    FinanceReceivable,
    StockAuditSession,
    StockAuditItem,
    Deposit,
    AccountCategory,
    AccountGroup,
    AccountChart,
    AccountBook,
    AccountDocument,
    AccountBookLink,
    PnLConfig,
    BalanceSheetItem,
    DisbursementVoucher,
    OtherEntry,
    Partner,
    Expense,
    AccountItemLink,
    AccountItemEvent,
    seedDefaultRoles,
    migrateProductsToERP,
    seedDefaultCOA,
    ensureAccountItemLinkUnique
};
