const ExcelJS = require('exceljs');
const { isValidDate, ramadanDay, levelForDay, LEVELS, mvToday } = require('./time');

const HEADERS = [
  'Quiz Date', 'Question Number', 'Question in Dhivehi', 'Question Type',
  'Option A', 'Option B', 'Option C', 'Option D',
  'Correct Answer', 'Accepted Alternative Answers', 'Points', 'Explanation (optional)',
  'Hint (optional)', 'Difficulty (optional)',
];
const KEYS = ['date', 'qnum', 'text', 'type', 'a', 'b', 'c', 'd', 'correct', 'alts', 'points', 'explanation', 'hint', 'difficulty'];

async function buildTemplate() {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Questions');
  ws.addRow(HEADERS);
  ws.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
  ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0B2545' } };
  ws.columns = [14, 10, 50, 14, 22, 22, 22, 22, 18, 30, 8, 40, 40, 16].map(w => ({ width: w }));
  const d = '2027-02-18';
  ws.addRow([d, 1, 'ރަމަޟާން މަހަކީ ހިޖްރީ ކެލެންޑަރުގެ ކިތައްވަނަ މަހެއް؟', 'MCQ', 'އަށްވަނަ', 'ނުވަވަނަ', 'ދިހަވަނަ', 'ބާރަވަނަ', 'B', '', 1, 'ރަމަޟާނަކީ ނުވަވަނަ މަހެވެ.', 'ޝަޢުބާނަށް ފަހު މަހެވެ.', 'easy']);
  ws.addRow([d, 2, 'ޤުރުއާނުގެ ފުރަތަމަ ސޫރަތުގެ ނަމަކީ ކޮބައިތޯ؟', 'Direct', '', '', '', '', 'އަލްފާތިޙާ', 'ފާތިޙާ | ސޫރަތުލް ފާތިޙާ', 2, '', 'ފޮތުގެ ފެށުން ކަމަށްވާ ސޫރަތެވެ.', 'easy']);
  ws.getColumn(1).numFmt = '@';
  const help = wb.addWorksheet('Instructions');
  [
    'HOW TO FILL THIS TEMPLATE',
    '1. One row = one question. Keep the header row (row 1) as it is.',
    '2. Quiz Date: write as YYYY-MM-DD (example 2027-02-18); 2027.02.18 also works. An empty date uses the date of the row above.',
    '3. Question Number: optional. Questions are numbered 1, 2, 3 ... automatically for each date, in the order of the rows.',
    '4. Question Type: MCQ (multiple choice) or Direct (typed answer).',
    '5. MCQ: fill Option A..D (at least A and B). Correct Answer = the letter A, B, C or D.',
    '6. Direct: leave options empty. Correct Answer = the answer text. Accepted Alternative Answers = other accepted spellings, separated by | (vertical bar).',
    '7. Points: whole number 1 to 10 (suggested: easy MCQ 1, direct 2, difficult 3, bonus 5).',
    '8. Explanation and Hint are optional. The Hint is shown only after the participant completes the salawath counter.',
    '9. Difficulty is optional: easy, moderate, difficult, very_hard, expert or championship. If empty it is set from the Ramadan day.',
    '10. Delete the two sample rows before uploading your own questions.',
  ].forEach(t => help.addRow([t]));
  help.getColumn(1).width = 120;
  help.getRow(1).font = { bold: true };
  return wb.xlsx.writeBuffer();
}

function cellText(v) {
  if (v === null || v === undefined) return '';
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === 'object') {
    if (v.richText) return v.richText.map(r => r.text).join('').trim();
    if (v.text !== undefined) return String(v.text).trim();
    if (v.result !== undefined) return String(v.result).trim();
  }
  return String(v).trim();
}

// accepts 2027-02-08, 2027.02.08, 2027/2/8, 2027 02 08 -> 2027-02-08
function normDate(t) {
  const m = /^(\d{4})\s*[-./\s]\s*(\d{1,2})\s*[-./\s]\s*(\d{1,2})$/.exec(String(t || '').trim());
  if (!m) return String(t || '').trim();
  return m[1] + '-' + m[2].padStart(2, '0') + '-' + m[3].padStart(2, '0');
}

function normType(t) {
  const x = t.toLowerCase().replace(/[^a-z]/g, '');
  if (['mcq', 'multiplechoice', 'multiple', 'choice'].includes(x)) return 'mcq';
  if (['direct', 'directanswer', 'text', 'typed'].includes(x)) return 'direct';
  return null;
}

