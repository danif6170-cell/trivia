'use strict';
// המנחה הרובוט: קול טבעי (Gemini TTS) ומשפטים שה-AI כותב לפי מה שקורה במשחק, כולל מצב רוח (מתח, הומור, התלהבות...)
const crypto = require('node:crypto');

const VOICES = ['Achird', 'Puck', 'Sadachbia', 'Zubenelgenubi', 'Charon', 'Umbriel']; // קולות גבריים
const MOODS = ['warm', 'fun', 'tension', 'excited', 'calm', 'celebrate'];
const MOOD_STYLE = {
  warm: 'warmly and kindly, with a friendly smile',
  fun: 'playfully, with light humor and a chuckle in the voice',
  tension: 'with dramatic game-show suspense, slower, building tension',
  excited: 'excitedly, with high energy like a game-show host',
  calm: 'calmly and pleasantly',
  celebrate: 'joyfully and festively, celebrating',
};
const PERSONAS = {
  friendly: 'מנחה חם, ידידותי ומחייך, שמדבר לקהל כמו לחברים טובים',
  funny: 'מנחה שנון ומצחיק, עם בדיחות קלות והומור עדין (אף פעם לא על חשבון משתתף)',
  gameshow: 'מנחה שעשועונים נלהב ודרמטי, שבונה מתח ומלהיב את הקהל',
  calm: 'מנחה רגוע, מכובד ונעים, מדויק וקצר',
  kids: 'מנחה לילדים: שמח, פשוט, מעודד ומפרגן מאוד',
};
// 3.1 מהיר בערך פי 3 (נמדד: 5 שניות למשפט במקום 14), 2.5 גיבוי
const TTS_MODELS = ['gemini-3.1-flash-tts-preview', 'gemini-2.5-flash-preview-tts'];
const TTS_ALL = ['gemini-2.5-flash-preview-tts', 'gemini-2.5-flash-lite-preview-tts', 'gemini-3.1-flash-tts-preview', 'gemini-2.5-pro-preview-tts'];
const LINE_MODELS = ['gemini-flash-latest', 'gemini-2.5-flash', 'gemini-flash-lite-latest'];

// PCM 16 ביט מונו -> WAV
function wav(pcm, rate = 24000) {
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + pcm.length, 4); h.write('WAVE', 8); h.write('fmt ', 12);
  h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(rate, 24);
  h.writeUInt32LE(rate * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([h, pcm]);
}

