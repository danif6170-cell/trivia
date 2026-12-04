// מנחה רובוט: דמות על המסך שמקריאה את השאלות (קול עברי של הדפדפן), מגיבה לתוצאות ומקדמת את המשחק לבד
/* eslint-disable no-unused-vars */
const Robot = (() => {
  let api = null;          // { next, end, reveal, top, settings, code, playerCount }
  let timers = [];
  let active = false;      // המשחק הנוכחי מונחה על ידי הרובוט
  let held = false;        // המנחה האנושי עצר את הרובוט
  let state = '';
  let lastReveal = null;
  let lobbyTimer = null;
  let voice = null;

  const $ = id => document.getElementById(id);
  const later = (fn, ms) => { const t = setTimeout(() => { timers = timers.filter(x => x !== t); fn(); }, ms); timers.push(t); return t; };
  const clear = () => { timers.forEach(clearTimeout); timers = []; };
  const pick = list => list[Math.floor(Math.random() * list.length)];
  const dot = t => /[.?!:]\s*$/.test(t) ? t + ' ' : t + '. ';
  const many = (n, one, lots) => n === 1 ? one : n + ' ' + lots;

  // ----- קול -----
  function findVoice() {
    if (!('speechSynthesis' in window)) return null;
    const vs = speechSynthesis.getVoices().filter(v => /^he|^iw/i.test(v.lang));
    // עדיפות לקול גברי אם יש (למשל Asaf של מיקרוסופט)
    return vs.find(v => /asaf|male|גבר/i.test(v.name)) || vs.find(v => /google/i.test(v.name)) || vs[0] || null;
  }
  if ('speechSynthesis' in window) { voice = findVoice(); speechSynthesis.onvoiceschanged = () => { voice = findVoice(); }; }
  const canSpeak = () => !!voice && api && api.settings().robotVoice !== false;

  // מציג בועת דיבור ומקריא. מחזיר הבטחה שמסתיימת כשהדיבור נגמר
  function say(text, opts = {}) {
    const box = $('robot'), bub = $('robot-say');
    if (!box) return Promise.resolve();
    bub.textContent = text;
    box.classList.remove('talk'); void box.offsetWidth; box.classList.add('talk');
    const minMs = Math.min(9000, 1200 + text.length * 55);
    if (!canSpeak() || opts.silent) return new Promise(r => later(() => { box.classList.remove('talk'); r(); }, minMs));
    try { speechSynthesis.cancel(); } catch {}
    return new Promise(resolve => {
      const u = new SpeechSynthesisUtterance(text.replace(/[^\p{L}\p{N}\s.,!?:%"'-]/gu, ' '));
      u.voice = voice; u.lang = voice.lang; u.rate = opts.rate || 1.02; u.pitch = 1.05;
      let done = false;
      const fin = () => { if (done) return; done = true; box.classList.remove('talk'); resolve(); };
      u.onend = fin; u.onerror = fin;
      later(fin, Math.max(minMs, text.length * 110 + 2500)); // ביטחון אם הדפדפן לא מדווח על סיום
      // הוריד מוזיקה בזמן דיבור
      if (typeof Music !== 'undefined' && Music.mode) Music.duck && Music.duck(true);
      u.addEventListener('end', () => { if (typeof Music !== 'undefined' && Music.duck) Music.duck(false); });
      speechSynthesis.speak(u);
    });
  }
  function hush() { try { if ('speechSynthesis' in window) speechSynthesis.cancel(); } catch {} if (typeof Music !== 'undefined' && Music.duck) Music.duck(false); }

  function setVisible(on) { const b = $('robot'); if (b) b.classList.toggle('hidden', !on); }
  function renderHold() { const b = $('robot'); if (b) b.classList.toggle('held', held); const h = $('robot-hold'); if (h) h.textContent = held ? '▶ המשך' : '⏸ עצירה'; }

  return {
    init(a) { api = a; renderHold(); },
    hasVoice: () => !!voice,
    get active() { return active; },
    // נקרא בכל מעבר מסך במשחק
    show(view) {
      active = !!(api && api.settings().robot);
      setVisible(active && ['v-lobby', 'v-q', 'v-rev', 'v-slide', 'v-end'].includes(view));
      if (!active || !['v-lobby', 'v-q', 'v-rev', 'v-slide', 'v-end'].includes(view)) { clear(); hush(); clearInterval(lobbyTimer); lobbyTimer = null; }
    },
    toggleHold() {
      held = !held; renderHold();
      if (held) { clear(); hush(); say('עוצר. המנחה האנושי ממשיך מכאן.', { silent: true }); }
      else { say('ממשיכים!'); if (state === 'reveal' && lastReveal) this.afterReveal(lastReveal, 1500); if (state === 'slide') later(() => api.next(), 2500); }
    },
    // לובי: ברכה והזמנה חוזרת להצטרף
    onLobby(code) {
      if (!active) return;
      state = 'lobby'; clear();
      const invite = () => {
        const n = api.playerCount();
        say(n ? pick(['כבר ' + n + ' משתתפים! מי עוד מצטרף? הקוד הוא ' + code.split('').join(' '), 'מחכים לכם! הקוד למשחק: ' + code.split('').join(' ')])
              : 'שלום וברוכים הבאים! סרקו את הקוד או היכנסו לאתר והקישו ' + code.split('').join(' '));
      };
      later(invite, 800);
      clearInterval(lobbyTimer);
      lobbyTimer = setInterval(() => { if (state === 'lobby' && !held) invite(); }, 35000);
    },
    // התחלה מהלובי עם ספירה לאחור
    async start() {
      if (!active) { api.next(); return; }
      clearInterval(lobbyTimer); lobbyTimer = null; clear();
      state = 'countdown';
      await say('מתחילים! בהצלחה לכולם. שלוש, שתיים, אחת!', { rate: 1.08 });
      if (state === 'countdown') api.next();
    },
    onQuestion(q) {
      if (!active) return;
      state = 'question'; clear(); clearInterval(lobbyTimer); lobbyTimer = null;
      if (held) return;
      const intro = q.number === 1 ? 'שאלה ראשונה. ' : q.number === q.count ? 'שאלה אחרונה! ' : 'שאלה ' + q.number + '. ';
      let text = intro + q.text;
      if (q.type === 'tf') text = dot(text) + 'נכון או לא נכון?';
      else if (q.type === 'number') text = dot(text) + 'הקישו מספר.';
      else if (q.type === 'poll') text = 'סקר! ' + q.text;
      else {
        const opts = q.options.map((o, i) => o.trim() ? (i + 1) + ', ' + o : '').filter(Boolean);
        if (opts.join(' ').length < 120) text = dot(text) + opts.join('. ');
      }
      if (q.double) text = 'שימו לב, ניקוד כפול! ' + text;
      say(text);
    },
    // מישהו ענה. כשכולם ענו - חושפים מוקדם
    onAnswered(a) {
      if (!active || held || state !== 'question') return;
      if (a.playerCount > 0 && a.answered >= a.playerCount) {
        state = 'all-answered';
        say(pick(['כולם ענו! בואו נראה...', 'כל התשובות התקבלו. מתח!', 'כולם ענו. ונראה מה התשובה...']), { rate: 1.08 }).then(() => api.reveal());
      }
    },
    onSlide(s) {
      if (!active) return;
      state = 'slide'; clear();
      if (held) return;
      const t0 = Date.now();
      const after = () => later(() => { if (state === 'slide' && !held) api.next(); }, Math.max(1500, (s.time || 8) * 1000 - (Date.now() - t0)));
      if (s.text && s.text.trim()) say(s.text).then(after); else after();
    },
    onReveal(r, q) {
      if (!active) return;
      state = 'reveal'; clear(); lastReveal = r;
      if (held) return;
      const lines = [];
      if (r.type === 'poll') {
        const top = r.counts.indexOf(Math.max(...r.counts));
        lines.push(r.total ? 'רוב המשתתפים בחרו: ' + q.options[top] : 'אף אחד לא הצביע הפעם.');
      } else {
        const ans = r.type === 'number' ? String(r.answerNum) : q.options[r.correct];
        lines.push(pick(['התשובה הנכונה היא: ', 'והתשובה: ', 'נכון היה לענות: ']) + ans + '.');
        const sp = r.split;
        if (sp && sp.right + sp.wrong > 0) {
          if (sp.rightPct >= 85) lines.push(pick(['קלי קלות! ' + sp.rightPct + ' אחוז צדקו.', 'כמעט כולם ידעו! ' + sp.rightPct + ' אחוז.']));
          else if (sp.rightPct <= 30) lines.push(pick(['שאלה קשה! רק ' + sp.rightPct + ' אחוז צדקו.', 'וואו, זו הייתה קשה. ' + (sp.right ? 'רק ' + many(sp.right, 'אחד צדק', 'צדקו') : 'אף אחד לא צדק') + '.']));
          else lines.push(many(sp.right, 'אחד צדק', 'צדקו') + ' ו' + many(sp.wrong, 'אחד טעה', 'טעו') + '.');
        } else if (sp) lines.push('אף אחד לא ענה הפעם.');
        if (r.fastest) lines.push(pick(['הכי מהיר: ', 'כל הכבוד ל', 'הזריז ביותר: ']) + r.fastest.name + (r.fastest.seconds ? ', תוך ' + r.fastest.seconds + ' שניות!' : '!'));
        if (r.outNow) lines.push(r.outNow + ' הודחו. נשארו ' + r.survivors + '.');
        const lead = r.leaderboard && r.leaderboard[0];
        if (lead && lead.move > 0) lines.push(lead.name + ' עולה למקום הראשון!');
      }
      say(lines.join(' ')).then(() => this.afterReveal(r, 2500));
    },
    // אחרי התגובה: מובילים (אם הגיע הזמן), ואז השאלה הבאה או הסיום
    afterReveal(r, wait) {
      if (!active || held) return;
      const st = api.settings(), ev = Number(st.topEvery) || 0, q = api.question();
      const topNow = ev && q && r.type !== 'poll' && !r.isLast && q.number % ev === 0;
      later(async () => {
        if (state !== 'reveal' || held) return;
        if (r.isLast) {
          state = 'ending';
          await say(pick(['זו הייתה השאלה האחרונה! ועכשיו... רגע האמת. המנצחים!', 'וזה הסוף! בואו נראה מי ניצח!']));
          if (state === 'ending') api.end();
          return;
        }
        if (topNow) {
          api.top(true);
          const lb = r.leaderboard || [];
          await say(lb[0] ? 'בואו נראה את המובילים. במקום הראשון: ' + lb[0].name + ', עם ' + lb[0].score + ' נקודות!' : 'בואו נראה את המובילים!');
          await new Promise(res => later(res, 3500));
          api.top(false);
          if (state !== 'reveal' || held) return;
        }
        api.next();
      }, wait);
    },
    onEnded(r) {
      if (!active) return;
      state = 'end'; clear();
      const lb = r.leaderboard || [];
      const parts = ['כל הכבוד לכל המשתתפים!'];
      if (r.teams && r.teams[0]) parts.push('הקבוצה המנצחת: ' + r.teams[0].name + '!');
      if (lb[2]) parts.push('במקום השלישי: ' + lb[2].name + '.');
      if (lb[1]) parts.push('במקום השני: ' + lb[1].name + '.');
      if (lb[0]) parts.push('ובמקום הראשון, עם ' + lb[0].score + ' נקודות... ' + lb[0].name + '! מזל טוב!');
      later(() => say(parts.join(' ')), 1200);
    },
    onPause(on, message) {
      if (!active) return;
      if (on) { clear(); hush(); say('הפסקה! ' + (message || 'נחזור בעוד כמה דקות.')); }
      else if (!held) { say('חוזרים למשחק!'); if (state === 'reveal' && lastReveal) this.afterReveal(lastReveal, 2500); else if (state === 'slide') later(() => api.next(), 2500); }
    },
    stop() { clear(); hush(); clearInterval(lobbyTimer); lobbyTimer = null; state = ''; setVisible(false); },
  };
})();
