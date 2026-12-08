// בדיקות לחיבור הטלפוני (ימות המשיח): מדמים את הבקשות שימות שולחת לשרת
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { io: ioc } = require('socket.io-client');
const { createApp } = require('../server');
const { say, read, voice } = require('../lib/phone');

const quiet = { log() {}, error() {} };
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function start(extra = {}) {
  const env = { ADMIN_PASSWORD: 'pw', SIGNUP_DEFAULT: 'open', DATA_DIR: fs.mkdtempSync(path.join(os.tmpdir(), 'trivia-')), YEMOT_HOLD_MS: '600', YEMOT_PHONE: '079-1234567', YEMOT_TTS: 'yes', ...extra };
  const ctx = await createApp(env, { log: quiet });
  await new Promise(r => ctx.server.listen(0, r));
  ctx.url = 'http://127.0.0.1:' + ctx.server.address().port;
  ctx.sockets = [];
  ctx.close = async () => { ctx.sockets.forEach(s => s.close()); ctx.io.close(); await new Promise(r => ctx.server.close(r)); };
  const login = await fetch(ctx.url + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"email":"admin","password":"pw"}' });
  ctx.cookie = login.headers.get('set-cookie').split(';')[0];
  return ctx;
}
// שיחה מדומה: שומרת את כל הערכים שנאספו, כמו שימות עושה
function call(ctx, phoneNumber, extra = {}) {
  const id = 'call' + Math.random().toString(36).slice(2);
  const collected = {};
  const c = {
    last: null,
    async send(values = {}, method = 'GET') {
      Object.assign(collected, values);
      const params = new URLSearchParams({ ApiCallId: id, ApiPhone: phoneNumber, ApiDID: '0791234567', ApiExtension: '1', ...extra, ...collected });
      const res = method === 'GET'
        ? await fetch(ctx.url + '/yemot?' + params)
        : await fetch(ctx.url + '/yemot', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: params.toString() });
      assert.match(res.headers.get('content-type'), /text\/plain/);
      c.last = await res.text();
      return c.last;
    },
    field() { const m = c.last.match(/^read=.*?=([^,]+),/); return m && m[1]; },
    async answer(v) { return c.send({ [c.field()]: v }); },
    hangup() { return c.send({ hangup: 'yes' }); },
  };
  return c;
}
async function hostGame(ctx, questions, autoAdvance = 0, more = {}) {
  const quiz = await fetch(ctx.url + '/api/quizzes', { method: 'POST', headers: { 'Content-Type': 'application/json', cookie: ctx.cookie }, body: JSON.stringify({ title: 'ט', autoAdvance, questions, revealWhen: 'all', optStagger: 0, showScore: true, ...more }) }).then(r => r.json());
  const host = ioc(ctx.url, { forceNew: true, transports: ['websocket'], extraHeaders: { cookie: ctx.cookie } });
  ctx.sockets.push(host);
  await new Promise(r => host.on('connect', r));
  const { code } = await new Promise(r => host.emit('host:create', { quizId: quiz.id, hostKey: 'h' }, r));
  host.players = [];
  host.on('players', l => { host.players = l; });
  return { host, code };
}
const once = (s, ev, ms = 5000) => new Promise((res, rej) => { const t = setTimeout(() => rej(new Error('timeout ' + ev)), ms); s.once(ev, d => { clearTimeout(t); res(d); }); });
const Q = (correct = 1, time = 10) => ({ text: 'ש', options: ['א', 'ב', 'ג', ''], correct, time });

test('phone: Yemot response format is valid (recorded files and TTS)', () => {
  assert.equal(say('שלום. עולם - 1,2=3&4'), 't-שלום עולם 1 2 3 4');
  assert.equal(read('f-001', 'code0', { max: 4, min: 4, sec: 15 }), 'read=f-001=code0,no,4,4,15,No,yes,yes,,,1,Ok,None,,no');
  assert.equal(voice(['correct', { n: 850 }, 'points'], false), 'f-006.n-850.f-007');
  assert.equal(voice(['correct', { n: 850 }, 'points'], true), 't-תשובה נכונה קיבלתם.t-850.t-נקודות');
  assert.equal(voice(['answer'], false), 'f-000', "keeps the user's existing recording 000 as the answer prompt");
});

