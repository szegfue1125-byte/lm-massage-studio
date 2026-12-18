// Időpontfoglaló varázsló – valódi szabad időpontokkal, szerveroldali foglalással.
import { formatPrice } from './data.js';
import { getConfig, getMonthAvailability, getAvailability, validateCode, createBooking, getAccount, cachedAccount, normalizeCode, toISODate } from './api.js';
import { services } from './services.js';
import { toast } from './ui.js';

const $ = (sel, root = document) => root.querySelector(sel);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const state = {
  step: 1, serviceId: null, date: null, time: null,
  guest: { name: '', phone: '', email: '', note: '' },
  discount: null, view: null, month: {}, horizonDays: 60
};

let booker;
const service = () => services().find((s) => s.id === state.serviceId);
const startOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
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

/* 1. lépés */
function renderServicePick() {
  $('#svc-pick').innerHTML = services().map((s) => `
    <button type="button" class="svc-opt" role="radio" aria-checked="${s.id === state.serviceId}" data-id="${esc(s.id)}">
      <strong>${esc(s.name)}</strong>
      <small>${s.durationMin ? esc(s.durationMin + ' perc') : 'Időtartam hamarosan'} · ${s.price != null ? esc(formatPrice(s.price)) : 'ár hamarosan'}</small>
    </button>`).join('');
}
function pickService(id) {
  if (state.serviceId !== id) { state.serviceId = id; state.date = null; state.time = null; state.month = {}; state.discount = null; }
  renderServicePick();
}

/* 2. lépés */
async function renderCalendar() {
  const today = startOfDay(new Date());
  if (!state.view) state.view = new Date(today.getFullYear(), today.getMonth(), 1);
  const v = state.view;
  const monthKey = `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, '0')}`;
  const last = new Date(today.getTime() + state.horizonDays * 86400000);
  $('#cal-title').textContent = v.toLocaleDateString('hu-HU', { year: 'numeric', month: 'long' });
  $('#cal-prev').disabled = v <= new Date(today.getFullYear(), today.getMonth(), 1);
  $('#cal-next').disabled = new Date(v.getFullYear(), v.getMonth() + 1, 1) > last;

  const lead = (new Date(v.getFullYear(), v.getMonth(), 1).getDay() + 6) % 7;
  const days = new Date(v.getFullYear(), v.getMonth() + 1, 0).getDate();
  const grid = $('#cal-grid');
  const draw = (avail) => {
    let html = '';
    for (let i = 0; i < lead; i++) html += '<button type="button" class="day empty" tabindex="-1" aria-hidden="true" disabled></button>';
    for (let d = 1; d <= days; d++) {
      const date = new Date(v.getFullYear(), v.getMonth(), d);
      const iso = toISODate(date);
      const free = avail ? avail[iso] : false;
      const off = !free;
      const sel = state.date && toISODate(state.date) === iso;
      html += `<button type="button" class="day${iso === toISODate(today) ? ' today' : ''}" data-d="${d}" ${off ? 'disabled' : ''} aria-pressed="${!!sel}" aria-label="${esc(fmtDate(date))}${off ? ', nincs szabad időpont' : ''}">${d}</button>`;
    }
    grid.innerHTML = html;
  };
  if (!state.month[monthKey]) {
    draw(null);
    $('#slot-hint').textContent = 'Szabad napok betöltése…';
    try {
      const r = await getMonthAvailability(monthKey, state.serviceId);
      state.month[monthKey] = Object.fromEntries(r.days.map((x) => [x.date, x.free]));
    } catch (e) {
      $('#slot-hint').textContent = e.message;
      return;
    }
  }
  const avail = state.month[monthKey];
  draw(avail);
  if (!Object.values(avail).some(Boolean)) $('#slot-hint').textContent = 'Ebben a hónapban nincs szabad időpont – nézd meg a következő hónapot.';
  renderSlots();
}

