// Foglalások üzleti logikája: létrehozás (dupla foglalás elleni védelemmel), kuponkezelés, módosítás, lemondás.
import { randomBytes } from 'node:crypto';
import { nowIso } from '../db/index.js';
import { HttpError } from './http.js';
import { getSettings } from './settings.js';
import { serviceDuration, workingWindows, hasConflict, slotsForDay } from './availability.js';
import { localNow, daysBetween, minToHHMM, huDate } from './time.js';
import { randomToken, sha256 } from './auth.js';
import { notify } from './notify.js';
import { syncBookingToGoogle } from './google.js';

const REF_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const randomRef = () => 'LM-' + Array.from(randomBytes(6), (b) => REF_ALPHABET[b % REF_ALPHABET.length]).join('');

export const STATUSES = ['new', 'confirmed', 'completed', 'cancelled', 'no_show'];
export const STATUS_LABEL = { new: 'Új', confirmed: 'Visszaigazolt', completed: 'Teljesített', cancelled: 'Lemondott', no_show: 'Nem jelent meg' };

export const normalizeCode = (c) => String(c || '').trim().toUpperCase().replace(/\s+/g, '');

export async function getService(q, id) {
  const { rows } = await q('SELECT * FROM services WHERE id = ?', [id]);
  return rows[0] || null;
}

/** Kupon ellenőrzése. Visszatér: { ok, reason?, coupon?, amount? } */
export async function checkCoupon(q, { code, email, price, date }) {
  const c = normalizeCode(code);
  if (!c) return { ok: false, reason: 'empty' };
  const { rows } = await q('SELECT * FROM coupons WHERE code = ?', [c]);
  const coupon = rows[0];
  if (!coupon || !coupon.active) return { ok: false, reason: 'invalid' };
  const today = localNow().date;
  const day = date || today;
  if (coupon.valid_from && day < coupon.valid_from) return { ok: false, reason: 'not_yet' };
  if (coupon.valid_to && day > coupon.valid_to) return { ok: false, reason: 'expired' };
  if (coupon.max_uses != null && coupon.used_count >= coupon.max_uses) return { ok: false, reason: 'used' };

  let customer = null;
  if (email) customer = (await q('SELECT id, email FROM customers WHERE email = ?', [String(email).toLowerCase()])).rows[0] || null;
  if (coupon.customer_id) {
    if (!customer || customer.id !== coupon.customer_id) return { ok: false, reason: email ? 'not_owner' : 'need_email' };
  }
  if (coupon.first_booking_only && customer) {
    const prev = await q(`SELECT COUNT(*) AS n FROM bookings WHERE customer_id = ? AND status != 'cancelled'`, [customer.id]);
    if (Number(prev.rows[0].n) > 0) return { ok: false, reason: 'not-first' };
  }
  if (customer) {
    const again = await q('SELECT COUNT(*) AS n FROM coupon_redemptions WHERE coupon_id = ? AND customer_id = ? AND reverted_at IS NULL', [coupon.id, customer.id]);
    if (Number(again.rows[0].n) > 0) return { ok: false, reason: 'used' };
  }
  let amount;
  if (coupon.discount_type === 'amount') amount = price == null ? coupon.value : Math.min(coupon.value, price);
  else amount = price == null ? 0 : Math.round((price * coupon.value) / 100);
  return { ok: true, coupon, amount, code: c, percent: coupon.discount_type === 'percent' ? coupon.value : null };
}

export const COUPON_MESSAGES = {
  empty: 'Kérjük, add meg a kedvezménykódot.',
  invalid: 'Érvénytelen kód. Ellenőrizd, hogy pontosan írtad-e be.',
  used: 'Ezt a kódot már beváltották. Egy kód csak egyszer használható fel.',
  'not-first': 'A kedvezmény csak az első foglalásnál használható fel.',
  not_owner: 'Ez a kód egy másik vendég fiókjához tartozik. Ugyanazzal az e-mail-címmel foglalj, amellyel regisztráltál.',
  need_email: 'Ez a kód regisztrált vendéghez tartozik: add meg a regisztrációkor használt e-mail-címet.',
  expired: 'Ez a kupon már lejárt.',
  not_yet: 'Ez a kupon még nem érvényes.'
};

