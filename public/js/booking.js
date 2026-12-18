// Időpontfoglaló varázsló (demó adatokkal, lásd api.js)
import { SERVICES, formatPrice } from './data.js';
import { getAvailability, isClosedDay, validateCode, createBooking, getAccount, normalizeCode } from './api.js';

const $ = (sel, root = document) => root.querySelector(sel);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const MAX_MONTHS_AHEAD = 2;
const startOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());

const state = {
  step: 1,
  serviceId: null,
  date: null,
  time: null,
  guest: { name: '', phone: '', email: '', note: '' },
  discount: null,
  view: null // a naptár által mutatott hónap első napja
};

const REASONS = {
  empty: 'Kérjük, add meg a kedvezménykódot.',
  invalid: 'Érvénytelen kód. Ellenőrizd, hogy pontosan írtad-e be.',
  used: 'Ezt a kódot már beváltották. Egy kód csak egyszer használható fel.',
  'not-first': 'A kedvezmény csak az első foglalásnál használható fel.'
};

let booker;

const service = () => SERVICES.find((s) => s.id === state.serviceId);
const fmtDate = (d) => d.toLocaleDateString('hu-HU', { year: 'numeric', month: 'long', day: 'numeric', weekday: 'long' });

function goTo(step, { scroll = true } = {}) {
  state.step = step;
  booker.querySelectorAll('.pane').forEach((p) => { p.hidden = Number(p.dataset.step) !== step; });
  booker.querySelectorAll('[data-step-dot]').forEach((li) => {
    const n = Number(li.dataset.stepDot);
    li.classList.toggle('done', n < step);
    li.classList.toggle('current', n === step);
    if (n === step) li.setAttribute('aria-current', 'step'); else li.removeAttribute('aria-current');
  });
  if (step === 2) renderCalendar();
  if (step === 3) prefillGuest();
  if (step === 4) renderSummary();
  if (!scroll) return;
  const top = booker.getBoundingClientRect().top;
  if (top < 0 || top > window.innerHeight * 0.6) booker.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

/* 1. lépés – kezelés */
function renderServicePick() {
  const wrap = $('#svc-pick');
  wrap.innerHTML = SERVICES.map((s) => `
    <button type="button" class="svc-opt" role="radio" aria-checked="${s.id === state.serviceId}" data-id="${esc(s.id)}">
      <strong>${esc(s.name)}</strong>
      <small>${s.duration ? esc(s.duration + ' perc') : 'Időtartam hamarosan'} · ${s.price != null ? esc(formatPrice(s.price)) : 'ár hamarosan'}</small>
    </button>`).join('');
}

function pickService(id) {
  state.serviceId = id;
  renderServicePick();
}

/* 2. lépés – nap és időpont */
function renderCalendar() {
  const today = startOfDay(new Date());
  if (!state.view) state.view = new Date(today.getFullYear(), today.getMonth(), 1);
  const v = state.view;
  const maxView = new Date(today.getFullYear(), today.getMonth() + MAX_MONTHS_AHEAD, 1);
  $('#cal-title').textContent = v.toLocaleDateString('hu-HU', { year: 'numeric', month: 'long' });
  $('#cal-prev').disabled = v <= new Date(today.getFullYear(), today.getMonth(), 1);
  $('#cal-next').disabled = v >= maxView;

  const lead = (new Date(v.getFullYear(), v.getMonth(), 1).getDay() + 6) % 7; // hétfő = 0
  const days = new Date(v.getFullYear(), v.getMonth() + 1, 0).getDate();
  let html = '';
  for (let i = 0; i < lead; i++) html += '<button type="button" class="day empty" tabindex="-1" aria-hidden="true" disabled></button>';
  for (let d = 1; d <= days; d++) {
    const date = new Date(v.getFullYear(), v.getMonth(), d);
    const off = date < today || isClosedDay(date);
    const sel = state.date && date.getTime() === state.date.getTime();
    const isToday = date.getTime() === today.getTime();
    html += `<button type="button" class="day${isToday ? ' today' : ''}" data-d="${d}" ${off ? 'disabled' : ''} aria-pressed="${!!sel}" aria-label="${esc(fmtDate(date))}${off ? ', nem foglalható' : ''}">${d}</button>`;
  }
  $('#cal-grid').innerHTML = html;
  renderSlots();
}

async function renderSlots() {
  const box = $('#slots');
  const hint = $('#slot-hint');
  if (!state.date) {
    $('#slot-title').textContent = 'Válassz napot';
    box.innerHTML = '';
    hint.textContent = 'A szabad időpontok a nap kiválasztása után jelennek meg.';
    return;
  }
  $('#slot-title').textContent = state.date.toLocaleDateString('hu-HU', { month: 'long', day: 'numeric', weekday: 'long' });
  const slots = await getAvailability(state.date);
  const now = new Date();
  const isToday = state.date.getTime() === startOfDay(now).getTime();
  const list = slots.map((s) => {
    const [h, m] = s.time.split(':').map(Number);
    const past = isToday && (h * 60 + m) <= now.getHours() * 60 + now.getMinutes() + 60;
    return { ...s, free: s.free && !past };
  });
  if (state.time && !list.some((s) => s.time === state.time && s.free)) state.time = null;
  box.innerHTML = list.map((s) => `<button type="button" class="slot" data-t="${s.time}" ${s.free ? '' : 'disabled'} aria-pressed="${state.time === s.time}">${s.time}</button>`).join('');
  hint.textContent = list.some((s) => s.free)
    ? 'Az áthúzott időpontok már foglaltak (mintaadat).'
    : 'Erre a napra nincs szabad időpont – válassz másik napot.';
}

/* 3. lépés – adatok */
function prefillGuest() {
  const form = $('#guest-form');
  const acc = getAccount();
  if (acc) {
    for (const k of ['name', 'phone', 'email']) if (!form.elements[k].value) form.elements[k].value = acc[k] || '';
  }
}

function readGuest() {
  const form = $('#guest-form');
  const err = $('#guest-error');
  const g = Object.fromEntries(new FormData(form));
  [...form.elements].forEach((el) => el.removeAttribute('aria-invalid'));
  const fail = (name, msg) => { form.elements[name].setAttribute('aria-invalid', 'true'); form.elements[name].focus(); err.textContent = msg; err.hidden = false; return false; };
  if ((g.name || '').trim().length < 3) return fail('name', 'Kérjük, add meg a teljes neved.');
  if ((g.phone || '').replace(/\D/g, '').length < 9) return fail('phone', 'Kérjük, add meg a telefonszámod.');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test((g.email || '').trim())) return fail('email', 'Kérjük, érvényes e-mail-címet adj meg.');
  err.hidden = true;
  state.guest = { name: g.name.trim(), phone: g.phone.trim(), email: g.email.trim(), note: (g.note || '').trim() };
  return true;
}

