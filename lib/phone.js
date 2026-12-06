// חיבור לימות המשיח: משתתפים מצטרפים ועונים בחיוג טלפוני (שלוחה מסוג type=api)
//
// מספר טלפון אחד משרת כמה משחקים במקביל: המתקשר מקיש את קוד המשחק (4 ספרות) שמופיע על המסך.
// זרימה: קוד משחק -> המתנה -> לכל שאלה: הקשת תשובה -> תוצאה -> ... -> מקום סופי
//
// ימות פונה לשרת בכל שלב, והשרת עונה בטקסט פשוט (read= / id_list_message=).
// בזמן המתנה השרת "מחזיק" את הבקשה עד שמשהו משתנה במשחק (עד HOLD_MS);
// עם api_wait_answer_music_on_hold=yes המתקשר שומע מוזיקת המתנה.
//
// קול: ברירת המחדל היא קבצים מוקלטים בשלוחה (f-000 וכו') + השמעת מספרים מובנית של ימות (n-).
// YEMOT_TTS=yes - הכול בהקראה ממוחשבת (t-), לא צריך להקליט כלום.
// YEMOT_TTS=no  - הכול מקבצים מוקלטים.
// ברירת מחדל - קבצים מוקלטים עד YEMOT_RECORDED_UPTO (ברירת מחדל 000 - רק הודעת "הקישו את מספר התשובה"),
//               וכל השאר בהקראה ממוחשבת של ימות. מי שמקליט את כולם מגדיר YEMOT_RECORDED_UPTO=023.

const HOLD_MS = 8000;
const SESSION_TTL = 3 * 60 * 60 * 1000;

// הקבצים שצריך להקליט בשלוחה (כשלא משתמשים בהקראה ממוחשבת)
const FILES = {
  answer: ['000', 'הקישו את מספר התשובה'],
  welcome: ['001', 'ברוכים הבאים למשחק. הקישו את קוד המשחק שמופיע על המסך'],
  badCode: ['002', 'לא נמצא משחק עם הקוד הזה. הקישו שוב את קוד המשחק'],
  joined: ['003', 'הצטרפתם למשחק. כשתופיע שאלה על המסך, הקישו את מספר התשובה'],
  question: ['004', 'שאלה מספר'],
  received: ['005', 'התשובה נקלטה'],
  correct: ['006', 'תשובה נכונה! קיבלתם'],
  points: ['007', 'נקודות'],
  wrong: ['008', 'לא נכון. התשובה הנכונה היא מספר'],
  total: ['009', 'יש לכם'],
  place: ['010', 'אתם במקום'],
  ended: ['011', 'המשחק הסתיים. תודה ולהתראות'],
  waiting: ['012', 'ממתינים'],
  closed: ['013', 'המשחק הסתיים או מלא'],
  removed: ['014', 'הוצאתם מהמשחק'],
  noAnswer: ['015', 'לא הספקתם לענות'],
  poll: ['016', 'תודה על ההצבעה'],
  outOf: ['017', 'מתוך'],
  numberAnswer: ['018', 'הקישו את המספר, ובסיום סולמית'],
  tfAnswer: ['019', 'לנכון הקישו 1. ללא נכון הקישו 2'],
  eliminated: ['020', 'נפסלתם. אפשר להמשיך להאזין עד סוף המשחק'],
  streakBonus: ['021', 'בונוס רצף'],
  yourGuess: ['022', 'הניחוש שלכם'],
  correctIs: ['023', 'התשובה הנכונה היא'],
};

