// Automatizált API-tesztek: jogosultság, foglalás, dupla foglalás elleni védelem, kuponok, szinkron, statisztika.
// Futtatás: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { bootServer, client, adminReady, nextWeekday, SETUP_CODE } from './helpers.js';

let app, admin;
before(async () => {
  app = await bootServer();
});
after(async () => {
  await app.cleanup();
});

test('admin API csak bejelentkezve érhető el', async () => {
  const anon = client(app.base);
  for (const p of ['/api/admin/dashboard', '/api/admin/bookings', '/api/admin/customers', '/api/admin/stats', '/api/admin/export/bookings.csv', '/api/admin/audit']) {
    const r = await anon.get(p);
    assert.equal(r.status, 401, p);
  }
  const st = await anon.get('/api/admin/status');
  assert.equal(st.needsSetup, true);
});

test('első admin létrehozása csak helyes beállítókóddal, egyszer', async () => {
  const anon = client(app.base);
  const bad = await anon.post('/api/admin/setup', { setupCode: 'rossz', name: 'X Y', email: 'x@y.hu', password: 'Nagyon-Titkos-123' });
  assert.equal(bad.status, 403);
  const noCsrf = await anon.post('/api/admin/setup', { setupCode: SETUP_CODE, name: 'X Y', email: 'x@y.hu', password: 'Nagyon-Titkos-123' }, { csrf: false });
  assert.equal(noCsrf.status, 403, 'CSRF-fejléc nélkül tiltott');
  admin = await adminReady(app.base);
  const again = await client(app.base).post('/api/admin/setup', { setupCode: SETUP_CODE, name: 'Más', email: 'mas@y.hu', password: 'Nagyon-Titkos-123' });
  assert.equal(again.status, 409);
  const me = await admin.get('/api/admin/status');
  assert.equal(me.admin.email, 'levente@teszt.hu');
});

test('admin belépés: hibás jelszó elutasítva, sok próbálkozás után korlátozva', async () => {
  const c = client(app.base);
  const wrong = await c.post('/api/admin/login', { email: 'levente@teszt.hu', password: 'rossz-jelszo' });
  assert.equal(wrong.status, 401);
  let last;
  for (let i = 0; i < 7; i++) last = await c.post('/api/admin/login', { email: 'tamado@teszt.hu', password: 'rossz-jelszo' });
  assert.equal(last.status, 429);
  const other = client(app.base);
  const ok = await other.post('/api/admin/login', { email: 'masik@teszt.hu', password: 'barmi-1234567' });
  assert.equal(ok.status, 401);
});

test('szolgáltatás módosítása az adminban azonnal megjelenik a weboldal API-jában', async () => {
  const r = await admin.patch('/api/admin/services/sved', { price: 13500, durationMin: 75, description: 'Frissített leírás' });
  assert.equal(r.status, 200);
  const pub = await client(app.base).get('/api/services');
  const s = pub.services.find((x) => x.id === 'sved');
  assert.equal(s.price, 13500);
  assert.equal(s.durationMin, 75);
  assert.equal(s.description, 'Frissített leírás');
  await admin.patch('/api/admin/services/sved', { price: 12000, durationMin: 60 });
  const cfg = await client(app.base).get('/api/config');
  assert.equal(cfg.bookingOpen, true);
});

