const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { attachLine } = require('../lib/line');
const { Lockout } = require('../lib/line/auth');

const KEY = 'test-key-1234567890';
const env = { LINE_PIN: '4821', LINE_KEY: KEY, LINE_PHONES: '050-0000001' };
const quiet = { error() {} };
let seq = 0;

async function setup(t, opts) {
  const app = express();
  attachLine(app, { env, log: quiet, ...opts });
  const server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const dial = (phone = '0500000001', key = KEY, method = 'GET') => {
    const p = { ApiCallId: `c${++seq}`, ApiPhone: phone, ApiDID: '0770000000', ApiRealDID: '0770000000', ApiExtension: '9' };
    let last = '';
    return async (value) => {
      if (value !== undefined) p[last.match(/(val_\d+),/)[1]] = value;
      const q = new URLSearchParams(p);
      const res = await fetch(`${base}/line/${key}${method === 'GET' ? '?' + q : ''}`, method === 'GET' ? {} : { method, body: q });
      last = await res.text();
      return { status: res.status, body: last };
    };
  };
  return { base, dial };
}

for (const method of ['GET', 'POST']) {
  test(`כניסה, מעבר בתפריטים ויציאה ${method}`, async (t) => {
    const { dial } = await setup(t);
    const step = dial('0500000001', KEY, method);
    assert.match((await step()).body, /הקוד הסודי/);
    assert.match((await step('4821')).body, /תפריט ראשי/);
    assert.match((await step('1')).body, /האימיילים יחוברו.*תפריט ראשי/s);
    assert.match((await step('2')).body, /השירים יחוברו.*תפריט ראשי/s);
    assert.match((await step('9')).body, /להתראות.*g-hangup/);
  });
}

test('מספר לא מורשה נדחה', async (t) => {
  const { dial } = await setup(t);
  assert.match((await dial('0529999999')()).body, /אינו מורשה.*g-hangup/);
});

test('מפתח שגוי בכתובת', async (t) => {
  const { dial } = await setup(t);
  assert.equal((await dial('0500000001', 'wrong')()).status, 404);
});

test('קוד שגוי ואז נכון', async (t) => {
  const { dial } = await setup(t);
  const step = dial();
  await step();
  assert.match((await step('1111')).body, /הקוד שגוי/);
  assert.match((await step('4821')).body, /תפריט ראשי/);
});

test('נעילה נשמרת גם בשיחה חדשה ומשתחררת בזמן', async (t) => {
  let now = 0;
  const { dial } = await setup(t, { lockout: new Lockout({ max: 3, now: () => now }) });
  const step = dial();
  await step(); await step('1111'); await step('2222');
  assert.match((await step('3333')).body, /נחסמה/);
  assert.match((await dial()()).body, /נחסמה/);
  now = 31 * 60_000;
  assert.match((await dial()()).body, /הקוד הסודי/);
});

test('בלי הגדרות או עם הגדרות שגויות הקו כבוי והשרת לא נופל', () => {
  assert.equal(attachLine(express(), { env: {}, log: quiet }), false);
  assert.equal(attachLine(express(), { env: { ...env, LINE_PIN: '12' }, log: quiet }), false);
});
