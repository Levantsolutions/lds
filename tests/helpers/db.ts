/**
 * A fresh, migrated Postgres database per test file.
 *
 * Needs a Postgres server: LESSUSAGE_TEST_DATABASE_URL (a role allowed to create
 * databases), defaulting to the local one this repository's dev setup uses.
 * CI runs one as a service. If none is reachable the tests fail and say so:
 * database tests are never skipped silently.
 */
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { createDb, migrate, readMigrations, type Db } from "../../packages/core/src/db";

const ADMIN_URL = process.env.LESSUSAGE_TEST_DATABASE_URL || "postgres://lessusage:lessusage@127.0.0.1:5432/postgres";
export const MIGRATIONS_DIR = join(__dirname, "../../db/migrations");

export interface TestDb {
  db: Db;
  url: string;
  drop(): Promise<void>;
}

export async function freshDb(): Promise<TestDb> {
  const name = `lu_test_${randomBytes(6).toString("hex")}`;
  const admin = await createDb(ADMIN_URL, { max: 1 });
  try {
    await admin.query(`CREATE DATABASE ${name}`);
  } catch (err) {
    await admin.end().catch(() => {});
    throw new Error(
      `The database tests need Postgres at ${ADMIN_URL.replace(/:[^:@/]+@/, ":***@")} (set LESSUSAGE_TEST_DATABASE_URL). ` +
        `Locally: pg_ctlcluster 16 main start. Cause: ${(err as Error).message}`,
    );
  }
  const url = new URL(ADMIN_URL);
  url.pathname = `/${name}`;
  const db = await createDb(url.toString(), { max: 4 });
  await migrate(db, readMigrations(MIGRATIONS_DIR));
  return {
    db,
    url: url.toString(),
    async drop() {
      await db.end();
      await admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
      await admin.end();
    },
  };
}
