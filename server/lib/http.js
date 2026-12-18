// HTTP segédfüggvények: JSON-válasz, törzs beolvasása, sütik, hibák, egyszerű sebességkorlát.

export class HttpError extends Error {
  constructor(status, message, code) {
    super(message);
    this.status = status;
    this.code = code || null;
  }
}

export const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-Frame-Options': 'SAMEORIGIN',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()'
};

export function sendJson(res, status, data, headers = {}) {
  res.writeHead(status, {
    ...SECURITY_HEADERS,
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...headers
  });
  res.end(JSON.stringify(data));
}

export function sendText(res, status, text, type = 'text/plain; charset=utf-8', headers = {}) {
  res.writeHead(status, { ...SECURITY_HEADERS, 'Content-Type': type, 'Cache-Control': 'no-store', ...headers });
  res.end(text);
}

export async function readJson(req, limit = 64 * 1024) {
  const type = req.headers['content-type'] || '';
  if (!type.includes('application/json')) throw new HttpError(415, 'JSON tartalom szükséges');
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new HttpError(413, 'Túl nagy kérés');
    chunks.push(chunk);
  }
  if (!size) return {};
  try {
    const data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error();
    return data;
  } catch {
    throw new HttpError(400, 'Hibás JSON');
  }
}

export function parseCookies(req) {
  const out = {};
  for (const part of String(req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    const k = part.slice(0, i).trim();
    if (!k) continue;
    try { out[k] = decodeURIComponent(part.slice(i + 1).trim()); } catch { /* hibás süti */ }
  }
  return out;
}

export function isSecureRequest(req) {
  return req.headers['x-forwarded-proto'] === 'https' || Boolean(req.socket.encrypted);
}

export function cookie(name, value, { maxAge, path = '/', sameSite = 'Lax', secure = false } = {}) {
  let c = `${name}=${encodeURIComponent(value)}; Path=${path}; HttpOnly; SameSite=${sameSite}`;
  if (maxAge != null) c += `; Max-Age=${Math.floor(maxAge)}`;
  if (secure) c += '; Secure';
  return c;
}

export function clientIp(req) {
  const fwd = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  return fwd || req.socket.remoteAddress || '';
}

// Állapotot módosító kérésnél kötelező a saját fejléc (CSRF elleni védelem):
// egy idegen oldal böngészőből nem tud ilyen fejlécet küldeni előzetes CORS-engedély nélkül.
export function requireCsrfHeader(req) {
  if (req.headers['x-lm-request'] !== '1') throw new HttpError(403, 'Hiányzó biztonsági fejléc');
  const origin = req.headers.origin;
  if (origin) {
    const host = req.headers['x-forwarded-host'] || req.headers.host;
    try {
      if (new URL(origin).host !== host) throw new Error();
    } catch {
      throw new HttpError(403, 'Idegen eredetű kérés');
    }
  }
}

// Egyszerű, memóriában tartott sebességkorlát (pl. bejelentkezés, regisztráció, foglalás).
const buckets = new Map();
export function rateLimit(key, { max, windowMs }) {
  const now = Date.now();
  let b = buckets.get(key);
  if (!b || b.reset < now) {
    b = { count: 0, reset: now + windowMs };
    buckets.set(key, b);
  }
  b.count++;
  if (buckets.size > 10000) {
    for (const [k, v] of buckets) if (v.reset < now) buckets.delete(k);
  }
  if (b.count > max) {
    const err = new HttpError(429, 'Túl sok próbálkozás. Kérjük, próbáld újra később.');
    err.retryAfter = Math.ceil((b.reset - now) / 1000);
    throw err;
  }
}
export function resetRateLimit(key) {
  buckets.delete(key);
}

// Bemeneti adatok ellenőrzése
export const str = (v, { max = 500, min = 0, field = 'mező' } = {}) => {
  const s = typeof v === 'string' ? v.trim() : v == null ? '' : String(v).trim();
  if (s.length < min) throw new HttpError(400, `Hiányzó vagy túl rövid: ${field}`);
  if (s.length > max) throw new HttpError(400, `Túl hosszú: ${field}`);
  return s;
};
export const int = (v, { min = -Infinity, max = Infinity, field = 'szám', nullable = false } = {}) => {
  if ((v === null || v === '' || v === undefined) && nullable) return null;
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) throw new HttpError(400, `Érvénytelen ${field}`);
  return n;
};
export const email = (v) => {
  const s = str(v, { max: 200, min: 3, field: 'e-mail-cím' }).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(s)) throw new HttpError(400, 'Érvénytelen e-mail-cím');
  return s;
};
export const phone = (v) => {
  const s = str(v, { max: 40, field: 'telefonszám' });
  if (s.replace(/\D/g, '').length < 9) throw new HttpError(400, 'Érvénytelen telefonszám');
  return s;
};
export const isoDate = (v, field = 'dátum') => {
  const s = String(v || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(Date.parse(s + 'T00:00:00Z'))) throw new HttpError(400, `Érvénytelen ${field}`);
  return s;
};
export const hhmm = (v, field = 'időpont') => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(v || ''));
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) throw new HttpError(400, `Érvénytelen ${field}`);
  return Number(m[1]) * 60 + Number(m[2]);
};
