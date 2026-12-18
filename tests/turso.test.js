// Ugyanaz a teljes API-tesztcsomag, de a Turso-driveren (HTTP-protokoll) keresztül, egy helyi Hrana-tesztszerverrel.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startMockTurso } from './mock-turso.js';
import { createTursoDriver } from '../server/db/turso.js';
import { bootServer, client, adminReady, nextWeekday } from './helpers.js';

let mock, app, admin;
before(async () => {
  mock = await startMockTurso(join(mkdtempSync(join(tmpdir(), 'lm-turso-')), 'remote.db'));
  app = await bootServer({ TURSO_DATABASE_URL: mock.url, TURSO_AUTH_TOKEN: mock.token, DATABASE_DURABLE: '' });
  admin = await adminReady(app.base);
});
after(async () => {
  await app.cleanup();
  await mock.close();
});

test('Turso-driver: típusok oda-vissza, tranzakció visszagörgetése', async () => {
  const db = createTursoDriver({ url: mock.url.replace('http://', 'libsql://').replace('libsql://', 'http://'), authToken: mock.token });
  await db.exec('CREATE TABLE IF NOT EXISTS t (id INTEGER PRIMARY KEY, s TEXT, n INTEGER, f REAL, z TEXT)');
  const ins = await db.query('INSERT INTO t (s, n, f, z) VALUES (?, ?, ?, ?)', ['árvíztűrő', 42, 1.5, null]);
  assert.equal(ins.changes, 1);
  assert.ok(ins.lastInsertRowid > 0);
  const { rows } = await db.query('SELECT * FROM t WHERE id = ?', [ins.lastInsertRowid]);
  assert.deepEqual(rows[0], { id: ins.lastInsertRowid, s: 'árvíztűrő', n: 42, f: 1.5, z: null });
  await assert.rejects(db.transaction(async (tx) => {
    await tx.query('INSERT INTO t (s) VALUES (?)', ['visszagörgetendő']);
    throw new Error('szándékos hiba');
  }));
  const c = await db.query('SELECT COUNT(*) AS n FROM t WHERE s = ?', ['visszagörgetendő']);
  assert.equal(c.rows[0].n, 0);
  const bad = createTursoDriver({ url: mock.url, authToken: 'rossz' });
  await assert.rejects(bad.query('SELECT 1'), /401/);
});

test('Turso: tartósnak jelzett adatbázis, nyitott online foglalás', async () => {
  const h = await client(app.base).get('/api/health');
  assert.equal(h.db, 'turso');
  assert.equal(h.durable, true);
  assert.equal((await client(app.base).get('/api/config')).bookingOpen, true);
});

test('Turso: dupla foglalás elleni védelem párhuzamos kérésekkel', async () => {
  const date = nextWeekday(2);
  const results = await Promise.all(Array.from({ length: 6 }, (_, i) =>
    client(app.base).post('/api/bookings', { serviceId: 'sved', date, time: '10:00', guest: { name: `Turso Vendég ${i}`, email: `t${i}@teszt.hu`, phone: `+36 30 600 00${10 + i}` } })));
  const statuses = results.map((r) => r.status).sort();
  assert.equal(statuses.filter((s) => s === 201).length, 1, JSON.stringify(results.map((r) => [r.status, r.message])));
  assert.equal(statuses.filter((s) => s === 409).length, 5);
});

test('Turso: regisztráció + kuponos foglalás + admin szinkron + lemondás', async () => {
  const c = client(app.base);
  const r = await c.post('/api/auth/register', { name: 'Turso Teszt', email: 'turso@teszt.hu', phone: '+36 30 700 0000', password: 'turso-jelszo-1', consent: true });
  assert.equal(r.status, 201);
  const date = nextWeekday(3);
  const b = await c.post('/api/bookings', { serviceId: 'cellulit', date, time: '11:00', guest: { name: 'Turso Teszt', email: 'turso@teszt.hu', phone: '+36 30 700 0000' }, discountCode: r.account.code });
  assert.equal(b.status, 201, JSON.stringify(b));
  assert.equal(b.booking.finalPrice, 9000);
  const list = await admin.get(`/api/admin/bookings?from=${date}&to=${date}`);
  assert.ok(list.bookings.some((x) => x.ref === b.booking.ref));
  const cancel = await c.post('/api/bookings/cancel', { token: b.manageToken });
  assert.equal(cancel.booking.status, 'cancelled');
  const v = await c.post('/api/discount/validate', { code: r.account.code });
  assert.equal(v.ok, true, 'lemondás után a kód újra érvényes');
});
