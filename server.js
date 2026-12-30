// שרת משחק הטריוויה
const express = require('express');
const http = require('http');
const path = require('path');
const QRCode = require('qrcode');
const { Server } = require('socket.io');
const { createStore } = require('./lib/store');
const { createAuth } = require('./lib/auth');
const { generateQuestions, assistQuestion, AIError } = require('./lib/ai');
const { createHostAI } = require('./lib/hostai');
const { createAssistant } = require('./lib/assistant');
const { parseQuestionsFile } = require('./lib/import');
const { attachGame } = require('./lib/game');
const { TEAM_THEMES, MAX_TEAMS } = require('./lib/validate');
const { attachPhone } = require('./lib/phone');
const { attachLine } = require('./lib/line');
const { attachMedia } = require('./lib/media');
const { attachContacts } = require('./lib/contacts');

async function createApp(env = process.env, { store: givenStore, fetchImpl, log = console } = {}) {
  const store = givenStore || await createStore({
    mongoUri: env.MONGODB_URI, dataDir: env.DATA_DIR || path.join(__dirname, 'data'), log,
  });
  const auth = await createAuth({ store, env });

  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    next();
  });
  app.use(express.json({ limit: '15mb' }));

  const server = http.createServer(app);
  const io = new Server(server, { maxHttpBufferSize: 1e6, pingInterval: 10000, pingTimeout: 8000 });
  const game = attachGame(io, { store, getUser: h => auth.userFromCookieHeader(h), log });

  // ---------- חיבור טלפוני (ימות המשיח) - לפני ה-API המוגן בסיסמה ----------
  app.use(['/api/yemot', '/yemot'], express.urlencoded({ extended: false, limit: '100kb' }));
  attachPhone(app, { phone: game.phone, env, log });
  const line = attachLine(app, { store, env, log, fetchImpl: fetchImpl || fetch });

  const page = name => (req, res) => res.sendFile(path.join(__dirname, 'public', name));
  app.get('/play', page('play.html'));
  app.get('/host', page('host.html'));
  app.use(express.static(path.join(__dirname, 'public'), { extensions: ['html'] }));

  const hostAI = createHostAI({ env, fetchImpl: fetchImpl || fetch, log });
  const assistant = createAssistant({ env, fetchImpl: fetchImpl || fetch, log });
  const wrap = fn => (req, res) => Promise.resolve(fn(req, res)).catch(e => {
    log.error(e);
    res.status(500).json({ error: 'שגיאת שרת' });
  });

  // ---------- API פתוח ----------
  app.get('/api/status', wrap(async (req, res) => {
    const user = await auth.userFromCookieHeader(req.headers.cookie).catch(() => null);
    res.json({
      user, loggedIn: !!user, signup: auth.allowSignup, signupInfo: auth.signupInfo(), adminLogin: !!env.ADMIN_PASSWORD,
      teamThemes: Object.fromEntries(Object.entries(TEAM_THEMES).map(([k, v]) => [k, v])), maxTeams: MAX_TEAMS,
      storage: store.mode, warning: store.warning || null,
      ai: !!(env.GEMINI_API_KEY || env.GROQ_API_KEY || env.OPENROUTER_API_KEY) && !!user && (user.role === 'admin' || !!user.aiAllowed),
      aiServer: !!(env.GEMINI_API_KEY || env.GROQ_API_KEY || env.OPENROUTER_API_KEY),
      cloud: !!env.CLOUDINARY_URL,
      phone: env.YEMOT_PHONE || null,
    });
  }));
  app.post('/api/login', wrap((req, res) => auth.login(req, res)));
  app.post('/api/signup', wrap((req, res) => auth.signup(req, res)));
  app.post('/api/logout', (req, res) => auth.logout(req, res));

  // ---------- API למשתמשים מחוברים ----------
  const api = express.Router();
  api.use((req, res, next) => { auth.required(req, res, next).catch(next); });
  api.post('/password', wrap((req, res) => auth.changePassword(req, res)));
  api.post('/verify-password', wrap((req, res) => auth.verifyPassword(req, res)));

  // חידון שייך למשתמש (או שהמשתמש מנהל)
  const mine = (req, doc) => doc && (doc.ownerId === req.user.id || req.user.role === 'admin');

  api.get('/quizzes', wrap(async (req, res) => res.json(await store.listQuizzes(req.user.id))));
  api.get('/quizzes/:id', wrap(async (req, res) => {
    const q = await store.getQuiz(req.params.id);
    mine(req, q) ? res.json(q) : res.status(404).json({ error: 'החידון לא נמצא' });
  }));
  api.post('/quizzes', wrap(async (req, res) => res.json(await store.saveQuiz(req.user.id, null, req.body))));
  api.put('/quizzes/:id', wrap(async (req, res) => {
    const existing = await store.getQuiz(req.params.id);
    if (existing && !mine(req, existing)) return res.status(404).json({ error: 'החידון לא נמצא' });
    const q = await store.saveQuiz(existing ? existing.ownerId : req.user.id, req.params.id, req.body);
    q ? res.json({ id: q.id, updatedAt: q.updatedAt }) : res.status(400).json({ error: 'מזהה לא תקין' });
  }));
  api.post('/quizzes/:id/duplicate', wrap(async (req, res) => {
    const q = await store.getQuiz(req.params.id);
    if (!mine(req, q)) return res.status(404).json({ error: 'החידון לא נמצא' });
    res.json(await store.saveQuiz(req.user.id, null, { ...q, title: (q.title + ' (עותק)').slice(0, 100) }));
  }));
  api.delete('/quizzes/:id', wrap(async (req, res) => {
    const q = await store.getQuiz(req.params.id);
    if (!mine(req, q)) return res.status(404).json({ error: 'החידון לא נמצא' });
    await store.deleteQuiz(q.id);
    res.json({ ok: true });
  }));

  // היסטוריית משחקים ודוחות
  api.get('/games', wrap(async (req, res) => res.json(await store.listGames(req.user.id))));
  api.get('/games/:id', wrap(async (req, res) => {
    const g = await store.getGame(req.params.id);
    mine(req, g) ? res.json(g) : res.status(404).json({ error: 'המשחק לא נמצא' });
  }));
  api.delete('/games/:id', wrap(async (req, res) => {
    const g = await store.getGame(req.params.id);
    if (!mine(req, g)) return res.status(404).json({ error: 'המשחק לא נמצא' });
    await store.deleteGame(g.id);
    res.json({ ok: true });
  }));

  // ניהול משתמשים (מנהל בלבד)
  api.get('/users', auth.adminOnly, wrap(async (req, res) => {
    const live = game.admin.live();
    const users = await store.listUsers();
    const adm = await store.getActivity('admin');
    const list = [{ id: 'admin', name: 'מנהל המערכת', email: 'admin', role: 'admin', createdAt: 0, lastLoginAt: adm.lastLoginAt, lastSeenAt: adm.lastSeenAt, loginCount: adm.loginCount }, ...users]
      .map(({ passHash, logins, ...u }) => ({ ...u, live: live[u.id] || { online: false, connections: 0 } }));
    res.json(list);
  }));
  // היסטוריית כניסות של משתמש
  api.get('/users/:id/logins', auth.adminOnly, wrap(async (req, res) => {
    const a = await store.getActivity(String(req.params.id));
    if (!a) return res.status(404).json({ error: 'המשתמש לא נמצא' });
    res.json({ logins: a.logins || [], lastLoginAt: a.lastLoginAt, lastSeenAt: a.lastSeenAt, loginCount: a.loginCount || 0 });
  }));
  // ניתוק משתמש מכל המכשירים (ואופציונלית סגירת המשחקים שלו)
  api.post('/users/:id/kick', auth.adminOnly, wrap(async (req, res) => {
    const id = req.params.id;
    if (id === req.user.id) return res.status(400).json({ error: 'אי אפשר לנתק את עצמך' });
    if (id !== 'admin') {
      const u = await store.getUser(id);
      if (!u) return res.status(404).json({ error: 'המשתמש לא נמצא' });
      u.pwVersion = (u.pwVersion || 0) + 1; u.updatedAt = Date.now();
      await store.putUser(u);
    } else return res.status(400).json({ error: 'את מנהל המערכת מנתקים בהחלפת ADMIN_PASSWORD' });
    const games = req.body && req.body.closeGames ? game.admin.closeGames(id) : 0;
    res.json({ ok: true, connections: game.admin.kick(id), games });
  }));
  api.post('/users/:id/close-games', auth.adminOnly, wrap(async (req, res) => res.json({ ok: true, games: game.admin.closeGames(req.params.id) })));
  // הגדרות הרשמה (סגורה / חינם / בתשלום)
  api.get('/signup-settings', auth.adminOnly, (req, res) => res.json(auth.signupSettings()));
  api.put('/signup-settings', auth.adminOnly, wrap(async (req, res) => {
    try { res.json(await auth.setSignupSettings(req.body || {})); } catch (e) { if (e.status) return res.status(e.status).json({ error: e.message }); throw e; }
  }));
  api.post('/users', auth.adminOnly, wrap((req, res) => auth.adminCreate(req, res)));
  api.put('/users/:id', auth.adminOnly, wrap(async (req, res) => {
    await auth.adminUpdate(req, res);
    if (req.body && req.body.disabled === true) game.admin.kick(req.params.id); // השבתה מנתקת מיד
  }));

  // תמונות וסרטונים בענן
  attachMedia(api, { store, env, fetchImpl, log });
  // אנשי קשר (ייבוא מאקסל) - להצגת שם המתקשר בטלפון
  attachContacts(api, { store, log });
  line.attachAdmin(api, auth);

  // ה-AI פתוח רק למנהל ולמשתמשים שהמנהל אישר
  const aiGate = (req, res, next) => (req.user.role === 'admin' || req.user.aiAllowed) ? next() : res.status(403).json({ error: 'השימוש ב-AI פתוח רק למשתמשים מורשים. פנה למנהל המערכת.' });
  for (const pth of ['/generate', '/ai', '/robot', '/assistant/chat']) api.use(pth, aiGate);
  let aiBusy = 0;
  api.post('/generate', wrap(async (req, res) => {
    if (aiBusy >= 3) return res.status(429).json({ error: 'יש כבר יצירה בתהליך, נסה שוב בעוד רגע' });
    aiBusy++;
    try {
      res.json({ questions: await generateQuestions(req.body || {}, env, fetchImpl) });
    } catch (e) {
      if (e instanceof AIError) return res.status(e.status).json({ error: e.message });
      throw e;
    } finally { aiBusy--; }
  }));

  // עוזר AI לשאלה בודדת (השלמת תשובות / שאלה חדשה / ניסוח מחדש)
  // המנחה הרובוט: קול טבעי ומשפטים מה-AI
  api.post('/robot/tts', wrap(async (req, res) => {
    const b = req.body || {};
    const t0 = Date.now();
    const audio = await hostAI.tts({ text: b.text, mood: b.mood, voice: b.voice, model: req.user.role === 'admin' ? b.model : undefined });
    res.set('Content-Type', 'audio/wav').set('X-TTS-Ms', String(Date.now() - t0)).set('Cache-Control', 'private, max-age=86400').send(audio);
  }));
  api.post('/robot/prepare', wrap(async (req, res) => {
    const b = req.body || {};
    res.json(await hostAI.prepare({ question: b.question, answer: b.answer, type: b.type, number: Number(b.number) || 1, count: Number(b.count) || 1, persona: b.persona, notes: b.notes }));
  }));
  api.post('/robot/line', wrap(async (req, res) => {
    const b = req.body || {};
    res.json(await hostAI.line({ event: String(b.event || '').slice(0, 40), facts: b.facts, persona: b.persona, notes: b.notes }));
  }));
  // עוזר הצ'אט (AI עם שם) - השם והאווטאר נקבעים על ידי המנהל
  const ASSIST_DEFAULT = { name: 'יוסי', avatar: '🧑🏻‍💼' };
  const assistCfg = async () => ({ ...ASSIST_DEFAULT, ...((await store.getMeta('assistant').catch(() => null)) || {}), id: undefined });
  const chatBusy = new Map();
  api.get('/assistant', wrap(async (req, res) => { const c = await assistCfg(); res.json({ name: c.name, avatar: c.avatar }); }));
  api.put('/assistant', auth.adminOnly, wrap(async (req, res) => {
    const b = req.body || {};
    const name = String(b.name || '').replace(/\s+/g, ' ').trim().slice(0, 20);
    if (!name) return res.status(400).json({ error: 'נא לכתוב שם' });
    const avatar = String(b.avatar || ASSIST_DEFAULT.avatar).slice(0, 16);
    await store.putMeta({ id: 'assistant', name, avatar });
    res.json({ name, avatar });
  }));
  api.post('/assistant/chat', wrap(async (req, res) => {
    const uid = req.user.id;
    if ((chatBusy.get(uid) || 0) >= 2) return res.status(429).json({ error: 'רגע, אני עוד עונה על ההודעה הקודמת' });
    chatBusy.set(uid, (chatBusy.get(uid) || 0) + 1);
    try {
      const b = req.body || {};
      const c = await assistCfg();
      res.json(await assistant.chat({ messages: b.messages, name: c.name, userName: req.user.name, quizTitle: String(b.quizTitle || '').slice(0, 80), questionCount: Number(b.questionCount) || 0 }));
    } catch (e) {
      if (e.status) return res.status(e.status).json({ error: e.message });
      throw e;
    } finally { chatBusy.set(uid, chatBusy.get(uid) - 1); }
  }));
  api.post('/ai/assist', wrap(async (req, res) => {
    if (aiBusy >= 6) return res.status(429).json({ error: 'יש כבר יצירה בתהליך, נסה שוב בעוד רגע' });
    aiBusy++;
    try { res.json({ question: await assistQuestion(req.body || {}, env, fetchImpl) }); }
    catch (e) { if (e instanceof AIError) return res.status(e.status).json({ error: e.message }); throw e; }
    finally { aiBusy--; }
  }));

  // ייבוא שאלות מקובץ Excel / CSV
  api.post('/questions/import', wrap(async (req, res) => {
    const b = req.body || {};
    let buf;
    try { buf = Buffer.from(String(b.data || ''), 'base64'); } catch { buf = Buffer.alloc(0); }
    if (!buf.length) return res.status(400).json({ error: 'הקובץ ריק' });
    try { res.json({ questions: await parseQuestionsFile(buf, b.fileName) }); }
    catch (e) { res.status(400).json({ error: e.message }); }
  }));

  api.get('/qr', wrap(async (req, res) => {
    const code = String(req.query.code || '');
    if (!/^\d{4}$/.test(code)) return res.status(400).end();
    const url = `${req.protocol}://${req.get('host')}/play?code=${code}`;
    res.type('image/svg+xml').send(await QRCode.toString(url, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' }));
  }));

  app.use('/api', api);
  app.use('/api', (req, res) => res.status(404).json({ error: 'לא נמצא' }));
  app.use((err, req, res, next) => {
    if (err.type === 'entity.too.large') return res.status(413).json({ error: 'החידון גדול מדי (יותר מדי תמונות). כדאי להעלות תמונות לענן' });
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'נתונים לא תקינים' });
    log.error(err);
    res.status(500).json({ error: 'שגיאת שרת' });
  });

  return { app, server, io, store, game, auth };
}

if (require.main === module) {
  createApp().then(({ server, store, game }) => {
    const PORT = process.env.PORT || 3000;
    // כיבוי מסודר (בעדכון גרסה): שמירת המשחקים הפתוחים, כדי שימשיכו בשרת החדש
    let stopping = false;
    const stop = async sig => {
      if (stopping) return; stopping = true;
      console.log('מקבל ' + sig + ' - שומר משחקים פתוחים ונסגר');
      try { await game.shutdown(); } catch (e) { console.error(e); }
      server.close(() => process.exit(0));
      setTimeout(() => process.exit(0), 5000).unref();
    };
    process.on('SIGTERM', () => stop('SIGTERM'));
    process.on('SIGINT', () => stop('SIGINT'));
    server.listen(PORT, () => {
      console.log('השרת פועל על פורט ' + PORT);
      if (!process.env.ADMIN_PASSWORD) console.log('אזהרה: לא הוגדרה סיסמת מנהל (ADMIN_PASSWORD)');
      if (store.warning) console.log('אזהרה: ' + store.warning);
    });
  }).catch(e => { console.error(e); process.exit(1); });
}

module.exports = { createApp };
