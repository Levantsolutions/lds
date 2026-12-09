/**
 * Plans and the switch for charging for them (admin area → Plans).
 *
 * Off (the default): Less Usage is free. Any active account uses the relay
 * without a plan, gets an own-key licence, signs up with no trial and no
 * Stripe set-up, and can't buy a plan. Customers still pay for AI work through
 * Less Usage from prepaid credit.
 *
 * On: the original rules (a live plan is needed), and customers choose among
 * the owner's plans, each with its own Stripe price.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  DEFAULT_PLANS,
  SESSION_COOKIE,
  chargingSwitch,
  createAccounts,
  createAdminApi,
  createBillingRoutes,
  createLicenseRoutes,
  createLogger,
  createSession,
  createSiteRoutes,
  licenseKeysFrom,
  loadAccountConfig,
  loadPlans,
  loadPricing,
  planLookupKey,
  savePlans,
  signIn,
  validatePlans,
  type AdminStripe,
  type PlanSettings,
} from "../../packages/core/src/index";
import { freshDb, type TestDb } from "../helpers/db";
import { TEST_PEPPER, createAccount } from "../helpers/fixtures";
import { FakeGateway } from "../support/fake-billing";

const SITE = "https://lessusage.test";
const OWNER = "owner@example.test";
let t: TestDb;
let stripePrices: { cents: number; lookupKey?: string }[] = [];
let stripeFails = false;

beforeAll(async () => {
  t = await freshDb();
});
afterAll(async () => {
  await t?.drop();
});
beforeEach(async () => {
  stripePrices = [];
  stripeFails = false;
  await t.db.query("DELETE FROM app_settings");
  await loadPlans(t.db, { fresh: true });
  await loadPricing(t.db, { fresh: true });
});

const TEAM = { id: "team", name: "Team", description: "For a small team.", monthly_price_cents: 1500, trial_days: 14, features: ["Up to 5 people"], active: true };
const withTeam = (charging: boolean): PlanSettings => ({ charging, plans: [...DEFAULT_PLANS.plans, TEAM] });

async function setPlans(s: PlanSettings) {
  await savePlans(t.db, s, (await createAccount(t.db)).userId);
}

const stripe: AdminStripe = {
  testMode: true,
  listInvoices: async () => [],
  setCancelAtPeriodEnd: async () => {},
  listCharges: async () => [],
  refund: async () => ({ id: "re_1", amount: 0, status: "succeeded" }),
  getPlanPrice: async () => null,
  setPlanPrice: async (cents, plan) => {
    if (stripeFails) throw new Error("stripe down");
    stripePrices.push({ cents, lookupKey: plan?.lookupKey });
    return `price_${cents}`;
  },
};

async function staff(perm: "owner" | "finance" = "owner") {
  const a = await createAccount(t.db, { plan: "active" });
  const email = perm === "owner" ? OWNER : `finance-${a.userId}@example.test`;
  await t.db.query("UPDATE users SET email = 'old-' || id || '@example.test' WHERE email = $1", [email]);
  await t.db.query("UPDATE users SET email = $2 WHERE id = $1", [a.userId, email]);
  if (perm === "finance") {
    const role = await t.db.query<{ id: string }>("INSERT INTO staff_roles (name, permissions) VALUES ($1, $2) RETURNING id", [`Finance ${a.userId}`, ["finance.view"]]);
    await t.db.query("INSERT INTO staff_members (user_id, role_id, status) VALUES ($1, $2, 'active')", [a.userId, role.rows[0]!.id]);
  }
  const cookie = `${SESSION_COOKIE}=${await createSession(t.db, a.userId, { mfa: true })}`;
  const admin = createAdminApi({ db: t.db, siteUrl: SITE, owners: [OWNER], requireMfa: true, pepper: TEST_PEPPER, stripe });
  const call = async (method: "GET" | "POST", body?: unknown) => {
    const res = await admin(
      new Request(`${SITE}/api/admin/plans`, {
        method,
        headers: { cookie, origin: SITE, "x-requested-with": "lessusage", "content-type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      }),
    );
    return { status: res.status, body: (await res.json()) as any };
  };
  return { ...a, get: () => call("GET"), save: (b: unknown) => call("POST", b) };
}

describe("the settings", () => {
  it("start free, with one Standard plan ready for later", async () => {
    expect(DEFAULT_PLANS.charging).toBe(false);
    expect(await loadPlans(t.db, { fresh: true })).toEqual(DEFAULT_PLANS);
    expect(await chargingSwitch(t.db)()).toBe(false);
  });

  it("refuse bad plans with a plain-English reason", () => {
    const ok = withTeam(false);
    expect(validatePlans(ok)).toEqual(ok);
    expect(() => validatePlans({ ...ok, charging: "yes" })).toThrow(/whether to charge/);
    expect(() => validatePlans({ ...ok, plans: [{ ...TEAM, id: "Team Plan" }] })).toThrow(/code must be/);
    expect(() => validatePlans({ ...ok, plans: [TEAM, TEAM] })).toThrow(/Two plans/);
    expect(() => validatePlans({ ...ok, plans: [{ ...TEAM, monthly_price_cents: 50 }] })).toThrow(/between \$1\.00/);
    expect(() => validatePlans({ ...ok, plans: [{ ...TEAM, trial_days: 400 }] })).toThrow(/0 to 365/);
    expect(() => validatePlans({ ...ok, plans: [{ ...TEAM, name: " " }] })).toThrow(/needs a name/);
    expect(() => validatePlans({ charging: true, plans: [{ ...TEAM, active: false }] })).toThrow(/offer at least one plan/);
  });

  it("keep the first plan on the original Stripe price, and give others their own", () => {
    expect(planLookupKey("standard")).toBe("lessusage_hosted_monthly");
    expect(planLookupKey("team")).toBe("lessusage_plan_team");
  });
});

describe("while Less Usage is free", () => {
  it("the relay serves an account with no plan at all, and AI work is still paid from credit", async () => {
    const a = await createAccount(t.db, { plan: null, balanceMicros: 1_000_000 });
    const accounts = createAccounts(t.db, { ...loadAccountConfig({}), charging: chargingSwitch(t.db) });
    const r = await accounts.begin(a.userId, { minMicros: 1_000, maxMicros: 2_000 });
    expect(r.funding).toBe("wallet");
    await accounts.finish(r, {
      apiKeyId: a.keyId, mode: "bulk_read", provider: "anthropic", model: "m", status: 200, errorCode: null,
      inputUnits: 1, outputUnits: 1, thinkingUnits: 0, chunks: 1, calls: 1, providerCostMicros: 800, costMicros: 1_000, estimatedCost: false, durationMs: 5, promptVersion: "t",
    });
    expect((await t.db.query("SELECT balance_micros FROM wallets WHERE user_id = $1", [a.userId])).rows[0]!.balance_micros).toBe("999000");

    // With no credit and no own key, it says so (not "your plan isn't active").
    const broke = await createAccount(t.db, { plan: null });
    await expect(accounts.begin(broke.userId, { minMicros: 1_000, maxMicros: 2_000 })).rejects.toMatchObject({ code: "insufficient_balance" });
    // A suspended account is still refused.
    const off = await createAccount(t.db, { plan: null, status: "suspended", balanceMicros: 1_000_000 });
    await expect(accounts.begin(off.userId, { minMicros: 1_000, maxMicros: 2_000 })).rejects.toMatchObject({ code: "unauthorized" });
  });

  it("the free-usage promotion applies to everyone", async () => {
    const a = await createAccount(t.db, { plan: null });
    const accounts = createAccounts(t.db, { ...loadAccountConfig({}), charging: chargingSwitch(t.db), allowance: async () => ({ monthlyMicros: 100_000, dailyMicros: 50_000 }) });
    expect((await accounts.begin(a.userId, { minMicros: 1_000, maxMicros: 2_000 })).funding).toBe("trial");
  });

  it("using your own AI key needs only an active account: a week's licence", async () => {
    const a = await createAccount(t.db, { plan: null });
    const routes = createLicenseRoutes({ db: t.db, pepper: TEST_PEPPER, keys: licenseKeysFrom("ab".repeat(32)), logger: createLogger({ write: () => {} }), charging: chargingSwitch(t.db) });
    const res = await routes.issue(new Request(`${SITE}/api/license`, { headers: { authorization: `Bearer ${a.key}` } }), { requestId: "x" });
    expect(res.status).toBe(200);
    const body = (await res.json()) as any;
    expect(body.plan_status).toBe("free");
    const days = (Date.parse(body.expires_at) - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(6.9);
    expect(days).toBeLessThan(7.1);
  });

  it("signing up makes no plan and no trial", async () => {
    const r = await signIn(t.db, { sub: "auth0|free-signup", email: "new-free@example.test", emailVerified: true, mfa: false }, { trialDays: null });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect((await t.db.query("SELECT count(*)::int AS n FROM subscriptions WHERE user_id = $1", [r.userId])).rows[0]!.n).toBe(0);
  });

  it("there's no plan to buy", async () => {
    const a = await createAccount(t.db, { plan: null });
    const gateway = new FakeGateway();
    const billing = createBillingRoutes({ db: t.db, gateway, siteUrl: SITE, logger: createLogger({ write: () => {} }), publishableKey: "pk_test_x", plans: () => loadPlans(t.db) });
    const cookie = `${SESSION_COOKIE}=${await createSession(t.db, a.userId, { mfa: false })}`;
    const res = await billing.checkout(
      new Request(`${SITE}/api/billing/checkout`, {
        method: "POST",
        headers: { cookie, origin: SITE, "x-requested-with": "lessusage", "content-type": "application/json" },
        body: JSON.stringify({ purpose: "plan", acknowledged: true }),
      }),
      { requestId: "x" },
    );
    expect(res.status).toBe(409);
    expect(((await res.json()) as any).error.code).toBe("free_now");
    expect(gateway.checkouts).toHaveLength(0);
  });

  it("the website and console are told it's free", async () => {
    const body = (await (await createSiteRoutes({ db: t.db }).site(new Request(`${SITE}/api/site`))).json()) as any;
    expect(body.plans).toMatchObject({ charging: false });
  });
});

describe("while charging for plans", () => {
  it("the relay needs a live plan, as before", async () => {
    await setPlans(withTeam(true));
    const accounts = createAccounts(t.db, { ...loadAccountConfig({}), charging: chargingSwitch(t.db) });
    const none = await createAccount(t.db, { plan: null, balanceMicros: 1_000_000 });
    await expect(accounts.begin(none.userId, { minMicros: 1_000, maxMicros: 2_000 })).rejects.toMatchObject({ code: "subscription_inactive" });
    const paying = await createAccount(t.db, { plan: "active", balanceMicros: 1_000_000 });
    expect((await accounts.begin(paying.userId, { minMicros: 1_000, maxMicros: 2_000 })).funding).toBe("wallet");
  });

  it("customers choose a plan: its own Stripe price, its trial only for a first plan", async () => {
    await setPlans(withTeam(true));
    const gateway = new FakeGateway();
    const billing = createBillingRoutes({ db: t.db, gateway, siteUrl: SITE, logger: createLogger({ write: () => {} }), publishableKey: "pk_test_x", plans: () => loadPlans(t.db) });
    const buy = async (userId: string, body: Record<string, unknown>) => {
      const cookie = `${SESSION_COOKIE}=${await createSession(t.db, userId, { mfa: false })}`;
      const res = await billing.checkout(
        new Request(`${SITE}/api/billing/checkout`, {
          method: "POST",
          headers: { cookie, origin: SITE, "x-requested-with": "lessusage", "content-type": "application/json" },
          body: JSON.stringify({ purpose: "plan", acknowledged: true, ...body }),
        }),
        { requestId: "x" },
      );
      return { status: res.status, body: (await res.json()) as any };
    };
    const first = await createAccount(t.db, { plan: null });
    expect((await buy(first.userId, { plan_id: "team" })).status).toBe(200);
    expect(gateway.checkouts.at(-1)).toMatchObject({ purpose: "plan", pricePlan: { id: "team", lookupKey: "lessusage_plan_team", trialDays: 14 } });

    const lapsed = await createAccount(t.db, { plan: "canceled" });
    expect((await buy(lapsed.userId, { plan_id: "team" })).status).toBe(200);
    expect(gateway.checkouts.at(-1)).toMatchObject({ pricePlan: { id: "team", trialDays: 0 } });

    // No plan named: the first offered one.
    expect((await buy((await createAccount(t.db, { plan: null })).userId, {})).status).toBe(200);
    expect(gateway.checkouts.at(-1)).toMatchObject({ pricePlan: { id: "standard", lookupKey: "lessusage_hosted_monthly", trialDays: 90 } });

    const gone = await buy((await createAccount(t.db, { plan: null })).userId, { plan_id: "enterprise" });
    expect(gone.status).toBe(400);
    expect(gone.body.error.code).toBe("unknown_plan");
  });
});

describe("the admin page", () => {
  it("shows the plans, saves a change with a Stripe price per offered plan, keeps Pricing in step, and records it", async () => {
    const o = await staff();
    const before = await o.get();
    expect(before.status).toBe(200);
    expect(before.body).toMatchObject({ settings: DEFAULT_PLANS, updated_at: null, stripe: true });

    const next = { charging: false, plans: [{ ...DEFAULT_PLANS.plans[0]!, monthly_price_cents: 500, trial_days: 30 }, { ...TEAM, active: false }] };
    const res = await o.save(next);
    expect(res.status).toBe(200);
    // Only offered plans get a Stripe price.
    expect(stripePrices).toEqual([{ cents: 500, lookupKey: "lessusage_hosted_monthly" }]);
    expect(await loadPlans(t.db, { fresh: true })).toEqual(next);
    expect(await loadPricing(t.db, { fresh: true })).toMatchObject({ monthly_price_cents: 500, trial_days: 30 });
    const { rows } = await t.db.query<{ details: any }>("SELECT details FROM audit_log WHERE action = 'plans.change' ORDER BY id DESC LIMIT 1");
    expect(rows[0]!.details).toMatchObject({ charging: false, stripe_prices: { standard: "price_500" } });

    // Switching charging on is recorded as a change.
    expect((await o.save({ ...next, charging: true })).status).toBe(200);
    expect(await chargingSwitch(t.db)()).toBe(true);
    const sw = await t.db.query<{ details: any }>("SELECT details FROM audit_log WHERE action = 'plans.change' ORDER BY id DESC LIMIT 1");
    expect(sw.rows[0]!.details.charging).toEqual({ from: false, to: true });
  });

  it("a plan with customers on it can't be deleted, only stopped", async () => {
    await setPlans(withTeam(true));
    const c = await createAccount(t.db, { plan: "active" });
    await t.db.query("UPDATE subscriptions SET price_plan = 'team' WHERE user_id = $1", [c.userId]);
    const o = await staff();
    expect((await o.get()).body.subscribers.team).toBe(1);
    const res = await o.save({ charging: true, plans: DEFAULT_PLANS.plans });
    expect(res.status).toBe(400);
    expect(res.body.error.message).toMatch(/has customers on it/);
    expect((await o.save({ charging: true, plans: [DEFAULT_PLANS.plans[0], { ...TEAM, active: false }] })).status).toBe(200);
  });

  it("if Stripe refuses a price, nothing is saved", async () => {
    const o = await staff();
    stripeFails = true;
    const res = await o.save(withTeam(false));
    expect(res.status).toBe(502);
    expect(await loadPlans(t.db, { fresh: true })).toEqual(DEFAULT_PLANS);
  });

  it("finance can look but not change", async () => {
    const f = await staff("finance");
    expect((await f.get()).status).toBe(200);
    expect((await f.save(withTeam(true))).status).toBe(403);
    expect(await chargingSwitch(t.db)()).toBe(false);
  });
});
