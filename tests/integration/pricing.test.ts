/**
 * Pricing & promotions are set on the admin area, not in code: the trial
 * length, plan price, free AI usage during the trial, top-up limits and the
 * usage margin. A saved change reaches the website, the relay and Stripe;
 * a bad value or a Stripe failure changes nothing.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { MockAdapter } from "../../packages/providers/src/index";
import {
  DEFAULT_PRICING,
  SESSION_COOKIE,
  createAccounts,
  createAdminApi,
  createDelegateHandler,
  createLogger,
  createSession,
  createSiteRoutes,
  dbAuthenticator,
  loadAccountConfig,
  loadPricing,
  loadRelayConfig,
  pricingAllowance,
  pricingMargin,
  validatePricing,
  type AdminStripe,
} from "../../packages/core/src/index";
import { freshDb, type TestDb } from "../helpers/db";
import { TEST_PEPPER, createAccount } from "../helpers/fixtures";

const SITE = "https://lessusage.test";
const OWNER = "owner@example.test";
let t: TestDb;
let stripeCalls: number[];
let stripeFails = false;
let stripeCents: number | null = 200;

beforeAll(async () => {
  t = await freshDb();
});
afterAll(async () => {
  await t?.drop();
});
beforeEach(async () => {
  stripeCalls = [];
  stripeFails = false;
  stripeCents = 200;
  await t.db.query("DELETE FROM app_settings");
  await loadPricing(t.db, { fresh: true });
});

const stripe: AdminStripe = {
  testMode: true,
  listInvoices: async () => [],
  setCancelAtPeriodEnd: async () => {},
  listCharges: async () => [],
  refund: async () => ({ id: "re_1", amount: 0, status: "succeeded" }),
  getPlanPrice: async () => stripeCents,
  setPlanPrice: async (cents) => {
    if (stripeFails) throw new Error("stripe down");
    if (cents !== stripeCents) stripeCalls.push(cents);
    stripeCents = cents;
    return `price_${cents}`;
  },
};

async function owner(withStripe = true) {
  const a = await createAccount(t.db, { plan: "active" });
  // One owner at a time: earlier owners from this file step aside.
  await t.db.query("UPDATE users SET email = 'old-' || id || '@example.test' WHERE email = $1", [OWNER]);
  await t.db.query("UPDATE users SET email = $2 WHERE id = $1", [a.userId, OWNER]);
  await t.db.query("INSERT INTO user_identities (auth0_sub, user_id) VALUES ($1, $2)", [`auth0|${a.userId}`, a.userId]);
  const cookie = `${SESSION_COOKIE}=${await createSession(t.db, a.userId, { mfa: true })}`;
  const admin = createAdminApi({ db: t.db, siteUrl: SITE, owners: [OWNER], requireMfa: true, pepper: TEST_PEPPER, stripe: withStripe ? stripe : null });
  const get = async () => {
    const res = await admin(new Request(`${SITE}/api/admin/pricing`, { headers: { cookie } }));
    return { status: res.status, body: (await res.json()) as any };
  };
  const save = async (body: unknown) => {
    const res = await admin(
      new Request(`${SITE}/api/admin/pricing`, {
        method: "POST",
        headers: { cookie, origin: SITE, "x-requested-with": "lessusage", "content-type": "application/json" },
        body: JSON.stringify(body),
      }),
    );
    return { status: res.status, body: (await res.json()) as any };
  };
  return { ...a, get, save };
}

describe("the settings", () => {
  it("start at 3 months free, then $3 a month, with AI usage always paid", () => {
    expect(DEFAULT_PRICING).toMatchObject({ trial_days: 90, monthly_price_cents: 300, trial_free_usage_monthly_cents: 0, usage_margin_percent: 25 });
  });

  it("refuse values outside their limits, with a plain-English reason", () => {
    expect(() => validatePricing({ monthly_price_cents: 50 })).toThrow(/monthly price must be between \$1\.00/);
    expect(() => validatePricing({ trial_days: 2.5 })).toThrow(/whole number/);
    expect(() => validatePricing({ trial_days: "90" })).toThrow(/free trial length/);
    expect(() => validatePricing({ topup_min_cents: 10_000, topup_max_cents: 5_000 })).toThrow(/smallest top-up/);
    expect(() => validatePricing({ trial_free_usage_monthly_cents: 100, trial_free_usage_daily_cents: 200 })).toThrow(/per day/);
    expect(validatePricing({ trial_days: 0 }).trial_days).toBe(0);
  });
});

describe("the admin page", () => {
  it("shows the starting values, then saves a change, sends a new price to Stripe and records who changed what", async () => {
    const o = await owner();
    const before = await o.get();
    expect(before.status).toBe(200);
    // The page shows that Stripe still charges an older price.
    expect(before.body).toMatchObject({ pricing: DEFAULT_PRICING, updated_at: null, stripe: true, stripe_price_cents: 200 });

    const next = { ...DEFAULT_PRICING, trial_days: 30, monthly_price_cents: 500 };
    const res = await o.save(next);
    expect(res.status).toBe(200);
    expect(stripeCalls).toEqual([500]);

    const after = await o.get();
    expect(after.body.pricing).toMatchObject({ trial_days: 30, monthly_price_cents: 500 });
    expect(after.body.updated_by).toBe(OWNER);

    const { rows } = await t.db.query<{ details: any; actor_user_id: string }>("SELECT details, actor_user_id FROM audit_log WHERE action = 'pricing.change' ORDER BY id DESC LIMIT 1");
    expect(rows[0]!.actor_user_id).toBe(o.userId);
    expect(rows[0]!.details).toEqual({
      changed: { trial_days: { from: 90, to: 30 }, monthly_price_cents: { from: 300, to: 500 } },
      stripe_price: "price_500",
    });

    expect(after.body.stripe_price_cents).toBe(500);

    // Saving the same price again doesn't make another Stripe price.
    expect((await o.save({ ...next, usage_margin_percent: 30 })).status).toBe(200);
    expect(stripeCalls).toEqual([500]);
  });

  it("saving the starting price brings an older Stripe price in line", async () => {
    const o = await owner();
    expect((await o.save(DEFAULT_PRICING)).status).toBe(200);
    expect(stripeCalls).toEqual([300]);
    expect((await o.get()).body.stripe_price_cents).toBe(300);
  });

  it("a bad value is refused and nothing changes", async () => {
    const o = await owner();
    const res = await o.save({ ...DEFAULT_PRICING, monthly_price_cents: 5 });
    expect(res.status).toBe(400);
    expect(res.body.error.message).toMatch(/monthly price/);
    expect(stripeCalls).toEqual([]);
    expect((await o.get()).body.updated_at).toBeNull();
  });

  it("if Stripe refuses the new price, nothing is saved, so the website never shows a price Stripe doesn't charge", async () => {
    const o = await owner();
    stripeFails = true;
    const res = await o.save({ ...DEFAULT_PRICING, monthly_price_cents: 400 });
    expect(res.status).toBe(502);
    expect(res.body.error.code).toBe("stripe_failed");
    expect((await loadPricing(t.db, { fresh: true })).monthly_price_cents).toBe(300);
  });

  it("without payments switched on, the change is saved and the page says Stripe follows later", async () => {
    const o = await owner(false);
    const res = await o.save({ ...DEFAULT_PRICING, monthly_price_cents: 400 });
    expect(res.status).toBe(200);
    expect(res.body.note).toMatch(/Payments aren't switched on/);
    expect((await o.get()).body.stripe).toBe(false);
  });
});

describe("a saved change reaches", () => {
  it("the website text", async () => {
    const o = await owner();
    await o.save({ ...DEFAULT_PRICING, trial_days: 60, monthly_price_cents: 450 });
    const site = createSiteRoutes({ db: t.db });
    const body = (await (await site.site(new Request(`${SITE}/api/site`))).json()) as any;
    expect(body.pricing).toMatchObject({ trial_days: 60, monthly_price_cents: 450 });
  });

  it("the relay: the usage margin, and free AI usage during the trial only when the promotion is on", async () => {
    const lines: string[] = [];
    const handle = createDelegateHandler({
      provider: new MockAdapter(),
      authenticate: dbAuthenticator(t.db, TEST_PEPPER),
      accounts: createAccounts(t.db, { ...loadAccountConfig({}), allowance: pricingAllowance(t.db) }),
      margin: pricingMargin(t.db),
      logger: createLogger({ write: (l) => lines.push(l) }),
      config: loadRelayConfig({}),
    });
    const body = { mode: "bulk-read", question: "What does a do?", files: [{ path: "src/a.ts", content: "export const a = 1;\n" }] };
    const send = async (key: string) => {
      const res = await handle(
        new Request("http://relay.test/v1/delegate", { method: "POST", headers: { authorization: `Bearer ${key}`, "content-type": "application/json" }, body: JSON.stringify(body) }),
        { requestId: `p-${lines.length}` },
      );
      return { status: res.status, json: (await res.json()) as any };
    };
    const lastUsage = async (userId: string) =>
      (await t.db.query<{ provider_cost_micros: string; cost_micros: string; funding: string }>("SELECT provider_cost_micros, cost_micros, funding FROM usage_events WHERE user_id = $1 ORDER BY id DESC LIMIT 1", [userId])).rows[0]!;

    // Promotion off (the default): a trial customer with no credit is asked to add credit or use their own key.
    const trial = await createAccount(t.db, { plan: "trialing" });
    const refused = await send(trial.key);
    expect(refused.status).toBe(402);
    expect(refused.json.error.code).toBe("insufficient_balance");

    // The margin: 100% means the customer pays twice the provider's price.
    const o = await owner();
    await o.save({ ...DEFAULT_PRICING, usage_margin_percent: 100 });
    const paying = await createAccount(t.db, { plan: "active", balanceMicros: 5_000_000 });
    expect((await send(paying.key)).status).toBe(200);
    const u = await lastUsage(paying.userId);
    expect(Number(u.provider_cost_micros)).toBeGreaterThan(0);
    expect(Math.abs(Number(u.cost_micros) - 2 * Number(u.provider_cost_micros))).toBeLessThanOrEqual(1);

    // Promotion on: the same trial customer now gets free AI usage, paid for by the owner.
    await o.save({ ...DEFAULT_PRICING, trial_free_usage_monthly_cents: 300, trial_free_usage_daily_cents: 100 });
    expect((await send(trial.key)).status).toBe(200);
    expect((await lastUsage(trial.userId)).funding).toBe("trial");
  });
});
