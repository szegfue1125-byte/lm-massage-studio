// Védett adminisztrációs API (/api/admin/...). Minden végpont – a beállítás és a belépés kivételével –
// érvényes admin-munkamenetet kér, az állapotmódosító kérések pedig CSRF-fejlécet is.
import { timingSafeEqual, createHash } from 'node:crypto';
import { nowIso } from '../db/index.js';
import {
  sendJson, sendText, readJson, HttpError, requireCsrfHeader, rateLimit, resetRateLimit, clientIp,
  str, int, email as vEmail, phone as vPhone, isoDate, hhmm
} from '../lib/http.js';
import { hashPassword, verifyPassword, createSession, destroySession, requireAdmin, validateNewPassword, randomToken } from '../lib/auth.js';
import { getSettings, setSetting, isEditableSetting, DEFAULT_SETTINGS } from '../lib/settings.js';
import { createBooking, updateBooking, deleteBooking, getBooking, STATUSES, STATUS_LABEL, normalizeCode } from '../lib/bookings.js';
import { slotsForDay } from '../lib/availability.js';
import { audit } from '../lib/notify.js';
import { getVapidKeys, sendPushToAll } from '../lib/push.js';
import { googleStatus, googleAuthUrl, googleHandleCallback, googleDisconnect, googleConfigured } from '../lib/google.js';
import { localNow, addDays, startOfWeek, minToHHMM } from '../lib/time.js';

const eq = (a, b) => {
  const x = createHash('sha256').update(String(a)).digest();
  const y = createHash('sha256').update(String(b)).digest();
  return timingSafeEqual(x, y);
};

const bookingDto = (b) => b && ({
  id: b.id, ref: b.ref, serviceId: b.service_id, service: b.service_name, date: b.date,
  time: minToHHMM(b.start_min), end: minToHHMM(b.end_min), startMin: b.start_min, endMin: b.end_min, durationMin: b.duration_min,
  price: b.price, discount: b.discount, finalPrice: b.final_price, coupon: b.coupon_code,
  status: b.status, statusLabel: STATUS_LABEL[b.status], paid: Boolean(b.paid), paidAt: b.paid_at,
  customerNote: b.customer_note, adminNote: b.admin_note, source: b.source, cancelReason: b.cancel_reason,
  customer: { id: b.customer_id, name: b.customer_name, email: b.customer_email?.endsWith('@nincs-email.local') ? '' : b.customer_email, phone: b.customer_phone, registered: Boolean(b.customer_registered) },
  createdAt: b.created_at, updatedAt: b.updated_at, googleSynced: Boolean(b.google_event_id)
});

const BOOKING_SELECT = `SELECT b.*, c.name AS customer_name, c.email AS customer_email, c.phone AS customer_phone, c.registered AS customer_registered
  FROM bookings b JOIN customers c ON c.id = b.customer_id`;

async function revenue(db, from, to) {
  const { rows } = await db.query(
    `SELECT COALESCE(SUM(final_price), 0) AS total, COUNT(*) AS n FROM bookings WHERE status = 'completed' AND paid = 1 AND date >= ? AND date <= ?`, [from, to]);
  return { total: Number(rows[0].total), count: Number(rows[0].n) };
}

