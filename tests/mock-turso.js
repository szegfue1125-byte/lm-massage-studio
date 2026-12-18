// Helyi tesztszerver, amely a Turso "Hrana over HTTP" (v2/pipeline) protokollját valósítja meg node:sqlite felett.
// Csak tesztekhez: így a Turso-driver (server/db/turso.js) valódi HTTP-forgalommal, párhuzamos kapcsolatokkal tesztelhető.
import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { randomBytes } from 'node:crypto';

export async function startMockTurso(file, token = 'teszt-token') {
  const streams = new Map();
  const open = () => {
    const c = new DatabaseSync(file);
    c.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 0;');
    return c;
  };
  const toCell = (v) => v === null || v === undefined ? { type: 'null' }
    : typeof v === 'number' ? (Number.isInteger(v) ? { type: 'integer', value: String(v) } : { type: 'float', value: v })
    : typeof v === 'bigint' ? { type: 'integer', value: v.toString() } : { type: 'text', value: String(v) };
  const fromArg = (a) => a.type === 'null' ? null : a.type === 'integer' ? Number(a.value) : a.type === 'float' ? Number(a.value) : a.value;

  const server = createServer(async (req, res) => {
    if (req.method !== 'POST' || req.url !== '/v2/pipeline') { res.writeHead(404); return res.end(); }
    if (req.headers.authorization !== `Bearer ${token}`) { res.writeHead(401); return res.end('unauthorized'); }
    const chunks = [];
    for await (const ch of req) chunks.push(ch);
    const body = JSON.parse(Buffer.concat(chunks).toString());
    let baton = body.baton;
    let conn = baton ? streams.get(baton) : null;
    if (baton && !conn) { res.writeHead(400); return res.end('stream expired'); }
    if (!conn) { conn = open(); baton = randomBytes(8).toString('hex'); streams.set(baton, conn); }
    const results = [];
    let closed = false;
    for (const r of body.requests) {
      if (r.type === 'close') {
        conn.close(); streams.delete(baton); closed = true;
        results.push({ type: 'ok', response: { type: 'close' } });
        continue;
      }
      try {
        const st = conn.prepare(r.stmt.sql);
        const args = (r.stmt.args || []).map(fromArg);
        const cols = st.columns().map((c) => ({ name: c.name, decltype: null }));
        let rows = [], info = { changes: 0, lastInsertRowid: null };
        if (cols.length) rows = st.all(...args).map((row) => cols.map((c) => toCell(row[c.name])));
        else info = st.run(...args);
        results.push({ type: 'ok', response: { type: 'execute', result: { cols, rows, affected_row_count: cols.length ? 0 : Number(info.changes), last_insert_rowid: info.lastInsertRowid == null ? null : String(info.lastInsertRowid) } } });
      } catch (e) {
        results.push({ type: 'error', error: { message: e.message, code: /locked|busy/i.test(e.message) ? 'SQLITE_BUSY' : 'SQLITE_ERROR' } });
        break;
      }
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ baton: closed ? null : baton, base_url: null, results }));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${server.address().port}`, token, close: () => new Promise((r) => { for (const c of streams.values()) try { c.close(); } catch {} server.close(r); }) };
}
