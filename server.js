require('dotenv').config();
const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');
const path = require('path');
const fs = require('fs');
const compression = require('compression');

const app = express();
const PORT = process.env.PORT || 5000;

// ==========================================
// Middleware
// ==========================================
app.use(compression()); // บีบอัด response ด้วย gzip/brotli ก่อนส่งออก ลดขนาด HTML/JS/CSS ที่โอนจริง
app.use(cors());
app.use(express.json({ limit: '10mb' })); // Allows parsing of JSON request bodies (up to 10MB for photos)
app.use(express.urlencoded({ limit: '10mb', extended: true }));

// ถ้ามีไฟล์ที่ minify แล้วใน dist/ ให้เสิร์ฟตัวนั้นแทนซอร์สเดิม (URL ที่ client ขอไม่เปลี่ยน)
// ออกแบบให้ "ตกกลับ" ไปใช้ซอร์สเดิมอัตโนมัติถ้ายังไม่ได้รัน `npm run build:js`
// จึงไม่มีทางที่ระบบจะพังเพราะลืม build — แต่ถ้า dist/ เก่ากว่าซอร์ส (ลืม build ใหม่หลังแก้โค้ด)
// ให้ตกกลับไปใช้ซอร์สเดิมเช่นกัน ไม่งั้นจะเสิร์ฟบันเดิลเก่าแบบเงียบๆ
app.use((req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    const p = req.path;
    const isBuildable = p === '/script.js' || p === '/script.js.map' || p.startsWith('/js/');
    if (isBuildable) {
        const distPath = path.join(__dirname, 'dist', p);
        const srcPath = path.join(__dirname, p);
        if (fs.existsSync(distPath)) {
            const distStat = fs.statSync(distPath);
            const srcStat = fs.existsSync(srcPath) ? fs.statSync(srcPath) : null;
            if (!srcStat || distStat.mtimeMs >= srcStat.mtimeMs) {
                req.url = '/dist' + req.url; // คง query string (?v=...) ไว้ตามเดิม
            }
        }
    }
    next();
});

// Serve static files (images, etc.)
// maxAge: 1y ปลอดภัยสำหรับไฟล์ที่แก้บ่อย (js/page-*.js, views/*.html, style.css) เพราะใช้ query string
// version-busting อยู่แล้ว (PAGE_SCRIPT_VERSION / VIEW_FRAGMENT_VERSION ใน script.js, ?v= ของ style.css)
// แต่ index.html เองไม่มี query string ห่อไว้ (มันคือตัวที่ประกาศ ?v= ให้ไฟล์อื่น) จึงต้องกัน cache แยก
// ไม่งั้น deploy ใหม่แล้ว browser เก่ายังเสิร์ฟ index.html เดิมจาก disk cache พร้อม ?v= เดิมตลอดไป
// เสิร์ฟเฉพาะไฟล์หน้าจอ — โฟลเดอร์โปรเจกต์มีโค้ดหลังบ้าน เครื่องมือ และไฟล์สำรองข้อมูลปนอยู่ ห้ามเปิดทั้งโฟลเดอร์
// เพิ่มโฟลเดอร์/หน้าใหม่ที่เบราว์เซอร์ต้องโหลด ต้องมาเพิ่มในรายการนี้
const PUBLIC_DIRS = /^\/(js|views|vendor|icon|icons_img|dist)\//;
const PUBLIC_FILES = new Set([
    '/', '/index.html', '/script.js', '/script.js.map', '/style.css', '/tailwind.css', '/sw.js',
    '/receipt-rc.html', '/receipt-template.html', '/transfer-document.html', '/document_tranfer.html',
    '/po-print.html', '/barcode-print.html',
    '/node_modules/axe-core/axe.min.js' // ใช้ตรวจ accessibility (ดู CLAUDE.md)
]);
const PUBLIC_ROOT_IMAGE = /^\/[^/]+\.(png|jpe?g|svg|ico|webp|gif)$/i;
const isPublicPath = (urlPath) => {
    let p;
    try { p = decodeURIComponent(urlPath); } catch (e) { return false; }
    if (p.includes('..') || p.includes('\\')) return false;
    return PUBLIC_FILES.has(p) || PUBLIC_DIRS.test(p) || PUBLIC_ROOT_IMAGE.test(p);
};

const serveStatic = express.static(__dirname, {
    maxAge: '1y',
    setHeaders: (res, filePath) => {
        if (filePath === path.join(__dirname, 'index.html')) {
            res.setHeader('Cache-Control', 'no-cache');
        }
        // sw.js ต้องไม่ถูก cache นาน ไม่งั้นเบราว์เซอร์อาจไม่เห็นเวอร์ชันใหม่ของ Service Worker เอง
        // (เนื้อหาไฟล์นี้แทบไม่เปลี่ยน แต่กันไว้เผื่อแก้ logic การแคชในอนาคต)
        if (filePath === path.join(__dirname, 'sw.js')) {
            res.setHeader('Cache-Control', 'no-cache');
        }
    }
});
app.use((req, res, next) => (isPublicPath(req.path) ? serveStatic(req, res, next) : next()));

// ==========================================
// Database Connection (MongoDB Atlas)
// ==========================================
// Use MONGO_URI to match .env file exactly
const MONGODB_URI = process.env.MONGO_URI;

if (!MONGODB_URI) {
    console.error('กรุณากำหนดค่า MONGO_URI ในไฟล์ .env');
    process.exit(1);
}

mongoose.connect(MONGODB_URI, { maxPoolSize: 20 })
    .then(async () => {
        console.log('เชื่อมต่อฐานข้อมูล MongoDB Atlas สำเร็จ');
        // Seed default roles ถ้ายังไม่มีข้อมูล
        const { seedDefaultRoles, migrateProductsToERP, seedDefaultCOA, ensureAccountItemLinkUnique } = require('./models');
        await seedDefaultRoles();
        await migrateProductsToERP();
        await seedDefaultCOA();
        await ensureAccountItemLinkUnique();

        // Start Daily Stock Audit scheduler
        const { initDailyStockAuditScheduler, initAccountReconcileScheduler } = require('./utils/cronTasks');
        initDailyStockAuditScheduler();
        initAccountReconcileScheduler();
    })
    .catch((err) => {
        console.error('เกิดข้อผิดพลาดในการเชื่อมต่อฐานข้อมูล:', err);
        process.exit(1);
    });

// ==========================================
// API Routes
// ==========================================
const apiRoutes = require('./routes/api');
app.use('/api', apiRoutes);

const acctRoutes = require('./routes/accounting');
app.use('/api/acct', acctRoutes);

const partnerRoutes = require('./routes/partners');
app.use('/api/partners', partnerRoutes);

const dbRoutes = require('./routes/database');
app.use('/api/database', dbRoutes);

// ==========================================
// Frontend Routes
// ==========================================
app.get('/', (req, res) => {
    res.sendFile(path.join(__dirname, 'index.html'));
});

app.get('/script.js', (req, res) => {
    res.sendFile(path.join(__dirname, 'script.js'));
});

app.get('/receipt-template.html', (req, res) => {
    res.sendFile(path.join(__dirname, 'receipt-template.html'));
});

app.get('/transfer-document.html', (req, res) => {
    res.sendFile(path.join(__dirname, 'transfer-document.html'));
});

// ==========================================
// Start Server
// ==========================================
app.listen(PORT, () => {
    console.log(`เซิร์ฟเวอร์ Backend ทำงานอยู่ที่พอร์ต ${PORT}`);
});
