const path = require('path');
const crypto = require('crypto');
const express = require('express');
const helmet = require('helmet');
const { rateLimit } = require('express-rate-limit');
const multer = require('multer');

const { pool, init, getSettings, activeSeasonId } = require('./src/db');
const T = require('./src/time');
const { isCorrect } = require('./src/scoring');
const X = require('./src/excel');
const auth = require('./src/auth');
const PIN = require('./src/pin');
const D = require('./src/draw');

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use(helmet({
  contentSecurityPolicy: {
    useDefaults: false,
    directives: {
      defaultSrc: ["'self'"], scriptSrc: ["'self'"], styleSrc: ["'self'", "'unsafe-inline'"],
      imgSrc: ["'self'", 'data:'], fontSrc: ["'self'"], connectSrc: ["'self'"],
      objectSrc: ["'none'"], frameAncestors: ["'none'"], baseUri: ["'self'"], formAction: ["'self'"],
    },
  },
  crossOriginEmbedderPolicy: false,
}));
app.use(express.json({ limit: '1mb' }));
app.use('/api', rateLimit({ windowMs: 60 * 1000, limit: 400, standardHeaders: true, legacyHeaders: false }));
const loginLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 10, standardHeaders: true, legacyHeaders: false, message: { error: 'Too many login attempts. Wait 15 minutes.' } });

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 6 * 1024 * 1024 } });
const wrap = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

const MSG = {
  needLogin: 'ފުރަތަމަ ނަމާއި ޕިން ޖަހައިގެން ވަދެއްވާ.',
  wrongPin: 'ޕިން ރަނގަޅެއް ނޫން.',
  noPin: 'މި ނަމަށް އަދި ޕިން ނެތެވެ. އެޑްމިންގެ ގާތުން ޕިން ހޯއްދަވާ.',
  locked: m => `ގިނަ ފަހަރު ގޯސް ޕިން ޖަހާފައި ވާތީ ${m} މިނިޓް ފަހުން އަލުން މަސައްކަތްކުރައްވާ.`,
  badPinFormat: 'ޕިން އަކީ 4 ނަންބަރެވެ.',
  noVoucher: 'ވައުޗަރު ނުފެނުނެވެ.',
  noChance: 'ދެވަނަ ފުރުޞަތެއް ނެތް، ނުވަތަ ބޭނުންކޮށްފައިވެއެވެ.',
  sameAnswer: 'ކުރިން ދެއްވި ޖަވާބު އަލުން ނުދެއްވޭނެއެވެ. އެހެން ޖަވާބެއް ދެއްވާ.',
  generic: 'މައްސަލައެއް ދިމާވެއްޖެ. އަލުން މަސައްކަތްކުރައްވާ.',
  noQuiz: 'މިއަދަށް ސުވާލެއް ނެތެވެ.',
  already: 'މިދުވަހުގެ ސުވާލުތަކަށް މި ނަމުން ޖަވާބު ހުށަހަޅާފައިވެއެވެ.',
  noName: 'ނަން ނުފެނުނެވެ.',
  all: 'ހުރިހާ ސުވާލަކަށް ޖަވާބު ދެއްވާ.',
  hintLocked: 'ހިންޓް ހުޅުވުމަށް ޞަލަވާތް ގުނަން ފުރިހަމަ ކުރައްވާ.',
};

// ---------- helpers ----------
const OPT = q => (q.type === 'mcq' ? [['A', q.opt_a], ['B', q.opt_b], ['C', q.opt_c], ['D', q.opt_d]].filter(o => o[1]).map(([k, v]) => ({ key: k, text: v })) : undefined);

async function todaysQuestions() {
  const season = await activeSeasonId();
  const r = await pool.query('SELECT * FROM questions WHERE season_id=$1 AND quiz_date=$2 ORDER BY qnum', [season, T.mvToday()]);
  return r.rows;
}

async function leaderboard(seasonId, range = {}) {
  const r = await pool.query(
    `SELECT p.id, p.name,
            COALESCE(SUM(a.points_awarded),0)::int AS total,
            COUNT(DISTINCT s.id)::int AS rounds
       FROM participants p
       LEFT JOIN submissions s ON s.participant_id = p.id AND s.season_id = $1
                              AND ($2::date IS NULL OR s.quiz_date >= $2::date) AND ($3::date IS NULL OR s.quiz_date <= $3::date)
       LEFT JOIN answers a ON a.submission_id = s.id
      WHERE p.is_active OR s.id IS NOT NULL
      GROUP BY p.id, p.name
     ORDER BY total DESC, rounds DESC, p.name ASC`, [seasonId, range.start || null, range.end || null]);
  let rank = 0, prev = null;
  return r.rows.map((x, i) => {
    if (prev === null || x.total !== prev) { rank = i + 1; prev = x.total; }
    return { rank, name: x.name, total: x.total, rounds: x.rounds, id: x.id };
  });
}

// a correct answer in the lucky second chance earns half the points (rounded up, so 1 point stays 1)
const halfPoints = n => Math.ceil(n / 2);

async function rescoreQuestion(client, qid) {
  const q = (await client.query('SELECT * FROM questions WHERE id=$1', [qid])).rows[0];
  if (!q) return;
  const a = await client.query('SELECT id, answer_text, second_chance FROM answers WHERE question_id=$1 AND NOT overridden', [qid]);
  for (const row of a.rows) {
    const ok = isCorrect({ type: q.type, correct: q.correct, alternatives: q.alternatives }, row.answer_text);
    await client.query('UPDATE answers SET is_correct=$1, points_awarded=$2 WHERE id=$3', [ok, ok ? (row.second_chance ? halfPoints(q.points) : q.points) : 0, row.id]);
  }
}

// ---------- participant login (name + PIN) ----------
const requireUser = wrap(async (req, res, next) => {
  const s = auth.readUser(req);
  const deny = () => { auth.clearUserSession(res); return res.status(401).json({ error: MSG.needLogin, code: 'login' }); };
  if (!s) return deny();
  const p = (await pool.query('SELECT id, name, token_ver FROM participants WHERE id=$1 AND is_active', [s.pid])).rows[0];
  if (!p || p.token_ver !== s.ver) return deny();
  if (!['GET', 'HEAD'].includes(req.method) && req.headers['x-requested-with'] !== 'fin') return res.status(403).json({ error: 'Blocked' });
  req.user = p;
  next();
});
const loginIpLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 80, standardHeaders: true, legacyHeaders: false, message: { error: 'Too many attempts. Wait a few minutes.' } });