test('phone: recorded-files mode (YEMOT_RECORDED_UPTO=023) uses f- files and n- numbers, hangs up at the end', async () => {
  const ctx = await start({ YEMOT_TTS: '', YEMOT_RECORDED_UPTO: '23' });
  try {
    const { host, code } = await hostGame(ctx, [Q(1)]);
    const c = call(ctx, '0521234567');
    assert.equal(await c.send(), 'read=f-001=code0,no,4,4,15,No,yes,yes,,,1,Ok,None,,no');
    assert.match(await c.answer('9999'), /^read=f-002=code1,/);
    assert.match(await c.answer(code), /^read=f-003=w1,/);
    const pq = c.send({ [c.field()]: 'None' });
    host.emit('host:next');
    assert.match(await pq, /^read=f-004\.n-1\.f-000=a0_\d+,no,1,1,\d+,No,yes,yes,,123,/);
    assert.match(await c.answer('2'), /^read=f-006\.n-\d+\.f-007\.f-009\.n-\d+\.f-007\.f-010\.n-1\.f-017\.n-1=/);
    const pe = c.send({ [c.field()]: 'None' });
    host.emit('host:next');
    assert.match(await pe, /^id_list_message=f-010\.n-1\.f-017\.n-1\.f-009\.n-\d+\.f-007\.f-011&go_to_folder=hangup$/);
  } finally { await ctx.close(); }
});

test('phone: join with code, wrong codes, full game, results by phone', async () => {
  const ctx = await start();
  try {
    const { host, code } = await hostGame(ctx, [Q(1), Q(2)]);
    const c = call(ctx, '0527654567');
    // כניסה
    let r = await c.send();
    assert.match(r, /^read=t-ברוכים הבאים.*=code0,no,4,4,15,No,yes,yes,,,1,Ok,None,,no$/);
    // קוד שגוי -> בקשה חוזרת
    r = await c.answer('0000');
    assert.match(r, /לא נמצא משחק עם הקוד הזה/); assert.equal(c.field(), 'code1');
    // קוד נכון
    r = await c.answer(code);
    assert.match(r, /הצטרפתם למשחק/);
    await sleep(50);
    assert.deepEqual(host.players.map(p => [p.name, p.online, p.phone, p.emoji]), [['טלפון 567', true, true, '📞']]);
    // בלובי: השרת מחזיק את הבקשה ומחזיר "ממתינים"
    let t0 = Date.now();
    r = await c.send({ [c.field()]: 'None' });
    assert.ok(Date.now() - t0 >= 550, 'held while waiting');
    assert.match(r, /^read=t-ממתינים/);
    // המנחה מתחיל שאלה בזמן שהטלפון ממתין -> תשובה מיידית עם השאלה
    const pending = c.send({ [c.field()]: 'None' });
    await sleep(100);
    t0 = Date.now();
    host.emit('host:next');
    r = await pending;
    assert.ok(Date.now() - t0 < 400, 'woken up by the question');
    assert.match(r, /שאלה מספר\.t-1\./);
    assert.match(r, /,no,1,1,\d+,No,yes,yes,,123,1,Ok,None,,no$/, 'only existing answers allowed (option 4 is empty)');
    // תשובה נכונה (ספרה 2 = אפשרות שנייה) -> כולם ענו -> מיד תוצאה
    const rev = once(host, 'reveal');
    r = await c.answer('2');
    await rev;
    assert.match(r, /תשובה נכונה קיבלתם\.t-\d+\.t-נקודות/);
    assert.match(r, /אתם במקום\.t-1\.t-מתוך\.t-1/);
    // שאלה 2: תשובה שגויה
    const p2 = c.send({ [c.field()]: 'None' });
    host.emit('host:next');
    r = await p2;
    assert.match(r, /שאלה מספר\.t-2\./);
    r = await c.answer('1');
    assert.match(r, /לא נכון התשובה הנכונה היא מספר\.t-3/);
    // סיום
    const p3 = c.send({ [c.field()]: 'None' });
    host.emit('host:next');
    r = await p3;
    assert.match(r, /^id_list_message=t-אתם במקום\.t-1\.t-מתוך\.t-1\.t-יש לכם\.t-\d+\.t-נקודות\.t-המשחק הסתיים תודה ולהתראות&go_to_folder=hangup$/);
  } finally { await ctx.close(); }
});

