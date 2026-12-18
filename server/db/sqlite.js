// Helyi SQLite driver (Node beépített node:sqlite modul) – fejlesztéshez és automatizált tesztekhez.
// Éles környezetben a Turso driver fut (turso.js); a két driver felülete azonos.
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export function createSqliteDriver(file) {
  if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');

  // Egyetlen kapcsolat van, ezért a tranzakciókat (és alattuk minden más lekérdezést) sorba állítjuk,
  // hogy két egyszerre futó kérés utasításai ne keveredhessenek össze.
  let chain = Promise.resolve();
  const lock = (fn) => {
    const run = chain.then(fn, fn);
    chain = run.catch(() => {});
    return run;
  };

  const run = (sql, args = []) => {
    const stmt = db.prepare(sql);
    const params = args.map((v) => (typeof v === 'boolean' ? Number(v) : v === undefined ? null : v));
    if (/^\s*(select|with|pragma)/i.test(sql) || /\breturning\b/i.test(sql)) {
      const rows = stmt.all(...params);
      return { rows, changes: rows.length, lastInsertRowid: null };
    }
    const r = stmt.run(...params);
    return { rows: [], changes: Number(r.changes), lastInsertRowid: r.lastInsertRowid == null ? null : Number(r.lastInsertRowid) };
  };

  const conn = { query: async (sql, args) => run(sql, args) };

  return {
    kind: 'sqlite',
    durable: file !== ':memory:',
    query: (sql, args) => lock(() => run(sql, args)),
    exec: (sql) => lock(() => db.exec(sql)),
    transaction: (fn) => lock(async () => {
      db.exec('BEGIN IMMEDIATE');
      try {
        const out = await fn(conn);
        db.exec('COMMIT');
        return out;
      } catch (err) {
        try { db.exec('ROLLBACK'); } catch { /* már lezárult */ }
        throw err;
      }
    }),
    close: async () => db.close()
  };
}
