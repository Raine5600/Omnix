// A throwaway in-process Postgres (PGlite) for tests and the local dev server.
// It speaks the same SQL as Neon, so the admin code runs unchanged.
import { PGlite } from "@electric-sql/pglite";
import { createDb } from "../api/_lib/db.mjs";

export async function pgliteDb(dataDir) {
  const pg = dataDir ? new PGlite(dataDir) : new PGlite();
  await pg.waitReady;
  const executor = {
    async execute(text, params) {
      const result = await pg.query(text, params || []);
      return { rows: result.rows, fields: result.fields, rowCount: result.affectedRows ?? result.rows.length };
    },
    async transaction(list) {
      return pg.transaction(async (tx) => {
        const out = [];
        for (const q of list) {
          const result = await tx.query(q.text, q.params || []);
          out.push({ rows: result.rows, fields: result.fields, rowCount: result.affectedRows ?? result.rows.length });
        }
        return out;
      });
    },
  };
  const db = createDb(executor);
  db.pg = pg;
  return db;
}
