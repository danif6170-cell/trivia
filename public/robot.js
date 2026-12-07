// מנחה רובוט: דמות על המסך עם קול טבעי וידידותי (Gemini) או קול הדפדפן,
// משפטים שה-AI כותב לפי מה שקורה (ומחליט על מצב רוח: מתח, הומור, התלהבות...), ומקדם את המשחק לבד
/* eslint-disable no-unused-vars */
const Robot = (() => {
  let api = null;          // { next, end, reveal, top, settings, question, playerCount, quiz, title }
  let timers = [];
  let active = false, held = false, state = '';
  let lastReveal = null, lobbyTimer = null, browserVoice = null;
  let current = null;      // השמעה נוכחית (Audio)
  const audioCache = new Map(); // מפתח -> Promise<blobURL>
  let aiBroken = false;          // הקול הטבעי נכשל (לא רק איטי)
  const prepared = new Map();    // מספר שאלה -> תגובות מוכנות לכל תוצאה
  const kudosFor = new Set();
  const kudos = name => 'כל הכבוד, ' + name + '!';
  const warm = (t, m) => { if (voiceMode() === 'avatar' && avOk !== false) avatarPrep([t], true); else if (voiceMode() === 'ai' && !aiBroken) aiAudio(t, m).catch(() => {}); };

  const $ = id => document.getElementById(id);
  const later = (fn, ms) => { const t = setTimeout(() => { timers = timers.filter(x => x !== t); fn(); }, ms); timers.push(t); return t; };
  const clear = () => { timers.forEach(clearTimeout); timers = []; };
  const pick = list => list[Math.floor(Math.random() * list.length)];
  const dot = t => /[.?!:]\s*$/.test(t) ? t + ' ' : t + '. ';
  const many = (n, one, lots) => n === 1 ? one : n + ' ' + lots;
  const DIGITS = ['אפס', 'אחת', 'שתיים', 'שלוש', 'ארבע', 'חמש', 'שש', 'שבע', 'שמונה', 'תשע'];
  const spellCode = c => String(c).split('').map(d => DIGITS[+d] || d).join(', ');
  const ltr = s => '⁦' + s + '⁩'; // מספרים בתוך עברית: נשארים בסדר הנכון
  const S = () => (api ? api.settings() : {});
  const voiceMode = () => { const v = S().robotVoice; return v === false || v === 'off' ? 'off' : v === 'browser' ? 'browser' : v === 'avatar' ? 'avatar' : 'ai'; };

  // ----- דמות מצולמת מהמחשב של המנחה (התוכנה Trivia Avatar, רצה על המחשב) -----
  const AV = 'http://127.0.0.1:7861';
  const avKeys = new Map();   // טקסט -> מפתח הסרטון אצל התוכנה
  const avReady = new Map();  // טקסט -> Promise<url>
  let avOk = null;            // null = עוד לא נבדק
  async function avatarStatus() {
    try {
      const r = await fetch(AV + '/status', { cache: 'no-store' });
      const j = await r.json(); avOk = !!j.ready; return j;
    } catch { avOk = false; return null; }
  }
  const post = (path, body) => fetch(AV + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(async r => { const j = await r.json(); if (!r.ok) throw new Error(j.error || r.status); return j; });
  // הכנה מראש: התוכנה מכינה ברקע, לפי הסדר
  function avatarPrep(texts, soon) {
    const list = texts.map(t => String(t).replace(/[⁦-⁩]/g, '')).filter(t => t && !avKeys.has(t));
    if (!list.length) return;
    list.forEach(t => avKeys.set(t, null));
    (soon ? Promise.all(list.map(t => post('/say', { text: t }).then(j => j.key))) : post('/prepare', { texts: list }).then(j => j.keys))
      .then(keys => keys.forEach((k, i) => { if (k) avKeys.set(list[i], k); else avKeys.delete(list[i]); }))
      .catch(() => list.forEach(t => avKeys.delete(t)));
  }
  // הסרטון של משפט: מחכה עד שהוא מוכן
  function avatarClip(text) {
    if (!avReady.has(text)) {
      const p = (async () => {
        let key = avKeys.get(text);
        if (!key) { key = (await post('/say', { text, now: true })).key; avKeys.set(text, key); }
        for (let i = 0; i < 900; i++) {
          const s = await (await fetch(AV + '/job/' + key, { cache: 'no-store' })).json();
          if (s.status === 'ready') return AV + '/clip/' + key + '.mp4';
          if (s.status === 'error' || s.status === 'unknown') throw new Error(s.error || 'error');
          await new Promise(r => setTimeout(r, 600));
        }
        throw new Error('timeout');
      })();
      p.catch(() => { avReady.delete(text); avKeys.delete(text); });
      avReady.set(text, p);
    }
    return avReady.get(text);
  }
  // הרקע הירוק של הדמות הופך לשקוף: רואים רק את האדם, "מרחף" על המסך
  function chromaKey(v, cv) {
    const ctx = cv.getContext('2d', { willReadFrequently: true });
    const draw = () => {
      if (!v.videoWidth) return;
      const w = cv.width, h = cv.height;
      ctx.drawImage(v, 0, 0, w, h);
      const img = ctx.getImageData(0, 0, w, h), d = img.data;
      for (let i = 0; i < d.length; i += 4) {
        const r = d[i], g = d[i + 1], b = d[i + 2], mx = r > b ? r : b, green = g - mx;
        if (green > 18) {
          const a = green >= 90 ? 0 : 1 - (green - 18) / 72;   // שוליים רכים
          d[i + 3] = a * 255;
          d[i + 1] = mx + (g - mx) * 0.15;                    // מוריד את הירוק שנדבק לשוליים
        }
      }
      ctx.putImageData(img, 0, 0);
    };
    let on = true;
    const loop = () => { if (!on) return; draw(); if (v.requestVideoFrameCallback) v.requestVideoFrameCallback(loop); else requestAnimationFrame(loop); };
    loop();
    return () => { on = false; draw(); };
  }
  function playVideo(url) {
    return new Promise(resolve => {
      const box = $('robot'), v = $('robot-video'), cv = $('robot-canvas');
      if (!v || !cv) return resolve();
      box.classList.add('avatar-on');
      v.muted = false; v.src = url; current = v;
      let stop = null;
      v.onplaying = () => { if (!stop) stop = chromaKey(v, cv); };
      const fin = () => { if (current === v) current = null; v.onended = v.onerror = v.onplaying = null; if (stop) stop(); resolve(); };
      v.onended = fin; v.onerror = fin;
      v.play().catch(fin);
    });
  }

  // ----- קול הדפדפן (גיבוי) -----
  function findVoice() {
    if (!('speechSynthesis' in window)) return null;
    const vs = speechSynthesis.getVoices().filter(v => /^he|^iw/i.test(v.lang));
    return vs.find(v => /avri|natural|online/i.test(v.name)) || vs.find(v => /asaf|male/i.test(v.name)) || vs[0] || null;
  }
  if ('speechSynthesis' in window) { browserVoice = findVoice(); speechSynthesis.onvoiceschanged = () => { browserVoice = findVoice(); }; }
  const RATE = { tension: 0.92, excited: 1.1, celebrate: 1.08, fun: 1.05, calm: 0.95, warm: 1.0 };
  const PITCH = { tension: 0.95, excited: 1.15, celebrate: 1.15, fun: 1.1, calm: 1.0, warm: 1.05 };
  function speakBrowser(text, mood) {
    if (!browserVoice) return null;
    return new Promise(resolve => {
      try { speechSynthesis.cancel(); } catch {}
      const u = new SpeechSynthesisUtterance(text);
      u.voice = browserVoice; u.lang = browserVoice.lang; u.rate = RATE[mood] || 1; u.pitch = PITCH[mood] || 1;
      let done = false; const fin = () => { if (!done) { done = true; resolve(); } };
      u.onend = fin; u.onerror = fin; later(fin, text.length * 120 + 3000);
      speechSynthesis.speak(u);
    });
  }

  // ----- קול טבעי (שרת) -----
  function aiAudio(text, mood, voiceName) {
    const voice = voiceName || S().robotVoiceName || 'Achird';
    const k = voice + '|' + mood + '|' + text;
    if (!audioCache.has(k)) {
      const p = fetch('/api/robot/tts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text, mood, voice }) })
        .then(r => { if (!r.ok) throw new Error('tts ' + r.status); return r.blob(); })
        .then(b => URL.createObjectURL(b));
      p.catch(() => audioCache.delete(k));
      audioCache.set(k, p);
    }
    return audioCache.get(k);
  }
  function playUrl(url) {
    return new Promise(resolve => {
      const a = new Audio(url); current = a;
      const fin = () => { if (current === a) current = null; resolve(); };
      a.onended = fin; a.onerror = fin;
      a.play().catch(fin);
    });
  }
  function duck(on) { if (typeof Music !== 'undefined' && Music.duck) Music.duck(on); }

  // מציג בועה ומדבר. text = מה שמוצג, opts.speak = מה שנאמר (אם שונה), opts.mood = מצב רוח
  async function say(text, opts = {}) {
    const box = $('robot'), bub = $('robot-say');
    if (!box) return;
    const mood = opts.mood || 'warm';
    bub.textContent = text;
    box.className = box.className.replace(/\bmood-\w+/g, '').trim() + ' mood-' + mood;
    box.classList.remove('talk'); void box.offsetWidth; box.classList.add('talk');
    const spoken = (opts.speak || text).replace(/[⁦-⁩]/g, '');
    const minMs = Math.min(9000, 1200 + text.length * 55);
    let mode = opts.mode || voiceMode();
    if (mode === 'avatar' && avOk === false && !opts.mode) mode = 'ai';
    if (mode === 'ai' && aiBroken) mode = 'browser';
    duck(true);
    try {
      if (mode === 'avatar') {
        try {
          const url = await Promise.race([avatarClip(spoken), new Promise((_, rej) => setTimeout(() => rej(new Error('slow')), opts.wait || 8000))]);
          await playVideo(url);
          return;
        } catch (e) {
          // הסרטון לא מוכן בזמן: רק בועה (ממשיך להיות מוכן לפעם הבאה). התוכנה לא פועלת: קול רגיל
          if (e.message === 'slow') { await new Promise(r => later(r, minMs)); return; }
          avOk = false;
        }
      }
      if (mode === 'ai' || mode === 'avatar') {
        try {
          const url = await Promise.race([aiAudio(spoken, mood, opts.voice), new Promise((_, rej) => setTimeout(() => rej(new Error('slow')), opts.wait || 6000))]);
          await playUrl(url);
          return;
        } catch (e) {
          if (e.message !== 'slow') aiBroken = true; // השרת לא מצליח - מעכשיו קול הדפדפן
          else { await new Promise(r => later(r, minMs)); return; } // לא מוכן בזמן: רק בועה
        }
      }
      if (mode !== 'off') { const p = speakBrowser(spoken, mood); if (p) { await p; return; } }
      await new Promise(r => later(r, minMs));
    } finally { box.classList.remove('talk'); duck(false); }
  }
  function hush() {
    try { if ('speechSynthesis' in window) speechSynthesis.cancel(); } catch {}
    if (current) { try { current.pause(); } catch {} current = null; }
    duck(false);
  }

  // משפט מה-AI (עם מצב רוח). אם לא מגיע בזמן - משפט מוכן
  async function aiLine(event, facts, fallback) {
    const st = S();
    if (st.robotAI === false) return fallback;
    try {
      const r = await Promise.race([
        fetch('/api/robot/line', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ event, facts, persona: st.robotPersona, notes: st.robotNotes }) })
          .then(x => { if (!x.ok) throw new Error(x.status); return x.json(); }),
        new Promise((_, rej) => setTimeout(() => rej(new Error('slow')), 6000)),
      ]);
      return r && r.text ? r : fallback;
    } catch { return fallback; }
  }

  function setVisible(on) { const b = $('robot'); if (b) b.classList.toggle('hidden', !on); }
  function renderHold() { const b = $('robot'); if (b) b.classList.toggle('held', held); const h = $('robot-hold'); if (h) h.textContent = held ? '▶ המשך' : '⏸ עצירה'; }
  const GAME_VIEWS = ['v-lobby', 'v-q', 'v-rev', 'v-slide', 'v-end'];

  // טקסט ההקראה של שאלה (בלי "שאלה מספר" - כדי שאפשר יהיה להכין מראש)
  function questionBody(q) {
    let text = q.text;
    if (q.type === 'tf') return dot(text) + 'נכון או לא נכון?';
    if (q.type === 'number') return dot(text) + 'הקישו מספר.';
    if (q.type === 'poll') return 'סקר! ' + text;
    const opts = (q.options || []).map((o, i) => o.trim() ? (i + 1) + ', ' + o : '').filter(Boolean);
    if (opts.join(' ').length < 120) text = dot(text) + opts.join('. ');
    return text;
  }
  // התשובה הנכונה מתוך החידון (המנחה מכיר את השאלות)
  function answerOf(q) {
    if (q.type === 'number') return String(q.answerNum);
    if (q.type === 'tf') return q.correct === 0 ? 'נכון' : 'לא נכון';
    if (q.type === 'quiz') return (q.options || [])[q.correct] || '';
    return '';
  }
  const answerLine = a => 'התשובה הנכונה: ' + a + '.';
  const findQ = text => (api.quiz() || []).find(x => x.text === text);
  const bucket = sp => !sp || (sp.fixed ? !sp.rightPct : !(sp.right + sp.wrong) || !sp.right) ? 'none' : sp.rightPct >= 80 ? 'great' : sp.rightPct >= 40 ? 'good' : 'hard';
  const introOf = (n, count) => n === 1 ? 'שאלה ראשונה!' : n === count ? 'שאלה אחרונה!' : 'שאלה ' + n + '.';

  return {
    init(a) { api = a; renderHold(); },
    hasBrowserVoice: () => !!browserVoice,
    avatarStatus,
    get active() { return active; },
    // דוגמה מהעורך (עם ההגדרות שנבחרו)
    sample(st) {
      const b = $('robot');
      const wasHidden = b.classList.contains('hidden');
      b.classList.remove('hidden');
      return say('שלום! אני המנחה שלכם היום. מוכנים? בואו נראה מי כאן הכי חכם!', { mood: 'excited', mode: st.robotVoice, voice: st.robotVoiceName, wait: st.robotVoice === 'avatar' ? 180000 : undefined })
        .finally(() => { if (wasHidden && !active) later(() => b.classList.add('hidden'), 1500); });
    },
    show(view) {
      active = !!(api && S().robot);
      const on = active && GAME_VIEWS.includes(view);
      setVisible(on);
      if (!on) { clear(); hush(); clearInterval(lobbyTimer); lobbyTimer = null; }
    },
    toggleHold() {
      held = !held; renderHold();
      if (held) { clear(); hush(); $('robot-say').textContent = 'עצרתי. המנחה האנושי ממשיך מכאן.'; }
      else { say('ממשיכים!', { mood: 'excited' }); if (state === 'reveal' && lastReveal) this.afterReveal(lastReveal, 1500); if (state === 'slide') later(() => api.next(), 2500); }
    },
    // הכנה מראש של הקול לשאלות (כדי שלא יהיו המתנות במשחק)
    prefetch() {
      const vm = voiceMode();
      if (vm === 'avatar') avatarStatus();
      if (vm !== 'ai' && vm !== 'avatar') return;
      const qs = (api.quiz() || []).filter(q => q.type !== 'slide').slice(0, 60);
      // לפי הסדר שבו יידרשו: פתיחה, שאלה 1, שאלה 2... ובסוף הסיום
      const jobs = [['מתחילים! בהצלחה לכולם. שלוש, שתיים, אחת!', 'excited'], ['כולם ענו! בואו נראה...', 'tension']];
      qs.forEach((q, i) => {
        jobs.push([introOf(i + 1, qs.length), i + 1 === qs.length ? 'tension' : 'excited']);
        jobs.push([questionBody(q), 'warm']);
        const a = answerOf(q); if (a) jobs.push([answerLine(a), 'excited']);
        if (i === 1) jobs.push(['בואו נציץ בטבלה!', 'excited']);
      });
      jobs.push(['וזו הייתה השאלה האחרונה! ועכשיו... רגע האמת.', 'tension'], ['במקום השלישי...', 'tension'], ['במקום השני...', 'tension'], ['ובמקום הראשון...', 'tension'], ['תודה לכולם, היה כיף גדול!', 'celebrate']);
      if (vm === 'avatar') { avatarPrep(jobs.map(j => j[0])); return; }
      let k = 0;
      const run = () => { if (k >= jobs.length || !active) return; const [t, m] = jobs[k++]; aiAudio(t, m).catch(() => {}).finally(() => setTimeout(run, 150)); };
      for (let i = 0; i < 5; i++) run(); // חמש במקביל
    },
    // משתתפים חדשים: מכינים "כל הכבוד, X!" לכל אחד
    onPlayers(list) {
      if (!active) return;
      for (const p of list || []) if (p && p.name && !kudosFor.has(p.name)) { kudosFor.add(p.name); warm(kudos(p.name), 'excited'); }
    },
    async onLobby(code) {
      if (!active) return;
      state = 'lobby'; clear();
      this.prefetch();
      const invite = async first => {
        const n = api.playerCount();
        const fb = first ? { text: 'שלום וברוכים הבאים! איזה כיף שבאתם.', mood: 'warm' } : { text: n ? 'כבר ' + n + ' משתתפים! מי עוד מצטרף?' : 'מחכים לכם! הצטרפו עכשיו.', mood: 'excited' };
        const l = await aiLine(first ? 'welcome' : 'lobby_waiting', { players: n, quiz: api.title() }, fb);
        if (state !== 'lobby' || held) return;
        await say(dot(l.text) + 'הקוד: ' + ltr(code), { mood: l.mood, speak: dot(l.text) + 'הקוד הוא: ' + spellCode(code), wait: 25000 });
      };
      later(() => invite(true), 700);
      clearInterval(lobbyTimer);
      lobbyTimer = setInterval(() => { if (state === 'lobby' && !held) invite(false); }, 40000);
    },
    async start() {
      if (!active) { api.next(); return; }
      clearInterval(lobbyTimer); lobbyTimer = null; clear(); hush();
      state = 'countdown';
      await say('מתחילים! בהצלחה לכולם. שלוש, שתיים, אחת!', { mood: 'excited' });
      if (state === 'countdown') api.next();
    },
    async onQuestion(q) {
      if (!active) return;
      state = 'question'; clear(); hush(); clearInterval(lobbyTimer); lobbyTimer = null;
      if (held) return;
      const src = findQ(q.text), ans = src ? answerOf(src) : '';
      if (ans) warm(answerLine(ans), 'excited');
      if (q.type !== 'poll' && S().robotAI !== false && !prepared.has(q.number)) {
        const st = S();
        fetch('/api/robot/prepare', { method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ question: q.text, answer: ans, type: q.type, number: q.number, count: q.count, persona: st.robotPersona, notes: st.robotNotes }) })
          .then(r => (r.ok ? r.json() : null)).then(v => {
            if (!v) return;
            prepared.set(q.number, v);
            for (const k of Object.keys(v)) warm(v[k].text, v[k].mood);
          }).catch(() => {});
      }
      const last = q.number === q.count;
      if (q.double) await say('שימו לב, ניקוד כפול!', { mood: 'tension' });
      if (state !== 'question') return;
      await say(introOf(q.number, q.count), { mood: last ? 'tension' : 'excited' });
      if (state !== 'question') return;
      await say(questionBody(q), { mood: 'warm' });
    },
    onAnswered(a) {
      if (!active || held || state !== 'question') return;
      if (a.playerCount > 0 && a.answered >= a.playerCount) {
        state = 'all-answered'; hush();
        say('כולם ענו! בואו נראה...', { mood: 'tension', wait: 2500 }).then(() => api.reveal());
      }
    },
    onSlide(s) {
      if (!active) return;
      state = 'slide'; clear(); hush();
      if (held) return;
      const t0 = Date.now();
      const after = () => later(() => { if (state === 'slide' && !held) api.next(); }, Math.max(1500, (s.time || 8) * 1000 - (Date.now() - t0)));
      if (s.text && s.text.trim()) say(s.text, { mood: 'warm' }).then(after); else after();
    },
    async onReveal(r, q) {
      if (!active) return;
      state = 'reveal'; clear(); hush(); lastReveal = r;
      if (held) return;
      // משפט ראשון מיד, ובינתיים ה-AI כותב את התגובה
      let first, fb, facts;
      if (r.type === 'poll') {
        const cs = r.shown || r.counts, top = cs.indexOf(Math.max(...cs));
        first = r.shown ? 'רוב המשתתפים בחרו: ' + q.options[top] + ', ' + ltr(cs[top]) + ' אחוז.' : r.total ? 'רוב המשתתפים בחרו: ' + q.options[top] + '.' : 'אף אחד לא הצביע הפעם.';
        facts = { type: 'סקר', question: q.text, winner: q.options[top], votes: r.total };
        fb = { text: 'תודה שהצבעתם!', mood: 'warm' };
      } else {
        const ans = r.type === 'number' ? String(r.answerNum) : q.options[r.correct];
        first = pick(['התשובה הנכונה היא: ', 'והתשובה: ']) + ans + '.';
        const sp = r.split || { right: 0, wrong: 0, none: 0, rightPct: 0 };
        const lead = (r.leaderboard || [])[0];
        facts = {
          question: q.text, correctAnswer: ans, questionNumber: q.number, totalQuestions: q.count, isLast: !!r.isLast,
          ...(sp.fixed ? {} : { right: sp.right, wrong: sp.wrong, noAnswer: sp.none }), rightPercent: sp.rightPct,
          fastest: r.fastest ? r.fastest.name + ' (' + r.fastest.seconds + ' שניות)' : null,
          leader: lead ? lead.name + (S().showScore ? ' עם ' + lead.score + ' נקודות' : ' עם ' + (lead.rights || 0) + ' תשובות נכונות') : null, leaderJustMovedUp: !!(lead && lead.move > 0),
          eliminatedNow: r.outNow || 0,
        };
        const parts = [];
        if (sp.fixed) {
          parts.push(sp.rightPct >= 85 ? 'כמעט כולם ידעו! ' + ltr(sp.rightPct) + ' אחוז.' : sp.rightPct <= 30 ? 'שאלה קשה! רק ' + ltr(sp.rightPct) + ' אחוז צדקו.' : ltr(sp.rightPct) + ' אחוז צדקו.');
        } else if (sp.right + sp.wrong > 0) {
          if (sp.rightPct >= 85) parts.push('כמעט כולם ידעו! ' + sp.rightPct + ' אחוז.');
          else if (sp.rightPct <= 30) parts.push('שאלה קשה! ' + (sp.right ? 'רק ' + many(sp.right, 'אחד צדק', 'צדקו') : 'אף אחד לא צדק') + '.');
          else parts.push(many(sp.right, 'אחד צדק', 'צדקו') + ' ו' + many(sp.wrong, 'אחד טעה', 'טעו') + '.');
        }
        if (r.fastest) parts.push('הכי מהיר: ' + r.fastest.name + '!');
        fb = { text: parts.join(' ') || 'ממשיכים!', mood: sp.rightPct <= 30 ? 'tension' : 'fun' };
      }
      if (r.type !== 'poll') first = answerLine(r.type === 'number' ? String(r.answerNum) : r.type === 'tf' ? (r.correct === 0 ? 'נכון' : 'לא נכון') : q.options[r.correct]);
      const ready = r.type !== 'poll' && prepared.get(q.number);
      const l = ready && ready[bucket(r.split)] ? ready[bucket(r.split)] : fb;
      await say(first, { mood: 'excited' });
      if (state !== 'reveal' || held) return;
      await say(l.text, { mood: l.mood });
      if (r.fastest && state === 'reveal' && !held) await say('⚡ הכי מהיר: ' + r.fastest.name + '! ' + (r.fastest.seconds ? ltr(r.fastest.seconds) + ' שניות' : ''), { mood: 'excited', speak: kudos(r.fastest.name) });
      if (state !== 'reveal' || held) return;
      this.afterReveal(r, 1500);
    },
    afterReveal(r, wait) {
      if (!active || held) return;
      const ev = Number(S().topEvery) || 0, q = api.question();
      const topNow = ev && q && r.type !== 'poll' && !r.isLast && q.number % ev === 0;
      later(async () => {
        if (state !== 'reveal' || held) return;
        if (r.isLast) {
          state = 'ending';
          await say('וזו הייתה השאלה האחרונה! ועכשיו... רגע האמת.', { mood: 'tension' });
          if (state === 'ending') api.end();
          return;
        }
        if (topNow) {
          api.top(true);
          const lb = (r.leaderboard || []).slice(0, 3);
          await say('בואו נציץ בטבלה!', { mood: 'excited' });
          if (lb[0] && state === 'reveal') await say(kudos(lb[0].name), { mood: 'excited' });
          await new Promise(res => later(res, 2500));
          api.top(false);
          if (state !== 'reveal' || held) return;
        }
        api.next();
      }, wait);
    },
    async onEnded(r) {
      if (!active) return;
      state = 'end'; clear(); hush();
      const lb = r.leaderboard || [];
      const facts = { first: lb[0] && (S().showScore ? { name: lb[0].name, score: lb[0].score } : { name: lb[0].name, correctAnswers: lb[0].rights || 0 }), second: lb[1] && lb[1].name, third: lb[2] && lb[2].name, winningTeam: r.teams && r.teams[0] && r.teams[0].name, players: lb.length };
      const linePromise = aiLine('game_over_thanks', facts, { text: 'תודה לכולם, היה כיף גדול!', mood: 'celebrate' });
      await new Promise(res => later(res, 900));
      if (r.teams && r.teams[0]) await say('הקבוצה המנצחת: ' + r.teams[0].name + '!', { mood: 'celebrate' });
      for (const [label, p] of [['במקום השלישי...', lb[2]], ['במקום השני...', lb[1]], ['ובמקום הראשון...', lb[0]]]) {
        if (!p || state !== 'end') continue;
        await say(label, { mood: 'tension' });
        await say(kudos(p.name), { mood: 'celebrate' });
      }
      const l = await linePromise;
      if (state === 'end') await say(l.text, { mood: l.mood, wait: 15000 });
    },
    async onPause(on, message) {
      if (!active) return;
      if (on) { clear(); hush(); say('הפסקה! ' + (message || 'נחזור בעוד כמה דקות.'), { mood: 'calm' }); }
      else if (!held) { await say('חוזרים למשחק!', { mood: 'excited' }); if (state === 'reveal' && lastReveal) this.afterReveal(lastReveal, 1500); else if (state === 'slide') later(() => api.next(), 1500); }
    },
    stop() { clear(); hush(); clearInterval(lobbyTimer); lobbyTimer = null; state = ''; setVisible(false); },
  };
})();
