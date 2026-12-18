// Naptár: napi, heti és havi nézet.
import { get } from './api.js';
import { esc, todayLocal, addDays, weekday, toMin, hhmm, huDate } from './ui.js';
import { state } from './state.js';
import { openBooking, openNewBooking } from './booking-sheet.js';

const PPM = 1.15; // pixel / perc
const DAYKEYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
const DOW = ['H', 'K', 'Sze', 'Cs', 'P', 'Szo', 'V'];

function range(mode, date) {
  if (mode === 'day') return { from: date, to: date, days: [date] };
  if (mode === 'week') {
    const from = addDays(date, -weekday(date));
    return { from, to: addDays(from, 6), days: Array.from({ length: 7 }, (_, i) => addDays(from, i)) };
  }
  const first = date.slice(0, 8) + '01';
  const from = addDays(first, -weekday(first));
  const lastDay = new Date(Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)), 0)).toISOString().slice(0, 10);
  const to = addDays(lastDay, 6 - weekday(lastDay));
  const days = [];
  for (let d = from; d <= to; d = addDays(d, 1)) days.push(d);
  return { from, to, days };
}

function title(mode, date, r) {
  if (mode === 'day') return huDate(date, { year: 'numeric', month: 'long', day: 'numeric', weekday: 'long' });
  if (mode === 'week') return `${huDate(r.from, { month: 'short', day: 'numeric' })} – ${huDate(r.to, { month: 'short', day: 'numeric' })}`;
  return huDate(date.slice(0, 8) + '15', { year: 'numeric', month: 'long' });
}

const offFor = (timeOff, d) => timeOff.filter((t) => t.date_from <= d && t.date_to >= d);

