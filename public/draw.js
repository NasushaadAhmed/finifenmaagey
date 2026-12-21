(async function () {
  const { el, api, FAMILY } = FIN;
  const $ = s => document.querySelector(s);
  const stage = $('#stage'), go = $('#go');
  const T = {
    spin: '🎡 ސްޕިން ކުރޭ', reveal: '🎁 ފާޅުކުރޭ', next: 'ދެން ➜', finish: 'ނިމުނު ✔', again: '↻ އަލުން ބަލާ',
    place: n => `${n} ވަނަ ތަން`, winnerIs: 'ކާމިޔާބުވީ', tie: 'އެއް ޕޮއިންޓްގައި ތިބި މީހުންގެ ތެރެއިން ސްޕިން ވީލް އިން ވަކިކުރެވުނު',
    direct: 'ޕޮއިންޓުން ކާމިޔާބުވި', pts: 'ޕޮއިންޓް', all: 'ކާމިޔާބުވި ހުރިހާ މީހުން', voucherNote: 'ވައުޗަރު ތިބާގެ ޖާއިޒާ ޓެބްގައި ފެންނާނެއެވެ.', failed: 'ޑރޯ ނުފެނުނެވެ.',
  };
  const id = Number(new URLSearchParams(location.search).get('round'));
  let cfg, data;
  try { cfg = await FIN.initSite(); await FIN.fontsReady(cfg); data = await api('/api/rounds/' + id + '/draw'); }
  catch (e) { stage.textContent = ''; stage.append(el('div', { class: 'msg err' }, e.message || T.failed)); return; }

  const money = a => `MVR ${Number(a).toLocaleString('en-US')}`;
  const click = label => new Promise(res => { go.textContent = label; go.classList.remove('hide'); go.onclick = () => { go.classList.add('hide'); res(); }; });
  const sleep = ms => new Promise(r => setTimeout(r, ms));

  // ---- wheel ----
  const COLORS = ['#0f8a64', '#12315a', '#c99a2e', '#0b6b4d', '#1d4f86', '#e3b23c'];
  function makeWheel(names) {
    const box = el('div', { class: 'wheelbox' }, el('div', { class: 'pointer' }));
    const cv = el('canvas'); box.append(cv);
    const size = Math.max(220, Math.min(440, stage.clientWidth - 40)), dpr = window.devicePixelRatio || 1;
    cv.width = size * dpr; cv.height = size * dpr; cv.style.width = size + 'px'; cv.style.height = size + 'px';
    const ctx = cv.getContext('2d'); ctx.scale(dpr, dpr);
    const n = names.length, a = 2 * Math.PI / n, R = size / 2 - 6, C = size / 2;
    function draw(theta, hi) {
      ctx.clearRect(0, 0, size, size);
      for (let i = 0; i < n; i++) {
        const s = theta + i * a;
        ctx.beginPath(); ctx.moveTo(C, C); ctx.arc(C, C, R, s, s + a); ctx.closePath();
        ctx.fillStyle = COLORS[i % COLORS.length]; ctx.fill();
        ctx.lineWidth = hi === i ? 6 : 2; ctx.strokeStyle = hi === i ? '#fff' : '#f4d77a'; ctx.stroke();
        ctx.save(); ctx.translate(C, C); ctx.rotate(s + a / 2);
        ctx.fillStyle = (COLORS[i % COLORS.length] === '#e3b23c' || COLORS[i % COLORS.length] === '#c99a2e') ? '#1a1200' : '#fff';
        const fs = Math.max(13, Math.min(26, Math.floor(R * 2 * Math.PI / n / 3.2)));
        ctx.font = `700 ${fs}px ${FAMILY}`; ctx.textAlign = 'right'; ctx.textBaseline = 'middle'; ctx.direction = 'rtl';
        ctx.fillText(names[i], R - 14, 0, R - 50);
        ctx.restore();
      }
      ctx.beginPath(); ctx.arc(C, C, 22, 0, 2 * Math.PI); ctx.fillStyle = '#0b1f3a'; ctx.fill(); ctx.lineWidth = 4; ctx.strokeStyle = '#f4d77a'; ctx.stroke();
      ctx.beginPath(); ctx.arc(C, C, R, 0, 2 * Math.PI); ctx.lineWidth = 6; ctx.strokeStyle = '#f4d77a'; ctx.stroke();
    }
    // pointer is at the top (3*PI/2). Land so the winner's slice centre sits under it.
    function spinTo(winner, ms) {
      const jitter = (Math.random() - 0.5) * a * 0.6;
      const target = 3 * Math.PI / 2 - (winner + 0.5) * a + jitter + 2 * Math.PI * (6 + Math.floor(Math.random() * 3));
      const t0 = performance.now(); let theta0 = 0;
      return new Promise(res => {
        const tick = now => {
          const p = Math.min(1, (now - t0) / ms), e = 1 - Math.pow(1 - p, 4);
          draw(theta0 + (target - theta0) * e);
          if (p < 1) requestAnimationFrame(tick); else { draw(target, winner); res(); }
        };
        requestAnimationFrame(tick);
      });
    }
    draw(0);
    return { box, spinTo };
  }

  // ---- confetti ----
  function confetti() {
    const cv = $('#confetti'), ctx = cv.getContext('2d'); cv.width = innerWidth; cv.height = innerHeight;
    const cols = ['#f4d77a', '#e3b23c', '#0f8a64', '#fff', '#38c98f'];
    const ps = Array.from({ length: 140 }, () => ({ x: Math.random() * cv.width, y: -20 - Math.random() * cv.height * 0.4, vx: (Math.random() - .5) * 3, vy: 2 + Math.random() * 4, s: 5 + Math.random() * 7, r: Math.random() * 6, c: cols[Math.floor(Math.random() * cols.length)] }));
    const t0 = performance.now();
    (function f(now) {
      ctx.clearRect(0, 0, cv.width, cv.height);
      ps.forEach(p => { p.x += p.vx; p.y += p.vy; p.r += .1; ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.r); ctx.fillStyle = p.c; ctx.fillRect(-p.s / 2, -p.s / 4, p.s, p.s / 2); ctx.restore(); });
      if (now - t0 < 3500) requestAnimationFrame(f); else ctx.clearRect(0, 0, cv.width, cv.height);
    })(t0);
  }

  function prizeView(s) {
    const p = s.prize || {}; const box = el('div');
    if (p.amount != null) box.append(el('div', { class: 'am' }, money(p.amount)));
    if (p.title) box.append(el('div', { class: 'note', style: 'font-size:1rem' }, p.title));
    return box;
  }

  async function run() {
    $('#siteName').textContent = data.round.name;
    for (let i = 0; i < data.steps.length; i++) {
      const s = data.steps[i], last = i === data.steps.length - 1;
      stage.textContent = '';
      stage.append(el('div', { class: 'place' }, T.place(s.place)), prizeView(s));
      if (s.prize.hasImage) stage.append(el('img', { src: `/api/prize-image/${data.round.id}/${s.place}`, style: 'max-width:60%;max-height:180px;border-radius:14px;margin:8px auto;display:block', alt: '' }));
      let wheel = null;
      if (s.method === 'wheel') {
        stage.append(el('div', { class: 'note' }, T.tie));
        wheel = makeWheel(s.candidates); stage.append(wheel.box);
        await click(T.spin); await wheel.spinTo(s.winnerIndex, 6500); await sleep(500);
      } else { await click(T.reveal); }
      const card = el('div', { class: 'winnerCard' }, el('div', { class: 'note' }, T.winnerIs), el('div', { class: 'nm' }, s.name), el('div', { class: 'note' }, s.method === 'wheel' ? `${s.score} ${T.pts} · 🎡` : `${s.score} ${T.pts}`));
      if (s.prize.amount != null) card.append(el('div', { class: 'am' }, money(s.prize.amount)));
      if (s.prize.hasImage) card.append(el('img', { src: `/api/prize-image/${data.round.id}/${s.place}`, alt: '' }));
      card.append(el('div', { class: 'note' }, T.voucherNote));
      stage.append(card); confetti();
      await click(last ? T.finish : T.next);
    }
    stage.textContent = '';
    stage.append(el('h2', {}, T.all), ...data.steps.slice().reverse().map(s => el('div', { class: 'winnerCard' }, el('div', { class: 'note' }, T.place(s.place)), el('div', { class: 'nm' }, s.name),
      s.prize.amount != null ? el('div', { class: 'am' }, money(s.prize.amount)) : '')));
    confetti();
    await click(T.again); location.reload();
  }
  run();
})();
