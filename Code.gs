/**
 * กล่องข้อความ: คนทั่วไปส่งข้อความ รูป วิดีโอ ไฟล์ -> เด้งเข้าหน้ากล่องข้อความของคุณ
 *
 * หน้าส่งข้อความ : <URL เว็บแอป>
 * หน้ากล่องข้อความ: <URL เว็บแอป>?page=inbox&key=<ADMIN_KEY>
 *
 * ไฟล์แนบเก็บในโฟลเดอร์ Google Drive ของคุณ (ไม่เปิดสาธารณะ)
 */

// ===== ตั้งค่า =====
const ADMIN_KEY = 'เปลี่ยนรหัสนี้-1234';   // รหัสลับสำหรับเปิดหน้ากล่องข้อความ ตั้งให้เดายาก
const SITE_TITLE = 'ส่งข้อความถึงเรา';
const SITE_DESCRIPTION = 'ส่งข้อความ รูป วิดีโอ หรือไฟล์ถึงเราได้เลย';
const NOTIFY_EMAIL = '';                    // ใส่อีเมลถ้าอยากได้อีเมลแจ้งด้วย (ไม่ใส่ก็ได้)
const SHEET_NAME = 'ข้อความ';
const SPREADSHEET_ID = '';                  // ว่างไว้ = ใช้ Sheet ที่สคริปต์นี้ผูกอยู่
const FOLDER_NAME = 'กล่องข้อความ - ไฟล์แนบ';
const MAX_FILES = 10;                       // แนบได้สูงสุดกี่ไฟล์ต่อข้อความ
const MAX_FILE_MB = 100;                    // ขนาดสูงสุดต่อไฟล์ (MB)
// ===================

const HEADERS = ['id', 'เวลา', 'ชื่อ', 'ติดต่อกลับ', 'ข้อความ', 'อ่านแล้ว', 'ไฟล์แนบ'];

function doGet(e) {
  const p = (e && e.parameter) || {};
  if (p.page === 'inbox') {
    if (p.key !== ADMIN_KEY) {
      return HtmlService.createHtmlOutput('<h2 style="font-family:sans-serif;text-align:center;margin-top:20vh">ไม่มีสิทธิ์เข้าหน้านี้</h2>');
    }
    const t = HtmlService.createTemplateFromFile('Inbox');
    t.key = JSON.stringify(p.key).replace(/</g, '\\x3c');
    return t.evaluate().setTitle('กล่องข้อความ').addMetaTag('viewport', 'width=device-width, initial-scale=1');
  }
  const t = HtmlService.createTemplateFromFile('Index');
  t.config = JSON.stringify({ title: SITE_TITLE, description: SITE_DESCRIPTION, maxFiles: MAX_FILES, maxFileMb: MAX_FILE_MB })
    .replace(/</g, '\\x3c');
  return t.evaluate().setTitle(SITE_TITLE).addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

// ---------- ฝั่งคนส่ง: อัปโหลดไฟล์ทีละส่วน ----------
function startUpload(name, mime, size) {
  size = Number(size);
  if (!(size > 0)) throw new Error('ไฟล์ว่างเปล่า');
  if (size > MAX_FILE_MB * 1024 * 1024) throw new Error('ไฟล์ใหญ่เกิน ' + MAX_FILE_MB + ' MB');
  rateLimit_('up', 60);
  name = String(name || 'file').replace(/[\\/:*?"<>|]/g, '_').slice(0, 150);
  mime = /^[\w.+-]+\/[\w.+-]+$/.test(String(mime)) ? String(mime) : 'application/octet-stream';

  const meta = { name: Utilities.formatDate(new Date(), 'Asia/Bangkok', 'yyyyMMdd-HHmmss') + '_' + name,
                 mimeType: mime, parents: [getFolder_().getId()] };
  const res = UrlFetchApp.fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id', {
    method: 'post',
    contentType: 'application/json; charset=UTF-8',
    payload: JSON.stringify(meta),
    headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken(),
               'X-Upload-Content-Type': mime, 'X-Upload-Content-Length': String(size) },
    muteHttpExceptions: true,
  });
  if (res.getResponseCode() !== 200) throw new Error('เริ่มอัปโหลดไม่สำเร็จ (' + res.getResponseCode() + ')');
  const h = res.getAllHeaders();
  const url = h.Location || h.location;
  const uploadId = Utilities.getUuid();
  saveUpload_(uploadId, { url: url, size: size, name: name, mime: mime, offset: 0 });
  return uploadId;
}

