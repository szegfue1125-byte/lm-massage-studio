# LM Massage Studio – weboldal, foglalási rendszer és adminalkalmazás

*Relaxálj. Töltődj fel.*

Egyetlen Node.js alkalmazás (külső függőség nélkül), amely kiszolgálja:

| Felület | Cím | Leírás |
|---|---|---|
| Weboldal | `/` | bemutatkozás, szolgáltatások, online időpontfoglalás, regisztráció + 1000 Ft-os első foglalási kód |
| Foglalásom | `/foglalasom.html#…` | a vendég a foglaláskor kapott titkos hivatkozással megnézheti és lemondhatja az időpontját |
| Adminalkalmazás (PWA) | `/admin/` | Levente telefonra telepíthető kezelőfelülete |
| API | `/api/…`, `/api/admin/…` | publikus és védett (admin) végpontok |

A weboldal és az adminalkalmazás **ugyanazt az adatbázist és ugyanazt a szervert** használja: egy webes foglalás azonnal megjelenik az adminban, az adminban rögzített foglalás pedig azonnal foglalttá teszi az időpontot a weboldalon.

## Adatbázis

| Környezet | Adatbázis | Tartós? |
|---|---|---|
| Éles (Render) | **Turso** (felhőbeli SQLite, HTTP-protokoll) – `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN` | igen |
| Helyi fejlesztés / teszt | SQLite fájl (`data/lm.db`, Node beépített `node:sqlite`) | csak helyben |

Az ingyenes Render-szolgáltatás lemeze **nem tartós** (újraindításkor törlődik), ezért élesben Turso kell. Amíg nincs bekötve, a szerver ezt jelzi: a weboldalon az online foglalás ki van kapcsolva, és admin-fiók sem hozható létre.

A migrációk indításkor automatikusan lefutnak (`server/db/migrations.js`, verziókövetve a `schema_migrations` táblában).

## Indítás helyben

```bash
npm start            # http://localhost:3000  (helyi SQLite: data/lm.db)
npm test             # 22 automatizált teszt
```

Helyi próbához, hogy a foglalás is működjön: `DATABASE_DURABLE=1 ADMIN_SETUP_CODE=valami npm start`, majd `/admin/`.

## Környezeti változók

| Változó | Kötelező | Leírás |
|---|---|---|
| `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN` | élesben igen | tartós adatbázis |
| `ADMIN_SETUP_CODE` | első indításkor | egyszer használható kód az admin-fiók létrehozásához (Render generálja) |
| `PUBLIC_BASE_URL` | Google-hoz | pl. `https://lm-massage-studio.onrender.com` |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | nem | Google Naptár-integráció bekapcsolása |
| `PUSH_CONTACT` | nem | `mailto:` cím a push-szolgáltatók felé |
| `BOOKING_RATE_LIMIT` | nem | webes foglalás / IP / óra (alap: 10) |

## Biztonság

- Admin: külön fiók, **scrypt** jelszó-hash, munkamenet-süti (`HttpOnly`, `Secure`, `SameSite=Strict`), a munkamenet-azonosító csak hash-elve tárolva.
- Minden módosító kérés CSRF-fejlécet (`X-LM-Request`) és azonos eredetet követel; szigorú Content-Security-Policy.
- Belépés / regisztráció / foglalás sebességkorlátozva; sikertelen belépések naplózva.
- Minden admin-művelet naplózva (`audit_log`), a vendégadatok csak bejelentkezett adminnak érhetők el.
- Dupla foglalás ellen: szerveroldali ütközésvizsgálat + atomikus, feltételes beszúrás tranzakcióban (`BEGIN IMMEDIATE`), párhuzamos kérésekkel tesztelve.
- Kedvezménykód: szerveren generált, vendéghez kötött, egyszer beváltható, csak az első foglaláshoz; a beváltás a foglalással egy tranzakcióban történik, lemondáskor visszaáll.
- Biztonsági mentés: az adminban letölthető teljes JSON-mentés; a Turso ingyenes csomagja időpontra visszaállítást is ad.

## Google Naptár (előkészítve)

1. Google Cloud Console → új projekt → *Google Calendar API* engedélyezése.
2. *OAuth consent screen* (External, tesztfelhasználó: Levente Google-fiókja), majd *Credentials → OAuth client ID → Web application*.
3. Engedélyezett átirányítási cím: `https://lm-massage-studio.onrender.com/api/admin/google/callback`.
4. A Renderen add meg: `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`.
5. Adminalkalmazás → Beállítások → *Összekapcsolás a Google Naptárral*.

Ezután a foglalások bekerülnek Levente naptárába (módosítás, lemondás is), a naptár saját elfoglaltságai pedig nem foglalhatók a weboldalon.

## Projektstruktúra

```
server/
  index.js            HTTP-szerver, statikus fájlok, biztonsági fejlécek
  db/                 sqlite.js, turso.js (driverek), migrations.js, index.js
  lib/                auth, availability, bookings, settings, notify, push, google, time, http
  routes/public.js    weboldal API
  routes/admin.js     védett admin API
  jobs.js             közelgő kezelés emlékeztető
public/
  index.html, foglalasom.html, adatkezeles.html, css/, js/, assets/
  admin/              PWA: index.html, admin.css, js/, sw.js, manifest.webmanifest
tests/                node:test tesztek (+ Turso-protokoll tesztszerver)
docs/ARCHITEKTURA.md  rendszerterv
```
