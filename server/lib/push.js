// Web Push (VAPID) külső csomag nélkül. Tartalom nélküli ("tickle") push-t küldünk:
// a telefonon futó service worker ilyenkor lekéri a legfrissebb értesítést a védett API-ról.
// Így a push-szolgáltatón (Google/Apple/Mozilla) keresztül személyes adat nem halad át.
import { generateKeyPairSync, createPrivateKey, sign } from 'node:crypto';
import { getSetting, setSetting } from './settings.js';

const b64url = (buf) => Buffer.from(buf).toString('base64url');

export async function getVapidKeys(db) {
  let keys = await getSetting(db, 'vapid', null);
  if (!keys) {
    const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    const jwk = privateKey.export({ format: 'jwk' });
    const publicKey = b64url(Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x, 'base64url'), Buffer.from(jwk.y, 'base64url')]));
    keys = { publicKey, privateJwk: jwk };
    await setSetting(db, 'vapid', keys);
  }
  return keys;
}

function vapidJwt(audience, privateJwk, subject) {
  const header = b64url(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
  const payload = b64url(JSON.stringify({ aud: audience, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: subject }));
  const key = createPrivateKey({ key: privateJwk, format: 'jwk' });
  const sig = sign('sha256', Buffer.from(`${header}.${payload}`), { key, dsaEncoding: 'ieee-p1363' });
  return `${header}.${payload}.${b64url(sig)}`;
}

export async function sendPushToAll(db, { fetchImpl = fetch } = {}) {
  const { rows } = await db.query('SELECT id, endpoint FROM push_subscriptions');
  if (!rows.length) return { sent: 0 };
  const keys = await getVapidKeys(db);
  const subject = process.env.PUSH_CONTACT || 'mailto:admin@lm-massage-studio.local';
  let sent = 0;
  await Promise.all(rows.map(async (s) => {
    try {
      const url = new URL(s.endpoint);
      const jwt = vapidJwt(url.origin, keys.privateJwk, subject);
      const res = await fetchImpl(s.endpoint, {
        method: 'POST',
        headers: { TTL: '86400', Urgency: 'high', Authorization: `vapid t=${jwt}, k=${keys.publicKey}`, 'Content-Length': '0' }
      });
      if (res.status === 404 || res.status === 410) await db.query('DELETE FROM push_subscriptions WHERE id = ?', [s.id]);
      else if (res.ok) sent++;
    } catch (e) {
      console.error('Push hiba:', e.message);
    }
  }));
  return { sent };
}
