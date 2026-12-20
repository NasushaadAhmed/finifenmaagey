const { Pool, types } = require('pg');
types.setTypeParser(1082, v => v); // keep DATE columns as plain "YYYY-MM-DD" strings (no timezone shifting)

const url = process.env.DATABASE_URL;
if (!url) {
  console.error('DATABASE_URL is missing. See README.md (Step 2).');
  process.exit(1);
}

// Hosted Postgres (Neon, Supabase, Render) needs SSL. Local test databases do not.
const isLocal = /localhost|127\.0\.0\.1|\/tmp\//.test(url);
const pool = new Pool({
  connectionString: url,
  ssl: isLocal || process.env.DATABASE_SSL === 'false' ? false : { rejectUnauthorized: false },
  max: 10,
});

const SCHEMA = `
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS seasons (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  archived_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS participants (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS questions (
  id SERIAL PRIMARY KEY,
  season_id INT NOT NULL REFERENCES seasons(id),
  quiz_date DATE NOT NULL,
  qnum INT NOT NULL,
  text TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('mcq','direct')),
  opt_a TEXT, opt_b TEXT, opt_c TEXT, opt_d TEXT,
  correct TEXT NOT NULL,
  alternatives TEXT,
  points INT NOT NULL DEFAULT 1,
  difficulty TEXT NOT NULL DEFAULT 'easy',
  explanation TEXT,
  hint TEXT,
  UNIQUE (season_id, quiz_date, qnum)
);

CREATE TABLE IF NOT EXISTS submissions (
  id SERIAL PRIMARY KEY,
  season_id INT NOT NULL REFERENCES seasons(id),
  participant_id INT NOT NULL REFERENCES participants(id),
  quiz_date DATE NOT NULL,
  submitted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (season_id, participant_id, quiz_date)
);

CREATE TABLE IF NOT EXISTS answers (
  id SERIAL PRIMARY KEY,
  submission_id INT NOT NULL REFERENCES submissions(id) ON DELETE CASCADE,
  question_id INT NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
  answer_text TEXT,
  is_correct BOOLEAN NOT NULL DEFAULT FALSE,
  points_awarded INT NOT NULL DEFAULT 0,
  overridden BOOLEAN NOT NULL DEFAULT FALSE,
  UNIQUE (submission_id, question_id)
);

CREATE TABLE IF NOT EXISTS hint_unlocks (
  participant_id INT NOT NULL REFERENCES participants(id),
  question_id INT NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
  count INT NOT NULL,
  unlocked_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (participant_id, question_id)
);

CREATE TABLE IF NOT EXISTS files (
  kind TEXT PRIMARY KEY,            -- 'logo' or 'font'
  mime TEXT NOT NULL,
  filename TEXT,
  data BYTEA NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS quotes (
  id SERIAL PRIMARY KEY,
  arabic TEXT,
  dhivehi TEXT NOT NULL,
  source TEXT,
  sort_order INT NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS uploads (
  id SERIAL PRIMARY KEY,
  token TEXT UNIQUE NOT NULL,
  file_hash TEXT NOT NULL,
  filename TEXT,
  payload JSONB NOT NULL,
  confirmed BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
`;

async function init() {
  await pool.query(SCHEMA);
  const s = await pool.query('SELECT id FROM seasons WHERE is_active LIMIT 1');
  if (!s.rowCount) await pool.query("INSERT INTO seasons (name) VALUES ('Ramadan')");
  const defaults = {
    site_name: 'ފިނިފެންމަގޭ',
    ramadan_start: '',
    salawath_target: '10',
  };
  for (const [k, v] of Object.entries(defaults)) {
    await pool.query('INSERT INTO settings (key, value) VALUES ($1,$2) ON CONFLICT (key) DO NOTHING', [k, v]);
  }
  const q = await pool.query('SELECT count(*)::int AS n FROM quotes');
  if (q.rows[0].n === 0) {
    const seed = require('./quotes-seed');
    let i = 0;
    for (const x of seed) {
      await pool.query('INSERT INTO quotes (arabic, dhivehi, source, sort_order) VALUES ($1,$2,$3,$4)', [x.arabic, x.dhivehi, x.source, i++]);
    }
  }
}

async function getSettings() {
  const r = await pool.query('SELECT key, value FROM settings');
  return Object.fromEntries(r.rows.map(x => [x.key, x.value]));
}
async function activeSeasonId() {
  const r = await pool.query('SELECT id FROM seasons WHERE is_active ORDER BY id DESC LIMIT 1');
  return r.rows[0].id;
}

module.exports = { pool, init, getSettings, activeSeasonId };
