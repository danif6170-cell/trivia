// לוגיקת המשחק בזמן אמת
const { gameQuestions } = require('./validate');
const { normalizePhone } = require('./contacts');

// אין הגבלה מעשית על מספר המשתתפים (ניתן לשנות ב-MAX_PLAYERS)
const MAX_PLAYERS = Number(process.env.MAX_PLAYERS) || 5000;
const ROOM_TTL_MS = 12 * 60 * 60 * 1000;
const GRACE_MS = 4000; // זמן המתנה לשחקן שהתנתק רגע (מסך ננעל, החלפת רשת)

function attachGame(io, { store, getUser, log = console }) {
  const rooms = new Map(); // code -> room

  function newCode() {
    let code;
    do { code = String(Math.floor(1000 + Math.random() * 9000)); } while (rooms.has(code));
    return code;
  }

  const ranked = room => [...room.players.values()].sort((a, b) => b.score - a.score || a.joinedAt - b.joinedAt);
  const leaderboard = room => ranked(room).map(p => ({ name: p.name, score: p.score }));
  const rankOf = (room, p) => ranked(room).indexOf(p) + 1;
  const online = p => !!(p.socketId || p.phoneActive);
  const playersList = room => [...room.players.values()].map(p => ({ name: p.name, online: online(p), phone: !!p.phone }));
  const sendToHost = (room, ev, data) => { if (room.hostSocket) io.to(room.hostSocket).emit(ev, data); };

  // מספר השאלה מתוך השאלות בלבד (בלי שקופיות)
  const qNumber = (room, i) => room.questions.slice(0, i + 1).filter(q => q.type !== 'slide').length;
  const qTotal = room => room.questions.filter(q => q.type !== 'slide').length;

  function questionData(room, forHost) {
    const q = room.questions[room.index];
    const d = {
      index: room.index, total: room.questions.length, number: qNumber(room, room.index), count: qTotal(room),
      type: q.type, double: !!q.double, text: q.text, options: q.type === 'slide' ? [] : q.options,
      time: q.time, remainingMs: Math.max(0, room.endsAt - Date.now()),
    };
    if (forHost) { d.image = q.image; d.video = q.video; d.answered = answeredCount(room); d.playerCount = activeCount(room); }
    return d;
  }

  function answeredCount(room) {
    let n = 0;
    for (const p of room.players.values()) if (p.answer !== null) n++;
    return n;
  }
  // שחקנים שמחוברים, שכבר ענו, או שהתנתקו לפני רגע - אליהם מחכים
  function activeCount(room) {
    let n = 0;
    const now = Date.now();
    for (const p of room.players.values()) if (online(p) || p.answer !== null || now - (p.leftAt || 0) < GRACE_MS) n++;
    return n;
  }
  function maybeReveal(room) {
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
    const q = room.questions[room.index];
    room.endsAt = Date.now() + q.time * 1000;
    if (q.type === 'slide') {
      // שקופית: מציגים בלי מענה. מעבר אוטומטי (אם מופעל) אחרי זמן התצוגה של השקופית
      room.state = 'slide';
      for (const p of room.players.values()) { p.answer = null; p.lastPoints = 0; }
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
    for (const p of room.players.values()) { p.answer = null; p.lastPoints = 0; }
    io.to('players:' + room.code).emit('question', questionData(room, false));
    sendToHost(room, 'question', questionData(room, true));
    room.timer = setTimeout(() => reveal(room), q.time * 1000 + 300);
    notify(room);
  }

  function revealData(room) {
    const q = room.questions[room.index];
    const counts = q.options.map(() => 0);
    for (const p of room.players.values()) if (p.answer !== null) counts[p.answer]++;
    return {
      type: q.type, correct: q.type === 'poll' ? -1 : q.correct, counts, total: answeredCount(room),
      leaderboard: leaderboard(room).slice(0, 5), isLast: room.index >= room.questions.length - 1,
      auto: autoData(room),
    };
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
  function scheduleAuto(room) {
    clearTimeout(room.timer);
    room.autoAt = null;
    if (!room.autoAdvance || room.autoPaused || (room.state !== 'reveal' && room.state !== 'slide')) return;
    const ms = room.state === 'slide' ? Math.max(1000, room.endsAt - Date.now()) : room.autoAdvance * 1000;
    room.autoAt = Date.now() + ms;
    room.timer = setTimeout(() => { room.autoAt = null; next(room); }, ms);
  }

  function sendResult(room, p) {
    const q = room.questions[room.index];
    io.to(p.socketId).emit('result', {
      poll: q.type === 'poll',
      answered: p.answer !== null, correct: p.answer === q.correct, correctText: q.options[q.correct],
      points: p.lastPoints, score: p.score, rank: rankOf(room, p), total: room.players.size,
    });
  }

  function reveal(room) {
    if (room.state !== 'question') return;
    clearTimeout(room.timer);
    room.state = 'reveal';
    for (const p of room.players.values()) {
      p.answers[room.index] = p.answer === null ? null : { choice: p.answer, points: p.lastPoints };
    }
    scheduleAuto(room);
    sendToHost(room, 'reveal', revealData(room));
    for (const p of room.players.values()) if (p.socketId) sendResult(room, p);
    notify(room);
  }

  // דוח משחק: לכל שאלה/סקר (בלי שקופיות) - מה כל משתתף ענה
  function results(room) {
    const items = room.questions.map((q, i) => ({ q, i })).filter(x => x.q.type !== 'slide');
    return {
      title: room.title,
      questions: items.map(({ q, i }) => {
        const counts = q.options.map(() => 0);
        for (const p of room.players.values()) { const a = p.answers[i]; if (a) counts[a.choice]++; }
        return { text: q.text, type: q.type, correct: q.type === 'poll' ? '' : q.options[q.correct], options: q.options, counts };
      }),
      players: ranked(room).map((p, rank) => ({
        rank: rank + 1, name: p.name, score: p.score, phone: !!p.phone,
        answers: items.map(({ q, i }) => {
          if (i > room.index) return 'skip';
          const a = p.answers[i];
          if (!a) return 'none';
          if (q.type === 'poll') return 'poll:' + q.options[a.choice];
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
    room.state = 'ended';
    const res = results(room);
    sendToHost(room, 'ended', { leaderboard: leaderboard(room), results: res });
    // שמירה בהיסטוריית המשחקים של המשתמש (לדוחות)
    if (store && store.saveGame && room.players.size) {
      const top = ranked(room)[0];
      store.saveGame({
        ownerId: room.ownerId, quizId: room.quizId, title: room.title, code: room.code,
        startedAt: room.createdAt, players: room.players.size, played: res.played,
        winner: top ? { name: top.name, score: top.score } : null, results: res,
      }).catch(e => log.error('saving game history failed: ' + e.message));
    }
    for (const p of room.players.values()) {
      if (p.socketId) io.to(p.socketId).emit('ended', { score: p.score, rank: rankOf(room, p), total: room.players.size });
    }
    notify(room);
  }

  // קליטת תשובה (משותף לדפדפן ולטלפון). מחזיר true אם נקלטה
  function submitAnswer(room, p, choice) {
    if (room.state !== 'question' || !p || p.answer !== null) return false;
    const q = room.questions[room.index];
    if (typeof choice !== 'number' || !Number.isInteger(choice) || choice < 0 || choice > 3 || !q.options[choice].trim()) return false;
    const now = Date.now();
    if (now > room.endsAt + 500) return false;
    p.answer = choice;
    if (q.type === 'quiz' && choice === q.correct) {
      const ratio = Math.min(1, Math.max(0, (room.endsAt - now) / (q.time * 1000)));
      p.lastPoints = Math.round((500 + 500 * ratio) * (q.double ? 2 : 1));
      p.score += p.lastPoints;
    }
    sendToHost(room, 'answered', { answered: answeredCount(room), playerCount: activeCount(room) });
    maybeReveal(room);
    return true;
  }

  function nameTaken(room, name) {
    for (const other of room.players.values()) if (other.name.toLowerCase() === name.toLowerCase()) return true;
    return false;
  }

  setInterval(() => {
    const limit = Date.now() - ROOM_TTL_MS;
    for (const [code, room] of rooms) if (room.createdAt < limit) { clearTimeout(room.timer); rooms.delete(code); }
  }, 30 * 60 * 1000).unref();

  io.on('connection', socket => {
    // המשתמש המחובר (לפי העוגייה). נבדק מחדש בכל פעולת מנחה, כדי שיציאה/השבתה ייכנסו לתוקף מיד
    const user = async () => { try { return await getUser(socket.handshake.headers.cookie); } catch { return null; } };
    const canHost = (u, ownerId) => u && (u.id === ownerId || u.role === 'admin');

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
      // אנשי הקשר של בעל החידון - כדי שמתקשרים יופיעו בשמם
      let contacts = {};
      try { contacts = (await store.getContacts(quiz.ownerId)) || {}; } catch (e) { log.error('contacts load failed: ' + e.message); }
      let code = newCode();
      if (g.fixedCode) {
        // קוד קבוע: אם יש משחק פעיל עם אותו קוד של משתמש אחר - הקוד תפוס
        const old = rooms.get(g.fixedCode);
        if (old && old.state !== 'ended' && old.ownerId !== quiz.ownerId) return cb({ error: 'הקוד ' + g.fixedCode + ' תפוס כרגע במשחק אחר. בחר קוד אחר בהגדרות החידון' });
        if (old) { endGame(old); clearTimeout(old.timer); rooms.delete(old.code); }
        code = g.fixedCode;
      }
      rooms.set(code, {
        contacts,
        code, title: quiz.title, hostKey: String(hostKey || '').slice(0, 64), hostSocket: socket.id,
        questions: g.questions, index: -1, state: 'lobby', players: new Map(), timer: null, createdAt: Date.now(),
        autoAdvance: g.autoAdvance, autoPaused: false, autoAt: null,
        ownerId: quiz.ownerId, quizId: quiz.id, color: g.color, logo: g.logo,
      });
      socket.data.hostOf = code;
      cb({ code, title: quiz.title, total: g.questions.length, color: g.color, logo: g.logo });
    });

    socket.on('host:resume', async (payload, cb) => {
      if (typeof cb !== 'function') return;
      const { code, hostKey } = payload || {};
      const room = rooms.get(String(code));
      if (!room || !hostKey || room.hostKey !== hostKey || !canHost(await user(), room.ownerId)) return cb({ error: 'not found' });
      room.hostSocket = socket.id;
      socket.data.hostOf = room.code;
      const res = { code: room.code, title: room.title, state: room.state, players: playersList(room), color: room.color, logo: room.logo };
      if (room.state === 'question' || room.state === 'reveal') res.question = questionData(room, true);
      if (room.state === 'slide') res.slide = { ...questionData(room, true), isLast: room.index >= room.questions.length - 1, auto: autoData(room) };
      if (room.state === 'reveal') res.reveal = revealData(room);
      if (room.state === 'ended') { res.leaderboard = leaderboard(room); res.results = results(room); }
      cb(res);
    });

    const hostRoom = () => {
      const room = rooms.get(socket.data.hostOf);
      return room && room.hostSocket === socket.id ? room : null;
    };

    socket.on('host:next', () => { const r = hostRoom(); if (r) next(r); });
    // 10 המובילים - בכל רגע במשחק
    socket.on('host:top', (payload, cb) => {
      const r = hostRoom();
      if (r && typeof cb === 'function') cb({ leaderboard: leaderboard(r).slice(0, 10), players: r.players.size });
    });
    // השהיה / המשך של המעבר האוטומטי
    socket.on('host:auto', payload => {
      const room = hostRoom(); if (!room || !room.autoAdvance) return;
      room.autoPaused = !!(payload && payload.paused);
      if (room.state === 'reveal' || room.state === 'slide') scheduleAuto(room);
      sendToHost(room, 'auto', autoData(room));
    });
    socket.on('host:reveal', () => { const r = hostRoom(); if (r) reveal(r); });
    socket.on('host:end', () => { const r = hostRoom(); if (r) endGame(r); });
    socket.on('host:close', () => {
      const r = hostRoom(); if (!r) return;
      endGame(r);
      rooms.delete(r.code);
    });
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
    socket.on('player:join', (payload, cb) => {
      if (typeof cb !== 'function') return;
      const { code, name: rawName, playerKey: rawKey } = payload || {};
      const room = rooms.get(String(code || '').trim());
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
        p = { name, score: 0, answer: null, lastPoints: 0, socketId: null, answers: [], joinedAt: Date.now() };
        room.players.set(playerKey, p);
      }
      // חיבור חדש של אותו שחקן (טאב נוסף) - הישן מתנתק מהחדר
      if (p.socketId && p.socketId !== socket.id) {
        const old = io.sockets.sockets.get(p.socketId);
        if (old) { old.leave('players:' + room.code); old.data.playerOf = null; old.emit('replaced'); }
      }
      p.socketId = socket.id;
      socket.data.playerOf = room.code;
      socket.data.playerKey = playerKey;
      socket.join('players:' + room.code);
      cb({ ok: true, name: p.name, title: room.title, score: p.score, state: room.state });
      sendToHost(room, 'players', playersList(room));

      if (room.state === 'question') {
        socket.emit('question', questionData(room, false));
        if (p.answer !== null) socket.emit('answered');
      } else if (room.state === 'slide') {
        socket.emit('slide', { text: room.questions[room.index].text });
      } else if (room.state === 'reveal') {
        sendResult(room, p);
      } else if (room.state === 'ended') {
        socket.emit('ended', { score: p.score, rank: rankOf(room, p), total: room.players.size });
      }
    });

    socket.on('player:answer', payload => {
      const room = rooms.get(socket.data.playerOf);
      if (!room || room.state !== 'question') return;
      const p = room.players.get(socket.data.playerKey);
      if (!p || p.socketId !== socket.id) return;
      if (submitAnswer(room, p, payload ? payload.choice : undefined)) socket.emit('answered');
    });

    socket.on('disconnect', () => {
      const hostOf = rooms.get(socket.data.hostOf);
      if (hostOf && hostOf.hostSocket === socket.id) hostOf.hostSocket = null;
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
    join(code, key, phoneNumber) {
      const room = rooms.get(String(code || ''));
      if (!room) return { error: 'notfound' };
      let p = room.players.get(key);
      if (!p) {
        if (room.state === 'ended') return { error: 'ended' };
        if (room.players.size >= MAX_PLAYERS) return { error: 'full' };
        const digits = String(phoneNumber || '').replace(/\D/g, '');
        const known = room.contacts && room.contacts[normalizePhone(phoneNumber)];
        const base = known || ('טלפון ' + (digits.slice(-3) || Math.floor(100 + Math.random() * 900)));
        let name = base, i = 2;
        while (nameTaken(room, name)) name = base + ' (' + (i++) + ')';
        p = { name, score: 0, answer: null, lastPoints: 0, socketId: null, answers: [], joinedAt: Date.now(), phone: true };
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
    answer(room, p, digit) {
      return submitAnswer(room, p, Number(digit) - 1);
    },
    leave(code, key) {
      const f = phone.find(code, key);
      if (!f) return;
      f.player.phoneActive = false;
      f.player.leftAt = Date.now();
      sendToHost(f.room, 'players', playersList(f.room));
      if (f.room.state === 'question') setTimeout(() => maybeReveal(f.room), GRACE_MS + 50);
    },
    rank: (room, p) => rankOf(room, p),
    waitChange,
  };

  return { rooms, phone };
}

module.exports = { attachGame, MAX_PLAYERS };