app.post('/api/login', loginIpLimiter, wrap(async (req, res) => {
  const pid = Number((req.body || {}).participantId);
  const pin = PIN.normPin((req.body || {}).pin);
  const p = (await pool.query('SELECT * FROM participants WHERE id=$1 AND is_active', [pid])).rows[0];
  if (!p) return res.status(404).json({ error: MSG.noName });
  if (p.locked_until && new Date(p.locked_until) > new Date()) {
    const mins = Math.max(1, Math.ceil((new Date(p.locked_until) - Date.now()) / 60000));
    return res.status(429).json({ error: MSG.locked(mins), code: 'locked' });
  }
  if (!p.pin_hash) return res.status(403).json({ error: MSG.noPin, code: 'nopin' });
  const good = pin && await PIN.verifyPin(pin, p.pin_hash, p.pin_salt);
  if (!good) {
    const fails = p.pin_fails + 1;
    const lock = PIN.lockMinutes(fails);
    await pool.query("UPDATE participants SET pin_fails=$1, locked_until = CASE WHEN $2::int > 0 THEN now() + ($2::int * interval '1 minute') ELSE NULL END WHERE id=$3", [fails, lock, p.id]);
    if (lock) return res.status(429).json({ error: MSG.locked(lock), code: 'locked' });
    return res.status(401).json({ error: MSG.wrongPin, code: 'wrongpin' });
  }
  await pool.query('UPDATE participants SET pin_fails=0, locked_until=NULL WHERE id=$1', [p.id]);
  auth.setUserSession(res, p.id, p.token_ver);
  res.json({ ok: true, id: p.id, name: p.name });
}));
app.post('/api/logout', (req, res) => { auth.clearUserSession(res); res.json({ ok: true }); });
app.get('/api/me', requireUser, (req, res) => { res.set('Cache-Control', 'no-store'); res.json({ id: req.user.id, name: req.user.name }); });
app.post('/api/me/pin', requireUser, wrap(async (req, res) => {
  const oldPin = PIN.normPin((req.body || {}).oldPin), newPin = PIN.normPin((req.body || {}).newPin);
  if (!newPin) return res.status(400).json({ error: MSG.badPinFormat });
  const p = (await pool.query('SELECT * FROM participants WHERE id=$1', [req.user.id])).rows[0];
  if (!oldPin || !(await PIN.verifyPin(oldPin, p.pin_hash, p.pin_salt))) return res.status(401).json({ error: MSG.wrongPin });
  const { hash, salt } = await PIN.hashPin(newPin);
  const r = await pool.query('UPDATE participants SET pin_hash=$1, pin_salt=$2, token_ver=token_ver+1, pin_fails=0, locked_until=NULL WHERE id=$3 RETURNING token_ver', [hash, salt, p.id]);
  auth.setUserSession(res, p.id, r.rows[0].token_ver); // other devices are signed out
  res.json({ ok: true });
}));

// ---------- public API ----------
app.get('/api/config', wrap(async (req, res) => {
  const s = await getSettings();
  const today = T.mvToday();
  const day = T.ramadanDay(s.ramadan_start, today);
  const quotes = (await pool.query('SELECT arabic, dhivehi, source FROM quotes ORDER BY sort_order, id')).rows;
  let quote = null;
  if (quotes.length) {
    const idx = day ? day - 1 : Math.floor(Date.parse(today + 'T00:00:00Z') / 86400000);
    quote = quotes[idx % quotes.length];
  }
  const files = (await pool.query("SELECT kind, extract(epoch from updated_at)::bigint AS v, mime FROM files")).rows;
  const f = Object.fromEntries(files.map(x => [x.kind, x]));
  res.set('Cache-Control', 'no-store');
  res.json({
    siteName: s.site_name, today, serverTime: T.mvNowIso(), ramadanDay: day, level: day ? T.levelForDay(day) : null,
    salawathTarget: Number(s.salawath_target) || 10, quote,
    logoUrl: f.logo ? `/api/logo?v=${f.logo.v}` : null,
    fontUrl: f.font ? `/api/font?v=${f.font.v}` : null, fontMime: f.font ? f.font.mime : null,
  });
}));

app.get('/api/participants', wrap(async (req, res) => {
  const r = await pool.query('SELECT id, name FROM participants WHERE is_active ORDER BY name');
  res.set('Cache-Control', 'no-store');
  res.json(r.rows);
}));

app.get('/api/quiz', requireUser, wrap(async (req, res) => {
  const pid = req.user.id;
  const qs = await todaysQuestions();
  res.set('Cache-Control', 'no-store');
  if (!qs.length) return res.json({ available: false, date: T.mvToday(), message: MSG.noQuiz });
  const season = await activeSeasonId();
  const sub = (await pool.query('SELECT id FROM submissions WHERE season_id=$1 AND participant_id=$2 AND quiz_date=$3', [season, pid, T.mvToday()])).rows[0];
  if (sub) {
    const a = await pool.query('SELECT question_id, is_correct, points_awarded FROM answers WHERE submission_id=$1', [sub.id]);
    const total = a.rows.reduce((s, x) => s + x.points_awarded, 0);
    const sc = (await pool.query('SELECT * FROM second_chances WHERE season_id=$1 AND participant_id=$2', [season, pid])).rows[0];
    let second = null;
    if (sc && sc.granted_submission_id === sub.id) {
      if (sc.used_at) second = { state: 'used', correct: !!sc.used_correct, questionId: sc.used_question_id };
      else {
        const wrong = new Set(a.rows.filter(x => !x.is_correct).map(x => x.question_id));
        second = { state: 'available', questions: qs.filter(q => wrong.has(q.id)).map(q => ({ id: q.id, qnum: q.qnum, text: q.text, type: q.type, options: OPT(q), points: q.points })) };
      }
    }
    return res.json({ available: true, date: T.mvToday(), submitted: true, score: total, max: qs.reduce((s, q) => s + q.points, 0),
      results: a.rows.map(x => ({ questionId: x.question_id, qnum: (qs.find(q => q.id === x.question_id) || {}).qnum, correct: x.is_correct, points: x.points_awarded })), secondChance: second });
  }
  const un = await pool.query('SELECT question_id FROM hint_unlocks WHERE participant_id=$1 AND question_id = ANY($2)', [pid, qs.map(q => q.id)]);
  const unlocked = new Set(un.rows.map(x => x.question_id));
  res.json({
    available: true, date: T.mvToday(), submitted: false,
    questions: qs.map(q => ({
      id: q.id, qnum: q.qnum, text: q.text, type: q.type, options: OPT(q), points: q.points, difficulty: q.difficulty,
      hasHint: !!q.hint, hint: q.hint && unlocked.has(q.id) ? q.hint : null,
    })),
  });
}));

