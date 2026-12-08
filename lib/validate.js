// ניקוי ובדיקת נתוני חידונים
//
// סוגי פריטים בחידון:
//   quiz  - שאלה עם תשובה נכונה וניקוד
//   poll  - סקר: אין תשובה נכונה, מציגים את התפלגות ההצבעות
//   slide - שקופית: תמונה / סרטון / ברכה בין השאלות, בלי מענה
//   tf    - נכון / לא נכון
//   number- ניחוש מספר: מי שקרוב יותר מקבל יותר נקודות
const MAX_QUESTIONS = 5000; // בפועל ללא הגבלה
const MAX_IMAGE_DATA = 400 * 1024; // תמונה מוטמעת (כשאין ענן): עד כ-400KB אחרי כיווץ בדפדפן
const IMAGE_DATA_RE = /^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/;
const URL_RE = /^https:\/\/[^\s"'<>]+$/i;
const TYPES = ['quiz', 'poll', 'slide', 'tf', 'number'];
const SCORING = ['speed', 'fixed', 'first'];
// קבוצות: כל קבוצה עם צבע ושם שהמשתמש בוחר. עד 12 קבוצות
const MAX_TEAMS = 12;
const THEMES = ['modern', 'candy', 'arcade', 'stickers', 'show', 'sunny', 'ocean', 'pastel', 'rainbow', 'glass', 'lights'];
const TEAM_COLORS = [
  ['#e21b3c', 'האדומים', 'אדום'], ['#1368ce', 'הכחולים', 'כחול'], ['#d89e00', 'הצהובים', 'צהוב'], ['#26890c', 'הירוקים', 'ירוק'],
  ['#864cbf', 'הסגולים', 'סגול'], ['#f97316', 'הכתומים', 'כתום'], ['#ec4899', 'הוורודים', 'ורוד'], ['#0ea5e9', 'התכולים', 'תכלת'],
  ['#8d5a3b', 'החומים', 'חום'], ['#334155', 'השחורים', 'שחור'], ['#14b8a6', 'הטורקיזים', 'טורקיז'], ['#94a3b8', 'האפורים', 'אפור'],
];
// רעיונות לשמות (מילוי מהיר בעורך)
const T = list => list.split('|').map(x => x.trim());
const TEAM_THEMES = {
  shapes: { label: '🔷 צורות', names: T('המשולשים|הריבועים|העיגולים|הכוכבים|היהלומים|הלבבות|הסהרונים|המשושים|הפלוסים|הברקים|המעוינים|הספירלות') },
  animals: { label: '🦁 חיות', names: T('האריות|הנמרים|הנשרים|הדובים|השועלים|הזאבים|הדולפינים|האיילים|הפילים|הג\'ירפות|הברדלסים|הדבורים') },
  tribes: { label: '⛺ שבטי ישראל', names: T('יהודה|לוי|ראובן|שמעון|יששכר|זבולון|דן|נפתלי|גד|אשר|יוסף|בנימין') },
  fruits: { label: '🍇 פירות', names: T('הענבים|התפוחים|התפוזים|הלימונים|האבטיחים|התותים|הדובדבנים|האננסים|הבננות|הקיווים|האגסים|האוכמניות') },
  space: { label: '🚀 חלל', names: T('השמש|הירח|הכוכבים|השביטים|שבתאי|כדור הארץ|החלליות|הלוויינים|הגלקסיה|הטלסקופים|המטאורים|האסטרונאוטים') },
  interests: { label: '🧠 תחומי עניין', names: T('הלמדנים|המדענים|האמנים|החושבים|השפים|הממציאים|המטיילים|הבונים|המתכנתים|הגננים|הסופרים|הפותרים') },
};
const TEAM_NAMES = TEAM_COLORS.map(c => c[1]);
const HEX = /^#[0-9a-f]{6}$/i;
function cleanTeamList(list, legacyNames) {
  const src = Array.isArray(list) ? list : (Array.isArray(legacyNames) ? legacyNames.map(name => ({ name })) : []);
  return Array.from({ length: MAX_TEAMS }, (_, i) => {
    const x = src[i] && typeof src[i] === 'object' ? src[i] : {};
    return { color: HEX.test(x.color || '') ? x.color.toLowerCase() : TEAM_COLORS[i][0], name: str(x.name, 20).replace(/\s+/g, ' ').trim() };
  });
}
// שם וצבע לכל קבוצה במשחק (שם ריק = לפי הצבע)
function teamList(list, count) {
  const clean = cleanTeamList(list);
  return clean.slice(0, count).map((t, i) => {
    const known = TEAM_COLORS.find(c => c[0] === t.color);
    return { color: t.color, name: t.name || (known ? known[1] : 'קבוצה ' + (i + 1)) };
  });
}

function str(v, max) { return String(v == null ? '' : v).slice(0, max); }

function cleanImage(v) {
  const s = String(v || '').trim();
  if (!s) return '';
  if (s.startsWith('data:')) return s.length <= MAX_IMAGE_DATA && IMAGE_DATA_RE.test(s) ? s : '';
  return s.length <= 1000 && /^https?:\/\/[^\s"'<>]+$/i.test(s) ? s : '';
}
// סרטון: קישור https (קובץ וידאו, Cloudinary או YouTube)
function cleanVideo(v) {
  const s = String(v || '').trim();
  return s.length <= 1000 && URL_RE.test(s) ? s : '';
}

// שאלה כפי שנשמרת בעורך (מותר שתהיה חלקית - טיוטה)
// עד 8 תשובות לשאלה (תמיד לפחות 4 משבצות; משבצות ריקות בסוף מעבר ל-4 נחתכות)
const MAX_OPTIONS = 8;
function cleanOptions(options) {
  const n = Math.min(MAX_OPTIONS, Math.max(4, options.length));
  const out = Array.from({ length: n }, (_, i) => str(options[i], 120));
  while (out.length > 4 && !out[out.length - 1].trim()) out.pop();
  return out;
}
function cleanQuestion(q) {
  q = q && typeof q === 'object' ? q : {};
  const type = TYPES.includes(q.type) ? q.type : 'quiz';
  const options = Array.isArray(q.options) ? q.options : [];
  const correct = Number.parseInt(q.correct, 10);
  const opts = type === 'tf' ? ['נכון', 'לא נכון', '', ''] : cleanOptions(options);
  const out = {
    type,
    text: str(q.text, 300),
    options: opts,
    correct: type === 'tf' ? (correct === 1 ? 1 : 0) : correct >= 0 && correct < opts.length ? correct : 0,
    time: Math.min(300, Math.max(3, Number.parseInt(q.time, 10) || 20)),
    image: cleanImage(q.image),
    video: cleanVideo(q.video),
  };
  if (q.double === true && ['quiz', 'tf', 'number'].includes(type)) out.double = true;
  if (type === 'number') {
    const n = Number(q.answerNum);
    out.answerNum = Number.isFinite(n) && String(q.answerNum).trim() !== '' ? Math.round(n * 100) / 100 : null;
    const t = Number(q.tolerance);
    out.tolerance = Number.isFinite(t) && t > 0 ? t : 0; // 0 = אוטומטי
  }
  // סקר מבוקר: המנחה קובע מראש אילו אחוזים יוצגו, ואם רוצה - איזו תשובה נכונה
  if (type === 'poll' && Array.isArray(q.shown)) {
    const shown = out.options.map((_, i) => (out.options[i].trim() ? Math.min(100, Math.max(0, Math.round(Number(q.shown[i]) || 0))) : 0));
    if (shown.some(v => v > 0)) out.shown = shown;
    const pc = Number.parseInt(q.pollCorrect, 10);
    out.pollCorrect = pc >= 0 && pc < out.options.length && out.options[pc].trim() ? pc : -1;
  }
  const note = str(q.note, 500).trim();
  if (note) out.note = note;
  if (q.ai === true) out.ai = true;
  return out;
}

// מוזיקה משלי: קישור https לקובץ (מהספרייה בענן) לכל מצב
const MUSIC_SLOTS = ['lobby', 'question', 'reveal', 'end'];
function cleanMusicFiles(m) {
  const out = {};
  if (m && typeof m === 'object') for (const k of MUSIC_SLOTS) { const u = String(m[k] || '').trim(); if (/^https:\/\/[^\s"'<>]{5,500}$/.test(u)) out[k] = u; }
  return out;
}
function cleanQuiz(quiz) {
  quiz = quiz && typeof quiz === 'object' ? quiz : {};
  const questions = (Array.isArray(quiz.questions) ? quiz.questions : []).slice(0, MAX_QUESTIONS).map(cleanQuestion);
  // מעבר אוטומטי: כמה שניות להציג את התשובה לפני השאלה הבאה (0 = ידני)
  const auto = Number.parseInt(quiz.autoAdvance, 10);
  const color = /^#[0-9a-f]{6}$/i.test(quiz.color || '') ? quiz.color : '';
  return {
    title: str(quiz.title, 100).trim() || 'חידון ללא שם',
    autoAdvance: auto >= 3 && auto <= 120 ? auto : 0,
    shuffle: quiz.shuffle === true,
    color,
    logo: cleanImage(quiz.logo),
    // שיטת ניקוד: speed = לפי מהירות, fixed = 1000 קבוע, first = רק הראשון שעונה נכון
    scoring: SCORING.includes(quiz.scoring) ? quiz.scoring : 'speed',
    streak: quiz.streak === true,            // בונוס על רצף תשובות נכונות
    elimination: quiz.elimination === true,  // מי שטועה נפסל
    teams: Math.min(MAX_TEAMS, Math.max(0, Number.parseInt(quiz.teams, 10) || 0)) >= 2 ? Math.min(MAX_TEAMS, Number.parseInt(quiz.teams, 10)) : 0,
    teamList: cleanTeamList(quiz.teamList, quiz.teamCustom),
    sounds: quiz.sounds === true,
    // מתי לחשוף את התשובה: time = רק כשהזמן נגמר (ברירת מחדל - אף אחד לא שומע את התשובה לפני שכולם סיימו)
    //                       all  = מיד כשכל המשתתפים ענו
    revealWhen: quiz.revealWhen === 'all' ? 'all' : 'time',
    // 10 המובילים קופצים אוטומטית כל X שאלות (0 = כבוי)
    topEvery: Math.min(50, Math.max(0, Number.parseInt(quiz.topEvery, 10) || 0)),
    // כמה מובילים להציג (3-10)
    topCount: Math.min(10, Math.max(3, Number.parseInt(quiz.topCount, 10) || 10)),
    rankBy: quiz.rankBy === 'score' ? 'score' : 'correct',
    showScore: quiz.showScore === true,
    musicFiles: cleanMusicFiles(quiz.musicFiles),
    // כמה שניות בין הופעת תשובה לתשובה (0 = כולן ביחד)
    optStagger: [0, 0.5, 1, 1.5, 2].includes(Number(quiz.optStagger)) ? Number(quiz.optStagger) : 1,
    // ערכת עיצוב למסכי המשחק ולטלפונים
    theme: THEMES.includes(quiz.theme) ? quiz.theme : 'modern',
    // מוזיקת רקע במסך המשחק
    music: ['off', 'pop', 'arcade', 'calm', 'epic'].includes(quiz.music) ? quiz.music : 'pop',
    // מנחה רובוט: מקריא, מגיב ומקדם את המשחק לבד (הוא מנהל את הקצב, לכן בלי מעבר אוטומטי של השרת)
    robot: quiz.robot === true,
    // קול: ai = קול טבעי (Gemini), browser = קול הדפדפן, off = רק בועה
    robotVoice: quiz.robotVoice === false || quiz.robotVoice === 'off' ? 'off' : quiz.robotVoice === 'browser' ? 'browser' : quiz.robotVoice === 'avatar' ? 'avatar' : 'ai',
    robotVoiceName: ['Achird', 'Puck', 'Sadachbia', 'Zubenelgenubi', 'Charon', 'Umbriel'].includes(quiz.robotVoiceName) ? quiz.robotVoiceName : 'Achird',
    robotPersona: ['friendly', 'funny', 'gameshow', 'calm', 'kids'].includes(quiz.robotPersona) ? quiz.robotPersona : 'friendly',
    robotAI: quiz.robotAI !== false,
    robotNotes: str(quiz.robotNotes, 300),
    // קוד קבוע למשחק (4 ספרות). ריק = קוד אקראי בכל משחק
    fixedCode: /^\d{4}$/.test(String(quiz.fixedCode || '')) ? String(quiz.fixedCode) : '',
    questions,
  };
}

// בדיקה שהפריט מוכן למשחק. מחזיר הודעת שגיאה או null
function questionProblem(q) {
  if (q.type === 'slide') return q.text.trim() || q.image || q.video ? null : 'שקופית ריקה (צריך כותרת, תמונה או סרטון)';
  if (!q.text.trim()) return 'חסר נוסח שאלה';
  if (q.type !== 'number' && q.options.filter(o => o.trim()).length < 2) return 'צריך לפחות 2 תשובות';
  if (q.type === 'number') return q.answerNum === null || q.answerNum === undefined ? 'חסרה התשובה הנכונה (מספר)' : null;
  if (q.type === 'quiz' && !q.options[q.correct].trim()) return 'התשובה שסומנה כנכונה ריקה';
  return null;
}

// מחזיר { questions, ... } מוכנות למשחק, או { error }
function gameQuestions(quiz) {
  const clean = cleanQuiz(quiz);
  let qs = clean.questions;
  if (!qs.length) return { error: 'אין שאלות בחידון' };
  for (let i = 0; i < qs.length; i++) {
    const p = questionProblem(qs[i]);
    if (p) return { error: (qs[i].type === 'slide' ? 'פריט ' : 'שאלה ') + (i + 1) + ': ' + p, index: i };
  }
  if (!qs.some(q => q.type !== 'slide')) return { error: 'אין בחידון אף שאלה או סקר' };
  // סקר מבוקר עם תשובה נכונה מתנהג כמו שאלה (ניקוד), אבל נשאר "סקר" בתצוגה ומציג את האחוזים שנקבעו
  qs = qs.map(q => (q.type === 'poll' && q.pollCorrect >= 0 ? { ...q, type: 'quiz', correct: q.pollCorrect, asPoll: true } : q));
  if (clean.shuffle) {
    // ערבוב סדר השאלות; שקופיות נשארות במקומן
    const slots = qs.map((q, i) => (q.type === 'slide' ? null : i)).filter(i => i !== null);
    const items = slots.map(i => qs[i]);
    for (let i = items.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [items[i], items[j]] = [items[j], items[i]]; }
    qs = qs.slice();
    slots.forEach((slot, k) => { qs[slot] = items[k]; });
  }
  const { color, logo, fixedCode, scoring, streak, elimination, teams, sounds, revealWhen, topEvery, topCount, rankBy, showScore, optStagger, musicFiles, theme, music, robot, robotVoice, robotVoiceName, robotPersona, robotAI, robotNotes } = clean;
  const autoAdvance = robot ? 0 : clean.autoAdvance;
  const tl = teamList(clean.teamList, teams);
  return { questions: qs, autoAdvance, color, logo, fixedCode, scoring, streak, elimination, teams, sounds, teamNames: tl.map(t => t.name), teamColors: tl.map(t => t.color), revealWhen, topEvery, topCount, rankBy, showScore, optStagger, musicFiles, theme, music, robot, robotVoice, robotVoiceName, robotPersona, robotAI, robotNotes };
}

module.exports = { MAX_OPTIONS, cleanQuiz, cleanQuestion, cleanImage, cleanVideo, gameQuestions, questionProblem, MAX_QUESTIONS, MAX_IMAGE_DATA, TYPES, TEAM_NAMES, TEAM_THEMES, TEAM_COLORS, MAX_TEAMS, teamList };