// Returns { rows, errors, warnings, days } -- never throws for bad content
async function parseWorkbook(buffer, rdStart) {
  const wb = new ExcelJS.Workbook();
  try { await wb.xlsx.load(buffer); } catch (e) {
    return { rows: [], errors: ['The file could not be read. Please upload a real .xlsx file.'], warnings: [], days: [] };
  }
  const ws = wb.getWorksheet('Questions') || wb.worksheets[0];
  const errors = [], warnings = [];
  if (!ws) return { rows: [], errors: ['No worksheet found.'], warnings, days: [] };

  // map header names (order-independent)
  const headerRow = ws.getRow(1);
  const colOf = {};
  headerRow.eachCell((c, i) => {
    const h = cellText(c.value).toLowerCase();
    HEADERS.forEach((H, k) => { if (H.toLowerCase() === h || H.toLowerCase().replace(/ \(optional\)/, '') === h) colOf[KEYS[k]] = i; });
  });
  const required = ['date', 'qnum', 'text', 'type', 'correct', 'points'];
  const missing = required.filter(k => !colOf[k]);
  if (missing.length) {
    return { rows: [], errors: ['Missing column(s): ' + missing.map(k => HEADERS[KEYS.indexOf(k)]).join(', ') + '. Please use the downloadable template.'], warnings, days: [] };
  }

  const today = mvToday();
  const rows = [];
  let lastDate = '';
  const filled = [];
  ws.eachRow((row, n) => {
    if (n === 1) return;
    const g = (k) => (colOf[k] ? cellText(row.getCell(colOf[k]).value) : '');
    if (KEYS.every(k => g(k) === '')) return; // blank line
    const r = {};
    KEYS.forEach(k => { r[k] = g(k); });
    r.rowNo = n;
    const errs = [];

    r.date = normDate(r.date);
    if (!r.date && lastDate) {
      r.date = lastDate; // empty date = same day as the row above
      filled.push(n);
    }
    if (isValidDate(r.date)) lastDate = r.date;
    if (!isValidDate(r.date)) errs.push('Quiz Date must look like 2027-02-18' + (r.date ? ` (found "${r.date}")` : ''));
    else if (r.date < today) errs.push('Quiz Date is in the past');
    r.origQ = Number(r.qnum);
    r.qnum = 0; // numbered automatically per day below
    if (!r.text) errs.push('Question text is empty');
    const type = normType(r.type);
    if (!type) errs.push('Question Type must be MCQ or Direct');
    r.type = type;
    const pts = Number(r.points);
    if (!Number.isInteger(pts) || pts < 1 || pts > 10) errs.push('Points must be a whole number 1-10');
    r.points = pts;

    if (type === 'mcq') {
      const opts = { A: r.a, B: r.b, C: r.c, D: r.d };
      if (!r.a || !r.b) errs.push('MCQ needs at least Option A and Option B');
      const letter = r.correct.toUpperCase();
      if (!['A', 'B', 'C', 'D'].includes(letter)) errs.push('Correct Answer for MCQ must be A, B, C or D');
      else if (!opts[letter]) errs.push(`Correct Answer is ${letter} but Option ${letter} is empty`);
      r.correct = letter;
      r.alts = '';
    } else if (type === 'direct') {
      if (!r.correct) errs.push('Correct Answer is empty');
      if (r.a || r.b || r.c || r.d) warnings.push(`Row ${n}: options are ignored for Direct questions`);
      r.a = r.b = r.c = r.d = '';
    }

    r.difficulty = r.difficulty.toLowerCase().replace(/[\s-]+/g, '_');
    if (r.difficulty && !LEVELS.includes(r.difficulty)) { errs.push('Difficulty must be one of: ' + LEVELS.join(', ')); }
    if (!r.difficulty && isValidDate(r.date)) r.difficulty = levelForDay(ramadanDay(rdStart, r.date));

    errs.forEach(e => errors.push(`Row ${n}: ${e}`));
    rows.push(r);
  });

  if (!rows.length && !errors.length) errors.push('The file has no questions.');

  // per-day checks
  const byDate = {};
  rows.forEach(r => { if (isValidDate(r.date)) (byDate[r.date] = byDate[r.date] || []).push(r); });
  const days = [];
  for (const [date, list] of Object.entries(byDate).sort()) {
    // questions are numbered 1,2,3... automatically in the order of the rows
    let changed = false;
    list.forEach((r, i) => { if (r.origQ !== i + 1) changed = true; r.qnum = i + 1; });
    if (changed) warnings.push(`${date}: questions were numbered 1 to ${list.length} automatically (in row order)`);
    if (list.length > 50) errors.push(`${date}: more than 50 questions in one day`);
    if (list.length < 3) warnings.push(`${date}: only ${list.length} question(s)`);
    days.push({ date, count: list.length, points: list.reduce((s, r) => s + (r.points || 0), 0) });
  }
  if (filled.length) warnings.push(`Rows ${filled.length > 8 ? filled.slice(0, 8).join(', ') + ' ...' : filled.join(', ')}: empty date, used the date of the row above`);
  return { rows, errors, warnings, days };
}

async function buildExport({ leaderboard, daily, submissions }) {
  const wb = new ExcelJS.Workbook();
  const a = wb.addWorksheet('Leaderboard');
  a.addRow(['Rank', 'Name', 'Total points', 'Rounds completed']);
  leaderboard.forEach(r => a.addRow([r.rank, r.name, r.total, r.rounds]));
  const b = wb.addWorksheet('Daily scores');
  b.addRow(['Date', 'Name', 'Score', 'Out of']);
  daily.forEach(r => b.addRow([r.date, r.name, r.score, r.max]));
  const c = wb.addWorksheet('All answers');
  c.addRow(['Date', 'Name', 'Q#', 'Question', 'Answer given', 'Correct?', 'Points', 'Corrected by admin']);
  submissions.forEach(r => c.addRow([r.date, r.name, r.qnum, r.question, r.answer, r.correct ? 'Yes' : 'No', r.points, r.overridden ? 'Yes' : '']));
  [a, b, c].forEach(ws => { ws.getRow(1).font = { bold: true }; ws.columns.forEach(col => { col.width = 22; }); });
  return wb.xlsx.writeBuffer();
}

module.exports = { buildTemplate, parseWorkbook, buildExport, HEADERS };