test('regisztráció egyedi kódot ad; a kód csak a saját e-mail-címmel érvényes', async () => {
  const anna = client(app.base);
  const r = await anna.post('/api/auth/register', { name: 'Minta Anna', email: 'anna@teszt.hu', phone: '+36 30 111 2222', password: 'anna-jelszo-1', consent: true });
  assert.equal(r.status, 201);
  assert.match(r.account.code, /^LM-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  const bela = client(app.base);
  const r2 = await bela.post('/api/auth/register', { name: 'Minta Béla', email: 'bela@teszt.hu', phone: '+36 30 333 4444', password: 'bela-jelszo-1', consent: true });
  assert.notEqual(r2.account.code, r.account.code, 'mindenki egyedi kódot kap');
  const dupe = await client(app.base).post('/api/auth/register', { name: 'Minta Anna', email: 'anna@teszt.hu', phone: '+36 30 111 2222', password: 'masik-jelszo', consent: true });
  assert.equal(dupe.status, 409);
  const mine = await anna.post('/api/discount/validate', { code: r.account.code });
  assert.equal(mine.ok, true);
  assert.equal(mine.amount, 1000);
  const foreign = await bela.post('/api/discount/validate', { code: r.account.code });
  assert.equal(foreign.ok, false);
  assert.equal(foreign.reason, 'not_owner');
  const bad = await client(app.base).post('/api/discount/validate', { code: 'LM-NINCS-ILYEN' });
  assert.equal(bad.reason, 'invalid');
  // belépés
  const login = await client(app.base).post('/api/auth/login', { email: 'anna@teszt.hu', password: 'anna-jelszo-1' });
  assert.equal(login.status, 200);
  assert.equal(login.account.code, r.account.code);
});

test('webes foglalás kuponnal: levonás, admin látja, az időpont foglalttá válik; a kód másodszor nem váltható be', async () => {
  const date = nextWeekday(2);
  const anna = client(app.base);
  const login = await anna.post('/api/auth/login', { email: 'anna@teszt.hu', password: 'anna-jelszo-1' });
  const code = login.account.code;
  const before = await anna.get(`/api/availability?date=${date}&service=sved`);
  assert.ok(before.slots.find((s) => s.time === '10:00' && s.free));
  const b = await anna.post('/api/bookings', { serviceId: 'sved', date, time: '10:00', guest: { name: 'Minta Anna', email: 'anna@teszt.hu', phone: '+36 30 111 2222', note: 'Hátfájás' }, discountCode: code });
  assert.equal(b.status, 201, JSON.stringify(b));
  assert.equal(b.booking.price, 12000);
  assert.equal(b.booking.discount, 1000);
  assert.equal(b.booking.finalPrice, 11000);
  assert.ok(b.manageToken);
  const afterSlots = await anna.get(`/api/availability?date=${date}&service=sved`);
  assert.equal(afterSlots.slots.find((s) => s.time === '10:00').free, false);
  assert.equal(afterSlots.slots.find((s) => s.time === '09:30').free, false, 'átfedő kezdés sem szabad');
  assert.equal(afterSlots.slots.find((s) => s.time === '11:00').free, true);
  const list = await admin.get(`/api/admin/bookings?from=${date}&to=${date}`);
  const found = list.bookings.find((x) => x.ref === b.booking.ref);
  assert.ok(found, 'az adminban azonnal látszik');
  assert.equal(found.customer.name, 'Minta Anna');
  assert.equal(found.coupon, code);
  assert.equal(found.customerNote, 'Hátfájás');
  const again = await anna.post('/api/bookings', { serviceId: 'sved', date, time: '14:00', guest: { name: 'Minta Anna', email: 'anna@teszt.hu', phone: '+36 30 111 2222' }, discountCode: code });
  assert.equal(again.status, 400);
  assert.match(again.code, /coupon_(used|not-first)/);
  const notif = await admin.get('/api/admin/notifications');
  assert.ok(notif.notifications.some((n) => n.type === 'new_booking'));
});

test('dupla foglalás elleni védelem: 8 egyidejű kérésből pontosan 1 sikerül', async () => {
  const date = nextWeekday(3);
  const results = await Promise.all(Array.from({ length: 8 }, (_, i) =>
    client(app.base).post('/api/bookings', { serviceId: 'cellulit', date, time: '13:00', guest: { name: `Párhuzamos Vendég ${i}`, email: `p${i}@teszt.hu`, phone: `+36 30 555 00${10 + i}` } })));
  const ok = results.filter((r) => r.status === 201);
  const conflict = results.filter((r) => r.status === 409);
  assert.equal(ok.length, 1, JSON.stringify(results.map((r) => r.status)));
  assert.equal(conflict.length, 7);
  // átfedő, de nem azonos kezdésű időpont is elutasítva
  const overlap = await client(app.base).post('/api/bookings', { serviceId: 'tape', date, time: '13:30', guest: { name: 'Átfedő Vendég', email: 'atfedo@teszt.hu', phone: '+36 30 999 8888' } });
  assert.equal(overlap.status, 409);
});

test('admin kézi foglalás: megjelenik a weboldal foglalt időpontjai között, ütközőt nem enged', async () => {
  const date = nextWeekday(4);
  const r = await admin.post('/api/admin/bookings', { serviceId: 'kopolyozes', date, time: '15:00', customer: { name: 'Telefonos Vendég', phone: '+36 20 123 4567' }, adminNote: 'telefonon foglalt' });
  assert.equal(r.status, 201, JSON.stringify(r));
  assert.equal(r.booking.status, 'confirmed');
  const pub = await client(app.base).get(`/api/availability?date=${date}&service=sved`);
  assert.equal(pub.slots.find((s) => s.time === '15:00').free, false);
  const clash = await admin.post('/api/admin/bookings', { serviceId: 'sved', date, time: '15:30', customer: { name: 'Másik Vendég', phone: '+36 20 765 4321' } });
  assert.equal(clash.status, 409);
  // áthelyezés ütközésbe tiltva, szabad helyre engedve
  const r2 = await admin.post('/api/admin/bookings', { serviceId: 'sved', date, time: '11:00', customer: { name: 'Harmadik Vendég', phone: '+36 20 111 1111' } });
  const moveBad = await admin.patch(`/api/admin/bookings/${r2.booking.id}`, { time: '15:00' });
  assert.equal(moveBad.status, 409);
  const moveOk = await admin.patch(`/api/admin/bookings/${r2.booking.id}`, { time: '12:00' });
  assert.equal(moveOk.status, 200);
  const pub2 = await client(app.base).get(`/api/availability?date=${date}&service=sved`);
  assert.equal(pub2.slots.find((s) => s.time === '11:00').free, true, 'a régi időpont felszabadult');
  assert.equal(pub2.slots.find((s) => s.time === '12:00').free, false);
});

test('vendég lemondása (titkos hivatkozással) azonnal felszabadítja az időpontot és látszik az adminban', async () => {
  const date = nextWeekday(5);
  const c = client(app.base);
  const b = await c.post('/api/bookings', { serviceId: 'tape', date, time: '09:00', guest: { name: 'Lemondó Vendég', email: 'lemondo@teszt.hu', phone: '+36 30 222 3333' } });
  assert.equal(b.status, 201);
  const view = await c.post('/api/bookings/manage', { token: b.manageToken });
  assert.equal(view.booking.ref, b.booking.ref);
  const cancel = await c.post('/api/bookings/cancel', { token: b.manageToken, reason: 'Közbejött valami' });
  assert.equal(cancel.booking.status, 'cancelled');
  const slots = await c.get(`/api/availability?date=${date}&service=tape`);
  assert.equal(slots.slots.find((s) => s.time === '09:00').free, true);
  const adm = await admin.get(`/api/admin/bookings?from=${date}&to=${date}&status=cancelled`);
  assert.ok(adm.bookings.some((x) => x.ref === b.booking.ref && x.cancelReason === 'Közbejött valami'));
  const wrong = await c.post('/api/bookings/cancel', { token: 'nem-letezo-token-123456' });
  assert.equal(wrong.status, 404);
});

test('lemondáskor a kupon visszakerül, így az első (érvényes) foglalásnál újra beváltható', async () => {
  const bela = client(app.base);
  const login = await bela.post('/api/auth/login', { email: 'bela@teszt.hu', password: 'bela-jelszo-1' });
  const date = nextWeekday(6);
  const b1 = await bela.post('/api/bookings', { serviceId: 'tape', date, time: '10:00', guest: { name: 'Minta Béla', email: 'bela@teszt.hu', phone: '+36 30 333 4444' }, discountCode: login.account.code });
  assert.equal(b1.status, 201);
  const used = await bela.post('/api/discount/validate', { code: login.account.code });
  assert.equal(used.ok, false);
  await bela.post('/api/bookings/cancel', { token: b1.manageToken });
  const again = await bela.post('/api/discount/validate', { code: login.account.code });
  assert.equal(again.ok, true);
});

test('szabadnap: az adott napon nincs szabad időpont, és foglalás sem lehetséges', async () => {
  const date = nextWeekday(7);
  const t = await admin.post('/api/admin/timeoff', { dateFrom: date, reason: 'Szabadság' });
  assert.equal(t.status, 201);
  const slots = await client(app.base).get(`/api/availability?date=${date}&service=sved`);
  assert.ok(slots.slots.every((s) => !s.free));
  const b = await client(app.base).post('/api/bookings', { serviceId: 'sved', date, time: '10:00', guest: { name: 'Szabadnapos Vendég', email: 'szabad@teszt.hu', phone: '+36 30 444 5555' } });
  assert.equal(b.status, 409);
  const adm = await admin.post('/api/admin/bookings', { serviceId: 'sved', date, time: '10:00', customer: { name: 'Admin Vendég', phone: '+36 30 444 5556' } });
  assert.equal(adm.status, 409, 'adminból sem rögzíthető szabadnapra');
});

test('bevétel: csak a teljesített ÉS fizetett kezelések számítanak', async () => {
  const date = nextWeekday(8);
  const a = await admin.post('/api/admin/bookings', { serviceId: 'sved', date, time: '09:00', customer: { name: 'Fizető Vendég', phone: '+36 30 777 0001' } });
  const b = await admin.post('/api/admin/bookings', { serviceId: 'cellulit', date, time: '11:00', customer: { name: 'Nem Fizető Vendég', phone: '+36 30 777 0002' } });
  const c = await admin.post('/api/admin/bookings', { serviceId: 'tape', date, time: '13:00', customer: { name: 'Lemondó Vendég2', phone: '+36 30 777 0003' } });
  await admin.patch(`/api/admin/bookings/${a.booking.id}`, { status: 'completed', paid: true });
  await admin.patch(`/api/admin/bookings/${b.booking.id}`, { status: 'completed', paid: false });
  await admin.patch(`/api/admin/bookings/${c.booking.id}`, { status: 'cancelled' });
  const s = await admin.get(`/api/admin/stats?from=${date}&to=${date}`);
  assert.equal(s.range.total, 12000);
  assert.equal(s.range.count, 1);
  assert.equal(s.statusCounts.cancelled, 1);
  assert.deepEqual(s.byService, [{ name: 'Svéd wellnessmasszázs', count: 1, total: 12000 }]);
  const cust = await admin.get('/api/admin/customers?q=Fizető');
  assert.equal(cust.customers[0].visits, 1);
  assert.equal(cust.customers[0].spent, 12000);
});

test('CSV export: Excel-kompatibilis (BOM, pontosvessző), csak adminnak', async () => {
  const res = await admin.get('/api/admin/export/bookings.csv', { raw: true });
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /text\/csv/);
  const bytes = Buffer.from(await res.arrayBuffer());
  assert.deepEqual([...bytes.subarray(0, 3)], [0xef, 0xbb, 0xbf], 'UTF-8 BOM az Excelnek');
  const text = bytes.toString('utf8');
  assert.match(text, /^\uFEFFAzonosító;Dátum;Kezdés/);
  assert.ok(text.includes('Minta Anna'));
  const anon = await client(app.base).get('/api/admin/export/bookings.csv', { raw: true });
  assert.equal(anon.status, 401);
});

