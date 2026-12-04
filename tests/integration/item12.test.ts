/**
 * Item 12, end to end: cancelling never cuts anyone off early.
 *
 * The real client (bulk-read and the Read hook, in bash) talks over HTTP to the
 * real relay handler, with real accounts in Postgres. The cancel request and
 * Stripe's webhook go through the real billing handlers (Stripe's signature
 * code is real; its API is a stand-in).
 *
 *   (a) Cancel the plan: it keeps working until the period ends, so
 *       /v1/delegate still answers and bulk-read still works.
 *   (b) Stripe ends the subscription at period end (customer.subscription.deleted):
 *       /v1/delegate answers subscription_inactive, bulk-read steps aside with
 *       a plain message, and the Read hook lets Claude Code read the file
 *       itself, as it would without Less Usage.
 */
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, chmodSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MockAdapter } from "../../packages/providers/src/index";
import {
  SESSION_COOKIE,
  createAccounts,
  createBillingRoutes,
  createDelegateHandler,
  createLogger,
  createSession,
  dbAuthenticator,
  loadAccountConfig,
  loadRelayConfig,
} from "../../packages/core/src/index";
import { freshDb, type TestDb } from "../helpers/db";
import { TEST_PEPPER, createAccount } from "../helpers/fixtures";
import { FakeGateway, signedEvent, subscriptionObject } from "../support/fake-billing";

const REPO = join(__dirname, "../..");
const BIN = join(REPO, "client/plugin/bin");
const HOOKS = join(REPO, "client/plugin/hooks");

let t: TestDb;
let server: Server;
let base = "";
let home = "";
let work = "";
const gateway = new FakeGateway();

beforeAll(async () => {
  t = await freshDb();
  const logger = createLogger({ write: () => {} });
  const delegate = createDelegateHandler({
    provider: new MockAdapter(async () => "- `value1` — src/big.ts:1 — the first exported value."),
    authenticate: dbAuthenticator(t.db, TEST_PEPPER),
    accounts: createAccounts(t.db, loadAccountConfig({})),
    logger,
    config: loadRelayConfig({}),
  });
  server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", base);
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) if (typeof v === "string") headers.set(k, v);
    const request = new Request(url, { method: req.method, headers, body: req.method === "POST" ? Buffer.concat(chunks) : undefined });
    const billing = createBillingRoutes({ db: t.db, gateway, siteUrl: base, logger, publishableKey: "pk_test_public" });
    const meta = { requestId: crypto.randomUUID() };
    const route: Record<string, () => Promise<Response>> = {
      "/v1/delegate": () => delegate(request, meta),
      "/api/billing/cancel": () => billing.cancel(request, meta),
      "/api/stripe/webhook": () => billing.webhook(request, meta),
    };
    const response = await (route[url.pathname]?.() ?? Promise.resolve(new Response(null, { status: 404 })));
    res.writeHead(response.status, Object.fromEntries(response.headers));
    res.end(Buffer.from(await response.arrayBuffer()));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;

  home = mkdtempSync(join(tmpdir(), "lu-item12-"));
  work = join(home, "work");
  mkdirSync(join(work, "src"), { recursive: true });
  const lines = Array.from({ length: 1200 }, (_, i) => `export const value${i + 1} = ${i + 1}; // line ${i + 1} of the file`).join("\n");
  writeFileSync(join(work, "src/big.ts"), `${lines}\n`);
});

afterAll(async () => {
  await new Promise<void>((r) => server?.close(() => r()));
  await t?.drop();
  if (home) rmSync(home, { recursive: true, force: true });
});

function env(): NodeJS.ProcessEnv {
  return {
    PATH: `${BIN}:${process.env.PATH}`,
    HOME: home,
    XDG_CONFIG_HOME: join(home, ".config"),
    XDG_STATE_HOME: join(home, ".state"),
    LANG: "C.UTF-8",
  };
}

function configure(key: string): void {
  const dir = join(home, ".config/lessusage");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "config"), `api_key=${key}\nendpoint=${base}\n`);
  chmodSync(join(dir, "config"), 0o600);
}

/** Runs a client script without blocking this process, which is also serving the relay. */
function run(cmd: string, args: string[], input?: string): Promise<{ status: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { cwd: work, env: env() });
    let stdout = "";
    let stderr = "";
    p.stdout.on("data", (d) => (stdout += d));
    p.stderr.on("data", (d) => (stderr += d));
    p.on("error", reject);
    p.on("close", (status) => resolve({ status, stdout, stderr }));
    p.stdin.end(input ?? "");
  });
}

const bulkRead = () => run(join(BIN, "bulk-read"), ["-q", "Which values are exported?", "-p", "src/big.ts"]);

