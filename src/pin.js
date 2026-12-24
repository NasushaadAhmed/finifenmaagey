// Participant PINs: stored only as salted scrypt hashes, never in plain text.
const crypto = require('crypto');
const { promisify } = require('util');
const scrypt = promisify(crypto.scrypt);

async function hashPin(pin) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = (await scrypt(pin, salt, 32)).toString('hex');
  return { hash, salt };
}

async function verifyPin(pin, hash, salt) {
  if (!hash || !salt) return false;
  const h = await scrypt(pin, salt, 32);
  const b = Buffer.from(hash, 'hex');
  return b.length === h.length && crypto.timingSafeEqual(h, b);
}

// Accepts exactly 4 digits (also Arabic-Indic digits some keyboards produce). Returns the PIN or null.
function normPin(s) {
  if (s === null || s === undefined) return null;
  let t = String(s).trim();
  t = t.replace(/[\u0660-\u0669]/g, c => String(c.charCodeAt(0) - 0x0660)).replace(/[\u06F0-\u06F9]/g, c => String(c.charCodeAt(0) - 0x06F0));
  return /^\d{4}$/.test(t) ? t : null;
}

const WEAK = new Set(['0123', '1234', '2345', '3456', '4567', '5678', '6789', '9876', '8765', '7654', '6543', '5432', '4321', '3210', '1212', '2020', '2026', '2027']);
function randomPin() {
  for (;;) {
    const p = String(crypto.randomInt(0, 10000)).padStart(4, '0');
    if (/^(\d)\1{3}$/.test(p) || WEAK.has(p)) continue;
    return p;
  }
}

// How long to lock after N wrong tries in a row (minutes). Slows guessing to a crawl.
function lockMinutes(fails) {
  if (fails >= 15) return 1440;
  if (fails >= 10) return 720;
  if (fails >= 5) return 30;
  return 0;
}

module.exports = { hashPin, verifyPin, normPin, randomPin, lockMinutes };