test('vendég munkamenet nem fér hozzá az admin API-hoz; kijelentkezés után az admin sem', async () => {
  const anna = client(app.base);
  await anna.post('/api/auth/login', { email: 'anna@teszt.hu', password: 'anna-jelszo-1' });
  const r = await anna.get('/api/admin/customers');
  assert.equal(r.status, 401);
  const tmp = client(app.base);
  const login = await tmp.post('/api/admin/login', { email: 'levente@teszt.hu', password: 'Nagyon-Titkos-123' });
  assert.equal(login.status, 200);
  assert.equal((await tmp.get('/api/admin/dashboard')).status, 200);
  await tmp.post('/api/admin/logout');
  assert.equal((await tmp.get('/api/admin/dashboard')).status, 401);
  const audit = await admin.get('/api/admin/audit');
  assert.ok(audit.entries.some((e) => e.action === 'login_failed'));
  assert.ok(audit.entries.some((e) => e.action === 'booking_create'));
});

test('kupon (admin): egyedi kód, felhasználási korlát és lejárat', async () => {
  const k = await admin.post('/api/admin/coupons', { code: 'tavasz10', discountType: 'percent', value: 10, maxUses: 1 });
  assert.equal(k.status, 201);
  const dup = await admin.post('/api/admin/coupons', { code: 'TAVASZ10', discountType: 'amount', value: 500 });
  assert.equal(dup.status, 409);
  const date = nextWeekday(9);
  const b = await client(app.base).post('/api/bookings', { serviceId: 'sved', date, time: '16:00', guest: { name: 'Kuponos Vendég', email: 'kupon@teszt.hu', phone: '+36 30 888 1111' }, discountCode: 'tavasz10' });
  assert.equal(b.status, 201, JSON.stringify(b));
  assert.equal(b.booking.discount, 1200);
  const b2 = await client(app.base).post('/api/bookings', { serviceId: 'sved', date, time: '14:00', guest: { name: 'Kuponos Vendég2', email: 'kupon2@teszt.hu', phone: '+36 30 888 2222' }, discountCode: 'TAVASZ10' });
  assert.equal(b2.status, 400);
  const list = await admin.get('/api/admin/coupons');
  const t = list.coupons.find((c) => c.code === 'TAVASZ10');
  assert.equal(t.used_count, 1);
  const red = await admin.get(`/api/admin/coupons/${t.id}/redemptions`);
  assert.equal(red.redemptions.length, 1);
  assert.ok(list.firstVisit.issued >= 2);
});
