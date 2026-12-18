// LM Massage Studio – webszerver
// Függőség nélküli Node.js szerver: kiszolgálja a weboldalt (public/),
// és itt kapnak helyet a későbbi API-végpontok (/api/...).
// A backend-fázisban ide kerül: adatbázis, regisztráció/bejelentkezés,
// kedvezménykód-ellenőrzés, foglalás és Google Naptár-integráció.

import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from './config.js';
import { handleApi } from './api.js';

const ROOT = resolve(fileURLToPath(new URL('../public', import.meta.url)));

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8'
};

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-Frame-Options': 'SAMEORIGIN',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()'
};

async function serveStatic(req, res, pathname) {
  let rel = decodeURIComponent(pathname);
  if (rel.endsWith('/')) rel += 'index.html';
  const file = normalize(join(ROOT, rel));
  if (!file.startsWith(ROOT)) return send(res, 403, 'Tiltott útvonal');

  let target = file;
  try {
    const s = await stat(target);
    if (s.isDirectory()) target = join(target, 'index.html');
  } catch {
    // tiszta URL támogatása: /adatkezeles -> /adatkezeles.html
    if (!extname(target)) target += '.html';
  }

  try {
    const body = await readFile(target);
    const ext = extname(target).toLowerCase();
    const longCache = /\/assets\//.test(target);
    res.writeHead(200, {
      ...SECURITY_HEADERS,
      'Content-Type': TYPES[ext] || 'application/octet-stream',
      'Cache-Control': longCache ? 'public, max-age=604800' : 'no-cache'
    });
    res.end(req.method === 'HEAD' ? undefined : body);
  } catch {
    const notFound = await readFile(join(ROOT, '404.html')).catch(() => null);
    res.writeHead(404, { ...SECURITY_HEADERS, 'Content-Type': 'text/html; charset=utf-8' });
    res.end(notFound || 'Az oldal nem található');
  }
}

function send(res, status, text) {
  res.writeHead(status, { ...SECURITY_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' });
  res.end(text);
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname.startsWith('/api/')) return await handleApi(req, res, url);
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Nem támogatott metódus');
    await serveStatic(req, res, url.pathname);
  } catch (err) {
    console.error(err);
    send(res, 500, 'Szerverhiba');
  }
});

console.log(`LM Massage Studio indul… (port: ${config.port}, cím: ${config.host}, Node ${process.version})`);
server.on('error', (err) => {
  console.error('A szerver nem tudott elindulni:', err);
  process.exit(1);
});
process.on('unhandledRejection', (err) => console.error('Kezeletlen hiba:', err));

server.listen(config.port, config.host, () => {
  console.log(`LM Massage Studio fut: http://localhost:${config.port}  (mód: ${config.mode})`);
});
