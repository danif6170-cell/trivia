// הכנת טקסט להקראה בימות: מסירים תווים ששוברים את הפקודה, קישורים וציטוטים של הודעות קודמות
const text = (data) => ({ type: 'text', data });

function speakable(s) {
  return String(s ?? '')
    .replace(/https?:\/\/\S+|www\.\S+/gi, ' קישור ')
    .replace(/([\w+-]+(?:\.[\w+-]+)*)@([\w-]+(?:\.[\w-]+)+)/g, (_m, a, b) => `${a} שטרודל ${b}`.replace(/\./g, ' נקודה '))
    .replace(/(\d)[.](\d)/g, '$1 נקודה $2')
    .replace(/["'`׳״’”“‘]/g, '')
    .replace(/[^\p{L}\p{N}\p{M}\s]/gu, ' ')
    .replace(/\s+/g, ' ').trim();
}

function stripQuoted(body) {
  const lines = String(body ?? '').replace(/\r/g, '').split('\n');
  const cut = lines.findIndex((l, i) => {
    const two = `${l} ${lines[i + 1] ?? ''}`.trim();
    return /^(On\b.{5,200}\bwrote:|בתאריך\b.{5,200}(כתב|כתבה|מאת).{0,150}:|‫?בתאריך .{5,300}:)/.test(two)
      || /^-{2,}\s*(Original Message|Forwarded message|הודעה מקורית)/i.test(l.trim());
  });
  const kept = (cut > 0 ? lines.slice(0, cut) : lines).filter((l) => !/^\s*>/.test(l));
  return kept.join('\n').trim();
}

// חלוקה לקטעים קצרים, כדי שאפשר יהיה להקיש באמצע וכדי שהקראה ארוכה לא תיתקע
function chunks(s, size = 350, max = 25) {
  const words = speakable(s).split(' ').filter(Boolean);
  const out = [];
  let cur = '';
  for (const w0 of words) {
    const w = w0.slice(0, size);
    if (cur && cur.length + w.length + 1 > size) { out.push(cur); cur = ''; }
    cur += (cur ? ' ' : '') + w;
  }
  if (cur) out.push(cur);
  return out.length > max ? [...out.slice(0, max), 'ההודעה ארוכה וקוצרה'] : out;
}

function when(ms, now = Date.now()) {
  const f = (d, o) => new Intl.DateTimeFormat('he-IL', { timeZone: 'Asia/Jerusalem', ...o }).format(d);
  const day = (d) => f(d, { year: 'numeric', month: 'numeric', day: 'numeric' });
  const time = f(ms, { hour: '2-digit', minute: '2-digit', hour12: false }).split(':').map(Number);
  const at = `בשעה ${time[0]}${time[1] ? ` ו ${time[1]} דקות` : ''}`;
  if (day(ms) === day(now)) return `היום ${at}`;
  if (day(ms) === day(now - 86_400_000)) return `אתמול ${at}`;
  return `${f(ms, { day: 'numeric', month: 'long' })} ${at}`;
}

module.exports = { text, speakable, stripQuoted, chunks, when };