async function readHook(): Promise<{ decision: "deny" | "notice" | "allow"; output: string }> {
  const input = JSON.stringify({ hook_event_name: "PreToolUse", tool_name: "Read", tool_input: { file_path: join(work, "src/big.ts") }, cwd: work });
  const r = await run(join(HOOKS, "check-file-size"), [], input);
  const out = r.stdout.trim();
  if (!out) return { decision: "allow", output: "" };
  const json = JSON.parse(out);
  return { decision: json.hookSpecificOutput?.permissionDecision === "deny" ? "deny" : json.systemMessage ? "notice" : "allow", output: out };
}

async function delegateStatus(key: string): Promise<{ status: number; code?: string }> {
  const res = await fetch(`${base}/v1/delegate`, {
    method: "POST",
    headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
    body: JSON.stringify({ mode: "bulk-read", question: "What is a?", files: [{ path: "src/a.ts", content: "export const a = 1;\n" }] }),
  });
  const body = (await res.json()) as { error?: { code: string } };
  return { status: res.status, code: body.error?.code };
}

async function planRow(userId: string) {
  const { rows } = await t.db.query<{ status: string; cancel_at_period_end: boolean }>("SELECT status, cancel_at_period_end FROM subscriptions WHERE user_id = $1 AND plan = 'hosted'", [userId]);
  return rows[0]!;
}

describe("item 12: cancelling keeps the plan working until Stripe ends it", () => {
  it("(a) after cancel the relay still serves; (b) after Stripe's period-end webhook it refuses and the client steps aside", async () => {
    // A paying customer with prepaid credit, linked to a Stripe subscription.
    const a = await createAccount(t.db, { plan: "active", balanceMicros: 5_000_000 });
    const customer = "cus_item12";
    const sub = "sub_item12";
    const periodEnd = new Date(Date.now() + 20 * 86_400_000);
    await t.db.query("UPDATE users SET stripe_customer_id = $2 WHERE id = $1", [a.userId, customer]);
    await t.db.query("UPDATE subscriptions SET stripe_subscription_id = $2, current_period_end = $3 WHERE user_id = $1", [a.userId, sub, periodEnd]);
    configure(a.key);

    // Working before anything happens: the hook sends big reads to bulk-read, which answers.
    expect((await readHook()).decision).toBe("deny");
    const before = await bulkRead();
    expect(before.status, before.stderr).toBe(0);
    expect(before.stdout).toContain("src/big.ts:1");

    // (a) Cancel from the console.
    const token = await createSession(t.db, a.userId, { mfa: false });
    const cancel = await fetch(`${base}/api/billing/cancel`, {
      method: "POST",
      headers: { cookie: `${SESSION_COOKIE}=${token}`, origin: base, "x-requested-with": "lessusage", "content-type": "application/json" },
      body: "{}",
    });
    expect(cancel.status).toBe(200);
    expect(await planRow(a.userId)).toEqual({ status: "active", cancel_at_period_end: true });
    // Stripe confirms the cancellation with an "updated" event; it changes nothing the relay checks.
    const updated = signedEvent("customer.subscription.updated", subscriptionObject({ id: sub, customer, status: "active", periodEnd, cancelAtPeriodEnd: true, userId: a.userId }));
    expect((await fetch(`${base}/api/stripe/webhook`, { method: "POST", headers: updated.headers, body: await updated.text() })).status).toBe(200);

    expect(await delegateStatus(a.key)).toEqual({ status: 200, code: undefined });
    const afterCancel = await bulkRead();
    expect(afterCancel.status, afterCancel.stderr).toBe(0);
    expect(afterCancel.stdout).toContain("src/big.ts:1");
    expect((await readHook()).decision).toBe("deny"); // still routing big reads through Less Usage

    // (b) The period ends: Stripe sends customer.subscription.deleted.
    const deleted = signedEvent("customer.subscription.deleted", subscriptionObject({ id: sub, customer, status: "canceled", periodEnd, userId: a.userId }));
    const delivered = await fetch(`${base}/api/stripe/webhook`, { method: "POST", headers: deleted.headers, body: await deleted.text() });
    expect(delivered.status).toBe(200);
    expect((await planRow(a.userId)).status).toBe("canceled");

    expect(await delegateStatus(a.key)).toEqual({ status: 402, code: "subscription_inactive" });
    const ended = await bulkRead();
    expect(ended.status).not.toBe(0);
    expect(ended.stderr).toContain("plan isn't active");
    expect(ended.stderr).not.toMatch(/\b402\b|subscription_inactive/); // plain words, no codes

    // The hook now lets Claude Code read the file itself: once with a notice that says why, then silently.
    const first = await readHook();
    expect(first.decision).toBe("notice");
    expect(first.output).toContain("plan isn't active");
    expect((await readHook()).decision).toBe("allow");
  });
});
