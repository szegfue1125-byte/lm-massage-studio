// Nézetek: áttekintő, foglalások, vendégek, szolgáltatások, bevételek, kuponok, beállítások, "több".
import { get, post, put, patch, del } from './api.js';
import { esc, ft, huDate, shortDate, dateTime, todayLocal, addDays, openSheet, confirmSheet, toast, formData, bookingItem, statusPill, STATUS } from './ui.js';
import { state, refreshCurrent } from './state.js';
import { openBooking, openNewBooking } from './booking-sheet.js';

const bindBookingClicks = (root) => { root.onclick = (e) => {
  const b = e.target.closest('[data-booking]');
  if (b) openBooking(Number(b.dataset.booking));
}; };

/* ---------------- Áttekintő ---------------- */
export async function renderDashboard(view) {
  const d = await get('/dashboard');
  const ng = d.nextGuest;
  view.innerHTML = `
    ${d.warnings.length ? `<div class="warn-list">${d.warnings.map((w) => `<div class="warn ${esc(w.level)}">${esc(w.text)}</div>`).join('')}</div>` : ''}
    <div class="kpis">
      <div class="kpi accent"><span>Mai foglalások</span><strong>${d.todayCount}</strong><em>${esc(huDate(d.today, { month: 'long', day: 'numeric', weekday: 'long' }))}</em></div>
      <div class="kpi"><span>Mai várható bevétel</span><strong>${esc(ft(d.todayExpected))}</strong><em>${d.todayExpectedUnknown ? 'egyes kezeléseknél nincs ár' : 'a mai nem lemondott foglalások'}</em></div>
      <div class="kpi"><span>Heti bevétel</span><strong>${esc(ft(d.week.total))}</strong><em>${d.week.count} teljesített, fizetett</em></div>
      <div class="kpi"><span>Havi bevétel</span><strong>${esc(ft(d.month.total))}</strong><em>${d.month.count} teljesített, fizetett</em></div>
    </div>
    <div class="columns">
      <div class="stack">
        ${ng ? `<button type="button" class="next-guest" data-booking="${ng.id}" style="text-align:left;cursor:pointer;color:inherit">
          <span class="small">Következő vendég · ${esc(ng.date === d.today ? 'ma' : huDate(ng.date, { month: 'long', day: 'numeric', weekday: 'long' }))}</span>
          <span class="time">${esc(ng.time)}</span><span class="name">${esc(ng.customer.name)}</span>
          <span class="small">${esc(ng.service)} · ${esc(ng.customer.phone)} ${statusPill(ng.status)}</span></button>` : '<div class="next-guest"><span class="small">Következő vendég</span><span class="name">Nincs közelgő foglalás</span></div>'}
        <div class="card"><div class="card-head"><h2>Mai időpontok</h2><a href="#naptar" class="btn btn-sm">Naptár</a></div>
          ${d.today_list.length ? `<div class="blist">${d.today_list.map((b) => bookingItem(b)).join('')}</div>` : '<p class="empty">Ma nincs foglalás.</p>'}</div>
        <div class="card"><div class="card-head"><h2>Közelgő időpontok</h2><a href="#foglalasok" class="btn btn-sm">Összes</a></div>
          ${d.upcoming.length ? `<div class="blist">${d.upcoming.map((b) => bookingItem(b, { showDate: true })).join('')}</div>` : '<p class="empty">Nincs közelgő foglalás.</p>'}</div>
      </div>
      <div class="stack">
        <div class="kpis" style="grid-template-columns:repeat(2,minmax(0,1fr))">
          <a class="kpi accent" href="#foglalasok" data-filter="new" style="text-decoration:none"><span>Új (visszaigazolásra vár)</span><strong>${d.newCount}</strong></a>
          <a class="kpi" href="#foglalasok" data-filter="cancelled" style="text-decoration:none"><span>Lemondás (7 nap)</span><strong>${d.cancelled7}</strong></a>
        </div>
        <div class="card"><div class="card-head"><h2>Értesítések</h2>${d.unread ? '<button class="btn btn-sm" data-readall>Mind olvasott</button>' : ''}</div>
          ${d.notifications.length ? `<div class="rows">${d.notifications.map((n) => `<div class="row ${n.booking_id ? 'clickable' : ''}" ${n.booking_id ? `data-booking="${n.booking_id}"` : ''}>
            <span class="grow"><span class="title">${n.read_at ? '' : '● '}${esc(n.title)}</span><br><span class="small">${esc(n.body)}</span></span><span class="small">${esc(dateTime(n.created_at))}</span></div>`).join('')}</div>` : '<p class="empty">Még nincs értesítés.</p>'}</div>
      </div>
    </div>`;
  bindBookingClicks(view);
  view.querySelectorAll('[data-filter]').forEach((a) => a.addEventListener('click', () => { state.bookings.status = a.dataset.filter; state.bookings.range = a.dataset.filter === 'new' ? 'upcoming' : 'all'; }));
  view.querySelector('[data-readall]')?.addEventListener('click', async () => { await post('/notifications/read'); refreshCurrent(); window.dispatchEvent(new Event('lm:badge')); });
}

