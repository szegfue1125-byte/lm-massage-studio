// Google Naptár-integráció (előkészítve, kétirányú):
//  1) Foglalás → esemény Levente naptárában (létrehozás, módosítás, törlés lemondáskor).
//  2) Levente naptárának saját elfoglaltságai (free/busy) → az adott idősáv nem foglalható a weboldalon.
// Működéséhez Google Cloud OAuth-kliens kell: GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, PUBLIC_BASE_URL környezeti változók.
import { getSetting, setSetting } from './settings.js';
import { localToUtc, minToHHMM, TZ, addDays } from './time.js';

const SCOPE = 'https://www.googleapis.com/auth/calendar.events https://www.googleapis.com/auth/calendar.freebusy https://www.googleapis.com/auth/userinfo.email';

export const googleConfigured = () => Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET && process.env.PUBLIC_BASE_URL);
const redirectUri = () => `${process.env.PUBLIC_BASE_URL.replace(/\/$/, '')}/api/admin/google/callback`;

export function googleAuthUrl(state) {
  const p = new URLSearchParams({
    client_id: process.env.GOOGLE_CLIENT_ID, redirect_uri: redirectUri(), response_type: 'code',
    scope: SCOPE, access_type: 'offline', prompt: 'consent', include_granted_scopes: 'true', state
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${p}`;
}

async function tokenRequest(params) {
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: process.env.GOOGLE_CLIENT_ID, client_secret: process.env.GOOGLE_CLIENT_SECRET, ...params })
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error_description || data.error || 'Google token hiba');
  return data;
}

export async function googleHandleCallback(db, code) {
  const t = await tokenRequest({ code, grant_type: 'authorization_code', redirect_uri: redirectUri() });
  let email = '';
  try {
    const u = await fetch('https://www.googleapis.com/oauth2/v2/userinfo', { headers: { Authorization: `Bearer ${t.access_token}` } });
    email = (await u.json()).email || '';
  } catch { /* nem kötelező */ }
  await setSetting(db, 'google', {
    refresh_token: t.refresh_token, access_token: t.access_token,
    expires_at: Date.now() + (t.expires_in - 60) * 1000, calendar_id: 'primary', email, connected_at: new Date().toISOString()
  });
}

async function accessToken(db) {
  const g = await getSetting(db, 'google', null);
  if (!g || !g.refresh_token || !googleConfigured()) return null;
  if (g.access_token && g.expires_at > Date.now()) return { token: g.access_token, g };
  const t = await tokenRequest({ refresh_token: g.refresh_token, grant_type: 'refresh_token' });
  const next = { ...g, access_token: t.access_token, expires_at: Date.now() + (t.expires_in - 60) * 1000 };
  await setSetting(db, 'google', next);
  return { token: next.access_token, g: next };
}

export async function googleStatus(db) {
  const g = await getSetting(db, 'google', null);
  return { configured: googleConfigured(), connected: Boolean(g?.refresh_token), email: g?.email || '', connectedAt: g?.connected_at || null };
}

export async function googleDisconnect(db) {
  await setSetting(db, 'google', null);
}

// Free/busy gyorsítótár (60 mp), hogy a szabad időpontok számítása ne lassuljon le
const busyCache = new Map();
export async function googleBusy(db, date) {
  if (!googleConfigured()) return [];
  const hit = busyCache.get(date);
  if (hit && hit.at > Date.now() - 60000) return hit.data;
  let data = [];
  try {
    const at = await accessToken(db);
    if (!at) return [];
    const timeMin = localToUtc(date, 0).toISOString();
    const timeMax = localToUtc(addDays(date, 1), 0).toISOString();
    const res = await fetch('https://www.googleapis.com/calendar/v3/freeBusy', {
      method: 'POST', headers: { Authorization: `Bearer ${at.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ timeMin, timeMax, timeZone: TZ, items: [{ id: at.g.calendar_id || 'primary' }] })
    });
    const json = await res.json();
    const busy = json.calendars?.[at.g.calendar_id || 'primary']?.busy || [];
    // A saját (weboldalról létrehozott) eseményeink is itt jelennek meg – ezek a foglalások táblából amúgy is foglaltak.
    data = busy.map((b) => {
      const s = new Date(b.start), e = new Date(b.end);
      const toLocalMin = (d) => {
        const parts = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(d);
        const p = Object.fromEntries(parts.map((x) => [x.type, x.value]));
        const day = `${p.year}-${p.month}-${p.day}`;
        const m = (Number(p.hour) % 24) * 60 + Number(p.minute);
        return day < date ? 0 : day > date ? 24 * 60 : m;
      };
      return [toLocalMin(s), toLocalMin(e)];
    });
  } catch (e) {
    console.error('Google free/busy hiba:', e.message);
  }
  busyCache.set(date, { at: Date.now(), data });
  return data;
}

export async function syncBookingToGoogle(db, bookingId) {
  if (!googleConfigured()) return;
  const at = await accessToken(db);
  if (!at) return;
  const { rows } = await db.query(
    `SELECT b.*, c.name AS customer_name, c.phone AS customer_phone, c.email AS customer_email FROM bookings b JOIN customers c ON c.id = b.customer_id WHERE b.id = ?`, [bookingId]);
  const b = rows[0];
  if (!b) return;
  const cal = encodeURIComponent(at.g.calendar_id || 'primary');
  const headers = { Authorization: `Bearer ${at.token}`, 'Content-Type': 'application/json' };
  busyCache.delete(b.date);
  if (['cancelled', 'no_show'].includes(b.status)) {
    if (b.google_event_id && b.status === 'cancelled') {
      await fetch(`https://www.googleapis.com/calendar/v3/calendars/${cal}/events/${b.google_event_id}`, { method: 'DELETE', headers });
      await db.query('UPDATE bookings SET google_event_id = NULL WHERE id = ?', [b.id]);
    }
    return;
  }
  const event = {
    summary: `${b.service_name} – ${b.customer_name}`,
    description: `Telefon: ${b.customer_phone}\nE-mail: ${b.customer_email}\nFoglalás: ${b.ref}\n${b.customer_note ? 'Megjegyzés: ' + b.customer_note : ''}`,
    start: { dateTime: `${b.date}T${minToHHMM(b.start_min)}:00`, timeZone: TZ },
    end: { dateTime: `${b.date}T${minToHHMM(b.end_min)}:00`, timeZone: TZ },
    extendedProperties: { private: { lmBookingRef: b.ref } }
  };
  const url = b.google_event_id
    ? `https://www.googleapis.com/calendar/v3/calendars/${cal}/events/${b.google_event_id}`
    : `https://www.googleapis.com/calendar/v3/calendars/${cal}/events`;
  const res = await fetch(url, { method: b.google_event_id ? 'PATCH' : 'POST', headers, body: JSON.stringify(event) });
  const json = await res.json();
  if (res.ok && !b.google_event_id && json.id) await db.query('UPDATE bookings SET google_event_id = ? WHERE id = ?', [json.id, b.id]);
}
