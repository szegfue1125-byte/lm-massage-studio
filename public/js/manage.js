// Foglalás megtekintése és lemondása a foglaláskor kapott titkos hivatkozással (foglalasom.html#token)
import { getManagedBooking, cancelManagedBooking } from './api.js';

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ft = (n) => (n == null ? 'a helyszínen egyeztetve' : new Intl.NumberFormat('hu-HU').format(n) + ' Ft');
const token = decodeURIComponent(location.hash.slice(1));

function show(b) {
  $('#m-title').textContent = b.status === 'cancelled' ? 'Ez a foglalás le van mondva' : `Szia ${b.name.split(' ').slice(-1)[0]}!`;
  const date = new Date(b.date + 'T12:00:00Z').toLocaleDateString('hu-HU', { timeZone: 'UTC', year: 'numeric', month: 'long', day: 'numeric', weekday: 'long' });
  $('#m-summary').innerHTML = [
    ['Azonosító', b.ref], ['Kezelés', b.service], ['Időpont', `${date}, ${b.time}–${b.end}`], ['Állapot', b.statusLabel],
    ['Fizetendő', b.discount ? `${ft(b.finalPrice)} (${ft(b.discount)} kedvezménnyel)` : ft(b.finalPrice)]
  ].map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('');
  $('#m-cancel').hidden = !['new', 'confirmed'].includes(b.status);
  $('#m-msg').textContent = b.status === 'new' ? 'Levente hamarosan visszaigazolja az időpontot.' : b.status === 'confirmed' ? 'Várunk szeretettel!' : '';
}

async function load() {
  if (!token) { $('#m-title').textContent = 'Hiányzó foglalási hivatkozás'; return; }
  try { show((await getManagedBooking(token)).booking); } catch (e) { $('#m-title').textContent = e.status === 404 ? 'Nem található ilyen foglalás' : e.message; }
}

$('#m-cancel-btn').addEventListener('click', async () => {
  const btn = $('#m-cancel-btn');
  btn.disabled = true;
  try {
    const r = await cancelManagedBooking(token, $('#m-reason').value);
    show(r.booking);
    $('#m-msg').textContent = 'Az időpontot lemondtuk, Levente értesítést kapott. Köszönjük, hogy jelezted!';
  } catch (e) {
    $('#m-msg').textContent = e.message;
  } finally {
    btn.disabled = false;
  }
});

load();