/* ---------------- Foglalások ---------------- */
export async function renderBookings(view) {
  const f = state.bookings;
  const today = todayLocal().date;
  const qs = new URLSearchParams();
  if (f.status) qs.set('status', f.status);
  if (f.range === 'upcoming') qs.set('from', today);
  if (f.range === 'past') { qs.set('to', addDays(today, -1)); qs.set('order', 'desc'); }
  if (f.q) qs.set('q', f.q);
  const r = await get(`/bookings?${qs}`);
  const groups = {};
  for (const b of r.bookings) (groups[b.date] ||= []).push(b);
  view.innerHTML = `
    <div class="toolbar">
      <div class="seg">${[['upcoming', 'Közelgő'], ['past', 'Korábbi'], ['all', 'Mind']].map(([k, v]) => `<button data-range="${k}" class="${f.range === k ? 'on' : ''}">${v}</button>`).join('')}</div>
      <select data-status style="width:auto"><option value="">Minden állapot</option>${Object.entries(STATUS).map(([k, v]) => `<option value="${k}" ${f.status === k ? 'selected' : ''}>${v}</option>`).join('')}</select>
      <div class="search"><svg><use href="#i-search"/></svg><input type="search" data-q placeholder="Név, telefon, e-mail, azonosító" value="${esc(f.q)}"></div>
      <button class="btn btn-gold" data-new><svg><use href="#i-plus"/></svg>Új foglalás</button>
    </div>
    ${Object.keys(groups).length ? Object.entries(groups).map(([date, list]) => `<div class="stack" style="gap:8px"><h3 style="font-size:20px">${esc(huDate(date, { month: 'long', day: 'numeric', weekday: 'long' }))}${date === today ? ' · ma' : ''}</h3><div class="blist">${list.map((b) => bookingItem(b)).join('')}</div></div>`).join('') : '<p class="empty">Nincs a szűrésnek megfelelő foglalás.</p>'}`;
  bindBookingClicks(view);
  view.querySelectorAll('[data-range]').forEach((b) => b.addEventListener('click', () => { f.range = b.dataset.range; renderBookings(view); }));
  view.querySelector('[data-status]').addEventListener('change', (e) => { f.status = e.target.value; renderBookings(view); });
  let t;
  view.querySelector('[data-q]').addEventListener('input', (e) => { clearTimeout(t); t = setTimeout(() => { f.q = e.target.value.trim(); renderBookings(view).then(() => { const i = view.querySelector('[data-q]'); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }); }, 350); });
  view.querySelector('[data-new]').addEventListener('click', () => openNewBooking());
}

/* ---------------- Vendégek ---------------- */
export async function renderCustomers(view, q = state.customersQ || '') {
  const r = await get(`/customers${q ? `?q=${encodeURIComponent(q)}` : ''}`);
  view.innerHTML = `
    <div class="toolbar"><div class="search"><svg><use href="#i-search"/></svg><input type="search" data-q placeholder="Keresés név, telefonszám vagy e-mail alapján" value="${esc(q)}"></div></div>
    <p class="small">${r.customers.length} vendég</p>
    <div class="card" style="padding:4px 16px">${r.customers.length ? `<div class="rows">${r.customers.map((c) => `
      <div class="row clickable" data-customer="${c.id}"><span class="grow"><span class="title">${esc(c.name)}</span>${c.registered ? ' <span class="pill">regisztrált</span>' : ''}<br>
      <span class="small">${esc(c.phone)}${c.email ? ' · ' + esc(c.email) : ''}</span></span>
      <span class="small" style="text-align:right">${c.visits} látogatás<br>${esc(ft(c.spent))}${c.last_visit ? '<br>utoljára: ' + esc(shortDate(c.last_visit)) : ''}</span></div>`).join('')}</div>` : '<p class="empty">Nincs találat.</p>'}</div>`;
  let t;
  view.querySelector('[data-q]').addEventListener('input', (e) => { clearTimeout(t); t = setTimeout(() => { state.customersQ = e.target.value.trim(); renderCustomers(view, state.customersQ).then(() => { const i = view.querySelector('[data-q]'); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }); }, 300); });
  view.onclick = (e) => { const c = e.target.closest('[data-customer]'); if (c) openCustomer(Number(c.dataset.customer)); };
}