function uploadChunk(uploadId, b64, offset) {
  const st = loadUpload_(uploadId);
  if (!st) throw new Error('หมดเวลาอัปโหลด ลองใหม่อีกครั้ง');
  if (st.fileId) return { done: true };
  if (Number(offset) !== st.offset) throw new Error('ลำดับการอัปโหลดผิดพลาด');
  const bytes = Utilities.base64Decode(b64);
  const end = st.offset + bytes.length - 1;
  if (!bytes.length || end >= st.size) throw new Error('ข้อมูลไฟล์ไม่ถูกต้อง');
  const res = UrlFetchApp.fetch(st.url, {
    method: 'put', contentType: st.mime, payload: bytes,
    headers: { 'Content-Range': 'bytes ' + st.offset + '-' + end + '/' + st.size },
    muteHttpExceptions: true,
  });
  const code = res.getResponseCode();
  if (code === 308) {
    st.offset = end + 1;
    saveUpload_(uploadId, st);
    return { done: false };
  }
  if (code === 200 || code === 201) {
    st.fileId = JSON.parse(res.getContentText()).id;
    st.offset = st.size;
    saveUpload_(uploadId, st);
    return { done: true };
  }
  throw new Error('อัปโหลดไม่สำเร็จ (' + code + ')');
}

function sendMessage(data) {
  data = data || {};
  if (data.website) return true; // กับดักบอท
  const name = clean_(data.name, 100) || 'ไม่ระบุชื่อ';
  const contact = clean_(data.contact, 200);
  const message = clean_(data.message, 3000);
  const files = (Array.isArray(data.uploads) ? data.uploads : []).slice(0, MAX_FILES).map(function (uid) {
    const st = loadUpload_(String(uid));
    if (!st || !st.fileId) throw new Error('มีไฟล์ที่ยังอัปโหลดไม่เสร็จ');
    return { id: st.fileId, name: st.name, mime: st.mime, size: st.size };
  });
  if (!message && !files.length) throw new Error('กรุณาพิมพ์ข้อความหรือแนบไฟล์');
  rateLimit_('msg', 30);

  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    getSheet_().appendRow([Utilities.getUuid(), new Date(), name, contact, message, false,
                           files.length ? JSON.stringify(files) : '']);
  } finally {
    lock.releaseLock();
  }
  (data.uploads || []).forEach(function (uid) { CacheService.getScriptCache().remove('up_' + uid); });

  if (NOTIFY_EMAIL) {
    const extra = files.length ? '\n\nไฟล์แนบ: ' + files.map(function (f) { return f.name; }).join(', ') : '';
    MailApp.sendEmail(NOTIFY_EMAIL, 'ข้อความใหม่จาก ' + name,
      (message || '(ไม่มีข้อความ)') + extra + (contact ? '\n\nติดต่อกลับ: ' + contact : ''));
  }
  return true;
}

// ---------- ฝั่งคุณ (กล่องข้อความ) ----------
function getMessages(key) {
  checkKey_(key);
  const sheet = getSheet_();
  if (sheet.getLastRow() < 2) return [];
  const start = Math.max(2, sheet.getLastRow() - 499); // 500 ข้อความล่าสุด
  return sheet.getRange(start, 1, sheet.getLastRow() - start + 1, HEADERS.length).getValues()
    .map(function (r) {
      let files = [];
      try { files = r[6] ? JSON.parse(r[6]) : []; } catch (err) {}
      return { id: r[0], time: new Date(r[1]).getTime(), name: String(r[2]), contact: String(r[3]),
               message: String(r[4]), read: r[5] === true, files: files };
    })
    .reverse();
}

