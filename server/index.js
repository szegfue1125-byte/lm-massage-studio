// LM Massage Studio – webszerver: weboldal (public/), adminalkalmazás (public/admin/), API (/api, /api/admin).
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from './config.js';
import { openDatabase, nowIso } from './db/index.js';
import { HttpError, sendJson, SECURITY_HEADERS } from './lib/http.js';
import { handlePublicApi } from './routes/public.js';
import { handleAdminApi } from './routes/admin.js';
import { startReminderJob } from './jobs.js';

const ROOT = resolve(fileURLToPath(new URL('../public', import.meta.url)));

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8', '.xml': 'application/xml; charset=utf-8'
};

const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com",
  "img-src 'self' data: blob:",
  "connect-src 'self'",
  "worker-src 'self'",
  "manifest-src 'self'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'self'"
].join('; ');

async function serveStatic(req, res, pathname) {
  let rel = decodeURIComponent(pathname);
  if (rel === '/admin') {
    res.writeHead(301, { Location: '/admin/' });
    return res.end();
  }
  if (rel.endsWith('/')) rel += 'index.html';
  const file = normalize(join(ROOT, rel));
  if (!file.startsWith(ROOT)) return sendJson(res, 403, { ok: false, message: 'Tiltott útvonal' });
  let target = file;
  try {
    const s = await stat(target);
    if (s.isDirectory()) target = join(target, 'index.html');
  } catch {
    if (!extname(target)) target += '.html';
  }
  try {
    const body = await readFile(target);
    const ext = extname(target).toLowerCase();
    const isSw = target.endsWith(`${'admin'}/sw.js`);
    const longCache = /[\\/]assets[\\/]/.test(target) && !target.endsWith('fotok.json');
    res.writeHead(200, {
      ...SECURITY_HEADERS,
      'Content-Security-Policy': CSP,
      'Content-Type': TYPES[ext] || 'application/octet-stream',
      'Cache-Control': longCache ? 'public, max-age=604800' : 'no-cache',
      ...(isSw ? { 'Service-Worker-Allowed': '/admin/' } : {}),
      ...(target.includes(`${'/admin/'}`) ? { 'X-Robots-Tag': 'noindex, nofollow' } : {})
    });
    res.end(req.method === 'HEAD' ? undefined : body);
  } catch {
    const notFound = await readFile(join(ROOT, '404.html')).catch(() => null);
    res.writeHead(404, { ...SECURITY_HEADERS, 'Content-Type': 'text/html; charset=utf-8' });
    res.end(notFound || 'Az oldal nem található');
  }
}

export async function startServer({ port = config.port, host = config.host, env = process.env, quiet = false } = {}) {
  const db = await openDatabase(env);
  if (!quiet) console.log(`Adatbázis: ${db.kind}${db.durable ? ' (tartós)' : ' (IDEIGLENES – nem tartós!)'}`);

  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost');
      if (url.pathname.startsWith('/api/admin/') || url.pathname === '/api/admin') return await handleAdminApi(db, req, res, url);
      if (url.pathname.startsWith('/api/')) return await handlePublicApi(db, req, res, url);
      if (req.method !== 'GET' && req.method !== 'HEAD') return sendJson(res, 405, { ok: false, message: 'Nem támogatott metódus' });
      await serveStatic(req, res, url.pathname);
    } catch (err) {
      if (err instanceof HttpError) {
        const headers = err.retryAfter ? { 'Retry-After': String(err.retryAfter) } : {};
        return sendJson(res, err.status, { ok: false, message: err.message, code: err.code }, headers);
      }
      console.error(nowIso(), err);
      if (!res.headersSent) sendJson(res, 500, { ok: false, message: 'Szerverhiba. Kérjük, próbáld újra.' });
    }
  });
  server.on('error', (err) => {
    console.error('A szerver nem tudott elindulni:', err);
    process.exit(1);
  });
  await new Promise((r) => server.listen(port, host, r));
  const stopJobs = env.DISABLE_JOBS === '1' ? () => {} : startReminderJob(db);
  if (!quiet) console.log(`LM Massage Studio fut: http://localhost:${server.address().port}`);
  return { server, db, close: async () => { stopJobs(); await new Promise((r) => server.close(r)); await db.close(); } };
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  console.log(`LM Massage Studio indul… (port: ${config.port}, cím: ${config.host}, Node ${process.version})`);
  process.on('unhandledRejection', (err) => console.error('Kezeletlen hiba:', err));
  startServer().catch((err) => {
    console.error('Indítási hiba:', err);
    process.exit(1);
  });
}
