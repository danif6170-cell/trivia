// אחסון תמונות וסרטונים בענן (Cloudinary)
//
// הדפדפן מעלה את הקובץ ישירות ל-Cloudinary (לא דרך השרת שלנו - חוסך זמן ורוחב פס),
// בעזרת חתימה חד-פעמית שהשרת מנפיק. אחרי ההעלאה הקובץ נרשם בספריית המדיה של המשתמש.
//
// הגדרה: CLOUDINARY_URL=cloudinary://<api_key>:<api_secret>@<cloud_name>
// (מעתיקים מלוח הבקרה של Cloudinary, בשורה "API Environment variable")
const crypto = require('crypto');

function parseCloudinaryUrl(url) {
  // סלחני לטעויות העתקה נפוצות: "CLOUDINARY_URL=" בהתחלה, מרכאות, סוגריים < >, רווחים
  const clean = String(url || '').trim().replace(/^CLOUDINARY_URL\s*=\s*/i, '').replace(/["'<>\s]/g, '');
  const m = /^cloudinary:\/\/([^:]+):([^@]+)@([^/?#]+)/.exec(clean);
  return m ? { apiKey: m[1], apiSecret: m[2], cloudName: m[3] } : null;
}

// חתימת Cloudinary: sha1 של הפרמטרים ממוינים + הסוד
function signParams(params, secret) {
  const str = Object.keys(params).sort().filter(k => params[k] !== '' && params[k] != null).map(k => `${k}=${params[k]}`).join('&');
  return crypto.createHash('sha1').update(str + secret).digest('hex');
}

const MAX_IMAGE = 15 * 1024 * 1024;   // 15MB
const MAX_VIDEO = 100 * 1024 * 1024;  // 100MB (המגבלה של החבילה החינמית ב-Cloudinary)

function attachMedia(api, { store, env = process.env, fetchImpl = fetch, log = console }) {
  const cfg = parseCloudinaryUrl(env.CLOUDINARY_URL);
  const wrap = fn => (req, res) => Promise.resolve(fn(req, res)).catch(e => { log.error(e); res.status(500).json({ error: 'שגיאת שרת' }); });
  const folderOf = user => 'trivia/' + user.id;

  // חתימה להעלאה ישירה מהדפדפן
  api.post('/media/sign', (req, res) => {
    if (!cfg) return res.status(503).json({ error: 'אחסון בענן לא מוגדר (CLOUDINARY_URL). אפשר עדיין להעלות תמונות קטנות.' });
    const params = { folder: folderOf(req.user), timestamp: Math.floor(Date.now() / 1000) };
    res.json({
      url: `https://api.cloudinary.com/v1_1/${cfg.cloudName}/auto/upload`,
      fields: { ...params, api_key: cfg.apiKey, signature: signParams(params, cfg.apiSecret) },
      maxImage: MAX_IMAGE, maxVideo: MAX_VIDEO,
    });
  });

  // רישום קובץ שהועלה בספרייה של המשתמש
  api.post('/media', wrap(async (req, res) => {
    if (!cfg) return res.status(503).json({ error: 'אחסון בענן לא מוגדר' });
    const b = req.body || {};
    const url = String(b.url || '');
    const publicId = String(b.publicId || '');
    // מוודאים שהקובץ באמת שייך לחשבון ה-Cloudinary שלנו ולתיקייה של המשתמש
    if (!url.startsWith(`https://res.cloudinary.com/${cfg.cloudName}/`) || !publicId.startsWith(folderOf(req.user) + '/')) {
      return res.status(400).json({ error: 'קובץ לא תקין' });
    }
    const type = b.type === 'video' || b.type === 'audio' ? b.type : 'image';
    const m = await store.addMedia({
      ownerId: req.user.id, url, publicId, type,
      name: String(b.name || '').slice(0, 120), bytes: Number(b.bytes) || 0,
      width: Number(b.width) || 0, height: Number(b.height) || 0, duration: Number(b.duration) || 0,
    });
    res.json(m);
  }));

  api.get('/media', wrap(async (req, res) => res.json(await store.listMedia(req.user.id))));

  api.delete('/media/:id', wrap(async (req, res) => {
    const m = await store.getMedia(req.params.id);
    if (!m || m.ownerId !== req.user.id) return res.status(404).json({ error: 'הקובץ לא נמצא' });
    if (cfg) {
      // מחיקה גם מהענן (אם נכשל - ממשיכים, העיקר שיוסר מהספרייה)
      const params = { public_id: m.publicId, timestamp: Math.floor(Date.now() / 1000) };
      const body = new URLSearchParams({ ...params, api_key: cfg.apiKey, signature: signParams(params, cfg.apiSecret) });
      try {
        await fetchImpl(`https://api.cloudinary.com/v1_1/${cfg.cloudName}/${m.type === 'image' ? 'image' : 'video'}/destroy`, { method: 'POST', body });
      } catch (e) { log.error('Cloudinary destroy failed: ' + e.message); }
    }
    await store.deleteMedia(m.id);
    res.json({ ok: true });
  }));

  return { enabled: !!cfg, cloudName: cfg && cfg.cloudName };
}

module.exports = { attachMedia, parseCloudinaryUrl, signParams };
