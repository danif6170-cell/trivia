// אחסון: MongoDB (קבוע) או קובץ JSON מקומי. מבנה כללי של "אוספים" (collections):
//   users   - משתמשים
//   quizzes - חידונים (לכל חידון ownerId)
//   games   - היסטוריית משחקים ודוחות
//   media   - ספריית תמונות וסרטונים של כל משתמש
//   contacts - אנשי קשר (טלפון -> שם) של כל משתמש, להצגת שם המתקשר
//   lineUsers - משתמשי הקו הטלפוני האישי (מספרים, קוד סודי מוצפן, חיבור לאימייל)
//   meta    - הגדרות פנימיות
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { cleanQuiz } = require('./validate');

const COLLECTIONS = ['users', 'quizzes', 'games', 'media', 'contacts', 'meta', 'live', 'lineUsers'];
const newId = () => crypto.randomBytes(8).toString('hex');
const validId = id => typeof id === 'string' && /^[a-zA-Z0-9_-]{1,40}$/.test(id);

const SAMPLE = {
  title: 'חידון לדוגמה',
  questions: [
    { text: 'כמה ספרים יש בתנ"ך?', options: ['22', '24', '39', '18'], correct: 1, time: 20 },
    { text: 'מהי בירת ישראל?', options: ['תל אביב', 'חיפה', 'ירושלים', 'בני ברק'], correct: 2, time: 15 },
    { type: 'poll', text: 'איזה נושא תרצו בחידון הבא?', options: ['תנ"ך', 'חגים', 'גאוגרפיה', 'מדע'], time: 15 },
    { text: 'באיזה חודש חל ט"ו בשבט?', options: ['אדר', 'טבת', 'ניסן', 'שבט'], correct: 3, time: 15 },
  ],
};

// ---------- מימוש בסיס: קובץ ----------
function fileBackend(dir) {
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'db.json');
  const legacy = path.join(dir, 'quizzes.json');
  let data = {};
  try { data = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) {
    if (e.code !== 'ENOENT') {
      try { fs.copyFileSync(file, file + '.corrupt-' + Date.now()); } catch {}
      console.error('db.json פגום, נשמר עותק ומתחילים מחדש');
    } else if (fs.existsSync(legacy)) {
      // מעבר מהגרסה הקודמת (quizzes.json)
      try {
        const old = JSON.parse(fs.readFileSync(legacy, 'utf8'));
        data = { quizzes: old.quizzes || {}, meta: { seed: { id: 'seed', at: Date.now() } } };
      } catch {}
    }
  }
  for (const c of COLLECTIONS) if (!data[c] || typeof data[c] !== 'object') data[c] = {};
  let chain = Promise.resolve();
  const persist = () => (chain = chain.then(() => {
    const tmp = file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(data));
    fs.renameSync(tmp, file);
  }));
  const match = (doc, filter) => Object.entries(filter || {}).every(([k, v]) => doc[k] === v);
  return {
    mode: 'file',
    async get(c, id) { return validId(id) && data[c][id] ? structuredClone(data[c][id]) : null; },
    async find(c, filter = {}, { fields, sort = 'updatedAt', limit = 1000 } = {}) {
      let docs = Object.values(data[c]).filter(d => match(d, filter));
      docs.sort((a, b) => (b[sort] || 0) - (a[sort] || 0));
      docs = docs.slice(0, limit).map(d => {
        if (!fields) return structuredClone(d);
        const o = { id: d.id }; for (const f of fields) if (f in d) o[f] = structuredClone(d[f]); return o;
      });
      return docs;
    },
    async put(c, doc) { data[c][doc.id] = structuredClone(doc); await persist(); return doc; },
    async del(c, id) { if (!validId(id) || !data[c][id]) return false; delete data[c][id]; await persist(); return true; },
    async count(c, filter = {}) { return Object.values(data[c]).filter(d => match(d, filter)).length; },
  };
}

// ---------- מימוש בסיס: MongoDB ----------
// db: אובייקט Db של הדרייבר (או מימוש תואם לבדיקות)
function mongoBackend(db) {
  const col = c => db.collection(c);
  const toDoc = d => { if (!d) return null; const { _id, ...rest } = d; return { id: _id, ...rest }; };
  return {
    mode: 'mongo',
    async get(c, id) { return validId(id) ? toDoc(await col(c).findOne({ _id: id })) : null; },
    async find(c, filter = {}, { fields, sort = 'updatedAt', limit = 1000 } = {}) {
      const projection = fields ? Object.fromEntries(fields.map(f => [f, 1])) : undefined;
      const docs = await col(c).find(filter, projection ? { projection } : {}).sort({ [sort]: -1 }).limit(limit).toArray();
      return docs.map(toDoc);
    },
    async put(c, doc) { const { id, ...rest } = doc; await col(c).replaceOne({ _id: id }, rest, { upsert: true }); return doc; },
    async del(c, id) { if (!validId(id)) return false; return (await col(c).deleteOne({ _id: id })).deletedCount > 0; },
    async count(c, filter = {}) { return col(c).countDocuments(filter); },
  };
}

