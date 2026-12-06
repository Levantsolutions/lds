#!/usr/bin/env node
// Local development stack: the whole site and API on http://localhost:8888,
// with a local Postgres database and a stand-in for Auth0, so the real sign-in
// code runs end to end without any outside account. Development only: none of
// this is deployed.
//
//   node scripts/dev-stack.mjs            then open http://localhost:8888
//   node scripts/dev-seed.mjs EMAIL       adds sample usage for that account
//
// The relay calls Anthropic only if ANTHROPIC_API_KEY is set. Stripe is off
// unless STRIPE_SECRET_KEY (a test key) is set.
import { build } from "esbuild";
import { randomBytes } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const ROOT = resolve(".");
const OUT = join(ROOT, ".dev/stack");
mkdirSync(OUT, { recursive: true });
await build({
  entryPoints: { "mock-oidc": "tests/support/mock-oidc.ts", "mock-github": "tests/support/mock-github.ts", db: "packages/core/src/db.ts" },
  outdir: OUT,
  bundle: true,
  platform: "node",
  format: "esm",
  packages: "external",
  outExtension: { ".js": ".mjs" },
  logLevel: "warning",
});
const { startMockOidc } = await import(pathToFileURL(join(OUT, "mock-oidc.mjs")).href);
const { startMockGitHub } = await import(pathToFileURL(join(OUT, "mock-github.mjs")).href);
const { createDb, migrate, readMigrations } = await import(pathToFileURL(join(OUT, "db.mjs")).href);

const ADMIN = process.env.LESSUSAGE_TEST_DATABASE_URL || "postgres://lessusage:lessusage@127.0.0.1:5432/postgres";
const DEV_URL = ADMIN.replace(/\/[^/]*$/, "/lessusage_dev");
const admin = await createDb(ADMIN, { max: 1 });
await admin.query("CREATE DATABASE lessusage_dev").catch(() => {});
await admin.end();
const db = await createDb(DEV_URL, { max: 1 });
const applied = await migrate(db, readMigrations(join(ROOT, "db/migrations")));
await db.end();
if (applied.length) console.log(`Dev database: applied ${applied.join(", ")}`);

const SITE = "http://localhost:8888";
const idp = await startMockOidc({ callbackUrl: `${SITE}/api/auth/callback`, port: 8899, host: "localhost" });

Object.assign(process.env, {
  LESSUSAGE_DATABASE_URL: DEV_URL,
  LESSUSAGE_SITE_URL: SITE,
  LESSUSAGE_AUTH0_DOMAIN: idp.issuer,
  LESSUSAGE_AUTH0_CLIENT_ID: idp.clientId,
  LESSUSAGE_AUTH0_CLIENT_SECRET: idp.clientSecret,
  LESSUSAGE_SESSION_SECRET: process.env.LESSUSAGE_SESSION_SECRET || randomBytes(32).toString("hex"),
  // Fixed for local development only, so dev keys keep working across restarts.
  LESSUSAGE_KEY_PEPPER: process.env.LESSUSAGE_KEY_PEPPER || "64657620706570706572206f6e6c79206e6f7420666f722070726f64756374696f6e",
});
console.log(`Stand-in Auth0 at ${idp.issuer} (development only)`);

// A stand-in GitHub serving tests/fixtures/demo-shop as demo-co/demo-shop, for the
// GitHub connector. The app key is made fresh each start: it only ever talks to the stand-in.
const gh = await startMockGitHub({ repoDir: join(ROOT, "tests/fixtures/demo-shop"), setupUrl: `${SITE}/api/github/connect`, port: 8898 });
const { generateKeyPairSync } = await import("node:crypto");
Object.assign(process.env, {
  GITHUB_APP_CLIENT_ID: "Iv-dev-only",
  GITHUB_APP_CLIENT_SECRET: "dev-only",
  GITHUB_APP_SLUG: "less-usage-dev",
  GITHUB_APP_PRIVATE_KEY: generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ type: "pkcs1", format: "pem" }).toString(),
  LESSUSAGE_DEV_GITHUB_URL: gh.url,
});
console.log(`Stand-in GitHub at ${gh.url} (development only)`);
await import("./dev-server.mjs");
