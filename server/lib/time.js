// Időkezelés a stúdió helyi idejében (Europe/Budapest), nyári időszámítással együtt.
export const TZ = 'Europe/Budapest';

const fmt = new Intl.DateTimeFormat('en-CA', {
  timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false
});

export function localNow(date = new Date()) {
  const p = Object.fromEntries(fmt.formatToParts(date).map((x) => [x.type, x.value]));
  const hour = Number(p.hour) % 24;
  return { date: `${p.year}-${p.month}-${p.day}`, minutes: hour * 60 + Number(p.minute) };
}

export const minToHHMM = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

export function addDays(dateStr, n) {
  const d = new Date(dateStr + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

// 0 = hétfő … 6 = vasárnap
export function weekday(dateStr) {
  return (new Date(dateStr + 'T12:00:00Z').getUTCDay() + 6) % 7;
}

export const WEEKDAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];

export function daysBetween(a, b) {
  return Math.round((Date.parse(b + 'T12:00:00Z') - Date.parse(a + 'T12:00:00Z')) / 86400000);
}

export function startOfWeek(dateStr) {
  return addDays(dateStr, -weekday(dateStr));
}

export function huDate(dateStr) {
  return new Date(dateStr + 'T12:00:00Z').toLocaleDateString('hu-HU', { timeZone: 'UTC', year: 'numeric', month: 'long', day: 'numeric', weekday: 'long' });
}

// Helyi idő -> UTC időpont (pl. Google Naptárhoz és emlékeztetőhöz)
export function localToUtc(dateStr, minutes) {
  const guess = Date.parse(`${dateStr}T${minToHHMM(minutes)}:00Z`);
  // kétszeri korrekció a helyi eltolódás (CET/CEST) meghatározására
  let t = guess;
  for (let i = 0; i < 2; i++) {
    const l = localNow(new Date(t));
    const diff = (Date.parse(`${l.date}T${minToHHMM(l.minutes)}:00Z`) - t) / 60000;
    t = guess - diff * 60000;
  }
  return new Date(t);
}