app.post('/api/hint', requireUser, wrap(async (req, res) => {
  const { questionId, count } = req.body || {};
  const s = await getSettings();
  const target = Number(s.salawath_target) || 10;
  if (!Number.isInteger(count) || count < target) return res.status(403).json({ error: MSG.hintLocked });
  const qs = await todaysQuestions();
  const q = qs.find(x => x.id === Number(questionId));
  const p = { id: req.user.id };
  if (!q) return res.status(404).json({ error: MSG.noName });
  const season = await activeSeasonId();
  const done = (await pool.query('SELECT 1 FROM submissions WHERE season_id=$1 AND participant_id=$2 AND quiz_date=$3', [season, p.id, T.mvToday()])).rowCount;
  if (done) return res.status(409).json({ error: MSG.already });
  if (!q.hint) return res.json({ hint: null });
  await pool.query('INSERT INTO hint_unlocks (participant_id, question_id, count) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [p.id, q.id, count]);
  res.json({ hint: q.hint });
}));

app.post('/api/submit', requireUser, wrap(async (req, res) => {
  const { answers } = req.body || {};
  const p = { id: req.user.id };
  const qs = await todaysQuestions();
  if (!qs.length) return res.status(404).json({ error: MSG.noQuiz });
  if (!answers || typeof answers !== 'object') return res.status(400).json({ error: MSG.all });
  for (const q of qs) {
    const v = answers[q.id];
    if (typeof v !== 'string' || v.trim() === '' || v.length > 500) return res.status(400).json({ error: MSG.all });
    if (q.type === 'mcq' && !['A', 'B', 'C', 'D'].includes(v.trim().toUpperCase())) return res.status(400).json({ error: MSG.all });
  }
  const season = await activeSeasonId();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    let sub;
    try {
      // the date is decided here on the server, never taken from the phone
      sub = (await client.query('INSERT INTO submissions (season_id, participant_id, quiz_date) VALUES ($1,$2,$3) RETURNING id', [season, p.id, T.mvToday()])).rows[0];
    } catch (e) {
      await client.query('ROLLBACK');
      if (e.code === '23505') return res.status(409).json({ error: MSG.already });
      throw e;
    }
    const results = [];
    let score = 0;
    for (const q of qs) {
      const given = answers[q.id].trim();
      const ok = isCorrect({ type: q.type, correct: q.correct, alternatives: q.alternatives }, given);
      const pts = ok ? q.points : 0;
      score += pts;
      await client.query('INSERT INTO answers (submission_id, question_id, answer_text, is_correct, points_awarded) VALUES ($1,$2,$3,$4,$5)', [sub.id, q.id, given, ok, pts]);
      results.push({ questionId: q.id, correct: ok, points: pts });
    }
    // lucky second chance: every participant gets ONE per season, on a random day
    if (results.some(r => !r.correct)) {
      let sc = (await client.query('SELECT * FROM second_chances WHERE season_id=$1 AND participant_id=$2 FOR UPDATE', [season, p.id])).rows[0];
      if (!sc) {
        // pick a random day among the scheduled quiz days from today onwards
        const days = (await client.query('SELECT DISTINCT quiz_date FROM questions WHERE season_id=$1 AND quiz_date >= $2 ORDER BY quiz_date', [season, T.mvToday()])).rows.map(x => x.quiz_date);
        const lucky = days.length ? days[crypto.randomInt(days.length)] : T.mvToday();
        sc = (await client.query('INSERT INTO second_chances (season_id, participant_id, lucky_date) VALUES ($1,$2,$3) RETURNING *', [season, p.id, lucky])).rows[0];
      }
      if (!sc.granted_submission_id && !sc.used_at && sc.lucky_date <= T.mvToday()) {
        await client.query('UPDATE second_chances SET granted_submission_id=$1, granted_at=now() WHERE id=$2', [sub.id, sc.id]);
      }
    }
    await client.query('COMMIT');
    res.json({ ok: true, score, max: qs.reduce((s, q) => s + q.points, 0), results });
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally { client.release(); }
}));

// Lucky second chance: retry ONE wrong question of today, once per season
app.post('/api/retry', requireUser, wrap(async (req, res) => {
  const { questionId, answer } = req.body || {};
  const given = typeof answer === 'string' ? answer.trim() : '';
  if (!given || given.length > 500) return res.status(400).json({ error: MSG.all });
  const season = await activeSeasonId();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const sc = (await client.query('SELECT * FROM second_chances WHERE season_id=$1 AND participant_id=$2 FOR UPDATE', [season, req.user.id])).rows[0];
    const sub = sc && sc.granted_submission_id ? (await client.query('SELECT * FROM submissions WHERE id=$1', [sc.granted_submission_id])).rows[0] : null;
    if (!sc || !sub || sc.used_at || sub.quiz_date !== T.mvToday()) { await client.query('ROLLBACK'); return res.status(403).json({ error: MSG.noChance }); }
    const row = (await client.query('SELECT a.*, q.type, q.correct, q.alternatives, q.points FROM answers a JOIN questions q ON q.id=a.question_id WHERE a.submission_id=$1 AND a.question_id=$2', [sub.id, Number(questionId)])).rows[0];
    if (!row || row.is_correct) { await client.query('ROLLBACK'); return res.status(400).json({ error: MSG.noChance }); }
    if (row.type === 'mcq' && !['A', 'B', 'C', 'D'].includes(given.toUpperCase())) { await client.query('ROLLBACK'); return res.status(400).json({ error: MSG.all }); }
    if (given.toUpperCase() === String(row.answer_text || '').trim().toUpperCase()) { await client.query('ROLLBACK'); return res.status(400).json({ error: MSG.sameAnswer }); }
    const ok = isCorrect({ type: row.type, correct: row.correct, alternatives: row.alternatives }, given);
    const pts = ok ? halfPoints(row.points) : 0;
    await client.query('UPDATE second_chances SET used_at=now(), used_question_id=$1, used_correct=$2 WHERE id=$3', [row.question_id, ok, sc.id]);
    if (ok) await client.query('UPDATE answers SET answer_text=$1, is_correct=TRUE, points_awarded=$2, second_chance=TRUE WHERE id=$3', [given, pts, row.id]);
    await client.query('COMMIT');
    res.json({ ok: true, correct: ok, points: pts });
  } catch (e) { await client.query('ROLLBACK').catch(() => {}); throw e; } finally { client.release(); }
}));

// Answers and explanations of days that are already over (no participant data)
app.get('/api/previous', wrap(async (req, res) => {
  const season = await activeSeasonId();
  const r = await pool.query(
    `SELECT quiz_date, qnum, text, type, opt_a, opt_b, opt_c, opt_d, correct, explanation FROM questions
      WHERE season_id=$1 AND quiz_date < $2 ORDER BY quiz_date DESC, qnum LIMIT 60`, [season, T.mvToday()]);
  res.json(r.rows.map(q => ({ date: q.quiz_date, qnum: q.qnum, text: q.text,
    answer: q.type === 'mcq' ? ({ A: q.opt_a, B: q.opt_b, C: q.opt_c, D: q.opt_d }[q.correct]) : q.correct, explanation: q.explanation })));
}));

app.get('/api/leaderboard', wrap(async (req, res) => {
  const season = await activeSeasonId();
  let range = {};
  if (req.query.round) {
    const rd = (await pool.query('SELECT * FROM rounds WHERE id=$1 AND season_id=$2', [Number(req.query.round), season])).rows[0];
    if (!rd) return res.status(404).json({ error: 'Not found' });
    if (rd.kind === 'weekly') range = { start: rd.start_date, end: rd.end_date };
  }
  const lb = await leaderboard(season, range);
  res.set('Cache-Control', 'no-store');
  res.json(lb.map(({ id, ...rest }) => rest)); // no ids, no answers
}));

// ---------- public: rounds, prizes, draws, vouchers ----------
app.get('/api/rounds', wrap(async (req, res) => {
  const season = await activeSeasonId();
  const rounds = (await pool.query('SELECT * FROM rounds WHERE season_id=$1 ORDER BY (kind <> \'weekly\'), start_date, id', [season])).rows;
  const ids = rounds.map(r => r.id);
  const prizes = (await pool.query('SELECT round_id, place, amount_mvr, title, (image IS NOT NULL) AS has_image FROM prizes WHERE round_id = ANY($1) ORDER BY place', [ids])).rows;
  const wins = (await pool.query('SELECT d.round_id, d.place, d.score, d.method, p.name FROM draw_results d JOIN participants p ON p.id=d.participant_id WHERE d.round_id = ANY($1) ORDER BY d.place', [ids])).rows;
  res.set('Cache-Control', 'no-store');
  res.json({ today: T.mvToday(), rounds: rounds.map(r => ({
    id: r.id, kind: r.kind, name: r.name, start: r.start_date, end: r.end_date, status: r.status,
    prizes: prizes.filter(x => x.round_id === r.id).map(x => ({ place: x.place, amount: x.amount_mvr, title: x.title, hasImage: x.has_image })),
    winners: wins.filter(x => x.round_id === r.id).map(x => ({ place: x.place, name: x.name, score: x.score, method: x.method })),
  })) });
}));

