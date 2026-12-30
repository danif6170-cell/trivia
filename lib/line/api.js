// מסך הניהול (מנהל בלבד) והקישור האישי שבו כל אחד מחבר את התיבה שלו
const { createMailbox, scriptFor, validUrl, MailError } = require('./mailbox');
const { UserError, validPin } = require('./users');

function attachLineApi({ app, api, auth, users, active, fetchImpl, log }) {
  const wrap = (fn) => (req, res) => Promise.resolve(fn(req, res)).catch((e) => {
    if (e instanceof UserError || e instanceof MailError) return res.status(400).json({ error: e.message });
    log.error(e);
    res.status(500).json({ error: 'שגיאת שרת' });
  });
  const pub = (u) => ({ id: u.id, name: u.name, phones: u.phones, hasPin: !!u.pinHash, connected: !!u.mailbox });

  if (app) {
    app.post('/api/line-setup/info', wrap(async (req, res) => {
      const u = await users.byToken(req.body?.token);
      res.json({ name: u.name, script: scriptFor(u.pendingKey) });
    }));
    app.post('/api/line-setup/save', wrap(async (req, res) => {
      const { token, pin } = req.body || {};
      const url = String(req.body?.url || '').trim();
      const u = await users.byToken(token);
      if (!validPin(pin)) throw new UserError('הקוד הסודי צריך להיות 4 עד 8 ספרות');
      if (!validUrl(url)) throw new UserError('הכתובת צריכה להתחיל ב־script.google.com ולהסתיים ב־exec');
      const { email } = await createMailbox({ url, key: u.pendingKey }, { fetchImpl })('ping');
      await users.completeSetup(u, { pin, url, email });
      res.json({ email });
    }));
  }
  if (api) {
    api.get('/line-users', auth.adminOnly, wrap(async (_req, res) => res.json({ active, users: (await users.all()).map(pub) })));
    api.post('/line-users', auth.adminOnly, wrap(async (req, res) => {
      const { user, token } = await users.upsert(null, req.body || {});
      res.json({ ...pub(user), token });
    }));
    api.put('/line-users/:id', auth.adminOnly, wrap(async (req, res) => res.json(pub((await users.upsert(req.params.id, req.body || {})).user))));
    api.post('/line-users/:id/link', auth.adminOnly, wrap(async (req, res) => res.json({ token: await users.renewToken(req.params.id) })));
    api.delete('/line-users/:id', auth.adminOnly, wrap(async (req, res) => { await users.remove(req.params.id); res.json({ ok: true }); }));
  }
}

module.exports = { attachLineApi };
