/**
 * The schema holds metadata only. Every column is on the reviewed list below;
 * adding one means adding it here, where a reviewer sees it. Nothing may be
 * named like request or response content.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { migrate, readMigrations } from "../../packages/core/src/db";
import { freshDb, MIGRATIONS_DIR, type TestDb } from "../helpers/db";

let t: TestDb;
beforeAll(async () => {
  t = await freshDb();
});
afterAll(async () => {
  await t?.drop();
});

const REVIEWED: Record<string, string[]> = {
  abuse_flags: ["id", "user_id", "kind", "created_at", "resolved_at"],
  admin_users: ["user_id", "role", "created_at"],
  api_keys: ["id", "user_id", "name", "prefix", "key_hash", "created_at", "last_used_at", "revoked_at"],
  audit_log: ["id", "ts", "actor_user_id", "action", "target_user_id", "details"],
  connect_codes: ["id", "device_hash", "user_code", "app", "platform", "ip_hash", "created_at", "expires_at", "decided_by", "decided_at", "allowed", "claimed_at", "api_key_id", "offered", "also"],
  credits: ["id", "user_id", "ts", "delta_micros", "kind", "ref", "actor_user_id"],
  install_codes: ["code_hash", "user_id", "created_at", "expires_at", "used_at"],
  invoices: ["id", "user_id", "amount_micros", "currency", "paid_at", "period_start", "period_end"],
  ip_blocklist: ["ip_hash", "reason", "created_at"],
  provider_configs: ["user_id", "provider", "bulk_read_model", "code_write_model", "updated_at", "bulk_read_effort", "code_write_effort"],
  rate_limits: ["key", "tokens", "updated_at"],
  schema_migrations: ["version", "applied_at"],
  self_host_licenses: ["id", "user_id", "signed_license", "issued_at", "expires_at"],
  sessions: ["token_hash", "user_id", "mfa", "created_at", "last_seen_at", "expires_at", "revoked_at"],
  stripe_events: ["id", "type", "received_at", "processed_at"],
  subscriptions: ["id", "user_id", "plan", "status", "stripe_subscription_id", "trial_ends_at", "current_period_end", "cancel_at_period_end", "created_at", "updated_at", "stripe_event_at", "has_payment_method"],
  usage_events: [
    "id", "user_id", "api_key_id", "ts", "mode", "provider", "model", "status", "error_code", "funding",
    "input_units", "output_units", "thinking_units", "chunks", "calls", "provider_cost_micros", "cost_micros",
    "estimated_cost", "duration_ms", "prompt_version",
  ],
  user_identities: ["auth0_sub", "user_id", "created_at"],
  users: ["id", "auth0_sub", "email", "email_verified", "status", "stripe_customer_id", "created_at", "updated_at"],
  wallet_holds: ["id", "user_id", "funding", "amount_micros", "created_at", "expires_at", "settled_at"],
  wallets: ["user_id", "balance_micros", "updated_at"],
};

describe("schema", () => {
  it("every column is on the reviewed list, and every listed column exists", async () => {
    const { rows } = await t.db.query<{ table_name: string; column_name: string }>(
      "SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = 'public' ORDER BY table_name, ordinal_position",
    );
    const actual: Record<string, string[]> = {};
    for (const r of rows) (actual[r.table_name] ??= []).push(r.column_name);
    expect(Object.keys(actual).sort()).toEqual(Object.keys(REVIEWED).sort());
    for (const [table, cols] of Object.entries(REVIEWED)) expect(actual[table]?.slice().sort(), table).toEqual(cols.slice().sort());
  });

  it("no column is named like request or response content", async () => {
    const { rows } = await t.db.query<{ name: string }>("SELECT table_name || '.' || column_name AS name FROM information_schema.columns WHERE table_schema = 'public'");
    const contentLike = /(content|payload|question|answer|prompt$|prompt_text|file|source|spec|body|snippet|excerpt|request|response)/i;
    expect(rows.map((r) => r.name).filter((n) => contentLike.test(n))).toEqual([]);
  });

  it("the audit log can't be changed or emptied", async () => {
    await t.db.query("INSERT INTO audit_log (action) VALUES ('test.append')");
    await expect(t.db.query("UPDATE audit_log SET action = 'changed'")).rejects.toThrow(/append-only/);
    await expect(t.db.query("DELETE FROM audit_log")).rejects.toThrow(/append-only/);
    await expect(t.db.query("TRUNCATE audit_log")).rejects.toThrow(/append-only/);
    const { rows } = await t.db.query<{ action: string }>("SELECT action FROM audit_log");
    expect(rows).toEqual([{ action: "test.append" }]);
  });

  it("running the migrations again changes nothing", async () => {
    expect(await migrate(t.db, readMigrations(MIGRATIONS_DIR))).toEqual([]);
  });

  it("a failed transaction leaves nothing behind", async () => {
    await expect(
      t.db.tx(async (q) => {
        await q.query("INSERT INTO users (auth0_sub, email) VALUES ('auth0|rollback', 'r@example.com')");
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");
    const { rows } = await t.db.query("SELECT 1 FROM users WHERE auth0_sub = 'auth0|rollback'");
    expect(rows).toHaveLength(0);
  });
});
