// בדיקות לפיצ'רים: סקרים, שקופיות, ניקוד כפול, 10 המובילים, היסטוריית משחקים, מדיה בענן
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { io: ioc } = require('socket.io-client');
const { createApp } = require('../server');
const { parseCloudinaryUrl, signParams } = require('../lib/media');

const quiet = { log() {}, error() {} };
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function start(extra = {}, opts = {}) {
  const env = { ADMIN_PASSWORD: 'pw', SIGNUP_DEFAULT: 'open', DATA_DIR: fs.mkdtempSync(path.join(os.tmpdir(), 'trivia-')), ...extra };
  const ctx = await createApp(env, { log: quiet, ...opts });
  await new Promise(r => ctx.server.listen(0, r));
  ctx.url = 'http://127.0.0.1:' + ctx.server.address().port;
  ctx.sockets = [];
  ctx.close = async () => { ctx.sockets.forEach(s => s.close()); ctx.io.close(); await new Promise(r => ctx.server.close(r)); };
  const r = await fetch(ctx.url + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"email":"admin","password":"pw"}' });
  ctx.cookie = r.headers.get('set-cookie').split(';')[0];
  ctx.http = async (method, url, body) => {
    const res = await fetch(ctx.url + url, { method, headers: { 'Content-Type': 'application/json', cookie: ctx.cookie }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, body: await res.json().catch(() => null) };
  };
  return ctx;
}
function connect(ctx, cookie) {
  const s = ioc(ctx.url, { forceNew: true, transports: ['websocket'], extraHeaders: cookie ? { cookie } : {} });
  ctx.sockets.push(s);
  return new Promise(r => s.on('connect', () => r(s)));
}
const emit = (s, ev, data) => new Promise(r => s.emit(ev, data, r));
const once = (s, ev, ms = 5000) => new Promise((res, rej) => { const t = setTimeout(() => rej(new Error('timeout ' + ev)), ms); s.once(ev, d => { clearTimeout(t); res(d); }); });

async function game(ctx, quiz) {
  const q = (await ctx.http('POST', '/api/quizzes', { title: 'פיצ׳רים', revealWhen: 'all', optStagger: 0, ...quiz })).body;
  const host = await connect(ctx, ctx.cookie);
  const r = await emit(host, 'host:create', { quizId: q.id, hostKey: 'h' });
  assert.ok(r.code, JSON.stringify(r));
  return { host, code: r.code, quiz: q, created: r };
}
async function players(ctx, code, n) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const s = await connect(ctx);
    await emit(s, 'player:join', { code, name: 'שחקן' + i, playerKey: 'k' + i });
    out.push(s);
  }
  return out;
}

test('polls: no correct answer, no points, distribution shown, report lists the votes', async () => {
  const ctx = await start();
  try {
    const { host, code } = await game(ctx, { questions: [
      { type: 'poll', text: 'מה אתם מעדיפים?', options: ['תנ"ך', 'גמרא', 'הלכה', ''], time: 10 },
      { text: 'ש', options: ['א', 'ב'], correct: 0, time: 10 },
    ] });
    const ps = await players(ctx, code, 3);
    let q = once(host, 'question'); host.emit('host:next');
    const hq = await q;
    assert.equal(hq.type, 'poll'); assert.equal(hq.number, 1); assert.equal(hq.count, 2);
    const results = ps.map(s => once(s, 'result'));
    const rev = once(host, 'reveal');
    ps[0].emit('player:answer', { choice: 1 }); ps[1].emit('player:answer', { choice: 1 }); ps[2].emit('player:answer', { choice: 2 });
    const r = await rev;
    assert.deepEqual([r.type, r.correct, r.counts, r.total], ['poll', -1, [0, 2, 1, 0], 3]);
    assert.ok(r.leaderboard.every(p => p.score === 0), 'polls give no points');
    assert.ok((await Promise.all(results)).every(x => x.poll === true));
    q = once(host, 'question'); host.emit('host:next'); await q;
    const rev2 = once(host, 'reveal'); ps.forEach(s => s.emit('player:answer', { choice: 0 })); await rev2;
    const end = once(host, 'ended'); host.emit('host:next');
    const e = await end;
    assert.equal(e.results.questions[0].type, 'poll');
    assert.deepEqual(e.results.questions[0].counts, [0, 2, 1, 0]);
    assert.equal(e.results.players.find(p => p.name === 'שחקן2').answers[0], 'poll:הלכה');
  } finally { await ctx.close(); }
});

