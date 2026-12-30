// גישה לתיבה של משתמש דרך סקריפט שרץ בחשבון גוגל שלו. אין כאן סיסמאות של גוגל
const fs = require('fs');
const path = require('path');

const TEMPLATE = fs.readFileSync(path.join(__dirname, 'mailbox-script.gs'), 'utf8');
const scriptFor = (key) => TEMPLATE.replace('__KEY__', key);
const validUrl = (u) => /^https:\/\/script\.google\.com\/(a\/macros\/[\w.-]+|macros)\/s\/[\w-]{20,200}\/exec$/.test(String(u));

class MailError extends Error {}

function createMailbox({ url, key }, { fetchImpl = fetch, timeoutMs = 40_000 } = {}) {
  return async function ask(action, params = {}) {
    if (!validUrl(url)) throw new MailError('כתובת הסקריפט לא תקינה');
    let data;
    try {
      const res = await fetchImpl(url, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...params, key, action }), signal: AbortSignal.timeout(timeoutMs),
      });
      data = JSON.parse(await res.text());
    } catch {
      throw new MailError('הסקריפט לא ענה. כדאי לבדוק שהפריסה פתוחה לכולם ושההרשאות אושרו');
    }
    if (!data || !data.ok) throw new MailError(data?.error === 'key' ? 'המפתח שבסקריפט לא תואם' : 'הסקריפט החזיר שגיאה');
    return data;
  };
}

module.exports = { createMailbox, scriptFor, validUrl, MailError };
