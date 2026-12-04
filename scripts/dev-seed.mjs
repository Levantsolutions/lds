#!/usr/bin/env node
// Development only: adds SAMPLE usage (clearly not real) to one local account,
// so the console can be looked at with something in it. Refuses to run against
// anything but the local dev database.
//
//   node scripts/dev-seed.mjs you@example.test
import pg from "pg";

const email = process.argv[2];
if (!email) {
  console.error("usage: dev-seed.mjs EMAIL (sign in once at http://localhost:8888 first)");
  process.exit(2);
}
const url = (process.env.LESSUSAGE_TEST_DATABASE_URL || "postgres://lessusage:lessusage@127.0.0.1:5432/postgres").replace(/\/[^/]*$/, "/lessusage_dev");
if (!/@(127\.0\.0\.1|localhost)(:\d+)?\/lessusage_dev$/.test(url)) throw new Error("dev-seed only runs against the local lessusage_dev database");
const client = new pg.Client({ connectionString: url });
await client.connect();
const { rows } = await client.query("SELECT id FROM users WHERE lower(email) = lower($1)", [email]);
if (!rows[0]) throw new Error(`No local account for ${email}; sign in once first.`);
const userId = rows[0].id;

let seed = 7;
const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
await client.query("BEGIN");
await client.query("DELETE FROM usage_events WHERE user_id = $1", [userId]);
let n = 0;
for (let d = 34; d >= 0; d--) {
  const weekend = [0, 6].includes(new Date(Date.now() - d * 86_400_000).getDay());
  const count = Math.round((weekend ? 1 : 5) * rand() * 1.6);
  for (let k = 0; k < count; k++) {
    const write = rand() < 0.22;
    const input = Math.round(write ? 6_000 + rand() * 22_000 : 18_000 + rand() * (rand() < 0.1 ? 260_000 : 70_000));
    const output = Math.round(write ? 900 + rand() * 3_500 : 250 + rand() * 1_100);
    const ok = rand() > 0.06;
    const ts = new Date(Date.now() - d * 86_400_000 - rand() * 9 * 3_600_000);
    const cost = ok ? Math.round(write ? input * 2.5 + output * 12.5 : input * 0.125 + output * 0.625) : 0;
    await client.query(
      `INSERT INTO usage_events (user_id, ts, mode, provider, model, status, error_code, funding, input_units, output_units, calls, provider_cost_micros, cost_micros, duration_ms, prompt_version)
       VALUES ($1, $2, $3, 'anthropic', $4, $5, $6, 'trial', $7, $8, $9, $10, $11, $12, 'sample')`,
      [userId, ts, write ? "code_write" : "bulk_read", write ? "claude-sonnet-5-5" : "claude-haiku-5-5", ok ? 200 : 503, ok ? null : "provider_busy", ok ? input : 0, ok ? output : 0, write ? 2 : 1, Math.round(cost / 1.25), cost, Math.round(3_000 + rand() * 9_000)],
    );
    n++;
  }
}
await client.query("COMMIT");
await client.end();
console.log(`Added ${n} SAMPLE usage rows for ${email} (local development only).`);
