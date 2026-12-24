// Draws the prize voucher on a canvas (so the Thaana font and the winner's name are exact), then offers PNG download.
(async function () {
  const { el, api, FAMILY } = FIN;
  const $ = s => document.querySelector(s);
  const code = (new URLSearchParams(location.search).get('code') || '').trim();
  let cfg, v;
  try { cfg = await FIN.initSite(); await FIN.fontsReady(cfg); v = await api('/api/voucher/' + encodeURIComponent(code)); }
  catch (e) { $('#msg').append(el('div', { class: 'msg err' }, e.message)); return; }

  const loadImg = src => new Promise(res => { const i = new Image(); i.onload = () => res(i); i.onerror = () => res(null); i.src = src; });
  const logo = cfg.logoUrl ? await loadImg(cfg.logoUrl) : null;
  const prizeImg = v.hasImage ? await loadImg(`/api/prize-image/${v.roundId}/${v.place}`) : null;

  const cv = $('#cv'), ctx = cv.getContext('2d'), W = cv.width, H = cv.height;
  const GOLD = '#f4d77a', GOLD2 = '#e3b23c';
  const LATIN = 'system-ui, "Segoe UI", Arial, sans-serif';

  function rr(x, y, w, h, r) { ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath(); }
  function star(cx, cy, r1, r2, n) { ctx.beginPath(); for (let i = 0; i < n * 2; i++) { const r = i % 2 ? r2 : r1, a = Math.PI * i / n - Math.PI / 2; ctx.lineTo(cx + r * Math.cos(a), cy + r * Math.sin(a)); } ctx.closePath(); }
  function fit(text, maxW, size, weight, family) { let s = size; do { ctx.font = `${weight} ${s}px ${family}`; s -= 2; } while (ctx.measureText(text).width > maxW && s > 20); }
  function text(t, x, y, size, color, o) {
    o = o || {}; ctx.save(); ctx.direction = o.dir || 'rtl'; ctx.textAlign = o.align || 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = color;
    fit(t, o.maxW || 1200, size, o.weight || 700, o.family || FAMILY); ctx.fillText(t, x, y); ctx.restore();
  }
  function crescent(cx, cy, r, col) { // moon shape cut out on a separate layer, so the voucher itself never gets holes
    const o = document.createElement('canvas'); o.width = o.height = Math.ceil(r * 2 + 8); const c = o.getContext('2d'), m = o.width / 2;
    c.fillStyle = col; c.beginPath(); c.arc(m, m, r, 0, 2 * Math.PI); c.fill();
    c.globalCompositeOperation = 'destination-out'; c.beginPath(); c.arc(m + r * 0.38, m - r * 0.1, r * 0.82, 0, 2 * Math.PI); c.fill();
    ctx.drawImage(o, cx - m, cy - m);
  }
  function lantern(x, y, s) {
    ctx.save(); ctx.translate(x, y); ctx.scale(s, s); ctx.strokeStyle = GOLD2; ctx.fillStyle = GOLD2; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.moveTo(0, -60); ctx.lineTo(0, -40); ctx.stroke(); ctx.fillRect(-18, -40, 36, 10);
    ctx.fillStyle = '#0f8a64'; ctx.beginPath(); ctx.moveTo(-26, -30); ctx.lineTo(26, -30); ctx.lineTo(18, 40); ctx.lineTo(-18, 40); ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.strokeStyle = GOLD; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(0, -28); ctx.lineTo(0, 38); ctx.moveTo(-12, -22); ctx.lineTo(-8, 34); ctx.moveTo(12, -22); ctx.lineTo(8, 34); ctx.stroke();
    ctx.fillStyle = GOLD2; ctx.fillRect(-20, 40, 40, 9); ctx.restore();
  }

  // background
  const g = ctx.createLinearGradient(0, 0, W, H); g.addColorStop(0, '#0b1f3a'); g.addColorStop(0.55, '#0a3350'); g.addColorStop(1, '#0a4a3a');
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = 'rgba(227,178,60,.10)'; ctx.lineWidth = 1.5;
  for (let y = 40; y < H; y += 110) for (let x = 40 + ((y / 110) % 2 ? 55 : 0); x < W; x += 110) { star(x, y, 34, 16, 8); ctx.stroke(); }
  ctx.strokeStyle = GOLD2; ctx.lineWidth = 8; rr(28, 28, W - 56, H - 56, 40); ctx.stroke();
  ctx.strokeStyle = 'rgba(244,215,122,.65)'; ctx.lineWidth = 2.5; rr(52, 52, W - 104, H - 104, 28); ctx.stroke();
  [[84, 84], [W - 84, 84], [84, H - 84], [W - 84, H - 84]].forEach(([x, y]) => { ctx.fillStyle = GOLD2; star(x, y, 22, 10, 8); ctx.fill(); });
  crescent(W - 190, 170, 56, GOLD); crescent(190, 170, 56, GOLD);
  lantern(W - 300, 150, 1.1); lantern(300, 150, 1.1);

  // header: logo or site name, then the title
  let y = 110;
  if (logo) { const h = 110, w = Math.min(380, logo.width * h / logo.height); ctx.drawImage(logo, W / 2 - w / 2, 60, w, h); y = 200; }
  else text(cfg.siteName, W / 2, 105, 50, '#cfe3dc', { weight: 400 });
  const tg = ctx.createLinearGradient(0, y, 0, y + 100); tg.addColorStop(0, '#fff3c4'); tg.addColorStop(1, GOLD2);
  text('ޕްރައިޒް ވައުޗަރ', W / 2, y + 70, 110, tg, { maxW: 900 });
  text('PRIZE VOUCHER', W / 2, y + 150, 34, GOLD, { family: LATIN, weight: 600, dir: 'ltr' });

  // body: optional prize photo on the left
  const bodyX = prizeImg ? W / 2 + 130 : W / 2, bodyW = prizeImg ? 900 : 1200;
  if (prizeImg) {
    const sz = 330, px = 150, py = y + 250;
    ctx.save(); rr(px, py, sz, sz, 28); ctx.clip();
    const s = Math.max(sz / prizeImg.width, sz / prizeImg.height), dw = prizeImg.width * s, dh = prizeImg.height * s;
    ctx.drawImage(prizeImg, px + (sz - dw) / 2, py + (sz - dh) / 2, dw, dh); ctx.restore();
    ctx.strokeStyle = GOLD2; ctx.lineWidth = 6; rr(px, py, sz, sz, 28); ctx.stroke();
    if (v.title) text(v.title, px + sz / 2, py + sz + 36, 32, '#fff', { maxW: sz + 40, weight: 400 });
  }
  text('މި ވައުޗަރު ލިބިގެންވަނީ', bodyX, y + 225, 44, '#cfe3dc', { weight: 400, maxW: bodyW });
  text(v.name, bodyX, y + 315, 110, '#ffffff', { maxW: bodyW });
  const placeTxt = `${v.roundName} · ${v.place} ވަނަ ތަން`;
  text(placeTxt, bodyX, y + 395, 48, GOLD, { maxW: bodyW });
  const pw = 620, ph = 140, pxx = bodyX - pw / 2, pyy = y + 440;
  const pg = ctx.createLinearGradient(pxx, pyy, pxx + pw, pyy + ph); pg.addColorStop(0, '#12a37a'); pg.addColorStop(1, '#0b6b4d');
  ctx.fillStyle = pg; rr(pxx, pyy, pw, ph, 30); ctx.fill(); ctx.strokeStyle = GOLD2; ctx.lineWidth = 5; rr(pxx, pyy, pw, ph, 30); ctx.stroke();
  if (v.amountMvr != null) text('MVR ' + Number(v.amountMvr).toLocaleString('en-US'), bodyX, pyy + ph / 2 + 4, 100, '#fff', { family: LATIN, dir: 'ltr', maxW: pw - 60 });
  else text(v.title || '🎁', bodyX, pyy + ph / 2 + 4, 70, '#fff', { maxW: pw - 60 });

  // footer
  ctx.save(); ctx.fillStyle = 'rgba(0,0,0,.28)'; rr(W / 2 - 330, H - 215, 660, 76, 20); ctx.fill(); ctx.restore();
  text(v.code, W / 2, H - 177, 50, GOLD, { family: '"Courier New", ui-monospace, monospace', dir: 'ltr', maxW: 600 });
  const d = new Date(v.drawnAt); const ds = isNaN(d) ? '' : d.toLocaleDateString('en-GB', { timeZone: 'Indian/Maldives', day: '2-digit', month: 'short', year: 'numeric' });
  text(ds, 200, H - 177, 34, '#cfe3dc', { family: LATIN, dir: 'ltr', weight: 400, maxW: 280 });
  text('މިއީ ހަމައެކަނި އިނާމު ވައުޗަރެކެވެ؛ ފިހާރައިން ވިޔަފާރިކުރާ އަސްލު ފައިސާއެއް  ނޫނެވެ! 🎟️😉.', W / 2, H - 118, 32, '#b8cbd9', { weight: 400, maxW: 1300 });
  text('Prize voucher - not legal tender. Redeemable only with the organiser.', W / 2, H - 78, 24, '#8fa7bb', { family: LATIN, dir: 'ltr', weight: 400, maxW: 1300 });
  if (v.redeemed) {
    ctx.save(); ctx.translate(W / 2, H / 2); ctx.rotate(-0.25); ctx.globalAlpha = 0.85; ctx.strokeStyle = '#ff6b5e'; ctx.lineWidth = 12; rr(-360, -90, 720, 180, 24); ctx.stroke();
    text('REDEEMED · ބޭނުންކޮށްފި', 0, 0, 64, '#ff6b5e', { family: LATIN, dir: 'ltr' }); ctx.restore();
  }

  cv.classList.remove('hide'); $('#dl').classList.remove('hide'); $('#pr').classList.remove('hide');
  $('#dl').onclick = () => cv.toBlob(b => { const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = `voucher-${v.code}.png`; document.body.append(a); a.click(); a.remove(); }, 'image/png');
  $('#pr').onclick = () => window.print();
})();
