const crypto = require('node:crypto');
// לוגיקת המשחק בזמן אמת
//
// מצבי משחק (אפשרויות בהגדרות החידון):
//   scoring:  speed = ניקוד לפי מהירות (500-1000) | fixed = 1000 קבוע | first = רק הראשון שעונה נכון
//   streak:   בונוס על רצף תשובות נכונות (+100 על השנייה ברצף, +200 על השלישית... עד +500)
//   elimination: מי שטועה או לא עונה - נפסל (אם כולם טעו באותה שאלה, אף אחד לא נפסל)
//   teams:    2-8 קבוצות; ניקוד הקבוצה = ממוצע הניקוד של חבריה
const { gameQuestions } = require('./validate');
const { normalizePhone } = require('./contacts');

// אין הגבלה מעשית על מספר המשתתפים (ניתן לשנות ב-MAX_PLAYERS)
const MAX_PLAYERS = Number(process.env.MAX_PLAYERS) || Infinity; // ללא הגבלה (אפשר להגביל ב-MAX_PLAYERS)
const ROOM_TTL_MS = 12 * 60 * 60 * 1000;
const GRACE_MS = 4000; // זמן המתנה לשחקן שהתנתק רגע (מסך ננעל, החלפת רשת)
const EMOJIS = ['😀', '😎', '🤓', '🦁', '🐯', '🐻', '🐼', '🦊', '🐸', '🐵', '🦄', '🐝', '🚀', '⚽', '🎯', '🎩', '👑', '🌟', '🔥', '🍀', '🎈', '🍎', '🍉', '📚'];
const ANSWERING = ['quiz', 'poll', 'tf', 'number']; // סוגים שעונים עליהם
const SCORED = ['quiz', 'tf', 'number'];           // סוגים עם ניקוד