export async function openCustomer(id) {
  let r;
  try { r = await get(`/customers/${id}`); } catch (e) { return toast(e.message, { error: true }); }
  const c = r.customer;
  const done = r.bookings.filter((b) => b.status === 'completed');
  const spent = done.filter((b) => b.paid).reduce((s, b) => s + (b.finalPrice || 0), 0);
  const html = `
    <div class="kpis" style="grid-template-columns:repeat(3,minmax(0,1fr))">
      <div class="kpi"><span>Látogatás</span><strong>${done.length}</strong></div>
      <div class="kpi"><span>Elköltve</span><strong style="font-size:22px">${esc(ft(spent))}</strong></div>
      <div class="kpi"><span>Utoljára</span><strong style="font-size:20px">${done[0] ? esc(shortDate(done[0].date)) : '—'}</strong></div>
    </div>
    <div class="contact-row">${c.phone ? `<a class="btn btn-sm" href="tel:${esc(c.phone.replace(/\s/g, ''))}"><svg><use href="#i-phone"/></svg>${esc(c.phone)}</a>` : ''}${c.email ? `<a class="btn btn-sm" href="mailto:${esc(c.email)}"><svg><use href="#i-mail"/></svg>${esc(c.email)}</a>` : ''}</div>
    <p class="small">${c.registered ? 'Regisztrált vendég' : 'Nem regisztrált (foglalásból)'} · felvéve: ${esc(dateTime(c.created_at))}${r.coupons.length ? ' · kupon: ' + r.coupons.map((k) => `${esc(k.code)} (${k.used_count >= (k.max_uses ?? 1) ? 'felhasználva' : 'felhasználható'})`).join(', ') : ''}</p>
    <form class="stack" novalidate>
      <div class="grid2"><label>Név<input name="name" value="${esc(c.name)}"></label><label>Telefon<input name="phone" type="tel" value="${esc(c.phone)}"></label></div>
      <label>Megjegyzések (csak az adminban látszik)<textarea name="notes" rows="3">${esc(c.notes)}</textarea></label>
      <div class="btn-row"><button class="btn btn-gold" type="submit">Mentés</button><button class="btn" type="button" data-newb>Új foglalás neki</button></div>
    </form>
    <h3>Foglalások (${r.bookings.length})</h3>
    ${r.bookings.length ? `<div class="blist">${r.bookings.map((b) => bookingItem(b, { showDate: true })).join('')}</div>` : '<p class="empty">Nincs foglalás.</p>'}`;
  openSheet(c.name, html, (root, close) => {
    root.querySelector('form').addEventListener('submit', async (e) => {
      e.preventDefault();
      try { await patch(`/customers/${id}`, formData(e.target)); toast('Mentve'); close(); refreshCurrent(); } catch (ex) { toast(ex.message, { error: true }); }
    });
    root.querySelector('[data-newb]').addEventListener('click', () => { close(); openNewBooking({}); setTimeout(() => { const f = document.querySelector('#nb-form'); if (f) { f.name.value = c.name; f.phone.value = c.phone; f.email.value = c.email; } }, 50); });
    root.addEventListener('click', (e) => { const b = e.target.closest('[data-booking]'); if (b) { close(); openBooking(Number(b.dataset.booking)); } });
  });
}

/* ---------------- Szolgáltatások ---------------- */
export async function renderServices(view) {
  const r = await get('/services');
  state.services = r.services;
  view.innerHTML = `
    <p class="muted">Az itt megadott ár, időtartam és leírás azonnal megjelenik a weboldalon és a foglalásnál. Inaktív kezelés nem foglalható online.</p>
    ${r.services.map((s) => `
    <form class="card" data-service="${esc(s.id)}" novalidate>
      <div class="card-head"><h2>${esc(s.name)}</h2><label class="check"><input type="checkbox" name="active" ${s.active ? 'checked' : ''}> Elérhető</label></div>
      <div class="grid3">
        <label>Név<input name="name" value="${esc(s.name)}"></label>
        <label>Ár (Ft)<input name="price" type="number" min="0" inputmode="numeric" value="${s.price ?? ''}" placeholder="nincs megadva"></label>
        <label>Időtartam (perc)<input name="durationMin" type="number" min="5" max="600" inputmode="numeric" value="${s.duration_min ?? ''}" placeholder="nincs megadva"></label>
      </div>
      <label>Leírás<textarea name="description" rows="3">${esc(s.description)}</textarea></label>
      <div class="btn-row"><label style="flex-direction:row;align-items:center;gap:8px">Sorrend <input name="sort" type="number" min="0" max="999" value="${s.sort}" style="width:90px"></label><button class="btn btn-gold" type="submit">Mentés</button></div>
      <p class="small">Fotó: <code>public/${esc(s.photo)}</code></p>
    </form>`).join('')}
    <form class="card" data-newservice novalidate>
      <h2>Új kezelés</h2>
      <div class="grid3"><label>Név<input name="name" required></label><label>Ár (Ft)<input name="price" type="number" min="0"></label><label>Időtartam (perc)<input name="durationMin" type="number" min="5" max="600"></label></div>
      <label>Leírás<textarea name="description" rows="2"></textarea></label>
      <button class="btn btn-gold" type="submit">Hozzáadás</button>
    </form>`;
  const num = (v) => (v === '' ? null : Number(v));
  view.querySelectorAll('form[data-service]').forEach((form) => form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = formData(form);
    try {
      await patch(`/services/${form.dataset.service}`, { name: f.name, price: num(f.price), durationMin: num(f.durationMin), description: f.description, active: f.active, sort: Number(f.sort) });
      toast('Kezelés mentve – a weboldal már az új adatokat mutatja');
      renderServices(view);
    } catch (ex) { toast(ex.message, { error: true }); }
  }));
  view.querySelector('[data-newservice]').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = formData(e.target);
    try { await post('/services', { name: f.name, price: num(f.price), durationMin: num(f.durationMin), description: f.description, active: true }); toast('Kezelés hozzáadva'); renderServices(view); } catch (ex) { toast(ex.message, { error: true }); }
  });
}