// טקסט להקראה: ימות לא מקבלים נקודה ומקף, ותווים כמו , = & שוברים את הפקודה
function say(text) {
  return 't-' + String(text).replace(/[.\-,=&"'`:;!?()[\]{}<>\\/|*#+_~^%$@]/g, ' ').replace(/\s+/g, ' ').trim();
}

// parts: רשימה של מפתחות מ-FILES או מספרים ({ n: 5 }). מחזיר מחרוזת הודעה בפורמט של ימות
// tts: { all: הכול בהקראה, upto: מספר הקובץ המוקלט האחרון }
function voice(parts, tts) {
  const t = typeof tts === 'object' && tts ? tts : { all: !!tts, upto: Infinity };
  return parts.filter(x => x !== null && x !== undefined).map(x => {
    if (typeof x === 'object') return t.all ? say(String(x.n)) : 'n-' + Math.max(0, Math.round(x.n));
    if (FILES[x]) return t.all || Number(FILES[x][0]) > t.upto ? say(FILES[x][1]) : 'f-' + FILES[x][0];
    return say(x);
  }).join('.');
}

// read= בפורמט של מודול ה-API:
// שם,להשתמש בקיים,מקסימום,מינימום,שניות,צורת השמעה,חסימת *,חסימת 0,החלפת תווים,מקשים מותרים,
// פעמים לבקש,קלט ריק מותר,ערך לקלט ריק,חסימת מקלדת,אישור
function read(msg, name, { max = 1, min = 1, sec = 7, allowed = '' } = {}) {
  return `read=${msg}=${name},no,${max},${min},${sec},No,yes,yes,,${allowed},1,Ok,None,,no`;
}

function attachPhone(app, { phone, env = process.env, log = console }) {
  const sessions = new Map(); // ApiCallId -> מצב השיחה
  const ttsEnv = String(env.YEMOT_TTS || '').trim();
  const tts = /^(1|yes|true)$/i.test(ttsEnv) ? { all: true }
    : /^(0|no|false)$/i.test(ttsEnv) ? { all: false, upto: Infinity }
    : { all: false, upto: Number.parseInt(env.YEMOT_RECORDED_UPTO, 10) >= 0 ? Number.parseInt(env.YEMOT_RECORDED_UPTO, 10) : 0 };
  const holdMs = Number(env.YEMOT_HOLD_MS) || HOLD_MS;
  const V = parts => voice(parts, tts);
  const bye = parts => `id_list_message=${V(parts)}&go_to_folder=hangup`;

  setInterval(() => {
    const limit = Date.now() - SESSION_TTL;
    for (const [id, s] of sessions) if (s.at < limit) sessions.delete(id);
  }, 10 * 60 * 1000).unref();

  const waitCmd = s => read(V([s.step === 0 ? 'joined' : 'waiting']), 'w' + (++s.step), { sec: 1 });

  function resultParts(room, p, index) {
    const q = room.questions[index];
    if (q.type === 'slide') return null;
    if (q.type === 'poll') return p.answers[index] ? ['poll'] : null;
    const r = phone.result(room, p);
    if (r.eliminated && !r.justOut) return null; // נפסל בשאלה קודמת - כבר שמע
    const parts = [];
    const pts = !!room.showScore;
    const good = r.correct || (q.type === 'number' && r.points >= 500);
    if (!r.answered) parts.push('noAnswer');
    else if (!pts && q.type === 'number') parts.push('yourGuess', { n: r.yours }, 'correctIs', { n: q.answerNum }, good ? 'תשובה נכונה!' : 'לא מדויק');
    else if (q.type === 'number') parts.push('yourGuess', { n: r.yours }, 'correctIs', { n: q.answerNum }, 'correct', { n: r.points - r.bonus }, 'points');
    else if (r.correct && !pts) parts.push('תשובה נכונה!');
    else if (r.correct) parts.push('correct', { n: r.points - r.bonus }, 'points');
    else parts.push('wrong', { n: q.correct + 1 });
    if (r.bonus && pts) parts.push('streakBonus', { n: r.bonus }, 'points');
    if (!pts && r.place) parts.push(r.place === 1 ? 'עניתם נכון ראשונים!' : 'עניתם נכון במקום ' + r.place);
    if (r.justOut) parts.push('eliminated');
    if (r.split && (r.split.fixed || r.split.right + r.split.wrong > 1)) parts.push(r.split.rightPct + ' אחוז צדקו בשאלה הזו');
    if (pts) parts.push('total', { n: p.score }, 'points');
    parts.push('place', { n: r.rank }, 'outOf', { n: r.total });
    return parts;
  }

  function questionCmd(room, p, s, before = []) {
    const q = room.questions[room.index];
    const sec = Math.max(2, Math.floor((room.endsAt - Date.now()) / 1000));
    const field = 'a' + room.index + '_' + (++s.step);
    s.lastAsk = field;
    s.askedIndex = room.index;
    const num = room.questions.slice(0, room.index + 1).filter(x => x.type !== 'slide').length;
    if (q.type === 'number') return read(V([...before, 'question', { n: num }, 'numberAnswer']), field, { sec, max: 9, min: 1, allowed: '0123456789' });
    if (q.type === 'tf') return read(V([...before, 'question', { n: num }, 'tfAnswer']), field, { sec, allowed: '12' });
    const allowed = q.options.map((o, i) => (o.trim() ? String(i + 1) : '')).join('');
    return read(V([...before, 'question', { n: num }, 'answer']), field, { sec, allowed });
  }

  // תפריט בחירת קבוצה: "לקבוצת האדומים הקישו 1 ..." (0 = שיבוץ אוטומטי)
  function teamCmd(room, s) {
    const field = 'team' + (++s.step);
    s.teamAsk = field;
    const parts = ['לבחירת קבוצה'];
    room.teamNames.forEach((n, i) => parts.push('לקבוצת ' + n + ' הקישו ' + (i + 1)));
    parts.push('לשיבוץ אוטומטי הקישו 0');
    const two = room.teams > 9;
    return read(V(parts), field, { sec: 15, max: two ? 2 : 1, min: 1, allowed: two ? '' : '0123456789'.slice(0, room.teams + 1) });
  }

  async function handle(params) {
    const callId = String(params.ApiCallId || '');
    if (!callId) return 'go_to_folder=hangup';

    if (env.YEMOT_KEY && params.key !== env.YEMOT_KEY) {
      log.error('ימות: בקשה בלי המפתח הנכון (api_add_0=key=...)');
      return 'go_to_folder=hangup';
    }

    let s = sessions.get(callId);
    if (params.hangup === 'yes' || params.ApiHangup === 'yes') {
      if (s && s.code) phone.leave(s.code, s.key);
      sessions.delete(callId);
      return 'ok';
    }
    if (!s) {
      const digits = String(params.ApiPhone || '').replace(/\D/g, '');
      s = { code: null, key: 'phone:' + (digits || callId), step: 0, heard: -1, tries: 0, at: Date.now() };
      // שיחה שהתחילה לפני הפעלה מחדש של השרת: ימות שולחת שוב את כל מה שהוקש - ממשיכים מאותה נקודה
      const codes = Object.keys(params).filter(k => /^code\d+$/.test(k)).sort((a, b) => +a.slice(4) - +b.slice(4));
      const steps = Object.keys(params).map(k => /^(?:w|team|a\d+_)(\d+)$/.exec(k)).filter(Boolean).map(m => +m[1]);
      if (codes.length && steps.length) {
        const code = String(params[codes[codes.length - 1]]);
        await phone.ensure(code);
        if (phone.find(code, s.key)) { s.code = code; s.tries = codes.length; s.step = Math.max(...steps); s.resumed = true; }
      }
      sessions.set(callId, s);
    }
    s.at = Date.now();

    // ---- שלב 1: קוד משחק ----
    if (!s.code) {
      const field = 'code' + s.tries;
      const entered = params[field];
      if (entered === undefined) return read(V(['welcome']), field, { max: 4, min: 4, sec: 15 });
      s.tries++;
      if (/^\d{4}$/.test(entered)) await phone.ensure(entered);
      const r = /^\d{4}$/.test(entered) ? phone.join(entered, s.key, params.ApiPhone) : { error: 'notfound' };
      if (r.error) {
        if (r.error !== 'notfound' || s.tries >= 3) { sessions.delete(callId); return bye([r.error === 'notfound' ? 'badCode' : 'closed']); }
        return read(V(['badCode']), 'code' + s.tries, { max: 4, min: 4, sec: 15 });
      }
      s.code = entered;
      // משחק קבוצות: בחירת קבוצה לפני תחילת המשחק
      if (r.room.teams && r.room.state === 'lobby') return teamCmd(r.room, s);
      if (r.room.state === 'question' && r.player.answer === null && r.room.questions[r.room.index].type !== 'slide' && phone.canAnswer(r.room, r.player)) {
        return questionCmd(r.room, r.player, s, ['joined']);
      }
      return waitCmd(s);
    }

    // ---- במשחק ----
    await phone.ensure(s.code);
    let f = phone.find(s.code, s.key);
    if (!f) { sessions.delete(callId); return bye(['removed']); }
    let { room, player: p } = f;
    p.phoneActive = true;

    // בחירת קבוצה
    if (s.teamAsk) {
      const d = params[s.teamAsk];
      if (d === undefined) return teamCmd(room, s);
      s.teamAsk = null;
      const n = Number.parseInt(d, 10);
      if (Number.isInteger(n) && n >= 0 && n <= room.teams && phone.setTeam(room, p, n - 1)) {
        return read(V(['קבוצת ' + room.teamNames[p.team], 'joined']), 'w' + (++s.step), { sec: 1 });
      }
    }

    // תשובה מההקשה האחרונה
    if (s.lastAsk && params[s.lastAsk] !== undefined) {
      const d = params[s.lastAsk];
      s.lastAsk = null;
      const isNum = room.state === 'question' && room.questions[room.index].type === 'number';
      if ((isNum ? /^\d{1,9}$/ : /^[1-8]$/).test(d) && room.state === 'question' && s.askedIndex === room.index && phone.answer(room, p, d) && room.state === 'question') {
        return read(V(['received']), 'w' + (++s.step), { sec: 1 });
      }
    }

    const cur = () => room.questions[room.index];
    const idle = () => room.state === 'lobby' || room.state === 'slide' || room.paused
      || (room.state === 'question' && !phone.canAnswer(room, p))
      || (room.state === 'question' && (p.answer !== null || cur().type === 'slide'))
      || (room.state === 'reveal' && (s.heard === room.index || cur().type === 'slide'));
    if (idle()) {
      await phone.waitChange(room, holdMs);
      f = phone.find(s.code, s.key);
      if (!f) { sessions.delete(callId); return bye(['removed']); }
      ({ room, player: p } = f);
    }

    if (room.state === 'question' && p.answer === null && cur().type !== 'slide' && phone.canAnswer(room, p) && !room.paused) return questionCmd(room, p, s);
    if (room.state === 'reveal' && s.heard !== room.index && room.index >= 0) {
      s.heard = room.index;
      const parts = resultParts(room, p, room.index);
      if (parts) return read(V(parts), 'w' + (++s.step), { sec: 1 });
    }
    if (room.state === 'ended') {
      sessions.delete(callId);
      return bye(['place', { n: phone.rank(room, p) }, 'outOf', { n: room.players.size }, ...(room.showScore ? ['total', { n: p.score }, 'points'] : []), 'ended']);
    }
    return waitCmd(s);
  }

  const handler = async (req, res) => {
    const params = { ...req.query, ...(req.body && typeof req.body === 'object' ? req.body : {}) };
    let out;
    try { out = await handle(params); } catch (e) { log.error('Yemot error', e); out = 'go_to_folder=hangup'; }
    res.type('text/plain; charset=utf-8').send(out);
  };
  // /api/yemot - הכתובת שכבר מוגדרת אצלך בימות; /yemot - כתובת חלופית
  for (const path of ['/api/yemot', '/yemot']) { app.get(path, handler); app.post(path, handler); }
  return { sessions };
}

module.exports = { attachPhone, say, read, voice, FILES };