async function upsertCustomer(q, { name, email, phone }) {
  const now = nowIso();
  const existing = (await q('SELECT * FROM customers WHERE email = ?', [email])).rows[0];
  if (existing) {
    await q(`UPDATE customers SET phone = CASE WHEN phone = '' THEN ? ELSE phone END, updated_at = ? WHERE id = ?`, [phone, now, existing.id]);
    return { id: existing.id, created: false };
  }
  const r = await q('INSERT INTO customers (name, email, phone, registered, created_at, updated_at) VALUES (?, ?, ?, 0, ?, ?)', [name, email, phone, now, now]);
  return { id: r.lastInsertRowid, created: true };
}

/**
 * Foglalás létrehozása. source: 'web' (szigorú: csak szabad, munkarendbe eső időpont) vagy 'admin'.
 */
export async function createBooking(db, input, { source = 'web', actor = 'web' } = {}) {
  const settings = await getSettings(db);
  const service = await getService((s, a) => db.query(s, a), input.serviceId);
  if (!service || (!service.active && source === 'web')) throw new HttpError(400, 'Ismeretlen vagy nem elérhető kezelés');
  const duration = input.durationMin || serviceDuration(service, settings);
  const start = input.startMin;
  const end = start + duration;
  if (end > 24 * 60) throw new HttpError(400, 'A kezelés nem nyúlhat át a következő napra');
  const buffer = Number(settings.buffer_min) || 0;

  if (source === 'web') {
    const now = localNow();
    const delta = daysBetween(now.date, input.date);
    if (delta < 0 || delta > settings.horizon_days) throw new HttpError(400, 'Erre a napra nem lehet online foglalni');
    if (!workingWindows(settings, input.date).some(([a, b]) => start >= a && end <= b)) throw new HttpError(409, 'Ez az időpont nem foglalható', 'slot_unavailable');
    const slots = await slotsForDay(db, { date: input.date, service, settings });
    if (!slots.some((s) => s.start === start && s.free)) throw new HttpError(409, 'Ez az időpont már nem szabad. Kérjük, válassz másikat.', 'slot_taken');
  }

  const manageToken = randomToken(24);
  const result = await db.transaction(async (tx) => {
    const q = (s, a) => tx.query(s, a);
    // szabadnap / blokkolt időszak
    const off = await q('SELECT start_min, end_min FROM time_off WHERE date_from <= ? AND date_to >= ?', [input.date, input.date]);
    if (off.rows.some((t) => t.start_min == null || (start < t.end_min && end > t.start_min))) {
      throw new HttpError(409, 'Erre az időpontra szabadság / zárás van rögzítve', 'time_off');
    }
    if (await hasConflict(q, { date: input.date, start, end, buffer })) {
      throw new HttpError(409, 'Ez az időpont már foglalt. Kérjük, válassz másikat.', 'slot_taken');
    }
    const cust = await upsertCustomer(q, input.guest);
    const price = input.price !== undefined ? input.price : service.price;
    let discount = 0;
    let couponRow = null;
    if (input.discountCode) {
      const chk = await checkCoupon(q, { code: input.discountCode, email: input.guest.email, price, date: input.date });
      if (!chk.ok) throw new HttpError(400, COUPON_MESSAGES[chk.reason] || COUPON_MESSAGES.invalid, `coupon_${chk.reason}`);
      couponRow = chk.coupon;
      discount = chk.amount;
    }
    const finalPrice = price == null ? null : Math.max(0, price - discount);
    const now = nowIso();
    const status = input.status || (source === 'admin' || settings.auto_confirm ? 'confirmed' : 'new');
    // Atomikus beszúrás: csak akkor sikerül, ha közben senki más nem foglalta le az időpontot.
    const ins = await q(
      `INSERT INTO bookings (ref, manage_token_hash, customer_id, service_id, service_name, date, start_min, end_min, duration_min,
          price, discount, final_price, coupon_code, status, customer_note, admin_note, source, created_at, updated_at)
       SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
       WHERE NOT EXISTS (SELECT 1 FROM bookings WHERE date = ? AND status IN ('new','confirmed','completed') AND start_min < ? AND end_min > ?)`,
      [randomRef(), sha256(manageToken), cust.id, service.id, service.name, input.date, start, end, duration,
        price, discount, finalPrice, couponRow ? couponRow.code : null, status, input.customerNote || '', input.adminNote || '', source, now, now,
        input.date, end + buffer, start - buffer]
    );
    if (!ins.changes) throw new HttpError(409, 'Ez az időpont már foglalt. Kérjük, válassz másikat.', 'slot_taken');
    const bookingId = ins.lastInsertRowid;
    if (couponRow) {
      const upd = await q('UPDATE coupons SET used_count = used_count + 1 WHERE id = ? AND active = 1 AND (max_uses IS NULL OR used_count < max_uses)', [couponRow.id]);
      if (!upd.changes) throw new HttpError(400, COUPON_MESSAGES.used, 'coupon_used');
      await q('INSERT INTO coupon_redemptions (coupon_id, booking_id, customer_id, amount, created_at) VALUES (?, ?, ?, ?, ?)', [couponRow.id, bookingId, cust.id, discount, now]);
    }
    return { bookingId, customerCreated: cust.created };
  });

  const booking = await getBooking(db, result.bookingId);
  if (source === 'web') {
    await notify(db, {
      type: 'new_booking', setting: 'new_booking', bookingId: booking.id,
      title: `Új foglalás: ${booking.customer_name}`,
      body: `${booking.service_name} · ${huDate(booking.date)} ${minToHHMM(booking.start_min)}${booking.coupon_code ? ' · kuponnal' : ''}`
    });
  }
  syncBookingToGoogle(db, booking.id).catch((e) => console.error('Google szinkron hiba:', e.message));
  return { booking, manageToken };
}

