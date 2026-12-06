// ייבוא שאלות מקובץ Excel / CSV
//
// עמודות (עם כותרות בכל סדר, או בלי כותרות לפי הסדר הזה):
//   שאלה | תשובה 1 | תשובה 2 | תשובה 3 | תשובה 4 | תשובה נכונה | זמן
// "תשובה נכונה" = מספר התשובה (1-4) או הטקסט שלה. "סקר" = אין תשובה נכונה.
// שאלה בלי תשובות ועם תשובה נכונה מספרית -> ניחוש מספר.
const ExcelJS = require('exceljs');
const { parseCsv } = require('./contacts');
const { cleanQuestion, MAX_QUESTIONS } = require('./validate');

const HEAD = {
  text: /^(שאלה|השאלה|נוסח|question)$/i,
  a1: /^(תשובה ?1|תשובה א|אפשרות ?1|answer ?1|a)$/i,
  a2: /^(תשובה ?2|תשובה ב|אפשרות ?2|answer ?2|b)$/i,
  a3: /^(תשובה ?3|תשובה ג|אפשרות ?3|answer ?3|c)$/i,
  a4: /^(תשובה ?4|תשובה ד|אפשרות ?4|answer ?4|d)$/i,
  correct: /^(נכונה|תשובה נכונה|התשובה הנכונה|correct|answer)$/i,
  time: /^(זמן|שניות|time|seconds)$/i,
};

function rowsToQuestions(rows) {
  rows = rows.filter(r => r.some(c => String(c || '').trim()));
  if (!rows.length) return [];
  const head = rows[0].map(c => String(c || '').trim());
  const col = {};
  head.forEach((h, i) => { for (const [k, re] of Object.entries(HEAD)) if (col[k] === undefined && re.test(h)) col[k] = i; });
  let start = 0;
  if (col.text !== undefined) start = 1;
  else Object.assign(col, { text: 0, a1: 1, a2: 2, a3: 3, a4: 4, correct: 5, time: 6 });
  const cell = (r, k) => (col[k] === undefined ? '' : String(r[col[k]] == null ? '' : r[col[k]]).trim());
  const out = [];
  for (const r of rows.slice(start)) {
    const text = cell(r, 'text');
    if (!text) continue;
    const options = ['a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7', 'a8'].map(k => cell(r, k));
    while (options.length > 4 && !options[options.length - 1]) options.pop();
    const c = cell(r, 'correct');
    const time = Number.parseInt(cell(r, 'time'), 10) || 20;
    let q;
    if (!options.some(Boolean) && c !== '' && Number.isFinite(Number(c))) {
      q = { type: 'number', text, answerNum: Number(c), time };
    } else if (/^(סקר|poll)$/i.test(c)) {
      q = { type: 'poll', text, options, time };
    } else {
      let correct = /^[1-8]$/.test(c) ? Number(c) - 1 : options.findIndex(o => o && o === c);
      if (correct < 0) correct = 0;
      const tf = options.filter(Boolean).length === 2 && options.includes('נכון') && options.includes('לא נכון');
      q = tf ? { type: 'tf', text, correct: options[correct] === 'לא נכון' ? 1 : 0, time } : { type: 'quiz', text, options, correct, time };
    }
    // שאלה רגילה או סקר צריכים לפחות 2 תשובות - אחרת זו שורה לא שמישה
    if ((q.type === 'quiz' || q.type === 'poll') && q.options.filter(Boolean).length < 2) continue;
    out.push(cleanQuestion(q));
    if (out.length >= MAX_QUESTIONS) break;
  }
  return out;
}

async function parseQuestionsFile(buffer, fileName) {
  const name = String(fileName || '').toLowerCase();
  let rows;
  if (name.endsWith('.csv') || name.endsWith('.txt')) rows = parseCsv(buffer.toString('utf8'));
  else if (name.endsWith('.xls')) throw new Error('קובץ Excel ישן (xls). פתח אותו ב-Excel ושמור בשם כ-xlsx, ונסה שוב');
  else {
    const wb = new ExcelJS.Workbook();
    try { await wb.xlsx.load(buffer); } catch { throw new Error('לא הצלחתי לקרוא את הקובץ. צריך קובץ Excel (xlsx) או CSV'); }
    const ws = wb.worksheets[0];
    rows = [];
    if (ws) ws.eachRow({ includeEmpty: false }, r => {
      const cells = [];
      for (let i = 1; i <= Math.min(r.cellCount, 12); i++) cells.push(r.getCell(i).text);
      rows.push(cells);
    });
  }
  const qs = rowsToQuestions(rows);
  if (!qs.length) throw new Error('לא נמצאו שאלות בקובץ. צריכה להיות עמודה "שאלה" ועמודות לתשובות');
  return qs;
}

module.exports = { parseQuestionsFile, rowsToQuestions };