function csvCell(v) {
  const s = v == null ? '' : String(v);
  return /[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

async function findOrCreateCustomer(db, c) {
  const name = str(c.name, { min: 2, max: 120, field: 'név' });
  const ph = c.phone ? vPhone(c.phone) : '';
  const em = c.email ? vEmail(c.email) : null;
  if (em) {
    const ex = (await db.query('SELECT id FROM customers WHERE email = ?', [em])).rows[0];
    if (ex) return { name, email: em, phone: ph };
    return { name, email: em, phone: ph };
  }
  if (ph) {
    const byPhone = (await db.query('SELECT email FROM customers WHERE phone = ? ORDER BY id LIMIT 1', [ph])).rows[0];
    if (byPhone) return { name, email: byPhone.email, phone: ph };
  }
  // e-mail nélküli (pl. telefonos) vendég: belső, nem kézbesíthető azonosító
  return { name, email: `vendeg-${randomToken(6).toLowerCase()}@nincs-email.local`, phone: ph };
}

export async function handleAdminApi(db, req, res, url) {
  const path = url.pathname.replace(/^\/api\/admin/, '') || '/';
  const method = req.method;
  const ip = clientIp(req);
  if (method !== 'GET' && method !== 'HEAD') requireCsrfHeader(req);

  // ---------- Hitelesítés nélkül elérhető ----------
  if (method === 'GET' && path === '/status') {
    const n = Number((await db.query('SELECT COUNT(*) AS n FROM admins')).rows[0].n);
    let admin = null;
    try { admin = await requireAdmin(db, req); } catch { /* nincs belépve */ }
    return sendJson(res, 200, { ok: true, needsSetup: n === 0, setupEnabled: Boolean(process.env.ADMIN_SETUP_CODE), admin, durable: db.durable, db: db.kind });
  }
  if (method === 'POST' && path === '/setup') {
    rateLimit(`setup:${ip}`, { max: 5, windowMs: 15 * 60_000 });
    const n = Number((await db.query('SELECT COUNT(*) AS n FROM admins')).rows[0].n);
    if (n > 0) throw new HttpError(409, 'Az adminisztrátori fiók már létezik.');
    if (!db.durable && process.env.ALLOW_EPHEMERAL_SETUP !== '1') {
      throw new HttpError(503, 'Előbb a tartós adatbázist (Turso) kell bekötni – ideiglenes adatbázisban a fiók egy újraindításkor elveszne.', 'not_durable');
    }
    const expected = process.env.ADMIN_SETUP_CODE;
    if (!expected) throw new HttpError(503, 'A beállítókód (ADMIN_SETUP_CODE) nincs megadva a szerveren.');
    const body = await readJson(req);
    if (!eq(String(body.setupCode || ''), expected)) throw new HttpError(403, 'Hibás beállítókód.');
    const name = str(body.name, { min: 2, max: 120, field: 'név' });
    const em = vEmail(body.email);
    const pw = validateNewPassword(body.password, 10);
    const r = await db.query('INSERT INTO admins (email, name, password_hash, created_at) VALUES (?, ?, ?, ?)', [em, name, await hashPassword(pw), nowIso()]);
    await audit(db, { actor: em, action: 'admin_setup', entity: 'admin', entityId: r.lastInsertRowid, ip });
    const setCookie = await createSession(db, req, 'admin', r.lastInsertRowid);
    return sendJson(res, 201, { ok: true }, { 'Set-Cookie': setCookie });
  }
  if (method === 'POST' && path === '/login') {
    const body = await readJson(req);
    const em = String(body.email || '').trim().toLowerCase();
    rateLimit(`alogin:${ip}`, { max: 20, windowMs: 15 * 60_000 });
    rateLimit(`alogin:${em}`, { max: 6, windowMs: 15 * 60_000 });
    const a = (await db.query('SELECT * FROM admins WHERE email = ?', [em])).rows[0];
    const ok = await verifyPassword(String(body.password || ''), a?.password_hash);
    if (!a || !ok) {
      await audit(db, { actor: em || '?', action: 'login_failed', entity: 'admin', ip });
      throw new HttpError(401, 'Hibás e-mail-cím vagy jelszó.');
    }
    resetRateLimit(`alogin:${em}`);
    await db.query('UPDATE admins SET last_login_at = ? WHERE id = ?', [nowIso(), a.id]);
    await audit(db, { actor: a.email, action: 'login', entity: 'admin', entityId: a.id, ip });
    const setCookie = await createSession(db, req, 'admin', a.id);
    return sendJson(res, 200, { ok: true, admin: { id: a.id, name: a.name, email: a.email } }, { 'Set-Cookie': setCookie });
  }
  if (method === 'GET' && path === '/google/callback') {
    // A Google ide irányít vissza; a böngészőben az admin-süti jelen van (SameSite=Lax nem kell: felső szintű navigáció, Strict süti nem jön),
    // ezért a state paraméterrel azonosítjuk a kérést.
    const state = url.searchParams.get('state') || '';
    const { rows } = await db.query(`SELECT value FROM settings WHERE key = 'google_oauth_state'`);
    const saved = rows[0] ? JSON.parse(rows[0].value) : null;
    if (!saved || !eq(state, saved.state) || saved.expires < Date.now()) throw new HttpError(403, 'Érvénytelen vagy lejárt Google-kapcsolódási kérés.');
    await setSetting(db, 'google_oauth_state', null);
    await googleHandleCallback(db, String(url.searchParams.get('code') || ''));
    await audit(db, { actor: saved.actor, action: 'google_connect', entity: 'settings', ip });
    res.writeHead(302, { Location: '/admin/#beallitasok' });
    return res.end();
  }

  // ---------- Innentől bejelentkezés szükséges ----------
  const admin = await requireAdmin(db, req);
  const log = (action, entity, entityId, details) => audit(db, { actor: admin.email, action, entity, entityId, details, ip });
  let m;

  if (method === 'POST' && path === '/logout') {
    const setCookie = await destroySession(db, req, 'admin');
    await log('logout', 'admin', admin.id);
    return sendJson(res, 200, { ok: true }, { 'Set-Cookie': setCookie });
  }
  if (method === 'POST' && path === '/password') {
    const body = await readJson(req);
    const row = (await db.query('SELECT password_hash FROM admins WHERE id = ?', [admin.id])).rows[0];
    if (!(await verifyPassword(String(body.current || ''), row.password_hash))) throw new HttpError(400, 'A jelenlegi jelszó hibás.');
    const pw = validateNewPassword(body.next, 10);
    await db.query('UPDATE admins SET password_hash = ? WHERE id = ?', [await hashPassword(pw), admin.id]);
    await db.query(`DELETE FROM sessions WHERE kind = 'admin' AND user_id = ?`, [admin.id]);
    await log('password_change', 'admin', admin.id);
    const setCookie = await createSession(db, req, 'admin', admin.id);
    return sendJson(res, 200, { ok: true }, { 'Set-Cookie': setCookie });
  }

  // ---------- Áttekintő ----------
  if (method === 'GET' && path === '/dashboard') {
    const now = localNow();
    const today = now.date;
    const settings = await getSettings(db);
    const todays = (await db.query(`${BOOKING_SELECT} WHERE b.date = ? AND b.status != 'cancelled' ORDER BY b.start_min`, [today])).rows;
    const next = (await db.query(`${BOOKING_SELECT} WHERE b.status IN ('new','confirmed') AND (b.date > ? OR (b.date = ? AND b.end_min > ?)) ORDER BY b.date, b.start_min LIMIT 8`, [today, today, now.minutes])).rows;
    const weekFrom = startOfWeek(today);
    const monthFrom = today.slice(0, 8) + '01';
    const newCount = Number((await db.query(`SELECT COUNT(*) AS n FROM bookings WHERE status = 'new'`)).rows[0].n);
    const cancelled7 = Number((await db.query(`SELECT COUNT(*) AS n FROM bookings WHERE status = 'cancelled' AND cancelled_at >= ?`, [new Date(Date.now() - 7 * 86400000).toISOString()])).rows[0].n);
    const notifications = (await db.query('SELECT * FROM notifications ORDER BY id DESC LIMIT 15')).rows;
    const unread = Number((await db.query('SELECT COUNT(*) AS n FROM notifications WHERE read_at IS NULL')).rows[0].n);
    const services = (await db.query('SELECT id, name, price, duration_min FROM services WHERE active = 1')).rows;
    const warnings = [];
    if (!db.durable) warnings.push({ level: 'danger', text: 'Ideiglenes adatbázis: a tartós (Turso) adatbázis még nincs bekötve, az adatok újraindításkor elveszhetnek. A weboldalon az online foglalás ezért még ki van kapcsolva.' });
    if (!Object.values(settings.schedule).some((d) => d.length)) warnings.push({ level: 'warn', text: 'Még nincs beállítva a heti munkarend – online addig nem foglalható időpont. (Beállítások → Munkarend)' });
    const missing = services.filter((s) => s.price == null || s.duration_min == null).map((s) => s.name);
    if (missing.length) warnings.push({ level: 'warn', text: `Hiányzó ár vagy időtartam: ${missing.join(', ')} (Szolgáltatások)` });
    if (!(await googleStatus(db)).connected) warnings.push({ level: 'info', text: 'A Google Naptár még nincs összekapcsolva (Beállítások → Google Naptár).' });
    return sendJson(res, 200, {
      ok: true, today, nowMin: now.minutes,
      todayCount: todays.length,
      todayExpected: todays.reduce((s, b) => s + (b.final_price || 0), 0),
      todayExpectedUnknown: todays.some((b) => b.final_price == null),
      week: await revenue(db, weekFrom, addDays(weekFrom, 6)),
      month: await revenue(db, monthFrom, `${today.slice(0, 7)}-31`),
      newCount, cancelled7, unread,
      nextGuest: next[0] ? bookingDto(next[0]) : null,
      today_list: todays.map(bookingDto),
      upcoming: next.map(bookingDto),
      notifications, warnings
    });
  }

  // ---------- Foglalások ----------
  if (method === 'GET' && path === '/bookings') {
    const where = [];
    const args = [];
    const from = url.searchParams.get('from');
    const to = url.searchParams.get('to');
    const status = url.searchParams.get('status');
    const q = (url.searchParams.get('q') || '').trim();
    if (from) { where.push('b.date >= ?'); args.push(isoDate(from)); }
    if (to) { where.push('b.date <= ?'); args.push(isoDate(to)); }
    if (status && STATUSES.includes(status)) { where.push('b.status = ?'); args.push(status); }
    if (q) { where.push('(c.name LIKE ? OR c.phone LIKE ? OR c.email LIKE ? OR b.ref LIKE ?)'); const like = `%${q}%`; args.push(like, like, like, like); }
    const limit = Math.min(500, Number(url.searchParams.get('limit')) || 200);
    const order = url.searchParams.get('order') === 'desc' ? 'DESC' : 'ASC';
    const { rows } = await db.query(`${BOOKING_SELECT} ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY b.date ${order}, b.start_min ${order} LIMIT ${limit}`, args);
    return sendJson(res, 200, { ok: true, bookings: rows.map(bookingDto) });
  }
  if (method === 'POST' && path === '/bookings') {
    const body = await readJson(req);
    const guest = await findOrCreateCustomer(db, body.customer || {});
    const { booking } = await createBooking(db, {
      serviceId: String(body.serviceId || ''),
      date: isoDate(body.date),
      startMin: hhmm(body.time),
      durationMin: body.durationMin ? int(body.durationMin, { min: 5, max: 600, field: 'időtartam' }) : undefined,
      price: body.price === undefined || body.price === '' ? undefined : int(body.price, { min: 0, max: 10_000_000, field: 'ár', nullable: true }),
      status: body.status && STATUSES.includes(body.status) ? body.status : undefined,
      guest,
      customerNote: str(body.customerNote, { max: 1000, field: 'megjegyzés' }),
      adminNote: str(body.adminNote, { max: 2000, field: 'admin megjegyzés' }),
      discountCode: body.discountCode || null
    }, { source: 'admin', actor: admin.email });
    await log('booking_create', 'booking', booking.id, { ref: booking.ref, date: booking.date, time: minToHHMM(booking.start_min) });
    return sendJson(res, 201, { ok: true, booking: bookingDto(booking) });
  }
  if ((m = /^\/bookings\/(\d+)$/.exec(path))) {
    const id = Number(m[1]);
    if (method === 'GET') {
      const b = await getBooking(db, id);
      if (!b) throw new HttpError(404, 'Nincs ilyen foglalás');
      return sendJson(res, 200, { ok: true, booking: bookingDto(b) });
    }
    if (method === 'PATCH') {
      const body = await readJson(req);
      const patch = {};
      if (body.serviceId !== undefined) patch.serviceId = String(body.serviceId);
      if (body.date !== undefined) patch.date = isoDate(body.date);
      if (body.time !== undefined) patch.startMin = hhmm(body.time);
      if (body.durationMin !== undefined) patch.durationMin = int(body.durationMin, { min: 5, max: 600, field: 'időtartam' });
      if (body.price !== undefined) patch.price = int(body.price, { min: 0, max: 10_000_000, field: 'ár', nullable: true });
      if (body.status !== undefined) { if (!STATUSES.includes(body.status)) throw new HttpError(400, 'Érvénytelen státusz'); patch.status = body.status; }
      if (body.paid !== undefined) patch.paid = Boolean(body.paid);
      if (body.adminNote !== undefined) patch.adminNote = str(body.adminNote, { max: 2000, field: 'admin megjegyzés' });
      if (body.customerNote !== undefined) patch.customerNote = str(body.customerNote, { max: 1000, field: 'megjegyzés' });
      const { before, after } = await updateBooking(db, id, patch, 'admin');
      await log('booking_update', 'booking', id, { from: { s: before.status, d: before.date, t: before.start_min }, patch });
      return sendJson(res, 200, { ok: true, booking: bookingDto(after) });
    }
    if (method === 'DELETE') {
      const b = await getBooking(db, id);
      await deleteBooking(db, id);
      await log('booking_delete', 'booking', id, { ref: b?.ref, customer: b?.customer_name, date: b?.date });
      return sendJson(res, 200, { ok: true });
    }
  }
  if (method === 'GET' && path === '/slots') {
    const service = (await db.query('SELECT * FROM services WHERE id = ?', [url.searchParams.get('service')])).rows[0];
    if (!service) throw new HttpError(400, 'Ismeretlen kezelés');
    const exclude = url.searchParams.get('exclude') ? Number(url.searchParams.get('exclude')) : null;
    const slots = await slotsForDay(db, { date: isoDate(url.searchParams.get('date')), service, excludeBookingId: exclude, ignoreLeadTime: true });
    return sendJson(res, 200, { ok: true, slots: slots.map(({ time, free }) => ({ time, free })) });
  }

  // ---------- Naptár ----------
  if (method === 'GET' && path === '/calendar') {
    const from = isoDate(url.searchParams.get('from'));
    const to = isoDate(url.searchParams.get('to'));
    const bookings = (await db.query(`${BOOKING_SELECT} WHERE b.date >= ? AND b.date <= ? ORDER BY b.date, b.start_min`, [from, to])).rows.map(bookingDto);
    const timeOff = (await db.query('SELECT * FROM time_off WHERE date_to >= ? AND date_from <= ? ORDER BY date_from', [from, to])).rows;
    const settings = await getSettings(db);
    return sendJson(res, 200, { ok: true, bookings, timeOff, schedule: settings.schedule, bufferMin: settings.buffer_min });
  }

  // ---------- Vendégek ----------
  if (method === 'GET' && path === '/customers') {
    const q = (url.searchParams.get('q') || '').trim();
    const args = [];
    let where = '';
    if (q) { where = 'WHERE c.name LIKE ? OR c.phone LIKE ? OR c.email LIKE ?'; args.push(`%${q}%`, `%${q}%`, `%${q}%`); }
    const { rows } = await db.query(
      `SELECT c.id, c.name, c.email, c.phone, c.registered, c.notes, c.created_at,
         (SELECT COUNT(*) FROM bookings b WHERE b.customer_id = c.id AND b.status = 'completed') AS visits,
         (SELECT COALESCE(SUM(final_price),0) FROM bookings b WHERE b.customer_id = c.id AND b.status = 'completed' AND b.paid = 1) AS spent,
         (SELECT MAX(date) FROM bookings b WHERE b.customer_id = c.id AND b.status = 'completed') AS last_visit,
         (SELECT COUNT(*) FROM bookings b WHERE b.customer_id = c.id) AS bookings
       FROM customers c ${where} ORDER BY c.name LIMIT 500`, args);
    return sendJson(res, 200, { ok: true, customers: rows.map((c) => ({ ...c, email: c.email.endsWith('@nincs-email.local') ? '' : c.email, registered: Boolean(c.registered), visits: Number(c.visits), spent: Number(c.spent), bookings: Number(c.bookings) })) });
  }
  if ((m = /^\/customers\/(\d+)$/.exec(path))) {
    const id = Number(m[1]);
    if (method === 'GET') {
      const c = (await db.query('SELECT id, name, email, phone, registered, notes, created_at FROM customers WHERE id = ?', [id])).rows[0];
      if (!c) throw new HttpError(404, 'Nincs ilyen vendég');
      const bookings = (await db.query(`${BOOKING_SELECT} WHERE b.customer_id = ? ORDER BY b.date DESC, b.start_min DESC`, [id])).rows.map(bookingDto);
      const coupons = (await db.query('SELECT code, kind, value, discount_type, used_count, max_uses FROM coupons WHERE customer_id = ?', [id])).rows;
      await log('customer_view', 'customer', id);
      return sendJson(res, 200, { ok: true, customer: { ...c, email: c.email.endsWith('@nincs-email.local') ? '' : c.email, registered: Boolean(c.registered) }, bookings, coupons });
    }
    if (method === 'PATCH') {
      const body = await readJson(req);
      const c = (await db.query('SELECT * FROM customers WHERE id = ?', [id])).rows[0];
      if (!c) throw new HttpError(404, 'Nincs ilyen vendég');
      const name = body.name !== undefined ? str(body.name, { min: 2, max: 120, field: 'név' }) : c.name;
      const ph = body.phone !== undefined ? (body.phone ? vPhone(body.phone) : '') : c.phone;
      const notes = body.notes !== undefined ? str(body.notes, { max: 4000, field: 'megjegyzés' }) : c.notes;
      await db.query('UPDATE customers SET name = ?, phone = ?, notes = ?, updated_at = ? WHERE id = ?', [name, ph, notes, nowIso(), id]);
      await log('customer_update', 'customer', id, { fields: Object.keys(body) });
      return sendJson(res, 200, { ok: true });
    }
  }

  // ---------- Szolgáltatások ----------
  if (method === 'GET' && path === '/services') {
    const { rows } = await db.query('SELECT * FROM services ORDER BY sort, name');
    return sendJson(res, 200, { ok: true, services: rows.map((s) => ({ ...s, active: Boolean(s.active) })) });
  }
  const readService = (body, partial) => {
    const out = {};
    if (!partial || body.name !== undefined) out.name = str(body.name, { min: 2, max: 120, field: 'név' });
    if (!partial || body.description !== undefined) out.description = str(body.description, { max: 2000, field: 'leírás' });
    if (!partial || body.durationMin !== undefined) out.duration_min = int(body.durationMin, { min: 5, max: 600, field: 'időtartam', nullable: true });
    if (!partial || body.price !== undefined) out.price = int(body.price, { min: 0, max: 10_000_000, field: 'ár', nullable: true });
    if (!partial || body.active !== undefined) out.active = body.active === undefined ? 1 : body.active ? 1 : 0;
    if (!partial || body.sort !== undefined) out.sort = int(body.sort ?? 99, { min: 0, max: 999, field: 'sorrend' });
    return out;
  };
  if (method === 'POST' && path === '/services') {
    const body = await readJson(req);
    const s = readService(body, false);
    const id = (str(body.id, { max: 40, field: 'azonosító' }) || s.name).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || `kezeles-${Date.now()}`;
    await db.query('INSERT INTO services (id, name, description, duration_min, price, active, sort, photo, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [id, s.name, s.description, s.duration_min, s.price, s.active, s.sort, `assets/img/fotok/${id}.jpg`, nowIso()]).catch((e) => {
      if (/UNIQUE|constraint/i.test(e.message)) throw new HttpError(409, 'Már van ilyen azonosítójú kezelés.');
      throw e;
    });
    await log('service_create', 'service', id, s);
    return sendJson(res, 201, { ok: true, id });
  }
  if ((m = /^\/services\/([a-z0-9-]+)$/.exec(path)) && method === 'PATCH') {
    const body = await readJson(req);
    const s = readService(body, true);
    const keys = Object.keys(s);
    if (!keys.length) throw new HttpError(400, 'Nincs módosítás');
    const r = await db.query(`UPDATE services SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`, [...keys.map((k) => s[k]), nowIso(), m[1]]);
    if (!r.changes) throw new HttpError(404, 'Nincs ilyen kezelés');
    await log('service_update', 'service', m[1], s);
    return sendJson(res, 200, { ok: true });
  }

  // ---------- Statisztika és export ----------
  if (method === 'GET' && path === '/stats') {
    const today = localNow().date;
    const from = url.searchParams.get('from') ? isoDate(url.searchParams.get('from')) : today.slice(0, 8) + '01';
    const to = url.searchParams.get('to') ? isoDate(url.searchParams.get('to')) : today;
    const yearFrom = today.slice(0, 4) + '-01-01';
    const weekFrom = startOfWeek(today);
    const range = await revenue(db, from, to);
    const byService = (await db.query(
      `SELECT service_name AS name, COUNT(*) AS n, COALESCE(SUM(final_price),0) AS total FROM bookings
       WHERE status = 'completed' AND paid = 1 AND date >= ? AND date <= ? GROUP BY service_name ORDER BY total DESC`, [from, to])).rows;
    const counts = (await db.query(`SELECT status, COUNT(*) AS n FROM bookings WHERE date >= ? AND date <= ? GROUP BY status`, [from, to])).rows;
    const byMonth = (await db.query(
      `SELECT substr(date, 1, 7) AS month, COALESCE(SUM(final_price),0) AS total, COUNT(*) AS n FROM bookings
       WHERE status = 'completed' AND paid = 1 AND date >= ? GROUP BY substr(date, 1, 7) ORDER BY month`, [yearFrom])).rows;
    const discounts = (await db.query(`SELECT COALESCE(SUM(discount),0) AS d FROM bookings WHERE status = 'completed' AND date >= ? AND date <= ?`, [from, to])).rows[0];
    return sendJson(res, 200, {
      ok: true, from, to,
      range: { ...range, average: range.count ? Math.round(range.total / range.count) : 0 },
      today: await revenue(db, today, today),
      week: await revenue(db, weekFrom, addDays(weekFrom, 6)),
      month: await revenue(db, today.slice(0, 8) + '01', today.slice(0, 7) + '-31'),
      year: await revenue(db, yearFrom, today.slice(0, 4) + '-12-31'),
      byService: byService.map((r) => ({ name: r.name, count: Number(r.n), total: Number(r.total) })),
      byMonth: byMonth.map((r) => ({ month: r.month, count: Number(r.n), total: Number(r.total) })),
      statusCounts: Object.fromEntries(counts.map((r) => [r.status, Number(r.n)])),
      discounts: Number(discounts.d)
    });
  }
  if (method === 'GET' && path === '/export/bookings.csv') {
    const from = url.searchParams.get('from') ? isoDate(url.searchParams.get('from')) : '0000-01-01';
    const to = url.searchParams.get('to') ? isoDate(url.searchParams.get('to')) : '9999-12-31';
    const { rows } = await db.query(`${BOOKING_SELECT} WHERE b.date >= ? AND b.date <= ? ORDER BY b.date, b.start_min`, [from, to]);
    const head = ['Azonosító', 'Dátum', 'Kezdés', 'Vége', 'Kezelés', 'Vendég', 'Telefon', 'E-mail', 'Állapot', 'Ár (Ft)', 'Kedvezmény (Ft)', 'Fizetendő (Ft)', 'Kupon', 'Fizetve', 'Vendég megjegyzése', 'Admin megjegyzés', 'Forrás', 'Létrehozva'];
    const lines = [head.join(';')];
    for (const b of rows) {
      lines.push([b.ref, b.date, minToHHMM(b.start_min), minToHHMM(b.end_min), b.service_name, b.customer_name, b.customer_phone,
        b.customer_email.endsWith('@nincs-email.local') ? '' : b.customer_email, STATUS_LABEL[b.status], b.price ?? '', b.discount, b.final_price ?? '',
        b.coupon_code ?? '', b.paid ? 'igen' : 'nem', b.customer_note, b.admin_note, b.source, b.created_at].map(csvCell).join(';'));
    }
    await log('export_csv', 'booking', '', { from, to, rows: rows.length });
    return sendText(res, 200, '\uFEFF' + lines.join('\r\n'), 'text/csv; charset=utf-8', { 'Content-Disposition': `attachment; filename="lm-foglalasok-${from}-${to}.csv"` });
  }
  if (method === 'GET' && path === '/export/backup.json') {
    const tables = ['customers', 'services', 'bookings', 'coupons', 'coupon_redemptions', 'time_off', 'settings'];
    const out = { exportedAt: nowIso(), tables: {} };
    for (const t of tables) {
      const { rows } = await db.query(`SELECT * FROM ${t}`);
      out.tables[t] = t === 'customers' ? rows.map(({ password_hash, ...r }) => r)
        : t === 'settings' ? rows.filter((r) => !['vapid', 'google', 'google_oauth_state'].includes(r.key))
        : t === 'bookings' ? rows.map(({ manage_token_hash, ...r }) => r) : rows;
    }
    await log('export_backup', 'system', '');
    return sendText(res, 200, JSON.stringify(out, null, 1), 'application/json; charset=utf-8', { 'Content-Disposition': `attachment; filename="lm-mentes-${localNow().date}.json"` });
  }

  // ---------- Kuponok ----------
  if (method === 'GET' && path === '/coupons') {
    const { rows } = await db.query(
      `SELECT k.*, c.name AS customer_name, c.email AS customer_email FROM coupons k LEFT JOIN customers c ON c.id = k.customer_id ORDER BY k.kind, k.id DESC LIMIT 1000`);
    const firstVisit = (await db.query(`SELECT COUNT(*) AS issued, COALESCE(SUM(CASE WHEN used_count > 0 THEN 1 ELSE 0 END),0) AS used FROM coupons WHERE kind = 'first_visit'`)).rows[0];
    return sendJson(res, 200, { ok: true, coupons: rows.map((k) => ({ ...k, active: Boolean(k.active), first_booking_only: Boolean(k.first_booking_only) })), firstVisit: { issued: Number(firstVisit.issued), used: Number(firstVisit.used) } });
  }
  if (method === 'POST' && path === '/coupons') {
    const body = await readJson(req);
    const code = normalizeCode(body.code);
    if (!/^[A-Z0-9-]{4,30}$/.test(code)) throw new HttpError(400, 'A kód 4–30 karakter: betű, szám, kötőjel.');
    const type = body.discountType === 'percent' ? 'percent' : 'amount';
    const value = int(body.value, { min: 1, max: type === 'percent' ? 100 : 1_000_000, field: 'érték' });
    const r = await db.query(
      `INSERT INTO coupons (code, kind, discount_type, value, valid_from, valid_to, max_uses, first_booking_only, active, note, created_at)
       VALUES (?, 'general', ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
      [code, type, value, body.validFrom ? isoDate(body.validFrom) : null, body.validTo ? isoDate(body.validTo) : null,
        int(body.maxUses, { min: 1, max: 100000, field: 'felhasználási korlát', nullable: true }), body.firstBookingOnly ? 1 : 0,
        str(body.note, { max: 300, field: 'megjegyzés' }), nowIso()]
    ).catch((e) => { if (/UNIQUE|constraint/i.test(e.message)) throw new HttpError(409, 'Már létezik ilyen kód.'); throw e; });
    await log('coupon_create', 'coupon', r.lastInsertRowid, { code, type, value });
    return sendJson(res, 201, { ok: true, id: r.lastInsertRowid });
  }
  if ((m = /^\/coupons\/(\d+)$/.exec(path)) && method === 'PATCH') {
    const body = await readJson(req);
    const sets = [], args = [];
    if (body.active !== undefined) { sets.push('active = ?'); args.push(body.active ? 1 : 0); }
    if (body.validTo !== undefined) { sets.push('valid_to = ?'); args.push(body.validTo ? isoDate(body.validTo) : null); }
    if (body.maxUses !== undefined) { sets.push('max_uses = ?'); args.push(int(body.maxUses, { min: 1, max: 100000, field: 'korlát', nullable: true })); }
    if (body.note !== undefined) { sets.push('note = ?'); args.push(str(body.note, { max: 300, field: 'megjegyzés' })); }
    if (!sets.length) throw new HttpError(400, 'Nincs módosítás');
    await db.query(`UPDATE coupons SET ${sets.join(', ')} WHERE id = ?`, [...args, Number(m[1])]);
    await log('coupon_update', 'coupon', m[1], body);
    return sendJson(res, 200, { ok: true });
  }
  if ((m = /^\/coupons\/(\d+)\/redemptions$/.exec(path)) && method === 'GET') {
    const { rows } = await db.query(
      `SELECT r.*, c.name AS customer_name, b.ref, b.date, b.status FROM coupon_redemptions r
       JOIN customers c ON c.id = r.customer_id JOIN bookings b ON b.id = r.booking_id WHERE r.coupon_id = ? ORDER BY r.id DESC`, [Number(m[1])]);
    return sendJson(res, 200, { ok: true, redemptions: rows });
  }

  // ---------- Beállítások, szabadnapok ----------
  if (method === 'GET' && path === '/settings') {
    const s = await getSettings(db);
    delete s.vapid; delete s.google; delete s.google_oauth_state;
    return sendJson(res, 200, { ok: true, settings: s, defaults: DEFAULT_SETTINGS, admin, google: await googleStatus(db) });
  }
  if (method === 'PUT' && path === '/settings') {
    const body = await readJson(req);
    for (const [k, v] of Object.entries(body)) {
      if (!isEditableSetting(k)) throw new HttpError(400, `Ismeretlen beállítás: ${k}`);
      if (k === 'schedule') {
        for (const day of Object.keys(DEFAULT_SETTINGS.schedule)) {
          const arr = v[day] || [];
          if (!Array.isArray(arr)) throw new HttpError(400, 'Hibás munkarend');
          for (const w of arr) {
            const a = hhmm(w.from, 'kezdés'), b = hhmm(w.to, 'befejezés');
            if (b <= a) throw new HttpError(400, 'A befejezés a kezdés után legyen.');
          }
        }
      }
      if (['buffer_min', 'slot_step_min', 'lead_time_min', 'horizon_days', 'default_duration_min', 'reminder_min'].includes(k)) {
        int(v, { min: 0, max: 100000, field: k });
      }
      await setSetting(db, k, v);
    }
    await log('settings_update', 'settings', '', { keys: Object.keys(body) });
    return sendJson(res, 200, { ok: true });
  }
  if (method === 'GET' && path === '/timeoff') {
    const { rows } = await db.query('SELECT * FROM time_off WHERE date_to >= ? ORDER BY date_from', [addDays(localNow().date, -60)]);
    return sendJson(res, 200, { ok: true, timeOff: rows });
  }
  if (method === 'POST' && path === '/timeoff') {
    const body = await readJson(req);
    const from = isoDate(body.dateFrom, 'kezdő dátum');
    const to = body.dateTo ? isoDate(body.dateTo, 'záró dátum') : from;
    if (to < from) throw new HttpError(400, 'A záró dátum nem lehet korábbi.');
    const sMin = body.from ? hhmm(body.from) : null;
    const eMin = body.to ? hhmm(body.to) : null;
    if ((sMin == null) !== (eMin == null) || (sMin != null && eMin <= sMin)) throw new HttpError(400, 'Hibás időtartomány.');
    const clash = (await db.query(
      `SELECT COUNT(*) AS n FROM bookings WHERE date >= ? AND date <= ? AND status IN ('new','confirmed') ${sMin != null ? 'AND start_min < ? AND end_min > ?' : ''}`,
      sMin != null ? [from, to, eMin, sMin] : [from, to])).rows[0];
    const r = await db.query('INSERT INTO time_off (date_from, date_to, start_min, end_min, reason, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      [from, to, sMin, eMin, str(body.reason, { max: 200, field: 'ok' }), nowIso()]);
    await log('timeoff_create', 'time_off', r.lastInsertRowid, { from, to });
    return sendJson(res, 201, { ok: true, id: r.lastInsertRowid, conflictingBookings: Number(clash.n) });
  }
  if ((m = /^\/timeoff\/(\d+)$/.exec(path)) && method === 'DELETE') {
    await db.query('DELETE FROM time_off WHERE id = ?', [Number(m[1])]);
    await log('timeoff_delete', 'time_off', m[1]);
    return sendJson(res, 200, { ok: true });
  }

  // ---------- Értesítések és push ----------
  if (method === 'GET' && path === '/notifications') {
    const unreadOnly = url.searchParams.get('unread') === '1';
    const limit = Math.min(100, Number(url.searchParams.get('limit')) || 50);
    const { rows } = await db.query(`SELECT * FROM notifications ${unreadOnly ? 'WHERE read_at IS NULL' : ''} ORDER BY id DESC LIMIT ${limit}`);
    return sendJson(res, 200, { ok: true, notifications: rows });
  }
  if (method === 'POST' && path === '/notifications/read') {
    await db.query('UPDATE notifications SET read_at = ? WHERE read_at IS NULL', [nowIso()]);
    return sendJson(res, 200, { ok: true });
  }
  if (method === 'GET' && path === '/push/key') {
    return sendJson(res, 200, { ok: true, publicKey: (await getVapidKeys(db)).publicKey });
  }
  if (method === 'POST' && path === '/push/subscribe') {
    const body = await readJson(req);
    const endpoint = str(body.endpoint, { min: 10, max: 1000, field: 'végpont' });
    if (!/^https:\/\//.test(endpoint)) throw new HttpError(400, 'Érvénytelen végpont');
    await db.query(`INSERT INTO push_subscriptions (endpoint, keys, user_agent, created_at) VALUES (?, ?, ?, ?)
                    ON CONFLICT(endpoint) DO UPDATE SET keys = excluded.keys`,
      [endpoint, JSON.stringify(body.keys || {}), String(req.headers['user-agent'] || '').slice(0, 300), nowIso()]);
    await log('push_subscribe', 'push', '');
    return sendJson(res, 200, { ok: true });
  }
  if (method === 'POST' && path === '/push/unsubscribe') {
    const body = await readJson(req);
    await db.query('DELETE FROM push_subscriptions WHERE endpoint = ?', [String(body.endpoint || '')]);
    return sendJson(res, 200, { ok: true });
  }
  if (method === 'POST' && path === '/push/test') {
    await db.query('INSERT INTO notifications (type, title, body, created_at) VALUES (?, ?, ?, ?)', ['test', 'Próbaértesítés', 'Az értesítések működnek ezen az eszközön.', nowIso()]);
    const r = await sendPushToAll(db);
    return sendJson(res, 200, { ok: true, sent: r.sent });
  }

  // ---------- Google Naptár ----------
  if (method === 'GET' && path === '/google/status') return sendJson(res, 200, { ok: true, ...(await googleStatus(db)) });
  if (method === 'POST' && path === '/google/connect') {
    if (!googleConfigured()) throw new HttpError(503, 'A Google-kapcsolathoz a szerveren be kell állítani a GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET és PUBLIC_BASE_URL értékeket.');
    const state = randomToken(24);
    await setSetting(db, 'google_oauth_state', { state, expires: Date.now() + 10 * 60_000, actor: admin.email });
    return sendJson(res, 200, { ok: true, url: googleAuthUrl(state) });
  }
  if (method === 'POST' && path === '/google/disconnect') {
    await googleDisconnect(db);
    await log('google_disconnect', 'settings', '');
    return sendJson(res, 200, { ok: true });
  }

  // ---------- Napló ----------
  if (method === 'GET' && path === '/audit') {
    const { rows } = await db.query('SELECT * FROM audit_log ORDER BY id DESC LIMIT 300');
    return sendJson(res, 200, { ok: true, entries: rows });
  }

  throw new HttpError(404, 'Ismeretlen admin-végpont');
}
