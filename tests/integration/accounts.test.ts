/**
 * Per-user keys, the plan gate, the rate limit, the trial allowance and prepaid
 * credit with holds, through the real relay handler and a real Postgres
 * database, with the mock model.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CODE_WRITE_SYSTEM, SELF_CHECK_SYSTEM } from "../../packages/prompts/src/index";
import { MockAdapter, ProviderError, type ProviderAdapter } from "../../packages/providers/src/index";
import {
  createAccounts,
  createApiKey,
  createDelegateHandler,
  createLogger,
  dbAuthenticator,
  generateKey,
  hashKey,
  listApiKeys,
  loadAccountConfig,
  loadPepper,
  loadRelayConfig,
  revokeApiKey,
  type Accounts,
} from "../../packages/core/src/index";
import { freshDb, type TestDb } from "../helpers/db";
import { TEST_PEPPER, createAccount, walletOf, type AccountSpec } from "../helpers/fixtures";

let t: TestDb;
beforeAll(async () => {
  t = await freshDb();
});
afterAll(async () => {
  await t?.drop();
});

const bulk = { mode: "bulk-read", question: "What does a do?", files: [{ path: "src/a.ts", content: "export const a = 1;\n" }] };
const write = { mode: "code-write", spec: "Export b equal to 2.", reference: "src/a.ts", target: "src/b.ts", files: [{ path: "src/a.ts", content: "export const a = 1;\n" }] };
const PASS = JSON.stringify({ passed: true, issues: [] });
const FAIL = JSON.stringify({ passed: false, issues: ["b should be 2"] });

function relay(opts: { provider?: ProviderAdapter; accountEnv?: Record<string, string>; accounts?: Accounts } = {}) {
  const provider = opts.provider ?? new MockAdapter();
  const lines: string[] = [];
  const handle = createDelegateHandler({
    provider,
    authenticate: dbAuthenticator(t.db, TEST_PEPPER),
    accounts: opts.accounts ?? createAccounts(t.db, loadAccountConfig(opts.accountEnv ?? {})),
    logger: createLogger({ write: (l) => lines.push(l) }),
    config: loadRelayConfig({}),
  });
  const send = async (key: string, body: unknown = bulk) => {
    const res = await handle(
      new Request("http://relay.test/v1/delegate", { method: "POST", headers: { authorization: `Bearer ${key}`, "content-type": "application/json" }, body: JSON.stringify(body) }),
      { requestId: `r-${lines.length}` },
    );
    return { status: res.status, json: (await res.json()) as Record<string, any>, log: JSON.parse(lines.at(-1)!) as Record<string, any> };
  };
  return { send, provider, lines };
}

async function usageRows(userId: string) {
  const { rows } = await t.db.query<Record<string, any>>("SELECT * FROM usage_events WHERE user_id = $1 ORDER BY id", [userId]);
  return rows;
}

const $1 = 1_000_000;

describe("access keys", () => {
  it("are shown once, stored only as a peppered hash, and work until revoked", async () => {
    const a = await createAccount(t.db, { balanceMicros: $1 });
    const created = await createApiKey(t.db, a.userId, { name: "  Laptop  ", env: "test", pepper: TEST_PEPPER });
    expect(created.key).toMatch(/^lu_test_[A-Za-z0-9]{40}$/);
    expect(created.prefix).toBe(created.key.slice(0, 12));
    expect(created.name).toBe("Laptop");

    const { rows } = await t.db.query<Record<string, unknown>>("SELECT * FROM api_keys WHERE id = $1", [created.id]);
    const stored = JSON.stringify(rows[0], (_k, v) => (v?.type === "Buffer" ? Buffer.from(v.data).toString("hex") : v));
    expect(stored).not.toContain(created.key.slice(12)); // the secret part is nowhere in the row
    expect(Buffer.compare(rows[0]!.key_hash as Buffer, hashKey(created.key, TEST_PEPPER))).toBe(0);

    const { send } = relay();
    expect((await send(created.key)).status).toBe(200);
    expect((await listApiKeys(t.db, a.userId)).map((k) => k.id)).toContain(created.id);

    expect(await revokeApiKey(t.db, a.userId, created.id)).toBe(true);
    expect(await revokeApiKey(t.db, a.userId, created.id)).toBe(false);
    const after = await send(created.key);
    expect(after.status).toBe(401);
    expect(after.json.error.code).toBe("unauthorized");
    expect((await listApiKeys(t.db, a.userId)).map((k) => k.id)).not.toContain(created.id);
  });

  it("can't be revoked by another user", async () => {
    const a = await createAccount(t.db, { balanceMicros: $1 });
    const b = await createAccount(t.db, { balanceMicros: $1 });
    expect(await revokeApiKey(t.db, b.userId, a.keyId)).toBe(false);
    expect((await relay().send(a.key)).status).toBe(200);
  });

  it("an unknown, malformed or differently peppered key is refused before any model call", async () => {
    const a = await createAccount(t.db);
    const { send, provider } = relay();
    for (const key of [generateKey("test"), "lu_test_short", `lu_prod_${"a".repeat(40)}`]) {
      const r = await send(key);
      expect(r.status).toBe(401);
    }
    const other = createDelegateHandler({
      provider: new MockAdapter(),
      authenticate: dbAuthenticator(t.db, Buffer.alloc(32, 9)),
      logger: createLogger({ write: () => {} }),
      config: loadRelayConfig({}),
    });
    const res = await other(new Request("http://relay.test/v1/delegate", { method: "POST", headers: { authorization: `Bearer ${a.key}` }, body: JSON.stringify(bulk) }), { requestId: "x" });
    expect(res.status).toBe(401);
    expect((provider as MockAdapter).calls).toHaveLength(0);
  });

  it("records when a key was last used", async () => {
    const a = await createAccount(t.db);
    await relay().send(a.key);
    await new Promise((r) => setTimeout(r, 50)); // written without holding up the request
    const [k] = await listApiKeys(t.db, a.userId);
    expect(k!.lastUsedAt).not.toBeNull();
  });

  it("the pepper must be at least 32 random bytes", () => {
    expect(() => loadPepper({})).toThrow(/LESSUSAGE_KEY_PEPPER/);
    expect(() => loadPepper({ LESSUSAGE_KEY_PEPPER: "ab".repeat(16) })).toThrow(/LESSUSAGE_KEY_PEPPER/);
    expect(loadPepper({ LESSUSAGE_KEY_PEPPER: "ab".repeat(32) }).length).toBe(32);
  });
});

describe("plan gate", () => {
  const cases: Array<[string, AccountSpec, number, string | null]> = [
    ["trialing, with credit", { plan: "trialing", balanceMicros: 1_000_000 }, 200, null],
    ["active", { plan: "active", balanceMicros: $1 }, 200, null],
    ["past_due (Stripe is retrying the card)", { plan: "past_due", balanceMicros: $1 }, 200, null],
    ["trialing, but the trial date has passed", { plan: "trialing", trialDays: -1 }, 402, "subscription_inactive"],
    ["canceled", { plan: "canceled", balanceMicros: $1 }, 402, "subscription_inactive"],
    ["unpaid", { plan: "unpaid", balanceMicros: $1 }, 402, "subscription_inactive"],
    ["incomplete", { plan: "incomplete", balanceMicros: $1 }, 402, "subscription_inactive"],
    ["incomplete_expired", { plan: "incomplete_expired", balanceMicros: $1 }, 402, "subscription_inactive"],
    ["paused", { plan: "paused", balanceMicros: $1 }, 402, "subscription_inactive"],
    ["no plan at all", { plan: null, balanceMicros: $1 }, 402, "subscription_inactive"],
    ["suspended account", { status: "suspended", balanceMicros: $1 }, 401, "unauthorized"],
    ["banned account", { status: "banned", balanceMicros: $1 }, 401, "unauthorized"],
  ];
  for (const [name, spec, status, code] of cases) {
    it(`${name} → ${status}`, async () => {
      const a = await createAccount(t.db, spec);
      const { send, provider } = relay();
      const r = await send(a.key);
      expect(r.status).toBe(status);
      if (code) {
        expect(r.json.error.code).toBe(code);
        expect((provider as MockAdapter).calls).toHaveLength(0); // refused before any model call
        expect(await usageRows(a.userId)).toHaveLength(0);
      }
    });
  }

  it("a suspended account is told so, in plain words", async () => {
    const a = await createAccount(t.db, { status: "suspended" });
    const r = await relay().send(a.key);
    expect(r.json.error.message).toMatch(/suspended/);
    expect(r.json.error.message).toMatch(/working as usual/);
  });
});

describe("prepaid credit", () => {
  it("a request is charged to the wallet through the ledger, and the hold is released", async () => {
    const a = await createAccount(t.db, { plan: "active", balanceMicros: $1 });
    const r = await relay().send(a.key);
    expect(r.status).toBe(200);
    const [row] = await usageRows(a.userId);
    expect(row!.funding).toBe("wallet");
    const cost = Number(row!.cost_micros);
    expect(cost).toBeGreaterThan(0);
    expect(r.json.usage.cost_cents).toBeCloseTo(cost / 10_000, 4);
    expect(Number(row!.provider_cost_micros)).toBeCloseTo(cost, -1); // at cost: no margin by default
    const w = await walletOf(t.db, a.userId);
    expect(w.balance).toBe($1 - cost);
    expect(w.ledger).toBe(w.balance); // the balance is always the sum of the ledger
    expect(w.openHolds).toBe(0);
    expect(r.log.funding).toBe("wallet");
  });

  it("an empty wallet is refused before any model call, with a plain-English message", async () => {
    const a = await createAccount(t.db, { plan: "active", balanceMicros: 0 });
    const { send, provider } = relay();
    const r = await send(a.key);
    expect(r.status).toBe(402);
    expect(r.json.error.code).toBe("insufficient_balance");
    expect(r.json.error.message).toMatch(/no Less Usage prepaid credit left/);
    expect(r.json.error.message).toMatch(/own AI key/);
    expect((provider as MockAdapter).calls).toHaveLength(0);
  });

  it("a failed request costs the customer nothing, and is still recorded", async () => {
    const a = await createAccount(t.db, { plan: "active", balanceMicros: $1 });
    const r = await relay({
      provider: new MockAdapter(() => {
        throw new ProviderError("busy");
      }),
    }).send(a.key);
    expect(r.status).toBe(503);
    const [row] = await usageRows(a.userId);
    expect(row).toMatchObject({ status: 503, error_code: "provider_busy", cost_micros: "0", funding: "wallet" });
    expect(await walletOf(t.db, a.userId)).toEqual({ balance: $1, ledger: $1, openHolds: 0 });
  });

  it("parallel requests can't spend more than the balance", async () => {
    // Size the balance from a real hold: room for exactly two at once.
    const probe = await createAccount(t.db, { plan: "active", balanceMicros: $1 });
    const slow = new MockAdapter(undefined, { delayMs: 150 });
    const probeRelay = relay({ provider: slow });
    const holdSeen = (async () => {
      await new Promise((r) => setTimeout(r, 60));
      const { rows } = await t.db.query<{ amount_micros: string }>("SELECT amount_micros FROM wallet_holds WHERE user_id = $1", [probe.userId]);
      return Number(rows[0]!.amount_micros);
    })();
    await probeRelay.send(probe.key);
    const hold = await holdSeen;
    expect(hold).toBeGreaterThan(0);

    const a = await createAccount(t.db, { plan: "active", balanceMicros: hold * 2 + Math.floor(hold / 2) });
    const { send } = relay({ provider: new MockAdapter(undefined, { delayMs: 150 }), accountEnv: { LESSUSAGE_RATE_BURST: "50" } });
    const results = await Promise.all(Array.from({ length: 6 }, () => send(a.key)));
    const ok = results.filter((r) => r.status === 200);
    const busy = results.filter((r) => r.status === 429);
    expect(ok).toHaveLength(2);
    expect(busy).toHaveLength(4);
    // Busy, not "you've run out": the money is only reserved by requests still running.
    for (const r of busy) expect(r.json.error.code).toBe("rate_limited");
    const w = await walletOf(t.db, a.userId);
    expect(w.balance).toBeGreaterThanOrEqual(0);
    expect(w.ledger).toBe(w.balance);
    expect(w.openHolds).toBe(0);
  });

  it("a hold left by a request that never finished stops counting when it expires", async () => {
    const a = await createAccount(t.db, { plan: "active", balanceMicros: $1 });
    await t.db.query("INSERT INTO wallet_holds (user_id, funding, amount_micros, expires_at) VALUES ($1, 'wallet', $2, now() - interval '1 second')", [a.userId, $1]);
    expect((await relay().send(a.key)).status).toBe(200);
    await t.db.query("INSERT INTO wallet_holds (user_id, funding, amount_micros, expires_at) VALUES ($1, 'wallet', $2, now() + interval '1 minute')", [a.userId, $1]);
    expect((await relay().send(a.key)).status).toBe(429); // a live hold still counts
  });

  it("code-write's second attempt runs only when the hold covers it", async () => {
    const scripted = () => {
      let checks = 0;
      return new MockAdapter((req) => (req.system === CODE_WRITE_SYSTEM ? "<file_content>\nexport const b = 2;\n</file_content>" : req.system === SELF_CHECK_SYSTEM && checks++ === 0 ? FAIL : PASS));
    };
    const rich = await createAccount(t.db, { plan: "active", balanceMicros: 20 * $1 });
    const r1 = await relay({ provider: scripted() }).send(rich.key, write);
    expect(r1.json.check.attempts).toBe(2);
    const [held] = (await t.db.query<{ amount_micros: string }>("SELECT amount_micros FROM wallet_holds WHERE user_id = $1", [rich.userId])).rows;
    const full = Number(held!.amount_micros);

    // The full hold is (attempt + check) + (second attempt + check), and a second attempt
    // costs slightly more (it carries the issues). Half of it covers one, not two.
    const tight = await createAccount(t.db, { plan: "active", balanceMicros: Math.ceil(full / 2) });
    const r2 = await relay({ provider: scripted() }).send(tight.key, write);
    expect(r2.status).toBe(200);
    expect(r2.json.check).toMatchObject({ passed: false, attempts: 1 });
    const w = await walletOf(t.db, tight.userId);
    expect(w.balance).toBeGreaterThanOrEqual(0);
  });
});

describe("trial: the service is free, AI usage is not", () => {
  it("by default the trial includes no free AI usage: with no credit, the request is refused before any model call", async () => {
    const a = await createAccount(t.db, { plan: "trialing", balanceMicros: 0 });
    const { send, provider } = relay();
    const r = await send(a.key);
    expect(r.status).toBe(402);
    expect(r.json.error.code).toBe("insufficient_balance");
    expect((provider as MockAdapter).calls).toHaveLength(0);
  });

  it("with credit, a trial customer pays for usage from it", async () => {
    const a = await createAccount(t.db, { plan: "trialing", balanceMicros: $1 });
    expect((await relay().send(a.key)).status).toBe(200);
    expect((await usageRows(a.userId)).at(-1)!.funding).toBe("wallet");
  });
});

// A free monthly allowance stays available as a setting (for a promotion), off by default.
const ALLOWANCE = { LESSUSAGE_TRIAL_MONTHLY_MICROS: "3000000" };
describe("trial allowance, when switched on", () => {
  it("trial usage is free to the customer and counts against the allowance", async () => {
    const a = await createAccount(t.db, { plan: "trialing", balanceMicros: 0 });
    const r = await relay({ accountEnv: ALLOWANCE }).send(a.key);
    expect(r.status).toBe(200);
    const [row] = await usageRows(a.userId);
    expect(row!.funding).toBe("trial");
    expect(Number(row!.cost_micros)).toBeGreaterThan(0);
    expect(await walletOf(t.db, a.userId)).toEqual({ balance: 0, ledger: 0, openHolds: 0 });
  });

  async function spend(userId: string, micros: number, daysAgo = 0) {
    await t.db.query(
      "INSERT INTO usage_events (user_id, ts, mode, provider, status, funding, cost_micros) VALUES ($1, now() - $3::int * interval '1 day', 'bulk_read', 'mock', 200, 'trial', $2)",
      [userId, micros, daysAgo],
    );
  }

  it("today's cap: refused with a message that says it renews tomorrow", async () => {
    const a = await createAccount(t.db, { plan: "trialing" });
    await spend(a.userId, $1);
    const { send, provider } = relay({ accountEnv: ALLOWANCE });
    const r = await send(a.key);
    expect(r.status).toBe(402);
    expect(r.json.error.code).toBe("insufficient_balance");
    expect(r.json.error.message).toMatch(/today's free AI allowance/);
    expect((provider as MockAdapter).calls).toHaveLength(0);
  });

  it("the monthly allowance: refused with a message about this month", async () => {
    const a = await createAccount(t.db, { plan: "trialing" });
    const now = new Date();
    // Spread over earlier days of this month when there are any; otherwise all today (then the day cap would trip first).
    const daysIntoMonth = now.getUTCDate() - 1;
    if (daysIntoMonth >= 3) {
      for (let d = 1; d <= 3; d++) await spend(a.userId, $1, d);
      const r = await relay({ accountEnv: ALLOWANCE }).send(a.key);
      expect(r.status).toBe(402);
      expect(r.json.error.message).toMatch(/this month's free AI allowance/);
    } else {
      const r = await relay({ accountEnv: { ...ALLOWANCE, LESSUSAGE_TRIAL_DAILY_MICROS: String(10 * $1) } }).send(a.key);
      expect(r.status).toBe(200);
      await spend(a.userId, 3 * $1);
      const r2 = await relay({ accountEnv: { ...ALLOWANCE, LESSUSAGE_TRIAL_DAILY_MICROS: String(10 * $1) } }).send(a.key);
      expect(r2.json.error.message).toMatch(/this month's free AI allowance/);
    }
  });

  it("last month's usage doesn't count against this month", async () => {
    const a = await createAccount(t.db, { plan: "trialing" });
    await spend(a.userId, 3 * $1, 40);
    expect((await relay({ accountEnv: ALLOWANCE }).send(a.key)).status).toBe(200);
  });

  it("with the allowance used, prepaid credit keeps it working", async () => {
    const a = await createAccount(t.db, { plan: "trialing", balanceMicros: $1 });
    await spend(a.userId, $1);
    const r = await relay({ accountEnv: ALLOWANCE }).send(a.key);
    expect(r.status).toBe(200);
    expect((await usageRows(a.userId)).at(-1)!.funding).toBe("wallet");
    expect((await walletOf(t.db, a.userId)).balance).toBeLessThan($1);
  });
});

describe("rate limit", () => {
  it("a burst beyond the limit is refused with 429 and Retry-After, before any model call", async () => {
    const a = await createAccount(t.db, { plan: "active", balanceMicros: $1 });
    const { send, provider } = relay({ accountEnv: { LESSUSAGE_RATE_BURST: "2", LESSUSAGE_RATE_PER_MINUTE: "1" } });
    expect((await send(a.key)).status).toBe(200);
    expect((await send(a.key)).status).toBe(200);
    const third = await send(a.key);
    expect(third.status).toBe(429);
    expect(third.json.error.code).toBe("rate_limited");
    expect((provider as MockAdapter).calls).toHaveLength(2);
  });

  it("is per user: one user's burst doesn't limit another", async () => {
    const env = { LESSUSAGE_RATE_BURST: "1", LESSUSAGE_RATE_PER_MINUTE: "1" };
    const a = await createAccount(t.db, { plan: "active", balanceMicros: $1 });
    const b = await createAccount(t.db, { plan: "active", balanceMicros: $1 });
    const { send } = relay({ accountEnv: env });
    expect((await send(a.key)).status).toBe(200);
    expect((await send(a.key)).status).toBe(429);
    expect((await send(b.key)).status).toBe(200);
  });
});

describe("when the account database misbehaves", () => {
  it("a failure to check the account steps aside (500, short pause), without calling the model", async () => {
    const a = await createAccount(t.db, { plan: "active", balanceMicros: $1 });
    const provider = new MockAdapter();
    const { send } = relay({ provider, accounts: { begin: () => Promise.reject(new Error("connection refused")), finish: async () => {} } });
    const r = await send(a.key);
    expect(r.status).toBe(500);
    expect(r.json.error.code).toBe("internal");
    expect(r.log.error_code).toBe("accounts_unavailable");
    expect(provider.calls).toHaveLength(0);
  });

  it("a failure to record usage still returns the answer, and raises the alarm in the log", async () => {
    const a = await createAccount(t.db, { plan: "active", balanceMicros: $1 });
    const real = createAccounts(t.db, loadAccountConfig({}));
    const { send } = relay({ accounts: { begin: real.begin, finish: () => Promise.reject(new Error("connection reset")) } });
    const r = await send(a.key);
    expect(r.status).toBe(200);
    expect(r.log.metering_failed).toBe(true);
  });

  it("the charge is never more than the hold", async () => {
    const a = await createAccount(t.db, { plan: "active", balanceMicros: $1 });
    const real = createAccounts(t.db, loadAccountConfig({}));
    let charged = -1;
    const accounts: Accounts = {
      begin: async (userId, hold) => ({ ...(await real.begin(userId, hold)), amountMicros: 1 }),
      finish: async (res, usage) => {
        charged = usage.costMicros;
        await real.finish(res, usage);
      },
    };
    const r = await relay({ accounts }).send(a.key);
    expect(r.status).toBe(200);
    expect(charged).toBe(1);
    expect(r.json.usage.cost_cents).toBe(0.0001);
    expect((await walletOf(t.db, a.userId)).balance).toBe($1 - 1);
  });
});
