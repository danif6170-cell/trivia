const { createHash, timingSafeEqual } = require('node:crypto');

const digest = (v) => createHash('sha256').update(String(v)).digest();
const safeEqual = (a, b) => timingSafeEqual(digest(a), digest(b));

const normalizePhone = (p) => {
  const d = String(p ?? '').replace(/\D/g, '');
  return d.startsWith('972') ? '0' + d.slice(3) : d;
};

// נעילה אחרי יותר מדי קודים שגויים, גם אם מתקשרים שוב
class Lockout {
  constructor({ max = 5, minutes = 30, now = Date.now } = {}) {
    Object.assign(this, { max, ms: minutes * 60_000, now });
    this.fails = new Map();
  }
  isLocked(phone) {
    const f = this.fails.get(phone);
    if (!f) return false;
    if (this.now() - f.last > this.ms) { this.fails.delete(phone); return false; }
    return f.count >= this.max;
  }
  fail(phone) {
    const count = (this.fails.get(phone)?.count ?? 0) + 1;
    this.fails.set(phone, { count, last: this.now() });
  }
  clear(phone) { this.fails.delete(phone); }
}

module.exports = { safeEqual, normalizePhone, Lockout };
