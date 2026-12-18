// Publikus API (weboldal): szolgáltatások, szabad időpontok, regisztráció/belépés, kuponellenőrzés, foglalás, lemondás.
import { randomBytes } from 'node:crypto';
import { nowIso } from '../db/index.js';
import { sendJson, readJson, HttpError, requireCsrfHeader, rateLimit, clientIp, str, email as vEmail, phone as vPhone, isoDate, hhmm } from '../lib/http.js';
import { hashPassword, verifyPassword, createSession, getSession, destroySession, validateNewPassword } from '../lib/auth.js';
import { getSettings } from '../lib/settings.js';
import { slotsForDay, monthAvailability } from '../lib/availability.js';
import { createBooking, cancelByToken, checkCoupon, COUPON_MESSAGES, publicBooking, getBooking, getService } from '../lib/bookings.js';
import { notify } from '../lib/notify.js';
import { sha256 } from '../lib/auth.js';

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const newCouponCode = () => {
  const s = Array.from(randomBytes(8), (b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join('');
  return `LM-${s.slice(0, 4)}-${s.slice(4)}`;
};

const publicService = (s, settings) => ({
  id: s.id, name: s.name, description: s.description, durationMin: s.duration_min, price: s.price, photo: s.photo,
  slotDurationMin: s.duration_min || settings.default_duration_min
});

async function bookingOpen(db, settings) {
  const hasSchedule = Object.values(settings.schedule || {}).some((d) => Array.isArray(d) && d.length);
  return { open: Boolean(db.durable && hasSchedule), durable: Boolean(db.durable), hasSchedule };
}

async function accountFor(db, customerId) {
  const c = (await db.query('SELECT id, name, email, phone FROM customers WHERE id = ?', [customerId])).rows[0];
  if (!c) return null;
  const coupon = (await db.query(`SELECT code, used_count, max_uses FROM coupons WHERE customer_id = ? AND kind = 'first_visit' ORDER BY id LIMIT 1`, [c.id])).rows[0];
  const prev = await db.query(`SELECT COUNT(*) AS n FROM bookings WHERE customer_id = ? AND status != 'cancelled'`, [c.id]);
  return {
    name: c.name, email: c.email, phone: c.phone,
    code: coupon?.code || null,
    codeUsed: coupon ? coupon.used_count >= (coupon.max_uses ?? 1) : false,
    hasBookings: Number(prev.rows[0].n) > 0
  };
}

export async function handlePublicApi(db, req, res, url) {
  const route = `${req.method} ${url.pathname}`;
  const ip = clientIp(req);

  if (req.method === 'POST') requireCsrfHeader(req);

  switch (route) {
    case 'GET /api/health': {
      return sendJson(res, 200, { ok: true, db: db.kind, durable: db.durable, time: nowIso() });
    }
    case 'GET /api/config': {
      const settings = await getSettings(db);
      const b = await bookingOpen(db, settings);
      return sendJson(res, 200, { bookingOpen: b.open, durable: b.durable, hasSchedule: b.hasSchedule, horizonDays: settings.horizon_days, studio: settings.studio });
    }
    case 'GET /api/services': {
      const settings = await getSettings(db);
      const { rows } = await db.query('SELECT * FROM services WHERE active = 1 ORDER BY sort, name');
      return sendJson(res, 200, { ok: true, services: rows.map((s) => publicService(s, settings)) });
    }
    case 'GET /api/availability/month': {
      const month = String(url.searchParams.get('month') || '');
      if (!/^\d{4}-\d{2}$/.test(month)) throw new HttpError(400, 'Érvénytelen hónap');
      const service = await getService((s, a) => db.query(s, a), url.searchParams.get('service'));
      if (!service || !service.active) throw new HttpError(400, 'Ismeretlen kezelés');
      return sendJson(res, 200, { ok: true, days: await monthAvailability(db, { month, service }) });
    }
    case 'GET /api/availability': {
      const date = isoDate(url.searchParams.get('date'));
      const service = await getService((s, a) => db.query(s, a), url.searchParams.get('service'));
      if (!service || !service.active) throw new HttpError(400, 'Ismeretlen kezelés');
      const slots = await slotsForDay(db, { date, service });
      return sendJson(res, 200, { ok: true, date, slots: slots.map(({ time, free }) => ({ time, free })) });
    }

    case 'POST /api/auth/register': {
      rateLimit(`reg:${ip}`, { max: 8, windowMs: 3600_000 });
      const body = await readJson(req);
      const name = str(body.name, { min: 3, max: 120, field: 'név' });
      const em = vEmail(body.email);
      const ph = vPhone(body.phone);
      const pw = validateNewPassword(body.password, 8);
      if (!body.consent) throw new HttpError(400, 'A regisztrációhoz fogadd el az adatkezelési tájékoztatót.');
      const existing = (await db.query('SELECT * FROM customers WHERE email = ?', [em])).rows[0];
      if (existing?.registered) throw new HttpError(409, 'Ezzel az e-mail-címmel már regisztráltál. Lépj be a jelszavaddal.', 'exists');
      const hash = await hashPassword(pw);
      const now = nowIso();
      let customerId;
      if (existing) {
        await db.query('UPDATE customers SET name = ?, phone = ?, password_hash = ?, registered = 1, updated_at = ? WHERE id = ?', [name, ph, hash, now, existing.id]);
        customerId = existing.id;
      } else {
        const r = await db.query('INSERT INTO customers (name, email, phone, password_hash, registered, created_at, updated_at) VALUES (?, ?, ?, ?, 1, ?, ?)', [name, em, ph, hash, now, now]);
        customerId = r.lastInsertRowid;
      }
      // Egyedi, egyszer beváltható, csak az első foglalásra érvényes 1000 Ft-os kód
      const has = await db.query(`SELECT id FROM coupons WHERE customer_id = ? AND kind = 'first_visit'`, [customerId]);
      if (!has.rows.length) {
        for (let i = 0; i < 5; i++) {
          try {
            await db.query(`INSERT INTO coupons (code, kind, discount_type, value, max_uses, customer_id, first_booking_only, active, note, created_at)
                            VALUES (?, 'first_visit', 'amount', 1000, 1, ?, 1, 1, 'Regisztrációs kedvezmény', ?)`, [newCouponCode(), customerId, now]);
            break;
          } catch (e) {
            if (i === 4) throw e; // ütköző kód esetén újrapróbálkozás
          }
        }
      }
      await notify(db, { type: 'new_customer', setting: 'new_customer', title: `Új regisztráció: ${name}`, body: `${em} · ${ph}` });
      const setCookie = await createSession(db, req, 'customer', customerId);
      return sendJson(res, 201, { ok: true, account: await accountFor(db, customerId) }, { 'Set-Cookie': setCookie });
    }
    case 'POST /api/auth/login': {
      const body = await readJson(req);
      const em = vEmail(body.email);
      rateLimit(`clogin:${ip}:${em}`, { max: 8, windowMs: 15 * 60_000 });
      const c = (await db.query('SELECT id, password_hash FROM customers WHERE email = ? AND registered = 1', [em])).rows[0];
      const ok = await verifyPassword(String(body.password || ''), c?.password_hash);
      if (!c || !ok) throw new HttpError(401, 'Hibás e-mail-cím vagy jelszó.');
      const setCookie = await createSession(db, req, 'customer', c.id);
      return sendJson(res, 200, { ok: true, account: await accountFor(db, c.id) }, { 'Set-Cookie': setCookie });
    }
    case 'POST /api/auth/logout': {
      const setCookie = await destroySession(db, req, 'customer');
      return sendJson(res, 200, { ok: true }, { 'Set-Cookie': setCookie });
    }
    case 'GET /api/auth/me': {
      const s = await getSession(db, req, 'customer');
      return sendJson(res, 200, { ok: true, account: s ? await accountFor(db, s.user_id) : null });
    }

    case 'POST /api/discount/validate': {
      rateLimit(`coupon:${ip}`, { max: 30, windowMs: 15 * 60_000 });
      const body = await readJson(req);
      const s = await getSession(db, req, 'customer');
      let em = body.email ? vEmail(body.email) : null;
      if (s) em = (await db.query('SELECT email FROM customers WHERE id = ?', [s.user_id])).rows[0]?.email || em;
      const service = body.serviceId ? await getService((q, a) => db.query(q, a), body.serviceId) : null;
      const r = await checkCoupon((q, a) => db.query(q, a), { code: body.code, email: em, price: service?.price ?? null, date: body.date || null });
      if (!r.ok) return sendJson(res, 200, { ok: false, reason: r.reason, message: COUPON_MESSAGES[r.reason] || COUPON_MESSAGES.invalid });
      return sendJson(res, 200, { ok: true, code: r.code, amount: r.amount, percent: r.percent });
    }

    case 'POST /api/bookings': {
      const settings = await getSettings(db);
      const b = await bookingOpen(db, settings);
      if (!b.open) throw new HttpError(503, 'Az online foglalás jelenleg nem elérhető. Kérjük, hívd Leventét: +36 70 513 4971.', 'booking_closed');
      rateLimit(`book:${ip}`, { max: Number(process.env.BOOKING_RATE_LIMIT) || 10, windowMs: 3600_000 });
      const body = await readJson(req);
      const g = body.guest || {};
      const guest = {
        name: str(g.name, { min: 3, max: 120, field: 'név' }),
        email: vEmail(g.email),
        phone: vPhone(g.phone)
      };
      const s = await getSession(db, req, 'customer');
      if (s) {
        const acc = (await db.query('SELECT email FROM customers WHERE id = ?', [s.user_id])).rows[0];
        if (acc) guest.email = acc.email; // belépett vendégnél a fiók e-mail-címe számít
      }
      const { booking, manageToken } = await createBooking(db, {
        serviceId: String(body.serviceId || ''),
        date: isoDate(body.date),
        startMin: hhmm(body.time),
        guest,
        customerNote: str(g.note, { max: 1000, field: 'megjegyzés' }),
        discountCode: body.discountCode ? String(body.discountCode).slice(0, 40) : null
      }, { source: 'web' });
      return sendJson(res, 201, { ok: true, booking: publicBooking(booking), manageToken });
    }
    case 'POST /api/bookings/manage': {
      rateLimit(`manage:${ip}`, { max: 30, windowMs: 15 * 60_000 });
      const body = await readJson(req);
      const token = str(body.token, { min: 10, max: 100, field: 'azonosító' });
      const row = (await db.query('SELECT id FROM bookings WHERE manage_token_hash = ?', [sha256(token)])).rows[0];
      if (!row) throw new HttpError(404, 'Nincs ilyen foglalás');
      return sendJson(res, 200, { ok: true, booking: publicBooking(await getBooking(db, row.id)) });
    }
    case 'POST /api/bookings/cancel': {
      rateLimit(`manage:${ip}`, { max: 30, windowMs: 15 * 60_000 });
      const body = await readJson(req);
      const token = str(body.token, { min: 10, max: 100, field: 'azonosító' });
      const { after } = await cancelByToken(db, token, str(body.reason, { max: 500, field: 'indoklás' }));
      return sendJson(res, 200, { ok: true, booking: publicBooking(after) });
    }
    default:
      throw new HttpError(404, 'Ismeretlen API-végpont');
  }
}