test('phone: game waits for phone players; hangup and redial keep score; POST works', async () => {
  const ctx = await start();
  try {
    const { host, code } = await hostGame(ctx, [Q(0, 20), Q(0, 20)]);
    const web = ioc(ctx.url, { forceNew: true, transports: ['websocket'] });
    ctx.sockets.push(web);
    await new Promise(r => web.on('connect', r));
    await new Promise(r => web.emit('player:join', { code, name: 'דוד', playerKey: 'w1' }, r));
    const c = call(ctx, '0501111222');
    await c.send(); await c.answer(code);
    // שאלה 1: שחקן הדפדפן עונה -> לא נחשף כי מחכים לטלפון
    const pq = c.send({ [c.field()]: 'None' }, 'POST');
    host.emit('host:next');
    let r = await pq;
    assert.match(r, /שאלה מספר\.t-1\./);
    let revealed = false; host.once('reveal', () => { revealed = true; });
    web.emit('player:answer', { choice: 0 });
    await sleep(300);
    assert.equal(revealed, false, 'waits for the phone player');
    const rev = once(host, 'reveal');
    r = await c.answer('1');
    await rev;
    const score = ctx.game.rooms.get(code).players.get('phone:0501111222').score;
    assert.ok(score >= 500);
    // ניתוק -> מסומן לא מחובר
    await c.hangup();
    await sleep(50);
    assert.equal(host.players.find(p => p.phone).online, false);
    // חיוג חוזר מאותו מספר -> אותו שחקן, אותו ניקוד
    const c2 = call(ctx, '0501111222');
    await c2.send();
    r = await c2.answer(code);
    assert.match(r, /הצטרפתם/);
    assert.equal(ctx.game.rooms.get(code).players.size, 2);
    assert.equal(ctx.game.rooms.get(code).players.get('phone:0501111222').score, score);
    // מנותק שלא ענה לא מעכב את המשחק (אחרי זמן החסד)
    const p2 = c2.send({ [c2.field()]: 'None' });
    host.emit('host:next');
    await p2;
    await c2.hangup();
    const rev2 = once(host, 'reveal', 7000);
    web.emit('player:answer', { choice: 0 });
    await rev2;
  } finally { await ctx.close(); }
});

test('phone: same last digits get unique names, 3 wrong codes end the call, kicked caller is told', async () => {
  const ctx = await start();
  try {
    const { host, code } = await hostGame(ctx, [Q()]);
    const a = call(ctx, '0521000555'); await a.send(); await a.answer(code);
    const b = call(ctx, '0532000555'); await b.send();
    assert.match(await b.answer(code), /הצטרפתם/);
    await sleep(50);
    assert.ok(host.players.some(p => p.name === 'טלפון 555 (2)'));
    const bad = call(ctx, '0549999999'); await bad.send();
    await bad.answer('1'); await bad.answer('2');
    assert.match(await bad.answer('3'), /^id_list_message=t-לא נמצא משחק.*&go_to_folder=hangup$/);
    host.emit('host:kick', { name: 'טלפון 555' });
    await sleep(50);
    assert.match(await a.send({ [a.field()]: 'None' }), /הוצאתם מהמשחק/);
  } finally { await ctx.close(); }
});

test('phone: optional secret key, late joiner mid-question, status exposes the number', async () => {
  const ctx = await start({ YEMOT_KEY: 's3cret' });
  try {
    const { host, code } = await hostGame(ctx, [Q(1, 20)]);
    assert.equal(await call(ctx, '0500000001').send(), 'go_to_folder=hangup');
    const c = call(ctx, '0500000002', { key: 's3cret' });
    host.emit('host:next');
    await sleep(100);
    await c.send();
    const r = await c.answer(code);
    assert.match(r, /הצטרפתם.*שאלה מספר\.t-1\./, 'joins straight into the running question');
    const st = await fetch(ctx.url + '/api/status').then(r => r.json());
    assert.equal(st.phone, '079-1234567');
  } finally { await ctx.close(); }
});

test('voice: recorded files up to 017 by default, newer prompts in computer voice', () => {
  const { voice } = require('../lib/phone');
  const mixed = voice(['answer', { n: 3 }, 'numberAnswer'], { all: false, upto: 17 });
  assert.match(mixed, /^f-000\.n-3\.t-הקישו את המספר ובסיום סולמית$/);
  assert.equal(voice(['numberAnswer'], { all: false, upto: 23 }), 'f-018');
  assert.match(voice(['answer'], { all: true }), /^t-/);
  assert.equal(voice(['numberAnswer'], false), 'f-018');
});

test('phone default: only 000 from a recording, everything else in Yemot computer voice', async () => {
  const ctx = await start({ YEMOT_TTS: '' });
  try {
    const { code } = await hostGame(ctx, [Q(1)]);
    const c = call(ctx, '0521234567');
    assert.match(await c.send(), /^read=t-/);
    void code;
  } finally { await ctx.close(); }
});

