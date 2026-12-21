const crypto = require('crypto');

const SECRET = process.env.SESSION_SECRET || '';
const ADMIN_USER = process.env.ADMIN_USERNAME || 'admin';
const ADMIN_PASS = process.env.ADMIN_PASSWORD || '';
const SESSION_HOURS = 12;

if (!SECRET || SECRET.length < 16 || !ADMIN_PASS || ADMIN_PASS.length < 8) {
  console.error('Please set SESSION_SECRET (16+ characters) and ADMIN_PASSWORD (8+ characters). See README.md.');
  process.exit(1);
}

const sign = (v) => crypto.createHmac('sha256', SECRET).update(v).digest('base64url');
function safeEq(a, b) {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

function checkLogin(user, pass) {
  // evaluate both so timing does not reveal which one was wrong
  const u = safeEq(user, ADMIN_USER);
  const p = safeEq(pass, ADMIN_PASS);
  return u && p;
}

function makeToken() {
  const exp = Date.now() + SESSION_HOURS * 3600 * 1000;
  const body = `admin.${exp}`;
  return `${body}.${sign(body)}`;
}

function verifyToken(tok) {
  if (!tok) return false;
  const parts = tok.split('.');
  if (parts.length !== 3) return false;
  const body = `${parts[0]}.${parts[1]}`;
  if (!safeEq(sign(body), parts[2])) return false;
  return parts[0] === 'admin' && Number(parts[1]) > Date.now();
}

function readCookie(req, name) {
  const h = req.headers.cookie || '';
  for (const p of h.split(';')) {
    const i = p.indexOf('=');
    if (i > 0 && p.slice(0, i).trim() === name) return decodeURIComponent(p.slice(i + 1).trim());
  }
  return null;
}

const COOKIE = 'fin_admin';
function setSession(res) {
  const secure = process.env.NODE_ENV === 'production';
  res.setHeader('Set-Cookie', `${COOKIE}=${encodeURIComponent(makeToken())}; HttpOnly; Path=/; SameSite=Strict; Max-Age=${SESSION_HOURS * 3600}${secure ? '; Secure' : ''}`);
}
function clearSession(res) {
  res.setHeader('Set-Cookie', `${COOKIE}=; HttpOnly; Path=/; SameSite=Strict; Max-Age=0`);
}

// Every /api/admin/* route (except login) goes through this on the SERVER.
function requireAdmin(req, res, next) {
  if (!verifyToken(readCookie(req, COOKIE))) return res.status(401).json({ error: 'އެޑްމިން ލޮގިން ކުރަންޖެހެއެވެ' });
  // CSRF defence on top of SameSite=Strict: state-changing calls must carry our header
  if (!['GET', 'HEAD'].includes(req.method) && req.headers['x-requested-with'] !== 'fin') {
    return res.status(403).json({ error: 'Blocked' });
  }
  next();
}

// ---- participant sessions (set after a correct name + PIN) ----
const UCOOKIE = 'fin_user';
const USER_DAYS = 45;
function setUserSession(res, pid, ver) {
  const exp = Date.now() + USER_DAYS * 86400000;
  const body = `u.${pid}.${ver}.${exp}`;
  const secure = process.env.NODE_ENV === 'production';
  res.setHeader('Set-Cookie', `${UCOOKIE}=${encodeURIComponent(`${body}.${sign(body)}`)}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${USER_DAYS * 86400}${secure ? '; Secure' : ''}`);
}
function clearUserSession(res) {
  res.setHeader('Set-Cookie', `${UCOOKIE}=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0`);
}
function readUser(req) {
  const tok = readCookie(req, UCOOKIE);
  if (!tok) return null;
  const p = tok.split('.');
  if (p.length !== 5 || p[0] !== 'u') return null;
  if (!safeEq(sign(p.slice(0, 4).join('.')), p[4])) return null;
  if (!(Number(p[3]) > Date.now())) return null;
  return { pid: Number(p[1]), ver: Number(p[2]) };
}

module.exports = { checkLogin, setSession, clearSession, requireAdmin, setUserSession, clearUserSession, readUser };
