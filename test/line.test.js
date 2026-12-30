const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'); const os = require('os'); const path = require('path'); const vm = require('vm');
const { createApp } = require('../server');
const { Lockout } = require('../lib/line/auth');
const { speakable, stripQuoted, chunks } = require('../lib/line/speech');
const { waitFor } = require('../lib/line/menus/email');

const KEY = 'test-key-1234567890';
const log = { log() {}, error() {} };
const URL_A = `https://script.google.com/macros/s/${'A'.repeat(40)}/exec`;
const URL_B = `https://script.google.com/macros/s/${'B'.repeat(40)}/exec`;
let seq = 0;

// מריץ את הסקריפט האמיתי מול תיבה מדומה
function fakeGoogle() {
  const boxes = {};
  return {
    boxes,
    deploy(url, code, email, messages) {
      const msgs = messages.map((m, i) => ({ id: `${email}-${i}`, unread: true, trashed: false, files: 0, ...m }));
      const wrap = (m) => ({ getId: () => m.id, getFrom: () => m.from, getSubject: () => m.subject, getDate: () => new Date(m.date || Date.now() - 1000), getPlainBody: () => m.body, getAttachments: () => Array(m.files), isUnread: () => m.unread, isInTrash: () => m.trashed, isDraft: () => false, markRead() { m.unread = false; }, moveToTrash() { m.trashed = true; } });
      const ctx = {
        GmailApp: {
          getInboxUnreadCount: () => 1,
          search: (q) => msgs.filter((m) => !m.trashed && (!q.includes('is:unread') || m.unread)),
          getMessagesForThreads: (t) => t.map((m) => [wrap(m)]),
          getMessageById: (id) => wrap(msgs.find((m) => m.id === id)),
        },
        Session: { getEffectiveUser: () => ({ getEmail: () => email }) },
        ContentService: { MimeType: {}, createTextOutput: (s) => ({ s, setMimeType() { return this; } }) },
      };
      vm.createContext(ctx); vm.runInContext(code, ctx);
      boxes[url] = { msgs, post: (body) => ctx.doPost({ postData: { contents: body } }).s };
    },
    fetch: async (url, o) => ({ text: async () => (boxes[url] ? boxes[url].post(o.body) : '<html>no</html>') }),
  };
}

async function setup(t, extra = {}, opts = {}) {
  const google = fakeGoogle();
  const env = { ADMIN_PASSWORD: 'pw', DATA_DIR: fs.mkdtempSync(path.join(os.tmpdir(), 'line-')), LINE_KEY: KEY, LINE_PIN: '4821', LINE_PHONES: '050-0000001', ...extra };
  const ctx = await createApp(env, { log, fetchImpl: google.fetch, ...opts });
  await new Promise((r) => ctx.server.listen(0, r));
  t.after(() => { ctx.io.close(); ctx.server.closeAllConnections(); });
  const base = `http://127.0.0.1:${ctx.server.address().port}`;
  const json = async (method, url, body, cookie) => {
    const r = await fetch(base + '/api/' + url, { method, headers: { 'Content-Type': 'application/json', ...(cookie && { cookie }) }, body: body && JSON.stringify(body) });
    return { status: r.status, body: await r.json(), cookie: r.headers.get('set-cookie')?.split(';')[0] };
  };
  const dial = (phone = '0500000001', key = KEY, method = 'POST') => {
    const p = { ApiCallId: `c${++seq}`, ApiPhone: phone, ApiDID: '0770000000', ApiRealDID: '0770000000', ApiExtension: '9' };
    let last = '';
    return async (value) => {
      if (value !== undefined) p[last.match(/=(val_\d+),/)[1]] = value;
      const q = new URLSearchParams(p);
      const res = await fetch(`${base}/line/${key}${method === 'GET' ? '?' + q : ''}`, method === 'GET' ? {} : { method, body: q });
      last = await res.text();
      return { status: res.status, body: last };
    };
  };
  const admin = (await json('POST', 'login', { email: 'admin', password: 'pw' })).cookie;
  const addFriend = async (name, phone, pin, url, email, messages) => {
    const { body: u } = await json('POST', 'line-users', { name, phones: phone }, admin);
    const { body: info } = await json('POST', 'line-setup/info', { token: u.token });
    google.deploy(url, info.script, email, messages);
    return { u, saved: await json('POST', 'line-setup/save', { token: u.token, pin, url }) };
  };
  return { json, dial, admin, google, addFriend };
}

