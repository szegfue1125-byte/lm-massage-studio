// LM Admin – indítás, bejelentkezés, útválasztás, értesítés-figyelés.
import { get, post, setUnauthorizedHandler } from './api.js';
import { esc, toast, openSheet, formData, dateTime } from './ui.js';
import { state, refreshCurrent } from './state.js';
import { renderCalendar } from './calendar.js';
import { openNewBooking, openBooking } from './booking-sheet.js';
import { renderDashboard, renderBookings, renderCustomers, renderServices, renderStats, renderCoupons, renderSettings, renderMore } from './views.js';

const $ = (s) => document.querySelector(s);
const ROUTES = {
  attekinto: ['Áttekintő', renderDashboard],
  naptar: ['Naptár', renderCalendar],
  foglalasok: ['Foglalások', renderBookings],
  vendegek: ['Vendégek', renderCustomers],
  szolgaltatasok: ['Szolgáltatások', renderServices],
  statisztika: ['Bevételek', renderStats],
  kuponok: ['Kuponok', renderCoupons],
  beallitasok: ['Beállítások', renderSettings],
  tobb: ['Több', renderMore]
};

let lastUnread = null;

function show(which) {
  $('#boot').hidden = true;
  $('#auth').hidden = which !== 'auth';
  $('#app').hidden = which !== 'app';
}

async function route() {
  const name = (location.hash.slice(1) || 'attekinto').split('?')[0];
  const [title, render] = ROUTES[name] || ROUTES.attekinto;
  state.route = name;
  $('#page-title').textContent = title;
  document.title = `${title} – LM Admin`;
  document.querySelectorAll('[data-nav]').forEach((a) => a.classList.toggle('active', a.dataset.nav === name || (name !== 'attekinto' && a.dataset.nav === 'tobb' && ['szolgaltatasok', 'statisztika', 'kuponok', 'beallitasok'].includes(name))));
  const view = $('#view');
  view.onclick = null;
  state.render = async () => {
    try {
      await render(view);
    } catch (e) {
      if (e.status !== 401) view.innerHTML = `<p class="empty">Hiba történt: ${esc(e.message)} <br><a class="btn btn-sm" href="">Újratöltés</a></p>`;
    }
  };
  await state.render();
}

async function startApp(status) {
  state.admin = status.admin;
  const banner = $('#banner');
  banner.hidden = status.durable;
  banner.textContent = status.durable ? '' : 'Ideiglenes adatbázis: a tartós adatbázis (Turso) még nincs bekötve, ezért a szerver újraindulásakor az adatok elveszhetnek. A weboldalon az online foglalás addig ki van kapcsolva.';
  try { state.services = (await get('/services')).services; } catch { state.services = []; }
  show('app');
  await route();
  pollNotifications();
}

async function pollNotifications() {
  if (document.hidden || $('#app').hidden) return;
  try {
    const r = await get('/notifications?unread=1&limit=50');
    const n = r.notifications.length;
    const badge = $('#bell-badge');
    badge.hidden = !n;
    badge.textContent = n > 9 ? '9+' : String(n);
    if (lastUnread !== null && n > lastUnread && r.notifications[0]) {
      toast(`${r.notifications[0].title}`, { ms: 5000 });
      if (['attekinto', 'naptar', 'foglalasok'].includes(state.route) && !document.querySelector('.sheet')) refreshCurrent();
    }
    lastUnread = n;
  } catch { /* offline */ }
}

async function openBell() {
  const r = await get('/notifications?limit=50');
  openSheet('Értesítések', r.notifications.length ? `<button class="btn btn-sm" data-readall style="align-self:flex-start">Mind olvasott</button><div class="rows">${r.notifications.map((n) => `<div class="row ${n.booking_id ? 'clickable' : ''}" ${n.booking_id ? `data-b="${n.booking_id}"` : ''}><span class="grow"><span class="title">${n.read_at ? '' : '● '}${esc(n.title)}</span><br><span class="small">${esc(n.body)}</span></span><span class="small">${esc(dateTime(n.created_at))}</span></div>`).join('')}</div>` : '<p class="empty">Nincs értesítés.</p>', (root, close) => {
    root.addEventListener('click', async (e) => {
      if (e.target.closest('[data-readall]')) { await post('/notifications/read'); lastUnread = 0; $('#bell-badge').hidden = true; close(); refreshCurrent(); }
      const b = e.target.closest('[data-b]');
      if (b) { close(); openBooking(Number(b.dataset.b)); }
    });
  });
}

function bindAuthForms(status) {
  const login = $('#login-form');
  const setup = $('#setup-form');
  login.hidden = status.needsSetup;
  setup.hidden = !status.needsSetup;
  const handle = (form, path) => form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = form.querySelector('.form-error');
    err.hidden = true;
    const btn = form.querySelector('button[type="submit"]');
    btn.disabled = true;
    try {
      await post(path, formData(form));
      form.reset();
      const st = await get('/status');
      await startApp(st);
    } catch (ex) {
      err.textContent = ex.message;
      err.hidden = false;
    } finally {
      btn.disabled = false;
    }
  });
  handle(login, '/login');
  handle(setup, '/setup');
  if (status.needsSetup && !status.durable) {
    setup.querySelector('.form-error').textContent = 'A tartós adatbázis (Turso) még nincs bekötve a szerveren. A fiók csak utána hozható létre, különben egy újraindításkor elveszne.';
    setup.querySelector('.form-error').hidden = false;
    setup.querySelector('button[type="submit"]').disabled = true;
  } else if (status.needsSetup && !status.setupEnabled) {
    setup.querySelector('.form-error').textContent = 'A szerveren nincs megadva ADMIN_SETUP_CODE, ezért a fiók nem hozható létre.';
    setup.querySelector('.form-error').hidden = false;
  }
}

async function boot() {
  setUnauthorizedHandler(() => {
    if (!$('#app').hidden) {
      document.getElementById('sheet-root').innerHTML = '';
      show('auth');
      $('#login-form').hidden = false;
      $('#setup-form').hidden = true;
      toast('Lejárt a munkamenet – jelentkezz be újra.', { error: true });
    }
  });
  let status;
  try {
    status = await get('/status');
  } catch (e) {
    $('#boot p').textContent = `A szerver nem érhető el (${e.message}). Ellenőrizd az internetkapcsolatot, majd töltsd újra az oldalt.`;
    return;
  }
  bindAuthForms(status);
  if (status.admin) await startApp(status); else show('auth');

  window.addEventListener('hashchange', () => { if (!$('#app').hidden) route(); });
  $('#new-booking-btn').addEventListener('click', () => openNewBooking());
  $('#bell').addEventListener('click', openBell);
  window.addEventListener('lm:logout', async () => {
    await post('/logout').catch(() => {});
    location.hash = '';
    show('auth');
    $('#login-form').hidden = false;
  });
  window.addEventListener('lm:badge', pollNotifications);
  setInterval(pollNotifications, 30000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { pollNotifications(); if (['attekinto', 'naptar'].includes(state.route) && !document.querySelector('.sheet')) refreshCurrent(); } });

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/admin/sw.js', { scope: '/admin/' }).catch(() => {});
    navigator.serviceWorker.addEventListener('message', (e) => { if (e.data?.type === 'refresh') { pollNotifications(); refreshCurrent(); } });
  }
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); window.__lmInstall = e; });
}

boot();
