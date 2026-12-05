/**
 * The console's data endpoints, against real Postgres: the dashboard's tiles
 * and chart (item 11), access keys, and the wallet ledger.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { SESSION_COOKIE, createConsoleRoutes, createSession, daysBetween, dbAuthenticator } from "../../packages/core/src/index";
import { freshDb, type TestDb } from "../helpers/db";
import { TEST_PEPPER, createAccount, type AccountSpec } from "../helpers/fixtures";

const SITE = "https://lessusage.test";
let t: TestDb;
let routes: ReturnType<typeof createConsoleRoutes>;
beforeAll(async () => {
  t = await freshDb();
  routes = createConsoleRoutes({ db: t.db, siteUrl: SITE, pepper: TEST_PEPPER, keyEnv: "test", availableProviders: ["anthropic", "openai"], deadlineSeconds: 25 });
});
afterAll(async () => {
  await t?.drop();
});

async function signedIn(spec: AccountSpec = {}) {
  const a = await createAccount(t.db, spec);
  const token = await createSession(t.db, a.userId, { mfa: false });
  const cookie = `${SESSION_COOKIE}=${token}`;
  const get = async (path: string) => {
    const res = await (path.startsWith("/api/usage") ? routes.usageSummary : path.startsWith("/api/wallet") ? routes.wallet : routes.keys)(
      new Request(`${SITE}${path}`, { headers: { cookie } }),
    );
    return { status: res.status, body: (await res.json()) as any };
  };
  const post = async (fn: (r: Request) => Promise<Response>, path: string, body: unknown, headers: Record<string, string> = {}) => {
    const res = await fn(
      new Request(`${SITE}${path}`, { method: "POST", headers: { cookie, origin: SITE, "x-requested-with": "lessusage", "content-type": "application/json", ...headers }, body: JSON.stringify(body) }),
    );
    return { status: res.status, body: (await res.json()) as any };
  };
  return { ...a, get, post };
}

async function usage(userId: string, ts: string, e: { input: number; output: number; cost?: number; funding?: string; status?: number; mode?: string }) {
  await t.db.query(
    `INSERT INTO usage_events (user_id, ts, mode, provider, model, status, funding, input_units, output_units, cost_micros)
     VALUES ($1, $2, $3, 'anthropic', 'claude-haiku-5-5', $4, $5, $6, $7, $8)`,
    [userId, ts, e.mode ?? "bulk_read", e.status ?? 200, e.funding ?? "wallet", e.input, e.output, e.cost ?? 0],
  );
}

describe("dashboard summary (item 11)", () => {
  it("computes the four tiles from usage metadata, labels the estimates, and fills the chart", async () => {
    const u = await signedIn({ plan: "active", balanceMicros: 5_000_000 });
    await usage(u.userId, "2026-11-10T12:00:00Z", { input: 100_000, output: 800, cost: 12_000 });
    await usage(u.userId, "2026-11-10T13:00:00Z", { input: 50_000, output: 400, cost: 6_000, mode: "code_write" });
    await usage(u.userId, "2026-11-12T09:00:00Z", { input: 182_431, output: 1_000, cost: 20_000 });
    await usage(u.userId, "2026-11-12T10:00:00Z", { input: 90_000, output: 900, cost: 9_000, funding: "trial" }); // free to the customer
    await usage(u.userId, "2026-11-12T11:00:00Z", { input: 70_000, output: 0, cost: 0, status: 503 }); // stepped aside
    await usage(u.userId, "2026-10-01T11:00:00Z", { input: 999_999, output: 1, cost: 99_999 }); // outside the range
    await t.db.query("INSERT INTO invoices (id, user_id, amount_micros, paid_at) VALUES ('in_dash', $1, 2000000, '2026-11-11T00:00:00Z')", [u.userId]);

    const { status, body } = await u.get("/api/usage/summary?from=2026-11-09&to=2026-11-13&tz=UTC");
    expect(status).toBe(200);
    expect(body.range).toEqual({ from: "2026-11-09", to: "2026-11-13", tz: "UTC", days: 5 });

    // (a) Spend: wallet-funded usage actually charged + the subscription fee. Trial usage is free.
    expect(body.tiles.spend).toEqual({ micros: 38_000 + 2_000_000, usage_micros: 38_000, subscription_micros: 2_000_000 });
    // (b) Estimated tokens saved: Σ max(input − output, 0) over successful requests.
    const saved = 100_000 - 800 + (50_000 - 400) + (182_431 - 1_000) + (90_000 - 900);
    expect(body.tiles.tokens_saved).toEqual({ estimated: true, tokens: saved });
    // (c) Estimated $ saved at the agent model's list input price ($4 per million tokens = 4 micro-dollars per token).
    expect(body.tiles.dollars_saved).toMatchObject({ estimated: true, micros: saved * 4, basis: { model: "claude-opus-5-5", usd_per_mtok: 4 } });
    expect(body.tiles.dollars_saved.basis.as_of).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    // (d) Biggest single save.
    expect(body.tiles.biggest_save).toEqual({ estimated: true, tokens: 181_431, at: "2026-11-12T09:00:00.000Z", mode: "bulk_read" });
    expect(body.tiles.requests).toBe(4);
    expect(body.tiles.stepped_aside).toBe(1);

    // The chart: one point per day, missing days as zero; measured vs. estimated.
    expect(body.chart).toEqual([
      { day: "2026-11-09", used: 0, without_estimated: 0 },
      { day: "2026-11-10", used: 1_200, without_estimated: 150_000 },
      { day: "2026-11-11", used: 0, without_estimated: 0 },
      { day: "2026-11-12", used: 1_900, without_estimated: 272_431 },
      { day: "2026-11-13", used: 0, without_estimated: 0 },
    ]);
    expect(body.recent).toHaveLength(5);
    expect(body.recent[0]).toMatchObject({ ok: false, error_code: null, input_units: 70_000 });
    // Nothing in the answer could be content: every value is a number, a date, or a short code.
    for (const row of body.recent) expect(Object.keys(row).sort()).toEqual(["at", "cost_micros", "error_code", "funding", "input_units", "mode", "model", "ok", "output_units"]);

    // The Usage page asks for more rows; the number is clamped to 1–200.
    const two = await u.get("/api/usage/summary?from=2026-11-09&to=2026-11-13&tz=UTC&limit=2");
    expect(two.body.recent.map((r: any) => r.at)).toEqual(body.recent.slice(0, 2).map((r: any) => r.at));
    for (const bad of ["0", "-5", "abc", "1.5", "100000"]) {
      const r = await u.get(`/api/usage/summary?from=2026-11-09&to=2026-11-13&tz=UTC&limit=${bad}`);
      expect(r.status).toBe(200);
      expect(r.body.recent.length).toBeGreaterThanOrEqual(1);
    }
  });

  it("days follow the person's time zone", async () => {
    const u = await signedIn();
    await usage(u.userId, "2026-11-20T23:30:00Z", { input: 1_000, output: 10 });
    const ny = await u.get("/api/usage/summary?from=2026-11-20&to=2026-11-21&tz=America/New_York");
    const tokyo = await u.get("/api/usage/summary?from=2026-11-20&to=2026-11-21&tz=Asia/Tokyo");
    expect(ny.body.chart.map((d: any) => d.used)).toEqual([10, 0]);
    expect(tokyo.body.chart.map((d: any) => d.used)).toEqual([0, 10]);
    const bogus = await u.get("/api/usage/summary?from=2026-11-20&to=2026-11-21&tz=Not/AZone'%3B");
    expect(bogus.body.range.tz).toBe("UTC");
  });

  it("with no usage yet: zeros, no biggest save, and a 30-day default range", async () => {
    const u = await signedIn();
    const { body } = await u.get("/api/usage/summary");
    expect(body.range.days).toBe(30);
    expect(body.tiles.tokens_saved.tokens).toBe(0);
    expect(body.tiles.biggest_save).toBeNull();
    expect(body.chart).toHaveLength(30);
  });

  it("refuses a reversed or over-long range, and anyone signed out", async () => {
    const u = await signedIn();
    expect((await u.get("/api/usage/summary?from=2026-11-20&to=2026-11-01")).status).toBe(400);
    expect((await u.get("/api/usage/summary?from=2024-01-01&to=2026-11-01")).status).toBe(400);
    const res = await routes.usageSummary(new Request(`${SITE}/api/usage/summary`));
    expect(res.status).toBe(401);
  });

  it("shows only the person's own usage", async () => {
    const a = await signedIn();
    const b = await signedIn();
    await usage(b.userId, "2026-11-15T12:00:00Z", { input: 5_000, output: 50 });
    const { body } = await a.get("/api/usage/summary?from=2026-11-15&to=2026-11-15&tz=UTC");
    expect(body.tiles.requests).toBe(0);
  });

  it("daysBetween is inclusive and handles month ends", () => {
    expect(daysBetween("2026-02-27", "2026-03-01")).toEqual(["2026-02-27", "2026-02-28", "2026-03-01"]);
  });
});

describe("access keys", () => {
  it("are created from the console, shown once, listed without the secret, and revoked", async () => {
    const u = await signedIn();
    const created = await u.post(routes.keys, "/api/keys", { name: "  Work laptop\u0007 " });
    expect(created.status).toBe(201);
    expect(created.body.key).toMatch(/^lu_test_[A-Za-z0-9]{40}$/);
    expect(created.body.name).toBe("Work laptop");

    // The new key really works with the relay's authenticator.
    const auth = await dbAuthenticator(t.db, TEST_PEPPER)(new Request("http://relay.test", { headers: { authorization: `Bearer ${created.body.key}` } }));
    expect(auth?.userId).toBe(u.userId);

    const list = await u.get("/api/keys");
    expect(JSON.stringify(list.body)).not.toContain(created.body.key);
    expect(list.body.keys.map((k: any) => k.prefix)).toContain(created.body.key.slice(0, 12));

    expect((await u.post(routes.revokeKey, "/api/keys/revoke", { id: created.body.id })).status).toBe(200);
    expect((await u.post(routes.revokeKey, "/api/keys/revoke", { id: created.body.id })).status).toBe(404);
    const { rows } = await t.db.query<{ action: string }>("SELECT action FROM audit_log WHERE target_user_id = $1 ORDER BY id", [u.userId]);
    expect(rows.map((r) => r.action)).toEqual(["key.created", "key.revoked"]);
  });

  it("can't revoke someone else's key, and needs our own page to create one", async () => {
    const a = await signedIn();
    const b = await signedIn();
    expect((await a.post(routes.revokeKey, "/api/keys/revoke", { id: b.keyId })).status).toBe(404);
    expect((await a.post(routes.keys, "/api/keys", {}, { origin: "https://evil.test" })).status).toBe(403);
    expect((await a.post(routes.keys, "/api/keys", {}, { "x-requested-with": "" })).status).toBe(403);
  });

  it("at most 10 active keys", async () => {
    const u = await signedIn(); // starts with one
    for (let i = 0; i < 9; i++) expect((await u.post(routes.keys, "/api/keys", {})).status).toBe(201);
    const over = await u.post(routes.keys, "/api/keys", {});
    expect(over.status).toBe(409);
    expect(over.body.error.message).toMatch(/up to 10 keys/);
  });
});

describe("wallet", () => {
  it("shows the balance, what running requests hold, and the ledger", async () => {
    const u = await signedIn({ plan: "active", balanceMicros: 5_000_000 });
    await t.db.query("INSERT INTO wallet_holds (user_id, funding, amount_micros, expires_at) VALUES ($1, 'wallet', 30000, now() + interval '1 minute')", [u.userId]);
    const { body } = await u.get("/api/wallet");
    expect(body.balance_micros).toBe(5_000_000);
    expect(body.held_micros).toBe(30_000);
    expect(body.ledger).toEqual([{ at: expect.any(String), kind: "topup", delta_micros: 5_000_000 }]);
  });
});
