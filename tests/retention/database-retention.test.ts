/**
 * ZERO RETENTION in the database.
 *
 * Phase 1 adds a database to the relay's request path (key lookup, account
 * checks, the usage row). This test sends metered requests carrying unique
 * canary strings in every part (file path, file content, question, spec,
 * reference, target) with the model answering with canaries too, across the
 * paths that write to the database: a read, a read split into parts, a write
 * with a second attempt, a failed call, and refusals. Then it reads back every
 * row of every table in the database, as text, and asserts that no canary
 * appears in any encoding. The log output is captured and scanned the same way.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { BULK_READ_MERGE_SYSTEM, CODE_WRITE_SYSTEM } from "../../packages/prompts/src/index";
import { MockAdapter, ProviderError, type DelegationRequest } from "../../packages/providers/src/index";
import { createAccounts, createDelegateHandler, createLogger, dbAuthenticator, loadAccountConfig, loadRelayConfig } from "../../packages/core/src/index";
import { canary, variants } from "../helpers/canary";
import { freshDb, type TestDb } from "../helpers/db";
import { TEST_PEPPER, createAccount } from "../helpers/fixtures";

let t: TestDb;
beforeAll(async () => {
  t = await freshDb();
});
afterAll(async () => {
  await t?.drop();
});

/** Every row of every table in the public schema, as JSON text (bytea as hex). */
async function dumpDatabase(): Promise<string> {
  const { rows: tables } = await t.db.query<{ table_name: string }>(
    "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY table_name",
  );
  expect(tables.length).toBeGreaterThan(10);
  const out: string[] = [];
  for (const { table_name } of tables) {
    const { rows } = await t.db.query<{ r: unknown }>(`SELECT row_to_json(x)::text AS r FROM public.${JSON.stringify(table_name)} x`);
    for (const row of rows) out.push(`${table_name}: ${row.r}`);
  }
  return out.join("\n");
}

describe("zero retention: database", () => {
  it("no request or answer content is written to any table, on any path", async () => {
    const c = {
      path: canary("PATH"),
      content: canary("CONTENT"),
      question: canary("QUESTION"),
      spec: canary("SPEC"),
      target: canary("TARGET"),
      answer: canary("ANSWER"),
      issue: canary("ISSUE"),
      error: canary("ERROR"),
    };
    const fileContent = `export const token = "${c.content}";\nexport function handler() {\n  return "${c.content}-tail";\n}\n`;
    let checks = 0;
    const respond = (req: DelegationRequest) => {
      if (req.user.includes("FAIL_NOW")) throw Object.assign(new ProviderError("busy"), { message: c.error });
      if (req.system === CODE_WRITE_SYSTEM) return `<file_content>\nexport const x = "${c.answer}";\n</file_content>`;
      if (req.jsonSchema) return JSON.stringify(checks++ === 0 ? { passed: false, issues: [c.issue] } : { passed: true, issues: [] });
      if (req.system === BULK_READ_MERGE_SYSTEM) return `- \`merged\` — src/${c.path}.ts:1 — ${c.answer}`;
      return `- \`token\` — src/${c.path}.ts:1 — ${c.answer}`;
    };

    const lines: string[] = [];
    const makeRelay = (partTokens?: string) =>
      createDelegateHandler({
        provider: new MockAdapter(respond),
        authenticate: dbAuthenticator(t.db, TEST_PEPPER),
        // The free trial allowance switched on, so the trial-funded path is covered too.
        accounts: createAccounts(t.db, loadAccountConfig({ LESSUSAGE_TRIAL_MONTHLY_MICROS: "3000000" })),
        logger: createLogger({ write: (l) => lines.push(l) }),
        config: loadRelayConfig(partTokens ? { LESSUSAGE_PART_TOKENS: partTokens } : {}),
      });
    const relay = makeRelay();
    const splitRelay = makeRelay("500");
    const post = (key: string, body: unknown) =>
      new Request("http://relay.test/v1/delegate", { method: "POST", headers: { authorization: `Bearer ${key}` }, body: JSON.stringify(body) });

    const paying = await createAccount(t.db, { plan: "active", balanceMicros: 20_000_000 });
    const trial = await createAccount(t.db, { plan: "trialing" });
    const broke = await createAccount(t.db, { plan: "active", balanceMicros: 0 });
    const lapsed = await createAccount(t.db, { plan: "canceled", balanceMicros: 1_000_000 });
    const big = Array.from({ length: 200 }, (_, i) => `export const v${i} = "${c.content}";`).join("\n");

    const statuses: number[] = [];
    const run = async (h: typeof relay, key: string, body: unknown) => statuses.push((await h(post(key, body), { requestId: `r${statuses.length}` })).status);
    const read = { mode: "bulk-read", question: `What is ${c.question}?`, files: [{ path: `src/${c.path}.ts`, content: fileContent }] };
    const write = { mode: "code-write", spec: `Write ${c.spec}`, reference: `src/${c.path}.ts`, target: `src/${c.target}.ts`, files: [{ path: `src/${c.path}.ts`, content: fileContent }] };

    vi.spyOn(console, "log").mockImplementation((...a) => lines.push(a.join(" ")));
    vi.spyOn(console, "error").mockImplementation((...a) => lines.push(a.join(" ")));
    try {
      await run(relay, paying.key, read);
      await run(splitRelay, paying.key, { ...read, files: [{ path: `src/${c.path}.ts`, content: big }] });
      await run(relay, paying.key, write); // the first check fails with an issue, so it writes twice
      await run(relay, trial.key, read);
      await run(relay, paying.key, { ...read, question: `FAIL_NOW ${c.question}` });
      await run(relay, broke.key, read);
      await run(relay, lapsed.key, write);
    } finally {
      vi.restoreAllMocks();
    }
    expect(statuses).toEqual([200, 200, 200, 200, 503, 402, 402]);

    const dump = await dumpDatabase();
    // The paths really did write rows: usage for each served request, a ledger row per charge, holds.
    expect(dump.match(/^usage_events: /gm)?.length).toBe(5);
    expect(dump).toMatch(/^credits: .*"kind":"usage"/m);
    expect(dump).toMatch(/^wallet_holds: /m);

    const haystack = `${dump}\n${lines.join("\n")}`;
    for (const secret of [...Object.values(c), fileContent]) {
      for (const v of variants(secret)) {
        expect(haystack.includes(v), `content reached the database or the log (${secret.slice(0, 14)}…, form: ${v.slice(0, 12)}…)`).toBe(false);
      }
    }
  });
});