/* 4. lépés – összesítés és kedvezmény */
function renderSummary() {
  const s = service();
  const rows = [
    ['Kezelés', s?.name],
    ['Időpont', state.date ? `${fmtDate(state.date)}, ${state.time}` : ''],
    ['Név', state.guest.name],
    ['Telefon', state.guest.phone],
    ['E-mail', state.guest.email]
  ];
  if (state.guest.note) rows.push(['Megjegyzés', state.guest.note]);
  $('#summary').innerHTML = rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('');
  const acc = getAccount();
  $('#code-hint').innerHTML = acc && !acc.codeUsed
    ? `A te kódod: <strong>${esc(acc.code)}</strong> – írd be a mezőbe. Egy kód egyszer, az első foglalásodnál váltható be.`
    : 'A kódot a regisztráció után kapod. Egy kód egyszer, az első foglalásodnál váltható be.<br>Próbakódok a bemutatóhoz: LM-DEMO-1000 (érvényes) · LM-USED-0001 (már beváltott) · LM-VOLT-0002 (nem első foglalás)';
  renderTotals();
}

function renderTotals() {
  const s = service();
  const d = state.discount;
  $('#t-price').textContent = s?.price != null ? formatPrice(s.price) : 'árlista hamarosan';
  const disc = $('#t-disc');
  disc.textContent = d ? `−${formatPrice(d.amount)}` : '–';
  disc.classList.toggle('on', !!d);
  $('#t-total').textContent = s?.price != null
    ? formatPrice(Math.max(0, s.price - (d ? d.amount : 0)))
    : d ? 'a kezelés ára − 1\u00a0000\u00a0Ft' : 'a kezelés ára';
}

