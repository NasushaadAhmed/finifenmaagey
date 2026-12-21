(function () {
  const { el, api: rawApi } = FIN;
  const $ = s => document.querySelector(s);
  const T = {
    submit: 'ޖަވާބު ހުށަހަޅާ', done: 'ޖަވާބު ހުށަހެޅުނު', score: 'ތިބާގެ ނަތީޖާ', pts: 'ޕޮއިންޓް',
    rounds: 'ބައިވެރިވި ރައުންޑު', hint: 'ހިންޓް', salawath: 'ޞަލަވާތް', tap: 'ޞައްލަ اللَّه ޢަލައިހި ވަސައްލަމް', unlock: 'ހިންޓް ހުޅުވާ',
    loading: 'ލޯޑުވަނީ...', day: 'ރަމަޟާނުގެ', noPrev: 'އަދި ކުރިއަށް ދިޔަ ސުވާލެއް ނެތެވެ.', noLb: 'އަދި ބައިވެރިން ނެތެވެ.',
    confirmSend: 'ހުރިހާ ޖަވާބު ހުށަހަޅަންވީ ހެއްޔެވެ؟ ހުށަހެޅުމަށްފަހު ބަދަލުކުރެވޭކަށް ނުވާނެއެވެ.',
    level: { easy: 'ފަސޭހަ', moderate: 'ކުޑަކޮށް އުނދަގޫ', difficult: 'އުނދަގޫ', very_hard: 'ވަރަށް އުނދަގޫ', expert: 'އެކްސްޕާޓް', championship: 'ޗެމްޕިއަންޝިޕް' },
    direct: 'ޖަވާބު ލިޔުއްވާ', overall: 'ޖުމްލަ (މުޅި ރަމަޟާން)', pinSaved: 'ޕިން ބަދަލުވެއްޖެ.', pickName: 'ނަން ހޮވާ', typePin: 'ޕިން ޖަހާ',
    place: n => `${n} ވަނަ`, prizesTitle: 'ޖާއިޒާތައް', winners: 'ކާމިޔާބުވި މީހުން', watch: '🎡 ގުރު އަތު ލުން ބަލާ', myWins: 'ޔޫއަށް ލިބިނު ހަދިޔާތަށް 🎉',
    voucher: 'ވައުޗަރު ބަލާ / ޑައުންލޯޑު', noRounds: 'އަދި ހަދިޔާއެއް ނެތް .', redeemed: 'ބޭނުންކޮށްފި', drawSoon: 'ގުރު އަތު ހޮވާނީ ހަފްތާ ނިމުމުން',
    tie: 'ގުރު އަތު ލައިގެން ހޮވާނީ',
  };
  let cfg = null, me = null, answers = {};
  const api = async (p, o) => { try { return await rawApi(p, o); } catch (e) { if (e.login) showLogin(); throw e; } };
  const dv = n => String(n);

  function applyConfig(c) {
    cfg = c; FIN.applyFont(c);
    $('#siteName').textContent = c.siteName; document.title = c.siteName;
    if (c.logoUrl) { const box = $('#logoBox'); box.textContent = ''; box.append(el('img', { class: 'logo', src: c.logoUrl, alt: c.siteName })); }
    $('#dayInfo').textContent = c.ramadanDay ? `${T.day} ${dv(c.ramadanDay)} ވަނަ ދުވަސް · ${T.level[c.level]}` : '';
    if (c.quote) { $('#qAr').textContent = c.quote.arabic || ''; $('#qDv').textContent = c.quote.dhivehi; $('#qSrc').textContent = c.quote.source || ''; }
    else $('#quoteCard').classList.add('hide');
  }

  // ---------- tabs ----------
  document.querySelectorAll('nav.tabs button').forEach(b => b.addEventListener('click', () => {
    document.querySelectorAll('nav.tabs button').forEach(x => x.classList.toggle('on', x === b));
    ['quiz', 'board', 'prize', 'prev'].forEach(t => $('#tab-' + t).classList.toggle('hide', t !== b.dataset.tab));
    if (b.dataset.tab === 'board') loadBoard();
    if (b.dataset.tab === 'prize') loadPrizes();
    if (b.dataset.tab === 'prev') loadPrev();
  }));

  // ---------- login ----------
  function showLogin() {
    me = null; $('#loginCard').classList.remove('hide'); $('#meCard').classList.add('hide'); $('#quizArea').textContent = '';
  }
  function setMe(u) {
    me = u.id; $('#meName').textContent = u.name; $('#loginCard').classList.add('hide'); $('#meCard').classList.remove('hide');
    try { localStorage.setItem('fin_last', String(u.id)); } catch (e) {}
  }
  async function loadNames() {
    const list = await rawApi('/api/participants'); const sel = $('#who');
    list.forEach(p => sel.append(el('option', { value: p.id }, p.name)));
    let last = null; try { last = localStorage.getItem('fin_last'); } catch (e) {}
    if (last && list.some(p => String(p.id) === last)) sel.value = last;
  }
  async function doLogin() {
    const err = $('#loginErr'); err.classList.add('hide');
    const id = Number($('#who').value);
    if (!id) { err.textContent = T.pickName; err.classList.remove('hide'); return; }
    if (!/^\d{4}$/.test($('#pin').value.trim().replace(/[\u0660-\u0669]/g, c => c.charCodeAt(0) - 0x0660))) { err.textContent = T.typePin; err.classList.remove('hide'); return; }
    $('#loginBtn').disabled = true;
    try {
      const u = await rawApi('/api/login', { json: { participantId: id, pin: $('#pin').value } });
      $('#pin').value = ''; setMe(u); loadQuiz(); loadPrizes();
    } catch (e) { err.textContent = e.message; err.classList.remove('hide'); $('#pin').value = ''; }
    $('#loginBtn').disabled = false;
  }
  $('#loginBtn').addEventListener('click', doLogin);
  $('#pin').addEventListener('keydown', e => { if (e.key === 'Enter') doLogin(); });
  $('#logoutBtn').addEventListener('click', async () => { try { await rawApi('/api/logout', { method: 'POST', json: {} }); } catch (e) {} showLogin(); $('#myPrizes').textContent = ''; });
  $('#pinSave').addEventListener('click', async () => {
    const box = $('#pinMsg'); box.classList.remove('hide', 'ok', 'err');
    try { await rawApi('/api/me/pin', { json: { oldPin: $('#oldPin').value, newPin: $('#newPin').value } }); box.classList.add('msg', 'ok'); box.textContent = T.pinSaved; $('#oldPin').value = $('#newPin').value = ''; }
    catch (e) { box.classList.add('msg', 'err'); box.textContent = e.message; }
  });

  // ---------- quiz ----------
  async function loadQuiz() {
    const area = $('#quizArea'); area.textContent = '';
    if (!me) return;
    area.append(el('div', { class: 'note center' }, T.loading));
    let q;
    try { q = await api('/api/quiz'); } catch (e) { area.textContent = ''; if (!e.login) area.append(el('div', { class: 'msg err' }, e.message)); return; }
    area.textContent = '';
    if (!q.available) { area.append(el('div', { class: 'card center' }, q.message)); return; }
    if (q.submitted) {
      area.append(el('div', { class: 'card center' }, el('div', { class: 'badge' }, T.done), el('div', { class: 'big' }, `${dv(q.score)} / ${dv(q.max)}`),
        el('div', {}, `${T.score}: ${dv(q.score)} ${T.pts}`), el('div', { class: 'note' }, 'މިއަދުގެ ޖަވާބު ހުށަހެޅިއްޖެއެވެ. މޮޅު! ލީޑަރބޯޑު ބައްލަވާލައްވާ.')));
      return;
    }
    answers = {};
    const card = el('div', { class: 'card' });
    const target = cfg.salawathTarget, key = 'fin_cnt_' + cfg.today + '_' + me;
    let cnt = 0; try { cnt = Number(localStorage.getItem(key)) || 0; } catch (e) {}
    const cntEl = el('div', { class: 'count' }, `${dv(cnt)}/${dv(target)}`), barI = el('i'), bar = el('div', { class: 'bar' }, barI);
    const tap = el('button', { class: 'tap', type: 'button' }, T.salawath);
    const upd = () => { cntEl.textContent = `${dv(cnt)}/${dv(target)}`; barI.style.width = Math.min(100, cnt / target * 100) + '%'; document.querySelectorAll('.unlockBtn').forEach(b => { b.disabled = cnt < target; }); };
    tap.addEventListener('click', () => { cnt++; try { localStorage.setItem(key, cnt); } catch (e) {} upd(); if (navigator.vibrate) navigator.vibrate(15); });
    if (q.questions.some(x => x.hasHint)) {
      card.append(el('div', { class: 'tasbih' }, tap, el('div', {}, el('div', {}, T.tap), el('div', { class: 'note' }, `ޞަލަވާތް ${dv(target)} ފަހަރު ކިޔައިގެން ހިންޓް ހުޅުވޭނެއެވެ. (ޕޮއިންޓް ކެނޑޭކަށް ނުވެއެވެ)`)), cntEl), bar);
    }
    q.questions.forEach(x => {
      const box = el('div', { class: 'q' });
      box.append(el('div', { class: 'head' }, el('span', { class: 'num' }, `${dv(x.qnum)}.`), el('span', { class: 'badge' }, `${T.level[x.difficulty] || ''} · ${dv(x.points)} ${T.pts}`)));
      box.append(el('div', { class: 'text' }, x.text));
      if (x.type === 'mcq') {
        x.options.forEach(o => {
          const inp = el('input', { type: 'radio', name: 'q' + x.id, value: o.key });
          const lab = el('label', { class: 'opt' }, inp, el('span', {}, o.text));
          inp.addEventListener('change', () => { answers[x.id] = o.key; box.querySelectorAll('.opt').forEach(l => l.classList.remove('sel')); lab.classList.add('sel'); });
          box.append(lab);
        });
      } else {
        const inp = el('input', { type: 'text', autocomplete: 'off', placeholder: T.direct, dir: 'rtl', lang: 'dv' });
        inp.addEventListener('input', () => { answers[x.id] = inp.value; });
        box.append(inp);
      }
      if (x.hasHint) {
        const hb = el('div', { class: 'hintbox' });
        const show = t => { hb.textContent = ''; hb.append(el('b', {}, T.hint + ': '), t); };
        if (x.hint) show(x.hint);
        else {
          const b = el('button', { class: 'btn ghost sm unlockBtn', type: 'button' }, T.unlock);
          b.addEventListener('click', async () => { try { const r = await api('/api/hint', { json: { questionId: x.id, count: cnt } }); if (r.hint) show(r.hint); } catch (e) { alert(e.message); } });
          hb.append(b);
        }
        box.append(hb);
      }
      card.append(box);
    });
    const err = el('div', { class: 'msg err hide' });
    const btn = el('button', { class: 'btn gold full', type: 'button' }, T.submit);
    btn.addEventListener('click', async () => {
      err.classList.add('hide');
      if (q.questions.some(x => !(answers[x.id] || '').trim())) { err.textContent = 'ހުރިހާ ސުވާލަކަށް ޖަވާބު ދެއްވާ.'; err.classList.remove('hide'); return; }
      if (!confirm(T.confirmSend)) return;
      btn.disabled = true;
      try { await api('/api/submit', { json: { answers } }); loadQuiz(); }
      catch (e) { err.textContent = e.message; err.classList.remove('hide'); btn.disabled = false; if (/ހުށަހަޅާފައި/.test(e.message)) loadQuiz(); }
    });
    card.append(err, btn); area.append(card); upd();
  }

  // ---------- leaderboard ----------
  async function fillRoundSelect() {
    const sel = $('#lbRound'); if (sel.options.length) return;
    sel.append(el('option', { value: '' }, T.overall));
    try { const r = await rawApi('/api/rounds'); r.rounds.filter(x => x.kind === 'weekly').forEach(x => sel.append(el('option', { value: x.id }, `${x.name} (${x.start} → ${x.end})`))); } catch (e) {}
  }
  async function loadBoard() {
    await fillRoundSelect();
    const ul = $('#lb'); ul.textContent = '';
    try {
      const rows = await rawApi('/api/leaderboard' + ($('#lbRound').value ? '?round=' + $('#lbRound').value : ''));
      if (!rows.length) { ul.append(el('li', {}, T.noLb)); return; }
      rows.forEach(r => ul.append(el('li', { class: r.rank <= 3 && r.total > 0 ? 'r' + r.rank : '' },
        el('div', { class: 'rk' }, dv(r.rank)), el('div', { class: 'nm' }, r.name, el('div', { class: 'rd' }, `${T.rounds}: ${dv(r.rounds)}`)), el('div', { class: 'pt' }, dv(r.total)))));
      $('#lbNote').textContent = 'ލީޑަރބޯޑު އަމިއްލައަށް އާވެއެވެ.';
    } catch (e) { ul.append(el('li', {}, e.message)); }
  }
  $('#lbRound').addEventListener('change', loadBoard);

  // ---------- prizes ----------
  const money = a => `MVR ${Number(a).toLocaleString('en-US')}`;
  async function loadPrizes() {
    const list = $('#prizeList'), mine = $('#myPrizes'); list.textContent = '';
    try {
      const r = await rawApi('/api/rounds');
      if (me) {
        mine.textContent = '';
        let wins = []; try { wins = await rawApi('/api/me/prizes'); } catch (e) {}
        if (wins.length) {
          mine.append(el('div', { class: 'card quote' }, el('h2', {}, T.myWins), wins.map(w => el('div', { class: 'win' },
            el('div', {}, `${w.roundName} · ${T.place(w.place)}${w.amount != null ? ' · ' + money(w.amount) : ''}${w.title ? ' · ' + w.title : ''}`),
            el('a', { class: 'btn gold sm', href: '/voucher.html?code=' + encodeURIComponent(w.code) }, T.voucher), w.redeemed ? el('span', { class: 'badge' }, T.redeemed) : ''))));
        }
      } else mine.textContent = '';
      if (!r.rounds.length) { list.append(el('div', { class: 'card center' }, T.noRounds)); return; }
      r.rounds.forEach(rd => {
        const card = el('div', { class: 'card' }, el('h2', {}, rd.name), el('div', { class: 'note' }, rd.kind === 'grand' ? '' : `${rd.start} → ${rd.end}`));
        const pz = el('div', { class: 'prizes' });
        rd.prizes.filter(p => p.amount != null || p.title || p.hasImage).forEach(p => {
          const w = rd.winners.find(x => x.place === p.place);
          pz.append(el('div', { class: 'prize p' + p.place },
            p.hasImage ? el('img', { src: `/api/prize-image/${rd.id}/${p.place}`, alt: '', loading: 'lazy' }) : '',
            el('div', { class: 'pl' }, T.place(p.place)), el('div', { class: 'am' }, p.amount != null ? money(p.amount) : (p.title || '')),
            p.amount != null && p.title ? el('div', { class: 'note' }, p.title) : '', w ? el('div', { class: 'wn' }, '🏆 ' + w.name) : ''));
        });
        card.append(pz);
        if (rd.status === 'drawn') card.append(el('div', { class: 'row', style: 'margin-top:12px' }, el('a', { class: 'btn sm', href: '/draw.html?round=' + rd.id }, T.watch)));
        list.append(card);
      });
    } catch (e) { list.append(el('div', { class: 'msg err' }, e.message)); }
  }

  async function loadPrev() {
    const box = $('#prevList'); box.textContent = '';
    const rows = await rawApi('/api/previous');
    if (!rows.length) { box.append(el('div', {}, T.noPrev)); return; }
    let cur = null;
    rows.forEach(r => {
      if (r.date !== cur) { cur = r.date; box.append(el('h3', {}, r.date)); }
      box.append(el('div', { class: 'q' }, el('div', {}, `${dv(r.qnum)}. ${r.text}`), el('div', { class: 'hintbox' }, `✔ ${r.answer}`), r.explanation ? el('div', { class: 'note' }, r.explanation) : ''));
    });
  }

  setInterval(() => { if (!$('#tab-board').classList.contains('hide')) loadBoard(); }, 30000);
  setInterval(async () => { try { const c = await rawApi('/api/config'); if (cfg && c.today !== cfg.today) { applyConfig(c); loadQuiz(); } } catch (e) {} }, 60000);

  (async () => {
    try {
      applyConfig(await rawApi('/api/config')); await loadNames();
      try { const u = await rawApi('/api/me'); setMe(u); loadQuiz(); loadPrizes(); } catch (e) { showLogin(); }
    } catch (e) { $('#quizArea').append(el('div', { class: 'msg err' }, e.message)); }
  })();
})();
