/**
 * ZERO RETENTION, verified.
 *
 * Hard requirement: the relay never writes request or response content to any
 * log, file or database, at any log level. Only metadata may be persisted.
 *
 * Method: put unique canary strings in every part of a request (file path, file
 * content, question, spec) and in the model's answer, run real requests through
 * the production handler, and capture everything the process could emit:
 *   - stdout and stderr (Netlify Functions ship both to the log drain)
 *   - every console method
 *   - every fs write API (sync, callback, promise and stream)
 * with the Anthropic SDK's own logging turned up to debug (ANTHROPIC_LOG=debug).
 * Then assert that no canary appears in any form: raw, base64 at every byte
 * alignment, hex, URL-encoded or JSON-escaped. Error paths are covered too:
 * a provider error whose message carries content, and invalid input carrying content.
 *
 * The "real provider" suite sends a real request to Anthropic through the deployed
 * Netlify Function entry point. It runs whenever ANTHROPIC_API_KEY is set (CI and
 * the Phase 0 proof) and is skipped, with a visible notice, when it isn't. In a
 * Claude Code cloud session, where the runtime withholds that name, the key can
 * be given as LESSUSAGE_ANTHROPIC_API_KEY instead.
 */
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BULK_READ_MERGE_SYSTEM, CODE_WRITE_SYSTEM } from "../../packages/prompts/src/index";
import { GoogleAdapter, MockAdapter, OpenAIAdapter, ProviderError } from "../../packages/providers/src/index";
import { createDelegateHandler, createLogger, loadRelayConfig, phase0Authenticator, sha256Hex } from "../../packages/core/src/index";
import { canary, variants } from "../helpers/canary";

const KEY = `lu_test_${"c".repeat(40)}`;

/** Records everything written anywhere, without letting it reach the terminal or disk. */
function captureAllOutput() {
  const captured: string[] = [];
  const toText = (a: unknown): string => {
    if (typeof a === "string") return a;
    if (a instanceof Uint8Array) return Buffer.from(a).toString("utf8");
    try {
      return JSON.stringify(a) ?? String(a);
    } catch {
      return String(a);
    }
  };
  const record = (...args: unknown[]) => captured.push(args.map(toText).join(" "));

  vi.spyOn(process.stdout, "write").mockImplementation((chunk: unknown) => (record(chunk), true));
  vi.spyOn(process.stderr, "write").mockImplementation((chunk: unknown) => (record(chunk), true));
  for (const m of ["log", "info", "warn", "error", "debug", "trace", "dir"] as const) {
    vi.spyOn(console, m).mockImplementation(record);
  }
  const fsWrites = ["writeFileSync", "appendFileSync", "writeSync", "writeFile", "appendFile", "write", "createWriteStream"] as const;
  for (const m of fsWrites) {
    vi.spyOn(fs, m).mockImplementation(((...args: unknown[]) => {
      record(`fs.${m}`, ...args);
      throw new Error("A file write was attempted during a relay request.");
    }) as never);
  }
  for (const m of ["writeFile", "appendFile"] as const) {
    vi.spyOn(fsp, m).mockImplementation((async (...args: unknown[]) => {
      record(`fsp.${m}`, ...args);
      throw new Error("A file write was attempted during a relay request.");
    }) as never);
  }
  return captured;
}

function assertNoLeak(captured: string[], secrets: string[]) {
  const haystack = captured.join("\n");
  for (const s of secrets) {
    for (const v of variants(s)) {
      expect(haystack.includes(v), `payload leaked into output (${s.slice(0, 14)}…, form: ${v.slice(0, 12)}…)`).toBe(false);
    }
  }
  expect(haystack, "a file write was attempted").not.toMatch(/fsp?\./);
}

