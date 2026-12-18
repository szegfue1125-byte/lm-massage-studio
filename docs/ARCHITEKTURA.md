# LM Massage Studio – rendszerterv

## Cél
Egy közös rendszer, amely három felületet szolgál ki ugyanabból az adatbázisból:
1. **Vendégoldali weboldal** – bemutatkozás, szolgáltatások, online foglalás, regisztráció, kedvezmény.
2. **Szerver (API)** – üzleti szabályok, adatbázis, Google Naptár-szinkron, e-mailek.
3. **Levente admin-alkalmazása (PWA)** – telefonra telepíthető naptár- és vendégkezelő.

## Állapot (2026. december)
- ✅ Weboldal, admin PWA, publikus és admin API, adatbázis-réteg (SQLite / Turso), migrációk, kuponok, push, automatizált tesztek.
- ⏳ Turso-adatbázis bekötése a Renderen (fiók + két környezeti változó).
- ⏳ Google Naptár: kód kész, Google Cloud OAuth-kliens létrehozása szükséges.
- ⏳ E-mailes visszaigazolás a vendégnek: még nincs (e-mail-küldő szolgáltatás kell, pl. Resend).

## Miért így épül fel
- A **weboldal** sima HTML/CSS/JavaScript modulokból áll: gyors, minden böngészőben fut, bármilyen tárhelyre feltehető, és nem igényel újraírást a backend bekötésekor.
- Minden üzleti művelet a `public/js/api.js` modulon megy át. Most `DEMO_MODE = true` (böngészőben szimulál); élesítéskor `false`, és a modul a szerver `/api/...` végpontjait hívja. **A felület kódjához nem kell hozzányúlni.**
- A **szerver** jelenleg függőség nélküli Node.js; az API végpontjai (`server/api.js`) már ki vannak jelölve, és jelenleg 501-es „még nem elérhető” választ adnak.

## Backend-fázis – javasolt lépések
| # | Feladat | Javasolt eszköz |
|---|---|---|
| 1 | Adatbázis | PostgreSQL (Render Postgres vagy Supabase) |
| 2 | Regisztráció, bejelentkezés | jelszó-hash (argon2/bcrypt), httpOnly munkamenet-süti, e-mail-megerősítés |
| 3 | Kedvezménykód | szerveren generált egyedi kód, vendéghez kötve; beváltás tranzakcióban |
| 4 | Foglalás | szabad időpontok számítása nyitvatartás + meglévő foglalások + Google Naptár alapján |
| 5 | Google Naptár (kétirányú) | Google Calendar API (OAuth, Levente fiókja): új foglalás → esemény; Levente saját eseményei → foglalt idősáv |
| 6 | Értesítések | visszaigazoló e-mail a vendégnek és Leventének (pl. Resend / SMTP) |
| 7 | Admin PWA | `/admin` – napi/heti/havi naptár, vendégek, módosítás, lemondás, kézi rögzítés |

## Adatmodell (vázlat)
- **customers**: id, név, e-mail (egyedi), telefon, jelszó-hash, létrehozva
- **services**: id, név, leírás, időtartam (perc), ár (Ft), aktív
- **discount_codes**: id, kód (egyedi), customer_id (egyedi), összeg = 1000, felhasználva (időpont), booking_id
- **bookings**: id, customer_id, service_id, kezdés, befejezés, állapot (függő/megerősített/lemondva), megjegyzés, kedvezmény (Ft), google_event_id
- **opening_hours / blocked_times**: nyitvatartás és szabadságok

## Kedvezménykód-szabályok (szerveroldalon kötelező!)
- Minden regisztrált vendég pontosan **egy** egyedi kódot kap (regisztrációkor a szerver generálja).
- A kód **csak a saját fiókjával** és **csak az első foglalásánál** váltható be.
- A beváltás **egyetlen adatbázis-tranzakcióban** történik a foglalással (versenyhelyzet ellen: `UPDATE … WHERE used_at IS NULL`).
- Érvénytelen / felhasznált / nem első foglalás esetén a szerver hibakódot ad, a felület a megfelelő üzenetet mutatja (`invalid`, `used`, `not-first` – ezeket a weboldal már kezeli).
- A böngészőben futó ellenőrzés csak kényelmi funkció; a döntés mindig a szerveré.

## API-szerződés (amit a weboldal már most vár)
| Végpont | Kérés | Válasz |
|---|---|---|
| `POST /api/auth/register` | name, email, phone, password | `{ account: { name, email, phone, code } }` |
| `POST /api/discount/validate` | code | `{ ok: true, code, amount }` vagy `{ ok: false, reason }` |
| `GET /api/availability?date=YYYY-MM-DD` | – | `[{ time: "09:00", free: true }, …]` |
| `POST /api/bookings` | serviceId, date, time, guest, discountCode | `{ ok: true, bookingId }` |
