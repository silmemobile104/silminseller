// เช็กว่าบัญชีเจ้าของ token ยังใช้งานได้ (ไม่ถูกระงับ/ลบ) — token อายุ 24 ชม. จึงเชื่ออย่างเดียวไม่ได้
// แคชสั้นๆ ใน RAM เพราะ query ละ ~79ms
const { Employee } = require('../models');

const TTL_MS = 15 * 1000;
const cache = new Map(); // employee_id -> { blocked, at }

async function isAccountBlocked(employeeId) {
    if (!employeeId) return true;
    const key = String(employeeId);
    const hit = cache.get(key);
    if (hit && Date.now() - hit.at < TTL_MS) return hit.blocked;
    const emp = await Employee.findById(key).select('status').lean();
    const blocked = !emp || emp.status === 'ระงับ';
    cache.set(key, { blocked, at: Date.now() });
    return blocked;
}

// middleware ต่อจากการตรวจ token: บัญชีถูกระงับ/ลบ = 401 ให้หน้าเว็บบังคับออกจากระบบ
async function requireActiveAccount(req, res, next) {
    try {
        if (await isAccountBlocked(req.user && req.user.employee_id)) {
            return res.status(401).json({ success: false, message: 'บัญชีนี้ถูกระงับหรือถูกลบแล้ว กรุณาติดต่อผู้ดูแลระบบ' });
        }
        next();
    } catch (err) {
        console.error('ตรวจสถานะบัญชีไม่สำเร็จ:', err.message);
        res.status(500).json({ success: false, message: 'ตรวจสอบสถานะบัญชีไม่สำเร็จ กรุณาลองใหม่' });
    }
}

const clearAccountStatusCache = () => cache.clear();

module.exports = { requireActiveAccount, clearAccountStatusCache };
