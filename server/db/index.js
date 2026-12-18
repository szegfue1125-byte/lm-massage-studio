// Adatbázis-kapcsolat kiválasztása és migrációk futtatása.
//  - TURSO_DATABASE_URL + TURSO_AUTH_TOKEN megadva  → Turso (tartós, éles)
//  - különben helyi SQLite fájl (DATABASE_FILE, alapból ./data/lm.db) → fejlesztés / teszt.
//    Renderen az ingyenes csomag fájlrendszere NEM tartós, ezért ott ez csak ideiglenes!
import { resolve } from 'node:path';
import { createSqliteDriver } from './sqlite.js';
import { createTursoDriver } from './turso.js';
import { MIGRATIONS } from './migrations.js';

export const nowIso = () => new Date().toISOString();

export async function openDatabase(env = process.env) {
  let db;
  if (env.TURSO_DATABASE_URL) {
    if (!env.TURSO_AUTH_TOKEN) throw new Error('TURSO_AUTH_TOKEN hiányzik');
    db = createTursoDriver({ url: env.TURSO_DATABASE_URL, authToken: env.TURSO_AUTH_TOKEN });
  } else {
    const file = env.DATABASE_FILE === ':memory:' ? ':memory:' : resolve(env.DATABASE_FILE || 'data/lm.db');
    db = createSqliteDriver(file);
    // Helyi fájl csak akkor számít tartósnak, ha ezt kifejezetten jelezzük (pl. saját szerveren, tartós lemezen).
    db.durable = env.DATABASE_DURABLE === '1';
  }
  await migrate(db);
  return db;
}

export async function migrate(db) {
  await db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (id INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL)`);
  const done = new Set((await db.query('SELECT id FROM schema_migrations')).rows.map((r) => Number(r.id)));
  const applied = [];
  for (const m of MIGRATIONS) {
    if (done.has(m.id)) continue;
    if (m.sql) await db.exec(m.sql);
    if (m.seed) await m.seed((sql, args) => db.query(sql, args), nowIso());
    await db.query('INSERT INTO schema_migrations (id, name, applied_at) VALUES (?, ?, ?)', [m.id, m.name, nowIso()]);
    applied.push(`${m.id}_${m.name}`);
  }
  if (applied.length) console.log('Migrációk lefutottak:', applied.join(', '));
  return applied;
}
