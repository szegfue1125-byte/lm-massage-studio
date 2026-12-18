// Foglalás megtekintése / szerkesztése / új foglalás rögzítése (lap).
import { get, post, patch, del } from './api.js';
import { esc, ft, huDate, openSheet, confirmSheet, toast, formData, STATUS, statusPill, todayLocal, dateTime } from './ui.js';
import { state, refreshCurrent } from './state.js';

const serviceOptions = (selected) => state.services.map((s) => `<option value="${esc(s.id)}" ${s.id === selected ? 'selected' : ''}>${esc(s.name)}${s.active ? '' : ' (inaktív)'}</option>`).join('');

async function loadSlots(root, { serviceId, date, exclude }) {
  const box = root.querySelector('[data-slots]');
  if (!box) return;
  if (!serviceId || !date) { box.innerHTML = ''; return; }
  box.innerHTML = '<span class="small">Szabad időpontok betöltése…</span>';
  try {
    const r = await get(`/slots?service=${encodeURIComponent(serviceId)}&date=${date}${exclude ? `&exclude=${exclude}` : ''}`);
    const free = r.slots.filter((s) => s.free);
    box.innerHTML = free.length
      ? `<span class="small">Szabad a munkarendben:</span><div class="btn-row">${free.map((s) => `<button type="button" class="btn btn-sm" data-pick="${esc(s.time)}">${esc(s.time)}</button>`).join('')}</div>`
      : '<span class="small">Erre a napra a munkarend szerint nincs szabad időpont – munkarenden kívüli időpontot kézzel megadhatsz.</span>';
  } catch (e) {
    box.innerHTML = `<span class="small">${esc(e.message)}</span>`;
  }
}

export function openNewBooking(prefill = {}) {
  const today = todayLocal().date;
  const svc = prefill.serviceId || state.services.find((s) => s.active)?.id || '';
  const html = `
  <form class="stack" id="nb-form" novalidate>
    <div class="grid2">
      <label>Kezelés<select name="serviceId">${serviceOptions(svc)}</select></label>
      <label>Állapot<select name="status"><option value="confirmed">Visszaigazolt</option><option value="new">Új</option></select></label>
      <label>Dátum<input type="date" name="date" value="${esc(prefill.date || today)}" required></label>
      <label>Időpont<input type="time" name="time" step="300" value="${esc(prefill.time || '')}" required></label>
    </div>
    <div data-slots></div>
    <div class="grid2">
      <label>Időtartam (perc)<input type="number" name="durationMin" min="5" max="600" inputmode="numeric" placeholder="a kezelés szerint"></label>
      <label>Ár (Ft)<input type="number" name="price" min="0" inputmode="numeric" placeholder="a kezelés szerint"></label>
    </div>
    <div class="divider"></div>
    <label>Vendég keresése (név vagy telefon)<input name="lookup" autocomplete="off" placeholder="Kezdd el gépelni…"></label>
    <div data-matches class="rows"></div>
    <div class="grid2">
      <label>Vendég neve<input name="name" autocomplete="off" required></label>
      <label>Telefonszám<input name="phone" type="tel" autocomplete="off"></label>
    </div>
    <label>E-mail-cím (nem kötelező)<input name="email" type="email" autocomplete="off"></label>
    <label>Vendég megjegyzése<textarea name="customerNote" rows="2"></textarea></label>
    <label>Admin megjegyzés<textarea name="adminNote" rows="2"></textarea></label>
    <p class="form-error" hidden></p>
    <button class="btn btn-gold btn-block" type="submit">Foglalás rögzítése</button>
  </form>`;
  openSheet('Új foglalás', html, (root, close) => {
    const form = root.querySelector('form');
    const err = form.querySelector('.form-error');
    const reload = () => loadSlots(root, { serviceId: form.serviceId.value, date: form.date.value });
    form.serviceId.addEventListener('change', reload);
    form.date.addEventListener('change', reload);
    root.addEventListener('click', (e) => {
      const pick = e.target.closest('[data-pick]');
      if (pick) form.time.value = pick.dataset.pick;
      const m = e.target.closest('[data-cust]');
      if (m) {
        const c = state.lastMatches[Number(m.dataset.cust)];
        form.name.value = c.name; form.phone.value = c.phone || ''; form.email.value = c.email || '';
        root.querySelector('[data-matches]').innerHTML = `<p class="small">Kiválasztva: ${esc(c.name)}</p>`;
      }
    });
    let t;
    form.lookup.addEventListener('input', () => {
      clearTimeout(t);
      t = setTimeout(async () => {
        const q = form.lookup.value.trim();
        const box = root.querySelector('[data-matches]');
        if (q.length < 2) { box.innerHTML = ''; return; }
        const r = await get(`/customers?q=${encodeURIComponent(q)}`);
        state.lastMatches = r.customers.slice(0, 6);
        box.innerHTML = state.lastMatches.map((c, i) => `<div class="row clickable" data-cust="${i}"><span class="grow"><span class="title">${esc(c.name)}</span><br><span class="small">${esc(c.phone)} ${esc(c.email)}</span></span><span class="small">${c.visits} látogatás</span></div>`).join('') || '<p class="small">Nincs találat – új vendégként rögzítjük.</p>';
      }, 250);
    });
    reload();
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = formData(form);
      err.hidden = true;
      try {
        const r = await post('/bookings', {
          serviceId: f.serviceId, date: f.date, time: f.time, status: f.status,
          durationMin: f.durationMin ? Number(f.durationMin) : undefined,
          price: f.price === '' ? undefined : Number(f.price),
          customer: { name: f.name, phone: f.phone, email: f.email },
          customerNote: f.customerNote, adminNote: f.adminNote
        });
        close();
        toast(`Foglalás rögzítve: ${r.booking.customer.name}, ${r.booking.time}`);
        refreshCurrent();
      } catch (ex) {
        err.textContent = ex.message; err.hidden = false;
      }
    });
  });
}

