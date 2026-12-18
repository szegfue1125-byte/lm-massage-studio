// Beállítások környezeti változókból (a Render "Environment" oldalán adhatók meg).
//   PORT, BIND_HOST                     – hálózat
//   TURSO_DATABASE_URL, TURSO_AUTH_TOKEN – tartós éles adatbázis (Turso)
//   DATABASE_FILE, DATABASE_DURABLE      – helyi SQLite fájl (fejlesztés / saját szerver)
//   ADMIN_SETUP_CODE                     – egyszeri kód az első adminisztrátori fiók létrehozásához
//   GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, PUBLIC_BASE_URL – Google Naptár-integráció
//   PUSH_CONTACT                         – kapcsolattartó cím a push-szolgáltatók felé (mailto:…)
export const config = {
  port: Number(process.env.PORT) || 3000,
  // Mindig minden hálózati interfészen figyel; a gyakran rendszer által beállított HOST-ot szándékosan nem használjuk.
  host: process.env.BIND_HOST || '0.0.0.0'
};
