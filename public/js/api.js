// Adatréteg: a weboldal minden művelete a szerver /api végpontjain keresztül megy.
// Az üzleti szabályokat (szabad időpontok, dupla foglalás tiltása, kuponok egyszeri beváltása)
// kizárólag a szerver ellenőrzi.

export class ApiError extends Error {
  constructor(status, message, code, data) { super(message); this.status = status; this.code = code; this.data = data; }
}

async function call(method, path, body) {
  let res;
  try {
    res = await fetch(path, {
      method,
      credentials: 'same-origin',
      headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(method !== 'GET' ? { 'X-LM-Request': '1' } : {}) },
      body: body ? JSON.stringify(body) : undefined
    });
  } catch {
    throw new ApiError(0, 'Nem sikerült kapcsolódni a szerverhez. Ellenőrizd az internetkapcsolatot, és próbáld újra.');
  }
  let data = {};
  try { data = await res.json(); } catch { /* nem JSON */ }
  if (!res.ok) throw new ApiError(res.status, data.message || `Hiba történt (${res.status})`, data.code, data);
  return data;
}

export const normalizeCode = (c) => String(c || '').trim().toUpperCase().replace(/\s+/g, '');

let accountCache;
export function cachedAccount() { return accountCache || null; }

export const getConfig = () => call('GET', '/api/config');
export const getServices = async () => (await call('GET', '/api/services')).services;
export async function getAccount() {
  try { accountCache = (await call('GET', '/api/auth/me')).account; } catch { accountCache = null; }
  return accountCache;
}
export async function register(data) {
  const r = await call('POST', '/api/auth/register', data);
  accountCache = r.account;
  return r.account;
}
export async function login(email, password) {
  const r = await call('POST', '/api/auth/login', { email, password });
  accountCache = r.account;
  return r.account;
}
export async function logout() {
  await call('POST', '/api/auth/logout', {});
  accountCache = null;
}
export const validateCode = (code, { email, serviceId, date } = {}) => call('POST', '/api/discount/validate', { code: normalizeCode(code), email, serviceId, date });
export const getMonthAvailability = (month, serviceId) => call('GET', `/api/availability/month?month=${month}&service=${encodeURIComponent(serviceId)}`);
export const getAvailability = (date, serviceId) => call('GET', `/api/availability?date=${date}&service=${encodeURIComponent(serviceId)}`);
export const createBooking = (booking) => call('POST', '/api/bookings', booking);
export const getManagedBooking = (token) => call('POST', '/api/bookings/manage', { token });
export const cancelManagedBooking = (token, reason) => call('POST', '/api/bookings/cancel', { token, reason });

export function toISODate(d) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
