// חשבונות משתמשים: הרשמה, כניסה, עוגייה חתומה
//
// - כל משתמש נרשם עם אימייל וסיסמה ורואה רק את החידונים, הקבצים והמשחקים שלו
// - מנהל מובנה: כניסה עם המשתמש "admin" והסיסמה מ-ADMIN_PASSWORD (רואה גם את רשימת המשתמשים)
// - ALLOW_SIGNUP=no סוגר הרשמה עצמית (רק המנהל יוצר משתמשים)
const crypto = require('crypto');
const { newId } = require('./store');

const COOKIE = 'trivia_session';
const MAX_FAILS = 10;
const verifyTries = {};
const WINDOW_MS = 15 * 60 * 1000;
const SESSION_DAYS = 30;
const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/;

function parseCookies(header) {
  const out = {};
  String(header || '').split(';').forEach(part => {
    const i = part.indexOf('=');
    if (i > 0) {
      const k = part.slice(0, i).trim();
      try { out[k] = decodeURIComponent(part.slice(i + 1).trim()); } catch { out[k] = ''; }
    }
  });
  return out;
}

function safeEqual(a, b) {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

function hashPassword(pw) {
  const salt = crypto.randomBytes(16).toString('hex');
  return salt + ':' + crypto.scryptSync(String(pw), salt, 64).toString('hex');
}
function checkPassword(pw, stored) {
  const [salt, hash] = String(stored || '').split(':');
  if (!salt || !hash) return false;
  const h = crypto.scryptSync(String(pw), salt, 64);
  const s = Buffer.from(hash, 'hex');
  return s.length === h.length && crypto.timingSafeEqual(h, s);
}

async function createAuth({ store, env = process.env }) {
  const adminPassword = env.ADMIN_PASSWORD || '';
  // הרשמה: סגורה כברירת מחדל. המנהל פותח אותה מהפאנל (חינם / בתשלום עם אישור ידני)
  const envBlocksSignup = /^(no|false|0)$/i.test(env.ALLOW_SIGNUP || '');
  const SIGNUP_MODES = ['closed', 'open', 'paid'];
  let signupCfg = { mode: env.SIGNUP_DEFAULT === 'open' ? 'open' : 'closed', price: '', payLink: '', note: '' };
  try { const m = await store.getMeta('signup'); if (m) signupCfg = { ...signupCfg, ...m }; delete signupCfg.id; } catch { /* ברירת מחדל */ }
  const signupMode = () => (envBlocksSignup ? 'closed' : signupCfg.mode);
  const payInfo = () => ({ price: signupCfg.price, payLink: signupCfg.payLink, note: signupCfg.note });
  // מפתח לחתימת העוגיות: מהגדרות, או מפתח אקראי שנשמר במסד (כדי שכניסות ישרדו הפעלה מחדש)
  let secret = env.SESSION_SECRET;
  if (!secret) {
    const m = await store.getMeta('secret');
    if (m && m.value) secret = m.value;
    else { secret = crypto.randomBytes(32).toString('hex'); await store.putMeta({ id: 'secret', value: secret }); }
  }
  const sign = v => crypto.createHmac('sha256', secret).update(v).digest('base64url');
  const fails = new Map();

  const ADMIN = { id: 'admin', email: 'admin', name: 'מנהל', role: 'admin' };

  function makeToken(user) {
    // הגרסה של הסיסמה בתוך הטוקן: החלפת סיסמה מבטלת כניסות ישנות
    const exp = Date.now() + SESSION_DAYS * 864e5;
    const ver = user.id === 'admin' ? crypto.createHash('sha256').update(adminPassword).digest('hex').slice(0, 8) : String(user.pwVersion || 0);
    const body = `${user.id}.${exp}.${ver}`;
    return body + '.' + sign(body);
  }

  async function userFromCookieHeader(header) {
    const t = parseCookies(header)[COOKIE];
    if (!t) return null;
    const parts = t.split('.');
    if (parts.length !== 4) return null;
    const [id, exp, ver, sig] = parts;
    if (!safeEqual(sig, sign(`${id}.${exp}.${ver}`)) || Number(exp) < Date.now()) return null;
    if (id === 'admin') {
      if (!adminPassword) return null;
      return ver === crypto.createHash('sha256').update(adminPassword).digest('hex').slice(0, 8) ? ADMIN : null;
    }
    const u = await store.getUser(id);
    if (!u || u.disabled || u.pending || String(u.pwVersion || 0) !== ver) return null;
    return { id: u.id, email: u.email, name: u.name, role: u.role || 'user', aiAllowed: !!u.aiAllowed };
  }

  function blocked(ip) {
    const f = fails.get(ip);
    if (!f) return false;
    if (Date.now() - f.since > WINDOW_MS) { fails.delete(ip); return false; }
    return f.n >= MAX_FAILS;
  }
  function fail(ip) { const f = fails.get(ip) || { n: 0, since: Date.now() }; f.n++; fails.set(ip, f); }

  function setCookie(req, res, user) {
    const secure = req.secure ? '; Secure' : '';
    res.setHeader('Set-Cookie', `${COOKIE}=${makeToken(user)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}${secure}`);
  }
  const pub = u => ({ id: u.id, email: u.email, name: u.name, role: u.role || 'user' });

  return {
    get allowSignup() { return signupMode() !== 'closed'; },
    signupInfo: () => ({ mode: signupMode(), ...(signupMode() === 'paid' ? payInfo() : {}) }),
    signupSettings: () => ({ ...signupCfg, envBlocked: envBlocksSignup }),
    async setSignupSettings(b) {
      const mode = SIGNUP_MODES.includes(b.mode) ? b.mode : signupCfg.mode;
      const link = String(b.payLink == null ? signupCfg.payLink : b.payLink).trim().slice(0, 500);
      if (link && !/^https:\/\//i.test(link)) throw Object.assign(new Error('קישור התשלום צריך להתחיל ב-https://'), { status: 400 });
      signupCfg = {
        mode, payLink: link,
        price: String(b.price == null ? signupCfg.price : b.price).trim().slice(0, 40),
        note: String(b.note == null ? signupCfg.note : b.note).trim().slice(0, 400),
      };
      await store.putMeta({ id: 'signup', ...signupCfg });
      return signupCfg;
    },
    userFromCookieHeader,
    // middleware: מוסיף req.user או מחזיר 401
    async required(req, res, next) {
      try { req.user = await userFromCookieHeader(req.headers.cookie); } catch { req.user = null; }
      if (req.user) return next();
      res.status(401).json({ error: 'נדרשת כניסה' });
    },
    adminOnly(req, res, next) {
      if (req.user && req.user.role === 'admin') return next();
      res.status(403).json({ error: 'למנהל בלבד' });
    },
    async login(req, res) {
      const ip = req.ip || 'x';
      if (blocked(ip)) return res.status(429).json({ error: 'יותר מדי ניסיונות. נסה שוב בעוד רבע שעה' });
      const email = String((req.body && req.body.email) || '').trim().toLowerCase();
      const pw = String((req.body && req.body.password) || '');
      let user = null;
      if (email === 'admin') {
        if (adminPassword && safeEqual(pw, adminPassword)) user = ADMIN;
      } else {
        const u = await store.findUserByEmail(email);
        if (u && !u.disabled && checkPassword(pw, u.passHash)) {
          if (u.pending) { fails.delete(ip); return res.status(403).json({ error: 'החשבון ממתין לאישור תשלום', pending: true, pay: payInfo() }); }
          user = u;
        }
      }
      if (!user) {
        fail(ip);
        return setTimeout(() => res.status(401).json({ error: 'אימייל או סיסמה שגויים' }), 400);
      }
      fails.delete(ip);
      setCookie(req, res, user);
      // רישום הכניסה: מתי ומאיזה מכשיר
      const now = Date.now();
      try { await store.touchUser(user.id, { lastLoginAt: now, lastSeenAt: now }, { at: now, ip: String(req.ip || '').slice(0, 60), agent: String(req.headers['user-agent'] || '').slice(0, 200) }); } catch { /* לא קריטי */ }
      res.json({ ok: true, user: pub(user) });
    },
    async signup(req, res) {
      const mode = signupMode();
      if (mode === 'closed') return res.status(403).json({ error: 'ההרשמה סגורה. פנה למנהל המערכת' });
      const ip = req.ip || 'x';
      if (blocked(ip)) return res.status(429).json({ error: 'יותר מדי ניסיונות. נסה שוב בעוד רבע שעה' });
      const email = String((req.body && req.body.email) || '').trim().toLowerCase();
      const name = String((req.body && req.body.name) || '').trim().slice(0, 60);
      const pw = String((req.body && req.body.password) || '');
      if (!EMAIL_RE.test(email) || email.length > 254) return res.status(400).json({ error: 'כתובת אימייל לא תקינה' });
      if (pw.length < 6) return res.status(400).json({ error: 'הסיסמה צריכה להיות לפחות 6 תווים' });
      if (!name) return res.status(400).json({ error: 'נא להזין שם' });
      if (await store.findUserByEmail(email)) { fail(ip); return res.status(409).json({ error: 'כבר קיים חשבון עם האימייל הזה' }); }
      const user = { id: newId(), email, name, role: 'user', passHash: hashPassword(pw), pwVersion: 1, createdAt: Date.now(), updatedAt: Date.now() };
      // הרשמה בתשלום: החשבון נוצר אבל ממתין לאישור המנהל אחרי התשלום
      if (mode === 'paid') user.pending = true;
      await store.putUser(user);
      if (user.pending) return res.json({ ok: true, pending: true, pay: payInfo() });
      setCookie(req, res, user);
      res.json({ ok: true, user: pub(user) });
    },
    logout(req, res) {
      res.setHeader('Set-Cookie', `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
      res.json({ ok: true });
    },
    // אימות סיסמה חוזר (פתיחת כלים מתקדמים) - עם הגבלת ניסיונות
    async verifyPassword(req, res) {
      const key = req.user.id, now = Date.now();
      const t = (verifyTries[key] = (verifyTries[key] || []).filter(x => now - x < 10 * 60 * 1000));
      if (t.length >= 5) return res.status(429).json({ error: 'יותר מדי ניסיונות, נסו שוב בעוד כמה דקות' });
      const pw = String((req.body && req.body.password) || '');
      let ok = false;
      if (req.user.id === 'admin') ok = !!adminPassword && safeEqual(pw, adminPassword);
      else { const u = await store.getUser(req.user.id); ok = !!(u && checkPassword(pw, u.passHash)); }
      if (!ok) { t.push(now); return res.status(400).json({ error: 'סיסמה שגויה' }); }
      verifyTries[key] = [];
      res.json({ ok: true });
    },
    async changePassword(req, res) {
      if (req.user.id === 'admin') return res.status(400).json({ error: 'את סיסמת המנהל משנים בהגדרות השרת (ADMIN_PASSWORD)' });
      const u = await store.getUser(req.user.id);
      const { oldPassword, newPassword } = req.body || {};
      if (!checkPassword(String(oldPassword || ''), u.passHash)) return res.status(400).json({ error: 'הסיסמה הנוכחית שגויה' });
      if (String(newPassword || '').length < 6) return res.status(400).json({ error: 'הסיסמה החדשה צריכה להיות לפחות 6 תווים' });
      u.passHash = hashPassword(newPassword); u.pwVersion = (u.pwVersion || 0) + 1; u.updatedAt = Date.now();
      await store.putUser(u);
      setCookie(req, res, u);
      res.json({ ok: true });
    },
    // ---- ניהול משתמשים (מנהל) ----
    async adminCreate(req, res) {
      const email = String((req.body && req.body.email) || '').trim().toLowerCase();
      const name = String((req.body && req.body.name) || '').trim().slice(0, 60) || email;
      const pw = String((req.body && req.body.password) || '');
      if (!EMAIL_RE.test(email)) return res.status(400).json({ error: 'כתובת אימייל לא תקינה' });
      if (pw.length < 6) return res.status(400).json({ error: 'הסיסמה צריכה להיות לפחות 6 תווים' });
      if (await store.findUserByEmail(email)) return res.status(409).json({ error: 'כבר קיים חשבון עם האימייל הזה' });
      const user = { id: newId(), email, name, role: 'user', passHash: hashPassword(pw), pwVersion: 1, createdAt: Date.now(), updatedAt: Date.now() };
      await store.putUser(user);
      res.json(pub(user));
    },
    async adminUpdate(req, res) {
      const u = await store.getUser(req.params.id);
      if (!u) return res.status(404).json({ error: 'המשתמש לא נמצא' });
      const b = req.body || {};
      if (typeof b.disabled === 'boolean') u.disabled = b.disabled;
      if (b.approve === true) { delete u.pending; u.approvedAt = Date.now(); }
      if (b.gameMode === 'one' || b.gameMode === 'always') u.gameMode = b.gameMode;
      if (typeof b.aiAllowed === 'boolean') u.aiAllowed = b.aiAllowed;   // הרשאה לשימוש ב-AI - רק המנהל נותן
      // ניתוק מכל המכשירים: הגרסה בטוקן משתנה וכל הכניסות הקיימות מתבטלות
      if (b.logout === true || b.disabled === true) u.pwVersion = (u.pwVersion || 0) + 1;
      if (b.password) {
        if (String(b.password).length < 6) return res.status(400).json({ error: 'הסיסמה צריכה להיות לפחות 6 תווים' });
        u.passHash = hashPassword(b.password); u.pwVersion = (u.pwVersion || 0) + 1;
      }
      u.updatedAt = Date.now();
      await store.putUser(u);
      res.json({ ok: true });
    },
  };
}

module.exports = { createAuth, parseCookies, hashPassword, checkPassword };