app.get('/api/rounds/:id/draw', wrap(async (req, res) => {
  const id = Number(req.params.id);
  const r = (await pool.query("SELECT id, name, kind FROM rounds WHERE id=$1 AND status='drawn'", [id])).rows[0];
  if (!r) return res.status(404).json({ error: 'ޑރޯ އަދި ނުކުރެވެ.' });
  const steps = (await pool.query(
    `SELECT d.place, d.method, d.candidates, d.winner_index, d.score, p.name, pr.amount_mvr, pr.title, (pr.image IS NOT NULL) AS has_image
       FROM draw_results d JOIN participants p ON p.id=d.participant_id
       LEFT JOIN prizes pr ON pr.round_id=d.round_id AND pr.place=d.place
      WHERE d.round_id=$1 ORDER BY d.place DESC`, [id])).rows;
  res.set('Cache-Control', 'no-store');
  res.json({ round: r, steps: steps.map(s => ({ place: s.place, method: s.method, candidates: s.candidates, winnerIndex: s.winner_index, score: s.score, name: s.name,
    prize: { amount: s.amount_mvr, title: s.title, hasImage: s.has_image } })) });
}));

app.get('/api/prize-image/:round/:place', wrap(async (req, res) => {
  const r = await pool.query('SELECT image, image_mime FROM prizes WHERE round_id=$1 AND place=$2 AND image IS NOT NULL', [Number(req.params.round), Number(req.params.place)]);
  if (!r.rowCount) return res.status(404).end();
  res.set('Content-Type', r.rows[0].image_mime);
  res.set('Cache-Control', 'public, max-age=300');
  res.set('Content-Security-Policy', "default-src 'none'; sandbox");
  res.set('X-Content-Type-Options', 'nosniff');
  res.send(r.rows[0].image);
}));

app.get('/api/me/prizes', requireUser, wrap(async (req, res) => {
  const r = await pool.query(
    `SELECT d.voucher_code, d.place, d.redeemed_at, r.name AS round_name, pr.amount_mvr, pr.title
       FROM draw_results d JOIN rounds r ON r.id=d.round_id LEFT JOIN prizes pr ON pr.round_id=d.round_id AND pr.place=d.place
      WHERE d.participant_id=$1 ORDER BY r.start_date, d.place`, [req.user.id]);
  res.set('Cache-Control', 'no-store');
  res.json(r.rows.map(x => ({ code: x.voucher_code, place: x.place, roundName: x.round_name, amount: x.amount_mvr, title: x.title, redeemed: !!x.redeemed_at })));
}));

app.get('/api/voucher/:code', wrap(async (req, res) => {
  const code = String(req.params.code || '').toUpperCase();
  if (!/^FNM-[A-Z0-9]{8}$/.test(code)) return res.status(404).json({ error: MSG.noVoucher });
  const r = (await pool.query(
    `SELECT d.voucher_code, d.place, d.redeemed_at, p.name, r.id AS round_id, r.name AS round_name, r.kind, r.drawn_at, pr.amount_mvr, pr.title, (pr.image IS NOT NULL) AS has_image
       FROM draw_results d JOIN participants p ON p.id=d.participant_id JOIN rounds r ON r.id=d.round_id
       LEFT JOIN prizes pr ON pr.round_id=d.round_id AND pr.place=d.place WHERE d.voucher_code=$1`, [code])).rows[0];
  if (!r) return res.status(404).json({ error: MSG.noVoucher });
  res.set('Cache-Control', 'no-store');
  res.json({ code: r.voucher_code, name: r.name, roundId: r.round_id, roundName: r.round_name, kind: r.kind, place: r.place, amountMvr: r.amount_mvr, title: r.title,
    hasImage: r.has_image, drawnAt: r.drawn_at, redeemed: !!r.redeemed_at });
}));

function serveFile(kind) {
  return wrap(async (req, res) => {
    const r = await pool.query('SELECT mime, data FROM files WHERE kind=$1', [kind]);
    if (!r.rowCount) return res.status(404).end();
    res.set('Content-Type', r.rows[0].mime);
    res.set('Cache-Control', 'public, max-age=86400');
    res.set('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox");
    res.set('X-Content-Type-Options', 'nosniff');
    res.send(r.rows[0].data);
  });
}
app.get('/api/logo', serveFile('logo'));
app.get('/api/font', serveFile('font'));

// ---------- admin API ----------
const admin = express.Router();
app.use('/api/admin', admin);

admin.post('/login', loginLimiter, (req, res) => {
  const { username, password } = req.body || {};
  if (!auth.checkLogin(username || '', password || '')) return res.status(401).json({ error: 'ނަން ނުވަތަ ޕާސްވޯޑް ރަނގަޅެއް ނޫން' });
  auth.setSession(res);
  res.json({ ok: true });
});
admin.post('/logout', (req, res) => { auth.clearSession(res); res.json({ ok: true }); });
admin.use(auth.requireAdmin);
admin.get('/me', (req, res) => res.json({ ok: true }));

// participants
admin.get('/participants', wrap(async (req, res) => {
  res.json((await pool.query('SELECT id, name, is_active, (pin_hash IS NOT NULL) AS has_pin, (locked_until IS NOT NULL AND locked_until > now()) AS locked FROM participants ORDER BY is_active DESC, name')).rows);
}));
admin.post('/participants', wrap(async (req, res) => {
  const names = (Array.isArray(req.body.names) ? req.body.names : [req.body.name]).map(x => String(x || '').trim()).filter(Boolean);
  if (!names.length) return res.status(400).json({ error: 'Name is empty' });
  for (const n of names) {
    if (n.length > 80) return res.status(400).json({ error: 'Name too long' });
    await pool.query('INSERT INTO participants (name) VALUES ($1)', [n]);
  }
  res.json({ ok: true, added: names.length });
}));
admin.put('/participants/:id', wrap(async (req, res) => {
  const { name, is_active } = req.body || {};
  const cur = (await pool.query('SELECT * FROM participants WHERE id=$1', [Number(req.params.id)])).rows[0];
  if (!cur) return res.status(404).json({ error: 'Not found' });
  await pool.query('UPDATE participants SET name=$1, is_active=$2 WHERE id=$3', [
    typeof name === 'string' && name.trim() ? name.trim().slice(0, 80) : cur.name,
    typeof is_active === 'boolean' ? is_active : cur.is_active, cur.id]);
  res.json({ ok: true });
}));

// settings
admin.get('/settings', wrap(async (req, res) => res.json(await getSettings())));
admin.put('/settings', wrap(async (req, res) => {
  const b = req.body || {};
  const set = async (k, v) => pool.query('INSERT INTO settings (key,value) VALUES ($1,$2) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value', [k, v]);
  if (b.site_name !== undefined) await set('site_name', String(b.site_name).trim().slice(0, 80) || 'ފިނިފެންމަގޭ');
  if (b.ramadan_start !== undefined) {
    if (b.ramadan_start !== '' && !T.isValidDate(b.ramadan_start)) return res.status(400).json({ error: 'Ramadan start date must be YYYY-MM-DD' });
    await set('ramadan_start', b.ramadan_start);
  }
  if (b.salawath_target !== undefined) {
    const n = Number(b.salawath_target);
    if (!Number.isInteger(n) || n < 1 || n > 1000) return res.status(400).json({ error: 'Salawath count must be 1-1000' });
    await set('salawath_target', String(n));
  }
  res.json({ ok: true });
}));

// template + upload flow
admin.get('/template', wrap(async (req, res) => {
  const buf = await X.buildTemplate();
  res.set('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.set('Content-Disposition', 'attachment; filename="finifenmaagey-template.xlsx"');
  res.send(Buffer.from(buf));
}));

admin.post('/upload', upload.single('file'), wrap(async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'No file received' });
  if (!/\.xlsx$/i.test(req.file.originalname)) return res.status(400).json({ error: 'Please upload an .xlsx file' });
  const s = await getSettings();
  const parsed = await X.parseWorkbook(req.file.buffer, s.ramadan_start);
  const hash = crypto.createHash('sha256').update(req.file.buffer).digest('hex');
  const season = await activeSeasonId();
  const dup = (await pool.query('SELECT created_at FROM uploads WHERE file_hash=$1 AND confirmed ORDER BY id DESC LIMIT 1', [hash])).rows[0];
  const existing = [];
  for (const d of parsed.days) {
    const c = (await pool.query('SELECT count(*)::int AS n, (SELECT count(*)::int FROM submissions WHERE season_id=$1 AND quiz_date=$2) AS subs FROM questions WHERE season_id=$1 AND quiz_date=$2', [season, d.date])).rows[0];
    if (c.n) existing.push({ date: d.date, questions: c.n, submissions: c.subs });
  }
  let token = null;
  if (!parsed.errors.length) {
    token = crypto.randomBytes(24).toString('hex');
    await pool.query('INSERT INTO uploads (token, file_hash, filename, payload) VALUES ($1,$2,$3,$4)', [token, hash, req.file.originalname, JSON.stringify(parsed.rows)]);
  }
  res.json({ token, errors: parsed.errors, warnings: parsed.warnings, days: parsed.days, rows: parsed.rows.slice(0, 200),
    duplicateFile: dup ? dup.created_at : null, existing });
}));

