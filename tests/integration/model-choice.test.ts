/**
 * The AI model page end to end, against real Postgres: what the console
 * offers, saving a choice (checked against the catalog and the providers this
 * server has keys for), and the relay answering with that choice and metering
 * it under the right provider and model.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CODE_WRITE_SYSTEM } from "../../packages/prompts/src/index";
import { MockAdapter } from "../../packages/providers/src/index";
import {
  SESSION_COOKIE,
  createAccounts,
  createConsoleRoutes,
  createDelegateHandler,
  createLogger,
  createSession,
  dbAuthenticator,
  loadAccountConfig,
  loadRelayConfig,
} from "../../packages/core/src/index";
import { freshDb, type TestDb } from "../helpers/db";
import { TEST_PEPPER, createAccount } from "../helpers/fixtures";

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

async function account() {
  const a = await createAccount(t.db, { plan: "active", balanceMicros: 5_000_000 });
  await t.db.query("INSERT INTO provider_configs (user_id) VALUES ($1)", [a.userId]); // as sign-up does
  const cookie = `${SESSION_COOKIE}=${await createSession(t.db, a.userId, { mfa: false })}`;
  const get = async () => {
    const res = await routes.models(new Request(`${SITE}/api/models`, { headers: { cookie } }));
    return { status: res.status, body: (await res.json()) as any };
  };
  const save = async (body: unknown, headers: Record<string, string> = {}) => {
    const res = await routes.models(
      new Request(`${SITE}/api/models`, {
        method: "POST",
        headers: { cookie, origin: SITE, "x-requested-with": "lessusage", "content-type": "application/json", ...headers },
        body: JSON.stringify(body),
      }),
    );
    return { status: res.status, body: (await res.json()) as any };
  };
  return { ...a, get, save };
}

describe("console: AI model", () => {
  it("lists every provider with its models, efforts and customer prices, and marks which can be chosen", async () => {
    const a = await account();
    const { status, body } = await a.get();
    expect(status).toBe(200);
    expect(body.providers.map((p: any) => [p.id, p.available])).toEqual([
      ["anthropic", true],
      ["openai", true],
      ["google", false],
    ]);
    const haiku = body.providers[0].models.find((m: any) => m.id === "claude-haiku-5-5");
    expect(haiku.efforts.map((e: any) => e.label)).toEqual(["Low", "Medium", "High", "Extra high", "Maximum"]);
    // $0.10 / $0.50 list; AI work is at cost (no margin) by default.
    expect(haiku.price).toEqual({ read_usd_per_mtok: 0.1, write_usd_per_mtok: 0.5 });
    expect(body.choice).toEqual({ provider: "anthropic", read: { model: "claude-haiku-5-5", effort: "low" }, write: { model: "claude-sonnet-5-5", effort: "medium" } });
    expect(body.deadline_seconds).toBe(25);
  });

  it("saves a valid choice, records it in the audit log, and shows it next time", async () => {
    const a = await account();
    const choice = { provider: "openai", read: { model: "gpt-6-luna", effort: "none" }, write: { model: "gpt-6.2-astra", effort: "high" } };
    const saved = await a.save(choice);
    expect(saved.status).toBe(200);
    expect(saved.body.choice).toEqual(choice);
    expect((await a.get()).body.choice).toEqual(choice);
    const { rows } = await t.db.query<{ details: any }>("SELECT details FROM audit_log WHERE target_user_id = $1 AND action = 'model.changed'", [a.userId]);
    expect(rows[0]!.details).toEqual({ provider: "openai", read_model: "gpt-6-luna", read_effort: "none", write_model: "gpt-6.2-astra", write_effort: "high" });
  });

  it("refuses a provider without a server key, a model from another provider, and an effort the model doesn't have", async () => {
    const a = await account();
    const g = await a.save({ provider: "google", read: { model: "gemini-3.5-flash-lite", effort: "low" }, write: { model: "gemini-4-hydrogen", effort: "medium" } });
    expect(g.status).toBe(409);
    expect(g.body.error.message).toBe("Google (Gemini) isn't available yet. Please pick another provider.");
    expect((await a.save({ provider: "openai", read: { model: "claude-haiku-5-5", effort: "low" }, write: { model: "gpt-6.2-sol", effort: "medium" } })).status).toBe(400);
    expect((await a.save({ provider: "openai", read: { model: "gpt-6-luna", effort: "low" }, write: { model: "gpt-6.2-sol", effort: "none" } })).status).toBe(400);
    expect((await a.save({ provider: "openai", read: { model: "gpt-6-luna", effort: "turbo" }, write: { model: "gpt-6.2-sol", effort: "low" } })).status).toBe(400);
    expect((await a.get()).body.choice.provider).toBe("anthropic");
  });

  it("only saves from the account page (same origin, custom header)", async () => {
    const a = await account();
    const valid = { provider: "openai", read: { model: "gpt-6-luna", effort: "low" }, write: { model: "gpt-6.2-sol", effort: "medium" } };
    expect((await a.save(valid, { origin: "https://evil.test" })).status).toBe(403);
    expect((await a.save(valid, { "x-requested-with": "" })).status).toBe(403);
  });
});

describe("relay: answers with the account's choice", () => {
  const PASS = JSON.stringify({ passed: true, issues: [] });
  const respond = (req: { system: string }) => (req.system === CODE_WRITE_SYSTEM ? "<file_content>\nexport const b = 2;\n</file_content>" : PASS);
  const anthropic = new MockAdapter(respond, { id: "anthropic" });
  const openai = new MockAdapter(respond, { id: "openai" });
  const lines: string[] = [];
  const handle = () =>
    createDelegateHandler({
      provider: anthropic,
      providers: { anthropic, openai },
      authenticate: dbAuthenticator(t.db, TEST_PEPPER),
      accounts: createAccounts(t.db, loadAccountConfig({})),
      logger: createLogger({ write: (l) => lines.push(l) }),
      config: loadRelayConfig({}),
    });
  const write = { mode: "code-write", spec: "Export b equal to 2.", reference: "src/a.ts", target: "src/b.ts", files: [{ path: "src/a.ts", content: "export const a = 1;\n" }] };
  const send = async (key: string) =>
    handle()(new Request("http://relay.test/v1/delegate", { method: "POST", headers: { authorization: `Bearer ${key}` }, body: JSON.stringify(write) }), { requestId: `m-${lines.length}` });

  it("uses the chosen provider, model and effort, and meters them", async () => {
    const a = await account();
    await a.save({ provider: "openai", read: { model: "gpt-6-luna", effort: "low" }, write: { model: "gpt-6.2-astra", effort: "xhigh" } });
    const before = openai.calls.length;
    const res = await send(a.key);
    expect(res.status).toBe(200);
    const calls = openai.calls.slice(before);
    expect(calls.map((c) => [c.model, c.effort])).toEqual([
      ["gpt-6.2-astra", "xhigh"], // writes
      ["gpt-6.2-astra", "low"], // checks
    ]);
    expect(JSON.parse(lines.at(-1)!).provider).toBe("openai");
    const { rows } = await t.db.query<{ provider: string; model: string; cost_micros: string }>("SELECT provider, model, cost_micros FROM usage_events WHERE user_id = $1", [a.userId]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ provider: "openai", model: "gpt-6.2-astra" });
    expect(Number(rows[0]!.cost_micros)).toBeGreaterThan(0);
  });

  it("an account that never chose keeps the service default", async () => {
    const a = await account();
    const before = anthropic.calls.length;
    expect((await send(a.key)).status).toBe(200);
    expect(anthropic.calls.slice(before).map((c) => c.model)).toEqual(["claude-sonnet-5-5", "claude-sonnet-5-5"]);
  });
});
