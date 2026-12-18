// Egységtesztek: push (VAPID-aláírás), időkezelés, jelszó-hash.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPublicKey, verify } from 'node:crypto';
import { createSqliteDriver } from '../server/db/sqlite.js';
import { migrate } from '../server/db/index.js';
import { getVapidKeys, sendPushToAll } from '../server/lib/push.js';
import { localToUtc, minToHHMM, weekday } from '../server/lib/time.js';
import { hashPassword, verifyPassword } from '../server/lib/auth.js';

test('push: érvényes ES256 VAPID-aláírás, tartalom nélküli kérés, lejárt feliratkozás törlése', async () => {
  const db = createSqliteDriver(':memory:');
  await migrate(db);
  await db.query('INSERT INTO push_subscriptions (endpoint, keys, created_at) VALUES (?, ?, ?)', ['https://push.example.com/abc', '{}', 'x']);
  await db.query('INSERT INTO push_subscriptions (endpoint, keys, created_at) VALUES (?, ?, ?)', ['https://push.example.com/gone', '{}', 'x']);
  const keys = await getVapidKeys(db);
  const calls = [];
  const fakeFetch = async (url, opts) => { calls.push({ url, opts }); return { ok: !url.endsWith('gone'), status: url.endsWith('gone') ? 410 : 201 }; };
  const r = await sendPushToAll(db, { fetchImpl: fakeFetch });
  assert.equal(r.sent, 1);
  const auth = calls[0].opts.headers.Authorization;
  const [, jwt, k] = /^vapid t=([^,]+), k=(.+)$/.exec(auth);
  assert.equal(k, keys.publicKey);
  const [h, p, sig] = jwt.split('.');
  assert.equal(JSON.parse(Buffer.from(p, 'base64url')).aud, 'https://push.example.com');
  const raw = Buffer.from(keys.publicKey, 'base64url');
  const pub = createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: raw.subarray(1, 33).toString('base64url'), y: raw.subarray(33).toString('base64url') }, format: 'jwk' });
  assert.ok(verify('sha256', Buffer.from(`${h}.${p}`), { key: pub, dsaEncoding: 'ieee-p1363' }, Buffer.from(sig, 'base64url')));
  assert.equal(calls[0].opts.headers['Content-Length'], '0');
  const left = await db.query('SELECT endpoint FROM push_subscriptions');
  assert.deepEqual(left.rows.map((x) => x.endpoint), ['https://push.example.com/abc']);
});

test('időkezelés: budapesti idő téli és nyári időszámítással', () => {
  assert.equal(localToUtc('2026-01-15', 10 * 60).toISOString(), '2026-01-15T09:00:00.000Z');
  assert.equal(localToUtc('2026-07-15', 10 * 60).toISOString(), '2026-07-15T08:00:00.000Z');
  assert.equal(minToHHMM(9 * 60 + 5), '09:05');
  assert.equal(weekday('2026-12-21'), 0); // hétfő
  assert.equal(weekday('2026-12-27'), 6); // vasárnap
});

test('jelszó: scrypt hash, só, ellenőrzés', async () => {
  const a = await hashPassword('Titkos-jelszo-1');
  const b = await hashPassword('Titkos-jelszo-1');
  assert.notEqual(a, b);
  assert.ok(await verifyPassword('Titkos-jelszo-1', a));
  assert.equal(await verifyPassword('rossz', a), false);
  assert.equal(await verifyPassword('barmi', null), false);
});
