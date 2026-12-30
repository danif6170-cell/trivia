// קו טלפוני אישי (אימיילים ושירים), נפרד מהמשחק. פעיל רק כשמוגדר LINE_KEY.
// לכל משתמש מספרים, קוד סודי ותיבת אימייל משלו
const express = require('express');
const { YemotRouter } = require('yemot-router2');
const { Lockout, normalizePhone, safeEqual } = require('./auth');
const { createLineUsers } = require('./users');
const { attachLineApi } = require('./api');
const { emailMenu } = require('./menus/email');
const { songsMenu } = require('./menus/songs');

const text = (data) => ({ type: 'text', data });
const TRIES_PER_CALL = 3;

async function login(call, users, lockout) {
  const phone = normalizePhone(call.phone);
  const user = await users.byPhone(phone);
  if (!user) {
    call.id_list_message([text('המספר שלך אינו מורשה'), { type: 'go_to_folder', data: 'hangup' }]);
  }
  if (!user.pinHash) {
    call.id_list_message([text('עוד לא הגדרת קוד סודי היכנס לקישור האישי שקיבלת'), { type: 'go_to_folder', data: 'hangup' }]);
  }
  let prompt = 'שלום הקש את הקוד הסודי ובסיום סולמית';
  for (let i = 0; i < TRIES_PER_CALL && !lockout.isLocked(phone); i++) {
    const pin = await call.read([text(prompt)], 'tap', { min_digits: 4, max_digits: 8, sec_wait: 10 });
    if (lockout.isLocked(phone)) break;
    if (users.checkPin(user, pin)) { lockout.clear(phone); return user; }
    lockout.fail(phone);
    prompt = 'הקוד שגוי הקש שוב ובסיום סולמית';
  }
  call.id_list_message([text('הכניסה נחסמה נסה שוב מאוחר יותר'), { type: 'go_to_folder', data: 'hangup' }]);
}

async function mainMenu(call, ctx) {
  while (true) {
    const choice = await call.read(
      [text('תפריט ראשי לאימיילים הקש 1 לשירים וסרטונים הקש 2 לסיום הקש 9')],
      'tap', { max_digits: 1, digits_allowed: [1, 2, 9] },
    );
    if (choice === '1') await emailMenu(call, ctx);
    else if (choice === '2') await songsMenu(call, ctx);
    else if (choice === '9') call.id_list_message([text('להתראות'), { type: 'go_to_folder', data: 'hangup' }]);
  }
}

function attachLine(app, { store, env = process.env, log = console, fetchImpl = fetch, lockout = new Lockout() }) {
  const users = createLineUsers(store);
  const key = env.LINE_KEY ?? '';
  const active = key.length >= 16;
  if (key && !active) log.error('הקו הטלפוני האישי כבוי. LINE_KEY: חובה מפתח של 16 תווים לפחות');
  const ready = users.seed(env).catch((e) => log.error('הקו הטלפוני:', e.message));
  attachLineApi({ app, users, active, fetchImpl, log });

  if (active) {
    const line = YemotRouter({
      timeout: '10m',
      uncaughtErrorHandler: (error, call) => {
        log.error('שגיאה בקו הטלפוני:', error.message);
        return call.id_list_message([text('אירעה תקלה נסה שוב מאוחר יותר')]);
      },
    });
    line.all('/', async (call) => {
      await ready;
      const user = await login(call, users, lockout);
      await mainMenu(call, { user, fetchImpl });
    });
    // רק מי שמחזיק במפתח הסודי שבכתובת מגיע לשלוחה
    app.use('/line/:key',
      (req, res, next) => (safeEqual(req.params.key, key) ? next() : res.sendStatus(404)),
      express.urlencoded({ extended: false, limit: '300kb' }),
      line.asExpressRouter);
  }
  return { active, ready, users, attachAdmin: (api, auth) => attachLineApi({ api, auth, users, active, fetchImpl, log }) };
}

module.exports = { attachLine };
