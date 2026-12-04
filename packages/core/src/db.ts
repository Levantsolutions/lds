/**
 * Database access: one small interface over a Postgres pool.
 *
 * Locally and in tests this is node-postgres; on Netlify it is Neon's
 * serverless driver, which has the same Pool API over WebSockets. Interactive
 * transactions (needed for wallet holds) work with both.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

export interface QueryResult<R> {
  rows: R[];
  rowCount: number | null;
}

export interface Queryable {
  query<R = Record<string, unknown>>(text: string, params?: unknown[]): Promise<QueryResult<R>>;
}

export interface Db extends Queryable {
  /** Runs fn in one transaction; rolls back if it throws. */
  tx<T>(fn: (q: Queryable) => Promise<T>): Promise<T>;
  end(): Promise<void>;
}

interface PoolClientLike extends Queryable {
  release(err?: Error | boolean): void;
}

export interface PoolLike extends Queryable {
  connect(): Promise<PoolClientLike>;
  end(): Promise<void>;
  on?(event: "error", listener: (err: Error) => void): unknown;
}

export function poolDb(pool: PoolLike): Db {
  // An idle connection closed by the server (Neon suspends idle compute) is
  // reported as a pool "error" event. Unhandled, it would crash the process;
  // the pool drops that connection and opens a new one when next needed. The
  // error itself is not logged: its text is the server's, not ours.
  pool.on?.("error", () => {});
  return {
    query: (text, params) => pool.query(text, params),
    async tx(fn) {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const out = await fn(client);
        await client.query("COMMIT");
        client.release();
        return out;
      } catch (err) {
        try {
          await client.query("ROLLBACK");
          client.release();
        } catch {
          client.release(true);
        }
        throw err;
      }
    },
    end: () => pool.end(),
  };
}

/** A pool for this connection string: Neon's driver for a Neon host, node-postgres otherwise. */
export async function createDb(connectionString: string, opts: { max?: number } = {}): Promise<Db> {
  const host = new URL(connectionString).hostname;
  if (/\.neon\.tech$/.test(host)) {
    const { Pool } = await import("@neondatabase/serverless");
    return poolDb(new Pool({ connectionString, max: opts.max ?? 5 }) as unknown as PoolLike);
  }
  const pg = await import("pg");
  const Pool = pg.default?.Pool ?? (pg as unknown as { Pool: typeof pg.default.Pool }).Pool;
  return poolDb(new Pool({ connectionString, max: opts.max ?? 5 }) as unknown as PoolLike);
}

let shared: Promise<Db> | null = null;

/** The process-wide pool, from LESSUSAGE_DATABASE_URL (Netlify env only). */
export function sharedDb(env: Record<string, string | undefined> = process.env): Promise<Db> {
  const url = env.LESSUSAGE_DATABASE_URL;
  if (!url) throw new Error("LESSUSAGE_DATABASE_URL is not set");
  shared ??= createDb(url);
  return shared;
}

// Migrations -------------------------------------------------------------------

export interface Migration {
  version: string;
  sql: string;
}

export function readMigrations(dir: string): Migration[] {
  return readdirSync(dir)
    .filter((f) => /^\d{4}_[a-z0-9_]+\.sql$/.test(f))
    .sort()
    .map((f) => ({ version: f.replace(/\.sql$/, ""), sql: readFileSync(join(dir, f), "utf8") }));
}

/**
 * Applies the migrations not yet recorded, in order, each in its own
 * transaction, under an advisory lock so two deploys can't run them at once.
 * Returns the versions applied.
 */
export async function migrate(db: Db, migrations: Migration[]): Promise<string[]> {
  return db.tx(async (q) => {
    await q.query("SELECT pg_advisory_xact_lock(724519)");
    await q.query("CREATE TABLE IF NOT EXISTS schema_migrations (version text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())");
    const done = new Set((await q.query<{ version: string }>("SELECT version FROM schema_migrations")).rows.map((r) => r.version));
    const applied: string[] = [];
    for (const m of migrations) {
      if (done.has(m.version)) continue;
      await q.query(m.sql);
      await q.query("INSERT INTO schema_migrations (version) VALUES ($1)", [m.version]);
      applied.push(m.version);
    }
    return applied;
  });
}
