// בדיקות לאנשי קשר: ייבוא מ-Excel/CSV, והצגת שם המתקשר במשחק
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const ExcelJS = require('exceljs');
const { io: ioc } = require('socket.io-client');
const { createApp } = require('../server');
const { normalizePhone, rowsToContacts, parseCsv } = require('../lib/contacts');

test('normalizePhone: Israeli formats', () => {
  assert.equal(normalizePhone('050-123-4567'), '0501234567');
  assert.equal(normalizePhone('+972 50 1234567'), '0501234567');
  assert.equal(normalizePhone('00972501234567'), '0501234567');
  assert.equal(normalizePhone(501234567), '0501234567', 'Excel drops the leading 0');
  assert.equal(normalizePhone('02-6360760'), '026360760');
  assert.equal(normalizePhone('abc'), '');
  assert.equal(normalizePhone('123'), '');
});

test('rowsToContacts: with headers in any order, without headers, dedupe, skip junk', () => {
  assert.deepEqual(rowsToContacts([['טלפון', 'שם'], ['0501111111', 'דוד'], ['', 'ריק'], ['0502222222', ' משה  כהן ']]),
    [{ phone: '0501111111', name: 'דוד' }, { phone: '0502222222', name: 'משה כהן' }]);
  assert.deepEqual(rowsToContacts([['יוסי', '052-3333333', 'הערה'], ['רבקה', '0524444444', '']]),
    [{ phone: '0523333333', name: 'יוסי' }, { phone: '0524444444', name: 'רבקה' }]);
  assert.equal(rowsToContacts([['שם', 'טלפון'], ['א', '0501111111'], ['ב', '0501111111']]).length, 1, 'same phone counted once (last wins)');
  assert.deepEqual(parseCsv('﻿שם;טלפון\r\n"כהן, דוד";050-1\r\n'), [['שם', 'טלפון'], ['כהן, דוד', '050-1']]);
});

async function start() {
  const env = { ADMIN_PASSWORD: 'pw', SIGNUP_DEFAULT: 'open', DATA_DIR: fs.mkdtempSync(path.join(os.tmpdir(), 'trivia-')), YEMOT_TTS: 'yes', YEMOT_HOLD_MS: '300' };
  const ctx = await createApp(env, { log: { log() {}, error() {} } });
  await new Promise(r => ctx.server.listen(0, r));
  ctx.url = 'http://127.0.0.1:' + ctx.server.address().port;
  const r = await fetch(ctx.url + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"email":"admin","password":"pw"}' });
  ctx.cookie = r.headers.get('set-cookie').split(';')[0];
  ctx.http = async (method, url, body, cookie = ctx.cookie) => {
    const res = await fetch(ctx.url + url, { method, headers: { 'Content-Type': 'application/json', cookie }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, body: await res.json().catch(() => null) };
  };
  ctx.sockets = [];
  ctx.close = async () => { ctx.sockets.forEach(s => s.close()); ctx.io.close(); await new Promise(r => ctx.server.close(r)); };
  return ctx;
}

test('import from a real Excel file; caller on the list appears by name; lists are per user', async () => {
  const ctx = await start();
  try {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('רשימה');
    ws.addRow(['שם מלא', 'נייד']);
    ws.addRow(['סבא אברהם', 527771234]);      // מספר בלי 0 (כמו שאקסל שומר)
    ws.addRow(['דודה שרה', '+972-54-1112222']);
    ws.addRow(['בלי טלפון', '']);
    const data = Buffer.from(await wb.xlsx.writeBuffer()).toString('base64');
    let r = await ctx.http('POST', '/api/contacts/import', { fileName: 'משפחה.xlsx', data });
    assert.deepEqual(r.body, { imported: 2, total: 2 });
    // הוספה ידנית ומיזוג
    assert.equal((await ctx.http('POST', '/api/contacts', { name: 'נכד יוסי', phone: '050-9998888' })).status, 200);
    assert.equal((await ctx.http('POST', '/api/contacts', { name: '', phone: '050' })).status, 400);
    r = await ctx.http('POST', '/api/contacts/import', { fileName: 'more.csv', data: Buffer.from('אמא,0503334444\n').toString('base64') });
    assert.equal(r.body.total, 4);
    assert.deepEqual((await ctx.http('GET', '/api/contacts')).body.map(c => c.name), ['אמא', 'בלי טלפון', 'דודה שרה', 'נכד יוסי', 'סבא אברהם'].filter(n => n !== 'בלי טלפון'));
    // שגיאות ברורות
    assert.match((await ctx.http('POST', '/api/contacts/import', { fileName: 'old.xls', data: 'AAAA' })).body.error, /xlsx/);
    assert.match((await ctx.http('POST', '/api/contacts/import', { fileName: 'x.xlsx', data: Buffer.from('garbage').toString('base64') })).body.error, /לא הצלחתי/);
    assert.match((await ctx.http('POST', '/api/contacts/import', { fileName: 'x.csv', data: Buffer.from('אין כאן כלום\n').toString('base64') })).body.error, /לא נמצאו/);
    // משתמש אחר לא רואה את הרשימה
    const su = await fetch(ctx.url + '/api/signup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'o@x.co', password: 'secret1', name: 'o' }) });
    const other = su.headers.get('set-cookie').split(';')[0];
    assert.deepEqual((await ctx.http('GET', '/api/contacts', undefined, other)).body, []);

    // משחק: מתקשר מהרשימה מופיע בשמו, מתקשר לא מוכר - "טלפון 123"
    const quiz = (await ctx.http('POST', '/api/quizzes', { title: 'מ', revealWhen: 'all', optStagger: 0, questions: [{ text: 'ש', options: ['א', 'ב'], correct: 0 }] })).body;
    const host = ioc(ctx.url, { forceNew: true, transports: ['websocket'], extraHeaders: { cookie: ctx.cookie } });
    ctx.sockets.push(host);
    await new Promise(res => host.on('connect', res));
    const { code } = await new Promise(res => host.emit('host:create', { quizId: quiz.id, hostKey: 'h' }, res));
    let players = [];
    host.on('players', l => { players = l; });
    const dial = async (id, phone) => {
      const y = p => fetch(ctx.url + '/api/yemot?' + new URLSearchParams({ ApiCallId: id, ApiPhone: phone, ...p })).then(r => r.text());
      await y({}); return y({ code0: code });
    };
    await dial('c1', '0527771234');
    await dial('c2', '0541112222');
    await dial('c3', '0580000123');
    await new Promise(res => setTimeout(res, 100));
    assert.deepEqual(players.map(p => p.name).sort(), ['דודה שרה', 'סבא אברהם', 'טלפון 123'].sort());
    // מחיקת הרשימה
    assert.equal((await ctx.http('DELETE', '/api/contacts')).status, 200);
    assert.deepEqual((await ctx.http('GET', '/api/contacts')).body, []);
  } finally { await ctx.close(); }
});