async function applyCode() {
  const input = $('#code-input');
  const msg = $('#code-msg');
  input.value = normalizeCode(input.value);
  const r = await validateCode(input.value);
  if (r.ok) {
    state.discount = { code: r.code, amount: r.amount };
    msg.textContent = 'Érvényes kód – 1000 Ft kedvezményt levontunk a kezelés árából.';
    msg.className = 'code-msg ok';
    input.removeAttribute('aria-invalid');
  } else {
    state.discount = null;
    msg.textContent = REASONS[r.reason] || REASONS.invalid;
    msg.className = 'code-msg err';
    input.setAttribute('aria-invalid', 'true');
  }
  renderTotals();
}

async function submit() {
  const btn = $('#book-submit');
  btn.disabled = true;
  // A kódot beküldés előtt újra ellenőrizzük (élesben ezt a szerver teszi).
  if (state.discount) {
    const r = await validateCode(state.discount.code);
    if (!r.ok) { state.discount = null; renderTotals(); }
  }
  const s = service();
  await createBooking({
    serviceId: state.serviceId,
    date: state.date.toISOString(),
    time: state.time,
    guest: state.guest,
    discountCode: state.discount?.code || null
  });
  $('#result-text').textContent = `${s.name} · ${fmtDate(state.date)}, ${state.time}${state.discount ? ' · 1000 Ft kedvezménnyel' : ''}.`
    + (state.discount ? ' A kedvezménykód ebben a bemutatóban mostantól felhasználtnak számít – ha újra beírod, a rendszer jelzi.' : '');
  btn.disabled = false;
  goTo(5);
}

function restart() {
  Object.assign(state, { serviceId: null, date: null, time: null, discount: null });
  $('#code-input').value = '';
  $('#code-msg').textContent = '';
  $('#code-msg').className = 'code-msg';
  renderServicePick();
  goTo(1);
}

export function initBooking() {
  booker = document.getElementById('booker');
  if (!booker) return;
  renderServicePick();
  goTo(1, { scroll: false });

  booker.addEventListener('click', (e) => {
    const opt = e.target.closest('.svc-opt');
    if (opt) pickService(opt.dataset.id);

    const day = e.target.closest('.day[data-d]');
    if (day && !day.disabled) {
      state.date = new Date(state.view.getFullYear(), state.view.getMonth(), Number(day.dataset.d));
      renderCalendar();
    }
    const slot = e.target.closest('.slot');
    if (slot && !slot.disabled) {
      state.time = slot.dataset.t;
      booker.querySelectorAll('.slot').forEach((b) => b.setAttribute('aria-pressed', String(b === slot)));
    }

    if (e.target.closest('[data-prev]')) goTo(state.step - 1);
    if (e.target.closest('[data-next]')) {
      if (state.step === 1 && !state.serviceId) return flash('Válassz egy kezelést a továbblépéshez.');
      if (state.step === 2 && !(state.date && state.time)) return flash(state.date ? 'Válassz egy szabad időpontot.' : 'Válassz napot és időpontot.');
      if (state.step === 3 && !readGuest()) return;
      goTo(state.step + 1);
    }
  });

  $('#cal-prev').addEventListener('click', () => { state.view = new Date(state.view.getFullYear(), state.view.getMonth() - 1, 1); renderCalendar(); });
  $('#cal-next').addEventListener('click', () => { state.view = new Date(state.view.getFullYear(), state.view.getMonth() + 1, 1); renderCalendar(); });
  $('#code-apply').addEventListener('click', applyCode);
  $('#code-input').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); applyCode(); } });
  $('#book-submit').addEventListener('click', submit);
  $('#book-restart').addEventListener('click', restart);
  $('#guest-form').addEventListener('submit', (e) => e.preventDefault());
  $('#guest-form').addEventListener('input', (e) => { e.target.removeAttribute('aria-invalid'); $('#guest-error').hidden = true; });

  // "Foglalás →" a szolgáltatáskártyákon: előre kiválasztja a kezelést
  document.addEventListener('click', (e) => {
    const link = e.target.closest('[data-book]');
    if (!link) return;
    pickService(link.dataset.book);
    if (state.step === 1 || state.step === 5) goTo(1, { scroll: false });
  });
  document.addEventListener('lm:account', () => { if (state.step === 4) renderSummary(); });
}

function flash(text) {
  import('./ui.js').then(({ toast }) => toast(text));
}
