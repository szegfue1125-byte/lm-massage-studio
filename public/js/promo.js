// Első látogatásos kedvezményes popup + regisztráció + kódkártya
import { store } from './store.js';
import { register, getAccount } from './api.js';
import { toast } from './ui.js';

const SEEN_KEY = 'promoSeen';
const DELAY_MS = 1500;

let backdrop, modal, lastFocus;

function showView(name) {
  modal.querySelectorAll('.view').forEach((v) => { v.hidden = v.dataset.view !== name; });
  if (name === 'success') fillCode();
  const first = modal.querySelector(`.view[data-view="${name}"] input, .view[data-view="${name}"] button`);
  (name === 'register' && first ? first : modal).focus({ preventScroll: true });
  modal.scrollIntoView?.({ block: 'start' });
  backdrop.scrollTop = 0;
}

function fillCode() {
  const acc = getAccount();
  modal.querySelector('#my-code').textContent = acc?.code || '';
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
  const code = getAccount()?.code;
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

export function initPromo() {
  backdrop = document.getElementById('promo');
  modal = backdrop.querySelector('.modal');

  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) closeModal();
    const go = e.target.closest('[data-goto]');
    if (go) showView(go.dataset.goto);
    if (e.target.closest('[data-close]')) closeModal();
  });
  backdrop.addEventListener('keydown', trapFocus);
  modal.querySelector('#copy-code').addEventListener('click', copyCode);

  const form = document.getElementById('reg-form');
  const err = document.getElementById('reg-error');
  form.addEventListener('input', (e) => { e.target.removeAttribute?.('aria-invalid'); err.hidden = true; });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const msg = validateReg(form);
    err.hidden = !msg; err.textContent = msg || '';
    if (msg) return;
    const data = Object.fromEntries(new FormData(form));
    const { existed } = await register(data);
    form.reset();
    showView('success');
    document.dispatchEvent(new CustomEvent('lm:account'));
    if (existed) toast('Ezzel az e-mail-címmel már regisztráltál – itt a korábbi kódod.');
  });

  // Megnyitók: felső sáv, menü
  document.querySelectorAll('[data-open-promo], [data-open-account]').forEach((b) =>
    b.addEventListener('click', () => openModal(getAccount() ? 'success' : 'promo')));

  // Első látogatás: automatikus megjelenés, csak egyszer
  if (!store.get(SEEN_KEY, false) && !getAccount()) {
    setTimeout(() => { if (!store.get(SEEN_KEY, false)) openModal('promo'); }, DELAY_MS);
  }
}