/* ---------------- Bevételek és statisztika ---------------- */
export async function renderStats(view) {
  const s = state.stats;
  const today = todayLocal().date;
  const presets = {
    today: [today, today], week: [addDays(today, -((new Date(today + 'T12:00:00Z').getUTCDay() + 6) % 7)), today],
    month: [today.slice(0, 8) + '01', today], year: [today.slice(0, 5) + '01-01', today]
  };
  if (s.preset !== 'custom') [s.from, s.to] = presets[s.preset];
  const r = await get(`/stats?from=${s.from}&to=${s.to}`);
  const maxS = Math.max(1, ...r.byService.map((x) => x.total));
  const maxM = Math.max(1, ...r.byMonth.map((x) => x.total));
  const sc = r.statusCounts;
  view.innerHTML = `
    <p class="muted">A bevételbe csak a <b>teljesített és fizetettnek jelölt</b> kezelések számítanak.</p>
    <div class="kpis">
      <div class="kpi"><span>Ma</span><strong>${esc(ft(r.today.total))}</strong><em>${r.today.count} kezelés</em></div>
      <div class="kpi"><span>Ezen a héten</span><strong>${esc(ft(r.week.total))}</strong><em>${r.week.count} kezelés</em></div>
      <div class="kpi"><span>Ebben a hónapban</span><strong>${esc(ft(r.month.total))}</strong><em>${r.month.count} kezelés</em></div>
      <div class="kpi accent"><span>Idén</span><strong>${esc(ft(r.year.total))}</strong><em>${r.year.count} kezelés</em></div>
    </div>
    <div class="card">
      <div class="card-head"><h2>Időszak</h2>
        <div class="seg">${[['today', 'Ma'], ['week', 'Hét'], ['month', 'Hónap'], ['year', 'Év'], ['custom', 'Egyedi']].map(([k, v]) => `<button data-preset="${k}" class="${s.preset === k ? 'on' : ''}">${v}</button>`).join('')}</div></div>
      <div class="grid2"><label>Kezdete<input type="date" data-from value="${esc(s.from)}"></label><label>Vége<input type="date" data-to value="${esc(s.to)}"></label></div>
      <div class="kpis">
        <div class="kpi accent"><span>Bevétel</span><strong>${esc(ft(r.range.total))}</strong></div>
        <div class="kpi"><span>Kezelések</span><strong>${r.range.count}</strong></div>
        <div class="kpi"><span>Átlagos vendégköltés</span><strong>${esc(ft(r.range.average))}</strong></div>
        <div class="kpi"><span>Lemondások</span><strong>${sc.cancelled || 0}</strong><em>nem jelent meg: ${sc.no_show || 0}</em></div>
      </div>
      <p class="small">Állapotok az időszakban: ${Object.entries(STATUS).map(([k, v]) => `${v}: ${sc[k] || 0}`).join(' · ')} · Kedvezmények: ${esc(ft(r.discounts))}</p>
      <h3>Kezeléstípusonként</h3>
      ${r.byService.length ? `<div class="bars">${r.byService.map((x) => `<div class="bar"><span>${esc(x.name)}</span><span class="track"><span class="fill" style="width:${(x.total / maxS) * 100}%;display:block"></span></span><b>${esc(ft(x.total))} · ${x.count} db</b></div>`).join('')}</div>` : '<p class="empty">Nincs teljesített, fizetett kezelés az időszakban.</p>'}
      <div class="btn-row"><a class="btn" href="/api/admin/export/bookings.csv?from=${esc(s.from)}&to=${esc(s.to)}" download>Export CSV / Excel</a></div>
    </div>
    <div class="card"><h2>Havi bevétel (${today.slice(0, 4)})</h2>
      ${r.byMonth.length ? `<div class="vbars">${r.byMonth.map((x) => `<div title="${esc(ft(x.total))}"><span>${esc(new Intl.NumberFormat('hu-HU', { notation: 'compact' }).format(x.total))}</span><i style="height:${(x.total / maxM) * 100}%"></i><span>${esc(x.month.slice(5))}.</span></div>`).join('')}</div>` : '<p class="empty">Még nincs adat erre az évre.</p>'}</div>`;
  view.querySelectorAll('[data-preset]').forEach((b) => b.addEventListener('click', () => { s.preset = b.dataset.preset; renderStats(view); }));
  const custom = () => { s.preset = 'custom'; s.from = view.querySelector('[data-from]').value; s.to = view.querySelector('[data-to]').value; if (s.from && s.to) renderStats(view); };
  view.querySelector('[data-from]').addEventListener('change', custom);
  view.querySelector('[data-to]').addEventListener('change', custom);
}

