// A tiny database layer. The rest of the admin code was written for a
// `db.prepare(sql).bind(...).first() / .all() / .run()` style API. This file
// keeps that shape and runs it on Postgres (Neon over HTTPS in production).
//
// SQL uses `?` or `?1`-style placeholders. They are turned into `$1`, `$2`
// before the query is sent. Count and numeric columns come back as numbers.

const NUMBER_TYPES = new Set([20, 1700]); // int8, numeric

export function toPostgres(sql) {
  let out = "";
  let n = 0;
  let inString = false;
  for (let i = 0; i < sql.length; i += 1) {
    const ch = sql[i];
    if (inString) {
      out += ch;
      if (ch === "'") {
        if (sql[i + 1] === "'") {
          out += "'";
          i += 1;
        } else {
          inString = false;
        }
      }
      continue;
    }
    if (ch === "'") {
      inString = true;
      out += ch;
      continue;
    }
    if (ch === "?") {
      let j = i + 1;
      while (j < sql.length && sql[j] >= "0" && sql[j] <= "9") j += 1;
      if (j > i + 1) {
        out += `$${sql.slice(i + 1, j)}`;
        i = j - 1;
      } else {
        n += 1;
        out += `$${n}`;
      }
      continue;
    }
    out += ch;
  }
  return out;
}

function shape(result) {
  const fields = (result && result.fields) || [];
  const numeric = fields.filter((f) => NUMBER_TYPES.has(f.dataTypeID)).map((f) => f.name);
  const rows = ((result && result.rows) || []).map((row) => {
    if (!numeric.length) return row;
    const copy = { ...row };
    for (const name of numeric) {
      if (copy[name] != null) copy[name] = Number(copy[name]);
    }
    return copy;
  });
  return { rows, rowCount: result && result.rowCount != null ? Number(result.rowCount) : rows.length };
}

class Statement {
  constructor(db, sql, params = []) {
    this.db = db;
    this.sql = sql;
    this.params = params;
  }

  bind(...params) {
    return new Statement(this.db, this.sql, params);
  }

  async all() {
    const { rows, rowCount } = shape(await this.db.execute(toPostgres(this.sql), this.params));
    return { results: rows, success: true, meta: { changes: rowCount } };
  }

  async first() {
    const { rows } = shape(await this.db.execute(toPostgres(this.sql), this.params));
    return rows[0] || null;
  }

  async run() {
    const { rowCount } = shape(await this.db.execute(toPostgres(this.sql), this.params));
    return { success: true, meta: { changes: rowCount } };
  }
}

// `executor` has two functions:
//   execute(text, params) -> { rows, fields, rowCount }
//   transaction([{ text, params }, ...]) -> runs them as one transaction
export function createDb(executor) {
  const db = {
    execute: (text, params) => executor.execute(text, params),
    prepare(sql) {
      return new Statement(db, sql);
    },
    // Runs prepared statements together as one transaction.
    async batch(statements) {
      const list = statements.map((s) => ({ text: toPostgres(s.sql), params: s.params }));
      await executor.transaction(list);
      return list.map(() => ({ success: true }));
    },
    // Runs raw Postgres statements (already using $1 placeholders) in one transaction.
    async transaction(list) {
      return executor.transaction(list);
    },
  };
  return db;
}

export function neonExecutor(sql) {
  return {
    async execute(text, params) {
      return sql.query(text, params || []);
    },
    async transaction(list) {
      return sql.transaction((txn) => list.map((q) => txn.query(q.text, q.params || [])));
    },
  };
}

let cached = { url: "", db: null };
let injected = null;

// Tests and the local dev server call this to supply their own database.
// The live site never does.
export function useDatabase(db) {
  injected = db || null;
}

export function connectionString(env) {
  const source = env || (typeof process !== "undefined" ? process.env : {});
  return String(source.DATABASE_URL || source.POSTGRES_URL || "").trim();
}

// Returns the shared database, or null when no Postgres database is connected.
export async function getDb(env) {
  if (injected) return injected;
  const url = connectionString(env);
  if (!url) return null;
  if (cached.db && cached.url === url) return cached.db;
  const { neon } = await import("@neondatabase/serverless");
  const sql = neon(url, { fullResults: true });
  cached = { url, db: createDb(neonExecutor(sql)) };
  return cached.db;
}