test('phone: choosing a team from the keypad in a team game', async () => {
  const ctx = await start({ YEMOT_TTS: '' });
  try {
    const { host, code } = await hostGame(ctx, [Q(1)], 0, { teams: 3, teamList: [{ name: 'יהודה' }, { name: 'לוי' }, { name: 'דן' }] });
    const c = call(ctx, '0521234567');
    await c.send();
    const menu = await c.answer(code);
    assert.match(menu, /^read=t-לבחירת קבוצה\.t-לקבוצת יהודה הקישו 1\.t-לקבוצת לוי הקישו 2\.t-לקבוצת דן הקישו 3\.t-לשיבוץ אוטומטי הקישו 0=team\d+,no,1,1,15,No,yes,yes,,0123,/);
    const after = await c.answer('3');
    assert.match(after, /t-קבוצת דן/);
    await sleep(100);
    assert.equal(host.players[0].team, 2);
  } finally { await ctx.close(); }
});

test('server restart mid-game: open games are restored for host, players and a call in progress', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'trivia-'));
  const ctx1 = await start({ DATA_DIR: dir });
  let ctx2;
  try {
    const { host, code } = await hostGame(ctx1, [Q(1, 20), Q(2, 20)]);
    const p = ioc(ctx1.url, { forceNew: true, transports: ['websocket'] }); ctx1.sockets.push(p);
    await new Promise(r => p.on('connect', r));
    await new Promise(r => p.emit('player:join', { code, name: 'דפדפן', playerKey: 'kp' }, r));
    const c = call(ctx1, '0521234567');
    await c.send(); await c.answer(code);
    // שאלה 1: הדפדפן עונה נכון, הטלפון עונה נכון
    host.emit('host:next'); await sleep(200);
    p.emit('player:answer', { choice: 1 });
    const q = await c.send(); assert.match(q, /=a0_/);
    await c.answer('2');
    await sleep(300);
    // הפעלה מחדש (כמו עדכון גרסה ב-Render)
    await ctx1.game.shutdown();
    await ctx1.close();
    ctx2 = await start({ DATA_DIR: dir });
    // המנחה חוזר לאותו משחק
    const h2 = ioc(ctx2.url, { forceNew: true, transports: ['websocket'], extraHeaders: { cookie: ctx2.cookie } }); ctx2.sockets.push(h2);
    await new Promise(r => h2.on('connect', r));
    const res = await new Promise(r => h2.emit('host:resume', { code, hostKey: 'h' }, r));
    assert.equal(res.state, 'reveal', JSON.stringify(res).slice(0, 200));
    assert.equal(res.players.length, 2);
    const top = await new Promise(r => h2.emit('host:top', {}, r));
    assert.ok(top.leaderboard.every(x => x.score > 0), 'scores survived the restart');
    // המשתתף בדפדפן מתחבר מחדש עם אותו מפתח
    const p2 = ioc(ctx2.url, { forceNew: true, transports: ['websocket'] }); ctx2.sockets.push(p2);
    await new Promise(r => p2.on('connect', r));
    const j = await new Promise(r => p2.emit('player:join', { code, name: 'דפדפן', playerKey: 'kp' }, r));
    assert.equal(j.ok, true); assert.ok(j.score > 0);
    // השיחה ממשיכה בלי לבקש קוד שוב (ימות שולחת את כל מה שהוקש)
    ctx1.url = ctx2.url;
    const after = await c.send();
    assert.doesNotMatch(after, /=code\d/, 'caller is not asked for the code again');
    h2.emit('host:next'); await sleep(200);
    const q2 = await c.send(); assert.match(q2, /=a1_/, 'the call gets question 2: ' + q2);
    // משחק שהסתיים נמחק מהשמירה
    const end = new Promise(r => h2.once('ended', r)); h2.emit('host:end'); await end;
    await sleep(100);
    assert.equal(await ctx2.store.getLive(code), null);
  } finally { if (ctx2) await ctx2.close(); }
});

test('phone: a player the host added with a phone number joins as that player when calling', async () => {
  const ctx = await start();
  try {
    const { host, code } = await hostGame(ctx, [Q(1)]);
    const add = await new Promise(r => host.emit('host:addPlayer', { name: 'סבא משה', tel: '052-111-2233' }, r));
    assert.equal(add.ok, true);
    assert.equal(add.players[0].tel, '0521112233');
    assert.match((await new Promise(r => host.emit('host:addPlayer', { name: 'אחר', tel: '0521112233' }, r))).error, /כבר שייך/);
    const c = call(ctx, '+972521112233');
    await c.send();
    assert.match(await c.answer(code), /הצטרפתם למשחק/);
    await sleep(50);
    assert.deepEqual(host.players.map(p => [p.name, p.phone]), [['סבא משה', true]], 'same player, the name the host gave');
    const list = (await new Promise(r => host.emit('host:players', {}, r))).players;
    assert.equal(list.length, 1); assert.equal(list[0].manual, false);
  } finally { await ctx.close(); }
});
