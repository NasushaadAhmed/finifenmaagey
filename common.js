// Small helpers shared by the public pages (quiz, draw, voucher).
window.FIN = (function () {
  const el = (tag, attrs, ...kids) => {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (k === 'class') e.className = v; else if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else if (k === 'value') e.value = v; else e.setAttribute(k, v);
    }
    kids.flat().forEach(c => e.append(c && c.nodeType ? c : document.createTextNode(c == null ? '' : c)));
    return e;
  };
  async function api(path, opts) {
    opts = opts || {};
    const headers = Object.assign({ 'X-Requested-With': 'fin' }, opts.headers || {});
    let body = opts.body;
    if (opts.json !== undefined) { headers['Content-Type'] = 'application/json'; body = JSON.stringify(opts.json); }
    const r = await fetch(path, { method: opts.method || (body ? 'POST' : 'GET'), headers, body, credentials: 'same-origin' });
    let j = null; try { j = await r.json(); } catch (e) { /* not json */ }
    if (!r.ok) { const e = new Error((j && j.error) || 'މައްސަލައެއް ދިމާވެއްޖެ'); e.status = r.status; e.code = j && j.code; e.login = r.status === 401 && j && j.code === 'login'; throw e; }
    return j;
  }
  function applyFont(c) {
    if (!c.fontUrl) return;
    const fmt = c.fontMime === 'font/woff2' ? 'woff2' : c.fontMime === 'font/woff' ? 'woff' : 'truetype';
    const st = document.createElement('style');
    st.textContent = `@font-face{font-family:"FarumaCustom";src:url(${c.fontUrl}) format("${fmt}");font-display:swap}`;
    document.head.append(st);
  }
  // loads settings, applies font + site name + logo to the page header (if it has one)
  async function initSite() {
    const c = await api('/api/config');
    applyFont(c);
    const n = document.querySelector('#siteName'); if (n) n.textContent = c.siteName;
    document.title = c.siteName;
    if (c.logoUrl) { const box = document.querySelector('#logoBox'); if (box) { box.textContent = ''; box.append(el('img', { class: 'logo', src: c.logoUrl, alt: c.siteName })); } }
    return c;
  }
  const FAMILY = '"FarumaCustom","Faruma","MV Faruma","FallbackThaana","Noto Sans Thaana",system-ui,sans-serif';
  async function fontsReady(cfg) {
    try {
      const jobs = [document.fonts.load('700 40px FallbackThaana'), document.fonts.load('400 40px FallbackThaana')];
      if (cfg && cfg.fontUrl) jobs.push(document.fonts.load('40px FarumaCustom'));
      await Promise.all(jobs); await document.fonts.ready;
    } catch (e) { /* draw anyway with fallback */ }
  }
  return { el, api, applyFont, initSite, fontsReady, FAMILY };
})();
