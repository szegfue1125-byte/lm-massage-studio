// Beállítások környezeti változókból (Render / tárhely felületén adhatók meg).
// A backend-fázisban ide kerülnek pl.: DATABASE_URL, SESSION_SECRET,
// GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_CALENDAR_ID, SMTP_* stb.
export const config = {
  port: Number(process.env.PORT) || 3000,
  // Mindig minden hálózati interfészen figyel (Render, Docker és helyi gép esetén is ez kell).
  // Felülírható a BIND_HOST változóval; a gyakran rendszer által beállított HOST-ot szándékosan nem használjuk.
  host: process.env.BIND_HOST || '0.0.0.0',
  // 'demo' = nincs még valódi backend; a frontend helyben szimulál
  mode: process.env.APP_MODE || 'demo'
};