/* ---------------- Kuponok ---------------- */
export async function renderCoupons(view) {
  const r = await get('/coupons');
  const general = r.coupons.filter((c) => c.kind === 'general');
  const fv = r.coupons.filter((c) => c.kind === 'first_visit');
  const row = (c) => `<div class="row"><span class="grow"><span class="title">${esc(c.code)}</span> ${c.active ? '' : '<span class="pill cancelled">inaktív</span>'}<br>
    <span class="small">${c.discount_type === 'percent' ? `${c.value}%` : esc(ft(c.value))} · felhasználva: ${c.used_count}${c.max_uses != null ? '/' + c.max_uses : ''}${c.valid_to ? ' · lejár: ' + esc(c.valid_to) : ''}${c.first_booking_only ? ' · csak első foglalás' : ''}${c.customer_name ? ' · ' + esc(c.customer_name) : ''}${c.note ? ' · ' + esc(c.note) : ''}</span></span>
    <span class="btn-row"><button class="btn btn-sm" data-hist="${c.id}" data-code="${esc(c.code)}">Előzmények</button><button class="btn btn-sm" data-toggle="${c.id}" data-on="${c.active ? 1 : 0}">${c.active ? 'Kikapcsolás' : 'Bekapcsolás'}</button></span></div>`;
  view.innerHTML = `
    <div class="kpis" style="grid-template-columns:repeat(3,minmax(0,1fr))">
      <div class="kpi accent"><span>1000 Ft-os regisztrációs kód</span><strong>${r.firstVisit.issued}</strong><em>kiadva</em></div>
      <div class="kpi"><span>Beváltva</span><strong>${r.firstVisit.used}</strong></div>
      <div class="kpi"><span>Beváltási arány</span><strong>${r.firstVisit.issued ? Math.round((r.firstVisit.used / r.firstVisit.issued) * 100) : 0}%</strong></div>
    </div>
    <form class="card" data-newcoupon novalidate>
      <h2>Új kupon</h2>
      <div class="grid3">
        <label>Kód<input name="code" placeholder="pl. TAVASZ10" required style="text-transform:uppercase"></label>
        <label>Típus<select name="discountType"><option value="amount">Összeg (Ft)</option><option value="percent">Százalék (%)</option></select></label>
        <label>Érték<input name="value" type="number" min="1" required></label>
        <label>Érvényes ettől<input name="validFrom" type="date"></label>
        <label>Érvényes eddig<input name="validTo" type="date"></label>
        <label>Felhasználási korlát<input name="maxUses" type="number" min="1" placeholder="korlátlan"></label>
      </div>
      <label class="check"><input type="checkbox" name="firstBookingOnly"> Csak a vendég első foglalásához</label>
      <label>Megjegyzés<input name="note"></label>
      <button class="btn btn-gold" type="submit">Kupon létrehozása</button>
    </form>
    <div class="card"><h2>Kuponok</h2>${general.length ? `<div class="rows">${general.map(row).join('')}</div>` : '<p class="empty">Még nincs saját kupon.</p>'}</div>
    <div class="card"><h2>Regisztrációs kódok (1000 Ft, első foglalás)</h2>${fv.length ? `<div class="rows">${fv.map(row).join('')}</div>` : '<p class="empty">Még senki nem regisztrált.</p>'}</div>`;
  view.querySelector('[data-newcoupon]').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = formData(e.target);
    try {
      await post('/coupons', { code: f.code, discountType: f.discountType, value: Number(f.value), validFrom: f.validFrom || null, validTo: f.validTo || null, maxUses: f.maxUses ? Number(f.maxUses) : null, firstBookingOnly: f.firstBookingOnly, note: f.note });
      toast('Kupon létrehozva'); renderCoupons(view);
    } catch (ex) { toast(ex.message, { error: true }); }
  });
  view.onclick = async (e) => {
    const t = e.target.closest('[data-toggle]');
    if (t) { await patch(`/coupons/${t.dataset.toggle}`, { active: t.dataset.on !== '1' }); renderCoupons(view); }
    const h = e.target.closest('[data-hist]');
    if (h) {
      const x = await get(`/coupons/${h.dataset.hist}/redemptions`);
      openSheet(`Felhasználás: ${h.dataset.code}`, x.redemptions.length ? `<div class="rows">${x.redemptions.map((r2) => `<div class="row"><span class="grow"><span class="title">${esc(r2.customer_name)}</span><br><span class="small">${esc(r2.ref)} · ${esc(r2.date)} · ${esc(STATUS[r2.status])}</span></span><span class="small">−${esc(ft(r2.amount))}${r2.reverted_at ? '<br>visszavonva' : ''}</span></div>`).join('')}</div>` : '<p class="empty">Még nem használták fel.</p>');
    }
  };
}

