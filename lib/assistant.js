// עוזר צ'אט באתר (בינה מלאכותית עם שם): עונה על שאלות על המערכת ויוצר שאלות לחידון בשיחה
'use strict';
const { parseQuestions } = require('./ai');

const MODELS = ['gemini-flash-latest', 'gemini-2.5-flash', 'gemini-flash-lite-latest', 'gemini-2.5-flash-lite'];
const MAX_TURNS = 24;

const SCHEMA = {
  type: 'OBJECT',
  properties: {
    reply: { type: 'STRING' },
    questions: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: { question: { type: 'STRING' }, options: { type: 'ARRAY', items: { type: 'STRING' } }, correct_index: { type: 'INTEGER' } },
        required: ['question', 'options', 'correct_index'],
      },
    },
    chips: { type: 'ARRAY', items: { type: 'STRING' } },
  },
  required: ['reply'],
};

function system(name, ctx) {
  return `שמך ${name}. אתה עוזר בינה מלאכותית (לא בן אדם) באתר "טריוויה" - פלטפורמה למשחקי טריוויה וקליקרים באירועים.
אם שואלים אם אתה בן אדם - אמור בפשטות שאתה עוזר AI בשם ${name}.
סגנון: עברית, חם, קליל ומכובד, תשובות קצרות (עד 4 משפטים), אימוג'י אחד מדי פעם. פונה למשתמש בשמו אם ידוע: ${ctx.userName || 'לא ידוע'}.
תוכן: נקי ומכובד, מתאים לקהל שומר תורה ומצוות. לא עוסקים בתרבות פופולרית חילונית, ספורט, ידוענים, דתות אחרות או נושאים לא צנועים - מציעים בנימוס נושא אחר. לא פוסקים הלכה למעשה.

מה אתה עושה:
1. יוצר שאלות לחידון. אם חסר מידע חשוב (נושא, גילאים/רמה, כמה שאלות) - שאל קודם בקצרה, בהודעה אחת. כשיש מספיק מידע - צור.
   כל שאלה: 4 תשובות קצרות ושונות, תשובה נכונה אחת חד-משמעית, correct_index הוא 0-3. כתוב רק עובדות שאתה בטוח בהן לחלוטין.
   עד 25 שאלות בתשובה אחת (אם ביקשו יותר - צור 25 והצע עוד). השאלות נכנסות לשדה questions, וב-reply כתוב משפט קצר כמו "הכנתי לך 10 שאלות! סמן את מה שמתאים ולחץ הוספה".
2. עוזר להשתמש במערכת. עובדות על המערכת:
   - יוצרים חידון ב"החידונים שלי", מוסיפים שאלות (שאלה רגילה, נכון/לא נכון, ניחוש מספר, סקר, שקופית), ולוחצים "פתיחת משחק".
   - המשתתפים נכנסים מהטלפון לכתובת האתר /play עם קוד המשחק שמוצג על המסך (או סורקים את ה-QR).
   - אפשר לענות גם מטלפון כשר בקו של ימות המשיח 077-9710407: מקישים את קוד המשחק ועונים במקשים.
   - הגדרות החידון: שיטת ניקוד, משחק קבוצות (עד 12 קבוצות בצבעים), משחק הדחה, מתי לחשוף תשובה, הצגת מובילים כל כמה שאלות, ערכות עיצוב, מוזיקת רקע, רובוט מנחה עם קול, הצגת תשובות אחת אחרי השנייה, להציג נקודות או רק מי ענה ראשון.
   - בזמן המשחק: כפתור "👥 משתתפים" לניהול (הוספה, הסרה, תשובה במקום משתתף), סיום משחק בכל שלב, הפסקה, הגרלה.
   - "✨ יצירת שאלות ב-AI" יוצר הרבה שאלות בבת אחת; "📥 ייבוא שאלות מ-Excel" מייבא מקובץ.
   - דוחות ותוצאות: ב"היסטוריית משחקים".
   אם אינך יודע משהו על המערכת - אמור שאינך בטוח, אל תמציא.
3. chips: עד 3 תשובות מהירות קצרות שהמשתמש עשוי לרצות ללחוץ (למשל "עוד 10 שאלות", "יותר קשה"). אפשר להשאיר ריק.

המצב עכשיו: החידון הפתוח "${ctx.quizTitle || 'ללא שם'}" עם ${ctx.questionCount || 0} שאלות.`;
}