// รูปย่อ (ใช้ได้ทั้งรูปและวิดีโอ ถ้า Drive สร้างให้แล้ว)
function getThumb(key, fileId) {
  checkKey_(key);
  const file = ownFile_(fileId);
  try {
    const t = file.getThumbnail();
    if (t) return 'data:' + (t.getContentType() || 'image/png') + ';base64,' + Utilities.base64Encode(t.getBytes());
  } catch (err) {}
  if (/^image\//.test(file.getMimeType()) && file.getSize() < 5 * 1024 * 1024) return getFileData(key, fileId);
  return null;
}

// รูปเต็ม (รูปไม่เกิน 20 MB)
function getFileData(key, fileId) {
  checkKey_(key);
  const file = ownFile_(fileId);
  if (!/^image\//.test(file.getMimeType()) || file.getSize() > 20 * 1024 * 1024) return null;
  const blob = file.getBlob();
  return 'data:' + blob.getContentType() + ';base64,' + Utilities.base64Encode(blob.getBytes());
}

function setRead(key, id, read) {
  checkKey_(key);
  const row = findRow_(id);
  if (row) getSheet_().getRange(row, 6).setValue(!!read);
  return true;
}

function deleteMessage(key, id) {
  checkKey_(key);
  const row = findRow_(id);
  if (!row) return true;
  const sheet = getSheet_();
  let files = [];
  try { files = JSON.parse(sheet.getRange(row, 7).getValue() || '[]'); } catch (err) {}
  files.forEach(function (f) { try { ownFile_(f.id).setTrashed(true); } catch (err) {} });
  sheet.deleteRow(row);
  return true;
}

// ---------- ตัวช่วย ----------
function checkKey_(key) {
  if (key !== ADMIN_KEY) throw new Error('ไม่มีสิทธิ์');
}

function ownFile_(fileId) {
  const file = DriveApp.getFileById(String(fileId));
  const folderId = getFolder_().getId();
  const parents = file.getParents();
  while (parents.hasNext()) if (parents.next().getId() === folderId) return file;
  throw new Error('ไม่พบไฟล์');
}

function getFolder_() {
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty('FOLDER_ID');
  if (id) {
    try { const f = DriveApp.getFolderById(id); if (!f.isTrashed()) return f; } catch (err) {}
  }
  const folder = DriveApp.createFolder(FOLDER_NAME);
  props.setProperty('FOLDER_ID', folder.getId());
  return folder;
}

function saveUpload_(id, st) { CacheService.getScriptCache().put('up_' + id, JSON.stringify(st), 21600); }
function loadUpload_(id) { const v = CacheService.getScriptCache().get('up_' + id); return v ? JSON.parse(v) : null; }

function rateLimit_(name, perMinute) {
  const cache = CacheService.getScriptCache();
  const count = Number(cache.get('rate_' + name) || 0);
  if (count >= perMinute) throw new Error('มีคนส่งเยอะเกินไป ลองใหม่อีกสักครู่');
  cache.put('rate_' + name, String(count + 1), 60);
}

function findRow_(id) {
  const sheet = getSheet_();
  if (sheet.getLastRow() < 2) return 0;
  const ids = sheet.getRange(2, 1, sheet.getLastRow() - 1, 1).getValues();
  for (let i = 0; i < ids.length; i++) if (ids[i][0] === id) return i + 2;
  return 0;
}

function clean_(v, max) {
  v = (v == null ? '' : String(v)).trim().slice(0, max);
  if (/^[=+\-@]/.test(v)) v = "'" + v; // กันสูตรใน Sheet
  return v;
}

function getSheet_() {
  const ss = SPREADSHEET_ID ? SpreadsheetApp.openById(SPREADSHEET_ID) : SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(SHEET_NAME) || ss.insertSheet(SHEET_NAME);
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(HEADERS);
    sheet.setFrozenRows(1);
  }
  const head = sheet.getRange(1, 1, 1, HEADERS.length);
  if (head.getValues()[0].join('|') !== HEADERS.join('|')) head.setValues([HEADERS]).setFontWeight('bold');
  return sheet;
}