test('slides: shown between questions, no answers, numbering skips them, auto-advance uses slide time', async () => {
  const ctx = await start();
  try {
    const { host, code } = await game(ctx, { autoAdvance: 3, questions: [
      { type: 'slide', text: 'מזל טוב לסבא!', image: 'https://example.com/a.jpg', video: 'https://youtu.be/xyz', time: 3 },
      { text: 'ש', options: ['א', 'ב'], correct: 0, time: 10 },
    ] });
    const [p] = await players(ctx, code, 1);
    const ps = once(p, 'slide');
    const hs = once(host, 'slide');
    host.emit('host:next');
    const s = await hs;
    assert.deepEqual([s.type, s.text, s.image, s.video, s.number, s.count], ['slide', 'מזל טוב לסבא!', 'https://example.com/a.jpg', 'https://youtu.be/xyz', 0, 1]);
    assert.equal((await ps).text, 'מזל טוב לסבא!');
    p.emit('player:answer', { choice: 0 }); // מתעלמים
    // מעבר אוטומטי אחרי זמן התצוגה של השקופית
    const t0 = Date.now();
    const q = await once(host, 'question', 6000);
    assert.ok(Date.now() - t0 > 2500);
    assert.equal(q.number, 1, 'first real question is number 1');
    const rev = once(host, 'reveal'); p.emit('player:answer', { choice: 0 }); await rev;
    const end = await once(host, 'ended', 6000);
    assert.equal(end.results.questions.length, 1, 'slides are not in the report');
    assert.deepEqual(end.results.players[0].answers, ['right']);
  } finally { await ctx.close(); }
});