function createAssistant({ env = process.env, fetchImpl = fetch, log = console } = {}) {
  const dead = new Set();
  async function chat({ messages, name, userName, quizTitle, questionCount }) {
    if (!env.GEMINI_API_KEY) { const e = new Error('העוזר עוד לא מחובר (חסר מפתח Gemini)'); e.status = 503; throw e; }
    const turns = (Array.isArray(messages) ? messages : []).slice(-MAX_TURNS)
      .map(m => ({ role: m && m.role === 'bot' ? 'model' : 'user', text: String((m && m.text) || '').slice(0, 2000) }))
      .filter(m => m.text.trim());
    if (!turns.length || turns[turns.length - 1].role !== 'user') { const e = new Error('אין הודעה'); e.status = 400; throw e; }
    // Gemini צריך שהשיחה תתחיל במשתמש
    while (turns.length && turns[0].role !== 'user') turns.shift();
    const base = (env.GEMINI_BASE_URL || 'https://generativelanguage.googleapis.com').replace(/\/$/, '');
    const body = {
      systemInstruction: { parts: [{ text: system(name, { userName, quizTitle, questionCount }) }] },
      contents: turns.map(t => ({ role: t.role, parts: [{ text: t.text }] })),
      generationConfig: { responseMimeType: 'application/json', responseSchema: SCHEMA, temperature: 0.7, thinkingConfig: { thinkingBudget: 0 } },
    };
    let lastErr = null;
    for (const model of MODELS) {
      if (dead.has(model)) continue;
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 60000);
      try {
        const res = await fetchImpl(`${base}/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
          method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': env.GEMINI_API_KEY }, body: JSON.stringify(body), signal: ctrl.signal,
        });
        const json = await res.json().catch(() => null);
        if (!res.ok) {
          lastErr = res.status;
          log.error && log.error('assistant ' + model + ' -> ' + res.status + ' ' + JSON.stringify((json && json.error) || '').slice(0, 200));
          if (res.status === 404) dead.add(model);
          continue;
        }
        const parts = json && json.candidates && json.candidates[0] && json.candidates[0].content && json.candidates[0].content.parts;
        const text = Array.isArray(parts) ? parts.filter(p => !p.thought).map(p => p.text || '').join('') : '';
        let out;
        try { out = JSON.parse(text); } catch { lastErr = 'parse'; continue; }
        const reply = String(out.reply || '').trim().slice(0, 3000);
        let questions = [];
        if (Array.isArray(out.questions) && out.questions.length) {
          try { questions = parseQuestions(JSON.stringify(out.questions.slice(0, 30))); } catch { questions = []; }
        }
        const chips = (Array.isArray(out.chips) ? out.chips : []).map(c => String(c).trim().slice(0, 40)).filter(Boolean).slice(0, 3);
        if (!reply && !questions.length) { lastErr = 'empty'; continue; }
        return { reply: reply || 'הנה מה שהכנתי:', questions, chips };
      } catch (e) {
        lastErr = e.name === 'AbortError' ? 'timeout' : 'network';
      } finally { clearTimeout(timer); }
    }
    const e = new Error(lastErr === 429 ? 'יש עומס כרגע, נסה שוב בעוד דקה' : 'לא הצלחתי לענות כרגע, נסה שוב');
    e.status = 502;
    throw e;
  }
  return { chat };
}

module.exports = { createAssistant, system };
