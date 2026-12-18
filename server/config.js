// Beállítások környezeti változókból (Render / tárhely felületén adhatók meg).
// A backend-fázisban ide kerülnek pl.: DATABASE_URL, SESSION_SECRET,
// GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_CALENDAR_ID, SMTP_* stb.
export const config = {
  port: Number(process.env.PORT) || 3000,
  host: process.env.HOST || '0.0.0.0',
  // 'demo' = nincs még valódi backend; a frontend helyben szimulál
  mode: process.env.APP_MODE || 'demo'
};