export async function openBooking(id) {
  let b;
  try { b = (await get(`/bookings/${id}`)).booking; } catch (e) { return toast(e.message, { error: true }); }
  const tel = b.customer.phone ? `<a class="btn btn-sm" href="tel:${esc(b.customer.phone.replace(/\s/g, ''))}"><svg><use href="#i-phone"/></svg>Hívás</a>` : '';
  const mail = b.customer.email ? `<a class="btn btn-sm" href="mailto:${esc(b.customer.email)}"><svg><use href="#i-mail"/></svg>E-mail</a>` : '';
  const html = `
  <div class="card-head">${statusPill(b.status)} ${b.paid ? '<span class="pill paid">Fizetve</span>' : ''} <span class="small">${esc(b.ref)} · ${b.source === 'web' ? 'weboldalról' : 'kézzel rögzítve'} · ${esc(dateTime(b.createdAt))}</span></div>
  <dl class="detail">
    <dt>Vendég</dt><dd><a href="#" data-customer="${b.customer.id}">${esc(b.customer.name)}</a>${b.customer.registered ? ' <span class="small">(regisztrált)</span>' : ''}</dd>
    <dt>Telefon</dt><dd>${esc(b.customer.phone || '—')}</dd>
    <dt>E-mail</dt><dd>${esc(b.customer.email || '—')}</dd>
    <dt>Kezelés</dt><dd>${esc(b.service)} · ${b.durationMin} perc</dd>
    <dt>Időpont</dt><dd>${esc(huDate(b.date))}, ${esc(b.time)}–${esc(b.end)}</dd>
    <dt>Ár</dt><dd>${esc(ft(b.price))}${b.discount ? ` − ${esc(ft(b.discount))} kedvezmény = <b>${esc(ft(b.finalPrice))}</b>` : ''}</dd>
    <dt>Kupon</dt><dd>${esc(b.coupon || '—')}</dd>
    <dt>Vendég megj.</dt><dd>${esc(b.customerNote || '—')}</dd>
    ${b.cancelReason ? `<dt>Lemondás oka</dt><dd>${esc(b.cancelReason)}</dd>` : ''}
  </dl>
  <div class="contact-row">${tel}${mail}</div>
  <div class="divider"></div>
  <div class="btn-row">
    ${b.status === 'new' ? '<button class="btn btn-gold btn-sm" data-act="confirm">Visszaigazolás</button>' : ''}
    ${['new', 'confirmed'].includes(b.status) ? '<button class="btn btn-ok btn-sm" data-act="done-paid">Teljesítve + fizetve</button><button class="btn btn-sm" data-act="done">Teljesítve (nincs fizetve)</button><button class="btn btn-sm" data-act="noshow">Nem jelent meg</button><button class="btn btn-danger btn-sm" data-act="cancel">Lemondás</button>' : ''}
    ${b.status === 'completed' && !b.paid ? '<button class="btn btn-ok btn-sm" data-act="paid">Fizetve</button>' : ''}
    ${['cancelled', 'no_show'].includes(b.status) ? '<button class="btn btn-sm" data-act="restore">Visszaállítás</button>' : ''}
  </div>
  <div class="divider"></div>
  <form class="stack" id="eb-form" novalidate>
    <h3>Módosítás</h3>
    <div class="grid2">
      <label>Kezelés<select name="serviceId">${serviceOptions(b.serviceId)}</select></label>
      <label>Állapot<select name="status">${Object.entries(STATUS).map(([k, v]) => `<option value="${k}" ${k === b.status ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
      <label>Dátum<input type="date" name="date" value="${esc(b.date)}"></label>
      <label>Időpont<input type="time" name="time" step="300" value="${esc(b.time)}"></label>
      <label>Időtartam (perc)<input type="number" name="durationMin" value="${b.durationMin}" min="5" max="600"></label>
      <label>Ár (Ft)<input type="number" name="price" value="${b.price ?? ''}" min="0"></label>
    </div>
    <div data-slots></div>
    <label class="check"><input type="checkbox" name="paid" ${b.paid ? 'checked' : ''}> Fizetve</label>
    <label>Admin megjegyzés<textarea name="adminNote" rows="3">${esc(b.adminNote)}</textarea></label>
    <p class="form-error" hidden></p>
    <div class="btn-row"><button class="btn btn-gold" type="submit">Mentés</button><button class="btn btn-danger" type="button" data-act="delete">Törlés</button></div>
  </form>`;
  openSheet('Foglalás', html, (root, close) => {
    const form = root.querySelector('form');
    const err = form.querySelector('.form-error');
    const doPatch = async (body, msg) => {
      try {
        await patch(`/bookings/${b.id}`, body);
        toast(msg);
        close();
        refreshCurrent();
      } catch (e) { toast(e.message, { error: true }); }
    };
    const reload = () => loadSlots(root, { serviceId: form.serviceId.value, date: form.date.value, exclude: b.id });
    form.date.addEventListener('change', reload);
    form.serviceId.addEventListener('change', reload);
    root.addEventListener('click', async (e) => {
      const pick = e.target.closest('[data-pick]');
      if (pick) form.time.value = pick.dataset.pick;
      const cust = e.target.closest('[data-customer]');
      if (cust) { e.preventDefault(); close(); const { openCustomer } = await import('./views.js'); openCustomer(Number(cust.dataset.customer)); }
      const act = e.target.closest('[data-act]')?.dataset.act;
      if (!act) return;
      if (act === 'confirm') doPatch({ status: 'confirmed' }, 'Visszaigazolva');
      if (act === 'done-paid') doPatch({ status: 'completed', paid: true }, 'Teljesítve és fizetve');
      if (act === 'done') doPatch({ status: 'completed' }, 'Teljesítve');
      if (act === 'paid') doPatch({ paid: true }, 'Fizetve');
      if (act === 'noshow') doPatch({ status: 'no_show' }, 'Nem jelent meg – rögzítve');
      if (act === 'restore') doPatch({ status: 'confirmed' }, 'Visszaállítva');
      if (act === 'cancel' && await confirmSheet('Lemondás', `Biztosan lemondod ${b.customer.name} foglalását? Az időpont felszabadul.`, 'Lemondás')) doPatch({ status: 'cancelled' }, 'Lemondva');
      if (act === 'delete' && await confirmSheet('Végleges törlés', 'A foglalás véglegesen törlődik (a bevételi statisztikából is). Lemondáshoz inkább a „Lemondás” gombot használd.', 'Törlés')) {
        try { await del(`/bookings/${b.id}`); toast('Törölve'); refreshCurrent(); } catch (ex) { toast(ex.message, { error: true }); }
      }
    });
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = formData(form);
      err.hidden = true;
      try {
        await patch(`/bookings/${b.id}`, {
          serviceId: f.serviceId, status: f.status, date: f.date, time: f.time,
          durationMin: Number(f.durationMin), price: f.price === '' ? null : Number(f.price), paid: f.paid, adminNote: f.adminNote
        });
        toast('Mentve');
        close();
        refreshCurrent();
      } catch (ex) { err.textContent = ex.message; err.hidden = false; }
    });
  });
}
