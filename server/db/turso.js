// Turso / libSQL driver – "Hrana over HTTP" (POST /v2/pipeline), külső csomag nélkül.
// Környezeti változók: TURSO_DATABASE_URL (libsql://… vagy https://…), TURSO_AUTH_TOKEN.

const toValue = (v) => {
  if (v === null || v === undefined) return { type: 'null' };
  if (typeof v === 'boolean') return { type: 'integer', value: v ? '1' : '0' };
  if (typeof v === 'number') return Number.isInteger(v) ? { type: 'integer', value: String(v) } : { type: 'float', value: v };
  if (typeof v === 'bigint') return { type: 'integer', value: v.toString() };
  return { type: 'text', value: String(v) };
};

const fromValue = (c) => {
  if (!c || c.type === 'null') return null;
  if (c.type === 'integer') return Number(c.value);
  if (c.type === 'float') return Number(c.value);
  if (c.type === 'blob') return c.base64 ?? c.value ?? null;
  return c.value;
};

export function createTursoDriver({ url, authToken, fetchImpl = fetch }) {
  const base = String(url).replace(/^libsql:\/\//, 'https://').replace(/\/+$/, '');

  const isBusy = (err) => /BUSY|LOCKED/i.test(String(err.code || '')) || /database is locked|SQLITE_BUSY/i.test(String(err.message || ''));

  async function pipeline(requests, baton = null, baseUrl = null) {
    let lastErr;
    for (let attempt = 0; attempt < 60; attempt++) {
      try {
        const res = await fetchImpl(`${baseUrl || base}/v2/pipeline`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${authToken}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ baton, requests })
        });
        if (!res.ok) {
          const text = await res.text().catch(() => '');
          const err = new Error(`Turso HTTP ${res.status}: ${text.slice(0, 300)}`);
          err.status = res.status;
          throw err;
        }
        const data = await res.json();
        const failed = (data.results || []).find((r) => r.type === 'error');
        if (failed) {
          const err = new Error(failed.error?.message || 'Turso hiba');
          err.code = failed.error?.code;
          throw err;
        }
        return data;
      } catch (err) {
        lastErr = err;
        // Tranzakción belül nem ismétlünk (azt a hívó kezeli). Kívül: zárolásnál (BUSY) és hálózati/5xx hibánál igen.
        if (baton) throw err;
        const network = !err.code && (!err.status || err.status >= 500 || err.status === 429);
        if (isBusy(err)) await new Promise((r) => setTimeout(r, 20 + Math.random() * 100));
        else if (network && attempt < 3) await new Promise((r) => setTimeout(r, 200 * (attempt + 1)));
        else throw err;
      }
    }
    throw lastErr;
  }

  const stmt = (sql, args = []) => ({ type: 'execute', stmt: { sql, args: args.map(toValue) } });

  const toResult = (r) => {
    const res = r.response.result;
    const cols = res.cols.map((c) => c.name);
    const rows = res.rows.map((row) => Object.fromEntries(row.map((cell, i) => [cols[i], fromValue(cell)])));
    return {
      rows,
      changes: Number(res.affected_row_count ?? 0),
      lastInsertRowid: res.last_insert_rowid == null ? null : Number(res.last_insert_rowid)
    };
  };

  return {
    kind: 'turso',
    durable: true,
    async query(sql, args) {
      const data = await pipeline([stmt(sql, args), { type: 'close' }]);
      return toResult(data.results[0]);
    },
    async exec(sql) {
      // több utasítás pontosvesszővel elválasztva (migrációkhoz)
      const parts = sql.split(/;\s*(?:\n|$)/).map((s) => s.trim()).filter(Boolean);
      await pipeline([...parts.map((s) => stmt(s)), { type: 'close' }]);
    },
    async transaction(fn) {
      let state = await pipeline([stmt('BEGIN IMMEDIATE')]);
      let baton = state.baton;
      let baseUrl = state.base_url || null;
      const conn = {
        async query(sql, args) {
          const data = await pipeline([stmt(sql, args)], baton, baseUrl);
          baton = data.baton;
          baseUrl = data.base_url || baseUrl;
          return toResult(data.results[0]);
        }
      };
      try {
        const out = await fn(conn);
        await pipeline([stmt('COMMIT'), { type: 'close' }], baton, baseUrl);
        return out;
      } catch (err) {
        await pipeline([stmt('ROLLBACK'), { type: 'close' }], baton, baseUrl).catch(() => {});
        throw err;
      }
    },
    close: async () => {}
  };
}
