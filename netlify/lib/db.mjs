/* The only file that knows which database this is. Modelled on Badger SPILL's netlify/lib/db.mjs.
 *
 *   DEPLOYED  Netlify Database through @netlify/database (its pg-compatible pool).
 *   LOCAL     PGlite — Postgres compiled to WebAssembly, in-process — when LOCAL_DB=pglite: the dev
 *             server and every test. The same migrations run on boot, so a green local run is
 *             evidence about the deployed SQL, not about a stand-in.
 *
 * With neither, every route that needs the database answers 503 config.missing: production fails
 * closed. PGlite is never bundled into the deployed function (netlify.toml external_node_modules).
 *
 * Handlers use q(text, params) and tx(fn). Values are always parameters ($1, $2 …).
 */

import { readdirSync, readFileSync, existsSync, statSync } from "node:fs";
import path from "node:path";
import url from "node:url";

const HERE = path.dirname(url.fileURLToPath(import.meta.url));
export const MIGRATIONS_DIR = path.resolve(HERE, "..", "database", "migrations");

let adapter = null;

const shape = (r) => ({ rows: r.rows || [], rowCount: r.rowCount ?? r.affectedRows ?? (r.rows || []).length });

function pgAdapter(pool) {
  return {
    kind: "pg",
    query: async (text, params = []) => shape(await pool.query(text, params)),
    async transaction(fn) {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const out = await fn({ query: async (t, p = []) => shape(await client.query(t, p)) });
        await client.query("COMMIT");
        return out;
      } catch (err) {
        try { await client.query("ROLLBACK"); } catch { /* connection may be gone */ }
        throw err;
      } finally {
        client.release();
      }
    },
    async end() { await pool.end(); },
  };
}

function pgliteAdapter(db) {
  return {
    kind: "pglite",
    query: async (text, params = []) => shape(await db.query(text, params)),
    transaction: (fn) => db.transaction((t) => fn({ query: async (q, p = []) => shape(await t.query(q, p)) })),
    exec: (sql) => db.exec(sql),
    end: () => db.close(),
  };
}

/* A fresh in-memory database with every migration applied. Tests take one each. */
export async function freshPglite(dir) {
  const { PGlite } = await import("@electric-sql/pglite");
  const db = dir ? new PGlite(dir) : new PGlite();
  await db.waitReady;
  const a = pgliteAdapter(db);
  await migrate(a);
  return a;
}

/* Short pool idle timeouts, adopted 11 December 2026: an idle pooled client closes after
 * 10 seconds, well inside the database's five-minute suspend window, and does not keep the
 * process alive on its own. getDatabase accepts only connectionString/debug, so the values
 * are pinned on the constructed pool; pg-pool reads pool.options when a client is released,
 * so pinning after construction takes effect for every later release. Live requests are
 * unchanged: a busy client is never timed out by this, only an idle one is closed sooner. */
export function pinPoolIdleTimeout(pool) {
  pool.options ??= {};
  pool.options.idleTimeoutMillis = 10000;
  pool.options.allowExitOnIdle = true;
  return pool;
}

async function createAdapter() {
  if (process.env.LOCAL_DB === "pglite") return freshPglite(process.env.LOCAL_DB_DIR || undefined);
  if (process.env.NETLIFY_DB_URL || process.env.NETLIFY_DATABASE_URL) {
    const { getDatabase } = await import("@netlify/database");
    /* The string is handed over explicitly (28 November 2026, fallback rehearsal F3): the
       no-argument call finds its configuration only inside the Netlify runtime and throws
       MissingDatabaseConnectionError anywhere else, so as shipped this site could not run
       against a fallback database at all. The package prefers a supplied string over the
       same variables it reads itself, so on Netlify the pool is built from the same string
       either way. */
    const connectionString = process.env.NETLIFY_DATABASE_URL || process.env.NETLIFY_DB_URL;
    return pgAdapter(pinPoolIdleTimeout(getDatabase({ connectionString }).pool));
  }
  throw Object.assign(new Error("No database is configured."), { code: "config.missing" });
}

export function getAdapter() {
  if (!adapter) adapter = createAdapter().catch((e) => { adapter = null; throw e; });
  return adapter;
}

/* Tests and the dev server install their own. */
export function useAdapter(a) { adapter = Promise.resolve(a); }

export async function q(text, params = []) { return (await getAdapter()).query(text, params); }
export async function one(text, params = []) { return (await q(text, params)).rows[0] || null; }
export async function many(text, params = []) { return (await q(text, params)).rows; }

const RETRYABLE = new Set(["40001", "40P01"]);

/* fn(tx) in one transaction, retried on a serialization failure or deadlock. Nothing that leaves
   the database (mail, fetch) happens inside fn: that is what the outbox is for. */
export async function tx(fn) {
  const a = await getAdapter();
  for (let attempt = 1; ; attempt++) {
    try {
      return await a.transaction(async (raw) => fn({
        query: raw.query,
        one: async (t, p) => (await raw.query(t, p)).rows[0] || null,
        many: async (t, p) => (await raw.query(t, p)).rows,
      }));
    } catch (err) {
      if (attempt < 3 && RETRYABLE.has(err?.code)) continue;
      throw err;
    }
  }
}

const MIGRATION_DIR = /^\d+_[a-z0-9_-]+$/;
const MIGRATION_FILE = /^\d+_[a-z0-9_-]+\.sql$/;

/* Every migration in the folder, in order, in the two forms Netlify's copy step takes
 * (netlify/plugins/migrations-guard/check.js, migrationsIn): a numbered folder holding
 * migration.sql, or a flat numbered .sql file. The name is the form without its suffix —
 * the same name either way — so a flat file is applied and recorded exactly as a folder
 * is, and a folder without its migration.sql, or any other entry, is not a migration. */
export function migrationFiles(dir = MIGRATIONS_DIR) {
  if (!existsSync(dir)) return [];
  const out = [];
  for (const entry of readdirSync(dir).sort()) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) {
      if (MIGRATION_DIR.test(entry) && existsSync(path.join(full, "migration.sql"))) out.push({ name: entry, file: path.join(full, "migration.sql") });
    } else if (MIGRATION_FILE.test(entry)) {
      out.push({ name: entry.replace(/\.sql$/, ""), file: full });
    }
  }
  return out;
}

/* Every migration, in order. Each is idempotent; bss_migrations records what ran. */
export async function migrate(a) {
  const run = (sql) => (a.exec ? a.exec(sql) : a.query(sql));
  await run("CREATE TABLE IF NOT EXISTS bss_migrations (name TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())");
  for (const m of migrationFiles()) {
    await run(readFileSync(m.file, "utf8"));
    await a.query("INSERT INTO bss_migrations (name) VALUES ($1) ON CONFLICT (name) DO NOTHING", [m.name]);
  }
}