function post(body: unknown, key = KEY) {
  return new Request("http://relay.test/v1/delegate", {
    method: "POST",
    headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

let savedLog: string | undefined;
beforeEach(() => {
  savedLog = process.env.ANTHROPIC_LOG;
  process.env.ANTHROPIC_LOG = "debug";
});
afterEach(() => {
  vi.restoreAllMocks();
  if (savedLog === undefined) delete process.env.ANTHROPIC_LOG;
  else process.env.ANTHROPIC_LOG = savedLog;
});

describe("zero retention: production handler, mock model", () => {
  const c = {
    path: canary("PATH"),
    content: canary("CONTENT"),
    question: canary("QUESTION"),
    spec: canary("SPEC"),
    answer: canary("ANSWER"),
    error: canary("ERROR"),
  };
  const fileContent = `export const token = "${c.content}";\nexport function handler() {\n  return "${c.content}-tail";\n}\n`;

  function relay(respond: ConstructorParameters<typeof MockAdapter>[0]) {
    return createDelegateHandler({
      provider: new MockAdapter(respond),
      authenticate: phase0Authenticator(sha256Hex(KEY)),
      logger: createLogger(), // the production sink: stdout
      config: loadRelayConfig({}),
    });
  }

  it("bulk-read: nothing from the request or the answer reaches any output", async () => {
    const handle = relay(() => `- \`token\` — src/${c.path}.ts:1 — ${c.answer}`);
    const captured = captureAllOutput();
    const res = await handle(post({ mode: "bulk-read", question: `What is ${c.question}?`, files: [{ path: `src/${c.path}.ts`, content: fileContent }] }), { requestId: "r1" });
    const body = (await res.json()) as { answer: string; error?: unknown };
    vi.restoreAllMocks();
    expect(res.status).toBe(200);
    expect(body.answer).toContain(c.answer); // the content really flowed through
    expect(captured.some((l) => l.includes('"event":"delegate"'))).toBe(true); // and metadata was logged
    assertNoLeak(captured, [c.path, c.content, c.question, c.answer, fileContent]);
  });

  it("bulk-read split into parts: nothing from the parts, their answers or the combined answer reaches any output", async () => {
    const handle = createDelegateHandler({
      provider: new MockAdapter((req) => (req.system === BULK_READ_MERGE_SYSTEM ? `- \`merged\` — src/${c.path}.ts:1 — ${c.answer}` : `- \`part\` — src/${c.path}.ts:2 — ${c.error}`)),
      authenticate: phase0Authenticator(sha256Hex(KEY)),
      logger: createLogger(),
      config: loadRelayConfig({ LESSUSAGE_PART_TOKENS: "500" }),
    });
    const big = Array.from({ length: 200 }, (_, i) => `export const v${i} = "${c.content}";`).join("\n");
    const captured = captureAllOutput();
    const res = await handle(post({ mode: "bulk-read", question: `Where is ${c.question}?`, files: [{ path: `src/${c.path}.ts`, content: big }] }), { requestId: "r1b" });
    const body = (await res.json()) as { answer: string };
    vi.restoreAllMocks();
    expect(res.status).toBe(200);
    expect(body.answer).toContain(c.answer);
    const meta = captured.find((l) => l.includes('"event":"delegate"')) ?? "";
    expect(JSON.parse(meta).chunks).toBeGreaterThan(1); // it really was split
    assertNoLeak(captured, [c.path, c.content, c.question, c.answer, c.error]);
  });

  it("code-write: nothing from the spec, references or generated file reaches any output", async () => {
    const handle = relay((req) =>
      req.system === CODE_WRITE_SYSTEM ? `<file_content>\nexport const x = "${c.answer}";\n</file_content>` : JSON.stringify({ passed: true, issues: [] }),
    );
    const captured = captureAllOutput();
    const res = await handle(
      post({ mode: "code-write", spec: `Write ${c.spec}`, reference: `src/${c.path}.ts`, target: `src/${c.path}-new.ts`, files: [{ path: `src/${c.path}.ts`, content: fileContent }] }),
      { requestId: "r2" },
    );
    const body = (await res.json()) as { answer: string; error?: unknown };
    vi.restoreAllMocks();
    expect(res.status).toBe(200);
    expect(body.answer).toContain(c.answer);
    assertNoLeak(captured, [c.path, c.content, c.spec, c.answer]);
  });

  it("a provider error whose message carries content is not logged or returned", async () => {
    const handle = relay(() => {
      throw new Error(`upstream said: ${c.error} ${c.content}`);
    });
    const captured = captureAllOutput();
    const res = await handle(post({ mode: "bulk-read", question: c.question, files: [{ path: "a.ts", content: fileContent }] }), { requestId: "r3" });
    const text = await res.text();
    vi.restoreAllMocks();
    expect(res.status).toBe(500);
    assertNoLeak([...captured, text], [c.error, c.content, c.question]);
  });

  it("a declined or failed call carrying content is not logged or returned", async () => {
    for (const kind of ["declined", "rejected", "busy", "unavailable", "timeout"] as const) {
      const handle = relay(() => {
        throw Object.assign(new ProviderError(kind), { message: c.error });
      });
      const captured = captureAllOutput();
      const res = await handle(post({ mode: "bulk-read", question: c.question, files: [{ path: "a.ts", content: fileContent }] }), { requestId: "r4" });
      const text = await res.text();
      vi.restoreAllMocks();
      assertNoLeak([...captured, text], [c.error, c.content, c.question]);
    }
  });

  it("invalid input carrying content is not echoed in the error or the log", async () => {
    const handle = relay(() => "- x");
    const captured = captureAllOutput();
    const responses: string[] = [];
    const bodies = [
      { mode: c.question, files: [{ path: "a.ts", content: fileContent }] },
      { mode: "bulk-read", question: "q", reference: c.path, files: [{ path: "a.ts", content: fileContent }] },
      { mode: "bulk-read", question: "q", files: [{ path: c.path, content: 42 }] },
      `{"mode":"bulk-read","question":"${c.question}", broken`,
    ];
    for (const b of bodies) responses.push(await (await handle(post(b), { requestId: "r5" })).text());
    vi.restoreAllMocks();
    assertNoLeak([...captured, ...responses], [c.question, c.path, c.content]);
  });

  it("an unauthorized request with content is not logged", async () => {
    const handle = relay(() => "- x");
    const captured = captureAllOutput();
    const res = await handle(post({ mode: "bulk-read", question: c.question, files: [{ path: "a.ts", content: fileContent }] }, `lu_test_${"d".repeat(40)}`), {
      requestId: "r6",
    });
    vi.restoreAllMocks();
    expect(res.status).toBe(401);
    assertNoLeak(captured, [c.question, c.content]);
  });
});

const realKey = process.env.ANTHROPIC_API_KEY || process.env.LESSUSAGE_ANTHROPIC_API_KEY || "";
const hasKey = realKey.length > 0;
if (!hasKey) {
  // Visible in the test output so a skipped real-provider run is never mistaken for a pass.
  process.stdout.write("\n[zero-retention] No Anthropic key (ANTHROPIC_API_KEY or LESSUSAGE_ANTHROPIC_API_KEY): the real-provider leak test is SKIPPED.\n\n");
}

describe("zero retention: OpenAI and Google adapters, provider HTTP stood in for", () => {
  const c = {
    path: canary("PATH"),
    content: canary("CONTENT"),
    question: canary("QUESTION"),
    answer: canary("ANSWER"),
    error: canary("ERROR"),
  };
  const fileContent = `export const token = "${c.content}";\n`;
  const body = { mode: "bulk-read", question: `What is ${c.question}?`, files: [{ path: `src/${c.path}.ts`, content: fileContent }] };
  const none = { readModel: null, readEffort: null, writeModel: null, writeEffort: null };

  const openaiReply = (text: string) => ({
    status: "completed",
    model: "gpt-6-luna",
    output: [{ type: "message", content: [{ type: "output_text", text }] }],
    usage: { input_tokens: 100, output_tokens: 20 },
  });
  const googleReply = (text: string) => ({
    status: "completed",
    model: "gemini-3.5-flash-lite",
    steps: [{ type: "model_output", content: [{ type: "text", text }] }],
    usage: { total_input_tokens: 100, total_output_tokens: 20, total_thought_tokens: 5 },
  });

  function relay(provider: "openai" | "google", status: number, reply: unknown) {
    const fetch = async () => new Response(JSON.stringify(reply), { status, headers: { "content-type": "application/json" } });
    const adapter = provider === "openai" ? new OpenAIAdapter({ apiKey: "sk-test", fetch }) : new GoogleAdapter({ apiKey: "g-test", fetch });
    const fallback = new MockAdapter(() => "- unused", { id: "anthropic" });
    return createDelegateHandler({
      provider: fallback,
      providers: { anthropic: fallback, [provider]: adapter },
      authenticate: async () => ({ keyId: "k-test", userId: null, choice: { provider, ...none } }),
      logger: createLogger(),
      config: loadRelayConfig({}),
    });
  }

  for (const provider of ["openai", "google"] as const) {
    it(`${provider}: a real answer flows through, and nothing from the request or the answer reaches any output`, async () => {
      const text = `- \`token\` — src/${c.path}.ts:1 — ${c.answer}`;
      const handle = relay(provider, 200, provider === "openai" ? openaiReply(text) : googleReply(text));
      const captured = captureAllOutput();
      const res = await handle(post(body), { requestId: `zr-${provider}` });
      const out = (await res.json()) as { answer: string };
      vi.restoreAllMocks();
      expect(res.status).toBe(200);
      expect(out.answer).toContain(c.answer);
      const meta = captured.find((l) => l.includes('"event":"delegate"')) ?? "";
      expect(JSON.parse(meta).provider).toBe(provider);
      assertNoLeak(captured, [c.path, c.content, c.question, c.answer, fileContent]);
    });

    it(`${provider}: an error whose message echoes content is not logged or returned`, async () => {
      for (const status of [400, 429, 500]) {
        const handle = relay(provider, status, { error: { code: status, status: "INVALID_ARGUMENT", type: "invalid_request_error", message: `${c.error} ${c.content}` } });
        const captured = captureAllOutput();
        const res = await handle(post(body), { requestId: `zr-${provider}-${status}` });
        const text = await res.text();
        vi.restoreAllMocks();
        expect(res.status).toBeGreaterThanOrEqual(400);
        assertNoLeak([...captured, text], [c.error, c.content, c.question, c.path]);
      }
    });
  }
});

describe.skipIf(!hasKey)("zero retention: deployed Netlify Function entry, real Anthropic call", () => {
  it("a real bulk-read leaks nothing, even with ANTHROPIC_LOG=debug", async () => {
    const userKey = `lu_test_${randomBytes(20).toString("hex")}`;
    process.env.LESSUSAGE_PHASE0_KEY_SHA256 = sha256Hex(userKey);
    process.env.ANTHROPIC_API_KEY ||= realKey; // the function reads the standard name
    vi.resetModules();
    const fn = await import("../../netlify/functions/delegate.mts");

    const secretValue = canary("REAL");
    const question = canary("REALQ");
    const fileContent = [
      "// Configuration for the billing service.",
      `export const BILLING_SECRET_MARKER = "${secretValue}";`,
      "export const RETRY_LIMIT = 3;",
      "export function retryDelay(attempt: number): number {",
      "  return Math.min(30_000, 2 ** attempt * 100);",
      "}",
      "",
    ].join("\n");

    const captured = captureAllOutput();
    let res: Response;
    try {
      res = await fn.default(
        post({ mode: "bulk-read", question: `Quote the exact string value of BILLING_SECRET_MARKER. (Request tag: ${question})`, files: [{ path: "src/billing/config.ts", content: fileContent }] }, userKey),
        { requestId: "real-1" } as never,
      );
    } finally {
      vi.restoreAllMocks();
    }
    const body = (await res.json()) as { answer: string; error?: unknown };
    expect(res.status, JSON.stringify(body.error ?? {})).toBe(200);
    expect(body.answer).toContain(secretValue); // the model really read the content and repeated it
    expect(captured.some((l) => l.includes('"event":"delegate"') && l.includes('"status":200'))).toBe(true);
    assertNoLeak(captured, [secretValue, question, fileContent.split("\n")[2]!, fileContent.split("\n")[3]!, body.answer]);
  }, 90_000);
});
