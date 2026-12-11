const { google } = require('googleapis');
const axios = require('axios');
const stream = require('stream');

const getDriveService = () => {
    try {
        const oauth2Client = new google.auth.OAuth2(
            process.env.GOOGLE_CLIENT_ID,
            process.env.GOOGLE_CLIENT_SECRET,
            "https://developers.google.com/oauthplayground" // URL สำหรับอ้างอิงตอนขอ Token
        );

        oauth2Client.setCredentials({
            refresh_token: process.env.GOOGLE_REFRESH_TOKEN
        });

        return google.drive({ version: 'v3', auth: oauth2Client });
    } catch (error) {
        console.error('Google Drive Auth Error:', error);
        throw error;
    }
};

const uploadUrlToDrive = async (imageUrl, fileName) => {
    try {
        if (!imageUrl) throw new Error("No Image URL provided");
        
        const drive = getDriveService();
        const folderId = process.env.GOOGLE_DRIVE_FOLDER_ID;
        
        if (!folderId) {
             throw new Error("GOOGLE_DRIVE_FOLDER_ID not set in environment");
        }

        // 1. Download image from URL as stream
        const response = await axios.get(imageUrl, { responseType: 'stream' });
        const mimeType = response.headers['content-type'] || 'image/jpeg';
        
        // 2. Upload to Drive
        const fileMetadata = {
            name: fileName,
            parents: [folderId],
        };
        const media = {
            mimeType: mimeType,
            body: response.data, // Stream
        };

        const file = await drive.files.create({
            resource: fileMetadata,
            media: media,
            fields: 'id',
        });

        const fileId = file.data.id;

        // 3. Set Permissions to Public
        await drive.permissions.create({
            fileId: fileId,
            requestBody: {
                role: 'reader',
                type: 'anyone',
            },
        });

        // 4. Return direct link for image rendering
        return `https://drive.google.com/thumbnail?id=${fileId}&sz=w1000`;

    } catch (error) {
        console.error('Error uploading to Google Drive:', error);
        throw error; // throw up to allow fallback
    }
};

const wait = (ms) => new Promise(resolve => setTimeout(resolve, ms));

const uploadBufferToDrive = async (buffer, mimeType, fileName, maxRetries = 3) => {
    let attempt = 0;
    while (attempt <= maxRetries) {
        try {
            const drive = getDriveService();
            const bufferStream = new stream.PassThrough();
            bufferStream.end(buffer);

            const fileMetadata = {
                name: fileName,
                parents: [process.env.GOOGLE_DRIVE_FOLDER_ID]
            };

            const media = {
                mimeType: mimeType,
                body: bufferStream
            };

            const file = await drive.files.create({
                resource: fileMetadata,
                media: media,
                fields: 'id'
            });

            await drive.permissions.create({
                fileId: file.data.id,
                requestBody: { role: 'reader', type: 'anyone' }
            });

            return `https://drive.google.com/thumbnail?id=${file.data.id}&sz=w1000`;
        } catch (error) {
            console.error(`Upload buffer to Drive error (attempt ${attempt + 1}):`, error.message || error);
            
            if (error.code === 403 || error.code === 429 || error.code >= 500) {
                if (attempt < maxRetries) {
                    const delay = Math.pow(2, attempt) * 1000 + Math.floor(Math.random() * 1000);
                    console.log(`Waiting for ${delay}ms before retrying (Error ${error.code})...`);
                    await wait(delay);
                    attempt++;
                } else {
                    console.error('Max retries reached. Throwing error.');
                    throw error;
                }
            } else {
                throw error;
            }
        }
    }
};

// หาโฟลเดอร์ชื่อนี้ใต้ parentId ถ้าไม่มีก็สร้าง
const getOrCreateChildFolderId = async (drive, parentId, folderName) => {
    const escapedName = String(folderName).replace(/\\/g, '\\\\').replace(/'/g, "\\'");
    const q = `name='${escapedName}' and mimeType='application/vnd.google-apps.folder' and '${parentId}' in parents and trashed=false`;

    const existing = await drive.files.list({
        q,
        fields: 'files(id, name)',
        spaces: 'drive'
    });

    if (existing.data.files && existing.data.files.length > 0) {
        return existing.data.files[0].id;
    }

    const created = await drive.files.create({
        resource: {
            name: folderName,
            mimeType: 'application/vnd.google-apps.folder',
            parents: [parentId]
        },
        fields: 'id'
    });

    return created.data.id;
};

// folderPath เป็นชื่อเดียว (string) หรือลำดับโฟลเดอร์ซ้อนกัน (array) ใต้ GOOGLE_DRIVE_FOLDER_ID
const getOrCreateSubFolderId = async (folderPath) => {
    const drive = getDriveService();
    const parentFolderId = process.env.GOOGLE_DRIVE_FOLDER_ID;

    if (!parentFolderId) {
        throw new Error('GOOGLE_DRIVE_FOLDER_ID not set in environment');
    }

    const names = Array.isArray(folderPath) ? folderPath : [folderPath];
    let currentId = parentFolderId;
    for (const name of names) {
        currentId = await getOrCreateChildFolderId(drive, currentId, name);
    }
    return currentId;
};

const uploadBufferToDriveInFolder = async (buffer, mimeType, fileName, folderName) => {
    try {
        const drive = getDriveService();
        const folderId = await getOrCreateSubFolderId(folderName);

        const bufferStream = new stream.PassThrough();
        bufferStream.end(buffer);

        const fileMetadata = {
            name: fileName,
            parents: [folderId]
        };

        const media = {
            mimeType: mimeType,
            body: bufferStream
        };

        const file = await drive.files.create({
            resource: fileMetadata,
            media: media,
            fields: 'id'
        });

        await drive.permissions.create({
            fileId: file.data.id,
            requestBody: { role: 'reader', type: 'anyone' }
        });

        return `https://drive.google.com/thumbnail?id=${file.data.id}&sz=w1000`;
    } catch (error) {
        console.error('Error uploading buffer to Drive:', error);
        throw error;
    }
};

// ย้ายไฟล์ที่เพิ่งอัปโหลดไปถังขยะของ Drive (กู้คืนได้ 30 วัน) — ใช้เก็บกวาดรูปหลักฐานเมื่อทำรายการไม่สำเร็จ
// รับ URL ที่ฟังก์ชันอัปโหลดคืนมา (…thumbnail?id=<fileId>&sz=…) · ไม่ throw เพราะเป็นงานเก็บกวาดหลังล้มเหลวอยู่แล้ว
const trashDriveFilesByUrls = async (urls) => {
    const ids = (urls || [])
        .map(u => { const m = /[?&]id=([\w-]+)/.exec(String(u || '')); return m ? m[1] : null; })
        .filter(Boolean);
    if (!ids.length) return 0;
    let done = 0;
    try {
        const drive = getDriveService();
        for (const fileId of ids) {
            try {
                await drive.files.update({ fileId, requestBody: { trashed: true } });
                done++;
            } catch (err) {
                console.error('[Drive] ย้ายไฟล์ไปถังขยะไม่สำเร็จ:', fileId, err.message || err);
            }
        }
    } catch (err) {
        console.error('[Drive] เชื่อมต่อ Drive เพื่อเก็บกวาดรูปไม่สำเร็จ:', err.message || err);
    }
    return done;
};

module.exports = {
    trashDriveFilesByUrls,
    uploadUrlToDrive,
    uploadBufferToDrive,
    uploadBufferToDriveInFolder,
    getOrCreateSubFolderId
};