admin.post('/upload/confirm', wrap(async (req, res) => {
  const { token, replace, allowDuplicate } = req.body || {};
  const up = (await pool.query('SELECT * FROM uploads WHERE token=$1', [String(token || '')])).rows[0];
  if (!up) return res.status(404).json({ error: 'Upload not found. Please upload the file again.' });
  if (up.confirmed) return res.status(409).json({ error: 'This upload was already published.' });
  const dup = (await pool.query('SELECT 1 FROM uploads WHERE file_hash=$1 AND confirmed AND id<>$2', [up.file_hash, up.id])).rowCount;
  if (dup && !allowDuplicate) return res.status(409).json({ error: 'This exact file was already uploaded before. Tick "upload again anyway" if you really want that.', code: 'duplicate_file' });
  const rows = up.payload;
  const season = await activeSeasonId();
  const dates = [...new Set(rows.map(r => r.date))];
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    for (const d of dates) {
      const ex = (await client.query('SELECT count(*)::int AS n FROM questions WHERE season_id=$1 AND quiz_date=$2', [season, d])).rows[0].n;
      if (ex) {
        const subs = (await client.query('SELECT count(*)::int AS n FROM submissions WHERE season_id=$1 AND quiz_date=$2', [season, d])).rows[0].n;
        if (!replace) { await client.query('ROLLBACK'); return res.status(409).json({ error: `${d} already has questions. Tick "replace" to overwrite.`, code: 'exists' }); }
        if (subs) { await client.query('ROLLBACK'); return res.status(409).json({ error: `${d} already has ${subs} submission(s), so it cannot be replaced. Edit single questions instead.`, code: 'has_submissions' }); }
        await client.query('DELETE FROM questions WHERE season_id=$1 AND quiz_date=$2', [season, d]);
      }
    }
    for (const r of rows) {
      await client.query(
        `INSERT INTO questions (season_id, quiz_date, qnum, text, type, opt_a, opt_b, opt_c, opt_d, correct, alternatives, points, difficulty, explanation, hint)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
        [season, r.date, r.qnum, r.text, r.type, r.a || null, r.b || null, r.c || null, r.d || null, r.correct, r.alts || null, r.points, r.difficulty || 'easy', r.explanation || null, r.hint || null]);
    }
    await client.query('UPDATE uploads SET confirmed=TRUE WHERE id=$1', [up.id]);
    await client.query('COMMIT');
    res.json({ ok: true, questions: rows.length, days: dates.length });
  } catch (e) { await client.query('ROLLBACK').catch(() => {}); throw e; } finally { client.release(); }
}));

// schedule + question editing
admin.get('/schedule', wrap(async (req, res) => {
  const season = await activeSeasonId();
  const r = await pool.query(
    `SELECT q.quiz_date, count(*)::int AS questions, sum(q.points)::int AS points,
            (SELECT count(*)::int FROM submissions s WHERE s.season_id=$1 AND s.quiz_date=q.quiz_date) AS submissions
       FROM questions q WHERE q.season_id=$1 GROUP BY q.quiz_date ORDER BY q.quiz_date`, [season]);
  res.json({ today: T.mvToday(), days: r.rows });
}));
admin.get('/questions', wrap(async (req, res) => {
  const season = await activeSeasonId();
  if (!T.isValidDate(String(req.query.date))) return res.status(400).json({ error: 'Bad date' });
  res.json((await pool.query('SELECT * FROM questions WHERE season_id=$1 AND quiz_date=$2 ORDER BY qnum', [season, req.query.date])).rows);
}));
admin.put('/questions/:id', wrap(async (req, res) => {
  const id = Number(req.params.id);
  const cur = (await pool.query('SELECT * FROM questions WHERE id=$1', [id])).rows[0];
  if (!cur) return res.status(404).json({ error: 'Not found' });
  const b = { ...cur, ...req.body };
  const errs = [];
  if (!String(b.text || '').trim()) errs.push('Question text is empty');
  if (!Number.isInteger(Number(b.points)) || b.points < 1 || b.points > 10) errs.push('Points must be 1-10');
  if (!T.LEVELS.includes(b.difficulty)) errs.push('Bad difficulty');
  if (b.type === 'mcq') {
    b.correct = String(b.correct).toUpperCase();
    if (!['A', 'B', 'C', 'D'].includes(b.correct) || !b['opt_' + b.correct.toLowerCase()]) errs.push('Correct answer must be a letter whose option is filled');
    if (!b.opt_a || !b.opt_b) errs.push('Option A and B are required');
  } else if (!String(b.correct || '').trim()) errs.push('Correct answer is empty');
  if (errs.length) return res.status(400).json({ error: errs.join('; ') });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      `UPDATE questions SET text=$1, opt_a=$2, opt_b=$3, opt_c=$4, opt_d=$5, correct=$6, alternatives=$7, points=$8, difficulty=$9, explanation=$10, hint=$11 WHERE id=$12`,
      [b.text.trim(), b.opt_a || null, b.opt_b || null, b.opt_c || null, b.opt_d || null, String(b.correct).trim(), b.alternatives || null, Number(b.points), b.difficulty, b.explanation || null, b.hint || null, id]);
    await rescoreQuestion(client, id); // existing (non-corrected) answers are re-marked with the new key/points
    await client.query('COMMIT');
  } catch (e) { await client.query('ROLLBACK').catch(() => {}); throw e; } finally { client.release(); }
  res.json({ ok: true });
}));
admin.delete('/questions/:id', wrap(async (req, res) => {
  await pool.query('DELETE FROM questions WHERE id=$1', [Number(req.params.id)]);
  res.json({ ok: true });
}));
admin.delete('/day/:date', wrap(async (req, res) => {
  if (!T.isValidDate(req.params.date)) return res.status(400).json({ error: 'Bad date' });
  const season = await activeSeasonId();
  const subs = (await pool.query('SELECT count(*)::int AS n FROM submissions WHERE season_id=$1 AND quiz_date=$2', [season, req.params.date])).rows[0].n;
  if (subs && req.query.force !== 'yes') return res.status(409).json({ error: `This day has ${subs} submission(s). Deleting removes their answers too.`, code: 'has_submissions' });
  await pool.query('DELETE FROM submissions WHERE season_id=$1 AND quiz_date=$2', [season, req.params.date]);
  await pool.query('DELETE FROM questions WHERE season_id=$1 AND quiz_date=$2', [season, req.params.date]);
  res.json({ ok: true });
}));

// submissions & corrections
admin.get('/submissions', wrap(async (req, res) => {
  const season = await activeSeasonId();
  if (!T.isValidDate(String(req.query.date))) return res.status(400).json({ error: 'Bad date' });
  const r = await pool.query(
    `SELECT s.id, p.name, s.submitted_at, COALESCE(SUM(a.points_awarded),0)::int AS score
       FROM submissions s JOIN participants p ON p.id=s.participant_id LEFT JOIN answers a ON a.submission_id=s.id
      WHERE s.season_id=$1 AND s.quiz_date=$2 GROUP BY s.id, p.name ORDER BY score DESC, p.name`, [season, req.query.date]);
  const max = (await pool.query('SELECT COALESCE(SUM(points),0)::int AS m FROM questions WHERE season_id=$1 AND quiz_date=$2', [season, req.query.date])).rows[0].m;
  const missing = (await pool.query(
    `SELECT name FROM participants WHERE is_active AND id NOT IN (SELECT participant_id FROM submissions WHERE season_id=$1 AND quiz_date=$2) ORDER BY name`, [season, req.query.date])).rows.map(x => x.name);
  res.json({ max, submissions: r.rows, notSubmitted: missing });
}));
admin.get('/submissions/:id', wrap(async (req, res) => {
  const r = await pool.query(
    `SELECT a.id, q.qnum, q.text, q.type, q.correct, q.alternatives, q.opt_a, q.opt_b, q.opt_c, q.opt_d, q.points AS max_points,
            a.answer_text, a.is_correct, a.points_awarded, a.overridden
       FROM answers a JOIN questions q ON q.id=a.question_id WHERE a.submission_id=$1 ORDER BY q.qnum`, [Number(req.params.id)]);
  res.json(r.rows);
}));
admin.put('/answers/:id', wrap(async (req, res) => {
  const id = Number(req.params.id);
  const row = (await pool.query('SELECT a.id, q.points FROM answers a JOIN questions q ON q.id=a.question_id WHERE a.id=$1', [id])).rows[0];
  if (!row) return res.status(404).json({ error: 'Not found' });
  const ok = !!req.body.is_correct;
  await pool.query('UPDATE answers SET is_correct=$1, points_awarded=$2, overridden=TRUE WHERE id=$3', [ok, ok ? row.points : 0, id]);
  res.json({ ok: true });
}));
admin.delete('/submissions/:id', wrap(async (req, res) => {
  await pool.query('DELETE FROM submissions WHERE id=$1', [Number(req.params.id)]);
  res.json({ ok: true });
}));

// leaderboard / seasons / export / backup
admin.get('/leaderboard', wrap(async (req, res) => {
  const season = Number(req.query.seasonId) || await activeSeasonId();
  res.json(await leaderboard(season));
}));
admin.get('/seasons', wrap(async (req, res) => res.json((await pool.query('SELECT id, name, is_active, created_at, archived_at FROM seasons ORDER BY id DESC')).rows)));
admin.post('/season/new', wrap(async (req, res) => {
  if ((req.body || {}).confirm !== 'RESET') return res.status(400).json({ error: 'Type RESET to confirm' });
  const name = String(req.body.name || '').trim().slice(0, 80) || `Season ${new Date().getFullYear()}`;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('UPDATE seasons SET is_active=FALSE, archived_at=now() WHERE is_active');
    await client.query('INSERT INTO seasons (name) VALUES ($1)', [name]);
    await client.query('COMMIT');
  } catch (e) { await client.query('ROLLBACK').catch(() => {}); throw e; } finally { client.release(); }
  res.json({ ok: true });
}));
admin.get('/export', wrap(async (req, res) => {
  const season = Number(req.query.seasonId) || await activeSeasonId();
  const lb = await leaderboard(season);
  const daily = (await pool.query(
    `SELECT s.quiz_date AS date, p.name, COALESCE(SUM(a.points_awarded),0)::int AS score,
            (SELECT COALESCE(SUM(points),0)::int FROM questions q WHERE q.season_id=s.season_id AND q.quiz_date=s.quiz_date) AS max
       FROM submissions s JOIN participants p ON p.id=s.participant_id LEFT JOIN answers a ON a.submission_id=s.id
      WHERE s.season_id=$1 GROUP BY s.id, p.name ORDER BY s.quiz_date, p.name`, [season])).rows;
  const subs = (await pool.query(
    `SELECT s.quiz_date AS date, p.name, q.qnum, q.text AS question, a.answer_text AS answer, a.is_correct AS correct, a.points_awarded AS points, a.overridden
       FROM answers a JOIN submissions s ON s.id=a.submission_id JOIN participants p ON p.id=s.participant_id JOIN questions q ON q.id=a.question_id
      WHERE s.season_id=$1 ORDER BY s.quiz_date, p.name, q.qnum`, [season])).rows;
  const buf = await X.buildExport({ leaderboard: lb, daily, submissions: subs });
  res.set('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.set('Content-Disposition', 'attachment; filename="finifenmaagey-results.xlsx"');
  res.send(Buffer.from(buf));
}));
admin.get('/backup', wrap(async (req, res) => {
  const out = { exported_at: new Date().toISOString() };
  for (const t of ['settings', 'seasons', 'questions', 'submissions', 'answers', 'hint_unlocks', 'second_chances', 'quotes', 'rounds', 'draw_results']) {
    out[t] = (await pool.query(`SELECT * FROM ${t}`)).rows;
  }
  out.participants = (await pool.query('SELECT id, name, is_active, created_at FROM participants')).rows; // PIN hashes are never exported
  out.prizes = (await pool.query('SELECT round_id, place, amount_mvr, title, (image IS NOT NULL) AS has_image FROM prizes')).rows;
  out.files = (await pool.query('SELECT kind, mime, filename, encode(data, \'base64\') AS data_base64 FROM files')).rows;
  res.set('Content-Disposition', `attachment; filename="finifenmaagey-backup-${T.mvToday()}.json"`);
  res.json(out);
}));

// logo / font
function fileUpload(kind, test) {
  return [upload.single('file'), wrap(async (req, res) => {
    const f = req.file;
    if (!f) return res.status(400).json({ error: 'No file received' });
    const mime = test(f);
    if (!mime) return res.status(400).json({ error: kind === 'logo' ? 'Logo must be PNG, JPG or SVG' : 'Font must be WOFF, WOFF2 or TTF' });
    await pool.query(
      `INSERT INTO files (kind, mime, filename, data) VALUES ($1,$2,$3,$4)
       ON CONFLICT (kind) DO UPDATE SET mime=EXCLUDED.mime, filename=EXCLUDED.filename, data=EXCLUDED.data, updated_at=now()`,
      [kind, mime, f.originalname.slice(0, 120), f.buffer]);
    res.json({ ok: true });
  })];
}
const hex = (b, n) => b.subarray(0, n).toString('hex');
admin.post('/logo', ...fileUpload('logo', f => {
  const h = hex(f.buffer, 4);
  if (h === '89504e47') return 'image/png';
  if (h.startsWith('ffd8ff')) return 'image/jpeg';
  const head = f.buffer.subarray(0, 600).toString('utf8').toLowerCase();
  if (/\.svg$/i.test(f.originalname) && head.includes('<svg')) return 'image/svg+xml';
  return null;
}));
admin.post('/font', ...fileUpload('font', f => {
  const h = hex(f.buffer, 4);
  if (h === '774f4646') return 'font/woff';
  if (h === '774f4632') return 'font/woff2';
  if (h === '00010000' || h === '74727565' || h === '4f54544f') return 'font/ttf';
  return null;
}));
admin.delete('/file/:kind', wrap(async (req, res) => {
  if (!['logo', 'font'].includes(req.params.kind)) return res.status(400).json({ error: 'Bad kind' });
  await pool.query('DELETE FROM files WHERE kind=$1', [req.params.kind]);
  res.json({ ok: true });
}));

// quotes
admin.get('/quotes', wrap(async (req, res) => res.json((await pool.query('SELECT * FROM quotes ORDER BY sort_order, id')).rows)));
admin.post('/quotes', wrap(async (req, res) => {
  const { arabic, dhivehi, source } = req.body || {};
  if (!String(dhivehi || '').trim()) return res.status(400).json({ error: 'Dhivehi text is empty' });
  const m = (await pool.query('SELECT COALESCE(MAX(sort_order),0)+1 AS n FROM quotes')).rows[0].n;
  await pool.query('INSERT INTO quotes (arabic, dhivehi, source, sort_order) VALUES ($1,$2,$3,$4)', [arabic || null, dhivehi.trim(), source || null, m]);
  res.json({ ok: true });
}));
admin.put('/quotes/:id', wrap(async (req, res) => {
  const { arabic, dhivehi, source } = req.body || {};
  if (!String(dhivehi || '').trim()) return res.status(400).json({ error: 'Dhivehi text is empty' });
  await pool.query('UPDATE quotes SET arabic=$1, dhivehi=$2, source=$3 WHERE id=$4', [arabic || null, dhivehi.trim(), source || null, Number(req.params.id)]);
  res.json({ ok: true });
}));
admin.delete('/quotes/:id', wrap(async (req, res) => {
  await pool.query('DELETE FROM quotes WHERE id=$1', [Number(req.params.id)]);
  res.json({ ok: true });
}));

// ---------- admin: PINs ----------
async function setPin(id, pin) {
  const { hash, salt } = await PIN.hashPin(pin);
  await pool.query('UPDATE participants SET pin_hash=$1, pin_salt=$2, pin_fails=0, locked_until=NULL, token_ver=token_ver+1 WHERE id=$3', [hash, salt, id]);
}
admin.post('/participants/:id/pin', wrap(async (req, res) => {
  const p = (await pool.query('SELECT id, name FROM participants WHERE id=$1', [Number(req.params.id)])).rows[0];
  if (!p) return res.status(404).json({ error: 'Not found' });
  const wanted = (req.body || {}).pin;
  const pin = wanted ? PIN.normPin(wanted) : PIN.randomPin();
  if (!pin) return res.status(400).json({ error: MSG.badPinFormat });
  await setPin(p.id, pin);
  res.json({ name: p.name, pin }); // shown once; only a scrambled hash is stored
}));
admin.post('/pins/generate-missing', wrap(async (req, res) => {
  const rows = (await pool.query('SELECT id, name FROM participants WHERE is_active AND pin_hash IS NULL ORDER BY name')).rows;
  const list = [];
  for (const p of rows) { const pin = PIN.randomPin(); await setPin(p.id, pin); list.push({ id: p.id, name: p.name, pin }); }
  res.json({ list });
}));
admin.post('/participants/:id/unlock', wrap(async (req, res) => {
  await pool.query('UPDATE participants SET pin_fails=0, locked_until=NULL WHERE id=$1', [Number(req.params.id)]);
  res.json({ ok: true });
}));

// ---------- admin: rounds, prizes, draws ----------
async function getRound(id) {
  return (await pool.query('SELECT * FROM rounds WHERE id=$1 AND season_id=$2', [id, await activeSeasonId()])).rows[0];
}
async function roundStandings(seasonId, r) {
  const params = [seasonId];
  let cond = '';
  if (r.kind !== 'grand') { cond = 'AND s.quiz_date >= $2::date AND s.quiz_date <= $3::date'; params.push(r.start_date, r.end_date); }
  return (await pool.query(
    `SELECT p.id, p.name, COALESCE(SUM(a.points_awarded),0)::int AS total
       FROM participants p JOIN submissions s ON s.participant_id=p.id AND s.season_id=$1 ${cond}
       JOIN answers a ON a.submission_id=s.id
      GROUP BY p.id, p.name HAVING COALESCE(SUM(a.points_awarded),0) > 0
      ORDER BY total DESC, p.name ASC`, params)).rows;
}
function cleanRound(b) {
  const name = String(b.name || '').trim().slice(0, 80);
  if (!name) return { error: 'Name is empty' };
  if (!T.isValidDate(b.start_date) || !T.isValidDate(b.end_date)) return { error: 'Dates must look like 2027-02-18' };
  if (b.start_date > b.end_date) return { error: 'The start date is after the end date' };
  return { kind: b.kind === 'grand' ? 'grand' : 'weekly', name, start: b.start_date, end: b.end_date };
}

admin.get('/rounds', wrap(async (req, res) => {
  const season = await activeSeasonId();
  const rounds = (await pool.query('SELECT * FROM rounds WHERE season_id=$1 ORDER BY (kind <> \'weekly\'), start_date, id', [season])).rows;
  const ids = rounds.map(r => r.id);
  const prizes = (await pool.query('SELECT round_id, place, amount_mvr, title, (image IS NOT NULL) AS has_image FROM prizes WHERE round_id = ANY($1)', [ids])).rows;
  const results = (await pool.query('SELECT d.round_id, d.place, d.score, d.method, d.voucher_code, d.redeemed_at, p.name FROM draw_results d JOIN participants p ON p.id=d.participant_id WHERE d.round_id = ANY($1) ORDER BY d.place', [ids])).rows;
  res.json({ today: T.mvToday(), rounds: rounds.map(r => ({
    ...r,
    prizes: [1, 2, 3].map(pl => { const x = prizes.find(z => z.round_id === r.id && z.place === pl); return { place: pl, amount_mvr: x ? x.amount_mvr : null, title: x ? x.title : null, has_image: x ? x.has_image : false }; }),
    results: results.filter(z => z.round_id === r.id).map(z => ({ place: z.place, name: z.name, score: z.score, method: z.method, code: z.voucher_code, redeemed: !!z.redeemed_at })),
  })) });
}));
admin.post('/rounds/generate', wrap(async (req, res) => {
  const s = await getSettings();
  if (!T.isValidDate(s.ramadan_start)) return res.status(400).json({ error: 'Set "Ramadan day 1" in the settings tab first.' });
  const season = await activeSeasonId();
  if ((await pool.query('SELECT 1 FROM rounds WHERE season_id=$1', [season])).rowCount) return res.status(409).json({ error: 'Rounds already exist. Edit or delete them instead.' });
  const names = ['ފުރަތަމަ ހަފްތާ', 'ދެވަނަ ހަފްތާ', 'ތިންވަނަ ހަފްތާ', 'ހަތަރުވަނަ ހަފްތާ'];
  const defs = names.map((n, i) => ['weekly', n, T.addDays(s.ramadan_start, i * 7), T.addDays(s.ramadan_start, i * 7 + 6)]);
  defs.push(['weekly', 'ފަސްވަނަ ހަފްތާ', T.addDays(s.ramadan_start, 28), T.addDays(s.ramadan_start, 29)]);
  defs.push(['grand', 'ބޮޑު ޖާއިޒާ (މުޅި ރަމަޟާން)', s.ramadan_start, T.addDays(s.ramadan_start, 29)]);
  for (const d of defs) await pool.query('INSERT INTO rounds (season_id, kind, name, start_date, end_date) VALUES ($1,$2,$3,$4,$5)', [season, ...d]);
  res.json({ ok: true, created: defs.length });
}));
admin.post('/rounds', wrap(async (req, res) => {
  const c = cleanRound(req.body || {});
  if (c.error) return res.status(400).json({ error: c.error });
  await pool.query('INSERT INTO rounds (season_id, kind, name, start_date, end_date) VALUES ($1,$2,$3,$4,$5)', [await activeSeasonId(), c.kind, c.name, c.start, c.end]);
  res.json({ ok: true });
}));
admin.put('/rounds/:id', wrap(async (req, res) => {
  const r = await getRound(Number(req.params.id));
  if (!r) return res.status(404).json({ error: 'Not found' });
  if (r.status === 'drawn') return res.status(409).json({ error: 'This round is already drawn. Reset the draw first.' });
  const c = cleanRound({ kind: r.kind, ...req.body });
  if (c.error) return res.status(400).json({ error: c.error });
  await pool.query('UPDATE rounds SET name=$1, start_date=$2, end_date=$3 WHERE id=$4', [c.name, c.start, c.end, r.id]);
  res.json({ ok: true });
}));
admin.delete('/rounds/:id', wrap(async (req, res) => {
  const r = await getRound(Number(req.params.id));
  if (!r) return res.status(404).json({ error: 'Not found' });
  if (r.status === 'drawn' && req.query.force !== 'yes') return res.status(409).json({ error: 'This round was already drawn. Deleting removes the winners and vouchers.', code: 'drawn' });
  await pool.query('DELETE FROM rounds WHERE id=$1', [r.id]);
  res.json({ ok: true });
}));

admin.put('/rounds/:id/prizes/:place', wrap(async (req, res) => {
  const r = await getRound(Number(req.params.id)); const place = Number(req.params.place);
  if (!r || ![1, 2, 3].includes(place)) return res.status(404).json({ error: 'Not found' });
  const b = req.body || {};
  const raw = b.amount_mvr === '' || b.amount_mvr === null || b.amount_mvr === undefined ? null : Number(b.amount_mvr);
  if (raw !== null && !(Number.isInteger(raw) && raw >= 0 && raw <= 10000000)) return res.status(400).json({ error: 'Amount must be a whole number in MVR' });
  const title = String(b.title || '').trim().slice(0, 120) || null;
  await pool.query('INSERT INTO prizes (round_id, place, amount_mvr, title) VALUES ($1,$2,$3,$4) ON CONFLICT (round_id, place) DO UPDATE SET amount_mvr=EXCLUDED.amount_mvr, title=EXCLUDED.title', [r.id, place, raw, title]);
  res.json({ ok: true });
}));
admin.post('/rounds/:id/prizes/:place/image', upload.single('file'), wrap(async (req, res) => {
  const r = await getRound(Number(req.params.id)); const place = Number(req.params.place);
  if (!r || ![1, 2, 3].includes(place)) return res.status(404).json({ error: 'Not found' });
  const f = req.file;
  if (!f) return res.status(400).json({ error: 'No file received' });
  if (f.size > 3 * 1024 * 1024) return res.status(400).json({ error: 'Image is too big (max 3 MB)' });
  const h = f.buffer.subarray(0, 4).toString('hex');
  const mime = h === '89504e47' ? 'image/png' : h.startsWith('ffd8ff') ? 'image/jpeg' : (f.buffer.subarray(0, 4).toString() === 'RIFF' && f.buffer.subarray(8, 12).toString() === 'WEBP') ? 'image/webp' : null;
  if (!mime) return res.status(400).json({ error: 'Prize image must be PNG, JPG or WEBP' });
  await pool.query('INSERT INTO prizes (round_id, place, image, image_mime) VALUES ($1,$2,$3,$4) ON CONFLICT (round_id, place) DO UPDATE SET image=EXCLUDED.image, image_mime=EXCLUDED.image_mime', [r.id, place, f.buffer, mime]);
  res.json({ ok: true });
}));
admin.delete('/rounds/:id/prizes/:place/image', wrap(async (req, res) => {
  await pool.query('UPDATE prizes SET image=NULL, image_mime=NULL WHERE round_id=$1 AND place=$2', [Number(req.params.id), Number(req.params.place)]);
  res.json({ ok: true });
}));

admin.get('/rounds/:id/standings', wrap(async (req, res) => {
  const r = await getRound(Number(req.params.id));
  if (!r) return res.status(404).json({ error: 'Not found' });
  const st = await roundStandings(r.season_id, r);
  const plan = st.length ? D.planDraw(st, () => 0).reverse().map(s => ({ place: s.place, method: s.method, candidates: s.candidates })) : [];
  res.json({ standings: st.map(x => ({ name: x.name, total: x.total })), plan });
}));
admin.post('/rounds/:id/draw', wrap(async (req, res) => {
  const r = await getRound(Number(req.params.id));
  if (!r) return res.status(404).json({ error: 'Not found' });
  if (r.status === 'drawn') return res.status(409).json({ error: 'Already drawn. Reset the draw first if you really need to redo it.' });
  if (r.end_date >= T.mvToday() && !(req.body || {}).force) return res.status(409).json({ code: 'not_finished', error: `This round ends on ${r.end_date}, so scores can still change.` });
  const st = await roundStandings(r.season_id, r);
  if (!st.length) return res.status(400).json({ error: 'Nobody has any points in this round yet.' });
  const steps = D.planDraw(st);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    for (const s of steps) {
      await client.query('INSERT INTO draw_results (round_id, place, participant_id, score, method, candidates, winner_index, voucher_code) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)',
        [r.id, s.place, s.participantId, s.score, s.method, JSON.stringify(s.candidates), s.winnerIndex, D.makeCode()]);
    }
    await client.query("UPDATE rounds SET status='drawn', drawn_at=now() WHERE id=$1", [r.id]);
    await client.query('COMMIT');
  } catch (e) { await client.query('ROLLBACK').catch(() => {}); throw e; } finally { client.release(); }
  res.json({ ok: true, places: steps.length, wheels: steps.filter(s => s.method === 'wheel').length });
}));
admin.post('/rounds/:id/reset-draw', wrap(async (req, res) => {
  const r = await getRound(Number(req.params.id));
  if (!r) return res.status(404).json({ error: 'Not found' });
  if ((req.body || {}).confirm !== 'RESET') return res.status(400).json({ error: 'Type RESET to confirm' });
  await pool.query('DELETE FROM draw_results WHERE round_id=$1', [r.id]);
  await pool.query("UPDATE rounds SET status='open', drawn_at=NULL WHERE id=$1", [r.id]);
  res.json({ ok: true });
}));
admin.put('/rounds/:id/results/:place/redeemed', wrap(async (req, res) => {
  const on = !!(req.body || {}).redeemed;
  await pool.query('UPDATE draw_results SET redeemed_at = CASE WHEN $1::boolean THEN now() ELSE NULL END WHERE round_id=$2 AND place=$3', [on, Number(req.params.id), Number(req.params.place)]);
  res.json({ ok: true });
}));

// ---------- static + errors ----------
app.get('/healthz', (req, res) => res.send('ok'));
app.use(express.static(path.join(__dirname, 'public'), {
  setHeaders: (res, file) => { // pages/scripts are always re-checked, so updates show immediately; fonts may be cached
    res.setHeader('Cache-Control', /\.(woff2?|ttf)$/.test(file) ? 'public, max-age=86400' : 'no-cache');
  },
}));
app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));
app.use((err, req, res, next) => {
  if (err instanceof multer.MulterError) return res.status(400).json({ error: 'File too large (max 6 MB)' });
  console.error(err);
  res.status(500).json({ error: MSG.generic });
});

const PORT = process.env.PORT || 3000;
if (require.main === module) {
  init().then(() => app.listen(PORT, () => console.log(`Finifenmaagey running on port ${PORT}`)))
    .catch(e => { console.error('Startup failed:', e.message); process.exit(1); });
}
module.exports = { app, init };
