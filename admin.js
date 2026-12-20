(function () {
  const $ = s => document.querySelector(s);
  const el = (tag, attrs, ...kids) => {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (k === 'class') e.className = v; else if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else if (k === 'value') e.value = v; else if (k === 'checked') e.checked = !!v; else e.setAttribute(k, v);
    }
    kids.flat().forEach(c => e.append(c && c.nodeType ? c : document.createTextNode(c == null ? '' : c)));
    return e;
  };
  async function api(path, method, body, isForm) {
    const opt = { method: method || 'GET', headers: { 'X-Requested-With': 'fin' }, credentials: 'same-origin' };
    if (body && !isForm) { opt.headers['Content-Type'] = 'application/json'; opt.body = JSON.stringify(body); }
    if (isForm) opt.body = body;
    const r = await fetch('/api/admin' + path, opt);
    if (r.status === 401 && path !== '/login') { showLogin(); throw new Error('Login required'); }
    let j = null; try { j = await r.json(); } catch (e) {}
    if (!r.ok) { const e = new Error((j && j.error) || 'Error'); e.code = j && j.code; throw e; }
    return j;
  }
  const msg = (cls, t) => el('div', { class: 'msg ' + cls }, t);
  const panel = $('#panel');
  const fail = e => { const m = msg('err', e.message); panel.prepend(m); setTimeout(() => m.remove(), 8000); };
  const ok = t => { const m = msg('ok', t); panel.prepend(m); setTimeout(() => m.remove(), 4000); };

  function showLogin() { $('#app').classList.add('hide'); $('#login').classList.remove('hide'); }
  function showApp() { $('#login').classList.add('hide'); $('#app').classList.remove('hide'); go('upload'); }
  $('#lbtn').addEventListener('click', async () => {
    try { await api('/login', 'POST', { username: $('#lu').value, password: $('#lp').value }); $('#lp').value = ''; showApp(); }
    catch (e) { $('#lerr').textContent = e.message; $('#lerr').classList.remove('hide'); }
  });
  $('#lp').addEventListener('keydown', e => { if (e.key === 'Enter') $('#lbtn').click(); });
  $('#logout').addEventListener('click', async () => { await api('/logout', 'POST'); showLogin(); });

  document.querySelectorAll('#atabs button').forEach(b => b.addEventListener('click', () => {
    document.querySelectorAll('#atabs button').forEach(x => x.classList.toggle('on', x === b)); go(b.dataset.t);
  }));
  function go(t) { panel.textContent = ''; ({ upload, schedule, subs, people, board, look, quotes, season })[t]().catch(fail); }

  // ---------- upload ----------
  async function upload() {
    const out = el('div');
    const file = el('input', { type: 'file', accept: '.xlsx' });
    const btn = el('button', { class: 'btn', onclick: async () => {
      if (!file.files[0]) return fail(new Error('Choose an .xlsx file first'));
      const fd = new FormData(); fd.append('file', file.files[0]);
      out.textContent = '';
      try { preview(out, await api('/upload', 'POST', fd, true)); } catch (e) { fail(e); }
    } }, 'ޗެކްކޮށް ޕްރިވިއު ބަލާ');
    panel.append(el('div', { class: 'card' }, el('h2', {}, 'ސުވާލުގެ ފައިލް އަޕްލޯޑު'),
      el('ol', { class: 'note' }, el('li', {}, '1. ޓެމްޕްލޭޓް ޑައުންލޯޑުކުރޭ'), el('li', {}, '2. Excel ގައި ސުވާލު ލިޔޭ'), el('li', {}, '3. އަޕްލޯޑުކޮށް ޕްރިވިއު ބަލާ، ރަނގަޅުނަމަ ޕަބްލިޝްކުރޭ')),
      el('div', { class: 'row' }, el('a', { class: 'btn gold', href: '/api/admin/template' }, 'Excel ޓެމްޕްލޭޓް ޑައުންލޯޑު'), file, btn)), out);
  }
  function preview(out, r) {
    out.append(el('div', { class: 'card' }, el('h3', {}, 'Preview')));
    const card = out.firstChild;
    if (r.errors.length) {
      card.append(msg('err', `${r.errors.length} error(s) - fix the Excel file and upload again:`), el('div', { class: 'err-list' }, r.errors.map(e => el('div', {}, '• ' + e))));
      return;
    }
    r.warnings.forEach(w => card.append(msg('err', w)));
    card.append(el('div', {}, r.days.map(d => el('div', { class: 'badge', style: 'margin:3px' }, `${d.date}: ${d.count} questions, ${d.points} pts`))));
    r.existing.forEach(x => card.append(msg('err', `${x.date} already has ${x.questions} questions (${x.submissions} submissions).`)));
    if (r.duplicateFile) card.append(msg('err', 'This exact file was uploaded and published before.'));
    const t = el('table', {}, el('tr', {}, ['Date', '#', 'Question', 'Type', 'Correct', 'Pts', 'Level'].map(h => el('th', {}, h))));
    r.rows.forEach(q => t.append(el('tr', {}, el('td', {}, q.date), el('td', {}, q.qnum), el('td', {}, q.text), el('td', {}, q.type), el('td', {}, q.correct + (q.alts ? ' | ' + q.alts : '')), el('td', {}, q.points), el('td', {}, q.difficulty))));
    card.append(el('div', { class: 'scroll' }, t));
    const rep = el('input', { type: 'checkbox' }), dup = el('input', { type: 'checkbox' });
    card.append(el('label', {}, rep, ' Replace days that already have questions'));
    if (r.duplicateFile) card.append(el('label', {}, dup, ' Upload again anyway'));
    card.append(el('button', { class: 'btn gold full', onclick: async () => {
      try { const x = await api('/upload/confirm', 'POST', { token: r.token, replace: rep.checked, allowDuplicate: dup.checked }); out.textContent = ''; ok(`Published ${x.questions} questions for ${x.days} day(s).`); }
      catch (e) { fail(e); }
    } }, 'ޕަބްލިޝްކުރޭ (Publish)'));
  }

  // ---------- schedule ----------
  async function schedule() {
    const s = await api('/schedule');
    const t = el('table', {}, el('tr', {}, ['Date', 'Questions', 'Points', 'Submissions', ''].map(h => el('th', {}, h))));
    s.days.forEach(d => t.append(el('tr', {}, el('td', {}, d.quiz_date + (d.quiz_date === s.today ? ' (today)' : d.quiz_date < s.today ? ' (past)' : '')), el('td', {}, d.questions), el('td', {}, d.points), el('td', {}, d.submissions),
      el('td', { class: 'row' }, el('button', { class: 'btn sm', onclick: () => editDay(d.quiz_date) }, 'Edit'),
        el('button', { class: 'btn red sm', onclick: async () => {
          if (!confirm('Delete all questions of ' + d.quiz_date + '?')) return;
          try { await api('/day/' + d.quiz_date, 'DELETE'); go('schedule'); }
          catch (e) { if (e.code === 'has_submissions' && confirm(e.message + ' Delete anyway?')) { await api('/day/' + d.quiz_date + '?force=yes', 'DELETE'); go('schedule'); } else fail(e); }
        } }, 'Delete')))));
    panel.append(el('div', { class: 'card' }, el('h2', {}, 'ޝެޑިއުލް (Today in Maldives: ' + s.today + ')'), s.days.length ? el('div', { class: 'scroll' }, t) : 'No questions scheduled yet.'), el('div', { id: 'dayEd' }));
  }
  async function editDay(date) {
    const qs = await api('/questions?date=' + date);
    const box = $('#dayEd'); box.textContent = '';
    const lv = ['easy', 'moderate', 'difficult', 'very_hard', 'expert', 'championship'];
    qs.forEach(q => {
      const f = {};
      const inp = (k, label, type) => { f[k] = el(type === 'area' ? 'textarea' : 'input', { type: 'text', value: q[k] || '' }); return el('div', {}, el('label', {}, label), f[k]); };
      f.points = el('input', { type: 'number', value: q.points, min: 1, max: 10 });
      f.difficulty = el('select', {}, lv.map(l => el('option', { value: l }, l))); f.difficulty.value = q.difficulty;
      const card = el('div', { class: 'card' }, el('h3', {}, `${date} - Q${q.qnum} (${q.type})`), inp('text', 'Question', 'area'),
        q.type === 'mcq' ? [inp('opt_a', 'A'), inp('opt_b', 'B'), inp('opt_c', 'C'), inp('opt_d', 'D')] : '',
        inp('correct', q.type === 'mcq' ? 'Correct (A/B/C/D)' : 'Correct answer'),
        q.type === 'direct' ? inp('alternatives', 'Alternatives (separate with |)') : '',
        el('label', {}, 'Points'), f.points, el('label', {}, 'Difficulty'), f.difficulty,
        inp('explanation', 'Explanation'), inp('hint', 'Hint (unlocked by salawath)'),
        el('div', { class: 'row', style: 'margin-top:10px' },
          el('button', { class: 'btn sm', onclick: async () => {
            const body = {}; Object.keys(f).forEach(k => { body[k] = f[k].value; }); body.points = Number(body.points);
            try { await api('/questions/' + q.id, 'PUT', body); ok('Saved. Existing answers were re-marked.'); } catch (e) { fail(e); }
          } }, 'Save'),
          el('button', { class: 'btn red sm', onclick: async () => { if (confirm('Delete this question?')) { await api('/questions/' + q.id, 'DELETE'); editDay(date); } } }, 'Delete')));
      box.append(card);
    });
    box.scrollIntoView();
  }

  // ---------- submissions ----------
  async function subs() {
    const d = el('input', { type: 'date', class: 'ltr' });
    const out = el('div');
    const s = await api('/schedule'); d.value = s.today;
    const load = async () => {
      out.textContent = '';
      const r = await api('/submissions?date=' + d.value);
      const t = el('table', {}, el('tr', {}, ['Name', 'Score', 'Time', ''].map(h => el('th', {}, h))));
      r.submissions.forEach(x => t.append(el('tr', {}, el('td', {}, x.name), el('td', {}, `${x.score}/${r.max}`), el('td', { class: 'ltr' }, new Date(x.submitted_at).toLocaleString('en-GB', { timeZone: 'Indian/Maldives' })),
        el('td', { class: 'row' }, el('button', { class: 'btn sm', onclick: () => review(x.id, x.name) }, 'Review'),
          el('button', { class: 'btn red sm', onclick: async () => { if (confirm('Delete this submission? The person can then submit again.')) { await api('/submissions/' + x.id, 'DELETE'); load(); } } }, 'Delete')))));
      out.append(r.submissions.length ? el('div', { class: 'scroll' }, t) : 'No submissions.', el('p', { class: 'note' }, 'Not submitted: ' + (r.notSubmitted.join('، ') || '—')), el('div', { id: 'rev' }));
    };
    d.addEventListener('change', load);
    panel.append(el('div', { class: 'card' }, el('h2', {}, 'ސަބްމިޝަން / ޖަވާބު ރިވިއު'), d, out)); load();
  }
  async function review(id, name) {
    const rows = await api('/submissions/' + id);
    const box = $('#rev'); box.textContent = '';
    box.append(el('h3', {}, name));
    const t = el('table', {}, el('tr', {}, ['#', 'Question', 'Answer given', 'Expected', 'Pts', 'Correct?'].map(h => el('th', {}, h))));
    rows.forEach(a => {
      const sel = el('select', {}, el('option', { value: 'y' }, 'Correct'), el('option', { value: 'n' }, 'Wrong')); sel.value = a.is_correct ? 'y' : 'n';
      sel.addEventListener('change', async () => { try { await api('/answers/' + a.id, 'PUT', { is_correct: sel.value === 'y' }); ok('Corrected. Leaderboard updated.'); } catch (e) { fail(e); } });
      t.append(el('tr', {}, el('td', {}, a.qnum), el('td', {}, a.text), el('td', {}, a.answer_text + (a.overridden ? ' ✎' : '')), el('td', {}, a.correct + (a.alternatives ? ' | ' + a.alternatives : '')), el('td', {}, a.max_points), el('td', {}, sel)));
    });
    box.append(el('div', { class: 'scroll' }, t));
  }

  // ---------- participants ----------
  async function people() {
    const list = await api('/participants');
    const area = el('textarea', { rows: 4, placeholder: 'One name per line' });
    const t = el('table');
    list.forEach(p => {
      const n = el('input', { type: 'text', value: p.name });
      t.append(el('tr', {}, el('td', {}, n), el('td', {}, p.is_active ? 'Active' : 'Inactive'), el('td', { class: 'row' },
        el('button', { class: 'btn sm', onclick: async () => { await api('/participants/' + p.id, 'PUT', { name: n.value }); ok('Saved'); } }, 'Save name'),
        el('button', { class: 'btn ghost sm', onclick: async () => { await api('/participants/' + p.id, 'PUT', { is_active: !p.is_active }); go('people'); } }, p.is_active ? 'Deactivate' : 'Activate'))));
    });
    panel.append(el('div', { class: 'card' }, el('h2', {}, 'ބައިވެރިން'), el('label', {}, 'Add names'), area,
      el('button', { class: 'btn full', onclick: async () => { const names = area.value.split('\n').map(x => x.trim()).filter(Boolean); if (names.length) { await api('/participants', 'POST', { names }); go('people'); } } }, 'Add'),
      el('div', { class: 'scroll', style: 'margin-top:14px' }, t)));
  }

  // ---------- leaderboard ----------
  async function board() {
    const r = await api('/leaderboard');
    const t = el('table', {}, el('tr', {}, ['Rank', 'Name', 'Points', 'Rounds'].map(h => el('th', {}, h))));
    r.forEach(x => t.append(el('tr', {}, el('td', {}, x.rank), el('td', {}, x.name), el('td', {}, x.total), el('td', {}, x.rounds))));
    panel.append(el('div', { class: 'card' }, el('h2', {}, 'ލީޑަރބޯޑު'), el('a', { class: 'btn gold sm', href: '/api/admin/export' }, 'Export to Excel'), el('div', { class: 'scroll', style: 'margin-top:12px' }, t)));
  }

  // ---------- look & settings ----------
  async function look() {
    const s = await api('/settings');
    const name = el('input', { type: 'text', value: s.site_name }), start = el('input', { type: 'date', class: 'ltr', value: s.ramadan_start }), tg = el('input', { type: 'number', value: s.salawath_target, min: 1, max: 1000 });
    const up = (kind, accept) => { const f = el('input', { type: 'file', accept }); return el('div', { class: 'row' }, f, el('button', { class: 'btn sm', onclick: async () => {
      if (!f.files[0]) return fail(new Error('Choose a file')); const fd = new FormData(); fd.append('file', f.files[0]);
      try { await api('/' + kind, 'POST', fd, true); ok('Uploaded. Refresh the public page to see it.'); } catch (e) { fail(e); } } }, 'Upload'),
      el('button', { class: 'btn red sm', onclick: async () => { if (confirm('Remove?')) { await api('/file/' + kind, 'DELETE'); ok('Removed'); } } }, 'Remove')); };
    panel.append(el('div', { class: 'card' }, el('h2', {}, 'ސެޓިންގްސް'),
      el('label', {}, 'Website name'), name,
      el('label', {}, 'Ramadan day 1 (first fasting day, YYYY-MM-DD) - sets difficulty level and the daily quote'), start,
      el('label', {}, 'Salawath count needed to unlock a hint'), tg,
      el('button', { class: 'btn full', onclick: async () => { try { await api('/settings', 'PUT', { site_name: name.value, ramadan_start: start.value, salawath_target: tg.value }); ok('Saved'); } catch (e) { fail(e); } } }, 'Save')),
      el('div', { class: 'card' }, el('h3', {}, 'Logo (PNG, JPG, SVG)'), up('logo', '.png,.jpg,.jpeg,.svg')),
      el('div', { class: 'card' }, el('h3', {}, 'Faruma font (WOFF, WOFF2, TTF)'), up('font', '.woff,.woff2,.ttf'), el('div', { class: 'note' }, 'Only upload a font you have the right to use.')));
  }

  // ---------- quotes ----------
  async function quotes() {
    const list = await api('/quotes');
    const mk = q => {
      const ar = el('input', { type: 'text', value: q.arabic || '', placeholder: 'Arabic (optional)' }), dvv = el('textarea', { rows: 2 }), src = el('input', { type: 'text', value: q.source || '', placeholder: 'Source' });
      dvv.value = q.dhivehi || '';
      return el('div', { class: 'card' }, ar, dvv, src, el('div', { class: 'row', style: 'margin-top:8px' },
        el('button', { class: 'btn sm', onclick: async () => { try { await api(q.id ? '/quotes/' + q.id : '/quotes', q.id ? 'PUT' : 'POST', { arabic: ar.value, dhivehi: dvv.value, source: src.value }); ok('Saved'); if (!q.id) go('quotes'); } catch (e) { fail(e); } } }, 'Save'),
        q.id ? el('button', { class: 'btn red sm', onclick: async () => { await api('/quotes/' + q.id, 'DELETE'); go('quotes'); } }, 'Delete') : ''));
    };
    panel.append(el('h2', {}, 'ދުވަހުން ދުވަހަށް ޤުއޯޓް'), el('p', { class: 'note' }, 'Quote n is shown on Ramadan day n. Please have the Dhivehi wording checked by a scholar.'), mk({}), ...list.map(mk));
  }

  // ---------- season / backup ----------
  async function season() {
    const seasons = await api('/seasons');
    const nm = el('input', { type: 'text', placeholder: 'New season name' }), cf = el('input', { type: 'text', placeholder: 'Type RESET', class: 'ltr' });
    panel.append(el('div', { class: 'card' }, el('h2', {}, 'ބެކަޕް'), el('p', { class: 'note' }, 'Download a backup regularly (it contains everything, including logo and font).'), el('a', { class: 'btn gold', href: '/api/admin/backup' }, 'Download backup (JSON)'), ' ', el('a', { class: 'btn', href: '/api/admin/export' }, 'Export results (Excel)')),
      el('div', { class: 'card' }, el('h2', {}, 'ސީޒަން އާކުރޭ / އާކައިވް'), el('p', { class: 'note' }, 'Archives the current season (data is kept) and starts a new empty leaderboard and question list. Download an Excel export first.'), nm, cf,
        el('button', { class: 'btn red full', onclick: async () => { if (!confirm('Archive this season and start a new one?')) return; try { await api('/season/new', 'POST', { name: nm.value, confirm: cf.value }); ok('New season started'); go('season'); } catch (e) { fail(e); } } }, 'Archive and start new season')),
      el('div', { class: 'card' }, el('h3', {}, 'Seasons'), seasons.map(s => el('div', {}, `${s.name} ${s.is_active ? '(active)' : '(archived)'} `, el('a', { href: '/api/admin/export?seasonId=' + s.id }, 'export')))));
  }

  api('/me').then(showApp).catch(showLogin);
})();