export async function renderCalendar(view) {
  const today = todayLocal();
  const cal = state.cal;
  if (!cal.date) cal.date = today.date;
  if (!cal.mode) cal.mode = window.innerWidth < 720 ? 'day' : 'week';
  const r = range(cal.mode, cal.date);
  const data = await get(`/calendar?from=${r.from}&to=${r.to}`);
  const showCancelled = cal.showCancelled;
  const bookings = data.bookings.filter((b) => showCancelled || b.status !== 'cancelled');

  let body;
  if (cal.mode === 'month') {
    const month = cal.date.slice(0, 7);
    body = `<div class="month">${DOW.map((d) => `<div class="dow">${d}</div>`).join('')}${r.days.map((d) => {
      const list = bookings.filter((b) => b.date === d);
      const off = offFor(data.timeOff, d).some((t) => t.start_min == null);
      return `<button type="button" class="mday${d.slice(0, 7) !== month ? ' out' : ''}${d === today.date ? ' today' : ''}${off ? ' off' : ''}" data-day="${d}">
        <span class="n">${Number(d.slice(8))}</span>
        <span class="dots">${list.slice(0, 8).map((b) => `<i class="st-${esc(b.status)}"></i>`).join('')}</span>
        ${list.length ? `<span class="cnt">${list.length} foglalás</span>` : off ? '<span class="cnt">zárva</span>' : ''}
      </button>`;
    }).join('')}</div>`;
  } else {
    // idősáv: munkarend + foglalások alapján, legalább 8–20
    let start = 8 * 60, end = 20 * 60;
    for (const k of DAYKEYS) for (const w of data.schedule[k] || []) { start = Math.min(start, toMin(w.from)); end = Math.max(end, toMin(w.to)); }
    for (const b of bookings) { start = Math.min(start, b.startMin); end = Math.max(end, b.endMin); }
    start = Math.floor(start / 60) * 60; end = Math.ceil(end / 60) * 60;
    const height = (end - start) * PPM;
    const colMin = cal.mode === 'week' ? 118 : 0;
    const cols = `44px repeat(${r.days.length}, minmax(${colMin}px, 1fr))`;
    const hourMarks = [];
    for (let m = start; m <= end; m += 60) hourMarks.push(m);
    const col = (d) => {
      const wins = (data.schedule[DAYKEYS[weekday(d)]] || []).map((w) => `<div class="work" style="top:${(toMin(w.from) - start) * PPM}px;height:${(toMin(w.to) - toMin(w.from)) * PPM}px"></div>`).join('');
      const offs = offFor(data.timeOff, d).map((t) => {
        const a = t.start_min ?? start, b = t.end_min ?? end;
        return `<div class="off" style="top:${(Math.max(a, start) - start) * PPM}px;height:${(Math.min(b, end) - Math.max(a, start)) * PPM}px" title="${esc(t.reason || 'Zárva')}"></div>`;
      }).join('');
      const lines = hourMarks.map((m) => `<div class="tl-line" style="top:${(m - start) * PPM}px"></div>`).join('');
      const future = d >= today.date;
      const slots = future ? Array.from({ length: (end - start) / 30 }, (_, i) => start + i * 30).filter((m) => d > today.date || m >= today.minutes)
        .map((m) => `<button type="button" class="slot-btn" style="top:${(m - start) * PPM}px;height:${30 * PPM}px" data-new="${d}|${hhmm(m)}" aria-label="Új foglalás ${d} ${hhmm(m)}"></button>`).join('') : '';
      const evs = bookings.filter((b) => b.date === d).map((b) => `<button type="button" class="ev st-${esc(b.status)}" data-booking="${b.id}" style="top:${(b.startMin - start) * PPM}px;height:${Math.max(26, (b.endMin - b.startMin) * PPM - 2)}px">
        <b>${esc(b.time)} ${esc(b.customer.name)}</b>${esc(b.service)}</button>`).join('');
      const now = d === today.date && today.minutes >= start && today.minutes <= end ? `<div class="tl-now" style="top:${(today.minutes - start) * PPM}px"></div>` : '';
      return `<div class="tl-col" style="height:${height}px">${wins}${lines}${offs}${slots}${evs}${now}</div>`;
    };
    body = `<div class="timeline-wrap"><div class="timeline">
      <div class="tl-head" style="grid-template-columns:${cols}"><span></span>${r.days.map((d) => `<div data-day="${d}" class="${d === today.date ? 'today' : ''}">${DOW[weekday(d)]} ${Number(d.slice(8))}.</div>`).join('')}</div>
      <div class="tl-body" style="grid-template-columns:${cols}">
        <div class="tl-hours" style="height:${height}px">${hourMarks.map((m) => `<span style="top:${(m - start) * PPM}px">${hhmm(m)}</span>`).join('')}</div>
        ${r.days.map(col).join('')}
      </div></div></div>
      <p class="small">Világos sáv: munkaidő · csíkozott: szabadság/zárás · üres helyre koppintva új foglalás rögzíthető.</p>`;
  }

  const dayList = cal.mode === 'day' ? bookings.filter((b) => b.date === cal.date) : [];
  view.innerHTML = `
    <div class="cal-nav">
      <button type="button" class="icon-btn" data-step="-1" aria-label="Előző"><svg><use href="#i-left"/></svg></button>
      <button type="button" class="icon-btn" data-step="1" aria-label="Következő"><svg><use href="#i-right"/></svg></button>
      <button type="button" class="btn btn-sm" data-today>Ma</button>
      <h2>${esc(title(cal.mode, cal.date, r))}</h2>
      <div class="seg" role="group" aria-label="Nézet">
        <button type="button" data-mode="day" class="${cal.mode === 'day' ? 'on' : ''}">Nap</button>
        <button type="button" data-mode="week" class="${cal.mode === 'week' ? 'on' : ''}">Hét</button>
        <button type="button" data-mode="month" class="${cal.mode === 'month' ? 'on' : ''}">Hónap</button>
      </div>
    </div>
    <label class="check"><input type="checkbox" data-cancelled ${showCancelled ? 'checked' : ''}> Lemondott foglalások mutatása</label>
    ${body}
    ${cal.mode === 'day' ? `<div class="card"><h2>A nap foglalásai</h2>${dayList.length ? `<div class="blist">${dayList.map((b) => `
      <button type="button" class="bitem st-${esc(b.status)}" data-booking="${b.id}"><span class="t">${esc(b.time)}<small>${b.durationMin} perc</small></span>
      <span><span class="who">${esc(b.customer.name)}</span><br><span class="what">${esc(b.service)} · ${esc(b.customer.phone)}</span></span>
      <span class="price"><span class="pill ${esc(b.status)}">${esc(b.statusLabel)}</span></span></button>`).join('')}</div>` : '<p class="empty">Erre a napra nincs foglalás.</p>'}</div>` : ''}`;

  view.onclick = (e) => {
    const step = e.target.closest('[data-step]');
    if (step) {
      const n = Number(step.dataset.step);
      if (cal.mode === 'day') cal.date = addDays(cal.date, n);
      else if (cal.mode === 'week') cal.date = addDays(cal.date, 7 * n);
      else { const d = new Date(cal.date.slice(0, 8) + '15T12:00:00Z'); d.setUTCMonth(d.getUTCMonth() + n); cal.date = d.toISOString().slice(0, 10); }
      return renderCalendar(view);
    }
    if (e.target.closest('[data-today]')) { cal.date = todayLocal().date; return renderCalendar(view); }
    const mode = e.target.closest('[data-mode]');
    if (mode) { cal.mode = mode.dataset.mode; return renderCalendar(view); }
    const day = e.target.closest('[data-day]');
    if (day) { cal.date = day.dataset.day; cal.mode = 'day'; return renderCalendar(view); }
    const b = e.target.closest('[data-booking]');
    if (b) return openBooking(Number(b.dataset.booking));
    const n = e.target.closest('[data-new]');
    if (n) { const [date, time] = n.dataset.new.split('|'); return openNewBooking({ date, time }); }
  };
  view.querySelector('[data-cancelled]').onchange = (e) => { cal.showCancelled = e.target.checked; renderCalendar(view); };
}
