# LM Massage Studio – weboldal

*Relaxálj. Töltődj fel.*

Makai Levente masszázsstúdiójának weboldala (Nyíregyháza): bemutatkozás, szolgáltatások, galéria, kapcsolat, időpontfoglaló felület, valamint első látogatásos 1000 Ft-os kedvezményes popup regisztrációval és kedvezménykóddal.

> **Jelenlegi állapot: frontend + bemutató (demó) mód.**
> A regisztráció, a kedvezménykód és a foglalás **csak a böngészőben szimulált**: nem kerül szerverre, nincs valódi felhasználói fiók, és a Google Naptár-integráció még nem működik. Ezt az oldal minden érintett ponton jelzi.

## Indítás a saját gépen

Szükséges: [Node.js](https://nodejs.org) 20 vagy újabb (külső csomag nem kell).

```bash
npm start
```

Majd nyisd meg: <http://localhost:3000>

Ugyanazon a Wi-Fi-hálózaton telefonról is elérhető a gép helyi IP-címén (pl. `http://192.168.1.23:3000`).

## Élesítés (tárhelyre telepítés)

### A) Render.com (ajánlott, a későbbi backendhez is jó)
1. Töltsd fel a projektet egy GitHub-tárolóba.
2. A Render felületén: **New → Blueprint**, és válaszd ki a tárolót. A `render.yaml` mindent beállít (Node szerver, `npm start`, állapotellenőrzés: `/api/health`).
3. A Render ad egy `https://lm-massage-studio.onrender.com` jellegű címet; saját domain (pl. `lmmassagestudio.hu`) a Settings → Custom Domains menüben köthető be.

### B) Bármilyen statikus tárhely (Netlify, GitHub Pages, cPanel stb.)
A `public/` mappa tartalma önmagában is működő weboldal – feltölthető bármely tárhely gyökerébe. (Az `/api` végpontok ilyenkor nem élnek, de demó módban nincs is rájuk szükség.)

## Projektstruktúra

```
lm-massage-studio/
├─ public/                  ← a weboldal (ezt látják a vendégek)
│  ├─ index.html            ← kezdőoldal
│  ├─ adatkezeles.html      ← adatkezelési tájékoztató (tervezet, véglegesítendő!)
│  ├─ 404.html
│  ├─ manifest.webmanifest  ← telepíthető ikon, színek
│  ├─ css/styles.css        ← arculat: színek, betűk, elrendezés
│  ├─ js/
│  │  ├─ data.js            ← szolgáltatások, árak, időtartamok, elérhetőségek (ITT SZERKESZD)
│  │  ├─ api.js             ← adatréteg: most demó, később a szerver API-ját hívja
│  │  ├─ booking.js         ← foglalási varázsló
│  │  ├─ promo.js           ← kedvezményes popup + regisztráció + kódkártya
│  │  ├─ services.js, photos.js, store.js, ui.js, main.js
│  └─ assets/
│     ├─ img/               ← logó, lótusz, portré
│     │  └─ fotok/          ← IDE KERÜLNEK A SAJÁT FOTÓK (lásd FOTOK-NEVEI.txt)
│     └─ icons/             ← favicon, alkalmazásikonok
├─ server/                  ← Node.js szerver (függőség nélkül)
│  ├─ index.js              ← kiszolgálja a public/ mappát
│  ├─ api.js                ← /api/... végpontok (most: health, services; a többi kijelölve)
│  └─ config.js             ← környezeti beállítások
├─ admin/                   ← Levente admin-alkalmazásának (PWA) helye
├─ docs/ARCHITEKTURA.md     ← a teljes rendszer terve és a következő lépések
├─ render.yaml              ← Render telepítési leírás
└─ package.json
```

## Gyakori szerkesztések

- **Árak, időtartamok:** `public/js/data.js` → a szolgáltatásnál `price: 12000`, `duration: 60`. Az oldal automatikusan mindenhol frissül (kártyák, foglalás, összesítő, 1000 Ft levonása).
- **Fotók:** másold a képet a `public/assets/img/fotok/` mappába a `FOTOK-NEVEI.txt` szerinti névvel, és írd be a nevét a `fotok.json` listába.
- **Portré cseréje:** írd felül a `public/assets/img/levente-portre.jpg` fájlt (álló, 4:5 arány).
- **Popup újra megjelenítése (teszteléshez):** a böngésző fejlesztői eszközeiben töröld a `lmms.` kezdetű localStorage-bejegyzéseket.

## Bemutató kedvezménykódok

| Kód | Eredmény |
|---|---|
| `LM-DEMO-1000` | érvényes, 1000 Ft kedvezmény |
| `LM-USED-0001` | „már beváltották” hibaüzenet |
| `LM-VOLT-0002` | „csak az első foglalásnál” hibaüzenet |
| a regisztrációkor kapott kód | érvényes, egy demó foglalás után felhasználtnak számít |