function attachGame(io, { store, getUser, log = console }) {
  const rooms = new Map(); // code -> room
  const presence = new Map(); // userId -> Map(socketId -> { since, ip, agent })

  function newCode() {
    let code;
    do { code = String(Math.floor(1000 + Math.random() * 9000)); } while (rooms.has(code));
    return code;
  }

  // דירוג: לפי ניקוד, או (ברירת מחדל) לפי מספר תשובות נכונות ואחר כך מי ענה מהר יותר (סך זמן התשובות הנכונות)
  const ranked = room => [...room.players.values()].sort((a, b) =>
    (room.elimination ? (a.eliminated ? 1 : 0) - (b.eliminated ? 1 : 0) : 0) ||
    (room.rankBy === 'correct' ? ((b.rights || 0) - (a.rights || 0)) || ((b.plant ? 1 : 0) - (a.plant ? 1 : 0)) || ((a.rightMs || 0) - (b.rightMs || 0)) : 0) ||
    b.score - a.score || a.joinedAt - b.joinedAt);
  const entry = (room, p, i) => {
    const e = { name: p.name, score: p.score, emoji: p.emoji || '', rights: p.rights || 0, secs: Math.round((p.rightMs || 0) / 100) / 10 };
    if (room.teams) e.team = p.team;
    if (room.elimination && p.eliminated) e.out = true;
    if (p.streak >= 2) e.streak = p.streak;
    const prev = room.prevRanks && room.prevRanks.get(p);
    if (prev) e.move = prev - (i + 1);
    return e;
  };
  const leaderboard = (room, n = Infinity) => ranked(room).slice(0, n).map((p, i) => entry(room, p, i));
  const rankOf = (room, p) => ranked(room).indexOf(p) + 1;
  const online = p => !!(p.socketId || p.phoneActive);
  const playersList = room => [...room.players.values()].map(p => ({ name: p.name, online: online(p), phone: !!p.phone, emoji: p.emoji || '', team: room.teams ? p.team : undefined }));
  const sendToHost = (room, ev, data) => { if (room.hostSocket) io.to(room.hostSocket).emit(ev, data); };

  // ניקוד הקבוצות: ממוצע (כדי שקבוצה גדולה לא תנצח רק בגלל הגודל)
  function teamBoard(room) {
    if (!room.teams) return null;
    const t = room.teamNames.map((name, i) => ({ index: i, name, color: (room.teamColors || [])[i] || '', members: 0, total: 0 }));
    for (const p of room.players.values()) { const x = t[p.team]; if (x) { x.members++; x.total += p.score; } }
    return t.map(x => ({ ...x, score: x.members ? Math.round(x.total / x.members) : 0 }))
      .sort((a, b) => b.score - a.score || b.members - a.members);
  }
  // שיבוץ לקבוצה: הבחירה של השחקן, או הקבוצה הקטנה ביותר
  function assignTeam(room, wanted) {
    if (!room.teams) return undefined;
    const w = Number(wanted);
    if (Number.isInteger(w) && w >= 0 && w < room.teams) return w;
    const sizes = room.teamNames.map(() => 0);
    for (const p of room.players.values()) if (sizes[p.team] !== undefined) sizes[p.team]++;
    return sizes.indexOf(Math.min(...sizes));
  }

  // מספר השאלה מתוך השאלות בלבד (בלי שקופיות)
  const qNumber = (room, i) => room.questions.slice(0, i + 1).filter(q => q.type !== 'slide').length;
  const qTotal = room => room.questions.filter(q => q.type !== 'slide').length;

  function questionData(room, forHost) {
    const q = room.questions[room.index];
    const d = {
      index: room.index, total: room.questions.length, number: qNumber(room, room.index), count: qTotal(room),
      type: q.type, asPoll: !!q.asPoll, double: !!q.double, text: q.text, options: q.type === 'slide' || q.type === 'number' ? [] : q.options,
      time: q.time, remainingMs: Math.max(0, room.endsAt - Date.now()),
      openInMs: Math.max(0, (room.openAt || 0) - Date.now()), staggerMs: Math.round((room.optStagger || 0) * 1000),
    };
    if (forHost) {
      d.image = q.image; d.video = q.video; d.note = q.note || '';
      d.answered = answeredCount(room); d.playerCount = activeCount(room);
    }
    return d;
  }

  const canAnswer = (room, p) => !(room.elimination && p.eliminated);
  function answeredCount(room) {
    let n = 0;
    for (const p of room.players.values()) if (p.answer !== null) n++;
    return n;
  }
  // שחקנים שמחוברים, שכבר ענו, או שהתנתקו לפני רגע - אליהם מחכים (מודחים לא נספרים)
  function activeCount(room) {
    let n = 0;
    const now = Date.now();
    for (const p of room.players.values()) {
      if (!canAnswer(room, p)) continue;
      if (p.manual || online(p) || p.answer !== null || now - (p.leftAt || 0) < GRACE_MS) n++;
    }
    return n;
  }
  function maybeReveal(room) {
    // במצב "בסוף הזמן" לא חושפים מוקדם - גם אם כולם ענו (המנחה יכול לחשוף ידנית)
    if (room.revealWhen !== 'all') return;
    if (room.state === 'question' && room.players.size && answeredCount(room) >= activeCount(room)) reveal(room);
  }

  // שחקני טלפון ממתינים לשינוי במצב המשחק
  function notify(room) {
    const w = room.waiters; room.waiters = new Set();
    for (const fn of w || []) fn();
  }
  function waitChange(room, ms) {
    return new Promise(resolve => {
      if (!room.waiters) room.waiters = new Set();
      const done = () => { clearTimeout(t); room.waiters && room.waiters.delete(done); resolve(); };
      const t = setTimeout(done, ms);
      room.waiters.add(done);
    });
  }

  function startQuestion(room) {
    clearTimeout(room.timer);
    room.autoAt = null;
    room.paused = false;
    const q0 = room.questions[room.index];
    const q = room.timeAll && q0.type !== 'slide' ? { ...q0, time: room.timeAll } : q0;
    if (q !== q0) room.questions[room.index] = q; // זמן שנקבע בזמן המשחק
    // התשובות מופיעות אחת אחרי השנייה; עונים רק אחרי שכולן הוצגו. הזמן לענות מתחיל רק אז
    const nOpts = q.type === 'number' || q.type === 'slide' ? 0 : q.options.filter(o => o.trim()).length;
    const lead = Math.round((room.optStagger || 0) * 1000) * nOpts;
    room.openAt = Date.now() + lead;
    room.endsAt = room.openAt + q.time * 1000;
    room.firstCorrectTaken = false;
    for (const p of room.players.values()) { p.answer = null; p.answerAt = 0; p.lastPoints = 0; p.bonus = 0; }
    if (q.type === 'slide') {
      // שקופית: מציגים בלי מענה. מעבר אוטומטי (אם מופעל) אחרי זמן התצוגה של השקופית
      room.state = 'slide';
      io.to('players:' + room.code).emit('slide', { text: q.text });
      sendToHost(room, 'slide', { ...questionData(room, true), isLast: room.index >= room.questions.length - 1, auto: room.autoAdvance ? { paused: !!room.autoPaused, remainingMs: q.time * 1000 } : null });
      if (room.autoAdvance && !room.autoPaused) {
        room.autoAt = room.endsAt;
        room.timer = setTimeout(() => { room.autoAt = null; next(room); }, q.time * 1000);
      }
      notify(room);
      return;
    }
    room.state = 'question';
    // מיקומים לפני השאלה (לפני שהנקודות מתעדכנות) - כדי להראות מי עלה ומי ירד
    room.prevRanks = new Map(ranked(room).map((p, i) => [p, i + 1]));
    const data = questionData(room, false);
    for (const p of room.players.values()) {
      if (!p.socketId) continue;
      if (canAnswer(room, p)) io.to(p.socketId).emit('question', data);
      else io.to(p.socketId).emit('watching', { text: q.text, number: data.number, count: data.count });
    }
    sendToHost(room, 'question', questionData(room, true));
    room.timer = setTimeout(() => reveal(room), lead + q.time * 1000 + 300);
    notify(room);
  }

  // ניחוש מספר: הטווח שבו עדיין מקבלים נקודות
  const tolerance = q => q.tolerance > 0 ? q.tolerance : Math.max(1, Math.abs(q.answerNum) * 0.5);
  function isCorrect(q, a) {
    if (a === null || a === undefined) return false;
    if (q.type === 'number') return Math.abs(a - q.answerNum) <= tolerance(q) * 0.1; // קרוב מאוד = "צדק"
    return a === q.correct;
  }

  function revealData(room) {
    const q = room.questions[room.index];
    const counts = q.options.map(() => 0);
    const d = {
      type: q.type, correct: q.type === 'poll' ? -1 : q.correct, counts, total: answeredCount(room),
      leaderboard: leaderboard(room, 5), isLast: room.index >= room.questions.length - 1,
      auto: autoData(room), teams: teamBoard(room),
    };
    if (q.type === 'number') {
      d.answerNum = q.answerNum;
      d.closest = [...room.players.values()].filter(p => p.answer !== null)
        .sort((a, b) => Math.abs(a.answer - q.answerNum) - Math.abs(b.answer - q.answerNum)).slice(0, 5)
        .map(p => ({ name: p.name, emoji: p.emoji || '', value: p.answer, points: p.lastPoints }));
    } else {
      for (const p of room.players.values()) if (p.answer !== null) counts[p.answer]++;
    }
    if (room.elimination) { d.survivors = [...room.players.values()].filter(p => !p.eliminated).length; d.outNow = room.outNow || 0; }
    d.split = displaySplit(room);
    d.firsts = firstsOf(room).slice(0, room.topCount || 10);
    // סקר מבוקר: מציגים את האחוזים שהמנחה קבע מראש (ההצבעות האמיתיות נשמרות רק בדוח)
    if (q.shown) {
      d.shown = shownPct(q.shown);
      d.asPoll = !!q.asPoll;
    }
    // הכי מהיר שענה נכון (למנחה הרובוט)
    const q0 = room.questions[room.index];
    if (SCORED.includes(q0.type)) {
      const good = [...room.players.values()].filter(p => p.answer !== null && p.answerAt && (q0.type === 'number' ? p.lastPoints > 0 : isCorrect(q0, p.answer)));
      good.sort((a, b) => a.answerAt - b.answerAt);
      if (good[0]) d.fastest = { name: good[0].name, emoji: good[0].emoji || '', seconds: Math.max(0, Math.round((good[0].answerAt - (room.endsAt - q0.time * 1000)) / 100) / 10) };
    }
    return d;
  }
  // מי ענה ראשון (בלי קשר אם צדק): רשימה לפי זמן התשובה
  function firstsOf(room) {
    const q = room.questions[room.index];
    if (!q || !SCORED.includes(q.type)) return [];
    const start = room.endsAt - q.time * 1000;
    return [...room.players.values()]
      .filter(p => p.answer !== null && p.answerAt)
      .sort((a, b) => a.answerAt - b.answerAt)
      .map(p => ({ name: p.name, emoji: p.emoji || '', seconds: Math.max(0, Math.round((p.answerAt - start) / 100) / 10), team: room.teams ? p.team : undefined }));
  }
  const placeOf = (room, p) => { const i = firstsOf(room).findIndex(x => x.name === p.name); return i < 0 ? 0 : i + 1; };
  // מה מוצג בפס צדקו/טעו: בסקר מבוקר - האחוזים שנקבעו מראש
  function displaySplit(room) {
    const sp = splitOf(room), q = room.questions[room.index];
    if (!sp || !q.shown || !q.asPoll) return sp;
    const rp = shownPct(q.shown)[q.correct];
    return { ...sp, fixed: true, rightPct: rp, wrongPct: 100 - rp };
  }
  // נרמול ל-100% בדיוק (שיטת השארית הגדולה)
  function shownPct(arr) {
    const sum = arr.reduce((a, b) => a + b, 0) || 1;
    const raw = arr.map(v => (100 * v) / sum), out = raw.map(Math.floor);
    let left = 100 - out.reduce((a, b) => a + b, 0);
    raw.map((v, i) => [v - Math.floor(v), i]).sort((a, b) => b[0] - a[0]).forEach(([, i]) => { if (left > 0 && arr[i] > 0) { out[i]++; left--; } });
    return out;
  }
  // כמה צדקו וכמה טעו בשאלה (מתוך מי שענה; בניחוש מספר - מי שקיבל נקודות)
  function splitOf(room) {
    const q = room.questions[room.index];
    if (!SCORED.includes(q.type)) return null;
    let right = 0, wrong = 0, none = 0;
    for (const p of room.players.values()) {
      if (p.eliminated && p.outAt !== undefined && p.outAt < room.index) continue;
      if (p.answer === null) none++;
      else if (q.type === 'number' ? p.lastPoints > 0 : isCorrect(q, p.answer)) right++;
      else wrong++;
    }
    const answered = right + wrong;
    const rightPct = answered ? Math.round(100 * right / answered) : 0;
    return { right, wrong, none, rightPct, wrongPct: answered ? 100 - rightPct : 0 };
  }

  // ---------- מעבר אוטומטי ----------
  function autoData(room) {
    if (!room.autoAdvance) return null;
    return { seconds: room.autoAdvance, paused: !!room.autoPaused, remainingMs: room.autoAt ? Math.max(0, room.autoAt - Date.now()) : null };
  }
  function next(room) {
    if (room.state === 'question' || room.state === 'ended') return;
    if (room.index >= room.questions.length - 1) return endGame(room);
    room.index++;
    startQuestion(room);
  }
  // חזרה לשאלה קודמת (או התחלה מחדש של שאלה): מבטלים את מה שנצבר בה ובכל מה שאחריה, ושואלים אותה שוב
  function goBack(room, target) {
    if (room.state === 'ended' || target < 0 || target >= room.questions.length) return false;
    clearTimeout(room.timer); room.autoAt = null;
    for (const p of room.players.values()) {
      if (room.state === 'question' && p.answer !== null) p.score = Math.max(0, p.score - (p.lastPoints || 0)); // השאלה שבאמצע
      for (let i = target; i < p.answers.length; i++) {
        const a = p.answers[i];
        if (!a || (room.state === 'question' && i === room.index)) continue;
        p.score = Math.max(0, p.score - (a.points || 0));
        if (a.right) { p.rights = Math.max(0, (p.rights || 0) - 1); p.rightMs = Math.max(0, (p.rightMs || 0) - (a.ms || 0)); }
      }
      p.answers.length = Math.min(p.answers.length, target);
      if (p.eliminated && p.outAt >= target) { p.eliminated = false; p.outAt = undefined; }
      p.streak = 0;
    }
    if (room.paused) { room.paused = false; io.to('players:' + room.code).emit('pause', { on: false }); sendToHost(room, 'pause', { on: false }); }
    room.index = target;
    startQuestion(room);
    return true;
  }
  function scheduleAuto(room) {
    clearTimeout(room.timer);
    room.autoAt = null;
    if (!room.autoAdvance || room.autoPaused || room.paused || (room.state !== 'reveal' && room.state !== 'slide')) return;
    const ms = room.state === 'slide' ? Math.max(1000, room.endsAt - Date.now()) : room.autoAdvance * 1000;
    room.autoAt = Date.now() + ms;
    room.timer = setTimeout(() => { room.autoAt = null; next(room); }, ms);
  }

  function resultFor(room, p) {
    const q = room.questions[room.index];
    const r = {
      poll: q.type === 'poll', type: q.type,
      answered: p.answer !== null, correct: isCorrect(q, p.answer), correctText: q.type === 'number' ? String(q.answerNum) : q.options[q.correct],
      points: p.lastPoints, bonus: p.bonus || 0, streak: p.streak || 0, score: p.score, rank: rankOf(room, p), total: room.players.size,
      split: displaySplit(room), asPoll: !!q.asPoll, showScore: !!room.showScore, place: placeOf(room, p),
    };
    if (q.type === 'number' && p.answer !== null) r.yours = p.answer;
    if (room.elimination) { r.eliminated = !!p.eliminated; r.justOut = p.outAt === room.index; }
    if (room.teams) { const tb = teamBoard(room); const i = tb.findIndex(t => t.index === p.team); r.team = { name: room.teamNames[p.team], color: (room.teamColors || [])[p.team] || '', rank: i + 1, of: tb.length }; }
    return r;
  }
  const sendResult = (room, p) => io.to(p.socketId).emit('result', resultFor(room, p));

  // "השחקן המופתע" (למשל החתן): נחשב כאילו ענה נכון בכל שאלה, בזמן תגובה טבעי, ותמיד מנצח - בלי שיראו את זה
  function plantFix(room, q) {
    const p = [...room.players.values()].find(x => x.plant);
    if (!p || !SCORED.includes(q.type) || !canAnswer(room, p)) return;
    const right = x => x.answer !== null && (isCorrect(q, x.answer) || (q.type === 'number' && x.lastPoints >= 500));
    const total = q.time * 1000, qStart = room.endsAt - total;
    if (!right(p)) {
      // זמן תגובה אמין: קצת יותר מהר מהממוצע של מי שצדק, או 30%-60% מהזמן
      const others = [...room.players.values()].filter(x => x !== p && right(x) && x.answerAt).map(x => x.answerAt - qStart);
      const avg = others.length ? others.reduce((a, b) => a + b, 0) / others.length : total * (0.3 + Math.random() * 0.3);
      const ms = Math.round(Math.max(1200, Math.min(total - 800, avg * (0.7 + Math.random() * 0.25))));
      p.score -= p.lastPoints || 0;
      p.answer = q.type === 'number' ? q.answerNum : q.correct;
      p.answerAt = qStart + ms;
      const speed = Math.min(1, Math.max(0, (total - ms) / total)), mult = q.double ? 2 : 1;
      const base = room.scoring === 'fixed' ? 1000 : room.scoring === 'first' ? 0 : 500 + 500 * speed;
      p.lastPoints = Math.round(base * mult); p.score += p.lastPoints;
    }
    // בניקוד: דואגים שיוביל בפער קטן ולא מוגזם
    const top = Math.max(0, ...[...room.players.values()].filter(x => x !== p).map(x => x.score));
    if (p.score <= top) { const add = top - p.score + 20 + Math.floor(Math.random() * 130); p.lastPoints += add; p.score += add; }
  }

  function reveal(room) {
    if (room.state !== 'question') return;
    clearTimeout(room.timer);
    const q = room.questions[room.index];
    room.state = 'reveal';
    plantFix(room, q);
    if (SCORED.includes(q.type)) {
      // בונוס רצף
      for (const p of room.players.values()) {
        if (!canAnswer(room, p)) continue;
        if (isCorrect(q, p.answer) || (q.type === 'number' && p.lastPoints >= 500)) {
          p.streak = (p.streak || 0) + 1;
          if (room.streak && p.streak >= 2) {
            p.bonus = Math.min(500, (p.streak - 1) * 100);
            p.lastPoints += p.bonus; p.score += p.bonus;
          }
        } else p.streak = 0;
      }
      // הדחה: מי שטעה או לא ענה. אם כולם טעו - אף אחד לא נפסל בשאלה הזו
      room.outNow = 0;
      if (room.elimination) {
        const alive = [...room.players.values()].filter(p => !p.eliminated);
        const losers = alive.filter(p => !(isCorrect(q, p.answer) || (q.type === 'number' && p.lastPoints >= 500)));
        if (losers.length < alive.length) for (const p of losers) { p.eliminated = true; p.outAt = room.index; room.outNow++; }
      }
    }
    const qStart = room.endsAt - q.time * 1000;
    for (const p of room.players.values()) {
      p.answers[room.index] = p.answer === null ? null : { choice: p.answer, points: p.lastPoints };
      // סופרים תשובות נכונות וזמן התשובה (לדירוג "הכי נכון ואז הכי מהר")
      if (SCORED.includes(q.type) && p.answer !== null && (isCorrect(q, p.answer) || (q.type === 'number' && p.lastPoints >= 500))) {
        const ms = Math.max(0, Math.min(q.time * 1000, (p.answerAt || room.endsAt) - qStart));
        p.rights = (p.rights || 0) + 1;
        p.rightMs = (p.rightMs || 0) + ms;
        p.answers[room.index].right = 1; p.answers[room.index].ms = ms;
      }
    }
    scheduleAuto(room);
    sendToHost(room, 'reveal', revealData(room));
    for (const p of room.players.values()) if (p.socketId) sendResult(room, p);
    notify(room);
  }

  // פילוח לפי קבוצות: חברים, ממוצע, אחוז תשובות נכונות, אחוז מענה, ואחוז הצלחה בכל שאלה
  function teamStats(room, items) {
    if (!room.teams) return null;
    const scored = items.filter(x => SCORED.includes(x.q.type) && x.i <= room.index);
    const ok = (q, a) => a && (isCorrect(q, a.choice) || (q.type === 'number' && a.points >= 500));
    return teamBoard(room).map((t, rank) => {
      const members = [...room.players.values()].filter(p => p.team === t.index);
      let right = 0, answered = 0;
      const perQuestion = items.map(({ q, i }) => {
        if (!SCORED.includes(q.type) || i > room.index || !members.length) return null;
        const r = members.filter(p => ok(q, p.answers[i])).length;
        return Math.round(100 * r / members.length);
      });
      for (const p of members) for (const { q, i } of scored) { const a = p.answers[i]; if (a) answered++; if (ok(q, a)) right++; }
      const possible = members.length * scored.length;
      const best = members.slice().sort((a, b) => b.score - a.score)[0];
      return {
        rank: rank + 1, name: t.name, color: t.color, members: members.length, score: t.score, total: t.total,
        correctPct: possible ? Math.round(100 * right / possible) : 0, answeredPct: possible ? Math.round(100 * answered / possible) : 0,
        best: best ? { name: best.name, score: best.score } : null, perQuestion,
      };
    });
  }

  // דוח משחק: לכל שאלה/סקר (בלי שקופיות) - מה כל משתתף ענה
  function results(room) {
    const items = room.questions.map((q, i) => ({ q, i })).filter(x => x.q.type !== 'slide');
    return {
      title: room.title,
      teams: teamBoard(room),
      teamStats: teamStats(room, items),
      questions: items.map(({ q, i }) => {
        const counts = q.options.map(() => 0);
        if (q.type !== 'number') for (const p of room.players.values()) { const a = p.answers[i]; if (a) counts[a.choice]++; }
        return { text: q.text, type: q.type, correct: q.type === 'poll' ? '' : q.type === 'number' ? String(q.answerNum) : q.options[q.correct], options: q.options, counts };
      }),
      players: ranked(room).map((p, rank) => ({
        rank: rank + 1, name: p.name, score: p.score, phone: !!p.phone, emoji: p.emoji || '',
        team: room.teams ? room.teamNames[p.team] : undefined, out: room.elimination ? !!p.eliminated : undefined,
        answers: items.map(({ q, i }) => {
          if (i > room.index) return 'skip';
          const a = p.answers[i];
          if (!a) return 'none';
          if (q.type === 'poll') return 'poll:' + q.options[a.choice];
          if (q.type === 'number') return (isCorrect(q, a.choice) || a.points >= 500 ? 'right' : 'wrong') + ':' + a.choice;
          return a.choice === q.correct ? 'right' : 'wrong';
        }),
      })),
      played: items.filter(x => x.i <= room.index).length,
    };
  }

  function endGame(room) {
    if (room.state === 'ended') return;
    if (room.state === 'question') reveal(room);
    clearTimeout(room.timer);
    room.autoAt = null;
    room.paused = false;
    room.state = 'ended';
    forget(room.code);
    const res = results(room);
    sendToHost(room, 'ended', { leaderboard: leaderboard(room), results: res, teams: teamBoard(room) });
    // שמירה בהיסטוריית המשחקים של המשתמש (לדוחות)
    if (store && store.saveGame && room.players.size) {
      const top = ranked(room)[0];
      store.saveGame({
        ownerId: room.ownerId, quizId: room.quizId, title: room.title, code: room.code,
        startedAt: room.createdAt, players: room.players.size, played: res.played,
        winner: top ? { name: top.name, score: top.score } : null, results: res,
      }).catch(e => log.error('saving game history failed: ' + e.message));
    }
    const tb = teamBoard(room);
    for (const p of room.players.values()) {
      if (!p.socketId) continue;
      const e = { score: p.score, rank: rankOf(room, p), total: room.players.size, showScore: !!room.showScore };
      if (tb) { const i = tb.findIndex(t => t.index === p.team); e.team = { name: room.teamNames[p.team], color: (room.teamColors || [])[p.team] || '', rank: i + 1, of: tb.length }; }
      io.to(p.socketId).emit('ended', e);
    }
    notify(room);
  }

  // קליטת תשובה (משותף לדפדפן ולטלפון). מחזיר true אם נקלטה
  function submitAnswer(room, p, choice, onAccepted) {
    if (room.state !== 'question' || !p || p.answer !== null || !canAnswer(room, p)) return false;
    const q = room.questions[room.index];
    if (q.type === 'number') {
      if (typeof choice !== 'number' || !Number.isFinite(choice) || Math.abs(choice) > 1e12) return false;
    } else if (typeof choice !== 'number' || !Number.isInteger(choice) || choice < 0 || choice >= q.options.length || !q.options[choice].trim()) return false;
    const now = Date.now();
    if (now > room.endsAt + 500) return false;
    p.answer = choice;
    p.answerAt = now;
    if (SCORED.includes(q.type)) {
      const mult = q.double ? 2 : 1;
      const speed = Math.min(1, Math.max(0, (room.endsAt - now) / (q.time * 1000)));
      let base = 0;
      if (q.type === 'number') {
        const closeness = Math.max(0, 1 - Math.abs(choice - q.answerNum) / tolerance(q));
        base = closeness > 0 ? (room.scoring === 'fixed' || room.scoring === 'first' ? 1000 * closeness : (500 + 500 * speed) * closeness) : 0;
      } else if (choice === q.correct) {
        if (room.scoring === 'fixed') base = 1000;
        else if (room.scoring === 'first') { base = room.firstCorrectTaken ? 0 : 1000; room.firstCorrectTaken = true; }
        else base = 500 + 500 * speed;
      }
      p.lastPoints = Math.round(base * mult);
      p.score += p.lastPoints;
    }
    // אישור קליטה לשחקן לפני החשיפה, כדי שמסך "נקלט" לא יסתיר את התוצאה של העונה האחרון
    if (onAccepted) onAccepted();
    // שם מי שענה עכשיו (בלי התשובה עצמה) - מוצג על המסך
    sendToHost(room, 'answered', { answered: answeredCount(room), playerCount: activeCount(room), who: { name: p.name, emoji: p.emoji || '', phone: !!p.phone } });
    maybeReveal(room);
    return true;
  }

  function nameTaken(room, name) {
    for (const other of room.players.values()) if (other.name.toLowerCase() === name.toLowerCase()) return true;
    return false;
  }

  // סגירה אוטומטית: משחק של משתמש רגיל נסגר אחרי 12 שעות, או אחרי שעה שהמנחה לא מחובר.
  // משתמש עם "פתוח תמיד" (וגם המנהל) - המשחקים שלו לא נסגרים לבד
  const IDLE_MS = 60 * 60 * 1000;
  function closeRoom(room, why, exceptSocket) {
    if (room.state !== 'ended') endGame(room);
    clearTimeout(room.timer);
    if (room.hostSocket && room.hostSocket !== exceptSocket) io.to(room.hostSocket).emit('force-closed', { why });
    rooms.delete(room.code); forget(room.code);
  }
  setInterval(() => {
    const now = Date.now();
    for (const room of [...rooms.values()]) {
      if (room.keepOpen) continue;
      if (room.createdAt < now - ROOM_TTL_MS || (!room.hostSocket && room.hostLeftAt && now - room.hostLeftAt > IDLE_MS)) closeRoom(room, 'idle');
    }
  }, 10 * 60 * 1000).unref();

  const roomInfo = room => ({ title: room.title, teams: room.teams ? room.teamNames : null, teamColors: room.teams ? room.teamColors : null, state: room.state, theme: room.theme || 'modern' });

  io.on('connection', socket => {
    // המשתמש המחובר (לפי העוגייה). נבדק מחדש בכל פעולת מנחה, כדי שיציאה/השבתה ייכנסו לתוקף מיד
    const user = async () => { try { return await getUser(socket.handshake.headers.cookie); } catch { return null; } };
    const canHost = (u, ownerId) => u && (u.id === ownerId || u.role === 'admin');

    // נוכחות: מי מחובר עכשיו למסך הניהול (לפי חיבור פעיל)
    user().then(u => {
      if (!u || socket.disconnected) return;
      socket.data.userId = u.id;
      socket.join('user:' + u.id);
      if (!presence.has(u.id)) presence.set(u.id, new Map());
      const h = socket.handshake.headers;
      presence.get(u.id).set(socket.id, { since: Date.now(), ip: String(h['x-forwarded-for'] || socket.handshake.address || '').split(',')[0].trim(), agent: String(h['user-agent'] || '').slice(0, 200) });
    });
    socket.on('disconnect', () => {
      const m = socket.data.userId && presence.get(socket.data.userId);
      if (m) {
        m.delete(socket.id);
        if (!m.size) {
          presence.delete(socket.data.userId);
          // נשמר מתי נראה לאחרונה (כשנסגר החיבור האחרון)
          if (store.touchUser) store.touchUser(socket.data.userId, { lastSeenAt: Date.now() }).catch(() => {});
        }
      }
    });

    // ===== מנחה =====
    socket.on('host:create', async (payload, cb) => {
      if (typeof cb !== 'function') return;
      const u = await user();
      if (!u) return cb({ error: 'נדרשת כניסה' });
      const { quizId, hostKey } = payload || {};
      let quiz;
      try { quiz = await store.getQuiz(quizId); } catch { return cb({ error: 'שגיאה בטעינת החידון' }); }
      if (!quiz || !canHost(u, quiz.ownerId)) return cb({ error: 'החידון לא נמצא' });
      const g = gameQuestions(quiz);
      if (g.error) return cb({ error: g.error, index: g.index });
      // משחק פעיל אחד לכל משתמש: פתיחת משחק חדש סוגרת את הקודם (אלא אם המנהל הגדיר לו "פתוח תמיד")
      let owner = u;
      try { owner = (await store.getUser(quiz.ownerId)) || u; } catch { owner = u; }
      if (quiz.ownerId === 'admin' || (owner.id === u.id && u.role === 'admin')) owner = { ...owner, role: 'admin' };
      const keepOpen = owner.role === 'admin' || owner.gameMode === 'always';
      if (!keepOpen) for (const other of [...rooms.values()]) if (other.ownerId === quiz.ownerId) closeRoom(other, 'new-game', socket.id);
      // אנשי הקשר של בעל החידון - כדי שמתקשרים יופיעו בשמם
      let contacts = {};
      try { contacts = (await store.getContacts(quiz.ownerId)) || {}; } catch (e) { log.error('contacts load failed: ' + e.message); }
      let code = newCode();
      if (g.fixedCode) await ensureRoom(g.fixedCode);
      while (!g.fixedCode && canPersist && await store.getLive(code).catch(() => null)) code = newCode(); // קוד של משחק שמור
      if (g.fixedCode) {
        // קוד קבוע: אם יש משחק פעיל עם אותו קוד של משתמש אחר - הקוד תפוס
        const old = rooms.get(g.fixedCode);
        if (old && old.state !== 'ended' && old.ownerId !== quiz.ownerId) return cb({ error: 'הקוד ' + g.fixedCode + ' תפוס כרגע במשחק אחר. בחר קוד אחר בהגדרות החידון' });
        if (old) { endGame(old); clearTimeout(old.timer); rooms.delete(old.code); }
        code = g.fixedCode;
      }
      const settings = { scoring: g.scoring, streak: g.streak, elimination: g.elimination, teams: g.teams, teamNames: g.teamNames, teamColors: g.teamColors, sounds: g.sounds, revealWhen: g.revealWhen, topEvery: g.topEvery, topCount: g.topCount, rankBy: g.rankBy, showScore: g.showScore, optStagger: g.optStagger, musicFiles: g.musicFiles, theme: g.theme, music: g.music, robot: g.robot, robotVoice: g.robotVoice, robotVoiceName: g.robotVoiceName, robotPersona: g.robotPersona, robotAI: g.robotAI, robotNotes: g.robotNotes };
      rooms.set(code, {
        contacts, ...settings,
        code, title: quiz.title, hostKey: String(hostKey || '').slice(0, 64), hostSocket: socket.id,
        questions: g.questions, index: -1, state: 'lobby', players: new Map(), timer: null, createdAt: Date.now(),
        autoAdvance: g.autoAdvance, autoPaused: false, autoAt: null, paused: false,
        ownerId: quiz.ownerId, quizId: quiz.id, color: g.color, logo: g.logo, keepOpen,
      });
      socket.data.hostOf = code;
      cb({ code, title: quiz.title, total: g.questions.length, color: g.color, logo: g.logo, settings });
    });

    socket.on('host:resume', async (payload, cb) => {
      if (typeof cb !== 'function') return;
      const { code, hostKey } = payload || {};
      const room = await ensureRoom(code);
      if (!room || !hostKey || room.hostKey !== hostKey || !canHost(await user(), room.ownerId)) return cb({ error: 'not found' });
      room.hostSocket = socket.id;
      socket.data.hostOf = room.code;
      const res = {
        code: room.code, title: room.title, state: room.state, players: playersList(room), color: room.color, logo: room.logo, paused: room.paused,
        settings: { scoring: room.scoring, streak: room.streak, elimination: room.elimination, teams: room.teams, teamNames: room.teamNames, teamColors: room.teamColors, sounds: room.sounds, revealWhen: room.revealWhen, topEvery: room.topEvery, topCount: room.topCount, rankBy: room.rankBy, showScore: room.showScore, optStagger: room.optStagger, musicFiles: room.musicFiles, theme: room.theme, music: room.music, robot: room.robot, robotVoice: room.robotVoice, robotVoiceName: room.robotVoiceName, robotPersona: room.robotPersona, robotAI: room.robotAI, robotNotes: room.robotNotes },
      };
      if (room.state === 'question' || room.state === 'reveal') res.question = questionData(room, true);
      if (room.state === 'slide') res.slide = { ...questionData(room, true), isLast: room.index >= room.questions.length - 1, auto: autoData(room) };
      if (room.state === 'reveal') res.reveal = revealData(room);
      if (room.state === 'ended') { res.leaderboard = leaderboard(room); res.results = results(room); res.teams = teamBoard(room); }
      cb(res);
    });

    const hostRoom = () => {
      const room = rooms.get(socket.data.hostOf);
      return room && room.hostSocket === socket.id ? room : null;
    };

    socket.on('host:next', () => { const r = hostRoom(); if (r && !r.paused) next(r); });
    // 10 המובילים - בכל רגע במשחק
    socket.on('host:top', (payload, cb) => {
      const r = hostRoom();
      if (r && typeof cb === 'function') cb({ leaderboard: leaderboard(r, r.topCount || 10), players: r.players.size, teams: teamBoard(r) });
    });
    // השהיה / המשך של המעבר האוטומטי
    socket.on('host:auto', payload => {
      const room = hostRoom(); if (!room || !room.autoAdvance) return;
      room.autoPaused = !!(payload && payload.paused);
      if (room.state === 'reveal' || room.state === 'slide') scheduleAuto(room);
      sendToHost(room, 'auto', autoData(room));
    });
    // מסך הפסקה (לא באמצע שאלה)
    socket.on('host:pause', (payload, cb) => {
      const room = hostRoom(); if (!room) return;
      const on = !!(payload && payload.on);
      if (on === !!room.paused) return typeof cb === 'function' && cb({ ok: true });
      // באמצע שאלה: השעון נעצר, וממשיך מאותו מקום
      if (room.state === 'question') {
        if (on) { room.freezeLeft = Math.max(1000, room.endsAt - Date.now()); room.freezeOpen = Math.max(0, (room.openAt || 0) - Date.now()); }
        else {
          room.endsAt = Date.now() + (room.freezeLeft || 5000); room.openAt = Date.now() + (room.freezeOpen || 0);
          clearTimeout(room.timer); room.timer = setTimeout(() => reveal(room), room.endsAt - Date.now() + 300);
          io.to('players:' + room.code).emit('time', { remainingMs: room.endsAt - Date.now() });
          sendToHost(room, 'time', { remainingMs: room.endsAt - Date.now() });
        }
      }
      room.paused = on;
      const msg = String((payload && payload.message) || '').slice(0, 120);
      if (on) { clearTimeout(room.timer); room.autoAt = null; } else if (room.state !== 'question') scheduleAuto(room);
      io.to('players:' + room.code).emit('pause', { on, message: msg });
      sendToHost(room, 'pause', { on, message: msg });
      if (room.state === 'reveal' || room.state === 'slide') sendToHost(room, 'auto', autoData(room));
      if (typeof cb === 'function') cb({ ok: true });
    });
    // הגרלת פרס בין המשתתפים (אפשר רק בין מי שצבר נקודות)
    socket.on('host:draw', (payload, cb) => {
      const room = hostRoom(); if (!room || typeof cb !== 'function') return;
      let pool = [...room.players.values()];
      if (payload && payload.onlyScorers) pool = pool.filter(p => p.score > 0);
      if (payload && payload.exclude) pool = pool.filter(p => !payload.exclude.includes(p.name));
      if (!pool.length) return cb({ error: 'אין משתתפים להגרלה' });
      const winner = pool[Math.floor(Math.random() * pool.length)];
      const names = pool.map(p => (p.emoji ? p.emoji + ' ' : '') + p.name).sort(() => Math.random() - 0.5).slice(0, 40);
      cb({ winner: winner.name, emoji: winner.emoji || '', names, pool: pool.length });
      if (winner.socketId) io.to(winner.socketId).emit('won');
    });
    socket.on('host:reveal', () => { const r = hostRoom(); if (r) reveal(r); });
    // אחורה: בזמן שאלה - מתחילים אותה מחדש; אחרי חשיפה - חוזרים לשאלה הקודמת
    socket.on('host:back', (payload, cb) => {
      const r = hostRoom(); if (!r) return;
      const target = payload && Number.isInteger(payload.index) ? payload.index : r.state === 'question' ? r.index - 1 : r.state === 'lobby' ? -1 : r.index - 1;
      const ok = r.state !== 'lobby' && goBack(r, Math.max(0, target));
      if (typeof cb === 'function') cb(ok ? { ok: true, index: r.index } : { error: 'אי אפשר לחזור מכאן' });
    });
    // הגדרות בזמן משחק (לא משנות את החידון השמור)
    socket.on('host:live', (payload, cb) => {
      const r = hostRoom(); if (!r) return;
      const b = payload || {};
      if (b.addTime && r.state === 'question') {
        const add = Math.max(-60, Math.min(120, Math.round(Number(b.addTime) || 0)));
        const left = r.endsAt - Date.now();
        if (left + add * 1000 > 2000) {
          r.endsAt += add * 1000;
          clearTimeout(r.timer);
          r.timer = setTimeout(() => reveal(r), r.endsAt - Date.now() + 300);
          io.to('players:' + r.code).emit('time', { remainingMs: r.endsAt - Date.now() });
          sendToHost(r, 'time', { remainingMs: r.endsAt - Date.now() });
        }
      }
      if ('timeAll' in b) {
        const t = Number(b.timeAll);
        r.timeAll = Number.isFinite(t) && t >= 5 && t <= 300 ? Math.round(t) : null; // זמן לכל השאלות הבאות
      }
      if ('showScore' in b) r.showScore = !!b.showScore;
      if ('revealWhen' in b) r.revealWhen = b.revealWhen === 'all' ? 'all' : 'time';
      if ('optStagger' in b) r.optStagger = [0, 0.5, 1, 1.5, 2].includes(Number(b.optStagger)) ? Number(b.optStagger) : r.optStagger;
      if ('autoAdvance' in b) { const a = Number(b.autoAdvance); r.autoAdvance = Number.isFinite(a) && a >= 0 && a <= 120 ? Math.round(a) : r.autoAdvance; if (r.state === 'reveal') scheduleAuto(r); }
      const live = { timeAll: r.timeAll || null, showScore: !!r.showScore, revealWhen: r.revealWhen || 'time', optStagger: r.optStagger || 0, autoAdvance: r.autoAdvance || 0 };
      if (typeof cb === 'function') cb({ ok: true, live });
    });
    socket.on('host:end', () => { const r = hostRoom(); if (r) endGame(r); });
    socket.on('host:close', () => {
      const r = hostRoom(); if (!r) return;
      endGame(r);
      rooms.delete(r.code);
    });
    // ===== ניהול משתתפים בזמן המשחק (רק המנחה) =====
    const findP = (room, name) => { for (const [key, p] of room.players) if (p.name === name) return [key, p]; return [null, null]; };
    const manage = (handler) => (payload, cb) => {
      const room = hostRoom();
      const reply = typeof cb === 'function' ? cb : () => {};
      if (!room) return reply({ error: 'אין משחק פעיל' });
      const res = handler(room, payload || {});
      if (res && res.error) return reply(res);
      sendToHost(room, 'players', playersList(room));
      reply({ ok: true, ...(res || {}), players: managedList(room) });
    };
    // רשימה מפורטת לפאנל הניהול
    function managedList(room) {
      const q = room.questions[room.index];
      return ranked(room).map((p, i) => ({
        // בזמן שאלה לא מראים את נקודות השאלה הנוכחית (המסך מוקרן - שלא יסגיר מי צדק)
        joinedAt: p.joinedAt, leftAt: online(p) ? undefined : p.leftAt,
        name: p.name, emoji: p.emoji || '', score: room.state === 'question' ? p.score - (p.lastPoints || 0) : p.score, rank: i + 1, online: online(p), phone: !!p.phone, manual: !!p.manual, tel: p.tel || undefined, plant: p.plant ? 1 : undefined,
        team: room.teams ? p.team : undefined, eliminated: !!p.eliminated,
        answered: room.state === 'question' ? p.answer !== null : undefined,
        canAnswer: room.state === 'question' && q && ANSWERING.includes(q.type) && p.answer === null && canAnswer(room, p),
      }));
    }
    socket.on('host:players', (payload, cb) => { const room = hostRoom(); if (typeof cb === 'function') cb(room ? { players: managedList(room), state: room.state, type: (room.questions[room.index] || {}).type, options: (room.questions[room.index] || {}).options } : { error: 'אין משחק פעיל' }); });
    // הוספת משתתף ידנית (גם בלי טלפון - המנחה עונה במקומו)
    socket.on('host:addPlayer', manage((room, b) => {
      const name = String(b.name || '').replace(/\s+/g, ' ').trim().slice(0, 20);
      if (!name) return { error: 'נא לכתוב שם' };
      if (room.state === 'ended') return { error: 'המשחק הסתיים' };
      if (nameTaken(room, name)) return { error: 'השם תפוס' };
      if (room.players.size >= MAX_PLAYERS) return { error: 'המשחק מלא' };
      const p = { name, score: 0, answer: null, lastPoints: 0, socketId: null, answers: [], joinedAt: Date.now(), streak: 0, manual: true };
      // מספר טלפון (לא חובה): כשהמספר הזה יתקשר למשחק - הוא ייכנס ישר לשחקן הזה, עם השם שנתת לו
      if (b.tel) {
        const tel = normalizePhone(b.tel);
        if (!tel) return { error: 'מספר טלפון לא תקין' };
        for (const o of room.players.values()) if (o.tel === tel) return { error: 'המספר כבר שייך ל' + o.name };
        p.tel = tel;
      }
      if (EMOJIS.includes(b.emoji)) p.emoji = b.emoji;
      if (room.teams) p.team = assignTeam(room, Number.isInteger(b.team) ? b.team : undefined);
      room.players.set('manual:' + crypto.randomBytes(6).toString('hex'), p);
    }));
    // השחקן שתמיד מנצח (הפתעה): שם + טלפון. אם אין משתתף כזה - נוצר משתתף ידני שיתחבר כשיתקשר מהמספר
    socket.on('host:plant', manage((room, b) => {
      if (b.off) { for (const o of room.players.values()) delete o.plant; return; }
      const name = String(b.name || '').replace(/\s+/g, ' ').trim().slice(0, 20);
      if (!name) return { error: 'נא לכתוב שם' };
      const tel = b.tel ? normalizePhone(b.tel) : '';
      if (b.tel && !tel) return { error: 'מספר טלפון לא תקין' };
      let [, p] = findP(room, name);
      if (!p && tel) for (const o of room.players.values()) if (o.tel === tel) p = o;
      if (!p) {
        if (room.state === 'ended') return { error: 'המשחק הסתיים' };
        if (room.players.size >= MAX_PLAYERS) return { error: 'המשחק מלא' };
        p = { name, score: 0, answer: null, lastPoints: 0, socketId: null, answers: [], joinedAt: Date.now(), streak: 0, manual: true };
        if (tel) p.tel = tel;
        if (room.teams) p.team = assignTeam(room);
        room.players.set('manual:' + crypto.randomBytes(6).toString('hex'), p);
      } else if (tel && p.manual) {
        for (const o of room.players.values()) if (o !== p && o.tel === tel) return { error: 'המספר כבר שייך ל' + o.name };
        p.tel = tel;
      }
      for (const o of room.players.values()) delete o.plant;
      p.plant = true;
    }));
    // קביעת / שינוי מספר טלפון לשחקן ידני
    socket.on('host:setTel', manage((room, b) => {
      const [, p] = findP(room, String(b.name || ''));
      if (!p) return { error: 'המשתתף לא נמצא' };
      if (!p.manual) return { error: 'המשתתף כבר מחובר מהטלפון' };
      const tel = b.tel ? normalizePhone(b.tel) : '';
      if (b.tel && !tel) return { error: 'מספר טלפון לא תקין' };
      if (tel) for (const o of room.players.values()) if (o !== p && o.tel === tel) return { error: 'המספר כבר שייך ל' + o.name };
      if (tel) p.tel = tel; else delete p.tel;
    }));
    // שינוי שם
    socket.on('host:renamePlayer', manage((room, b) => {
      const [, p] = findP(room, String(b.name || ''));
      if (!p) return { error: 'המשתתף לא נמצא' };
      const nn = String(b.newName || '').replace(/\s+/g, ' ').trim().slice(0, 20);
      if (!nn) return { error: 'נא לכתוב שם' };
      if (nn !== p.name && nameTaken(room, nn)) return { error: 'השם תפוס' };
      p.name = nn;
      if (p.socketId) io.to(p.socketId).emit('renamed', { name: nn });
    }));
    // תיקון ניקוד (+/-)
    socket.on('host:adjustScore', manage((room, b) => {
      const [, p] = findP(room, String(b.name || ''));
      if (!p) return { error: 'המשתתף לא נמצא' };
      const d = Math.max(-100000, Math.min(100000, Math.round(Number(b.delta) || 0)));
      p.score = Math.max(0, p.score + d);
    }));
    // העברה לקבוצה אחרת
    socket.on('host:setTeam', manage((room, b) => {
      const [, p] = findP(room, String(b.name || ''));
      if (!p) return { error: 'המשתתף לא נמצא' };
      if (!room.teams) return { error: 'אין קבוצות במשחק הזה' };
      const t = Number(b.team);
      if (!Number.isInteger(t) || t < 0 || t >= room.teams) return { error: 'קבוצה לא קיימת' };
      p.team = t;
    }));
    // תשובה במקום משתתף (למשל בלי טלפון, או שהסוללה נגמרה)
    socket.on('host:answerFor', manage((room, b) => {
      const [, p] = findP(room, String(b.name || ''));
      if (!p) return { error: 'המשתתף לא נמצא' };
      const q = room.questions[room.index];
      if (room.state !== 'question' || !q) return { error: 'אפשר לענות רק בזמן שאלה' };
      if (p.answer !== null) return { error: 'כבר ענה' };
      const choice = q.type === 'number' ? Number(b.value) : Number(b.choice);
      if (!Number.isFinite(choice)) return { error: 'תשובה לא תקינה' };
      if (!submitAnswer(room, p, choice)) return { error: 'התשובה לא נקלטה' };
    }));
    socket.on('host:kick', payload => {
      const room = hostRoom(); if (!room) return;
      const name = String((payload && payload.name) || '');
      for (const [key, p] of room.players) {
        if (p.name === name) {
          if (p.socketId) {
            io.to(p.socketId).emit('kicked');
            const s = io.sockets.sockets.get(p.socketId);
            if (s) { s.leave('players:' + room.code); s.data.playerOf = null; }
          }
          room.players.delete(key);
        }
      }
      sendToHost(room, 'players', playersList(room));
      maybeReveal(room);
      notify(room);
    });

    // ===== שחקן =====
    // מידע על המשחק לפני ההצטרפות (שם, קבוצות לבחירה)
    socket.on('player:peek', async (payload, cb) => {
      if (typeof cb !== 'function') return;
      const room = await ensureRoom((payload && payload.code) || '');
      cb(room ? { ...roomInfo(room), emojis: EMOJIS } : { error: 'לא נמצא משחק עם הקוד הזה' });
    });

    socket.on('player:join', async (payload, cb) => {
      if (typeof cb !== 'function') return;
      const { code, name: rawName, playerKey: rawKey, emoji, team } = payload || {};
      const room = await ensureRoom(code);
      if (!room) return cb({ error: 'לא נמצא משחק עם הקוד הזה' });
      const name = String(rawName || '').replace(/\s+/g, ' ').trim().slice(0, 20);
      const playerKey = String(rawKey || '').slice(0, 64);
      if (!playerKey) return cb({ error: 'שגיאה, רענן את הדף' });

      // אם השחקן היה במשחק אחר באותו חיבור - מנתקים משם
      if (socket.data.playerOf && socket.data.playerOf !== room.code) socket.leave('players:' + socket.data.playerOf);

      let p = room.players.get(playerKey);
      if (!p) {
        if (!name) return cb({ error: 'נא להזין שם' });
        if (room.state === 'ended') return cb({ error: 'המשחק הסתיים' });
        if (room.players.size >= MAX_PLAYERS) return cb({ error: 'המשחק מלא' });
        if (nameTaken(room, name)) return cb({ error: 'השם תפוס, בחר שם אחר' });
        p = { name, score: 0, answer: null, lastPoints: 0, socketId: null, answers: [], joinedAt: Date.now(), streak: 0 };
        // מצטרף מאוחר במשחק הדחה - צופה בלבד
        if (room.elimination && room.index >= 0) { p.eliminated = true; p.outAt = -1; }
        room.players.set(playerKey, p);
      }
      if (EMOJIS.includes(emoji)) p.emoji = emoji;
      if (room.teams && (p.team === undefined || (room.state === 'lobby' && team !== undefined))) p.team = assignTeam(room, team);
      // חיבור חדש של אותו שחקן (טאב נוסף) - הישן מתנתק מהחדר
      if (p.socketId && p.socketId !== socket.id) {
        const old = io.sockets.sockets.get(p.socketId);
        if (old) { old.leave('players:' + room.code); old.data.playerOf = null; old.emit('replaced'); }
      }
      p.socketId = socket.id;
      socket.data.playerOf = room.code;
      socket.data.playerKey = playerKey;
      socket.join('players:' + room.code);
      cb({ ok: true, name: p.name, title: room.title, score: p.score, state: room.state, emoji: p.emoji || '', team: room.teams ? room.teamNames[p.team] : null, teamColor: room.teams ? (room.teamColors || [])[p.team] || '' : '', eliminated: !!p.eliminated, theme: room.theme || 'modern' });
      sendToHost(room, 'players', playersList(room));

      if (room.paused) socket.emit('pause', { on: true });
      if (room.state === 'question') {
        const q = room.questions[room.index];
        if (canAnswer(room, p)) { socket.emit('question', questionData(room, false)); if (p.answer !== null) socket.emit('answered'); }
        else socket.emit('watching', { text: q.text, number: qNumber(room, room.index), count: qTotal(room) });
      } else if (room.state === 'slide') {
        socket.emit('slide', { text: room.questions[room.index].text });
      } else if (room.state === 'reveal') {
        sendResult(room, p);
      } else if (room.state === 'ended') {
        socket.emit('ended', { score: p.score, rank: rankOf(room, p), total: room.players.size, showScore: !!room.showScore });
      }
    });

    socket.on('player:answer', payload => {
      const room = rooms.get(socket.data.playerOf);
      if (!room || room.state !== 'question') return;
      const p = room.players.get(socket.data.playerKey);
      if (!p || p.socketId !== socket.id) return;
      const q = room.questions[room.index];
      if (Date.now() < (room.openAt || 0) - 150 || room.paused) return; // עוד לא הוצגו כל התשובות / הפסקה
      const choice = payload ? (q.type === 'number' ? Number(payload.value) : payload.choice) : undefined;
      submitAnswer(room, p, q.type === 'number' && (payload.value === '' || payload.value === null || payload.value === undefined) ? NaN : choice, () => socket.emit('answered'));
    });

    socket.on('disconnect', () => {
      const hostOf = rooms.get(socket.data.hostOf);
      if (hostOf && hostOf.hostSocket === socket.id) { hostOf.hostSocket = null; hostOf.hostLeftAt = Date.now(); }
      const room = rooms.get(socket.data.playerOf);
      if (!room) return;
      const p = room.players.get(socket.data.playerKey);
      if (p && p.socketId === socket.id) {
        p.socketId = null;
        p.leftAt = Date.now();
        sendToHost(room, 'players', playersList(room));
        if (room.state === 'question') {
          const idx = room.index;
          setTimeout(() => {
            if (room.index !== idx || room.state !== 'question' || p.socketId) return;
            sendToHost(room, 'answered', { answered: answeredCount(room), playerCount: activeCount(room) });
            maybeReveal(room);
          }, GRACE_MS + 50);
        }
      }
    });
  });

  // ===== ממשק לשחקני טלפון (ימות המשיח) =====
  const phone = {
    // מצטרף או חוזר למשחק. key קבוע לכל מספר טלפון, כך שחיוג חוזר שומר על הניקוד
    // טעינת משחק שמור (אחרי הפעלה מחדש של השרת)
    ensure: code => ensureRoom(code),
    // בחירת קבוצה מהטלפון (רק לפני תחילת המשחק). index = -1: שיבוץ אוטומטי
    setTeam(room, p, index) {
      if (!room.teams || room.state !== 'lobby') return false;
      p.team = assignTeam(room, index >= 0 ? index : undefined);
      sendToHost(room, 'players', playersList(room));
      return true;
    },
    join(code, key, phoneNumber) {
      const room = rooms.get(String(code || ''));
      if (!room) return { error: 'notfound' };
      let p = room.players.get(key);
      // שחקן שהמנחה הוסיף עם המספר הזה: המתקשר נכנס אליו (שם, ניקוד וקבוצה נשמרים)
      if (!p) {
        const tel = normalizePhone(phoneNumber);
        if (tel) for (const [k, o] of room.players) if (o.manual && o.tel === tel) {
          room.players.delete(k); room.players.set(key, o);
          o.manual = false; o.phone = true; if (!o.emoji) o.emoji = '📞';
          p = o; break;
        }
      }
      if (!p) {
        if (room.state === 'ended') return { error: 'ended' };
        if (room.players.size >= MAX_PLAYERS) return { error: 'full' };
        const digits = String(phoneNumber || '').replace(/\D/g, '');
        const known = room.contacts && room.contacts[normalizePhone(phoneNumber)];
        const base = known || ('טלפון ' + (digits.slice(-3) || Math.floor(100 + Math.random() * 900)));
        let name = base, i = 2;
        while (nameTaken(room, name)) name = base + ' (' + (i++) + ')';
        p = { name, score: 0, answer: null, lastPoints: 0, socketId: null, answers: [], joinedAt: Date.now(), phone: true, streak: 0, emoji: '📞' };
        if (room.elimination && room.index >= 0) { p.eliminated = true; p.outAt = -1; }
        p.team = assignTeam(room);
        room.players.set(key, p);
      }
      p.phoneActive = true;
      p.leftAt = 0;
      sendToHost(room, 'players', playersList(room));
      if (room.state === 'question') sendToHost(room, 'answered', { answered: answeredCount(room), playerCount: activeCount(room) });
      return { room, player: p };
    },
    find(code, key) {
      const room = rooms.get(String(code || ''));
      const player = room && room.players.get(key);
      return room && player ? { room, player } : null;
    },
    answer(room, p, digits) {
      const q = room.questions[room.index];
      return submitAnswer(room, p, q.type === 'number' ? Number(digits) : Number(digits) - 1);
    },
    leave(code, key) {
      const f = phone.find(code, key);
      if (!f) return;
      f.player.phoneActive = false;
      f.player.leftAt = Date.now();
      sendToHost(f.room, 'players', playersList(f.room));
      if (f.room.state === 'question') setTimeout(() => maybeReveal(f.room), GRACE_MS + 50);
    },
    canAnswer,
    result: (room, p) => resultFor(room, p),
    rank: (room, p) => rankOf(room, p),
    waitChange,
  };

  // ===== שמירת משחקים פתוחים במסד הנתונים =====
  // השרת מתעדכן ומופעל מחדש (למשל בכל עדכון גרסה). כדי שמשחק פתוח לא ייעלם:
  // כל 2 שניות נשמר מצב המשחקים ששונו, ואחרי הפעלה מחדש משחק נטען כשמישהו פונה אליו (מנחה, משתתף או מתקשר)
  const SAVE_ROOM = ['code', 'title', 'hostKey', 'questions', 'index', 'state', 'createdAt', 'autoAdvance', 'autoPaused', 'paused', 'ownerId', 'quizId',
    'color', 'logo', 'scoring', 'streak', 'elimination', 'teams', 'teamNames', 'teamColors', 'sounds', 'revealWhen', 'topEvery', 'topCount', 'rankBy', 'showScore', 'optStagger', 'musicFiles', 'openAt', 'timeAll', 'keepOpen', 'hostLeftAt', 'theme', 'music', 'robot', 'robotVoice', 'robotVoiceName', 'robotPersona', 'robotAI', 'robotNotes', 'endsAt', 'autoAt', 'firstCorrectTaken', 'outNow'];
  const SAVE_PLAYER = ['name', 'score', 'answer', 'lastPoints', 'answers', 'joinedAt', 'streak', 'phone', 'emoji', 'team', 'eliminated', 'outAt', 'bonus', 'manual', 'tel', 'rights', 'rightMs', 'plant'];
  const savedJson = new Map(); // code -> JSON שנשמר לאחרונה
  const canPersist = !!(store && store.saveLive);
  function snapshot(room) {
    const o = {};
    for (const k of SAVE_ROOM) if (room[k] !== undefined) o[k] = room[k];
    o.players = [...room.players].map(([key, p]) => {
      const x = { key };
      for (const k of SAVE_PLAYER) if (p[k] !== undefined) x[k] = p[k];
      const pr = room.prevRanks && room.prevRanks.get(p);
      if (pr) x.prevRank = pr;
      return x;
    });
    return o;
  }
  async function persist() {
    if (!canPersist) return;
    for (const room of [...rooms.values()]) {
      if (room.state === 'ended') continue;
      const json = JSON.stringify(snapshot(room));
      if (savedJson.get(room.code) === json) continue;
      savedJson.set(room.code, json);
      try { await store.saveLive({ id: room.code, json, updatedAt: Date.now() }); }
      catch (e) { savedJson.delete(room.code); log.error('saving live game failed: ' + e.message); }
    }
  }
  function forget(code) {
    savedJson.delete(code);
    if (canPersist) store.deleteLive(code).catch(e => log.error('delete live game failed: ' + e.message));
  }
  const saveTimer = canPersist ? setInterval(() => { persist().catch(() => {}); }, 2000) : null;
  if (saveTimer) saveTimer.unref();

  // שחזור משחק שנשמר (אחרי הפעלה מחדש של השרת)
  const loading = new Map();
  function ensureRoom(code) {
    code = String(code || '').trim();
    if (rooms.has(code) || !canPersist || !/^\d{4}$/.test(code)) return Promise.resolve(rooms.get(code));
    if (loading.has(code)) return loading.get(code);
    const pr = (async () => {
      let doc = null;
      try { doc = await store.getLive(code); } catch (e) { log.error('load live game failed: ' + e.message); }
      if (!doc || rooms.has(code)) return rooms.get(code);
      let o; try { o = JSON.parse(doc.json); } catch { return undefined; }
      if (!o || o.state === 'ended' || Date.now() - o.createdAt > ROOM_TTL_MS) { forget(code); return undefined; }
      const room = { ...o, hostSocket: null, timer: null, players: new Map(), contacts: {}, restored: true };
      room.prevRanks = new Map();
      for (const x of o.players || []) {
        const { key, prevRank, ...p } = x;
        p.socketId = null; p.leftAt = Date.now();
        if (p.answers === undefined) p.answers = [];
        room.players.set(key, p);
        if (prevRank) room.prevRanks.set(p, prevRank);
      }
      delete room.restored;
      rooms.set(code, room);
      savedJson.set(code, doc.json);
      try { room.contacts = (await store.getContacts(room.ownerId)) || {}; } catch {}
      // המשך הטיימרים מהנקודה שבה המשחק היה
      const now = Date.now();
      if (room.state === 'question') {
        room.timer = setTimeout(() => reveal(room), Math.max(1500, (room.endsAt || now) - now + 300));
      } else if (room.state === 'reveal' && room.autoAt && !room.autoPaused && !room.paused) {
        room.timer = setTimeout(() => { room.autoAt = null; next(room); }, Math.max(1500, room.autoAt - now));
      } else if (room.state === 'slide' && room.autoAdvance && !room.autoPaused && !room.paused) {
        room.autoAt = Math.max(now + 1500, room.endsAt || now);
        room.timer = setTimeout(() => { room.autoAt = null; next(room); }, room.autoAt - now);
      }
      log.log && log.log('משחק ' + code + ' שוחזר אחרי הפעלה מחדש (' + room.players.size + ' משתתפים)');
      return room;
    })().finally(() => loading.delete(code));
    loading.set(code, pr);
    return pr;
  }

  // ===== ניהול: משתמשים מחוברים, ניתוק וסגירת משחקים =====
  const admin = {
    // מצב חי לכל משתמש: חיבורים פתוחים ומשחקים פעילים
    live() {
      const out = {};
      for (const [id, m] of presence) {
        const list = [...m.values()];
        out[id] = { online: true, connections: list.length, since: Math.min(...list.map(x => x.since)), devices: list.map(x => ({ ip: x.ip, agent: x.agent, since: x.since })) };
      }
      for (const room of rooms.values()) {
        if (room.state === 'ended') continue;
        const o = out[room.ownerId] || (out[room.ownerId] = { online: false, connections: 0 });
        (o.games = o.games || []).push({ code: room.code, title: room.title, state: room.state, players: room.players.size, createdAt: room.createdAt });
      }
      return out;
    },
    // ניתוק: הודעה למסכים הפתוחים וסגירת החיבורים
    kick(userId) {
      io.to('user:' + userId).emit('force-logout');
      let n = 0;
      for (const sid of presence.get(userId) ? [...presence.get(userId).keys()] : []) {
        const sock = io.sockets.sockets.get(sid);
        if (sock) { setTimeout(() => sock.disconnect(true), 300); n++; }
      }
      return n;
    },
    // סגירת כל המשחקים הפעילים של המשתמש (עם שמירת התוצאות)
    closeGames(userId) {
      let n = 0;
      for (const room of [...rooms.values()]) {
        if (room.ownerId !== userId) continue;
        if (room.state !== 'ended') endGame(room);
        if (room.hostSocket) io.to(room.hostSocket).emit('force-closed');
        clearTimeout(room.timer); rooms.delete(room.code); n++;
      }
      return n;
    },
  };

  // לפני כיבוי השרת: שמירה אחרונה, ואז ניתוק כדי שכולם יתחברו מיד לשרת החדש
  async function shutdown() {
    clearInterval(saveTimer);
    await persist().catch(() => {});
    io.disconnectSockets(true);
  }

  return { rooms, phone, admin, ensureRoom, persist, shutdown };
}

module.exports = { attachGame, MAX_PLAYERS, EMOJIS };