function createHostAI({ env = process.env, fetchImpl = fetch, log = console } = {}) {
  const key = env.GEMINI_API_KEY;
  const base = (env.GEMINI_BASE_URL || 'https://generativelanguage.googleapis.com').replace(/\/$/, '');
  const cache = new Map(); // קול שכבר נוצר (טקסט+מצב+קול) - חוזר מיד
  const pending = new Map();
  let busy = 0;

  async function call(model, body, ms) {
    const ac = new AbortController(); const t = setTimeout(() => ac.abort(), ms);
    try {
      const r = await fetchImpl(`${base}/v1beta/models/${model}:generateContent`, {
        method: 'POST', signal: ac.signal,
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
        body: JSON.stringify(body),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) { const e = new Error((j.error && j.error.message) || 'HTTP ' + r.status); e.status = r.status; throw e; }
      return j;
    } finally { clearTimeout(t); }
  }

  // ----- קול -----
  async function tts({ text, mood, voice, model: only }) {
    if (!key) { const e = new Error('קול טבעי דורש GEMINI_API_KEY'); e.status = 503; throw e; }
    text = String(text || '').replace(/\s+/g, ' ').trim().slice(0, 500);
    if (!text) { const e = new Error('אין טקסט'); e.status = 400; throw e; }
    mood = MOODS.includes(mood) ? mood : 'warm';
    voice = VOICES.includes(voice) ? voice : 'Achird';
    only = TTS_ALL.includes(only) ? only : null;
    const id = crypto.createHash('sha1').update((only || '') + voice + '|' + mood + '|' + text).digest('hex');
    if (cache.has(id)) { const v = cache.get(id); cache.delete(id); cache.set(id, v); return v; }
    if (pending.has(id)) return pending.get(id);
    const job = (async () => {
      while (busy >= 6) await new Promise(r => setTimeout(r, 120));
      busy++;
      try {
        let last;
        for (const model of (only ? [only] : env.TTS_MODEL ? env.TTS_MODEL.split(',') : TTS_MODELS)) {
          try {
            const j = await call(model, {
              contents: [{ parts: [{ text: `Say in Hebrew, ${MOOD_STYLE[mood]}, as a friendly human trivia host (natural, not robotic):\n${text}` }] }],
              generationConfig: { responseModalities: ['AUDIO'], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } } } },
            }, 25000);
            const part = (((j.candidates || [])[0] || {}).content || {}).parts || [];
            const data = part.find(p => p.inlineData && p.inlineData.data);
            if (!data) throw new Error('no audio');
            const rate = Number((/rate=(\d+)/.exec(data.inlineData.mimeType || '') || [])[1]) || 24000;
            const out = wav(Buffer.from(data.inlineData.data, 'base64'), rate);
            cache.set(id, out);
            while (cache.size > 400) cache.delete(cache.keys().next().value);
            return out;
          } catch (e) { last = e; if (e.status === 401 || e.status === 403) break; }
        }
        log.error('tts failed: ' + (last && last.message));
        const e = new Error('יצירת הקול נכשלה'); e.status = 502; throw e;
      } finally { busy--; }
    })().finally(() => pending.delete(id));
    pending.set(id, job);
    return job;
  }

  // ----- משפט של המנחה + מצב רוח -----
  async function line({ event, facts, persona, notes }) {
    if (!key) { const e = new Error('AI לא מוגדר'); e.status = 503; throw e; }
    const who = PERSONAS[persona] || PERSONAS.friendly;
    const extra = String(notes || '').slice(0, 300).trim();
    const prompt = [
      'אתה המנחה של חידון טריוויה שמוקרן על מסך לקהל. ' + who + '.',
      'כתוב את מה שתגיד עכשיו בקול: משפט אחד או שניים קצרים, עד 28 מילים, בעברית טבעית ומדוברת של אדם (לא של רובוט). תגוון ואל תחזור על נוסחאות.',
      'השתמש רק בעובדות שבנתונים. אל תמציא שמות, מספרים או תשובות. שפה נקייה ומכובדת, בלי לעג למשתתפים.',
      'בחר מצב רוח שמתאים לרגע: warm (חם), fun (הומור), tension (מתח), excited (התלהבות), calm (רגוע), celebrate (חגיגה).',
      'דוגמאות: שאלה שרק מעטים צדקו בה = tension או הזדהות; כמעט כולם צדקו = fun או התלהבות; שאלה אחרונה = tension; מנצחים = celebrate.',
      extra ? 'הנחיות של מארגן המשחק (לסגנון בלבד): ' + extra : '',
      'החזר JSON בלבד: {"text": "...", "mood": "..."}',
      'האירוע: ' + event,
      'הנתונים: ' + JSON.stringify(facts || {}).slice(0, 2500),
    ].filter(Boolean).join('\n');
    let last;
    for (const model of LINE_MODELS) {
      try {
        const body = { contents: [{ parts: [{ text: prompt }] }], generationConfig: { responseMimeType: 'application/json', temperature: 1.0, maxOutputTokens: 300 } };
        if (!/lite/.test(model)) body.generationConfig.thinkingConfig = { thinkingBudget: 0 };
        const j = await call(model, body, 7000);
        const txt = ((((j.candidates || [])[0] || {}).content || {}).parts || []).map(p => p.text || '').join('');
        const o = JSON.parse(txt.replace(/^```(json)?|```$/g, '').trim());
        const text = String(o.text || '').replace(/\s+/g, ' ').trim().slice(0, 300);
        if (!text) throw new Error('empty');
        return { text, mood: MOODS.includes(o.mood) ? o.mood : 'warm' };
      } catch (e) { last = e; }
    }
    const e = new Error('ה-AI לא החזיר משפט: ' + (last && last.message)); e.status = 502; throw e;
  }

  // תגובות מוכנות מראש לשאלה (נכתבות בזמן שהשאלה רצה): לכל תוצאה אפשרית
  async function prepare({ question, answer, type, number, count, persona, notes }) {
    if (!key) { const e = new Error('AI לא מוגדר'); e.status = 503; throw e; }
    const who = PERSONAS[persona] || PERSONAS.friendly;
    const extra = String(notes || '').slice(0, 300).trim();
    const prompt = [
      'אתה המנחה של חידון טריוויה שמוקרן לקהל. ' + who + '.',
      'כתוב מראש תגובות קצרות שתגיד מיד אחרי שתחשוף את התשובה הנכונה לשאלה הזו, אחת לכל מצב. כל תגובה: משפט אחד או שניים, עד 18 מילים, עברית מדוברת טבעית. אל תחזור על התשובה, אל תזכיר שמות או מספרים.',
      'המצבים: great = כמעט כולם צדקו, good = חלק צדקו, hard = מעטים צדקו, none = אף אחד לא צדק.',
      'לכל תגובה בחר מצב רוח: warm, fun, tension, excited, calm, celebrate. תגוון בין התגובות. שפה נקייה, בלי לעג.',
      extra ? 'הנחיות של מארגן המשחק (לסגנון בלבד): ' + extra : '',
      'החזר JSON בלבד: {"great":{"text":"","mood":""},"good":{...},"hard":{...},"none":{...}}',
      'השאלה (' + number + ' מתוך ' + count + (number === count ? ', האחרונה' : '') + '): ' + String(question || '').slice(0, 400),
      'התשובה הנכונה: ' + String(answer || '').slice(0, 200),
    ].filter(Boolean).join('\n');
    let last;
    for (const model of LINE_MODELS) {
      try {
        const body = { contents: [{ parts: [{ text: prompt }] }], generationConfig: { responseMimeType: 'application/json', temperature: 1.0, maxOutputTokens: 600 } };
        if (!/lite/.test(model)) body.generationConfig.thinkingConfig = { thinkingBudget: 0 };
        const j = await call(model, body, 9000);
        const txt = ((((j.candidates || [])[0] || {}).content || {}).parts || []).map(p => p.text || '').join('');
        const o = JSON.parse(txt.replace(/^```(json)?|```$/g, '').trim());
        const out = {};
        for (const k of ['great', 'good', 'hard', 'none']) {
          const v = o[k] || {};
          const text = String(v.text || '').replace(/\s+/g, ' ').trim().slice(0, 200);
          if (text) out[k] = { text, mood: MOODS.includes(v.mood) ? v.mood : 'warm' };
        }
        if (!Object.keys(out).length) throw new Error('empty');
        return out;
      } catch (e) { last = e; }
    }
    const e = new Error('ה-AI לא החזיר תגובות: ' + (last && last.message)); e.status = 502; throw e;
  }

  return { tts, line, prepare, enabled: !!key };
}

module.exports = { createHostAI, VOICES, MOODS, PERSONAS, wav };