// ---------- שכבת הנתונים של האפליקציה ----------
function makeStore(base) {
  const s = {
    mode: base.mode,
    base,
    async init() {
      // חידונים ישנים בלי בעלים שייכים למנהל
      const orphans = await base.find('quizzes', {}, { fields: ['ownerId'] });
      for (const o of orphans) if (!o.ownerId) {
        const full = await base.get('quizzes', o.id);
        await base.put('quizzes', { ...full, ownerId: 'admin' });
      }
      if (!(await base.get('meta', 'seed'))) {
        await s.saveQuiz('admin', null, SAMPLE);
        await base.put('meta', { id: 'seed', at: Date.now() });
      }
    },
    // ---- חידונים ----
    async listQuizzes(ownerId) {
      const docs = await base.find('quizzes', { ownerId }, { fields: ['title', 'count', 'updatedAt'] });
      return docs.map(d => ({ id: d.id, title: d.title, count: d.count || 0, updatedAt: d.updatedAt }));
    },
    async getQuiz(id) { return base.get('quizzes', id); },
    async saveQuiz(ownerId, id, quiz) {
      if (id != null && !validId(id)) return null;
      id = id || newId();
      const q = cleanQuiz(quiz);
      const doc = { id, ownerId, ...q, count: q.questions.length, updatedAt: Date.now() };
      await base.put('quizzes', doc);
      return doc;
    },
    deleteQuiz: id => base.del('quizzes', id),
    // ---- משתמשים ----
    getUser: id => base.get('users', id),
    async findUserByEmail(email) { return (await base.find('users', { email: String(email).toLowerCase() }, { limit: 1 }))[0] || null; },
    putUser: u => base.put('users', u),
    listUsers: () => base.find('users', {}, { fields: ['email', 'name', 'role', 'disabled', 'pending', 'approvedAt', 'createdAt', 'updatedAt', 'lastLoginAt', 'lastSeenAt', 'loginCount', 'gameMode', 'aiAllowed'], sort: 'createdAt' }),
    // פעילות משתמש: כניסות (עם מכשיר) ומתי נראה לאחרונה. המנהל (בלי רשומת משתמש) נשמר ב-meta
    async getActivity(id) {
      if (id === 'admin') { const m = await base.get('meta', 'admin-activity'); return m || {}; }
      return (await base.get('users', id)) || null;
    },
    async touchUser(id, patch, login) {
      const isAdmin = id === 'admin';
      const doc = isAdmin ? ((await base.get('meta', 'admin-activity')) || { id: 'admin-activity' }) : await base.get('users', id);
      if (!doc) return;
      Object.assign(doc, patch);
      if (login) { doc.loginCount = (doc.loginCount || 0) + 1; doc.logins = [login, ...(doc.logins || [])].slice(0, 30); }
      await base.put(isAdmin ? 'meta' : 'users', doc);
    },
    // ---- היסטוריית משחקים ----
    saveGame: g => base.put('games', { id: newId(), ...g, updatedAt: Date.now() }),
    listGames: ownerId => base.find('games', { ownerId }, { fields: ['title', 'players', 'played', 'startedAt', 'updatedAt', 'winner'], limit: 200 }),
    getGame: id => base.get('games', id),
    deleteGame: id => base.del('games', id),
    // ---- מדיה ----
    addMedia: m => base.put('media', { id: newId(), ...m, updatedAt: Date.now() }),
    listMedia: ownerId => base.find('media', { ownerId }, { limit: 500 }),
    getMedia: id => base.get('media', id),
    deleteMedia: id => base.del('media', id),
    // ---- אנשי קשר ----
    async getContacts(ownerId) { const d = await base.get('contacts', ownerId); return d ? d.map : null; },
    putContacts: (ownerId, map) => base.put('contacts', { id: ownerId, map, updatedAt: Date.now() }),
    // ---- הגדרות פנימיות ----
    // משחקים פתוחים (כדי שעדכון או הפעלה מחדש של השרת לא ימחקו אותם)
    getLive: code => base.get('live', code),
    saveLive: doc => base.put('live', doc),
    deleteLive: code => base.del('live', code),
    listLive: () => base.find('live', {}, { limit: 500 }),
    getMeta: id => base.get('meta', id),
    putMeta: doc => base.put('meta', doc),
  };
  return s;
}

const fileStore = dir => makeStore(fileBackend(dir));
const mongoStore = db => makeStore(mongoBackend(db));

// בוחר אוטומטית. אם MongoDB מוגדר ולא מצליח להתחבר - עובר לקובץ ומסמן אזהרה
async function createStore({ mongoUri, dataDir, log = console }) {
  if (mongoUri) {
    try {
      const { MongoClient } = require('mongodb');
      const client = new MongoClient(mongoUri, { serverSelectionTimeoutMS: 10000 });
      await client.connect();
      const s = mongoStore(client.db(process.env.MONGODB_DB || 'trivia'));
      await s.init();
      log.log('שמירה: מחובר ל-MongoDB');
      return s;
    } catch (e) {
      log.error('לא הצלחתי להתחבר ל-MongoDB: ' + e.message);
      const s = fileStore(dataDir);
      await s.init();
      s.warning = 'החיבור למסד הנתונים נכשל. הנתונים נשמרים זמנית בלבד. בדוק את MONGODB_URI.';
      return s;
    }
  }
  const s = fileStore(dataDir);
  await s.init();
  if (process.env.RENDER) s.warning = 'לא הוגדר מסד נתונים (MONGODB_URI). בשרת החינמי הנתונים יימחקו כשהשרת יופעל מחדש.';
  log.log('שמירה: קובץ מקומי ב-' + dataDir);
  return s;
}

module.exports = { createStore, fileStore, mongoStore, validId, newId };
