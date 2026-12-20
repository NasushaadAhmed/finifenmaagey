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

async function leaderboard(seasonId) {
  const r = await pool.query(
    `SELECT p.id, p.name,
            COALESCE(SUM(a.points_awarded),0)::int AS total,
            COUNT(DISTINCT s.id)::int AS rounds
       FROM participants p
       LEFT JOIN submissions s ON s.participant_id = p.id AND s.season_id = $1
       LEFT JOIN answers a ON a.submission_id = s.id
      WHERE p.is_active OR s.id IS NOT NULL
      GROUP BY p.id, p.name
     ORDER BY total DESC, rounds DESC, p.name ASC`, [seasonId]);
  let rank = 0, prev = null;
  return r.rows.map((x, i) => {
    if (prev === null || x.total !== prev) { rank = i + 1; prev = x.total; }
    return { rank, name: x.name, total: x.total, rounds: x.rounds, id: x.id };
  });
}

async function rescoreQuestion(client, qid) {
  const q = (await client.query('SELECT * FROM questions WHERE id=$1', [qid])).rows[0];
  if (!q) return;
  const a = await client.query('SELECT id, answer_text FROM answers WHERE question_id=$1 AND NOT overridden', [qid]);
  for (const row of a.rows) {
    const ok = isCorrect({ type: q.type, correct: q.correct, alternatives: q.alternatives }, row.answer_text);
    await client.query('UPDATE answers SET is_correct=$1, points_awarded=$2 WHERE id=$3', [ok, ok ? q.points : 0, row.id]);
  }
}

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

app.get('/api/quiz', wrap(async (req, res) => {
  const pid = Number(req.query.participantId);
  const p = (await pool.query('SELECT id FROM participants WHERE id=$1 AND is_active', [pid])).rows[0];
  if (!p) return res.status(404).json({ error: MSG.noName });
  const qs = await todaysQuestions();
  res.set('Cache-Control', 'no-store');
  if (!qs.length) return res.json({ available: false, date: T.mvToday(), message: MSG.noQuiz });
  const season = await activeSeasonId();
  const sub = (await pool.query('SELECT id FROM submissions WHERE season_id=$1 AND participant_id=$2 AND quiz_date=$3', [season, pid, T.mvToday()])).rows[0];
  if (sub) {
    const a = await pool.query('SELECT question_id, is_correct, points_awarded FROM answers WHERE submission_id=$1', [sub.id]);
    const total = a.rows.reduce((s, x) => s + x.points_awarded, 0);
    return res.json({ available: true, date: T.mvToday(), submitted: true, score: total, max: qs.reduce((s, q) => s + q.points, 0),
      results: a.rows.map(x => ({ questionId: x.question_id, correct: x.is_correct, points: x.points_awarded })) });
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

app.post('/api/hint', wrap(async (req, res) => {
  const { participantId, questionId, count } = req.body || {};
  const s = await getSettings();
  const target = Number(s.salawath_target) || 10;
  if (!Number.isInteger(count) || count < target) return res.status(403).json({ error: MSG.hintLocked });
  const qs = await todaysQuestions();
  const q = qs.find(x => x.id === Number(questionId));
  const p = (await pool.query('SELECT id FROM participants WHERE id=$1 AND is_active', [Number(participantId)])).rows[0];
  if (!q || !p) return res.status(404).json({ error: MSG.noName });
  const season = await activeSeasonId();
  const done = (await pool.query('SELECT 1 FROM submissions WHERE season_id=$1 AND participant_id=$2 AND quiz_date=$3', [season, p.id, T.mvToday()])).rowCount;
  if (done) return res.status(409).json({ error: MSG.already });
  if (!q.hint) return res.json({ hint: null });
  await pool.query('INSERT INTO hint_unlocks (participant_id, question_id, count) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [p.id, q.id, count]);
  res.json({ hint: q.hint });
}));

app.post('/api/submit', wrap(async (req, res) => {
  const { participantId, answers } = req.body || {};
  const p = (await pool.query('SELECT id FROM participants WHERE id=$1 AND is_active', [Number(participantId)])).rows[0];
  if (!p) return res.status(404).json({ error: MSG.noName });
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
    await client.query('COMMIT');
    res.json({ ok: true, score, max: qs.reduce((s, q) => s + q.points, 0), results });
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally { client.release(); }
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
  const lb = await leaderboard(season);
  res.set('Cache-Control', 'no-store');
  res.json(lb.map(({ id, ...rest }) => rest)); // no ids, no answers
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
  res.json((await pool.query('SELECT id, name, is_active FROM participants ORDER BY is_active DESC, name')).rows);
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
  for (const t of ['settings', 'seasons', 'participants', 'questions', 'submissions', 'answers', 'hint_unlocks', 'quotes']) {
    out[t] = (await pool.query(`SELECT * FROM ${t}`)).rows;
  }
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

// ---------- static + errors ----------
app.get('/healthz', (req, res) => res.send('ok'));
app.use(express.static(path.join(__dirname, 'public'), { maxAge: '1h' }));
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
