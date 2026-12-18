// Teszt-segédek: szerver indítása ideiglenes adatbázissal, egyszerű "böngésző" sütikezeléssel.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startServer } from '../server/index.js';
import { localNow, addDays, weekday } from '../server/lib/time.js';

export const SETUP_CODE = 'teszt-beallito-kod-123';

export async function bootServer(extraEnv = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'lm-test-'));
  const env = {
    DATABASE_FILE: join(dir, 'lm.db'), DATABASE_DURABLE: '1', ADMIN_SETUP_CODE: SETUP_CODE,
    DISABLE_PUSH: '1', DISABLE_JOBS: '1', ...extraEnv
  };
  Object.assign(process.env, { DISABLE_PUSH: '1', ADMIN_SETUP_CODE: SETUP_CODE, BOOKING_RATE_LIMIT: '1000' });
  const app = await startServer({ port: 0, host: '127.0.0.1', env, quiet: true });
  const base = `http://127.0.0.1:${app.server.address().port}`;
  return { ...app, base, cleanup: async () => { await app.close(); rmSync(dir, { recursive: true, force: true }); } };
}

export function client(base) {
  const jar = new Map();
  async function call(method, path, body, { csrf = true, raw = false, headers = {} } = {}) {
    const h = { ...headers };
    if (body !== undefined) h['Content-Type'] = 'application/json';
    if (csrf && method !== 'GET') h['X-LM-Request'] = '1';
    if (jar.size) h.Cookie = [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
    const res = await fetch(base + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body), redirect: 'manual' });
    for (const c of res.headers.getSetCookie?.() || []) {
      const [kv] = c.split(';');
      const i = kv.indexOf('=');
      const k = kv.slice(0, i), v = kv.slice(i + 1);
      if (!v || /Max-Age=0/.test(c)) jar.delete(k); else jar.set(k, v);
    }
    if (raw) return res;
    const data = await res.json().catch(() => ({}));
    return { status: res.status, ...data };
  }
  return {
    get: (p, o) => call('GET', p, undefined, o),
    post: (p, b = {}, o) => call('POST', p, b, o),
    put: (p, b = {}, o) => call('PUT', p, b, o),
    patch: (p, b = {}, o) => call('PATCH', p, b, o),
    del: (p, o) => call('DELETE', p, undefined, o),
    jar
  };
}

// Következő hétköznap (legalább holnap), hogy az időpont biztosan a jövőben legyen
export function nextWeekday(minDays = 1) {
  let d = addDays(localNow().date, minDays);
  while (weekday(d) > 4) d = addDays(d, 1);
  return d;
}

export async function adminReady(base) {
  const a = client(base);
  const r = await a.post('/api/admin/setup', { setupCode: SETUP_CODE, name: 'Makai Levente', email: 'levente@teszt.hu', password: 'Nagyon-Titkos-123' });
  if (r.status !== 201) throw new Error('setup failed ' + JSON.stringify(r));
  const day = { from: '09:00', to: '17:00' };
  await a.put('/api/admin/settings', {
    schedule: { mon: [day], tue: [day], wed: [day], thu: [day], fri: [day], sat: [], sun: [] },
    lead_time_min: 0, buffer_min: 0, slot_step_min: 30
  });
  for (const [id, price] of [['sved', 12000], ['cellulit', 10000], ['kopolyozes', 9000], ['tape', 5000]]) {
    await a.patch(`/api/admin/services/${id}`, { price, durationMin: 60 });
  }
  return a;
}
