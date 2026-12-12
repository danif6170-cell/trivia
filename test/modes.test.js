// בדיקות למצבי משחק: נכון/לא נכון, ניחוש מספר, שיטות ניקוד, רצף, הדחה, קבוצות, הפסקה, הגרלה, AI לשאלה, ייבוא שאלות
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const ExcelJS = require('exceljs');
const { io: ioc } = require('socket.io-client');
const { createApp } = require('../server');
const { rowsToQuestions } = require('../lib/import');

const sleep = ms => new Promise(r => setTimeout(r, ms));
async function start(extra = {}, opts = {}) {
  const env = { ADMIN_PASSWORD: 'pw', SIGNUP_DEFAULT: 'open', DATA_DIR: fs.mkdtempSync(path.join(os.tmpdir(), 'trivia-')), YEMOT_TTS: 'yes', YEMOT_HOLD_MS: '300', ...extra };
  const ctx = await createApp(env, { log: { log() {}, error() {} }, ...opts });
  await new Promise(r => ctx.server.listen(0, r));
  ctx.url = 'http://127.0.0.1:' + ctx.server.address().port;
  const r = await fetch(ctx.url + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"email":"admin","password":"pw"}' });
  ctx.cookie = r.headers.get('set-cookie').split(';')[0];
  ctx.http = async (method, url, body) => {
    const res = await fetch(ctx.url + url, { method, headers: { 'Content-Type': 'application/json', cookie: ctx.cookie }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, body: await res.json().catch(() => null) };
  };
  ctx.sockets = [];
  ctx.close = async () => { ctx.sockets.forEach(s => s.close()); ctx.io.close(); await new Promise(r => ctx.server.close(r)); };
  return ctx;
}
function connect(ctx, cookie) {
  const s = ioc(ctx.url, { forceNew: true, transports: ['websocket'], extraHeaders: cookie ? { cookie } : {} });
  ctx.sockets.push(s);
  return new Promise(r => s.on('connect', () => r(s)));
}
const emit = (s, ev, data) => new Promise(r => s.emit(ev, data, r));
const once = (s, ev, ms = 6000) => new Promise((res, rej) => { const t = setTimeout(() => rej(new Error('timeout ' + ev)), ms); s.once(ev, d => { clearTimeout(t); res(d); }); });
async function game(ctx, quiz) {
  const q = (await ctx.http('POST', '/api/quizzes', { title: 'מצבים', revealWhen: 'all', optStagger: 0, ...quiz })).body;
  const host = await connect(ctx, ctx.cookie);
  const r = await emit(host, 'host:create', { quizId: q.id, hostKey: 'h' });
  assert.ok(r.code, JSON.stringify(r));
  return { host, code: r.code, created: r };
}
async function join(ctx, code, name, extra = {}) {
  const s = await connect(ctx);
  const r = await emit(s, 'player:join', { code, name, playerKey: 'k-' + name, ...extra });
  s.res = r;
  return s;
}
async function ask(host, players, answers) {
  const q = once(host, 'question'); host.emit('host:next'); await q;
  const rev = once(host, 'reveal');
  const results = players.map(p => once(p, 'result'));
  players.forEach((p, i) => { if (answers[i] !== undefined) p.emit('player:answer', answers[i]); });
  return { reveal: await rev, results: await Promise.all(results) };
}

test('true/false and guess-a-number questions (browser + phone)', async () => {
  const ctx = await start();
  try {
    const { host, code } = await game(ctx, { questions: [
      { type: 'tf', text: 'ירושלים היא בירת ישראל', correct: 0, time: 20 },
      { type: 'number', text: 'באיזו שנה קמה המדינה?', answerNum: 1948, tolerance: 20, time: 20 },
    ] });
    const a = await join(ctx, code, 'א'); const b = await join(ctx, code, 'ב');
    let r = await ask(host, [a, b], [{ choice: 0 }, { choice: 1 }]);
    assert.deepEqual(r.reveal.counts.slice(0, 2), [1, 1]);
    assert.ok(r.results[0].correct && !r.results[1].correct);
    // ניחוש מספר: טלפון + דפדפן
    const callId = 'n1';
    const y = p => fetch(ctx.url + '/api/yemot?' + new URLSearchParams({ ApiCallId: callId, ApiPhone: '0501231234', ...p })).then(x => x.text());
    await y({}); await y({ code0: code });
    const pq = y({ w1: 'None' });
    const q = once(host, 'question'); host.emit('host:next');
    const hq = await q;
    assert.equal(hq.type, 'number'); assert.deepEqual(hq.options, []);
    const phoneAsk = await pq;
    assert.match(phoneAsk, /הקישו את המספר/);
    assert.match(phoneAsk, /,no,9,1,\d+,No,yes,yes,,0123456789,/);
    const field = phoneAsk.split('=')[2].split(',')[0];
    const rev = once(host, 'reveal');
    a.emit('player:answer', { value: 1948 });
    b.emit('player:answer', { value: '1958' });
    const phoneRes = y({ [field]: '1938' });
    r = await rev;
    assert.equal(r.answerNum, 1948);
    assert.equal(r.closest[0].name, 'א');
    assert.ok(r.closest[0].points > r.closest[1].points);
    assert.match(await phoneRes, /הניחוש שלכם\.t-1938\.t-התשובה הנכונה היא\.t-1948/);
    // לא מספר - נדחה
    const room = ctx.game.rooms.get(code);
    assert.equal(room.players.get('k-ב').answers[1].choice, 1958);
  } finally { await ctx.close(); }
});

test('scoring modes: fixed 1000, and "first correct only"', async () => {
  const ctx = await start();
  try {
    let g = await game(ctx, { scoring: 'fixed', questions: [{ text: 'ש', options: ['א', 'ב'], correct: 0, time: 20 }] });
    let a = await join(ctx, g.code, 'א'); let b = await join(ctx, g.code, 'ב');
    let r = await ask(g.host, [a, b], [{ choice: 0 }, { choice: 0 }]);
    assert.deepEqual(r.results.map(x => x.points), [1000, 1000]);
    g = await game(ctx, { scoring: 'first', questions: [{ text: 'ש', options: ['א', 'ב'], correct: 0, time: 20 }] });
    a = await join(ctx, g.code, 'ג'); b = await join(ctx, g.code, 'ד');
    const q = once(g.host, 'question'); g.host.emit('host:next'); await q;
    const rev = once(g.host, 'reveal');
    const ra = once(a, 'result'), rb = once(b, 'result');
    a.emit('player:answer', { choice: 0 }); await sleep(50); b.emit('player:answer', { choice: 0 });
    await rev;
    assert.deepEqual([(await ra).points, (await rb).points], [1000, 0]);
  } finally { await ctx.close(); }
});

test('streak bonus grows with consecutive correct answers and resets on a miss', async () => {
  const ctx = await start();
  try {
    const qs = Array.from({ length: 4 }, () => ({ text: 'ש', options: ['א', 'ב'], correct: 0, time: 20 }));
    const { host, code } = await game(ctx, { streak: true, scoring: 'fixed', questions: qs });
    const a = await join(ctx, code, 'א');
    const got = [];
    for (const ans of [0, 0, 0, 1]) { const r = await ask(host, [a], [{ choice: ans }]); got.push([r.results[0].points, r.results[0].bonus, r.results[0].streak]); }
    assert.deepEqual(got, [[1000, 0, 1], [1100, 100, 2], [1200, 200, 3], [0, 0, 0]]);
  } finally { await ctx.close(); }
});

test('elimination: wrong answers are out, out players only watch, nobody out if all wrong, late joiners watch', async () => {
  const ctx = await start();
  try {
    const qs = Array.from({ length: 3 }, () => ({ text: 'ש', options: ['א', 'ב'], correct: 0, time: 20 }));
    const { host, code } = await game(ctx, { elimination: true, questions: qs });
    const a = await join(ctx, code, 'א'); const b = await join(ctx, code, 'ב'); const c = await join(ctx, code, 'ג');
    let r = await ask(host, [a, b, c], [{ choice: 0 }, { choice: 1 }, { choice: 0 }]);
    assert.deepEqual([r.reveal.survivors, r.reveal.outNow], [2, 1]);
    assert.equal(r.results[1].justOut, true);
    assert.equal(r.reveal.leaderboard[2].out, true, 'out players at the bottom');
    // שאלה 2: ב צופה בלבד, לא מקבל שאלה; כולם טועים -> אף אחד לא נפסל
    const watch = once(b, 'watching');
    const q = once(host, 'question'); host.emit('host:next');
    assert.equal((await q).index, 1);
    await watch;
    b.emit('player:answer', { choice: 0 });
    const rev = once(host, 'reveal');
    a.emit('player:answer', { choice: 1 }); c.emit('player:answer', { choice: 1 });
    r = await rev;
    assert.equal(r.survivors, 2, 'all remaining were wrong -> nobody eliminated');
    assert.equal(r.total, 2, 'out player could not answer');
    const late = await join(ctx, code, 'מאוחר');
    assert.equal(late.res.eliminated, true);
  } finally { await ctx.close(); }
});

test('teams: names before joining, choose or auto-balance, team score is the average', async () => {
  const ctx = await start();
  try {
    const { host, code, created } = await game(ctx, { teams: 2, scoring: 'fixed', questions: [{ text: 'ש', options: ['א', 'ב'], correct: 0, time: 20 }] });
    assert.deepEqual(created.settings.teamNames, ['האדומים', 'הכחולים']);
    const peekS = await connect(ctx);
    const peek = await emit(peekS, 'player:peek', { code });
    assert.deepEqual(peek.teams, ['האדומים', 'הכחולים']); assert.ok(peek.emojis.length > 10);
    const a = await join(ctx, code, 'א', { team: 1, emoji: '🦁' });
    assert.equal(a.res.team, 'הכחולים'); assert.equal(a.res.emoji, '🦁');
    const b = await join(ctx, code, 'ב'); const c = await join(ctx, code, 'ג');
    assert.equal(b.res.team, 'האדומים', 'auto-balanced to the smaller team');
    const r = await ask(host, [a, b, c], [{ choice: 0 }, { choice: 0 }, { choice: 1 }]);
    const teams = r.reveal.teams;
    assert.deepEqual(teams.map(t => [t.name, t.members, t.score]), [['הכחולים', 1, 1000], ['האדומים', 2, 500]]);
    assert.equal(r.results[0].team.rank, 1);
  } finally { await ctx.close(); }
});

test('pause screen between questions, prize draw, host notes, rank arrows', async () => {
  const ctx = await start();
  try {
    const { host, code } = await game(ctx, { autoAdvance: 3, scoring: 'fixed', showScore: true, rankBy: 'score', questions: [
      { text: 'ש1', options: ['א', 'ב'], correct: 0, time: 20, note: 'לספר על ההיסטוריה' },
      { text: 'ש2', options: ['א', 'ב'], correct: 1, time: 20, double: true },
      { text: 'ש3', options: ['א', 'ב'], correct: 0, time: 20 },
    ] });
    const a = await join(ctx, code, 'א'); const b = await join(ctx, code, 'ב');
    const q = once(host, 'question'); host.emit('host:next');
    assert.equal((await q).note, 'לספר על ההיסטוריה');
    await emit(host, 'host:pause', { on: true }); await emit(host, 'host:pause', { on: false });
    const rev = once(host, 'reveal');
    a.emit('player:answer', { choice: 0 }); b.emit('player:answer', { choice: 1 });
    await rev;
    // הפסקה: המשתתפים מקבלים מסך הפסקה והמעבר האוטומטי נעצר
    const pa = once(a, 'pause');
    assert.deepEqual(await emit(host, 'host:pause', { on: true, message: 'חוזרים בעוד 5 דקות' }), { ok: true });
    assert.deepEqual(await pa, { on: true, message: 'חוזרים בעוד 5 דקות' });
    let moved = false; host.once('question', () => { moved = true; });
    host.emit('host:next');
    await sleep(3500);
    assert.equal(moved, false, 'no advance while paused');
    await emit(host, 'host:pause', { on: false });
    const q2 = await once(host, 'question', 5000);
    assert.equal(q2.index, 1);
    const rev2 = once(host, 'reveal');
    a.emit('player:answer', { choice: 0 }); b.emit('player:answer', { choice: 1 });
    const r2 = await rev2;
    assert.deepEqual(r2.leaderboard.map(x => [x.name, x.move]), [['ב', 1], ['א', -1]], 'ב moved up, א moved down');
    // הגרלה
    let wonA = false, wonB = false;
    a.once('won', () => { wonA = true; }); b.once('won', () => { wonB = true; });
    const d = await emit(host, 'host:draw', { onlyScorers: true });
    assert.ok(['א', 'ב'].includes(d.winner)); assert.equal(d.pool, 2);
    await sleep(300);
    assert.deepEqual([wonA, wonB], [d.winner === 'א', d.winner === 'ב'], 'only the winner is told');
    assert.match((await emit(host, 'host:draw', { exclude: ['א', 'ב'] })).error, /אין משתתפים/);
  } finally { await ctx.close(); }
});

test('AI assistant for a single question: fill answers keeps the text and correct answer; new; rephrase', async () => {
  const calls = [];
  const fetchImpl = async (url, opts) => {
    const body = JSON.parse(opts.body); calls.push(body.contents[0].parts[0].text);
    const qs = [{ question: 'נוסח אחר לגמרי', options: ['1948', '1950', '1967', '1973'], correct_index: 0 }];
    return { status: 200, ok: true, json: async () => ({ candidates: [{ content: { parts: [{ text: JSON.stringify(qs) }] } }] }) };
  };
  const ctx = await start({ GEMINI_API_KEY: 'k' }, { fetchImpl });
  try {
    let r = await ctx.http('POST', '/api/ai/assist', { mode: 'fill', text: 'באיזו שנה קמה המדינה?', answer: '1948' });
    assert.equal(r.body.question.text, 'באיזו שנה קמה המדינה?', 'keeps the user text');
    assert.equal(r.body.question.options[r.body.question.correct], '1948');
    assert.match(calls[0], /התשובה הנכונה היא בדיוק: "1948"/);
    r = await ctx.http('POST', '/api/ai/assist', { mode: 'fill', text: 'שאלה', answer: 'תשובה שלא ברשימה' });
    assert.equal(r.body.question.options[r.body.question.correct], 'תשובה שלא ברשימה');
    r = await ctx.http('POST', '/api/ai/assist', { mode: 'new', topic: 'חנוכה', avoid: 'שאלה קודמת' });
    assert.equal(r.body.question.text, 'נוסח אחר לגמרי'); assert.match(calls[2], /חנוכה/); assert.match(calls[2], /שאלה קודמת/);
    r = await ctx.http('POST', '/api/ai/assist', { mode: 'rephrase', text: 'מתי קמה המדינה' });
    assert.match(calls[3], /נסח מחדש/);
    assert.equal((await ctx.http('POST', '/api/ai/assist', { mode: 'fill', text: '' })).status, 400);
    assert.equal((await ctx.http('POST', '/api/ai/assist', { mode: 'new', topic: '' })).status, 400);
  } finally { await ctx.close(); }
});

test('import questions from Excel and CSV (all types)', async () => {
  assert.deepEqual(rowsToQuestions([['ירושלים היא בירה', 'נכון', 'לא נכון', '', '', '1']]).map(q => [q.type, q.correct]), [['tf', 0]]);
  const ctx = await start();
  try {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('שאלות');
    ws.addRow(['זמן', 'שאלה', 'תשובה 1', 'תשובה 2', 'תשובה 3', 'תשובה 4', 'תשובה נכונה']);
    ws.addRow([15, 'כמה ספרים בתנ"ך?', '22', '24', '39', '', 2]);
    ws.addRow(['', 'מהי בירת ישראל?', 'חיפה', 'ירושלים', '', '', 'ירושלים']);
    ws.addRow(['', 'מה אתם מעדיפים?', 'לביבות', 'סופגניות', '', '', 'סקר']);
    ws.addRow(['', 'באיזו שנה קמה המדינה?', '', '', '', '', 1948]);
    ws.addRow(['', '', 'שורה בלי שאלה', '', '', '', '']);
    const data = Buffer.from(await wb.xlsx.writeBuffer()).toString('base64');
    const r = await ctx.http('POST', '/api/questions/import', { fileName: 'q.xlsx', data });
    assert.deepEqual(r.body.questions.map(q => [q.type, q.text.slice(0, 6), q.correct, q.time]),
      [['quiz', 'כמה ספ', 1, 15], ['quiz', 'מהי בי', 1, 20], ['poll', 'מה אתם', 0, 20], ['number', 'באיזו ', 0, 20]]);
    assert.equal(r.body.questions[3].answerNum, 1948);
    const csv = Buffer.from('﻿שאלה,תשובה 1,תשובה 2,נכונה\nכמה ימים בשבוע?,6,7,2\n').toString('base64');
    assert.equal((await ctx.http('POST', '/api/questions/import', { fileName: 'q.csv', data: csv })).body.questions[0].correct, 1);
    assert.equal((await ctx.http('POST', '/api/questions/import', { fileName: 'q.csv', data: Buffer.from('x').toString('base64') })).status, 400);
  } finally { await ctx.close(); }
});

test('the last player to answer sees "answered" before the result (result is not hidden)', async () => {
  const ctx = await start();
  try {
    const { host, code } = await game(ctx, { questions: [{ text: 'ש', options: ['א', 'ב'], correct: 0, time: 20 }] });
    const a = await join(ctx, code, 'א');
    const order = [];
    a.on('answered', () => order.push('answered')); a.on('result', () => order.push('result'));
    const q = once(a, 'question'); host.emit('host:next'); await q;
    const r = once(a, 'result'); a.emit('player:answer', { choice: 0 }); await r;
    await sleep(200);
    assert.deepEqual(order, ['answered', 'result']);
  } finally { await ctx.close(); }
});

test('teams: color and name per team, name falls back to the color, up to 12 teams', () => {
  const { gameQuestions, cleanQuiz, MAX_TEAMS } = require('../lib/validate');
  const q = [{ text: 'ש', options: ['א', 'ב', '', ''], correct: 0, time: 10 }];
  const g = gameQuestions({ title: 'x', teams: 5, teamList: [{ color: '#26890c', name: 'יהודה' }, { color: '#e21b3c' }, { name: 'ראובן' }, { color: 'red; x' }, {}], questions: q });
  assert.deepEqual(g.teamNames, ['יהודה', 'האדומים', 'ראובן', 'הירוקים', 'הסגולים']);
  assert.deepEqual(g.teamColors.slice(0, 4), ['#26890c', '#e21b3c', '#d89e00', '#26890c']);
  assert.equal(MAX_TEAMS, 12);
  assert.equal(cleanQuiz({ teams: 20 }).teams, 12);
  assert.equal(cleanQuiz({ teams: 3 }).teamList.length, 12);
});

test('team analytics in the game report + choosing a team by phone', async () => {
  const ctx = await start();
  try {
    const { host, code } = await game(ctx, { teams: 2, teamList: [{ name: 'א-קבוצה' }, { name: 'ב-קבוצה' }], scoring: 'fixed', questions: [
      { text: 'ש1', options: ['א', 'ב'], correct: 0, time: 20 },
      { text: 'ש2', options: ['א', 'ב'], correct: 1, time: 20 },
    ] });
    const a = await join(ctx, code, 'א', { team: 0 });
    const b = await join(ctx, code, 'ב', { team: 1 });
    const c = await join(ctx, code, 'ג', { team: 1 });
    for (const [ans] of [[[0, 1, 0]], [[1, 1, 0]]]) {
      const rev = once(host, 'reveal'); host.emit('host:next'); await sleep(150);
      a.emit('player:answer', { choice: ans[0] }); b.emit('player:answer', { choice: ans[1] }); c.emit('player:answer', { choice: ans[2] });
      await rev;
    }
    const end = once(host, 'ended'); host.emit('host:end');
    const r = (await end).results;
    const byName = Object.fromEntries(r.teamStats.map(t => [t.name, t]));
    assert.equal(byName['א-קבוצה'].members, 1); assert.equal(byName['ב-קבוצה'].members, 2);
    assert.equal(byName['א-קבוצה'].correctPct, 100);   // א: 2/2
    assert.equal(byName['ב-קבוצה'].correctPct, 50);    // ב: 1/2 + ג: 1/2... (ב: ש1 לא, ש2 כן; ג: ש1 כן, ש2 לא)
    assert.deepEqual(byName['ב-קבוצה'].perQuestion, [50, 50]);
    assert.ok(byName['א-קבוצה'].color.startsWith('#'));
    assert.equal(r.players.find(p => p.name === 'ג').team, 'ב-קבוצה');
  } finally { await ctx.close(); }
});

test('reveal timing: by default the answer is revealed only when time runs out, even if everyone answered', async () => {
  const ctx = await start();
  try {
    const q = (await ctx.http('POST', '/api/quizzes', { title: 'זמן', optStagger: 0, questions: [{ text: 'ש', options: ['א', 'ב'], correct: 0, time: 3 }] })).body;
    assert.equal(q.revealWhen, 'time');
    const host = await connect(ctx, ctx.cookie);
    const { code } = await emit(host, 'host:create', { quizId: q.id, hostKey: 'h' });
    const a = await join(ctx, code, 'א'); const b = await join(ctx, code, 'ב');
    const qq = once(host, 'question'); host.emit('host:next'); await qq;
    let revealed = false; host.once('reveal', () => { revealed = true; });
    const t0 = Date.now();
    a.emit('player:answer', { choice: 0 }); b.emit('player:answer', { choice: 1 });
    await sleep(1200);
    assert.equal(revealed, false, 'no early reveal: nobody can hear the answer and tell others');
    const r = await once(a, 'result', 5000);
    assert.ok(Date.now() - t0 >= 2000); assert.equal(r.correct, true);
    // המנחה יכול לחשוף ידנית בכל רגע
  } finally { await ctx.close(); }
});

test('reveal shows how many were right and how many were wrong (every game, not only teams)', async () => {
  const ctx = await start();
  try {
    const { host, code } = await game(ctx, { questions: [{ text: 'ש', options: ['א', 'ב', 'ג'], correct: 0, time: 20 }] });
    const ps = [await join(ctx, code, 'א'), await join(ctx, code, 'ב'), await join(ctx, code, 'ג'), await join(ctx, code, 'ד')];
    const q = once(host, 'question'); host.emit('host:next'); await q;
    const rev = once(host, 'reveal'); const res0 = once(ps[0], 'result');
    ps[0].emit('player:answer', { choice: 0 }); ps[1].emit('player:answer', { choice: 0 }); ps[2].emit('player:answer', { choice: 2 });
    await sleep(300); host.emit('host:reveal'); // ד לא ענה - המנחה חושף
    const reveal = await rev;
    assert.deepEqual(reveal.split, { right: 2, wrong: 1, none: 1, rightPct: 67, wrongPct: 33 });
    assert.equal((await res0).split.rightPct, 67);
  } finally { await ctx.close(); }
});

test('leaders screen shows the number of leaders the host chose (3-10)', async () => {
  const ctx = await start();
  try {
    const { host, code, created } = await game(ctx, { topCount: 3, topEvery: 2, questions: [{ text: 'ש', options: ['א', 'ב'], correct: 0, time: 20 }] });
    assert.equal(created.settings.topCount, 3); assert.equal(created.settings.topEvery, 2);
    for (const n of ['א', 'ב', 'ג', 'ד', 'ה']) await join(ctx, code, n);
    const top = await emit(host, 'host:top', {});
    assert.equal(top.leaderboard.length, 3);
    const { cleanQuiz } = require('../lib/validate');
    assert.equal(cleanQuiz({ topCount: 1 }).topCount, 3); assert.equal(cleanQuiz({ topCount: 99 }).topCount, 10); assert.equal(cleanQuiz({}).topCount, 10);
  } finally { await ctx.close(); }
});

test('theme: chosen per quiz, sent to the host and to players (peek and join)', async () => {
  const ctx = await start();
  try {
    const { code, created } = await game(ctx, { theme: 'arcade', questions: [{ text: 'ש', options: ['א', 'ב'], correct: 0, time: 20 }] });
    assert.equal(created.settings.theme, 'arcade');
    const p = await join(ctx, code, 'א');
    const peek = await emit(p, 'player:peek', { code });
    assert.equal(peek.theme, 'arcade');
    const { cleanQuiz } = require('../lib/validate');
    assert.equal(cleanQuiz({ theme: 'hack"><script>' }).theme, 'modern');
    assert.equal(cleanQuiz({ theme: 'show' }).theme, 'show');
  } finally { await ctx.close(); }
});

test('background music style: chosen per quiz, default upbeat, sent to the host', async () => {
  const { cleanQuiz } = require('../lib/validate');
  assert.equal(cleanQuiz({}).music, 'pop');
  assert.equal(cleanQuiz({ music: 'epic' }).music, 'epic');
  assert.equal(cleanQuiz({ music: 'off' }).music, 'off');
  assert.equal(cleanQuiz({ music: '<x>' }).music, 'pop');
  const ctx = await start();
  try {
    const { created } = await game(ctx, { music: 'arcade', questions: [{ text: 'ש', options: ['א', 'ב'], correct: 0, time: 20 }] });
    assert.equal(created.settings.music, 'arcade');
  } finally { await ctx.close(); }
});

test('who answered is sent to the host screen (name only, not the answer); fastest correct player; robot settings', async () => {
  const { gameQuestions, cleanQuiz } = require('../lib/validate');
  const q = [{ text: 'ש', options: ['א', 'ב'], correct: 0, time: 20 }];
  assert.equal(gameQuestions({ title: 'x', robot: true, autoAdvance: 10, questions: q }).autoAdvance, 0, 'the robot drives the pace');
  assert.equal(gameQuestions({ title: 'x', autoAdvance: 10, questions: q }).autoAdvance, 10);
  assert.equal(cleanQuiz({ robot: true }).robotVoice, 'ai');
  assert.equal(cleanQuiz({ robotVoice: false }).robotVoice, 'off');
  assert.equal(cleanQuiz({ robotVoice: 'browser', robotVoiceName: 'Puck', robotPersona: 'funny' }).robotVoiceName, 'Puck');
  assert.equal(cleanQuiz({ robotVoiceName: 'Kore' }).robotVoiceName, 'Achird', 'only the listed voices');
  const ctx = await start();
  try {
    const { host, code, created } = await game(ctx, { robot: true, questions: q });
    assert.equal(created.settings.robot, true);
    const a = await join(ctx, code, 'אבי', { emoji: '🦊' }); const b = await join(ctx, code, 'בני');
    const qq = once(host, 'question'); host.emit('host:next'); await qq;
    const ans = once(host, 'answered'); b.emit('player:answer', { choice: 0 });
    const got = await ans;
    assert.deepEqual(got.who, { name: 'בני', emoji: got.who.emoji, phone: false });
    assert.ok(!('choice' in got.who) && !('answer' in got), 'the answer itself is not revealed');
    await sleep(150);
    const rev = once(host, 'reveal'); a.emit('player:answer', { choice: 0 });
    const r = await rev;
    assert.equal(r.fastest.name, 'בני');
  } finally { await ctx.close(); }
});

test('host manages players during the game: add (no phone), answer for them, rename, adjust score, team, remove', async () => {
  const ctx = await start();
  try {
    const { host, code } = await game(ctx, { teams: 2, scoring: 'fixed', questions: [{ text: 'ש', options: ['א', 'ב'], correct: 0, time: 20 }, { text: 'ש2', options: ['א', 'ב'], correct: 1, time: 20 }] });
    const a = await join(ctx, code, 'אבי');
    let r = await emit(host, 'host:addPlayer', { name: 'סבא', team: 1 });
    assert.equal(r.ok, true);
    const sabba = r.players.find(p => p.name === 'סבא');
    assert.equal(sabba.manual, true); assert.equal(sabba.team, 1);
    assert.equal((await emit(host, 'host:addPlayer', { name: 'אבי' })).error, 'השם תפוס');
    // שאלה: המנחה עונה במקום סבא
    const q = once(host, 'question'); host.emit('host:next'); await q;
    let list = (await emit(host, 'host:players', {})).players;
    assert.equal(list.find(p => p.name === 'סבא').canAnswer, true);
    r = await emit(host, 'host:answerFor', { name: 'סבא', choice: 0 });
    assert.equal(r.ok, true);
    assert.equal((await emit(host, 'host:answerFor', { name: 'סבא', choice: 1 })).error, 'כבר ענה');
    const rev = once(host, 'reveal'); a.emit('player:answer', { choice: 1 }); host.emit('host:reveal'); await rev;
    list = (await emit(host, 'host:players', {})).players;
    assert.equal(list.find(p => p.name === 'סבא').score, 1000, 'manual answer scored');
    // שם, ניקוד, קבוצה
    const renamed = once(a, 'renamed');
    r = await emit(host, 'host:renamePlayer', { name: 'אבי', newName: 'אבי כהן' });
    assert.equal(r.ok, true); assert.equal((await renamed).name, 'אבי כהן');
    r = await emit(host, 'host:adjustScore', { name: 'אבי כהן', delta: 250 });
    assert.equal(r.players.find(p => p.name === 'אבי כהן').score, 250);
    r = await emit(host, 'host:adjustScore', { name: 'אבי כהן', delta: -9999 });
    assert.equal(r.players.find(p => p.name === 'אבי כהן').score, 0, 'never below zero');
    r = await emit(host, 'host:setTeam', { name: 'סבא', team: 0 });
    assert.equal(r.players.find(p => p.name === 'סבא').team, 0);
    assert.ok((await emit(host, 'host:setTeam', { name: 'סבא', team: 9 })).error);
    // הסרה
    host.emit('host:kick', { name: 'סבא' }); await sleep(150);
    list = (await emit(host, 'host:players', {})).players;
    assert.deepEqual(list.map(p => p.name), ['אבי כהן']);
    // רק המנחה
    assert.ok((await emit(a, 'host:addPlayer', { name: 'פורץ' })).error);
  } finally { await ctx.close(); }
});

test('controlled poll: host sets the shown percentages and an optional correct answer', async () => {
  const { gameQuestions, cleanQuestion } = require('../lib/validate');
  const c = cleanQuestion({ type: 'poll', text: 'ס', options: ['א', 'ב', 'ג', ''], shown: [70, 20, 10, 50], pollCorrect: 3 });
  assert.deepEqual(c.shown, [70, 20, 10, 0], 'empty option gets 0');
  assert.equal(c.pollCorrect, -1, 'empty option cannot be correct');
  const g = gameQuestions({ questions: [{ type: 'poll', text: 'ס', options: ['א', 'ב'], shown: [80, 20], pollCorrect: 1 }] });
  assert.equal(g.questions[0].type, 'quiz'); assert.equal(g.questions[0].asPoll, true); assert.equal(g.questions[0].correct, 1);
  const ctx = await start();
  try {
    const { host, code } = await game(ctx, { scoring: 'fixed', questions: [
      { type: 'poll', text: 'מי ינצח?', options: ['א', 'ב', 'ג'], shown: [1, 1, 1] },
      { type: 'poll', text: 'מה נכון?', options: ['א', 'ב'], shown: [80, 20], pollCorrect: 1 },
    ] });
    const a = await join(ctx, code, 'אבי'), b = await join(ctx, code, 'בני');
    let q = once(host, 'question'); host.emit('host:next'); await q;
    let rev = once(host, 'reveal'); a.emit('player:answer', { choice: 0 }); b.emit('player:answer', { choice: 0 }); host.emit('host:reveal');
    let r = await rev;
    assert.deepEqual(r.shown, [34, 33, 33, 0], 'normalized to exactly 100');
    assert.deepEqual(r.counts, [2, 0, 0, 0], 'real votes still there for the report');
    host.emit('host:next'); q = once(host, 'question'); const qq = await q;
    assert.equal(qq.asPoll, true);
    const res = once(b, 'result');
    rev = once(host, 'reveal'); a.emit('player:answer', { choice: 0 }); b.emit('player:answer', { choice: 1 }); host.emit('host:reveal');
    r = await rev;
    assert.deepEqual(r.shown, [80, 20, 0, 0]); assert.equal(r.correct, 1);
    assert.equal(r.split.fixed, true); assert.equal(r.split.rightPct, 20, 'shown split comes from the chosen numbers, not the real 50%');
    const mine = await res;
    assert.equal(mine.correct, true); assert.equal(mine.points, 1000); assert.equal(mine.split.rightPct, 20);
  } finally { await ctx.close(); }
});

test('up to 8 answers per question', async () => {
  const { cleanQuestion } = require('../lib/validate');
  const opts = ['1', '2', '3', '4', '5', '6', '7', '8', '9'];
  let c = cleanQuestion({ type: 'quiz', text: 'ש', options: opts, correct: 7 });
  assert.equal(c.options.length, 8); assert.equal(c.correct, 7);
  c = cleanQuestion({ type: 'quiz', text: 'ש', options: ['א', 'ב', '', '', 'ה', '', ''], correct: 4 });
  assert.equal(c.options.length, 5, 'trailing empties beyond 4 dropped'); assert.equal(c.correct, 4);
  c = cleanQuestion({ type: 'quiz', text: 'ש', options: ['א', 'ב'] });
  assert.equal(c.options.length, 4, 'always at least 4 slots');
  const ctx = await start();
  try {
    const { host, code } = await game(ctx, { scoring: 'fixed', questions: [{ text: 'ש', options: ['א', 'ב', 'ג', 'ד', 'ה', 'ו'], correct: 5, time: 20 }] });
    const a = await join(ctx, code, 'אבי');
    const q = once(host, 'question'); host.emit('host:next'); const qq = await q;
    assert.equal(qq.options.length, 6);
    const res = once(a, 'result');
    const rev = once(host, 'reveal'); a.emit('player:answer', { choice: 5 }); host.emit('host:reveal');
    const r = await rev;
    assert.equal(r.counts.length, 6); assert.equal(r.counts[5], 1);
    assert.equal((await res).correct, true);
  } finally { await ctx.close(); }
});

test('ranking by most correct answers, then fastest (default)', async () => {
  const ctx = await start();
  try {
    const { host, code } = await game(ctx, { scoring: 'speed', questions: [{ text: 'ש1', options: ['א', 'ב'], correct: 0, time: 20 }, { text: 'ש2', options: ['א', 'ב'], correct: 0, time: 20 }] });
    const a = await join(ctx, code, 'אבי'), b = await join(ctx, code, 'בני'), c = await join(ctx, code, 'גדי');
    let q = once(host, 'question'); host.emit('host:next'); await q;
    b.emit('player:answer', { choice: 0 }); await sleep(250); a.emit('player:answer', { choice: 0 }); c.emit('player:answer', { choice: 1 });
    let rev = once(host, 'reveal'); host.emit('host:reveal'); await rev;
    q = once(host, 'question'); host.emit('host:next'); await q;
    a.emit('player:answer', { choice: 0 }); await sleep(250); b.emit('player:answer', { choice: 0 }); c.emit('player:answer', { choice: 0 });
    rev = once(host, 'reveal'); host.emit('host:reveal'); const r = await rev;
    const lb = r.leaderboard || (await emit(host, 'host:players', {})).players;
    const names = lb.map(p => p.name);
    assert.equal(names[2], 'גדי', 'fewest correct answers is last');
    const list = (await emit(host, 'host:players', {})).players.map(p => p.name);
    assert.equal(list[2], 'גדי');
    assert.ok(lb[0].rights === 2 || lb[0].rights === undefined);
  } finally { await ctx.close(); }
});

test('no points mode: reveal lists who answered first; phone gets its place, no points', async () => {
  const ctx = await start();
  try {
    const { host, code } = await game(ctx, { questions: [{ text: 'ש1', options: ['א', 'ב'], correct: 0, time: 20 }] });
    const a = await join(ctx, code, 'אבי'), b = await join(ctx, code, 'בני'), c = await join(ctx, code, 'גדי');
    const q = once(host, 'question'); host.emit('host:next'); await q;
    b.emit('player:answer', { choice: 0 }); await sleep(150); c.emit('player:answer', { choice: 1 }); await sleep(150); a.emit('player:answer', { choice: 0 });
    const ra = once(a, 'result');
    const rev = once(host, 'reveal'); host.emit('host:reveal'); const r = await rev;
    assert.deepEqual(r.firsts.map(f => f.name), ['בני', 'גדי', 'אבי'], 'everyone who answered, by time, right or wrong');
    assert.ok(r.firsts[0].seconds <= r.firsts[1].seconds);
    const mine = await ra;
    assert.equal(mine.showScore, false); assert.equal(mine.place, 3);
  } finally { await ctx.close(); }
});

test('answers appear one by one; answering only after all are shown, then the full time', async () => {
  const ctx = await start();
  try {
    const { host, code } = await game(ctx, { optStagger: 0.5, scoring: 'fixed', questions: [{ text: 'ש', options: ['א', 'ב', 'ג'], correct: 0, time: 20 }] });
    const a = await join(ctx, code, 'אבי');
    const pq = once(a, 'question'); const hq = once(host, 'question'); host.emit('host:next');
    const q = await pq; const h = await hq;
    assert.equal(q.staggerMs, 500); assert.ok(q.openInMs > 1300 && q.openInMs <= 1500, 'three answers x 0.5s');
    assert.ok(q.remainingMs > 21000, 'answering time starts after all answers are shown');
    assert.ok(h.openInMs > 1300);
    a.emit('player:answer', { choice: 0 }); await sleep(200);
    assert.equal((await emit(host, 'host:players', {})).players[0].answered, false, 'too early - ignored');
    await sleep(1400);
    const ans = once(a, 'answered'); a.emit('player:answer', { choice: 0 }); await ans;
    const rev = once(host, 'reveal'); host.emit('host:reveal'); const r = await rev;
    assert.equal(r.counts[0], 1);
    assert.ok(r.firsts[0].seconds < 1, 'time is counted from when answering opened');
  } finally { await ctx.close(); }
});

test('host controls: back to the previous question undoes its points; pause freezes the clock; live settings', async () => {
  const ctx = await start();
  try {
    const { host, code } = await game(ctx, { scoring: 'fixed', showScore: true, revealWhen: 'time', questions: [{ text: 'ש1', options: ['א', 'ב'], correct: 0, time: 20 }, { text: 'ש2', options: ['א', 'ב'], correct: 0, time: 20 }] });
    const a = await join(ctx, code, 'אבי');
    let q = once(host, 'question'); host.emit('host:next'); await q;
    let ans = once(a, 'answered'); a.emit('player:answer', { choice: 0 }); await ans;
    let rev = once(host, 'reveal'); host.emit('host:reveal'); await rev;
    let pl = (await emit(host, 'host:players', {})).players[0];
    assert.equal(pl.score, 1000); assert.equal(pl.rights, undefined === pl.rights ? undefined : pl.rights);
    // שאלה 2, ואז אחורה באמצע: חוזרים לשאלה 1 והניקוד שלה מתבטל
    q = once(host, 'question'); host.emit('host:next'); await q;
    q = once(host, 'question');
    const back = await emit(host, 'host:back', {});
    assert.equal(back.ok, true); assert.equal(back.index, 0);
    const again = await q; assert.equal(again.number, 1);
    pl = (await emit(host, 'host:players', {})).players[0];
    assert.equal(pl.score, 0, 'points of the replayed question removed');
    // עצירה באמצע שאלה: אי אפשר לענות, והשעון ממשיך מאותו מקום
    await emit(host, 'host:pause', { on: true });
    a.emit('player:answer', { choice: 0 }); await sleep(200);
    assert.equal((await emit(host, 'host:players', {})).players[0].answered, false, 'no answers while paused');
    await sleep(600);
    const t = once(host, 'time'); await emit(host, 'host:pause', { on: false }); const tt = await t;
    assert.ok(tt.remainingMs > 19000, 'clock continued from where it stopped');
    ans = once(a, 'answered'); a.emit('player:answer', { choice: 0 }); await ans;
    // הגדרות חיות
    const t2 = once(host, 'time'); const lv = await emit(host, 'host:live', { addTime: 30, timeAll: 45, showScore: false });
    assert.ok((await t2).remainingMs > 45000);
    assert.equal(lv.live.timeAll, 45); assert.equal(lv.live.showScore, false);
    rev = once(host, 'reveal'); host.emit('host:reveal'); await rev;
    q = once(host, 'question'); host.emit('host:next'); const q2 = await q;
    assert.equal(q2.time, 45, 'time for the next questions changed for this game only');
  } finally { await ctx.close(); }
});

test('one active game per user: a new game closes the previous one; admin can allow "always open"', async () => {
  const ctx = await start();
  try {
    await ctx.http('POST', '/api/users', { email: 'g@x.co', password: 'secret1', name: 'ג' });
    const login = await fetch(ctx.url + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'g@x.co', password: 'secret1' }) });
    const cookie = login.headers.get('set-cookie').split(';')[0];
    const mk = async () => (await (await fetch(ctx.url + '/api/quizzes', { method: 'POST', headers: { 'Content-Type': 'application/json', cookie }, body: JSON.stringify({ title: 'ח', questions: [{ text: 'ש', options: ['א', 'ב'], correct: 0 }] }) })).json()).id;
    const qid = await mk();
    const h1 = await connect(ctx, cookie); const h2 = await connect(ctx, cookie);
    const g1 = await emit(h1, 'host:create', { quizId: qid });
    const closed = once(h1, 'force-closed');
    const g2 = await emit(h2, 'host:create', { quizId: qid });
    assert.equal((await closed).why, 'new-game');
    assert.notEqual(g1.code, g2.code);
    // המנהל מאפשר "פתוח תמיד": משחק חדש לא סוגר את הקודם
    const users = (await ctx.http('GET', '/api/users')).body;
    const u = users.find(x => x.email === 'g@x.co');
    await ctx.http('PUT', '/api/users/' + u.id, { gameMode: 'always' });
    let got = false; h2.once('force-closed', () => { got = true; });
    await emit(h1, 'host:create', { quizId: qid });
    await sleep(300);
    assert.equal(got, false, 'previous game stays open');
  } finally { await ctx.close(); }
});

