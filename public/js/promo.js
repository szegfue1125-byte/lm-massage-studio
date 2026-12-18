// Első látogatásos kedvezményes popup + regisztráció + belépés + kódkártya (valódi fiókokkal).
import { store } from './store.js';
import { register, login, logout, getAccount, cachedAccount } from './api.js';
import { toast } from './ui.js';

const SEEN_KEY = 'promoSeen';
const DELAY_MS = 1500;
let backdrop, modal, lastFocus;

function showView(name) {
  modal.querySelectorAll('.view').forEach((v) => { v.hidden = v.dataset.view !== name; });
  if (name === 'success') fillCode();
  const first = modal.querySelector(`.view[data-view="${name}"] input`);
  (['register', 'login'].includes(name) && first ? first : modal).focus({ preventScroll: true });
  backdrop.scrollTop = 0;
}

function fillCode() {
  const acc = cachedAccount();
  modal.querySelector('#my-code').textContent = acc?.code || '—';
  const st = modal.querySelector('#code-state');
  st.textContent = !acc ? '' : acc.codeUsed ? 'Ezt a kódot már beváltottad.' : acc.hasBookings ? 'Megjegyzés: a kód csak az első foglalásnál váltható be.' : `Belépve: ${acc.email}`;
}

export function openModal(view = 'promo') {
  if (!backdrop.hidden) return showView(view);
  lastFocus = document.activeElement;
  store.set(SEEN_KEY, true);
  backdrop.hidden = false;
  document.body.classList.add('modal-open');
  showView(view);
}

export function closeModal() {
  if (backdrop.hidden) return;
  store.set(SEEN_KEY, true);
  backdrop.hidden = true;
  document.body.classList.remove('modal-open');
  if (lastFocus && document.contains(lastFocus)) lastFocus.focus({ preventScroll: true });
}

function trapFocus(e) {
  if (e.key === 'Escape') return closeModal();
  if (e.key !== 'Tab') return;
  const items = [...modal.querySelectorAll('button, a[href], input, textarea')].filter((el) => !el.closest('[hidden]') && !el.disabled);
  if (!items.length) return;
  const first = items[0], last = items[items.length - 1];
  if (e.shiftKey && (document.activeElement === first || document.activeElement === modal)) { e.preventDefault(); last.focus(); }
  else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
}

function validateReg(form) {
  const f = Object.fromEntries(new FormData(form));
  const fields = form.elements;
  [...fields].forEach((el) => el.removeAttribute?.('aria-invalid'));
  const fail = (name, msg) => { fields[name]?.setAttribute('aria-invalid', 'true'); fields[name]?.focus(); return msg; };
  if ((f.name || '').trim().length < 3) return fail('name', 'Kérjük, add meg a teljes neved.');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test((f.email || '').trim())) return fail('email', 'Kérjük, érvényes e-mail-címet adj meg.');
  if ((f.phone || '').replace(/\D/g, '').length < 9) return fail('phone', 'Kérjük, add meg a telefonszámod.');
  if ((f.password || '').length < 8) return fail('password', 'A jelszó legalább 8 karakter legyen.');
  if (!f.consent) return fail('consent', 'A regisztrációhoz fogadd el az adatkezelési tájékoztatót.');
  return null;
}

async function copyCode() {
  const code = cachedAccount()?.code;
  if (!code) return;
  const btn = modal.querySelector('#copy-code');
  try {
    await navigator.clipboard.writeText(code);
  } catch {
    const ta = Object.assign(document.createElement('textarea'), { value: code });
    ta.style.cssText = 'position:fixed;opacity:0';
    document.body.appendChild(ta); ta.select();
    try { document.execCommand('copy'); } catch { /* kézi másolás */ }
    ta.remove();
  }
  btn.textContent = 'Kimásolva ✓';
  setTimeout(() => { btn.textContent = 'Kód másolása'; }, 2200);
}

function bindForm(form, errEl, action) {
  form.addEventListener('input', (e) => { e.target.removeAttribute?.('aria-invalid'); errEl.hidden = true; });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = form.querySelector('button[type="submit"]');
    btn.disabled = true;
    try {
      await action();
      form.reset();
      showView('success');
      document.dispatchEvent(new CustomEvent('lm:account'));
    } catch (ex) {
      errEl.textContent = ex.message;
      errEl.hidden = false;
    } finally {
      btn.disabled = false;
    }
  });
}

export async function initPromo() {
  backdrop = document.getElementById('promo');
  modal = backdrop.querySelector('.modal');

  backdrop.addEventListener('click', async (e) => {
    if (e.target === backdrop) closeModal();
    const go = e.target.closest('[data-goto]');
    if (go) showView(go.dataset.goto);
    if (e.target.closest('[data-close]')) closeModal();
    if (e.target.closest('[data-logout]')) {
      await logout().catch(() => {});
      closeModal();
      toast('Kijelentkeztél.');
      document.dispatchEvent(new CustomEvent('lm:account'));
    }
  });
  backdrop.addEventListener('keydown', trapFocus);
  modal.querySelector('#copy-code').addEventListener('click', copyCode);

  const reg = document.getElementById('reg-form');
  const regErr = document.getElementById('reg-error');
  bindForm(reg, regErr, async () => {
    const msg = validateReg(reg);
    if (msg) throw new Error(msg);
    const data = Object.fromEntries(new FormData(reg));
    await register({ ...data, consent: Boolean(data.consent) });
  });
  const lf = document.getElementById('login-form');
  bindForm(lf, document.getElementById('login-error'), async () => {
    const data = Object.fromEntries(new FormData(lf));
    await login(data.email, data.password);
  });

  document.querySelectorAll('[data-open-promo], [data-open-account]').forEach((b) =>
    b.addEventListener('click', () => openModal(cachedAccount() ? 'success' : 'promo')));
  document.addEventListener('click', (e) => { if (e.target.closest('[data-open-login]')) openModal(cachedAccount() ? 'success' : 'login'); });

  const acc = await getAccount();
  if (acc) document.dispatchEvent(new CustomEvent('lm:account'));
  // Első látogatás: automatikus megjelenés, csak egyszer, és csak ha nincs belépve
  if (!store.get(SEEN_KEY, false) && !acc) {
    setTimeout(() => { if (!store.get(SEEN_KEY, false) && !cachedAccount()) openModal('promo'); }, DELAY_MS);
  }
}
