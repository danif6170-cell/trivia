const { randomBytes, createHash } = require('node:crypto');
const { hashPassword, checkPassword } = require('../auth');
const { normalizePhone } = require('./auth');

const COL = 'lineUsers';
const TOKEN_TTL = 7 * 24 * 60 * 60 * 1000;
const sha = (s) => createHash('sha256').update(String(s)).digest('hex');
const validPin = (p) => /^\d{4,8}$/.test(String(p));

class UserError extends Error {}

function parsePhones(value) {
  const raw = (Array.isArray(value) ? value : String(value ?? '').split(/[,\n]/)).map((p) => String(p).trim()).filter(Boolean);
  const phones = [...new Set(raw.map(normalizePhone))];
  if (!phones.length) throw new UserError('צריך לפחות מספר טלפון אחד');
  if (phones.length > 20 || phones.some((p) => !/^0\d{8,9}$/.test(p))) throw new UserError('אחד ממספרי הטלפון לא תקין');
  return phones;
}

function createLineUsers(store) {
  const db = store.base;
  const all = () => db.find(COL);
  const save = (u) => db.put(COL, { ...u, updatedAt: Date.now() });
  const byPhone = async (phone) => (await all()).find((u) => u.phones.includes(normalizePhone(phone))) || null;

  async function checkFree(phones, exceptId) {
    for (const u of await all()) {
      const hit = u.id !== exceptId && u.phones.find((p) => phones.includes(p));
      if (hit) throw new UserError(`המספר ${hit} כבר שייך אל ${u.name}`);
    }
  }
  function newToken(u) {
    const token = randomBytes(24).toString('base64url');
    u.setupHash = sha(token); u.setupUntil = Date.now() + TOKEN_TTL;
    return token;
  }

  return {
    all, byPhone, get: (id) => db.get(COL, id),
    checkPin: (u, pin) => !!u.pinHash && checkPassword(String(pin), u.pinHash),
    async upsert(id, { name, phones }) {
      const clean = String(name ?? '').trim().slice(0, 40);
      if (!clean) throw new UserError('צריך שם');
      const list = parsePhones(phones);
      const old = id ? await db.get(COL, id) : null;
      if (id && !old) throw new UserError('המשתמש לא נמצא');
      await checkFree(list, id);
      const u = { ...(old || { id: randomBytes(8).toString('hex'), createdAt: Date.now() }), name: clean, phones: list };
      const token = old ? null : newToken(u);
      await save(u);
      return { user: u, token };
    },
    async renewToken(id) {
      const u = await db.get(COL, id);
      if (!u) throw new UserError('המשתמש לא נמצא');
      const token = newToken(u);
      await save(u);
      return token;
    },
    remove: (id) => db.del(COL, id),
    // מי שמחזיק בקישור האישי מגדיר לעצמו קוד ותיבה
    async byToken(token) {
      const h = sha(token || '');
      const u = (await all()).find((x) => x.setupHash === h && x.setupUntil > Date.now());
      if (!u) throw new UserError('הקישור לא תקף. צריך לבקש קישור חדש');
      if (!u.pendingKey) { u.pendingKey = randomBytes(24).toString('hex'); await save(u); }
      return u;
    },
    async completeSetup(u, { pin, url, email }) {
      if (!validPin(pin)) throw new UserError('הקוד הסודי צריך להיות 4 עד 8 ספרות');
      const { setupHash, setupUntil, pendingKey, ...rest } = u;
      await save({ ...rest, pinHash: hashPassword(String(pin)), mailbox: { url, key: pendingKey, email } });
    },
    // פעם אחת: המספרים והקוד שהוגדרו בשרת הופכים למשתמש הראשון
    async seed(env) {
      if (await db.get('meta', 'lineSeed') || !validPin(env.LINE_PIN) || !env.LINE_PHONES) return;
      if (!(await all()).length) {
        await save({ id: 'owner', name: 'בעל הקו', phones: parsePhones(env.LINE_PHONES), pinHash: hashPassword(env.LINE_PIN), createdAt: Date.now() });
      }
      await db.put('meta', { id: 'lineSeed', at: Date.now() });
    },
  };
}

module.exports = { createLineUsers, UserError, validPin };