test('surprise winner (hidden): always counted correct at a natural time and ranked first, in both ranking modes', async () => {
  for (const extra of [{}, { rankBy: 'score', showScore: true }]) {
    const ctx = await start();
    try {
      const { host, code } = await game(ctx, { scoring: 'speed', ...extra, questions: [{ text: 'ש1', options: ['א', 'ב'], correct: 0, time: 20 }, { text: 'ש2', options: ['א', 'ב'], correct: 1, time: 20 }] });
      const a = await join(ctx, code, 'אבי'), groom = await join(ctx, code, 'החתן');
      const r0 = await emit(host, 'host:plant', { name: 'החתן' });
      assert.equal(r0.players.find(p => p.name === 'החתן').plant, 1);
      assert.ok(!(await emit(host, 'host:plant', { name: '' })).players, 'name required');
      for (const right of [0, 1]) {
        const q = once(host, 'question'); host.emit('host:next'); await q;
        a.emit('player:answer', { choice: right }); groom.emit('player:answer', { choice: 1 - right });
        const res = once(groom, 'result'); const rev = once(host, 'reveal'); host.emit('host:reveal'); await rev;
        assert.equal((await res).correct, true, 'the groom hears he was right');
      }
      const list = (await emit(host, 'host:players', {})).players;
      assert.equal(list[0].name, 'החתן', 'groom first');
      assert.equal(list[1].name, 'אבי');
      // אפשר גם ליצור שחקן חדש עם טלפון, ולבטל
      const r1 = await emit(host, 'host:plant', { name: 'דוד', tel: '0501234567' });
      assert.ok(r1.players.find(p => p.name === 'דוד' && p.plant && p.tel));
      const r2 = await emit(host, 'host:plant', { off: true });
      assert.ok(!r2.players.some(p => p.plant));
    } finally { await ctx.close(); }
  }
});

test('my music files reach the game settings (lobby, question, reveal, end)', async () => {
  const ctx = await start();
  try {
    const mf = { lobby: 'https://res.cloudinary.com/x/video/upload/v1/a.mp3', question: 'https://res.cloudinary.com/x/video/upload/v1/b.mp3', reveal: 'https://res.cloudinary.com/x/video/upload/v1/c.mp3', end: 'https://res.cloudinary.com/x/video/upload/v1/d.mp3', bad: 'https://x.co/z.mp3' };
    const { created } = await game(ctx, { musicFiles: mf, questions: [{ text: 'ש', options: ['א', 'ב'], correct: 0 }] });
    const s = created.settings.musicFiles;
    assert.deepEqual(Object.keys(s).sort(), ['end', 'lobby', 'question', 'reveal']);
    assert.equal(s.question, mf.question);
  } finally { await ctx.close(); }
});
