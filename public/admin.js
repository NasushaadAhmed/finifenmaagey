(function () {
  const $ = s => document.querySelector(s);
  // apply the uploaded Faruma font to the admin page too
  fetch('/api/config').then(r => r.json()).then(c => {
    if (!c || !c.fontUrl) return;
    const fmt = c.fontMime === 'font/woff2' ? 'woff2' : c.fontMime === 'font/woff' ? 'woff' : 'truetype';
    const st = document.createElement('style');
    st.textContent = '@font-face{font-family:"FarumaCustom";src:url(' + c.fontUrl + ') format("' + fmt + '");font-display:swap}';
    document.head.append(st);
  }).catch(() => {});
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
  function go(t) { panel.textContent = ''; return ({ upload, schedule, subs, people, prizes, msgs, board, look, quotes, season })[t]().catch(fail); }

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

  // ---------- participants + PINs ----------
  async function people(shownRows, shownTitle) {
    const list = await api('/participants');
    const area = el('textarea', { rows: 4, placeholder: 'One name per line' });
    const pinBox = el('div');
    const showPins = (rows, title) => {
      pinBox.textContent = '';
      if (!rows.length) { pinBox.append(msg('ok', 'Everyone already has a PIN.')); return; }
      const txt = rows.map(r => `${r.name}: ${r.pin}`).join('\n');
      const ta = el('textarea', { rows: Math.min(14, rows.length + 1), class: 'ltr', readonly: 'readonly' }); ta.value = txt;
      pinBox.append(el('div', { class: 'card' }, el('h3', {}, title),
        el('p', { class: 'note' }, 'These PINs are shown ONLY NOW (they are stored scrambled and can never be viewed again). Send each person their own PIN privately, not in the family group. If someone forgets, press "New PIN".'),
        ta, el('button', { class: 'btn sm', onclick: () => { ta.select(); try { navigator.clipboard.writeText(txt); ok('Copied'); } catch (e) { document.execCommand('copy'); } } }, 'Copy')));
      pinBox.scrollIntoView();
    };
    const t = el('table', {}, el('tr', {}, ['Name', 'PIN', 'Status', ''].map(h => el('th', {}, h))));
    list.forEach(p => {
      const n = el('input', { type: 'text', value: p.name });
      t.append(el('tr', {}, el('td', {}, n),
        el('td', {}, p.locked ? '🔒 Locked' : p.has_pin ? '✔ Set' : '✖ None'), el('td', {}, p.is_active ? 'Active' : 'Inactive'),
        el('td', { class: 'row' },
          el('button', { class: 'btn sm', onclick: async () => { try { await api('/participants/' + p.id, 'PUT', { name: n.value }); ok('Saved'); } catch (e) { fail(e); } } }, 'Save name'),
          el('button', { class: 'btn gold sm', onclick: async () => { if (!confirm('Make a new PIN for ' + p.name + '? The old PIN stops working.')) return; try { const r = await api('/participants/' + p.id + '/pin', 'POST', {}); panel.textContent = ''; return people([r], 'New PIN for ' + p.name); } catch (e) { fail(e); } } }, p.has_pin ? 'New PIN' : 'Make PIN'),
          p.locked ? el('button', { class: 'btn ghost sm', onclick: async () => { await api('/participants/' + p.id + '/unlock', 'POST', {}); go('people'); } }, 'Unlock') : '',
          el('button', { class: 'btn ghost sm', onclick: async () => { await api('/participants/' + p.id, 'PUT', { is_active: !p.is_active }); go('people'); } }, p.is_active ? 'Deactivate' : 'Activate'))));
    });
    const missing = list.filter(p => p.is_active && !p.has_pin).length;
    panel.append(el('div', { class: 'card' }, el('h2', {}, 'ބައިވެރިން'),
      missing ? msg('err', `${missing} active participant(s) have no PIN yet, so they cannot log in. Press the button below.`) : '',
      el('button', { class: 'btn gold', onclick: async () => { try { const r = await api('/pins/generate-missing', 'POST', {}); panel.textContent = ''; return people(r.list, 'PINs for everyone who had none'); } catch (e) { fail(e); } } }, 'Generate PINs for everyone without one')),
      pinBox,
      el('div', { class: 'card' }, el('label', {}, 'Add names'), area,
        el('button', { class: 'btn full', onclick: async () => { const names = area.value.split('\n').map(x => x.trim()).filter(Boolean); if (names.length) { await api('/participants', 'POST', { names }); go('people'); } } }, 'Add'),
        el('div', { class: 'scroll', style: 'margin-top:14px' }, t)));
    if (shownRows) showPins(shownRows, shownTitle);
  }

  // ---------- prizes & draws ----------

  // ---------- ready-made messages to copy into Viber / WhatsApp ----------
  async function msgs() {
    const pub = async p => (await fetch(p, { credentials: 'same-origin' })).json();
    const [cfg, rd] = await Promise.all([pub('/api/config'), pub('/api/rounds')]);
    const url = location.origin;
    const mvr = n => (n == null || n === '' ? '' : ' — MVR ' + n);
    const medal = pl => (pl === 1 ? '🥇' : pl === 2 ? '🥈' : '🥉');
    panel.append(el('div', { class: 'card' }, el('h2', {}, '📣 މެސެޖު'),
      el('p', { class: 'note' }, 'Ready-made messages for your Viber or WhatsApp group. You can edit the text, then press Copy (or send it straight to Viber / WhatsApp). The day number, link, prizes and winners are filled in for you.')));
    const box = (title, text) => {
      const ta = el('textarea', { rows: 7, dir: 'rtl', lang: 'dv', style: 'width:100%' }); ta.value = text;
      const copy = el('button', { class: 'btn gold sm', type: 'button' }, 'Copy');
      copy.addEventListener('click', async () => {
        try { await navigator.clipboard.writeText(ta.value); } catch (e) { ta.select(); document.execCommand('copy'); }
        copy.textContent = 'Copied ✓'; setTimeout(() => { copy.textContent = 'Copy'; }, 2000);
      });
      const viber = el('a', { class: 'btn sm', href: '#', target: '_blank', rel: 'noopener' }, 'Send in Viber');
      const wa = el('a', { class: 'btn sm', href: '#', target: '_blank', rel: 'noopener' }, 'Send in WhatsApp');
      const fix = () => { viber.href = 'viber://forward?text=' + encodeURIComponent(ta.value); wa.href = 'https://wa.me/?text=' + encodeURIComponent(ta.value); };
      ta.addEventListener('input', fix); fix();
      const card = el('div', { class: 'card' }, el('h3', {}, title), ta, el('div', { class: 'row', style: 'margin-top:8px' }, copy, viber, wa));
      panel.append(card); return { ta, fix };
    };
    const day = cfg.ramadanDay ? `ރަމަޟާނުގެ ${cfg.ramadanDay} ވަނަ ދުވަހުގެ ` : 'މިއަދުގެ ';
    box('☀️ Morning (daily)', `🌙 ${cfg.siteName} ކްވިޒް — ${day}ސުވާލު ތައްޔާރު! ޖަވާބު ދީ ޕޮއިންޓް ހޯދާ 👇\n${url}`);
    box('⏰ Evening reminder (daily)', `⏰ މިއަދުގެ ކްވިޒް އަދި ނުކުޅެނީ ހެއްޔެވެ؟ ރޭގަނޑު 12:00 އަށް ކުރިން ޖަވާބު ދެއްވާ! 👇\n${url}`);

    const weekly = rd.rounds.filter(r => r.kind === 'weekly');
    const pending = weekly.filter(r => r.status !== 'drawn');
    const prizeLines = r => r.prizes.filter(x => x.amount != null || x.title).map(x => `${medal(x.place)} ${x.title || ''}${mvr(x.amount)}`.replace(/^(\S+) $/, '$1')).join('\n');
    const next = pending.find(r => r.end >= rd.today) || pending[0];
    if (next) box(`🏆 Weekly draw reminder (${next.name})`, `🏆 ${next.name} ގެ ޖާއިޒާ ޑރޯ ކުރެވޭނީ ހަފްތާ ނިމުމުންނެވެ!\n${prizeLines(next)}\nޕޮއިންޓް އިތުރުކޮށް ލީޑަރބޯޑުގައި މަތިވެލާ 👇\n${url}`);

    const drawn = rd.rounds.filter(r => r.status === 'drawn' && r.winners.length);
    if (drawn.length) {
      const sel = el('select', {}, drawn.map(r => el('option', { value: r.id }, r.name)));
      panel.append(el('div', { class: 'card' }, el('h3', {}, '🎉 Winners announcement'), el('label', {}, 'Choose the round'), sel));
      const build = () => {
        const r = drawn.find(x => String(x.id) === sel.value);
        const pz = pl => (r.prizes.find(x => x.place === pl) || {});
        const lines = r.winners.slice().sort((a, b) => a.place - b.place).map(w => `${medal(w.place)} ${w.name}${mvr(pz(w.place).amount)}${pz(w.place).title ? ' · ' + pz(w.place).title : ''}`).join('\n');
        return `🎉 ${r.name} ގެ ކާމިޔާބުވި މީހުން!\n${lines}\nމަރުޙަބާ! ޑރޯ ބައްލަވާ 👇\n${url}/draw.html?round=${r.id}\n🎁 ވައުޗަރު ބެލެވޭނީ ސައިޓްގެ ޖާއިޒާ ޓެބުން`;
      };
      const b = box('Winners message', build());
      sel.addEventListener('change', () => { b.ta.value = build(); b.fix(); });
    } else {
      panel.append(el('div', { class: 'card note' }, '🎉 The winners announcement appears here after you run a draw.'));
    }
  }

  async function prizes() {
    const data = await api('/rounds');
    const top = el('div', { class: 'card' }, el('h2', {}, 'ޖާއިޒާ / ޑރޯ'),
      el('p', { class: 'note' }, 'Each round (a week, or the grand prize for the whole Ramadan) has prizes for 1st, 2nd and 3rd place. When a round has finished, press "Run the draw": the best scores win; if people are tied, a spinning wheel decides. Winners automatically get a voucher.'));
    if (!data.rounds.length) top.append(el('button', { class: 'btn gold', onclick: async () => { try { await api('/rounds/generate', 'POST', {}); await go('prizes'); ok('Rounds created. Now set the prizes for each round.'); } catch (e) { fail(e); } } }, 'Create the weekly rounds + grand prize from the Ramadan start date'));
    const nm = el('input', { type: 'text', placeholder: 'Round name' }), sd = el('input', { type: 'date', class: 'ltr' }), ed = el('input', { type: 'date', class: 'ltr' }), kind = el('select', {}, el('option', { value: 'weekly' }, 'Weekly (points in these dates)'), el('option', { value: 'grand' }, 'Grand (all points of the season)'));
    top.append(el('details', { style: 'margin-top:10px' }, el('summary', {}, 'Add a round by hand'), nm, kind, el('label', {}, 'Start date'), sd, el('label', {}, 'End date'), ed,
      el('button', { class: 'btn sm', style: 'margin-top:10px', onclick: async () => { try { await api('/rounds', 'POST', { name: nm.value, kind: kind.value, start_date: sd.value, end_date: ed.value }); go('prizes'); } catch (e) { fail(e); } } }, 'Add round')));
    panel.append(top);

    data.rounds.forEach(r => {
      const drawn = r.status === 'drawn', finished = r.end_date < data.today;
      const card = el('div', { class: 'card' });
      card.append(el('h3', {}, `${r.kind === 'grand' ? '🏆 ' : '🗓 '}${r.name}`),
        el('div', { class: 'note' }, `${r.kind === 'grand' ? 'All points · ends' : r.start_date + ' → '} ${r.end_date} · ` + (drawn ? '✅ Drawn' : finished ? '⏳ Finished, ready to draw' : '▶ Running')));
      // prizes
      const grid = el('div', { class: 'scroll' });
      const pt = el('table', {}, el('tr', {}, ['Place', 'Cash (MVR)', 'Prize text', 'Photo', ''].map(h => el('th', {}, h))));
      r.prizes.forEach(pz => {
        const amt = el('input', { type: 'number', min: 0, value: pz.amount_mvr == null ? '' : pz.amount_mvr, class: 'ltr', style: 'width:110px' });
        const ttl = el('input', { type: 'text', value: pz.title || '', placeholder: 'e.g. Smart watch' });
        const file = el('input', { type: 'file', accept: '.png,.jpg,.jpeg,.webp' });
        pt.append(el('tr', {}, el('td', {}, pz.place === 1 ? '🥇 1' : pz.place === 2 ? '🥈 2' : '🥉 3'), el('td', {}, amt), el('td', {}, ttl),
          el('td', {}, pz.has_image ? el('img', { src: `/api/prize-image/${r.id}/${pz.place}?t=${Date.now()}`, style: 'width:60px;height:60px;object-fit:cover;border-radius:8px;display:block;margin-bottom:4px' }) : 'none', file),
          el('td', { class: 'row' },
            el('button', { class: 'btn sm', onclick: async () => {
              try { await api(`/rounds/${r.id}/prizes/${pz.place}`, 'PUT', { amount_mvr: amt.value, title: ttl.value });
                if (file.files[0]) { const fd = new FormData(); fd.append('file', file.files[0]); await api(`/rounds/${r.id}/prizes/${pz.place}/image`, 'POST', fd, true); }
                await go('prizes'); ok('Saved'); } catch (e) { fail(e); } } }, 'Save'),
            pz.has_image ? el('button', { class: 'btn ghost sm', onclick: async () => { await api(`/rounds/${r.id}/prizes/${pz.place}/image`, 'DELETE'); go('prizes'); } }, 'Remove photo') : '')));
      });
      grid.append(pt); card.append(grid);
      // standings / plan
      const st = el('div');
      const actions = el('div', { class: 'row', style: 'margin-top:10px' });
      actions.append(el('button', { class: 'btn ghost sm', onclick: async () => {
        const s = await api(`/rounds/${r.id}/standings`); st.textContent = '';
        if (!s.standings.length) { st.append(msg('err', 'Nobody has points in this round yet.')); return; }
        const t = el('table', {}, el('tr', {}, ['#', 'Name', 'Points'].map(h => el('th', {}, h))));
        s.standings.forEach((x, i) => t.append(el('tr', {}, el('td', {}, i + 1), el('td', {}, x.name), el('td', {}, x.total))));
        st.append(el('div', { class: 'scroll' }, t), el('p', { class: 'note' }, s.plan.map(p => p.method === 'wheel' ? `Place ${p.place}: WHEEL between ${p.candidates.join('، ')}` : `Place ${p.place}: ${p.candidates[0]}`).join(' · ')));
      } }, 'Show standings / ties'));
      if (!drawn) actions.append(el('button', { class: 'btn gold sm', onclick: async () => {
        if (!confirm('Run the draw for "' + r.name + '"? Winners and vouchers are created now.')) return;
        try { await api(`/rounds/${r.id}/draw`, 'POST', {}); await go('prizes'); ok('Draw complete'); }
        catch (e) { if (e.code === 'not_finished' && confirm(e.message + ' Draw anyway?')) { try { await api(`/rounds/${r.id}/draw`, 'POST', { force: true }); await go('prizes'); ok('Draw complete'); } catch (e2) { fail(e2); } } else fail(e); }
      } }, 'Run the draw'));
      if (drawn) {
        actions.append(el('a', { class: 'btn sm', href: '/draw.html?round=' + r.id, target: '_blank' }, '🎡 Open the draw page (spinning wheel)'),
          el('button', { class: 'btn red sm', onclick: async () => { const c = prompt('This deletes the winners and vouchers so you can draw again. Type RESET to confirm.'); if (c === 'RESET') { try { await api(`/rounds/${r.id}/reset-draw`, 'POST', { confirm: 'RESET' }); go('prizes'); } catch (e) { fail(e); } } } }, 'Reset draw'));
      }
      actions.append(el('button', { class: 'btn red sm', onclick: async () => {
        if (!confirm('Delete round "' + r.name + '"?')) return;
        try { await api('/rounds/' + r.id, 'DELETE'); go('prizes'); } catch (e) { if (e.code === 'drawn' && confirm(e.message + ' Delete anyway?')) { await api('/rounds/' + r.id + '?force=yes', 'DELETE'); go('prizes'); } else fail(e); }
      } }, 'Delete round'));
      card.append(actions, st);
      // results
      if (drawn) {
        const rt = el('table', {}, el('tr', {}, ['Place', 'Winner', 'Points', 'How', 'Voucher', 'Paid / given'].map(h => el('th', {}, h))));
        r.results.forEach(x => {
          const cb = el('input', { type: 'checkbox', checked: x.redeemed });
          cb.addEventListener('change', async () => { try { await api(`/rounds/${r.id}/results/${x.place}/redeemed`, 'PUT', { redeemed: cb.checked }); ok(cb.checked ? 'Marked as given' : 'Unmarked'); } catch (e) { fail(e); } });
          rt.append(el('tr', {}, el('td', {}, x.place), el('td', {}, x.name), el('td', {}, x.score), el('td', {}, x.method === 'wheel' ? '🎡 wheel' : 'score'),
            el('td', { class: 'ltr' }, el('a', { href: '/voucher.html?code=' + x.code, target: '_blank', style: 'color:var(--gold2)' }, x.code)), el('td', {}, cb)));
        });
        card.append(el('h3', { style: 'margin-top:14px' }, 'Winners'), el('div', { class: 'scroll' }, rt), el('p', { class: 'note' }, 'Winners see their own voucher in the "ޖާއިޒާ" tab after logging in. You can also open a voucher here, download it as a picture and send it on WhatsApp. Tick "Paid / given" once you hand over the prize; the voucher then shows REDEEMED.'));
      }
      panel.append(card);
    });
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