for (const method of ['GET', 'POST']) {
  test(`קו: כניסה עם ההגדרות מהשרת ותפריט ${method}`, async (t) => {
    const { dial } = await setup(t);
    const step = dial('0500000001', KEY, method);
    assert.match((await step()).body, /הקוד הסודי/);
    assert.match((await step('4821')).body, /תפריט ראשי/);
    assert.match((await step('1')).body, /עדיין לא מחוברת.*תפריט ראשי/s);
    assert.match((await step('2')).body, /השירים יחוברו.*תפריט ראשי/s);
    assert.match((await step('9')).body, /להתראות.*g-hangup/);
  });
}

test('קו: מספר זר, מפתח שגוי וקוד שגוי', async (t) => {
  const { dial } = await setup(t);
  assert.match((await dial('0529999999')()).body, /אינו מורשה.*g-hangup/);
  assert.equal((await dial('0500000001', 'wrong')()).status, 404);
  const step = dial(); await step();
  assert.match((await step('1111')).body, /הקוד שגוי/);
  assert.match((await step('4821')).body, /תפריט ראשי/);
});

test('קו: נעילה', () => {
  let now = 0; const l = new Lockout({ max: 3, now: () => now });
  for (let i = 0; i < 3; i++) l.fail('a');
  assert.equal(l.isLocked('a'), true); assert.equal(l.isLocked('b'), false);
  now = 31 * 60_000; assert.equal(l.isLocked('a'), false);
});

test('קו: כל חבר שומע רק את התיבה שלו', async (t) => {
  const { dial, addFriend, google } = await setup(t);
  const a = await addFriend('אבי', '0520000001', '1111', URL_A, 'a@x.com', [
    { from: '"משה כהן" <m@x.com>', subject: 'שלום, מה נשמע?', body: 'סודי של אבי.\nhttps://x.co/a?b=c&d\n> ישן', files: 2, date: Date.now() - 1000 },
    { from: 'b@y.co.il', subject: '', body: '', date: Date.now() - 5000 }]);
  const b = await addFriend('בני', '0520000002', '2222', URL_B, 'b@x.com', [{ from: 'z@z.com', subject: 'לבני', body: 'סודי של בני' }]);
  assert.equal(a.saved.body.email, 'a@x.com'); assert.equal(b.saved.status, 200);

  const step = dial('+972520000001'); await step();
  assert.match((await step('2222')).body, /הקוד שגוי/); // הקוד של בני לא פותח את אבי
  await step('1111'); await step('1');
  const head = (await step('1')).body;
  assert.match(head, /הודעות חדשות 2 הודעה 1 מאת משה כהן נושא שלום מה נשמע התקבלה/);
  const body = (await step('None')).body;
  assert.match(body, /סודי של אבי קישור/); assert.doesNotMatch(body, /בני|ישן/);
  assert.match((await step('None')).body, /מצורפים 2 קבצים/);
  assert.match((await step('None')).body, /להודעה הבאה הקש 1/);
  assert.equal(google.boxes[URL_A].msgs[0].unread, false);
  assert.match((await step('1')).body, /הודעה 2 מאת b שטרודל y נקודה co נקודה il נושא ללא נושא/);
  assert.match((await step('7')).body, /לאשפה הקש 1/);
  assert.match((await step('1')).body, /הועברה לאשפה.*אין הודעות נוספות.*אימיילים להודעות חדשות/s);
  assert.equal(google.boxes[URL_A].msgs[1].trashed, true);
  assert.equal(google.boxes[URL_B].msgs[0].trashed, false);
  assert.match((await step('1')).body, /אין הודעות חדשות/);
  assert.match((await step('2')).body, /הודעה 1 מאת משה כהן/);

  const s2 = dial('0520000002'); await s2(); await s2('2222'); await s2('1'); await s2('1');
  assert.match((await s2('None')).body, /סודי של בני/);
});

