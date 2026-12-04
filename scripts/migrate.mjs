#!/usr/bin/env node
// Applies pending database migrations (db/migrations/*.sql) to LESSUSAGE_DATABASE_URL.
//
// Run by the Netlify build before publishing, so code and schema ship together.
// Without LESSUSAGE_DATABASE_URL (a branch deploy with no database yet, or a
// local build) it says so and exits 0, unless --require is given.
import { build } from "esbuild";
import { mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const url = process.env.LESSUSAGE_DATABASE_URL;
if (!url) {
  if (process.argv.includes("--require")) {
    console.error("LESSUSAGE_DATABASE_URL is not set; no migrations were run.");
    process.exit(1);
  }
  console.log("Migrations: LESSUSAGE_DATABASE_URL is not set, so none were run.");
  process.exit(0);
}

const out = join(ROOT, ".dev/migrate");
mkdirSync(out, { recursive: true });
await build({
  entryPoints: [join(ROOT, "packages/core/src/db.ts")],
  outfile: join(out, "db.mjs"),
  bundle: true,
  platform: "node",
  format: "esm",
  packages: "external",
  logLevel: "warning",
});
const { createDb, migrate, readMigrations } = await import(pathToFileURL(join(out, "db.mjs")).href);

const db = await createDb(url, { max: 1 });
try {
  const applied = await migrate(db, readMigrations(join(ROOT, "db/migrations")));
  console.log(applied.length ? `Migrations applied: ${applied.join(", ")}` : "Migrations: the database is up to date.");
} catch (err) {
  // The message from Postgres names the statement, never a row of data; the connection string is not printed.
  console.error(`Migrations failed: ${err.message}`);
  process.exitCode = 1;
} finally {
  await db.end();
}