test('double points question; top-10 on demand; game saved to history with report', async () => {
  const ctx = await start();
  try {
    const { host, code, quiz } = await game(ctx, { questions: [
      { text: 'רגילה', options: ['א', 'ב'], correct: 0, time: 20 },
      { text: 'כפולה', options: ['א', 'ב'], correct: 0, time: 20, double: true },
    ] });
    const ps = await players(ctx, code, 12);
    const top0 = await emit(host, 'host:top', {});
    assert.equal(top0.players, 12); assert.equal(top0.leaderboard.length, 10, 'top 10 only');
    let q = once(host, 'question'); host.emit('host:next'); await q;
    let rev = once(host, 'reveal'); ps.forEach((s, i) => s.emit('player:answer', { choice: i === 0 ? 0 : 1 })); await rev;
    const single = (await emit(host, 'host:top', {})).leaderboard[0];
    assert.equal(single.name, 'שחקן0');
    q = once(host, 'question'); host.emit('host:next');
    assert.equal((await q).double, true);
    rev = once(host, 'reveal'); ps.forEach((s, i) => s.emit('player:answer', { choice: i === 0 ? 0 : 1 })); await rev;
    const after = (await emit(host, 'host:top', {})).leaderboard[0];
    const gained = after.score - single.score;
    assert.ok(gained >= 1000 && gained <= 2000, 'double question gives 1000-2000 points, got ' + gained);
    const end = once(host, 'ended'); host.emit('host:next'); await end;
    await sleep(100);
    const list = (await ctx.http('GET', '/api/games')).body;
    assert.equal(list.length, 1);
    assert.deepEqual([list[0].title, list[0].players, list[0].played, list[0].winner.name], ['פיצ׳רים', 12, 2, 'שחקן0']);
    const full = (await ctx.http('GET', '/api/games/' + list[0].id)).body;
    assert.equal(full.results.players.length, 12);
    assert.equal(full.quizId, quiz.id);
    // משתמש אחר לא רואה את ההיסטוריה
    const su = await fetch(ctx.url + '/api/signup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'x@y.co', password: 'secret1', name: 'x' }) });
    const other = su.headers.get('set-cookie').split(';')[0];
    const og = await fetch(ctx.url + '/api/games/' + list[0].id, { headers: { cookie: other } });
    assert.equal(og.status, 404);
    assert.equal((await ctx.http('DELETE', '/api/games/' + list[0].id)).status, 200);
    assert.deepEqual((await ctx.http('GET', '/api/games')).body, []);
  } finally { await ctx.close(); }
});

test('cloud media (Cloudinary): signed upload, only own folder accepted, library per user, delete', async () => {
  const destroyed = [];
  const fetchImpl = async (url, opts) => { destroyed.push({ url, body: String(opts.body) }); return { ok: true, status: 200, json: async () => ({ result: 'ok' }) }; };
  const ctx = await start({ CLOUDINARY_URL: 'cloudinary://123456:topsecret@democloud' }, { fetchImpl });
  try {
    assert.equal((await fetch(ctx.url + '/api/status').then(r => r.json())).cloud, true);
    const sig = (await ctx.http('POST', '/api/media/sign', {})).body;
    assert.equal(sig.url, 'https://api.cloudinary.com/v1_1/democloud/auto/upload');
    assert.equal(sig.fields.api_key, '123456');
    assert.equal(sig.fields.folder, 'trivia/admin');
    const expected = crypto.createHash('sha1').update(`folder=trivia/admin&timestamp=${sig.fields.timestamp}topsecret`).digest('hex');
    assert.equal(sig.fields.signature, expected, 'Cloudinary signature format');
    assert.ok(!JSON.stringify(sig).includes('topsecret'), 'secret never sent to the browser');
    // רישום: רק מהענן שלנו ומהתיקייה של המשתמש
    assert.equal((await ctx.http('POST', '/api/media', { url: 'https://evil.com/x.jpg', publicId: 'trivia/admin/x' })).status, 400);
    assert.equal((await ctx.http('POST', '/api/media', { url: 'https://res.cloudinary.com/democloud/image/upload/x.jpg', publicId: 'trivia/other/x' })).status, 400);
    const m = (await ctx.http('POST', '/api/media', { url: 'https://res.cloudinary.com/democloud/video/upload/v1/trivia/admin/clip.mp4', publicId: 'trivia/admin/clip', type: 'video', name: 'סרטון', bytes: 1234 })).body;
    assert.equal(m.type, 'video');
    assert.equal((await ctx.http('GET', '/api/media')).body.length, 1);
    assert.equal((await ctx.http('DELETE', '/api/media/' + m.id)).status, 200);
    assert.match(destroyed[0].url, /democloud\/video\/destroy$/);
    assert.match(destroyed[0].body, /public_id=trivia%2Fadmin%2Fclip/);
    assert.deepEqual((await ctx.http('GET', '/api/media')).body, []);
  } finally { await ctx.close(); }
  const none = await start();
  try {
    assert.equal((await none.http('POST', '/api/media/sign', {})).status, 503);
  } finally { await none.close(); }
  assert.deepEqual(parseCloudinaryUrl('cloudinary://k:s@c'), { apiKey: 'k', apiSecret: 's', cloudName: 'c' });
  assert.equal(parseCloudinaryUrl('nope'), null);
  assert.equal(signParams({ b: 2, a: 1 }, 'S'), crypto.createHash('sha1').update('a=1&b=2S').digest('hex'));
});

test('several games run at the same time, isolated from each other (browser + phone)', async () => {
  const ctx = await start({ YEMOT_TTS: 'yes', YEMOT_HOLD_MS: '300' });
  try {
    const g1 = await game(ctx, { questions: [{ text: 'ש1', options: ['א', 'ב'], correct: 0, time: 20 }] });
    const g2 = await game(ctx, { questions: [{ text: 'ש2', options: ['א', 'ב'], correct: 1, time: 20 }] });
    assert.notEqual(g1.code, g2.code);
    const [a] = await players(ctx, g1.code, 1);
    const [b] = await players(ctx, g2.code, 1);
    // טלפון מצטרף למשחק 2 לפי קוד
    const callId = 'c' + Date.now();
    const y = async params => (await fetch(ctx.url + '/api/yemot?' + new URLSearchParams({ ApiCallId: callId, ApiPhone: '0501234567', ...params }))).text();
    await y({});
    assert.match(await y({ code0: g2.code }), /הצטרפתם/);
    const qa = once(g1.host, 'question'); g1.host.emit('host:next'); await qa;
    let got2 = false; b.once('question', () => { got2 = true; });
    await sleep(200);
    assert.equal(got2, false, 'starting game 1 does not affect game 2');
    assert.equal(ctx.game.rooms.get(g2.code).players.size, 2);
    assert.equal(ctx.game.rooms.get(g1.code).players.size, 1);
  } finally { await ctx.close(); }
});

test('fixed game code: same code every time, reused after the game, blocked while another user holds it', async () => {
  const ctx = await start();
  try {
    const q = (await ctx.http('POST', '/api/quizzes', { title: 'קבוע', fixedCode: '2580', questions: [{ text: 'ש', options: ['א', 'ב'] }] })).body;
    assert.equal(q.fixedCode, '2580');
    assert.equal((await ctx.http('POST', '/api/quizzes', { title: 'x', fixedCode: '12a4', questions: [] })).body.fixedCode, '', 'invalid code ignored');
    const host = await connect(ctx, ctx.cookie);
    let r = await emit(host, 'host:create', { quizId: q.id, hostKey: 'h1' });
    assert.equal(r.code, '2580');
    // אותו בעלים פותח שוב - המשחק הקודם נסגר והקוד עובר למשחק החדש
    const [p] = await players(ctx, '2580', 1);
    const ended = once(p, 'ended');
    r = await emit(host, 'host:create', { quizId: q.id, hostKey: 'h2' });
    assert.equal(r.code, '2580');
    await ended;
    // משתמש אחר עם אותו קוד - חסום כל עוד המשחק פעיל
    const su = await fetch(ctx.url + '/api/signup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'b@x.co', password: 'secret1', name: 'b' }) });
    const other = su.headers.get('set-cookie').split(';')[0];
    const q2 = await fetch(ctx.url + '/api/quizzes', { method: 'POST', headers: { 'Content-Type': 'application/json', cookie: other }, body: JSON.stringify({ title: 'אחר', fixedCode: '2580', questions: [{ text: 'ש', options: ['א', 'ב'] }] }) }).then(x => x.json());
    const h2 = await connect(ctx, other);
    assert.match((await emit(h2, 'host:create', { quizId: q2.id, hostKey: 'z' })).error, /תפוס/);
    // אחרי שהמשחק מסתיים - הקוד מתפנה
    const e = once(host, 'ended'); host.emit('host:end'); await e;
    assert.equal((await emit(h2, 'host:create', { quizId: q2.id, hostKey: 'z' })).code, '2580');
  } finally { await ctx.close(); }
});
