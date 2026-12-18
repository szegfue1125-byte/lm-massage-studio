// Szabad időpontok számítása: heti munkarend − szabadnapok − foglalások (+szünet) − Google Naptár elfoglaltságai.
import { getSettings } from './settings.js';
import { localNow, weekday, WEEKDAYS, addDays, daysBetween, minToHHMM } from './time.js';
import { googleBusy } from './google.js';

export const BLOCKING_STATUSES = ['new', 'confirmed', 'completed'];

const toMin = (s) => {
  const [h, m] = String(s).split(':').map(Number);
  return h * 60 + m;
};

export function serviceDuration(service, settings) {
  return Number(service.duration_min) || Number(settings.default_duration_min) || 60;
}

// Egy nap foglalt intervallumai (perc), a szünettel kiterjesztve
export async function busyIntervals(db, date, settings, { excludeBookingId = null, withGoogle = true } = {}) {
  const { rows } = await db.query(
    `SELECT id, start_min, end_min FROM bookings WHERE date = ? AND status IN ('new','confirmed','completed')`,
    [date]
  );
  const buffer = Number(settings.buffer_min) || 0;
  const out = rows.filter((b) => b.id !== excludeBookingId).map((b) => [b.start_min - buffer, b.end_min + buffer]);
  const off = await db.query('SELECT start_min, end_min FROM time_off WHERE date_from <= ? AND date_to >= ?', [date, date]);
  for (const t of off.rows) out.push(t.start_min == null ? [0, 24 * 60] : [t.start_min, t.end_min]);
  if (withGoogle) for (const g of await googleBusy(db, date)) out.push(g);
  return out;
}

export function workingWindows(settings, date) {
  const day = settings.schedule?.[WEEKDAYS[weekday(date)]] || [];
  return day.map((w) => [toMin(w.from), toMin(w.to)]).filter(([a, b]) => b > a);
}

export async function slotsForDay(db, { date, service, settings: givenSettings, excludeBookingId = null, ignoreLeadTime = false }) {
  const settings = givenSettings || (await getSettings(db));
  const duration = serviceDuration(service, settings);
  const now = localNow();
  const delta = daysBetween(now.date, date);
  if (delta < 0 || delta > Number(settings.horizon_days)) return [];
  const windows = workingWindows(settings, date);
  if (!windows.length) return [];
  const busy = await busyIntervals(db, date, settings, { excludeBookingId });
  const step = Math.max(5, Number(settings.slot_step_min) || 30);
  const earliest = delta === 0 && !ignoreLeadTime ? now.minutes + Number(settings.lead_time_min || 0) : -1;
  const slots = [];
  for (const [from, to] of windows) {
    for (let s = from; s + duration <= to; s += step) {
      const e = s + duration;
      const free = s >= earliest && !busy.some(([a, b]) => s < b && e > a);
      slots.push({ time: minToHHMM(s), start: s, free });
    }
  }
  return slots;
}

export async function monthAvailability(db, { month, service }) {
  const settings = await getSettings(db);
  const first = `${month}-01`;
  const days = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate();
  const out = [];
  for (let i = 0; i < days; i++) {
    const date = addDays(first, i);
    const slots = await slotsForDay(db, { date, service, settings });
    out.push({ date, free: slots.some((s) => s.free) });
  }
  return out;
}

// Ütközés-ellenőrzés egy konkrét időpontra (admin kézi rögzítésnél / módosításnál is)
export async function hasConflict(q, { date, start, end, buffer, excludeId = null }) {
  const { rows } = await q(
    `SELECT id FROM bookings WHERE date = ? AND status IN ('new','confirmed','completed')
       AND start_min < ? AND end_min > ? AND id != ? LIMIT 1`,
    [date, end + buffer, start - buffer, excludeId ?? -1]
  );
  return rows.length > 0;
}
