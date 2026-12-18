// Beállítások (kulcs–érték, JSON). Az alapértékek szándékosan nem tartalmaznak kitalált nyitvatartást:
// amíg Levente nem állítja be a heti munkarendet, online nem foglalható időpont.
export const DEFAULT_SETTINGS = {
  schedule: { mon: [], tue: [], wed: [], thu: [], fri: [], sat: [], sun: [] }, // pl. [{ from: '09:00', to: '18:00' }]
  buffer_min: 0,            // szünet két kezelés között (perc)
  slot_step_min: 30,        // milyen sűrűn induljanak a választható időpontok
  lead_time_min: 120,       // legalább ennyivel előre lehet foglalni
  horizon_days: 60,         // ennyi napra előre lehet foglalni
  default_duration_min: 60, // ha egy kezelésnek még nincs megadva időtartama
  reminder_min: 60,         // közelgő kezelés értesítés ennyivel előtte
  auto_confirm: false,      // a webes foglalások azonnal "visszaigazolt" állapotba kerüljenek-e
  notify: { new_booking: true, cancelled: true, changed: true, reminder: true, new_customer: true },
  studio: { name: 'LM Massage Studio', phone: '+36 70 513 4971', address: '4400 Nyíregyháza, Tompa Mihály utca 15.' }
};

const PUBLIC_KEYS = new Set(Object.keys(DEFAULT_SETTINGS));

export async function getSettings(db) {
  const { rows } = await db.query('SELECT key, value FROM settings');
  const out = structuredClone(DEFAULT_SETTINGS);
  for (const r of rows) {
    try { out[r.key] = JSON.parse(r.value); } catch { /* hibás érték: alapérték marad */ }
  }
  return out;
}

export async function getSetting(db, key, fallback = null) {
  const { rows } = await db.query('SELECT value FROM settings WHERE key = ?', [key]);
  if (!rows[0]) return key in DEFAULT_SETTINGS ? structuredClone(DEFAULT_SETTINGS[key]) : fallback;
  try { return JSON.parse(rows[0].value); } catch { return fallback; }
}

export async function setSetting(db, key, value) {
  await db.query(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
    [key, JSON.stringify(value)]
  );
}

export const isEditableSetting = (k) => PUBLIC_KEYS.has(k);
