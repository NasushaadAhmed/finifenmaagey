(function () {
  const $ = s => document.querySelector(s);
  const el = (tag, attrs, ...kids) => {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (k === 'class') e.className = v; else if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else e.setAttribute(k, v);
    }
    kids.flat().forEach(c => e.append(c && c.nodeType ? c : document.createTextNode(c == null ? '' : c)));
    return e;
  };
  const T = {
    submit: 'ޖަވާބު ހުށަހަޅާ', done: 'ޖަވާބު ހުށަހެޅުނު', score: 'ތިބާގެ ނަތީޖާ', outOf: 'ގެ ތެރެއިން', pts: 'ޕޮއިންޓް',
    rounds: 'ބައިވެރިވި ރައުންޑު', hint: 'ހިންޓް', salawath: 'ޞަލަވާތް', tap: 'ޞައްލަ اللَّه ޢަލައިހި ވަސައްލަމް', unlock: 'ހިންޓް ހުޅުވާ',
    pickName: 'ފުރަތަމަ ނަން ހޮވާ', loading: 'ލޯޑުވަނީ...', wrong: 'ރަނގަޅު ނޫން', right: 'ރަނގަޅު', day: 'ރަމަޟާނުގެ',
    noPrev: 'ކުރީގެ ސުވާލެއް ނެތް.', noLb: 'އަދި ބައިވެރިން ނެތެވެ.', confirmSend: 'ހުރިހާ ޖަވާބު ހުށަހަޅަންވީ ހެއްޔެވެ؟ ހުށަހެޅުމަށްފަހު ބަދަލެއް ނުކުރެވެނޭ.',
    level: { easy: 'ފަސޭހަ', moderate: 'އުނދަގޫ', difficult: 'ކުޑަކޮށް އުނދަގޫ', very_hard: 'ވަރަށް އުދަނގޫ', expert: 'އެކްސްޕާޓް', championship: 'ޗެމްޕިއަންޝިޕް' },
    mcq: 'ހަތަރު ޖަވާބުން ރަނގަޅު ޖަވާބު ހޮވާ', direct: 'ޖަވާބު ލިޔުއްވާ',
  };
  let cfg = null, me = null, counts = {}, answers = {};

  async function api(path, opts) {
    const r = await fetch(path, opts);
    let j = null; try { j = await r.json(); } catch (e) {}
    if (!r.ok) throw new Error((j && j.error) || 'މައްސަލައެއް ދިމާވެއްޖެ');
    return j;
  }
  const dv = n => String(n); // keep Latin digits (clearer on all phones)

  function applyConfig(c) {
    cfg = c;
    $('#siteName').textContent = c.siteName;
    document.title = c.siteName;
    if (c.logoUrl) {
      const box = $('#logoBox'); box.textContent = '';
      box.append(el('img', { class: 'logo', src: c.logoUrl, alt: c.siteName }));
    }
    if (c.fontUrl) {
      const fmt = c.fontMime === 'font/woff2' ? 'woff2' : c.fontMime === 'font/woff' ? 'woff' : 'truetype';
      const st = document.createElement('style');
      st.textContent = `@font-face{font-family:"FarumaCustom";src:url(${c.fontUrl}) format("${fmt}");font-display:swap}`;
      document.head.append(st);
    }
    $('#dayInfo').textContent = c.ramadanDay ? `${T.day} ${dv(c.ramadanDay)} ވަނަ ދުވަސް · ${T.level[c.level]}` : '';
    if (c.quote) {
      $('#qAr').textContent = c.quote.arabic || '';
      $('#qDv').textContent = c.quote.dhivehi;
      $('#qSrc').textContent = c.quote.source || '';
    } else $('#quoteCard').classList.add('hide');
  }

  // tabs
  document.querySelectorAll('nav.tabs button').forEach(b => b.addEventListener('click', () => {
    document.querySelectorAll('nav.tabs button').forEach(x => x.classList.toggle('on', x === b));
    ['quiz', 'board', 'prev'].forEach(t => $('#tab-' + t).classList.toggle('hide', t !== b.dataset.tab));
    if (b.dataset.tab === 'board') loadBoard();
    if (b.dataset.tab === 'prev') loadPrev();
  }));

  async function loadNames() {
    const list = await api('/api/participants');
    const sel = $('#who');
    list.forEach(p => sel.append(el('option', { value: p.id }, p.name)));
    const saved = (() => { try { return localStorage.getItem('fin_me'); } catch (e) { return null; } })();
    if (saved && list.some(p => String(p.id) === saved)) { sel.value = saved; loadQuiz(); }
  }
  $('#who').addEventListener('change', () => {
    try { localStorage.setItem('fin_me', $('#who').value); } catch (e) {}
    loadQuiz();
  });

  async function loadQuiz() {
    const area = $('#quizArea'); area.textContent = '';
    me = Number($('#who').value);
    if (!me) return;
    area.append(el('div', { class: 'note center' }, T.loading));
    let q;
    try { q = await api('/api/quiz?participantId=' + me); } catch (e) { area.textContent = ''; area.append(el('div', { class: 'msg err' }, e.message)); return; }
    area.textContent = '';
    if (!q.available) { area.append(el('div', { class: 'card center' }, q.message)); return; }
    if (q.submitted) {
      area.append(el('div', { class: 'card center' },
        el('div', { class: 'badge' }, T.done),
        el('div', { class: 'big' }, `${dv(q.score)} / ${dv(q.max)}`),
        el('div', {}, `${T.score}: ${dv(q.score)} ${T.pts}`),
        el('div', { class: 'note' }, 'މިއަދުގެ ޖަވާބު ހުށަހެޅިއްޖެއެވެ. ޔޫ ހާދަ މޮޅޭ! ލީޑަރބޯޑު ބައްލަވާލައްވާ.')));
      return;
    }
    answers = {};
    const card = el('div', { class: 'card' });
    // salawath counter (hint reward)
    const target = cfg.salawathTarget;
    const key = 'fin_cnt_' + cfg.today + '_' + me;
    let cnt = 0; try { cnt = Number(localStorage.getItem(key)) || 0; } catch (e) {}
    const cntEl = el('div', { class: 'count' }, `${dv(cnt)}/${dv(target)}`);
    const barI = el('i'); const bar = el('div', { class: 'bar' }, barI);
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
          b.addEventListener('click', async () => {
            try { const r = await api('/api/hint', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ participantId: me, questionId: x.id, count: cnt }) }); if (r.hint) show(r.hint); }
            catch (e) { alert(e.message); }
          });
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
      const missing = q.questions.some(x => !(answers[x.id] || '').trim());
      if (missing) { err.textContent = 'ހުރިހާ ސުވާލަކަށް ޖަވާބު ދެއްވާ.'; err.classList.remove('hide'); return; }
      if (!confirm(T.confirmSend)) return;
      btn.disabled = true;
      try {
        await api('/api/submit', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ participantId: me, answers }) });
        loadQuiz();
      } catch (e) { err.textContent = e.message; err.classList.remove('hide'); btn.disabled = false; if (/ހުށަހަޅާފައި/.test(e.message)) loadQuiz(); }
    });
    card.append(err, btn);
    area.append(card);
    upd();
  }

  async function loadBoard() {
    const ul = $('#lb'); ul.textContent = '';
    try {
      const rows = await api('/api/leaderboard');
      if (!rows.length) { ul.append(el('li', {}, T.noLb)); return; }
      rows.forEach(r => ul.append(el('li', { class: r.rank <= 3 ? 'r' + r.rank : '' },
        el('div', { class: 'rk' }, dv(r.rank)), el('div', { class: 'nm' }, r.name, el('div', { class: 'rd' }, `${T.rounds}: ${dv(r.rounds)}`)),
        el('div', { class: 'pt' }, dv(r.total)))));
      $('#lbNote').textContent = 'ލީޑަރބޯޑު އަމިއްލައަށް އާވާނެއެވެ.';
    } catch (e) { ul.append(el('li', {}, e.message)); }
  }
  async function loadPrev() {
    const box = $('#prevList'); box.textContent = '';
    const rows = await api('/api/previous');
    if (!rows.length) { box.append(el('div', {}, T.noPrev)); return; }
    let cur = null;
    rows.forEach(r => {
      if (r.date !== cur) { cur = r.date; box.append(el('h3', {}, r.date)); }
      box.append(el('div', { class: 'q' }, el('div', {}, `${dv(r.qnum)}. ${r.text}`), el('div', { class: 'hintbox' }, `✔ ${r.answer}`), r.explanation ? el('div', { class: 'note' }, r.explanation) : ''));
    });
  }

  // auto-refresh: leaderboard every 30s while open; recheck the server date every minute
  setInterval(() => { if (!$('#tab-board').classList.contains('hide')) loadBoard(); }, 30000);
  setInterval(async () => {
    try { const c = await api('/api/config'); if (cfg && c.today !== cfg.today) { applyConfig(c); loadQuiz(); } } catch (e) {}
  }, 60000);

  (async () => {
    try { applyConfig(await api('/api/config')); await loadNames(); } catch (e) { $('#quizArea').append(el('div', { class: 'msg err' }, e.message)); }
  })();
})();