test('קו: תיבה שלא עונה לא מפילה את השיחה', async (t) => {
  const { dial, addFriend, google } = await setup(t);
  await addFriend('אבי', '0520000001', '1111', URL_A, 'a@x.com', []);
  delete google.boxes[URL_A];
  const step = dial('0520000001'); await step(); await step('1111'); await step('1');
  assert.match((await step('1')).body, /לא הצלחתי להתחבר.*תפריט ראשי/s);
});

test('קו: הרשאות, קישור חד פעמי ובדיקות קלט', async (t) => {
  const { json, admin, addFriend } = await setup(t);
  assert.equal((await json('GET', 'line-users')).status, 401);
  const { u } = await addFriend('אבי', '0520000001', '1111', URL_A, 'a@x.com', []);
  assert.equal((await json('POST', 'line-setup/info', { token: u.token })).status, 400); // נוצל
  assert.equal((await json('POST', 'line-setup/info', {})).status, 400);
  const list = await json('GET', 'line-users', undefined, admin);
  assert.doesNotMatch(JSON.stringify(list.body), /pinHash|script\.google|setupHash|a@x/);
  assert.match((await json('POST', 'line-users', { name: 'גד', phones: '052-0000001' }, admin)).body.error, /כבר שייך/);
  assert.equal((await json('POST', 'line-users', { name: 'גד', phones: '12' }, admin)).status, 400);
  const { body: g } = await json('POST', 'line-users', { name: 'גד', phones: '0520000003, 0771234567' }, admin);
  assert.equal(g.phones.length, 2);
  for (const url of ['https://evil.com/exec', 'http://127.0.0.1/', URL_A + '?x']) assert.equal((await json('POST', 'line-setup/save', { token: g.token, pin: '1234', url })).status, 400);
  assert.match((await json('POST', 'line-setup/save', { token: g.token, pin: '1234', url: URL_A })).body.error, /לא תואם/); // תיבה של אחר
  assert.equal((await json('DELETE', 'line-users/' + g.id, undefined, admin)).status, 200);
  assert.equal((await json('POST', 'line-setup/info', { token: g.token })).status, 400);
});

test('קו: בלי הגדרות הקו כבוי והמשחק עולה', async (t) => {
  const { dial, json, admin } = await setup(t, { LINE_KEY: '', LINE_PIN: '', LINE_PHONES: '' });
  assert.equal((await dial()()).status, 404);
  assert.equal((await json('GET', 'line-users', undefined, admin)).body.active, false);
});

test('קו: הכנת טקסט להקראה והמתנה לתשובה איטית', async () => {
  assert.equal(speakable('ד"ר לוי: 3.5% & "כן" = 1-2 | א\'🙂'), 'דר לוי 3 נקודה 5 כן 1 2 א');
  assert.equal(stripQuoted('תודה\n\nOn Mon, Dec 1, 2026 at 10:00 A <a@b.c>\nwrote:\n> x'), 'תודה');
  assert.equal(stripQuoted('בתאריך הקרוב נפגש\nבשעה טובה'), 'בתאריך הקרוב נפגש\nבשעה טובה');
  assert.ok(chunks('מילה '.repeat(500)).every((c) => c.length <= 350));
  let waits = 0;
  const call = { read: async () => { waits++; return 'None'; } };
  assert.equal(await waitFor(call, new Promise((r) => setTimeout(r, 55, 'ok')), 20), 'ok');
  assert.equal(waits, 2);
});
