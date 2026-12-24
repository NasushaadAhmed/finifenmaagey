// Maldives Standard Time = UTC+5 (no daylight saving). All dates are computed on the SERVER.
const MV_OFFSET_MS = 5 * 60 * 60 * 1000;
let fakeNow = null; // only used by automated tests

function setFakeNow(ms) { fakeNow = ms; }
function nowMs() { return fakeNow !== null ? fakeNow : Date.now(); }

// "YYYY-MM-DD" for today in Maldives
function mvToday() { return new Date(nowMs() + MV_OFFSET_MS).toISOString().slice(0, 10); }
function mvNowIso() { return new Date(nowMs() + MV_OFFSET_MS).toISOString().replace('Z', '+05:00'); }

function dayDiff(fromDate, toDate) {
  const a = Date.parse(fromDate + 'T00:00:00Z');
  const b = Date.parse(toDate + 'T00:00:00Z');
  return Math.round((b - a) / 86400000);
}

function isValidDate(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(s + 'T00:00:00Z');
  return !isNaN(d) && d.toISOString().slice(0, 10) === s;
}

// Ramadan day number (1..30) or null
function ramadanDay(startDate, date) {
  if (!startDate || !isValidDate(startDate)) return null;
  const n = dayDiff(startDate, date) + 1;
  return n >= 1 && n <= 30 ? n : null;
}

// Difficulty by Ramadan day: 1-5 easy ... 26-30 championship
const LEVELS = ['easy', 'moderate', 'difficult', 'very_hard', 'expert', 'championship'];
function levelForDay(day) {
  if (!day) return 'easy';
  return LEVELS[Math.min(5, Math.floor((day - 1) / 5))];
}

function addDays(date, n) { return new Date(Date.parse(date + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10); }

module.exports = { addDays, mvToday, mvNowIso, dayDiff, isValidDate, ramadanDay, levelForDay, LEVELS, setFakeNow, nowMs };
