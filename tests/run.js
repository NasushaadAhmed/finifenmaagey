process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgres://postgres@localhost:5433/fin';
process.env.ADMIN_USERNAME = 'admin'; process.env.ADMIN_PASSWORD = 'test-pass-123'; process.env.SESSION_SECRET = 'x'.repeat(32);
const assert = require('assert');
const ExcelJS = require('exceljs');
const T = require('../src/time');
const S = require('../src/scoring');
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
    for (const w of ['Option D is empty', 'Question 2 is missing', 'Correct Answer is empty', 'Points must', 'Quiz Date must', 'in the past']) assert(e.includes(w), 'missing error: ' + w + '\n' + e);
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
  await t('before midnight: no quiz', async () => { T.setFakeNow(utc('2027-02-17T18:59:59Z')); assert.equal((await call('/api/quiz?participantId=' + p1.id)).body.available, false); });
  await t('submit before midnight refused', async () => assert.equal((await call('/api/submit', { json: { participantId: p1.id, answers: {} } })).status, 404));
  let qs;
  await t('at 00:00 MV quiz appears; correct answers are NOT sent to phone', async () => {
    T.setFakeNow(utc('2027-02-17T19:00:00Z')); const q = (await call('/api/quiz?participantId=' + p1.id)).body; assert(q.available); assert.equal(q.questions.length, 3); qs = q.questions;
    assert(!JSON.stringify(q).includes('correct')); assert(!JSON.stringify(q).includes('alternatives'));
    assert.equal(q.questions[0].hint, null); assert(q.questions[0].hasHint);
  });
  await t('tomorrow\'s questions are not visible today', async () => assert(!JSON.stringify((await call('/api/quiz?participantId=' + p1.id)).body).includes('ސ1')));
  await t('hint locked until counter reached; client count is not enough alone for tiny count', async () => {
    assert.equal((await call('/api/hint', { json: { participantId: p1.id, questionId: qs[0].id, count: 3 } })).status, 403);
    assert.equal((await call('/api/hint', { json: { participantId: p1.id, questionId: qs[0].id, count: 10 } })).body.hint, 'ހިންޓް 1');
    assert.equal((await call('/api/quiz?participantId=' + p1.id)).body.questions[0].hint, 'ހިންޓް 1');
  });

  console.log('Submission & marking');
  await t('incomplete answers refused', async () => assert.equal((await call('/api/submit', { json: { participantId: p1.id, answers: { [qs[0].id]: 'B' } } })).status, 400));
  await t('p1 submits: MCQ right, Direct right via alternative, MCQ wrong => 1+2+0', async () => {
    const r = (await call('/api/submit', { json: { participantId: p1.id, answers: { [qs[0].id]: 'b', [qs[1].id]: ' ސޫރަތުލް   ފާތިޙާ ', [qs[2].id]: 'A' } } })).body; assert.equal(r.score, 3); assert.equal(r.max, 8);
  });
  await t('duplicate submission blocked', async () => assert.equal((await call('/api/submit', { json: { participantId: p1.id, answers: { [qs[0].id]: 'A', [qs[1].id]: 'x', [qs[2].id]: 'A' } } })).status, 409));
  await t('concurrent duplicate submissions: only one wins', async () => {
    const body = { participantId: p2.id, answers: { [qs[0].id]: 'B', [qs[1].id]: 'އަލްފާތިޙާ', [qs[2].id]: 'C' } };
    const rs = await Promise.all([1, 2, 3, 4].map(() => call('/api/submit', { json: body }))); assert.equal(rs.filter(r => r.status === 200).length, 1); assert.equal(rs.filter(r => r.status === 409).length, 3);
  });
  await t('submitted state shows score, hides answers', async () => { const q = (await call('/api/quiz?participantId=' + p2.id)).body; assert(q.submitted); assert.equal(q.score, 8); });
  await t('p3 wrong everything -> 0 (no negative marking)', async () => { const r = (await call('/api/submit', { json: { participantId: p3.id, answers: { [qs[0].id]: 'A', [qs[1].id]: 'xx', [qs[2].id]: 'D' } } })).body; assert.equal(r.score, 0); });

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
    T.setFakeNow(utc('2027-02-18T19:00:00Z')); const q = (await call('/api/quiz?participantId=' + p3.id)).body; assert(q.available); assert.equal(q.questions.length, 1);
    assert.equal((await call('/api/submit', { json: { participantId: p3.id, answers: { [qs[0].id]: 'A', [qs[1].id]: 'a', [qs[2].id]: 'A' } } })).status, 400);
    assert((await call('/api/previous')).body.length >= 3); assert.equal((await call('/api/leaderboard')).body.length, 3);
  });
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
  await t('backup json', async () => { const r = await A('/backup'); assert(r.body.participants.length === 3 && r.body.files.length === 2); });
  await t('season reset needs RESET, archives & empties board', async () => {
    assert.equal((await A('/season/new', { json: { confirm: 'no' } })).status, 400); assert.equal((await A('/season/new', { json: { confirm: 'RESET', name: 'Ramadan 2028' } })).status, 200);
    assert.deepEqual((await call('/api/leaderboard')).body.map(x => x.total), [0, 0, 0]); assert.equal((await A('/seasons')).body.length, 2);
  });
  await t('logout clears session', async () => { await A('/logout', { json: {} }); cookie = ''; assert.equal((await A('/me')).status, 401); });

  console.log(`\n${pass} passed`);
  srv.close(); await pool.end();
})();
