// קו טלפוני אישי (אימיילים ושירים), נפרד מהמשחק. פעיל רק כשמוגדרים LINE_PIN, LINE_KEY ו-LINE_PHONES
const express = require('express');
const { YemotRouter } = require('yemot-router2');
const { Lockout, normalizePhone, safeEqual } = require('./auth');
const { emailMenu } = require('./menus/email');
const { songsMenu } = require('./menus/songs');

const text = (data) => ({ type: 'text', data });
const TRIES_PER_CALL = 3;

function readConfig(env) {
  const config = {
    pin: env.LINE_PIN ?? '',
    key: env.LINE_KEY ?? '',
    phones: (env.LINE_PHONES ?? '').split(',').map(normalizePhone).filter(Boolean),
  };
  if (!/^\d{4,8}$/.test(config.pin)) throw new Error('LINE_PIN: חובה קוד סודי של 4 עד 8 ספרות');
  if (config.key.length < 16) throw new Error('LINE_KEY: חובה מפתח של 16 תווים לפחות');
  if (!config.phones.length) throw new Error('LINE_PHONES: חובה מספר טלפון אחד לפחות');
  return config;
}

async function login(call, config, lockout) {
  const phone = normalizePhone(call.phone);
  if (!config.phones.includes(phone)) {
    call.id_list_message([text('המספר שלך אינו מורשה'), { type: 'go_to_folder', data: 'hangup' }]);
  }
  let prompt = 'שלום הקש את הקוד הסודי ובסיום סולמית';
  for (let i = 0; i < TRIES_PER_CALL && !lockout.isLocked(phone); i++) {
    const pin = await call.read([text(prompt)], 'tap', { min_digits: 4, max_digits: 8, sec_wait: 10 });
    if (lockout.isLocked(phone)) break;
    if (safeEqual(pin, config.pin)) { lockout.clear(phone); return; }
    lockout.fail(phone);
    prompt = 'הקוד שגוי הקש שוב ובסיום סולמית';
  }
  call.id_list_message([text('הכניסה נחסמה נסה שוב מאוחר יותר'), { type: 'go_to_folder', data: 'hangup' }]);
}

async function mainMenu(call) {
  while (true) {
    const choice = await call.read(
      [text('תפריט ראשי לאימיילים הקש 1 לשירים וסרטונים הקש 2 לסיום הקש 9')],
      'tap', { max_digits: 1, digits_allowed: [1, 2, 9] },
    );
    if (choice === '1') await emailMenu(call);
    else if (choice === '2') await songsMenu(call);
    else if (choice === '9') call.id_list_message([text('להתראות'), { type: 'go_to_folder', data: 'hangup' }]);
  }
}

function attachLine(app, { env = process.env, log = console, lockout = new Lockout() } = {}) {
  if (!env.LINE_PIN && !env.LINE_KEY && !env.LINE_PHONES) return false;
  let config;
  try { config = readConfig(env); } catch (e) {
    log.error('הקו הטלפוני האישי כבוי. ' + e.message); // המשחק ממשיך לעבוד כרגיל
    return false;
  }
  const line = YemotRouter({
    timeout: '10m',
    uncaughtErrorHandler: (error, call) => {
      log.error('שגיאה בקו הטלפוני:', error.message);
      return call.id_list_message([text('אירעה תקלה נסה שוב מאוחר יותר')]);
    },
  });
  line.all('/', async (call) => {
    await login(call, config, lockout);
    await mainMenu(call);
  });
  // רק מי שמחזיק במפתח הסודי שבכתובת מגיע לשלוחה
  app.use('/line/:key',
    (req, res, next) => (safeEqual(req.params.key, config.key) ? next() : res.sendStatus(404)),
    express.urlencoded({ extended: false, limit: '100kb' }),
    line.asExpressRouter);
  return true;
}

module.exports = { attachLine, readConfig };