/* ---------------- Beállítások ---------------- */
const DAYS = [['mon', 'Hétfő'], ['tue', 'Kedd'], ['wed', 'Szerda'], ['thu', 'Csütörtök'], ['fri', 'Péntek'], ['sat', 'Szombat'], ['sun', 'Vasárnap']];

export async function renderSettings(view) {
  const [r, off] = await Promise.all([get('/settings'), get('/timeoff')]);
  const s = r.settings;
  const winRow = (day, w = { from: '', to: '' }) => `<div class="win" data-win="${day}"><input type="time" step="300" value="${esc(w.from)}" aria-label="Kezdés"><span>–</span><input type="time" step="300" value="${esc(w.to)}" aria-label="Befejezés"><button type="button" class="icon-btn" data-rmwin aria-label="Sáv törlése"><svg><use href="#i-close"/></svg></button></div>`;
  const pushSupported = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  view.innerHTML = `
    <form class="card" data-schedule novalidate>
      <h2>Heti munkarend</h2>
      <p class="muted">Ezekben a sávokban kínál a weboldal foglalható időpontot. Üres nap = zárva. Egy napra több sáv is megadható (pl. ebédszünet).</p>
      ${DAYS.map(([k, label]) => `<div class="sched-day"><strong>${label}</strong><div class="wins" data-day="${k}">${(s.schedule[k] || []).map((w) => winRow(k, w)).join('')}<button type="button" class="btn btn-sm" data-addwin="${k}" style="align-self:flex-start"><svg><use href="#i-plus"/></svg>Sáv</button></div></div>`).join('')}
      <button class="btn btn-gold" type="submit">Munkarend mentése</button>
    </form>

    <form class="card" data-rules novalidate>
      <h2>Foglalási szabályok</h2>
      <div class="grid3">
        <label>Szünet a kezelések között (perc)<input name="buffer_min" type="number" min="0" max="240" value="${s.buffer_min}"></label>
        <label>Időpontok sűrűsége (perc)<input name="slot_step_min" type="number" min="5" max="240" value="${s.slot_step_min}"></label>
        <label>Legalább ennyivel előre (perc)<input name="lead_time_min" type="number" min="0" max="10080" value="${s.lead_time_min}"></label>
        <label>Ennyi napra előre foglalható<input name="horizon_days" type="number" min="1" max="365" value="${s.horizon_days}"></label>
        <label>Alap időtartam, ha nincs megadva (perc)<input name="default_duration_min" type="number" min="5" max="600" value="${s.default_duration_min}"></label>
        <label>Emlékeztető a kezelés előtt (perc)<input name="reminder_min" type="number" min="5" max="1440" value="${s.reminder_min}"></label>
      </div>
      <label class="check"><input type="checkbox" name="auto_confirm" ${s.auto_confirm ? 'checked' : ''}> Webes foglalások automatikus visszaigazolása</label>
      <button class="btn btn-gold" type="submit">Mentés</button>
    </form>

    <div class="card">
      <h2>Szabadnapok, szabadság</h2>
      <form class="grid3" data-timeoff novalidate>
        <label>Ettől<input type="date" name="dateFrom" required></label>
        <label>Eddig (nem kötelező)<input type="date" name="dateTo"></label>
        <label>Ok<input name="reason" placeholder="pl. szabadság"></label>
        <label>Csak ettől (óra)<input type="time" name="from" step="300"></label>
        <label>Csak eddig (óra)<input type="time" name="to" step="300"></label>
        <button class="btn btn-gold" type="submit" style="align-self:end">Rögzítés</button>
      </form>
      <p class="small">Óra nélkül egész nap zárva. A rögzített időszakban nem foglalható időpont.</p>
      ${off.timeOff.length ? `<div class="rows">${off.timeOff.map((t) => `<div class="row"><span class="grow"><span class="title">${esc(t.date_from)}${t.date_to !== t.date_from ? ' – ' + esc(t.date_to) : ''}</span> ${t.start_min != null ? `<span class="small">${String(Math.floor(t.start_min / 60)).padStart(2, '0')}:${String(t.start_min % 60).padStart(2, '0')}–${String(Math.floor(t.end_min / 60)).padStart(2, '0')}:${String(t.end_min % 60).padStart(2, '0')}</span>` : '<span class="small">egész nap</span>'}<br><span class="small">${esc(t.reason)}</span></span><button class="btn btn-sm btn-danger" data-deloff="${t.id}">Törlés</button></div>`).join('')}</div>` : '<p class="empty">Nincs rögzített szabadnap.</p>'}
    </div>

    <form class="card" data-notify novalidate>
      <h2>Értesítések</h2>
      ${[['new_booking', 'Új foglalás'], ['cancelled', 'Lemondás'], ['changed', 'Módosítás'], ['reminder', 'Közelgő kezelés'], ['new_customer', 'Új regisztráció']].map(([k, v]) => `<label class="check"><input type="checkbox" name="${k}" ${s.notify[k] !== false ? 'checked' : ''}> ${v}</label>`).join('')}
      <button class="btn btn-gold" type="submit">Mentés</button>
      <div class="divider"></div>
      <h3>Push-értesítés ezen az eszközön</h3>
      <p class="muted" data-pushstate>${pushSupported ? 'Ellenőrzés…' : 'Ez a böngésző nem támogatja a push-értesítést. iPhone-on először add hozzá az alkalmazást a Főképernyőhöz (lásd lent), és onnan nyisd meg.'}</p>
      <div class="btn-row">${pushSupported ? '<button type="button" class="btn btn-gold" data-push-on>Értesítések bekapcsolása</button><button type="button" class="btn" data-push-test>Próbaértesítés</button><button type="button" class="btn" data-push-off>Kikapcsolás ezen az eszközön</button>' : ''}</div>
      <p class="small">A Render ingyenes csomagjában a szerver 15 perc tétlenség után elalszik: az új foglalás / lemondás értesítése így is megérkezik (a kérés felébreszti), de a „közelgő kezelés” emlékeztető csak ébren lévő szervernél garantált.</p>
    </form>

    <div class="card">
      <h2>Google Naptár</h2>
      ${r.google.connected ? `<p>Összekapcsolva: <b>${esc(r.google.email || 'Google-fiók')}</b> (${esc(dateTime(r.google.connectedAt))})</p>
        <p class="muted">Az új, módosított és lemondott foglalások bekerülnek a naptárba, a naptárban lévő saját elfoglaltságok pedig nem foglalhatók a weboldalon.</p>
        <button class="btn btn-danger" data-gdisconnect>Kapcsolat bontása</button>`
      : r.google.configured ? '<p class="muted">Kapcsold össze Levente Google Naptárát: a foglalások bekerülnek a naptárba, a naptár saját elfoglaltságai pedig nem lesznek foglalhatók a weboldalon.</p><button class="btn btn-gold" data-gconnect>Összekapcsolás a Google Naptárral</button>'
      : '<p class="muted">Előkészítve, de még nincs bekapcsolva: a szerveren meg kell adni a Google Cloud OAuth-adatokat (<code>GOOGLE_CLIENT_ID</code>, <code>GOOGLE_CLIENT_SECRET</code>, <code>PUBLIC_BASE_URL</code>). Utána itt egy gombnyomással összekapcsolható.</p>'}
    </div>

    <div class="card">
      <h2>Telepítés telefonra</h2>
      <p class="muted"><b>iPhone (Safari):</b> Megosztás gomb → „Hozzáadás a főképernyőhöz” → Hozzáadás. Push-értesítés iOS 16.4-től, a főképernyőről megnyitott alkalmazásban működik.<br>
      <b>Android (Chrome):</b> a ⋮ menüben „Alkalmazás telepítése” vagy „Hozzáadás a kezdőképernyőhöz”.</p>
      <button type="button" class="btn" data-install hidden>Telepítés most</button>
    </div>

    <form class="card" data-password novalidate>
      <h2>Fiók: ${esc(r.admin.name)}</h2>
      <p class="small">${esc(r.admin.email)}</p>
      <div class="grid2"><label>Jelenlegi jelszó<input type="password" name="current" autocomplete="current-password"></label><label>Új jelszó (min. 10 karakter)<input type="password" name="next" autocomplete="new-password"></label></div>
      <div class="btn-row"><button class="btn btn-gold" type="submit">Jelszó módosítása</button><button class="btn" type="button" data-logout>Kijelentkezés</button></div>
    </form>

    <div class="card">
      <h2>Biztonsági mentés és napló</h2>
      <div class="btn-row"><a class="btn" href="/api/admin/export/backup.json" download>Teljes mentés letöltése (JSON)</a><button class="btn" data-audit>Adminisztrátori napló</button></div>
      <p class="small">A mentés tartalmazza a vendégeket, foglalásokat, kuponokat és beállításokat (jelszavak nélkül). Személyes adatokat tartalmaz – biztonságos helyen tárold.</p>
    </div>`;

  // munkarend
  view.querySelectorAll('[data-addwin]').forEach((b) => b.addEventListener('click', () => b.insertAdjacentHTML('beforebegin', winRow(b.dataset.addwin, { from: '09:00', to: '17:00' }))));
  view.onclick = async (e) => {
    const rm = e.target.closest('[data-rmwin]');
    if (rm) rm.closest('.win').remove();
    const delOff = e.target.closest('[data-deloff]');
    if (delOff) { await del(`/timeoff/${delOff.dataset.deloff}`); toast('Törölve'); renderSettings(view); }
  };
  view.querySelector('[data-schedule]').addEventListener('submit', async (e) => {
    e.preventDefault();
    const schedule = {};
    for (const [k] of DAYS) schedule[k] = [...view.querySelectorAll(`.win[data-win="${k}"]`)].map((w) => { const [a, b] = w.querySelectorAll('input'); return { from: a.value, to: b.value }; }).filter((w) => w.from && w.to);
    try { await put('/settings', { schedule }); toast('Munkarend mentve'); } catch (ex) { toast(ex.message, { error: true }); }
  });
  view.querySelector('[data-rules]').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = formData(e.target);
    const body = { auto_confirm: f.auto_confirm };
    for (const k of ['buffer_min', 'slot_step_min', 'lead_time_min', 'horizon_days', 'default_duration_min', 'reminder_min']) body[k] = Number(f[k]);
    try { await put('/settings', body); toast('Mentve'); } catch (ex) { toast(ex.message, { error: true }); }
  });
  view.querySelector('[data-timeoff]').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = formData(e.target);
    try {
      const x = await post('/timeoff', { dateFrom: f.dateFrom, dateTo: f.dateTo || null, reason: f.reason, from: f.from || null, to: f.to || null });
      toast(x.conflictingBookings ? `Rögzítve – figyelem: ${x.conflictingBookings} meglévő foglalás esik erre az időszakra!` : 'Szabadság rögzítve', { ms: 6000 });
      renderSettings(view);
    } catch (ex) { toast(ex.message, { error: true }); }
  });
  view.querySelector('[data-notify]').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = formData(e.target);
    try { await put('/settings', { notify: f }); toast('Mentve'); } catch (ex) { toast(ex.message, { error: true }); }
  });
  view.querySelector('[data-password]').addEventListener('submit', async (e) => {
    e.preventDefault();
    try { await post('/password', formData(e.target)); toast('Jelszó módosítva'); e.target.reset(); } catch (ex) { toast(ex.message, { error: true }); }
  });
  view.querySelector('[data-logout]').addEventListener('click', () => window.dispatchEvent(new Event('lm:logout')));
  view.querySelector('[data-audit]').addEventListener('click', async () => {
    const a = await get('/audit');
    openSheet('Adminisztrátori napló', `<div class="rows">${a.entries.map((x) => `<div class="row"><span class="grow"><span class="title">${esc(x.action)}</span> <span class="small">${esc(x.entity)} ${esc(x.entity_id)}</span><br><span class="small">${esc(x.actor)} · ${esc(x.ip)}</span></span><span class="small">${esc(dateTime(x.created_at))}</span></div>`).join('')}</div>`);
  });
  view.querySelector('[data-gconnect]')?.addEventListener('click', async () => { try { const x = await post('/google/connect'); location.href = x.url; } catch (ex) { toast(ex.message, { error: true }); } });
  view.querySelector('[data-gdisconnect]')?.addEventListener('click', async () => { if (await confirmSheet('Google Naptár', 'Bontod a kapcsolatot?', 'Bontás')) { await post('/google/disconnect'); renderSettings(view); } });
  const inst = view.querySelector('[data-install]');
  if (window.__lmInstall) { inst.hidden = false; inst.addEventListener('click', async () => { window.__lmInstall.prompt(); window.__lmInstall = null; inst.hidden = true; }); }

  if (pushSupported) {
    const { pushStatus, enablePush, disablePush } = await import('./push-client.js');
    const st = view.querySelector('[data-pushstate]');
    const refresh = async () => { st.textContent = await pushStatus(); };
    refresh();
    view.querySelector('[data-push-on]').addEventListener('click', async () => { try { await enablePush(); toast('Értesítések bekapcsolva'); } catch (ex) { toast(ex.message, { error: true, ms: 6000 }); } refresh(); });
    view.querySelector('[data-push-off]').addEventListener('click', async () => { await disablePush(); toast('Kikapcsolva ezen az eszközön'); refresh(); });
    view.querySelector('[data-push-test]').addEventListener('click', async () => { const x = await post('/push/test'); toast(x.sent ? `Próbaértesítés elküldve (${x.sent} eszköz)` : 'Nincs feliratkozott eszköz – előbb kapcsold be.'); });
  }
}

/* ---------------- Több (mobil menü) ---------------- */
export function renderMore(view) {
  view.innerHTML = `<div class="more-grid">
    <a href="#szolgaltatasok"><svg><use href="#i-spa"/></svg>Szolgáltatások</a>
    <a href="#statisztika"><svg><use href="#i-chart"/></svg>Bevételek és statisztika</a>
    <a href="#kuponok"><svg><use href="#i-tag"/></svg>Kuponok</a>
    <a href="#beallitasok"><svg><use href="#i-cog"/></svg>Beállítások</a>
    <a href="/" target="_blank" rel="noopener"><svg><use href="#i-home"/></svg>Weboldal megnyitása</a>
    <a href="#" data-logout><svg><use href="#i-close"/></svg>Kijelentkezés</a>
  </div>`;
  view.querySelector('[data-logout]').addEventListener('click', (e) => { e.preventDefault(); window.dispatchEvent(new Event('lm:logout')); });
}
