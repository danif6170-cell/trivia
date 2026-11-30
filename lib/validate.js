// ניקוי ובדיקת נתוני חידונים
//
// סוגי פריטים בחידון:
//   quiz  - שאלה עם תשובה נכונה וניקוד
//   poll  - סקר: אין תשובה נכונה, מציגים את התפלגות ההצבעות
//   slide - שקופית: תמונה / סרטון / ברכה בין השאלות, בלי מענה
const MAX_QUESTIONS = 1000;
const MAX_IMAGE_DATA = 400 * 1024; // תמונה מוטמעת (כשאין ענן): עד כ-400KB אחרי כיווץ בדפדפן
const IMAGE_DATA_RE = /^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/;
const URL_RE = /^https:\/\/[^\s"'<>]+$/i;
const TYPES = ['quiz', 'poll', 'slide'];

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
function cleanQuestion(q) {
  q = q && typeof q === 'object' ? q : {};
  const type = TYPES.includes(q.type) ? q.type : 'quiz';
  const options = Array.isArray(q.options) ? q.options : [];
  const correct = Number.parseInt(q.correct, 10);
  const out = {
    type,
    text: str(q.text, 300),
    options: [0, 1, 2, 3].map(i => str(options[i], 120)),
    correct: correct >= 0 && correct <= 3 ? correct : 0,
    time: Math.min(300, Math.max(3, Number.parseInt(q.time, 10) || 20)),
    image: cleanImage(q.image),
    video: cleanVideo(q.video),
  };
  if (q.double === true && type === 'quiz') out.double = true;
  if (q.ai === true) out.ai = true;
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
    // קוד קבוע למשחק (4 ספרות). ריק = קוד אקראי בכל משחק
    fixedCode: /^\d{4}$/.test(String(quiz.fixedCode || '')) ? String(quiz.fixedCode) : '',
    questions,
  };
}

// בדיקה שהפריט מוכן למשחק. מחזיר הודעת שגיאה או null
function questionProblem(q) {
  if (q.type === 'slide') return q.text.trim() || q.image || q.video ? null : 'שקופית ריקה (צריך כותרת, תמונה או סרטון)';
  if (!q.text.trim()) return 'חסר נוסח שאלה';
  if (q.options.filter(o => o.trim()).length < 2) return 'צריך לפחות 2 תשובות';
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
  if (clean.shuffle) {
    // ערבוב סדר השאלות; שקופיות נשארות במקומן
    const slots = qs.map((q, i) => (q.type === 'slide' ? null : i)).filter(i => i !== null);
    const items = slots.map(i => qs[i]);
    for (let i = items.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [items[i], items[j]] = [items[j], items[i]]; }
    qs = qs.slice();
    slots.forEach((slot, k) => { qs[slot] = items[k]; });
  }
  return { questions: qs, autoAdvance: clean.autoAdvance, color: clean.color, logo: clean.logo, fixedCode: clean.fixedCode };
}

module.exports = { cleanQuiz, cleanQuestion, cleanImage, cleanVideo, gameQuestions, questionProblem, MAX_QUESTIONS, MAX_IMAGE_DATA, TYPES };
