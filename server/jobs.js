// Háttérfeladat: értesítés a közelgő kezelések előtt.
// Megjegyzés: a Render ingyenes csomagjában a szerver 15 perc tétlenség után elalszik, ilyenkor ez a feladat sem fut –
// az emlékeztető ezért csak akkor garantált, ha a szerver ébren van (pl. fizetős csomag vagy külső "ébresztő").
import { nowIso } from './db/index.js';
import { getSettings } from './lib/settings.js';
import { localNow, minToHHMM } from './lib/time.js';
import { notify } from './lib/notify.js';

export async function runReminders(db) {
  const settings = await getSettings(db);
  if (settings.notify?.reminder === false) return 0;
  const before = Number(settings.reminder_min) || 60;
  const now = localNow();
  const { rows } = await db.query(
    `SELECT b.id, b.start_min, b.service_name, c.name FROM bookings b JOIN customers c ON c.id = b.customer_id
     WHERE b.date = ? AND b.status IN ('new','confirmed') AND b.reminded_at IS NULL AND b.start_min > ? AND b.start_min <= ?`,
    [now.date, now.minutes, now.minutes + before]
  );
  for (const b of rows) {
    const r = await db.query('UPDATE bookings SET reminded_at = ? WHERE id = ? AND reminded_at IS NULL', [nowIso(), b.id]);
    if (r.changes) await notify(db, { type: 'reminder', setting: 'reminder', bookingId: b.id, title: `Hamarosan: ${b.name}`, body: `${minToHHMM(b.start_min)} · ${b.service_name}` });
  }
  return rows.length;
}

export function startReminderJob(db) {
  const tick = () => runReminders(db).catch((e) => console.error('Emlékeztető hiba:', e.message));
  const t = setInterval(tick, 5 * 60_000);
  setTimeout(tick, 10_000);
  return () => clearInterval(t);
}
