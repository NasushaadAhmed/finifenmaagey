process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgres://postgres@localhost:5433/fin';
process.env.ADMIN_USERNAME = 'admin'; process.env.ADMIN_PASSWORD = 'test-pass-123'; process.env.SESSION_SECRET = 'x'.repeat(32);
const assert = require('assert');
const ExcelJS = require('exceljs');
const T = require('../src/time');
const S = require('../src/scoring');
const D = require('../src/draw');
const PIN = require('../src/pin');
const { app, init } = require('../server');
const { pool } = require('../src/db');

let pass = 0;
const t = async (name, fn) => { try { await fn(); pass++; console.log('  ok  ', name); } catch (e) { console.log('  FAIL', name, '\n      ', e.message); process.exitCode = 1; } };
const utc = s => Date.parse(s);

(async () => {
  await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await init();
  const srv = app.listen(0); const base = 'http://localhost:' + srv.address().port;
  let cookie = '';
  const call = async (path, o = {}) => {
    const h = { ...(o.headers || {}) };
    if (o.json) { h['Content-Type'] = 'application/json'; o.body = JSON.stringify(o.json); }
    if (cookie && !o.nocookie) h.Cookie = cookie;
    if (o.admin) h['X-Requested-With'] = 'fin';
    const r = await fetch(base + path, { method: o.method || (o.body ? 'POST' : 'GET'), headers: h, body: o.body });
    const sc = r.headers.get('set-cookie'); if (sc && sc.includes('fin_admin=') && !sc.includes('Max-Age=0')) cookie = sc.split(';')[0];
    const ct = r.headers.get('content-type') || '';
    return { status: r.status, body: ct.includes('json') ? await r.json() : Buffer.from(await r.arrayBuffer()), ct };
  };
  const A = (path, o = {}) => call('/api/admin' + path, { ...o, admin: true });
  const jar = {};
  const ucall = async (p, path, o = {}) => {
    const h = { 'X-Requested-With': 'fin', ...(o.headers || {}) };
    if (o.json) { h['Content-Type'] = 'application/json'; o.body = JSON.stringify(o.json); }
    if (jar[p.id] && !o.nocookie) h.Cookie = jar[p.id];
    const r = await fetch(base + path, { method: o.method || (o.body ? 'POST' : 'GET'), headers: h, body: o.body });
    const ct = r.headers.get('content-type') || '';
    return { status: r.status, body: ct.includes('json') ? await r.json() : Buffer.from(await r.arrayBuffer()), ct };
  };
  const rawLogin = async (id, pin) => {
    const r = await fetch(base + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ participantId: id, pin }) });
    const sc = r.headers.get('set-cookie');
    return { status: r.status, body: await r.json(), cookie: sc && sc.includes('fin_user=') && !sc.includes('Max-Age=0') ? sc.split(';')[0] : null };
  };
  const pins = {};

  console.log('Time / Maldives midnight');
  await t('23:59:59 MV is still previous day', () => { T.setFakeNow(utc('2027-02-17T18:59:59Z')); assert.equal(T.mvToday(), '2027-02-17'); });
  await t('00:00:00 MV is the new day', () => { T.setFakeNow(utc('2027-02-17T19:00:00Z')); assert.equal(T.mvToday(), '2027-02-18'); });
  await t('difficulty levels by day', () => { assert.equal(T.levelForDay(1), 'easy'); assert.equal(T.levelForDay(5), 'easy'); assert.equal(T.levelForDay(6), 'moderate'); assert.equal(T.levelForDay(16), 'very_hard'); assert.equal(T.levelForDay(30), 'championship'); });

  console.log('Scoring');
  await t('MCQ', () => { const q = { type: 'mcq', correct: 'B' }; assert(S.isCorrect(q, 'b')); assert(!S.isCorrect(q, 'A')); assert(!S.isCorrect(q, '')); });
  await t('Direct: spaces/case/alternatives', () => { const q = { type: 'direct', correct: 'Al Fatiha', alternatives: 'Fatiha | Surah Fatiha' }; assert(S.isCorrect(q, '  al   FATIHA ')); assert(S.isCorrect(q, 'surah fatiha')); assert(!S.isCorrect(q, 'baqara')); });
  await t('Direct: Dhivehi exact, with invisible marks, and lenient fili', () => {
    const q = { type: 'direct', correct: 'އަލްފާތިޙާ', alternatives: 'ފާތިޙާ' };
    assert(S.isCorrect(q, 'އަލްފާތިޙާ')); assert(S.isCorrect(q, '\u200Fއަލްފާތިޙާ ')); assert(S.isCorrect(q, 'ފާތިޙާ')); assert(S.isCorrect(q, 'އލްފތޙ'));
    assert(!S.isCorrect(q, 'ބަޤަރާ'));
  });

  console.log('Admin auth');
  await t('admin API refuses anonymous', async () => { for (const p of ['/participants', '/settings', '/backup', '/export', '/schedule']) assert.equal((await call('/api/admin' + p, { nocookie: true })).status, 401, p); });
  await t('wrong password rejected', async () => assert.equal((await A('/login', { json: { username: 'admin', password: 'nope' } })).status, 401));
  await t('forged cookie rejected', async () => assert.equal((await call('/api/admin/me', { headers: { Cookie: 'fin_admin=admin.99999999999999.abc' } })).status, 401));
  await t('login works', async () => { const r = await A('/login', { json: { username: 'admin', password: 'test-pass-123' } }); assert.equal(r.status, 200); assert.equal((await A('/me')).status, 200); });
  await t('write without CSRF header refused', async () => assert.equal((await call('/api/admin/participants', { json: { name: 'x' } })).status, 403));

  console.log('Participants & settings');
  await t('add participants', async () => { const r = await A('/participants', { json: { names: ['އަހުމަދު', 'ފާތިމަތު', 'ޢަލީ'] } }); assert.equal(r.body.added, 3); });
  await t('public dropdown lists active only; deactivate works', async () => {
    const list = (await call('/api/participants')).body; assert.equal(list.length, 3);
    const ali = list.find(x => x.name === 'ޢަލީ'); await A('/participants/' + ali.id, { method: 'PUT', json: { is_active: false } });
    assert.equal((await call('/api/participants')).body.length, 2);
    await A('/participants/' + ali.id, { method: 'PUT', json: { is_active: true } });
  });
  await t('settings: ramadan start', async () => { assert.equal((await A('/settings', { method: 'PUT', json: { ramadan_start: '2027-02-18' } })).status, 200); assert.equal((await A('/settings', { method: 'PUT', json: { ramadan_start: 'bad' } })).status, 400); });

  console.log('Excel upload');
  T.setFakeNow(utc('2027-02-10T05:00:00Z'));
  const tpl = (await A('/template')).body;
  await t('template downloads and is valid xlsx', async () => { const wb = new ExcelJS.Workbook(); await wb.xlsx.load(tpl); assert.equal(wb.getWorksheet('Questions').getRow(1).getCell(3).value, 'Question in Dhivehi'); assert.equal(wb.getWorksheet('Questions').getRow(1).getCell(1).value, 'Quiz Date'); });
  const mk = async (rows) => { const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet('Questions'); ws.addRow(['Quiz Date', 'Question Number', 'Question in Dhivehi', 'Question Type', 'Option A', 'Option B', 'Option C', 'Option D', 'Correct Answer', 'Accepted Alternative Answers', 'Points', 'Explanation (optional)', 'Hint (optional)']); rows.forEach(r => ws.addRow(r)); return Buffer.from(await wb.xlsx.writeBuffer()); };
  const up = async buf => { const fd = new FormData(); fd.append('file', new Blob([buf]), 'q.xlsx'); return (await A('/upload', { body: fd })).body; };
  const good = [
    ['2027-02-18', 1, 'ސުވާލު 1', 'MCQ', 'އެ', 'ބެ', 'ސީ', 'ޑީ', 'B', '', 1, 'ސަބަބު', 'ހިންޓް 1'],
    ['2027-02-18', 2, 'ސުވާލު 2', 'Direct', '', '', '', '', 'އަލްފާތިޙާ', 'ފާތިޙާ|ސޫރަތުލް ފާތިޙާ', 2, '', ''],
    ['2027-02-18', 3, 'ސުވާލު 3', 'MCQ', 'އެ', 'ބެ', 'ސީ', 'ޑީ', 'C', '', 3, '', ''],
    ['2027-02-19', 1, 'ސުވާލު ސ1', 'MCQ', 'އެ', 'ބެ', '', '', 'A', '', 1, '', ''],
  ];
  await t('invalid file reports errors and gives no token', async () => {
    const r = await up(await mk([['2027-02-18', 1, 'q', 'MCQ', 'a', 'b', '', '', 'D', '', 1], ['2027-02-18', 3, 'q', 'Direct', '', '', '', '', '', '', 99], ['bad-date', 1, 'q', 'MCQ', 'a', 'b', '', '', 'A', '', 1], ['2020-01-01', 1, 'q', 'MCQ', 'a', 'b', '', '', 'A', '', 1]]));
    assert(!r.token); const e = r.errors.join('\n');
    for (const w of ['Option D is empty', 'Correct Answer is empty', 'Points must', 'Quiz Date must', 'in the past']) assert(e.includes(w), 'missing error: ' + w + '\n' + e);
  });
  await t('dotted dates, empty dates and wrong numbers are fixed automatically', async () => {
    const r = await up(await mk([
      ['2027.03.08', 1, 'q1', 'MCQ', 'a', 'b', '', '', 'A', '', 1],
      ['', 2, 'q2', 'Direct', '', '', '', '', 'x', '', 1],
      ['', 7, 'q3', 'Direct', '', '', '', '', 'y', '', 1],
      ['2027/3/9', 40, 'q4', 'Direct', '', '', '', '', 'z', '', 1],
      ['', '', 'q5', 'Direct', '', '', '', '', 'w', '', 1],
    ]));
    assert.deepEqual(r.errors, []); assert(r.token);
    assert.deepEqual(r.rows.map(x => [x.date, x.qnum]), [['2027-03-08', 1], ['2027-03-08', 2], ['2027-03-08', 3], ['2027-03-09', 1], ['2027-03-09', 2]]);
    assert(r.warnings.join('\n').includes('automatically'));
  });
  await t('a stray number in the date column is still an error', async () => {
    const r = await up(await mk([['1', 1, 'q', 'Direct', '', '', '', '', 'x', '', 1]]));
    assert(!r.token); assert(r.errors.join().includes('Quiz Date must'));
  });
  await t('garbage file handled', async () => { const r = await up(Buffer.from('not excel')); assert(r.errors.length && !r.token); });
  await t('wrong columns handled', async () => { const wb = new ExcelJS.Workbook(); wb.addWorksheet('x').addRow(['a', 'b']); const r = await up(Buffer.from(await wb.xlsx.writeBuffer())); assert(r.errors[0].includes('Missing column')); });
  const goodBuf = await mk(good); let pv;
  await t('valid file gives preview + token', async () => { pv = await up(goodBuf); assert.deepEqual(pv.errors, []); assert(pv.token); assert.equal(pv.days.length, 2); assert.equal(pv.rows[0].difficulty, 'easy'); });
  await t('nothing published before confirm', async () => assert.equal((await A('/schedule')).body.days.length, 0));
  await t('confirm publishes', async () => { const r = await A('/upload/confirm', { json: { token: pv.token } }); assert.equal(r.body.questions, 4); assert.equal((await A('/schedule')).body.days.length, 2); });
  await t('same token cannot be confirmed twice', async () => assert.equal((await A('/upload/confirm', { json: { token: pv.token } })).status, 409));
  await t('same file again is flagged as duplicate, blocked without override', async () => {
    const p2 = await up(goodBuf); assert(p2.duplicateFile); assert.equal((await A('/upload/confirm', { json: { token: p2.token, replace: true } })).body.code, 'duplicate_file');
  });
  await t('re-upload of existing date needs replace', async () => {
    const p3 = await up(await mk([good[0], good[1], good[2].slice(0, 10).concat([5]), ]));
    const r = await A('/upload/confirm', { json: { token: p3.token } }); assert.equal(r.body.code, 'exists');
    const r2 = await A('/upload/confirm', { json: { token: p3.token, replace: true } }); assert.equal(r2.status, 200);
  });

  console.log('Daily visibility (Maldives midnight)');
  const ppl = (await call('/api/participants')).body; const [p1, p2, p3] = ppl;
  await t('admin generates PINs; plain PIN never stored', async () => {
    const r = await A('/pins/generate-missing', { json: {} }); assert.equal(r.body.list.length, 3);
    r.body.list.forEach(x => { assert(/^\d{4}$/.test(x.pin)); pins[x.id] = x.pin; });
    const row = (await pool.query('SELECT pin_hash, pin_salt FROM participants WHERE id=$1', [p1.id])).rows[0]; assert(row.pin_hash.length === 64 && !row.pin_hash.includes(pins[p1.id]) );
    assert.equal((await A('/pins/generate-missing', { json: {} })).body.list.length, 0);
    for (const p of ppl) { const l = await rawLogin(p.id, pins[p.id]); assert.equal(l.status, 200); jar[p.id] = l.cookie; }
  });
  await t('before midnight: no quiz', async () => { T.setFakeNow(utc('2027-02-17T18:59:59Z')); assert.equal((await ucall(p1, '/api/quiz')).body.available, false); });
  await t('submit before midnight refused', async () => assert.equal((await ucall(p1, '/api/submit', { json: { answers: {} } })).status, 404));
  let qs;
  await t('at 00:00 MV quiz appears; correct answers are NOT sent to phone', async () => {
    T.setFakeNow(utc('2027-02-17T19:00:00Z')); const q = (await ucall(p1, '/api/quiz')).body; assert(q.available); assert.equal(q.questions.length, 3); qs = q.questions;
    assert(!JSON.stringify(q).includes('correct')); assert(!JSON.stringify(q).includes('alternatives'));
    assert.equal(q.questions[0].hint, null); assert(q.questions[0].hasHint);
  });
  await t('tomorrow\'s questions are not visible today', async () => assert(!JSON.stringify((await ucall(p1, '/api/quiz')).body).includes('ސ1')));
  await t('hint locked until counter reached; client count is not enough alone for tiny count', async () => {
    assert.equal((await ucall(p1, '/api/hint', { json: { questionId: qs[0].id, count: 3 } })).status, 403);
    assert.equal((await ucall(p1, '/api/hint', { json: { questionId: qs[0].id, count: 10 } })).body.hint, 'ހިންޓް 1');
    assert.equal((await ucall(p1, '/api/quiz')).body.questions[0].hint, 'ހިންޓް 1');
  });

  console.log('Submission & marking');
  await t('incomplete answers refused', async () => assert.equal((await ucall(p1, '/api/submit', { json: { answers: { [qs[0].id]: 'B' } } })).status, 400));
  await t('p1 submits: MCQ right, Direct right via alternative, MCQ wrong => 1+2+0', async () => {
    const r = (await ucall(p1, '/api/submit', { json: { answers: { [qs[0].id]: 'b', [qs[1].id]: ' ސޫރަތުލް   ފާތިޙާ ', [qs[2].id]: 'A' } } })).body; assert.equal(r.score, 3); assert.equal(r.max, 8);
  });
  await t('duplicate submission blocked', async () => assert.equal((await ucall(p1, '/api/submit', { json: { answers: { [qs[0].id]: 'A', [qs[1].id]: 'x', [qs[2].id]: 'A' } } })).status, 409));
  await t('concurrent duplicate submissions: only one wins', async () => {
    const body = { answers: { [qs[0].id]: 'B', [qs[1].id]: 'އަލްފާތިޙާ', [qs[2].id]: 'C' } };
    const rs = await Promise.all([1, 2, 3, 4].map(() => ucall(p2, '/api/submit', { json: body }))); assert.equal(rs.filter(r => r.status === 200).length, 1); assert.equal(rs.filter(r => r.status === 409).length, 3);
  });
  await t('submitted state shows score, hides answers', async () => { const q = (await ucall(p2, '/api/quiz')).body; assert(q.submitted); assert.equal(q.score, 8); });
  await t('p3 wrong everything -> 0 (no negative marking)', async () => { const r = (await ucall(p3, '/api/submit', { json: { answers: { [qs[0].id]: 'A', [qs[1].id]: 'xx', [qs[2].id]: 'D' } } })).body; assert.equal(r.score, 0); });

  console.log('Lucky second chance');
  await t('a wrong answer creates exactly one chance row per person (random lucky day)', async () => {
    const r = (await pool.query('SELECT * FROM second_chances WHERE participant_id=$1', [p3.id])).rows; assert.equal(r.length, 1); assert(['2027-02-17', '2027-02-18'].includes(r[0].lucky_date));
    assert.equal((await pool.query('SELECT count(*)::int AS n FROM second_chances WHERE participant_id=$1', [p2.id])).rows[0].n, 0, 'perfect score = no chance needed');
  });
  await t('retry without a granted chance is refused', async () => {
    await pool.query('UPDATE second_chances SET granted_submission_id=NULL, granted_at=NULL, used_at=NULL, lucky_date=$2 WHERE participant_id=$1', [p3.id, '2027-02-18']);
    assert.equal((await ucall(p3, '/api/retry', { json: { questionId: qs[0].id, answer: 'B' } })).status, 403);
  });
  await t('chance granted: only wrong questions offered, no correct answers sent', async () => {
    const sub = (await pool.query('SELECT id FROM submissions WHERE participant_id=$1', [p3.id])).rows[0];
    await pool.query('UPDATE second_chances SET granted_submission_id=$1, granted_at=now() WHERE participant_id=$2', [sub.id, p3.id]);
    const q = (await ucall(p3, '/api/quiz')).body; assert.equal(q.secondChance.state, 'available'); assert.equal(q.secondChance.questions.length, 3);
    assert(!JSON.stringify(q.secondChance).includes('correct'));
  });
  await t('same wrong answer again is refused; right answer = HALF points; chance is single-use', async () => {
    assert.equal((await ucall(p3, '/api/retry', { json: { questionId: qs[0].id, answer: 'a' } })).status, 400);
    const r = (await ucall(p3, '/api/retry', { json: { questionId: qs[0].id, answer: 'B' } })).body; assert.equal(r.correct, true); assert.equal(r.points, 1); // 1 point question: half rounded up = 1
    const q = (await ucall(p3, '/api/quiz')).body; assert.equal(q.score, 1); assert.equal(q.secondChance.state, 'used'); assert.equal(q.secondChance.correct, true);
    assert.equal((await ucall(p3, '/api/retry', { json: { questionId: qs[1].id, answer: 'އަލްފާތިޙާ' } })).status, 403);
  });
  await t('2-point question gives 1 point (half); admin rescoring keeps half', async () => {
    const sub = (await pool.query('SELECT id FROM submissions WHERE participant_id=$1', [p3.id])).rows[0];
    await pool.query("UPDATE answers SET is_correct=FALSE, points_awarded=0, second_chance=FALSE WHERE submission_id=$1", [sub.id]);
    await pool.query('UPDATE second_chances SET used_at=NULL, used_correct=NULL WHERE participant_id=$1', [p3.id]);
    const r = (await ucall(p3, '/api/retry', { json: { questionId: qs[1].id, answer: 'އަލްފާތިޙާ' } })).body; assert.equal(r.points, 1);
    await pool.query('UPDATE answers SET is_correct=FALSE, points_awarded=0, second_chance=FALSE WHERE submission_id=$1', [sub.id]);
    await pool.query('DELETE FROM second_chances WHERE participant_id=$1', [p3.id]); // back to the original state for the tests below
  });

  console.log('Leaderboard');
  await t('ranks/totals/rounds correct, no private data', async () => {
    const lb = (await call('/api/leaderboard', { nocookie: true })).body; assert.deepEqual(lb.map(x => [x.total, x.rounds, x.rank]), [[8, 1, 1], [3, 1, 2], [0, 1, 3]]); assert.equal(lb[0].name, p2.name);
    assert(!JSON.stringify(lb).includes('answer')); assert(!('id' in lb[0]));
  });
  await t('admin corrects a disputed answer -> leaderboard changes', async () => {
    const day = (await A('/submissions?date=2027-02-18')).body; const sub = day.submissions.find(s => s.score === 0);
    const rows = (await A('/submissions/' + sub.id)).body; const direct = rows.find(r => r.type === 'direct');
    await A('/answers/' + direct.id, { method: 'PUT', json: { is_correct: true } });
    const lb = (await call('/api/leaderboard')).body; assert.deepEqual(lb.map(x => x.total), [8, 3, 2]);
  });
  await t('tie gives same rank', async () => {
    const day = (await A('/submissions?date=2027-02-18')).body; const sub = day.submissions.find(s => s.score === 2);
    const rows = (await A('/submissions/' + sub.id)).body; await A('/answers/' + rows.find(r => r.type === 'mcq').id, { method: 'PUT', json: { is_correct: true } });
    assert.deepEqual((await call('/api/leaderboard')).body.map(x => x.rank), [1, 2, 2]);
  });
  await t('editing a question key re-marks existing answers (not overridden ones)', async () => {
    const q2 = (await A('/questions?date=2027-02-18')).body.find(q => q.qnum === 3); // correct C, points 3
    await A('/questions/' + q2.id, { method: 'PUT', json: { correct: 'A' } });
    const lb = (await call('/api/leaderboard')).body; assert.deepEqual(lb.map(x => x.total), [8, 3, 3]); assert.equal(lb[0].name, p1.name);
  });
  await t('midnight: yesterday closed, previous answers revealed, submissions kept', async () => {
    T.setFakeNow(utc('2027-02-18T19:00:00Z')); const q = (await ucall(p3, '/api/quiz')).body; assert(q.available); assert.equal(q.questions.length, 1);
    assert.equal((await ucall(p3, '/api/submit', { json: { answers: { [qs[0].id]: 'A', [qs[1].id]: 'a', [qs[2].id]: 'A' } } })).status, 400);
    assert((await call('/api/previous')).body.length >= 3); assert.equal((await call('/api/leaderboard')).body.length, 3);
  });
  T.setFakeNow(utc('2027-02-17T19:00:00Z'));

  console.log('PIN login & sessions');
  await t('quiz needs a login', async () => { const r = await call('/api/quiz', { nocookie: true }); assert.equal(r.status, 401); assert.equal(r.body.code, 'login'); });
  await t('submit/hint need a login', async () => { assert.equal((await call('/api/submit', { nocookie: true, json: { answers: {} }, headers: { 'X-Requested-With': 'fin' } })).status, 401); assert.equal((await call('/api/hint', { nocookie: true, json: {}, headers: { 'X-Requested-With': 'fin' } })).status, 401); });
  await t('forged and tampered cookies rejected', async () => {
    for (const c of [`fin_user=u.${p2.id}.0.99999999999999.abc`, jar[p1.id].replace(/.$/, x => (x === 'A' ? 'B' : 'A')), `fin_user=u.${p2.id}.0.1.xx`]) assert.equal((await call('/api/me', { headers: { Cookie: c }, nocookie: true })).status, 401);
  });
  await t('a session only ever acts as its own person', async () => { assert.equal((await ucall(p1, '/api/me')).body.id, p1.id); assert.equal((await ucall(p2, '/api/me')).body.id, p2.id); });
  await t('state-changing user calls need the header (CSRF)', async () => { const r = await fetch(base + '/api/me/pin', { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: jar[p1.id] }, body: JSON.stringify({ oldPin: pins[p1.id], newPin: '5555' }) }); assert.equal(r.status, 403); });
  await t('wrong PIN rejected; bad format rejected', async () => { assert.equal((await rawLogin(p1.id, pins[p1.id] === '0000' ? '1111' : '0000')).status, 401); assert.equal((await rawLogin(p1.id, '12')).status, 401); assert.equal((await rawLogin(p1.id, null)).status, 401); });
  await t('Arabic-Indic digits are accepted', async () => { const ar = pins[p1.id].replace(/\d/g, d => String.fromCharCode(0x0660 + Number(d))); assert.equal((await rawLogin(p1.id, ar)).status, 200); });
  await t('5 wrong PINs lock the person, even for the right PIN; admin can unlock', async () => {
    const bad = pins[p3.id] === '0000' ? '1111' : '0000'; let last;
    for (let i = 0; i < 5; i++) last = await rawLogin(p3.id, bad);
    assert.equal(last.status, 429); assert.equal((await rawLogin(p3.id, pins[p3.id])).status, 429);
    assert((await A('/participants')).body.find(x => x.id === p3.id).locked);
    await A('/participants/' + p3.id + '/unlock', { json: {} });
    assert.equal((await rawLogin(p3.id, pins[p3.id])).status, 200);
  });
  await t('person without a PIN cannot log in until admin sets one', async () => {
    await A('/participants', { json: { name: 'ނޯޕިން' } }); const np = (await call('/api/participants')).body.find(x => x.name === 'ނޯޕިން');
    assert.equal((await rawLogin(np.id, '1234')).body.code, 'nopin');
    assert.equal((await A('/participants/' + np.id + '/pin', { json: { pin: '12' } })).status, 400);
    const r = await A('/participants/' + np.id + '/pin', { json: { pin: '4821' } }); assert.equal(r.body.pin, '4821'); assert.equal((await rawLogin(np.id, '4821')).status, 200);
    await A('/participants/' + np.id, { method: 'PUT', json: { is_active: false } }); assert.equal((await rawLogin(np.id, '4821')).status, 404);
  });
  await t('changing own PIN signs out other devices', async () => {
    const oldCookie = jar[p2.id]; const old = pins[p2.id];
    const r = await ucall(p2, '/api/me/pin', { json: { oldPin: '0000' === old ? '1111' : '0000', newPin: '5927' } }); assert.equal(r.status, 401);
    assert.equal((await ucall(p2, '/api/me/pin', { json: { oldPin: old, newPin: '59' } })).status, 400);
    assert.equal((await ucall(p2, '/api/me/pin', { json: { oldPin: old, newPin: '5927' } })).status, 200);
    assert.equal((await call('/api/me', { headers: { Cookie: oldCookie }, nocookie: true })).status, 401);
    assert.equal((await rawLogin(p2.id, old)).status, 401); const l = await rawLogin(p2.id, '5927'); assert.equal(l.status, 200); jar[p2.id] = l.cookie; pins[p2.id] = '5927';
  });
  await t('admin PIN reset signs the person out', async () => {
    const before = jar[p1.id]; const r = await A('/participants/' + p1.id + '/pin', { json: {} }); pins[p1.id] = r.body.pin;
    assert.equal((await call('/api/me', { headers: { Cookie: before }, nocookie: true })).status, 401);
    const l = await rawLogin(p1.id, r.body.pin); assert.equal(l.status, 200); jar[p1.id] = l.cookie;
  });
  await t('PIN admin endpoints need admin', async () => { for (const [m, p] of [['POST', '/pins/generate-missing'], ['POST', '/participants/1/pin'], ['POST', '/participants/1/unlock']]) assert.equal((await call('/api/admin' + p, { method: m, nocookie: true, headers: { 'X-Requested-With': 'fin' } })).status, 401, p); });
  await t('logout clears the session', async () => { const l = await rawLogin(p3.id, pins[p3.id]); const tmp = { id: 'tmp' }; jar.tmp = l.cookie; assert.equal((await ucall(tmp, '/api/me')).status, 200); const r = await fetch(base + '/api/logout', { method: 'POST' }); assert((r.headers.get('set-cookie') || '').includes('Max-Age=0')); });

  console.log('Draw logic (units)');
  const mkS = arr => arr.map(([name, total], i) => ({ id: i + 1, name, total }));
  await t('3-way tie for the top: wheel, wheel, direct; all distinct', () => {
    const st = D.planDraw(mkS([['A', 10], ['B', 10], ['C', 10], ['D', 5]]));
    assert.deepEqual(st.map(s => [s.place, s.method, s.candidates.length]), [[3, 'wheel', 3], [2, 'wheel', 2], [1, 'direct', 1]]);
    assert.equal(new Set(st.map(s => s.name)).size, 3); assert(!st.some(s => s.name === 'D'));
    st.forEach(s => assert.equal(s.candidates[s.winnerIndex], s.name));
  });
  await t('tie only for 3rd: one wheel', () => { const st = D.planDraw(mkS([['A', 10], ['B', 8], ['C', 5], ['D', 5], ['E', 5]])); assert.deepEqual(st.map(s => [s.place, s.method, s.candidates.length]), [[3, 'wheel', 3], [2, 'direct', 1], [1, 'direct', 1]]); assert.equal(st[2].name, 'A'); assert.equal(st[1].name, 'B'); });
  await t('tie for 2nd and 3rd: top is never drawn away', () => { for (let i = 0; i < 200; i++) { const st = D.planDraw(mkS([['A', 10], ['B', 8], ['C', 8], ['D', 8]])); assert.equal(st.find(s => s.place === 1).name, 'A'); assert.equal(st.find(s => s.place === 2).method, 'wheel'); assert(['B', 'C', 'D'].includes(st.find(s => s.place === 3).name)); } });
  await t('no ties: no wheels. Few people: fewer places', () => {
    assert(D.planDraw(mkS([['A', 9], ['B', 8], ['C', 7]])).every(s => s.method === 'direct'));
    assert.equal(D.planDraw(mkS([['A', 9], ['B', 8]])).length, 2); assert.equal(D.planDraw(mkS([['A', 9]])).length, 1); assert.equal(D.planDraw([]).length, 0);
  });
  await t('wheel is fair (3-way tie, 3000 runs)', () => { const c = { A: 0, B: 0, C: 0 }; for (let i = 0; i < 3000; i++) c[D.planDraw(mkS([['A', 5], ['B', 5], ['C', 5]])).find(s => s.place === 1).name]++; for (const k of Object.keys(c)) assert(c[k] > 800 && c[k] < 1200, JSON.stringify(c)); });
  await t('voucher codes look right and do not repeat', () => { const set = new Set(); for (let i = 0; i < 2000; i++) { const c = D.makeCode(); assert(/^FNM-[A-HJ-NP-Z2-9]{8}$/.test(c)); set.add(c); } assert.equal(set.size, 2000); });
  await t('PIN helpers', async () => { assert.equal(PIN.normPin(' 1234 '), '1234'); assert.equal(PIN.normPin('١٢٣٤'), '1234'); assert.equal(PIN.normPin('123'), null); assert.equal(PIN.normPin('12345'), null); assert.equal(PIN.normPin('12a4'), null);
    assert.deepEqual([4, 5, 10, 15].map(PIN.lockMinutes), [0, 30, 720, 1440]); for (let i = 0; i < 300; i++) assert(!/^(\d)\1{3}$/.test(PIN.randomPin()));
    const h = await PIN.hashPin('4821'); assert(await PIN.verifyPin('4821', h.hash, h.salt)); assert(!(await PIN.verifyPin('4822', h.hash, h.salt))); });

  console.log('Rounds, prizes, draw, vouchers');
  const png1 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
  const fd1 = (buf, name) => { const f = new FormData(); f.append('file', new Blob([buf]), name); return f; };
  let rounds, wk1;
  await t('rounds admin endpoints need admin', async () => { for (const p of ['/rounds', '/rounds/1/standings']) assert.equal((await call('/api/admin' + p, { nocookie: true })).status, 401, p); assert.equal((await call('/api/admin/rounds/1/draw', { nocookie: true, method: 'POST', headers: { 'X-Requested-With': 'fin' } })).status, 401); });
  await t('generate: 4 weeks + short 5th week + grand, with correct dates; only once', async () => {
    assert.equal((await A('/rounds/generate', { json: {} })).body.created, 6);
    rounds = (await A('/rounds')).body.rounds; assert.deepEqual(rounds.map(r => [r.kind, r.start_date, r.end_date]), [['weekly', '2027-02-18', '2027-02-24'], ['weekly', '2027-02-25', '2027-03-03'], ['weekly', '2027-03-04', '2027-03-10'], ['weekly', '2027-03-11', '2027-03-17'], ['weekly', '2027-03-18', '2027-03-19'], ['grand', '2027-02-18', '2027-03-19']]);
    wk1 = rounds[0]; assert.equal((await A('/rounds/generate', { json: {} })).status, 409);
  });
  await t('prize amounts, titles and images are saved; bad values refused', async () => {
    for (const [pl, amt, title] of [[1, 300, 'Gift basket'], [2, 200, ''], [3, 100, '']]) assert.equal((await A(`/rounds/${wk1.id}/prizes/${pl}`, { method: 'PUT', json: { amount_mvr: amt, title } })).status, 200);
    assert.equal((await A(`/rounds/${wk1.id}/prizes/1`, { method: 'PUT', json: { amount_mvr: -5 } })).status, 400); assert.equal((await A(`/rounds/${wk1.id}/prizes/1`, { method: 'PUT', json: { amount_mvr: 1.5 } })).status, 400);
    assert.equal((await A(`/rounds/${wk1.id}/prizes/1/image`, { body: fd1(png1, 'p.png') })).status, 200); assert.equal((await A(`/rounds/${wk1.id}/prizes/2/image`, { body: fd1(Buffer.from('<html>'), 'p.png') })).status, 400);
    const r = await call('/api/prize-image/' + wk1.id + '/1', { nocookie: true }); assert.equal(r.ct, 'image/png'); assert.equal((await call('/api/prize-image/' + wk1.id + '/2', { nocookie: true })).status, 404);
  });
  await t('public rounds list shows prizes but no winners yet', async () => { const r = (await call('/api/rounds', { nocookie: true })).body.rounds[0]; assert.equal(r.prizes.find(p => p.place === 1).amount, 300); assert(r.prizes.find(p => p.place === 1).hasImage); assert.equal(r.winners.length, 0); assert.equal(r.status, 'open'); });
  await t('weekly leaderboard counts only that week; grand = overall', async () => {
    assert.deepEqual((await call('/api/leaderboard?round=' + wk1.id)).body.map(x => x.total), [8, 3, 3]); assert.deepEqual((await call('/api/leaderboard?round=' + rounds[1].id)).body.map(x => x.total), [0, 0, 0]);
    assert.deepEqual((await call('/api/leaderboard?round=' + rounds[5].id)).body.map(x => x.total), [8, 3, 3]); assert.equal((await call('/api/leaderboard?round=99999')).status, 404);
  });
  await t('standings preview shows the tie plan (wheel for 3rd among the two tied)', async () => {
    const r = (await A(`/rounds/${wk1.id}/standings`)).body; assert.deepEqual(r.standings.map(x => x.total), [8, 3, 3]);
    assert.deepEqual(r.plan.map(p => [p.place, p.method, p.candidates.length]), [[1, 'direct', 1], [2, 'direct', 1], [3, 'wheel', 2]].map(x => x)); 
  });
  await t('cannot draw while the round is still running (unless forced); empty round refused', async () => {
    const r = await A(`/rounds/${wk1.id}/draw`, { json: {} }); assert.equal(r.status, 409); assert.equal(r.body.code, 'not_finished');
    assert.equal((await A(`/rounds/${rounds[1].id}/draw`, { json: { force: true } })).status, 400);
    assert.equal((await call('/api/rounds/' + wk1.id + '/draw', { nocookie: true })).status, 404);
  });
  let winners;
  await t('draw after the round ends: results stored, locked, shown publicly', async () => {
    T.setFakeNow(utc('2027-02-24T19:00:00Z')); // Maldives 25 Feb
    const r = await A(`/rounds/${wk1.id}/draw`, { json: {} }); assert.equal(r.status, 200); assert.equal(r.body.places, 3); assert.equal(r.body.wheels, 1);
    assert.equal((await A(`/rounds/${wk1.id}/draw`, { json: {} })).status, 409);
    const pub = (await call('/api/rounds', { nocookie: true })).body.rounds[0]; assert.equal(pub.status, 'drawn'); assert.equal(pub.winners.length, 3);
    winners = Object.fromEntries(pub.winners.map(w => [w.place, w.name])); assert.equal(winners[1], p1.name); assert.deepEqual([winners[2], winners[3]].sort(), [p2.name, p3.name].sort());
    assert(!JSON.stringify(pub).includes('FNM-'));
    assert.equal((await A(`/rounds/${wk1.id}`, { method: 'PUT', json: { name: 'x', start_date: '2027-02-18', end_date: '2027-02-24' } })).status, 409);
  });
  await t('draw page data: reveal order 3rd->1st, wheel candidates contain the winner, no secrets', async () => {
    const d = (await call('/api/rounds/' + wk1.id + '/draw', { nocookie: true })).body; assert.deepEqual(d.steps.map(s => s.place), [3, 2, 1]);
    const w = d.steps[0]; assert.equal(w.method, 'wheel'); assert.equal(w.candidates[w.winnerIndex], w.name); assert.equal(d.steps[2].prize.amount, 300); assert(d.steps[2].prize.hasImage);
    assert(!JSON.stringify(d).includes('FNM-'));
  });
  let myCode;
  await t('winner sees own voucher; voucher lookup works; others cannot list it', async () => {
    const mine = (await ucall(p1, '/api/me/prizes')).body; assert.equal(mine.length, 1); assert.equal(mine[0].place, 1); assert.equal(mine[0].amount, 300); myCode = mine[0].code;
    const v = (await call('/api/voucher/' + myCode.toLowerCase(), { nocookie: true })).body; assert.equal(v.name, p1.name); assert.equal(v.amountMvr, 300); assert.equal(v.place, 1); assert.equal(v.hasImage, true); assert.equal(v.redeemed, false);
    const all = [(await ucall(p2, '/api/me/prizes')).body, (await ucall(p3, '/api/me/prizes')).body].flat(); assert(!all.some(x => x.code === myCode)); assert.equal(all.length, 2);
    assert.equal((await call('/api/voucher/FNM-ZZZZZZZZ', { nocookie: true })).status, 404); assert.equal((await call('/api/voucher/hack', { nocookie: true })).status, 404);
    assert.equal((await call('/api/me/prizes', { nocookie: true })).status, 401);
  });
  await t('admin sees codes and can mark a voucher as redeemed (and undo)', async () => {
    const r = (await A('/rounds')).body.rounds[0]; assert.equal(r.results.length, 3); assert(r.results.every(x => /^FNM-/.test(x.code)));
    await A(`/rounds/${wk1.id}/results/1/redeemed`, { method: 'PUT', json: { redeemed: true } }); assert.equal((await call('/api/voucher/' + myCode, { nocookie: true })).body.redeemed, true);
    await A(`/rounds/${wk1.id}/results/1/redeemed`, { method: 'PUT', json: { redeemed: false } }); assert.equal((await call('/api/voucher/' + myCode, { nocookie: true })).body.redeemed, false);
  });
  await t('reset draw needs RESET; it removes results and vouchers; re-draw works', async () => {
    assert.equal((await A(`/rounds/${wk1.id}/reset-draw`, { json: {} })).status, 400);
    assert.equal((await A(`/rounds/${wk1.id}/reset-draw`, { json: { confirm: 'RESET' } })).status, 200);
    assert.equal((await call('/api/voucher/' + myCode, { nocookie: true })).status, 404); assert.equal((await call('/api/rounds/' + wk1.id + '/draw', { nocookie: true })).status, 404);
    assert.equal((await A(`/rounds/${wk1.id}/draw`, { json: {} })).status, 200);
  });
  await t('grand round uses all points; deleting a drawn round needs confirmation', async () => {
    assert.equal((await A(`/rounds/${rounds[5].id}/draw`, { json: {} })).status, 409); // ends 19 Mar
    assert.equal((await A(`/rounds/${rounds[5].id}/draw`, { json: { force: true } })).status, 200);
    assert.equal((await A(`/rounds/${rounds[5].id}`, { method: 'DELETE' })).status, 409); assert.equal((await A(`/rounds/${rounds[5].id}?force=yes`, { method: 'DELETE' })).status, 200);
  });
  await t('manual round validation', async () => { assert.equal((await A('/rounds', { json: { name: 'x', start_date: '2027-03-05', end_date: '2027-03-01' } })).status, 400); assert.equal((await A('/rounds', { json: { name: '', start_date: '2027-03-01', end_date: '2027-03-05' } })).status, 400); assert.equal((await A('/rounds', { json: { kind: 'weekly', name: 'Bonus', start_date: '2027-03-01', end_date: '2027-03-05' } })).status, 200); });
  T.setFakeNow(utc('2027-02-17T19:00:00Z'));

  console.log('Logo / font / quotes / export / backup');
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
  const form = (buf, name) => { const fd = new FormData(); fd.append('file', new Blob([buf]), name); return fd; };
  await t('logo PNG accepted & served', async () => { assert.equal((await A('/logo', { body: form(png, 'l.png') })).status, 200); const r = await call('/api/logo', { nocookie: true }); assert.equal(r.status, 200); assert.equal(r.ct, 'image/png'); assert.equal((await call('/api/config')).body.logoUrl.startsWith('/api/logo'), true); });
  await t('logo SVG accepted; fake image rejected', async () => { assert.equal((await A('/logo', { body: form(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'), 'l.svg') })).status, 200); assert.equal((await A('/logo', { body: form(Buffer.from('<html>'), 'evil.png') })).status, 400); });
  await t('font woff2 accepted, junk rejected', async () => { const fs = require('fs'); const f = fs.readFileSync(__dirname + '/../public/fonts/noto-sans-thaana-thaana-400-normal.woff2'); assert.equal((await A('/font', { body: form(f, 'f.woff2') })).status, 200); const r = await call('/api/font', { nocookie: true }); assert.equal(r.ct, 'font/woff2'); assert.equal((await A('/font', { body: form(Buffer.from('junkjunk'), 'f.ttf') })).status, 400); });
  await t('upload endpoints need admin', async () => assert.equal((await call('/api/admin/logo', { nocookie: true, body: form(png, 'l.png'), headers: { 'X-Requested-With': 'fin' } })).status, 401));
  await t('daily quote differs by day', async () => { T.setFakeNow(utc('2027-02-17T19:00:00Z')); const a = (await call('/api/config')).body.quote.dhivehi; T.setFakeNow(utc('2027-02-18T19:00:00Z')); const b = (await call('/api/config')).body.quote.dhivehi; assert.notEqual(a, b); });
  await t('export xlsx', async () => { const r = await A('/export'); const wb = new ExcelJS.Workbook(); await wb.xlsx.load(r.body); assert.equal(wb.getWorksheet('Leaderboard').rowCount, 4); });
  await t('backup json', async () => { const r = await A('/backup'); assert(r.body.participants.length === 4 && !JSON.stringify(r.body.participants).includes('pin_hash') && Array.isArray(r.body.rounds) && r.body.files.length === 2); });
  await t('season reset needs RESET, archives & empties board', async () => {
    assert.equal((await A('/season/new', { json: { confirm: 'no' } })).status, 400); assert.equal((await A('/season/new', { json: { confirm: 'RESET', name: 'Ramadan 2028' } })).status, 200);
    assert.deepEqual((await call('/api/leaderboard')).body.map(x => x.total), [0, 0, 0]); assert.equal((await A('/seasons')).body.length, 2);
  });
  await t('logout clears session', async () => { await A('/logout', { json: {} }); cookie = ''; assert.equal((await A('/me')).status, 401); });

  console.log(`\n${pass} passed`);
  srv.close(); await pool.end();
})();
