const { text, speakable, stripQuoted, chunks, when } = require('../speech');
const { createMailbox, MailError } = require('../mailbox');

const KEYS = [1, 2, 3, 7, 9];
const say = (call, s) => call.id_list_message([text(s)], { prependToNextAction: true });
const tap = (call, s, allowed, extra = {}) => call.read([text(s)], 'tap', { max_digits: 1, digits_allowed: allowed, ...extra });
// השמעה שאפשר לקטוע בהקשה. מחזיר null אם לא הוקש כלום
async function play(call, s, sec = 1) {
  const v = await tap(call, s, KEYS, { sec_wait: sec, allow_empty: true, amount_attempts: 1 });
  return v === 'None' ? null : v;
}

// גוגל לפעמים איטי: במקום שהשיחה תיפול, משמיעים הודעת המתנה עד שיש תשובה
async function waitFor(call, promise, holdMs = 6000) {
  promise.catch(() => {});
  while (true) {
    let timer;
    const late = new Promise((r) => { timer = setTimeout(r, holdMs, late0); });
    const got = await Promise.race([promise, late]).finally(() => clearTimeout(timer));
    if (got !== late0) return got;
    await play(call, 'רק רגע');
  }
}
const late0 = Symbol('late');

function sender(from) {
  const m = String(from).match(/^\s*"?([^"<]*)"?\s*<([^>]+)>/);
  return speakable(m ? m[1].trim() || m[2] : from) || 'שולח לא ידוע';
}

async function listen(call, ask, unread) {
  const { items } = await waitFor(call, ask('list', { unread }));
  if (!items.length) return say(call, unread ? 'אין הודעות חדשות' : 'התיבה ריקה');
  let intro = unread ? `הודעות חדשות ${items.length} ` : '';
  let i = 0;
  while (true) {
    if (i >= items.length) return say(call, 'אין הודעות נוספות');
    const m = items[i];
    m.content ||= ask('read', { id: m.id });
    m.content.catch(() => { m.content = null; });
    const content = m.content;

    let key = await play(call, `${intro}הודעה ${i + 1} מאת ${sender(m.from)} נושא ${speakable(m.subject).slice(0, 200) || 'ללא נושא'} התקבלה ${when(m.date)}`);
    intro = '';
    if (!key) {
      const { body, files } = await waitFor(call, content);
      const parts = chunks(stripQuoted(body));
      if (!parts.length) parts.push('ההודעה ללא טקסט');
      if (files) parts.push(files === 1 ? 'מצורף קובץ אחד' : `מצורפים ${files} קבצים`);
      if (!m.marked) { m.marked = true; ask('markRead', { id: m.id }).catch(() => { m.marked = false; }); }
      for (const p of parts) { key = await play(call, p); if (key) break; }
    }
    key ||= await play(call, 'להודעה הבאה הקש 1 לקודמת 2 לשמיעה חוזרת 3 למחיקה 7 לחזרה לתפריט 9', 10);

    if (key === '2') i = Math.max(0, i - 1);
    else if (key === '3') continue;
    else if (key === '7') {
      const sure = await tap(call, 'להעברת ההודעה לאשפה הקש 1 לביטול הקש 2', [1, 2]);
      if (sure === '1') {
        await waitFor(call, ask('trash', { id: m.id }));
        items.splice(i, 1);
        say(call, 'ההודעה הועברה לאשפה');
      }
    } else if (key === '1') i++;
    else return; // 9 או בלי הקשה
  }
}

async function emailMenu(call, { user, fetchImpl }) {
  if (!user.mailbox) return say(call, 'תיבת האימייל שלך עדיין לא מחוברת');
  const ask = createMailbox(user.mailbox, { fetchImpl });
  try {
    while (true) {
      const c = await tap(call, 'אימיילים להודעות חדשות הקש 1 לכל ההודעות הקש 2 לתפריט הראשי הקש 9', [1, 2, 9]);
      if (c === '9') return;
      await listen(call, ask, c === '1');
    }
  } catch (e) {
    if (!(e instanceof MailError)) throw e;
    say(call, 'לא הצלחתי להתחבר לתיבת האימייל');
  }
}

module.exports = { emailMenu, sender, waitFor };
