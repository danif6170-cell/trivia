// אנשי קשר: רשימת שמות וטלפונים (מקובץ Excel או CSV).
// כשמישהו מתקשר מטלפון שנמצא ברשימה - הוא מופיע במשחק בשם שלו ולא כ"טלפון 123".
const ExcelJS = require('exceljs');

const MAX_CONTACTS = 20000;

// מספר טלפון בפורמט אחיד: ספרות בלבד, ישראלי עם 0 בהתחלה
function normalizePhone(v) {
  let d = String(v == null ? '' : v).replace(/\D/g, '');
  if (d.startsWith('00972')) d = '0' + d.slice(5);
  else if (d.startsWith('972')) d = '0' + d.slice(3);
  else if (d.length === 9 && /^[2-9]/.test(d)) d = '0' + d; // אקסל מוחק את ה-0 בהתחלה
  return d.length >= 7 && d.length <= 15 ? d : '';
}
const cleanName = v => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, 40);

const NAME_HEAD = /^(שם|שם מלא|שם פרטי|name|full ?name|איש קשר|contact)$/i;
const PHONE_HEAD = /^(טלפון|מספר|מספר טלפון|נייד|פלאפון|טל|phone|mobile|tel|telephone|cell)$/i;

// rows: מערך של מערכים (תאים כטקסט). מזהה לבד איזו עמודה היא שם ואיזו טלפון
function rowsToContacts(rows) {
  rows = rows.filter(r => r.some(c => String(c || '').trim()));
  if (!rows.length) return [];
  const width = Math.max(...rows.map(r => r.length));
  let nameCol = -1, phoneCol = -1, start = 0;
  const head = rows[0].map(c => String(c || '').trim());
  head.forEach((h, i) => {
    if (nameCol < 0 && NAME_HEAD.test(h)) nameCol = i;
    if (phoneCol < 0 && PHONE_HEAD.test(h)) phoneCol = i;
  });
  if (nameCol >= 0 || phoneCol >= 0) start = 1;
  const sample = rows.slice(start, start + 200);
  const phoneScore = i => sample.filter(r => normalizePhone(r[i])).length;
  const textScore = i => sample.filter(r => /[A-Za-z֐-׿]/.test(String(r[i] || ''))).length;
  if (phoneCol < 0) {
    let best = -1;
    for (let i = 0; i < width; i++) if (i !== nameCol && phoneScore(i) > best) { best = phoneScore(i); phoneCol = i; }
  }
  if (nameCol < 0) {
    let best = -1;
    for (let i = 0; i < width; i++) if (i !== phoneCol && textScore(i) > best) { best = textScore(i); nameCol = i; }
  }
  const out = new Map();
  for (const r of rows.slice(start)) {
    const phone = normalizePhone(r[phoneCol]);
    const name = cleanName(r[nameCol]);
    if (phone && name) out.set(phone, name);
    if (out.size >= MAX_CONTACTS) break;
  }
  return [...out].map(([phone, name]) => ({ phone, name }));
}

// CSV פשוט (פסיק / נקודה-פסיק / טאב, עם תמיכה במרכאות)
function parseCsv(text) {
  text = text.replace(/^﻿/, '');
  const firstLine = text.split(/\r?\n/, 1)[0];
  const sep = [',', ';', '\t'].sort((a, b) => firstLine.split(b).length - firstLine.split(a).length)[0];
  const rows = [];
  let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') q = false; else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === sep) { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

async function parseContactsFile(buffer, fileName) {
  const name = String(fileName || '').toLowerCase();
  if (name.endsWith('.csv') || name.endsWith('.txt')) return rowsToContacts(parseCsv(buffer.toString('utf8')));
  if (name.endsWith('.xls')) throw new Error('קובץ Excel ישן (xls). פתח אותו ב-Excel ושמור בשם כ-xlsx, ונסה שוב');
  const wb = new ExcelJS.Workbook();
  try { await wb.xlsx.load(buffer); } catch { throw new Error('לא הצלחתי לקרוא את הקובץ. צריך קובץ Excel (xlsx) או CSV'); }
  const ws = wb.worksheets[0];
  if (!ws) return [];
  const rows = [];
  ws.eachRow({ includeEmpty: false }, r => {
    const cells = [];
    for (let i = 1; i <= Math.min(r.cellCount, 30); i++) cells.push(r.getCell(i).text);
    rows.push(cells);
  });
  return rowsToContacts(rows);
}

function attachContacts(api, { store, log = console }) {
  const wrap = fn => (req, res) => Promise.resolve(fn(req, res)).catch(e => { log.error(e); res.status(500).json({ error: 'שגיאת שרת' }); });
  const load = async ownerId => (await store.getContacts(ownerId)) || {};
  const list = map => Object.entries(map).map(([phone, name]) => ({ phone, name })).sort((a, b) => a.name.localeCompare(b.name, 'he'));

  api.get('/contacts', wrap(async (req, res) => res.json(list(await load(req.user.id)))));

  api.post('/contacts/import', wrap(async (req, res) => {
    const b = req.body || {};
    let buf;
    try { buf = Buffer.from(String(b.data || ''), 'base64'); } catch { buf = Buffer.alloc(0); }
    if (!buf.length) return res.status(400).json({ error: 'הקובץ ריק' });
    let items;
    try { items = await parseContactsFile(buf, b.fileName); } catch (e) { return res.status(400).json({ error: e.message }); }
    if (!items.length) return res.status(400).json({ error: 'לא נמצאו בקובץ שמות ומספרי טלפון. צריכות להיות עמודה של שם ועמודה של טלפון' });
    const map = b.mode === 'replace' ? {} : await load(req.user.id);
    for (const c of items) map[c.phone] = c.name;
    const total = Object.keys(map).length;
    if (total > MAX_CONTACTS) return res.status(400).json({ error: 'יותר מדי אנשי קשר (עד ' + MAX_CONTACTS + ')' });
    await store.putContacts(req.user.id, map);
    res.json({ imported: items.length, total });
  }));

  api.post('/contacts', wrap(async (req, res) => {
    const phone = normalizePhone(req.body && req.body.phone);
    const name = cleanName(req.body && req.body.name);
    if (!phone || !name) return res.status(400).json({ error: 'צריך שם ומספר טלפון תקין' });
    const map = await load(req.user.id);
    if (!map[phone] && Object.keys(map).length >= MAX_CONTACTS) return res.status(400).json({ error: 'יותר מדי אנשי קשר' });
    map[phone] = name;
    await store.putContacts(req.user.id, map);
    res.json({ phone, name });
  }));

  api.delete('/contacts/:phone', wrap(async (req, res) => {
    const map = await load(req.user.id);
    delete map[normalizePhone(req.params.phone)];
    await store.putContacts(req.user.id, map);
    res.json({ ok: true });
  }));

  api.delete('/contacts', wrap(async (req, res) => {
    await store.putContacts(req.user.id, {});
    res.json({ ok: true });
  }));
}

module.exports = { attachContacts, parseContactsFile, rowsToContacts, normalizePhone, parseCsv };
