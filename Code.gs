/**
 * กล่องข้อความ: คนทั่วไปส่งข้อความ -> เด้งเข้าหน้ากล่องข้อความของคุณ
 *
 * หน้าส่งข้อความ : <URL เว็บแอป>
 * หน้ากล่องข้อความ: <URL เว็บแอป>?page=inbox&key=<ADMIN_KEY>
 */

// ===== ตั้งค่า =====
const ADMIN_KEY = 'เปลี่ยนรหัสนี้-1234';   // รหัสลับสำหรับเปิดหน้ากล่องข้อความ ตั้งให้เดายาก
const SITE_TITLE = 'ส่งข้อความถึงเรา';
const SITE_DESCRIPTION = 'มีอะไรอยากบอก ถามได้เลย ข้อความจะส่งถึงเราทันที';
const NOTIFY_EMAIL = '';                    // ใส่อีเมลถ้าอยากได้อีเมลแจ้งด้วย (ไม่ใส่ก็ได้)
const SHEET_NAME = 'ข้อความ';
// ===================

const HEADERS = ['id', 'เวลา', 'ชื่อ', 'ติดต่อกลับ', 'ข้อความ', 'อ่านแล้ว'];

function doGet(e) {
  const p = (e && e.parameter) || {};
  if (p.page === 'inbox') {
    if (p.key !== ADMIN_KEY) {
      return HtmlService.createHtmlOutput('<h2 style="font-family:sans-serif;text-align:center;margin-top:20vh">ไม่มีสิทธิ์เข้าหน้านี้</h2>');
    }
    const t = HtmlService.createTemplateFromFile('Inbox');
    t.key = JSON.stringify(p.key).replace(/</g, '\\u003c');
    return t.evaluate().setTitle('กล่องข้อความ').addMetaTag('viewport', 'width=device-width, initial-scale=1');
  }
  const t = HtmlService.createTemplateFromFile('Index');
  t.config = JSON.stringify({ title: SITE_TITLE, description: SITE_DESCRIPTION }).replace(/</g, '\\u003c');
  return t.evaluate().setTitle(SITE_TITLE).addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

// ---------- ฝั่งคนส่ง ----------
function sendMessage(data) {
  data = data || {};
  if (data.website) return true; // กับดักบอท (ช่องที่มองไม่เห็น)
  const name = clean_(data.name, 100) || 'ไม่ระบุชื่อ';
  const contact = clean_(data.contact, 200);
  const message = clean_(data.message, 3000);
  if (!message) throw new Error('กรุณาพิมพ์ข้อความ');

  // กันสแปมแบบง่าย: ทั้งระบบไม่เกิน 30 ข้อความต่อนาที
  const cache = CacheService.getScriptCache();
  const count = Number(cache.get('rate') || 0);
  if (count > 30) throw new Error('มีคนส่งเยอะเกินไป ลองใหม่อีกสักครู่');
  cache.put('rate', String(count + 1), 60);

  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    getSheet_().appendRow([Utilities.getUuid(), new Date(), name, contact, message, false]);
  } finally {
    lock.releaseLock();
  }

  if (NOTIFY_EMAIL) {
    MailApp.sendEmail(NOTIFY_EMAIL, 'ข้อความใหม่จาก ' + name, message + (contact ? '\n\nติดต่อกลับ: ' + contact : ''));
  }
  return true;
}

// ---------- ฝั่งคุณ (กล่องข้อความ) ----------
function getMessages(key) {
  checkKey_(key);
  const sheet = getSheet_();
  const n = sheet.getLastRow() - 1;
  if (n < 1) return [];
  const start = Math.max(2, sheet.getLastRow() - 499); // 500 ข้อความล่าสุด
  return sheet.getRange(start, 1, sheet.getLastRow() - start + 1, HEADERS.length).getValues()
    .map(r => ({ id: r[0], time: new Date(r[1]).getTime(), name: String(r[2]), contact: String(r[3]),
                 message: String(r[4]), read: r[5] === true }))
    .reverse();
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
  if (row) getSheet_().deleteRow(row);
  return true;
}

// ---------- ตัวช่วย ----------
function checkKey_(key) {
  if (key !== ADMIN_KEY) throw new Error('ไม่มีสิทธิ์');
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
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(SHEET_NAME) || ss.insertSheet(SHEET_NAME);
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(HEADERS);
    sheet.setFrozenRows(1);
    sheet.getRange(1, 1, 1, HEADERS.length).setFontWeight('bold');
  }
  return sheet;
}
