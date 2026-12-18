// Jelszavak (scrypt) és munkamenetek. A munkamenet-azonosítót csak hash-elve tároljuk az adatbázisban.
import { scrypt, randomBytes, timingSafeEqual, createHash } from 'node:crypto';
import { promisify } from 'node:util';
import { nowIso } from '../db/index.js';
import { parseCookies, cookie, isSecureRequest, clientIp, HttpError } from './http.js';

const scryptAsync = promisify(scrypt);
const PARAMS = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

export async function hashPassword(password) {
  const salt = randomBytes(16);
  const key = await scryptAsync(String(password), salt, 64, PARAMS);
  return `scrypt$${PARAMS.N}$${PARAMS.r}$${PARAMS.p}$${salt.toString('base64')}$${key.toString('base64')}`;
}

export async function verifyPassword(password, stored) {
  if (!stored || !stored.startsWith('scrypt$')) {
    // időzítés-egyenlősítés nem létező fióknál is
    await scryptAsync('x', 'salt-salt-salt-1', 64, PARAMS);
    return false;
  }
  const [, N, r, p, saltB64, keyB64] = stored.split('$');
  const expected = Buffer.from(keyB64, 'base64');
  const key = await scryptAsync(String(password), Buffer.from(saltB64, 'base64'), expected.length, { N: Number(N), r: Number(r), p: Number(p), maxmem: PARAMS.maxmem });
  return expected.length === key.length && timingSafeEqual(expected, key);
}

export const sha256 = (s) => createHash('sha256').update(String(s)).digest('hex');
export const randomToken = (bytes = 32) => randomBytes(bytes).toString('base64url');

const COOKIES = {
  admin: { name: 'lm_admin', path: '/', sameSite: 'Strict', days: 14 },
  customer: { name: 'lm_vendeg', path: '/', sameSite: 'Lax', days: 60 }
};

export async function createSession(db, req, kind, userId) {
  const token = randomToken();
  const cfg = COOKIES[kind];
  const expires = new Date(Date.now() + cfg.days * 86400000).toISOString();
  await db.query(
    'INSERT INTO sessions (token_hash, kind, user_id, created_at, expires_at, ip, user_agent) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [sha256(token), kind, userId, nowIso(), expires, clientIp(req).slice(0, 80), String(req.headers['user-agent'] || '').slice(0, 300)]
  );
  return cookie(cfg.name, token, { maxAge: cfg.days * 86400, path: cfg.path, sameSite: cfg.sameSite, secure: isSecureRequest(req) });
}

export async function getSession(db, req, kind) {
  const cfg = COOKIES[kind];
  const token = parseCookies(req)[cfg.name];
  if (!token || token.length > 200) return null;
  const { rows } = await db.query('SELECT * FROM sessions WHERE token_hash = ? AND kind = ?', [sha256(token), kind]);
  const s = rows[0];
  if (!s) return null;
  if (s.expires_at < nowIso()) {
    await db.query('DELETE FROM sessions WHERE token_hash = ?', [s.token_hash]);
    return null;
  }
  return s;
}

export async function destroySession(db, req, kind) {
  const cfg = COOKIES[kind];
  const token = parseCookies(req)[cfg.name];
  if (token) await db.query('DELETE FROM sessions WHERE token_hash = ?', [sha256(token)]);
  return cookie(cfg.name, '', { maxAge: 0, path: cfg.path, sameSite: cfg.sameSite, secure: isSecureRequest(req) });
}

export async function requireAdmin(db, req) {
  const s = await getSession(db, req, 'admin');
  if (!s) throw new HttpError(401, 'Bejelentkezés szükséges');
  const { rows } = await db.query('SELECT id, email, name FROM admins WHERE id = ?', [s.user_id]);
  if (!rows[0]) throw new HttpError(401, 'Bejelentkezés szükséges');
  return rows[0];
}

export function validateNewPassword(pw, min = 10) {
  const s = String(pw || '');
  if (s.length < min) throw new HttpError(400, `A jelszó legalább ${min} karakter legyen.`);
  if (s.length > 200) throw new HttpError(400, 'Túl hosszú jelszó.');
  return s;
}
