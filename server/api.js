// API-végpontok. Jelenleg csak az állapot- és szolgáltatáslista működik;
// a többi végpont helye ki van jelölve, és egyértelműen jelzi, hogy még nem él.
import { SERVICES, STUDIO } from '../public/js/data.js';
import { config } from './config.js';

const json = (res, status, data) => {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(data));
};

const notYet = (res, what) =>
  json(res, 501, {
    ok: false,
    demo: true,
    message: `${what}: ez a funkció a backend-fejlesztési fázisban készül el. A weboldal jelenleg bemutató (demó) módban fut.`
  });

export async function handleApi(req, res, url) {
  const route = `${req.method} ${url.pathname}`;
  switch (route) {
    case 'GET /api/health':
      return json(res, 200, { ok: true, mode: config.mode, time: new Date().toISOString() });
    case 'GET /api/services':
      return json(res, 200, { ok: true, services: SERVICES, studio: STUDIO });

    // ---- Backend-fázisban megvalósítandó végpontok ----
    case 'POST /api/auth/register':      // regisztráció + egyedi kedvezménykód generálása
      return notYet(res, 'Regisztráció');
    case 'POST /api/auth/login':         // bejelentkezés
      return notYet(res, 'Bejelentkezés');
    case 'POST /api/discount/validate':  // kód ellenőrzése (egyszeri, csak első foglalás)
      return notYet(res, 'Kedvezménykód-ellenőrzés');
    case 'GET /api/availability':        // szabad időpontok (Google Naptárral egyeztetve)
      return notYet(res, 'Szabad időpontok lekérdezése');
    case 'POST /api/bookings':           // foglalás rögzítése + naptárbejegyzés
      return notYet(res, 'Időpontfoglalás');
    default:
      return json(res, 404, { ok: false, message: 'Ismeretlen API-végpont' });
  }
}