export async function getBooking(db, id) {
  const { rows } = await db.query(
    `SELECT b.*, c.name AS customer_name, c.email AS customer_email, c.phone AS customer_phone, c.registered AS customer_registered
       FROM bookings b JOIN customers c ON c.id = b.customer_id WHERE b.id = ?`, [id]);
  return rows[0] || null;
}

/** Foglalás módosítása (admin). Ütközést nem enged. */
export async function updateBooking(db, id, patch, actor) {
  const settings = await getSettings(db);
  const before = await getBooking(db, id);
  if (!before) throw new HttpError(404, 'Nincs ilyen foglalás');
  const buffer = Number(settings.buffer_min) || 0;

  await db.transaction(async (tx) => {
    const q = (s, a) => tx.query(s, a);
    let service = before.service_id === (patch.serviceId ?? before.service_id) ? null : await getService(q, patch.serviceId);
    if (patch.serviceId && patch.serviceId !== before.service_id && !service) throw new HttpError(400, 'Ismeretlen kezelés');
    const date = patch.date ?? before.date;
    const start = patch.startMin ?? before.start_min;
    const duration = patch.durationMin ?? (service ? serviceDuration(service, settings) : before.duration_min);
    const end = start + duration;
    if (end > 24 * 60) throw new HttpError(400, 'A kezelés nem nyúlhat át a következő napra');
    const status = patch.status ?? before.status;
    if (!STATUSES.includes(status)) throw new HttpError(400, 'Érvénytelen státusz');
    const blocking = ['new', 'confirmed', 'completed'].includes(status);
    const moved = date !== before.date || start !== before.start_min || end !== before.end_min;
    if (blocking && (moved || !['new', 'confirmed', 'completed'].includes(before.status))) {
      if (await hasConflict(q, { date, start, end, buffer, excludeId: id })) throw new HttpError(409, 'Ütközés: erre az időpontra már van foglalás.', 'conflict');
      const off = await q('SELECT start_min, end_min FROM time_off WHERE date_from <= ? AND date_to >= ?', [date, date]);
      if (off.rows.some((t) => t.start_min == null || (start < t.end_min && end > t.start_min))) throw new HttpError(409, 'Erre az időpontra szabadság / zárás van rögzítve.', 'time_off');
    }
    const price = patch.price !== undefined ? patch.price : service ? service.price : before.price;
    const discount = before.discount;
    const finalPrice = price == null ? null : Math.max(0, price - discount);
    const paid = patch.paid !== undefined ? (patch.paid ? 1 : 0) : before.paid;
    const now = nowIso();
    await q(
      `UPDATE bookings SET service_id = ?, service_name = ?, date = ?, start_min = ?, end_min = ?, duration_min = ?, price = ?, final_price = ?,
          status = ?, paid = ?, paid_at = CASE WHEN ? = 1 AND paid = 0 THEN ? WHEN ? = 0 THEN NULL ELSE paid_at END,
          admin_note = ?, customer_note = ?, cancelled_at = CASE WHEN ? = 'cancelled' AND status != 'cancelled' THEN ? ELSE cancelled_at END,
          updated_at = ? WHERE id = ?`,
      [service ? service.id : before.service_id, service ? service.name : before.service_name, date, start, end, duration, price, finalPrice,
        status, paid, paid, now, paid, patch.adminNote ?? before.admin_note, patch.customerNote ?? before.customer_note, status, now, now, id]
    );
    if (status === 'cancelled' && before.status !== 'cancelled') await revertCoupon(q, id);
  });

  const after = await getBooking(db, id);
  const moved = after.date !== before.date || after.start_min !== before.start_min;
  if (after.status === 'cancelled' && before.status !== 'cancelled') {
    await notify(db, { type: 'cancelled', setting: 'cancelled', bookingId: id, title: `Lemondva: ${after.customer_name}`, body: `${after.service_name} · ${huDate(after.date)} ${minToHHMM(after.start_min)} (${actor})`, push: actor !== 'admin' });
  } else if (moved) {
    await notify(db, { type: 'changed', setting: 'changed', bookingId: id, title: `Módosítva: ${after.customer_name}`, body: `${huDate(after.date)} ${minToHHMM(after.start_min)}`, push: actor !== 'admin' });
  }
  syncBookingToGoogle(db, id).catch((e) => console.error('Google szinkron hiba:', e.message));
  return { before, after };
}