async function renderSlots() {
  const box = $('#slots');
  const hint = $('#slot-hint');
  if (!state.date) {
    $('#slot-title').textContent = 'Válassz napot';
    box.innerHTML = '';
    if (!hint.textContent.includes('hónap')) hint.textContent = 'A szabad időpontok a nap kiválasztása után jelennek meg.';
    return;
  }
  $('#slot-title').textContent = state.date.toLocaleDateString('hu-HU', { month: 'long', day: 'numeric', weekday: 'long' });
  box.innerHTML = '';
  hint.textContent = 'Időpontok betöltése…';
  try {
    const r = await getAvailability(toISODate(state.date), state.serviceId);
    if (state.time && !r.slots.some((s) => s.time === state.time && s.free)) state.time = null;
    box.innerHTML = r.slots.map((s) => `<button type="button" class="slot" data-t="${s.time}" ${s.free ? '' : 'disabled'} aria-pressed="${state.time === s.time}">${s.time}</button>`).join('');
    hint.textContent = r.slots.some((s) => s.free) ? 'Az áthúzott időpontok már foglaltak.' : 'Erre a napra már nincs szabad időpont – válassz másik napot.';
  } catch (e) {
    hint.textContent = e.message;
  }
}

/* 3. lépés */
function prefillGuest() {
  const form = $('#guest-form');
  const acc = cachedAccount();
  if (acc) for (const k of ['name', 'phone', 'email']) if (!form.elements[k].value) form.elements[k].value = acc[k] || '';
  form.elements.email.readOnly = Boolean(acc);
  $('#guest-login-hint').hidden = Boolean(acc);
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

/* 4. lépés */
function renderSummary() {
  const s = service();
  const rows = [
    ['Kezelés', `${s?.name}${s?.durationMin ? ` (${s.durationMin} perc)` : ''}`],
    ['Időpont', state.date ? `${fmtDate(state.date)}, ${state.time}` : ''],
    ['Név', state.guest.name], ['Telefon', state.guest.phone], ['E-mail', state.guest.email]
  ];
  if (state.guest.note) rows.push(['Megjegyzés', state.guest.note]);
  $('#summary').innerHTML = rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('');
  const acc = cachedAccount();
  $('#code-hint').innerHTML = acc?.code && !acc.codeUsed && !acc.hasBookings
    ? `A te kódod: <strong>${esc(acc.code)}</strong> – írd be a mezőbe. Egy kód egyszer, az első foglalásodnál váltható be.`
    : 'A kódot a regisztráció után kapod. Egy kód egyszer, az első foglalásodnál váltható be, a regisztrációkor megadott e-mail-címmel.';
  renderTotals();
}
function renderTotals() {
  const s = service();
  const d = state.discount;
  $('#t-price').textContent = s?.price != null ? formatPrice(s.price) : 'a helyszínen egyeztetve';
  const disc = $('#t-disc');
  disc.textContent = d ? (d.amount ? `−${formatPrice(d.amount)}` : `−${d.percent}%`) : '–';
  disc.classList.toggle('on', !!d);
  $('#t-total').textContent = s?.price != null ? formatPrice(Math.max(0, s.price - (d?.amount || 0))) : d ? 'a kezelés ára − 1\u00a0000\u00a0Ft' : 'a kezelés ára';
}
async function applyCode() {
  const input = $('#code-input');
  const msg = $('#code-msg');
  input.value = normalizeCode(input.value);
  const btn = $('#code-apply');
  btn.disabled = true;
  try {
    const r = await validateCode(input.value, { email: state.guest.email, serviceId: state.serviceId, date: state.date ? toISODate(state.date) : null });
    if (r.ok) {
      state.discount = { code: r.code, amount: r.amount, percent: r.percent };
      msg.textContent = r.amount ? `Érvényes kód – ${formatPrice(r.amount)} kedvezményt levontunk a kezelés árából.` : `Érvényes kód – ${r.percent}% kedvezmény.`;
      msg.className = 'code-msg ok';
      input.removeAttribute('aria-invalid');
    } else {
      state.discount = null;
      msg.textContent = r.message;
      msg.className = 'code-msg err';
      input.setAttribute('aria-invalid', 'true');
    }
  } catch (e) {
    msg.textContent = e.message; msg.className = 'code-msg err';
  } finally {
    btn.disabled = false;
  }
  renderTotals();
}

async function submit() {
  const btn = $('#book-submit');
  if (!$('#book-consent').checked) { toast('A foglaláshoz fogadd el az adatkezelési tájékoztatót.'); return; }
  btn.disabled = true;
  btn.textContent = 'Küldés…';
  try {
    const s = service();
    const r = await createBooking({
      serviceId: state.serviceId, date: toISODate(state.date), time: state.time,
      guest: state.guest, discountCode: state.discount?.code || null
    });
    const link = `${location.origin}/foglalasom.html#${r.manageToken}`;
    $('#result-title').textContent = 'Köszönjük! Foglalásodat rögzítettük.';
    $('#result-text').innerHTML = `<strong>${esc(s.name)}</strong> · ${esc(fmtDate(state.date))}, ${esc(state.time)}${r.booking.discount ? ` · ${esc(formatPrice(r.booking.discount))} kedvezménnyel` : ''}<br>Foglalási azonosító: <strong>${esc(r.booking.ref)}</strong>`;
    $('#result-note').innerHTML = `${r.booking.status === 'confirmed' ? 'Az időpontod visszaigazolva.' : 'Levente hamarosan visszaigazolja az időpontot.'} Ha mégsem tudsz jönni, itt mondhatod le: <a href="${esc(link)}">foglalásom kezelése</a>. Mentsd el ezt a hivatkozást!`;
    state.month = {};
    if (state.discount) getAccount();
    goTo(5);
  } catch (e) {
    if (e.code === 'slot_taken' || e.code === 'slot_unavailable' || e.code === 'time_off') {
      toast(e.message, 6000);
      state.time = null; state.month = {};
      goTo(2);
    } else if (String(e.code || '').startsWith('coupon_')) {
      state.discount = null;
      $('#code-msg').textContent = e.message; $('#code-msg').className = 'code-msg err';
      renderTotals();
    } else {
      toast(e.message, 6000);
    }
  } finally {
    btn.disabled = false;
    btn.textContent = 'Foglalás elküldése';
  }
}

function restart() {
  Object.assign(state, { serviceId: null, date: null, time: null, discount: null, month: {} });
  $('#code-input').value = '';
  $('#code-msg').textContent = '';
  $('#code-msg').className = 'code-msg';
  renderServicePick();
  goTo(1);
}

export async function initBooking() {
  booker = document.getElementById('booker');
  if (!booker) return;
  const note = document.getElementById('booking-note');
  let cfg = null;
  try { cfg = await getConfig(); } catch { /* szerver nélkül */ }
  if (!cfg || !cfg.bookingOpen) {
    booker.hidden = true;
    note.innerHTML = `<strong>Az online időpontfoglalás hamarosan indul.</strong> Addig telefonon tudsz időpontot foglalni: <a href="tel:+36705134971">+36 70 513 4971</a>.`;
    return;
  }
  state.horizonDays = cfg.horizonDays || 60;
  note.innerHTML = 'Válaszd ki a kezelést és a szabad időpontot. A foglalásról azonnal értesítést kap Levente; kérdés esetén hívd: <a href="tel:+36705134971">+36 70 513 4971</a>.';
  renderServicePick();
  goTo(1, { scroll: false });

  booker.addEventListener('click', (e) => {
    const opt = e.target.closest('.svc-opt');
    if (opt) pickService(opt.dataset.id);
    const day = e.target.closest('.day[data-d]');
    if (day && !day.disabled) {
      state.date = new Date(state.view.getFullYear(), state.view.getMonth(), Number(day.dataset.d));
      state.time = null;
      booker.querySelectorAll('.day[data-d]').forEach((b) => b.setAttribute('aria-pressed', String(b === day)));
      renderSlots();
    }
    const slot = e.target.closest('.slot');
    if (slot && !slot.disabled) {
      state.time = slot.dataset.t;
      booker.querySelectorAll('.slot').forEach((b) => b.setAttribute('aria-pressed', String(b === slot)));
    }
    if (e.target.closest('[data-prev]')) goTo(state.step - 1);
    if (e.target.closest('[data-next]')) {
      if (state.step === 1 && !state.serviceId) return toast('Válassz egy kezelést a továbblépéshez.');
      if (state.step === 2 && !(state.date && state.time)) return toast(state.date ? 'Válassz egy szabad időpontot.' : 'Válassz napot és időpontot.');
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

  document.addEventListener('click', (e) => {
    const link = e.target.closest('[data-book]');
    if (!link) return;
    pickService(link.dataset.book);
    if (state.step === 1 || state.step === 5) goTo(1, { scroll: false });
  });
  document.addEventListener('lm:account', () => { if (state.step === 3) prefillGuest(); if (state.step === 4) renderSummary(); });
}
