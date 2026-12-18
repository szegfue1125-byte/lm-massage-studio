// Adatréteg. A weboldal minden "üzleti" művelete ezen a modulon keresztül megy.
//
// MOST (DEMO_MODE = true): a műveletek a böngészőben szimuláltak, semmi nem kerül szerverre.
// KÉSŐBB: a DEMO_MODE-ot false-ra állítva a lenti függvények a szerver /api/... végpontjait
// hívják (lásd server/api.js) – a weboldal többi részéhez nem kell hozzányúlni.
//
// FONTOS: a kedvezménykód egyszeri felhasználását és az "első foglalás" szabályt éles
// működésben KIZÁRÓLAG a szerver ellenőrizheti, mert a böngészőben futó kód megkerülhető.

import { store } from './store.js';

export const DEMO_MODE = true;

// Prototípushoz kipróbálható kódok
const DEMO_CODES = {
  'LM-DEMO-1000': 'valid',
  'LM-USED-0001': 'used',
  'LM-VOLT-0002': 'not-first'
};

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // félreolvasható karakterek nélkül

function generateCode() {
  const bytes = new Uint8Array(8);
  if (globalThis.crypto?.getRandomValues) crypto.getRandomValues(bytes);
  else for (let i = 0; i < 8; i++) bytes[i] = Math.floor(Math.random() * 256);
  const s = Array.from(bytes, (b) => ALPHABET[b % ALPHABET.length]).join('');
  return `LM-${s.slice(0, 4)}-${s.slice(4)}`;
}

async function call(method, path, body) {
  const res = await fetch(path, {
    method,
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: body ? JSON.stringify(body) : undefined
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.message || 'Hiba történt'), { data });
  return data;
}

export const normalizeCode = (c) => String(c || '').trim().toUpperCase().replace(/\s+/g, '');

/** Bejelentkezett (demóban: ebben a böngészőben regisztrált) vendég */
export function getAccount() {
  return store.get('account');
}

/** Regisztráció – visszaadja a vendég egyedi kedvezménykódját */
export async function register({ name, email, phone, password }) {
  if (!DEMO_MODE) return call('POST', '/api/auth/register', { name, email, phone, password });
  const existing = getAccount();
  if (existing && existing.email === email.toLowerCase()) return { account: existing, existed: true };
  const account = {
    name: name.trim(),
    email: email.trim().toLowerCase(),
    phone: phone.trim(),
    code: generateCode(),
    codeUsed: false,
    createdAt: new Date().toISOString()
  };
  // A jelszót demóban szándékosan NEM tároljuk.
  store.set('account', account);
  return { account, existed: false };
}

/** Kedvezménykód ellenőrzése. Eredmény: { ok, reason, amount } */
export async function validateCode(rawCode) {
  const code = normalizeCode(rawCode);
  if (!code) return { ok: false, reason: 'empty' };
  if (!DEMO_MODE) return call('POST', '/api/discount/validate', { code });

  const used = store.get('usedCodes', []);
  if (used.includes(code)) return { ok: false, reason: 'used' };
  const demo = DEMO_CODES[code];
  if (demo === 'valid') return { ok: true, code, amount: 1000 };
  if (demo) return { ok: false, reason: demo };
  const acc = getAccount();
  if (acc && acc.code === code) {
    if (acc.codeUsed) return { ok: false, reason: 'used' };
    if (store.get('bookingsCount', 0) > 0) return { ok: false, reason: 'not-first' };
    return { ok: true, code, amount: 1000 };
  }
  return { ok: false, reason: 'invalid' };
}

/** Szabad időpontok egy adott napra (demóban determinisztikus mintaadat) */
export async function getAvailability(date) {
  if (!DEMO_MODE) return call('GET', `/api/availability?date=${toISODate(date)}`);
  const base = ['09:00', '10:30', '12:00', '13:30', '15:00', '16:30', '18:00', '19:30'];
  const d = date.getDate() + date.getMonth() * 31;
  const dow = date.getDay();
  const list = dow === 6 ? base.slice(0, 5) : base;
  return list.map((t, i) => ({ time: t, free: !((d * 3 + i * 5) % 7 === 0 || (d + i) % 5 === 0) }));
}

/** Zárt nap-e (demó: vasárnap + néhány mintaként foglalt nap) */
export function isClosedDay(date) {
  if (date.getDay() === 0) return true;
  const d = date.getDate() + date.getMonth() * 31;
  return d % 9 === 4;
}

/** Foglalás elküldése */
export async function createBooking(booking) {
  if (!DEMO_MODE) return call('POST', '/api/bookings', booking);
  // Demó: a kód felhasználtnak jelölése, hogy az egyszeri beváltás kipróbálható legyen.
  if (booking.discountCode) {
    const code = normalizeCode(booking.discountCode);
    const used = store.get('usedCodes', []);
    if (!used.includes(code)) store.set('usedCodes', [...used, code]);
    const acc = getAccount();
    if (acc && acc.code === code) store.set('account', { ...acc, codeUsed: true });
  }
  store.set('bookingsCount', store.get('bookingsCount', 0) + 1);
  return { ok: true, demo: true };
}

export function toISODate(d) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