async function revertCoupon(q, bookingId) {
  const r = await q('SELECT id, coupon_id FROM coupon_redemptions WHERE booking_id = ? AND reverted_at IS NULL', [bookingId]);
  for (const red of r.rows) {
    await q('UPDATE coupon_redemptions SET reverted_at = ? WHERE id = ?', [nowIso(), red.id]);
    await q('UPDATE coupons SET used_count = MAX(0, used_count - 1) WHERE id = ?', [red.coupon_id]);
  }
}

/** Vendég általi lemondás a foglaláskor kapott titkos hivatkozással */
export async function cancelByToken(db, token, reason = '') {
  const { rows } = await db.query('SELECT id, status FROM bookings WHERE manage_token_hash = ?', [sha256(token)]);
  const b = rows[0];
  if (!b) throw new HttpError(404, 'Nincs ilyen foglalás');
  if (!['new', 'confirmed'].includes(b.status)) throw new HttpError(409, 'Ez a foglalás már nem mondható le online.');
  await db.query('UPDATE bookings SET cancel_reason = ? WHERE id = ?', [String(reason).slice(0, 500), b.id]);
  return updateBooking(db, b.id, { status: 'cancelled' }, 'vendég');
}

export async function deleteBooking(db, id) {
  await db.transaction(async (tx) => {
    const q = (s, a) => tx.query(s, a);
    await revertCoupon(q, id);
    await q('DELETE FROM coupon_redemptions WHERE booking_id = ?', [id]);
    await q('DELETE FROM notifications WHERE booking_id = ?', [id]);
    const r = await q('DELETE FROM bookings WHERE id = ?', [id]);
    if (!r.changes) throw new HttpError(404, 'Nincs ilyen foglalás');
  });
}

export function publicBooking(b) {
  return {
    ref: b.ref, service: b.service_name, date: b.date, time: minToHHMM(b.start_min), end: minToHHMM(b.end_min),
    durationMin: b.duration_min, price: b.price, discount: b.discount, finalPrice: b.final_price,
    status: b.status, statusLabel: STATUS_LABEL[b.status], name: b.customer_name
  };
}
