// Admin-értesítések: adatbázisba írás + push az összes feliratkozott eszközre.
import { nowIso } from '../db/index.js';
import { getSetting } from './settings.js';
import { sendPushToAll } from './push.js';

export async function notify(db, { type, title, body = '', bookingId = null, setting = null, push = true }) {
  await db.query('INSERT INTO notifications (type, title, body, booking_id, created_at) VALUES (?, ?, ?, ?, ?)', [type, title, body, bookingId, nowIso()]);
  if (!push || process.env.DISABLE_PUSH === '1') return;
  const prefs = await getSetting(db, 'notify');
  if (setting && prefs && prefs[setting] === false) return;
  sendPushToAll(db).catch((e) => console.error('Push hiba:', e.message));
}

export async function audit(db, { actor, action, entity = '', entityId = '', details = '', ip = '' }) {
  const d = typeof details === 'string' ? details : JSON.stringify(details);
  await db.query('INSERT INTO audit_log (actor, action, entity, entity_id, details, ip, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [actor, action, entity, String(entityId ?? ''), d.slice(0, 2000), String(ip).slice(0, 80), nowIso()]);
}
