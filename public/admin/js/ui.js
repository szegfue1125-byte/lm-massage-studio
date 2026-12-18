// UI-segédek: biztonságos HTML-építés, formázás, lap (sheet), értesítő sáv.
export const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export const ft = (n) => (n == null ? '—' : new Intl.NumberFormat('hu-HU').format(n) + ' Ft');
export const huDate = (d, opts = { month: 'long', day: 'numeric', weekday: 'long' }) => new Date(d + 'T12:00:00Z').toLocaleDateString('hu-HU', { timeZone: 'UTC', ...opts });
export const shortDate = (d) => new Date(d + 'T12:00:00Z').toLocaleDateString('hu-HU', { timeZone: 'UTC', month: 'short', day: 'numeric' });
export const dateTime = (iso) => (iso ? new Date(iso).toLocaleString('hu-HU', { timeZone: 'Europe/Budapest', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '');

export function todayLocal() {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Budapest', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(new Date()).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, minutes: (Number(p.hour) % 24) * 60 + Number(p.minute) };
}
export function addDays(d, n) {
  const x = new Date(d + 'T12:00:00Z');
  x.setUTCDate(x.getUTCDate() + n);
  return x.toISOString().slice(0, 10);
}
export const weekday = (d) => (new Date(d + 'T12:00:00Z').getUTCDay() + 6) % 7;
export const toMin = (t) => { const [h, m] = String(t).split(':').map(Number); return h * 60 + m; };
export const hhmm = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

export const STATUS = { new: 'Új', confirmed: 'Visszaigazolt', completed: 'Teljesített', cancelled: 'Lemondott', no_show: 'Nem jelent meg' };
export const statusPill = (s) => `<span class="pill ${esc(s)}">${esc(STATUS[s] || s)}</span>`;

let toastTimer;
export function toast(text, { error = false, ms = 3200 } = {}) {
  const el = document.getElementById('toast');
  el.textContent = text;
  el.classList.toggle('err', error);
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, ms);
}

// Lap (sheet) megnyitása. A tartalom HTML-sztring; a bind(root) köti az eseményeket.
export function openSheet(title, html, bind, onClose) {
  const root = document.getElementById('sheet-root');
  const last = document.activeElement;
  const wrap = document.createElement('div');
  wrap.className = 'sheet-backdrop';
  wrap.innerHTML = `<div class="sheet" role="dialog" aria-modal="true" aria-label="${esc(title)}" tabindex="-1">
    <div class="sheet-head"><h2>${esc(title)}</h2><button type="button" class="icon-btn" data-close aria-label="Bezárás"><svg><use href="#i-close"/></svg></button></div>
    <div class="sheet-body stack">${html}</div></div>`;
  const close = () => {
    if (!wrap.isConnected) return;
    wrap.remove();
    document.removeEventListener('keydown', onKey);
    onClose?.();
    if (last && document.contains(last)) last.focus({ preventScroll: true });
  };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  wrap.addEventListener('click', (e) => { if (e.target === wrap || e.target.closest('[data-close]')) close(); });
  document.addEventListener('keydown', onKey);
  root.appendChild(wrap);
  wrap.querySelector('.sheet').focus();
  bind?.(wrap.querySelector('.sheet-body'), close);
  return close;
}

export function confirmSheet(title, text, okLabel = 'Igen') {
  return new Promise((resolve) => {
    let ok = false;
    openSheet(title, `<p>${esc(text)}</p><div class="btn-row"><button class="btn btn-gold" data-ok>${esc(okLabel)}</button><button class="btn" data-close>Mégse</button></div>`,
      (root, close) => root.querySelector('[data-ok]').addEventListener('click', () => { ok = true; close(); }),
      () => resolve(ok));
  });
}

export function formData(form) {
  const out = {};
  for (const el of form.elements) {
    if (!el.name) continue;
    out[el.name] = el.type === 'checkbox' ? el.checked : el.value;
  }
  return out;
}

export function bookingItem(b, { showDate = false } = {}) {
  return `<button type="button" class="bitem st-${esc(b.status)}" data-booking="${b.id}">
    <span class="t">${esc(b.time)}${showDate ? `<small>${esc(shortDate(b.date))}</small>` : `<small>${esc(b.durationMin)} perc</small>`}</span>
    <span><span class="who">${esc(b.customer.name)}</span><br><span class="what">${esc(b.service)}${b.coupon ? ' · kupon' : ''}</span></span>
    <span class="price">${statusPill(b.status)}<br><span class="small">${b.finalPrice != null ? esc(ft(b.finalPrice)) : 'ár nincs megadva'}</span></span>
  </button>`;
}
