/**
 * The relay handler end to end (auth → limits → validation → model → pricing →
 * response), with the mock model so every branch is deterministic.
 */
import { describe, expect, it } from "vitest";
import { BULK_READ_SYSTEM, CODE_WRITE_SYSTEM, PROMPT_VERSION } from "../../packages/prompts/src/index";
import { MockAdapter, ProviderError, type DelegationRequest, type ProviderAdapter } from "../../packages/providers/src/index";
import { createDelegateHandler, createLogger, loadRelayConfig, phase0Authenticator, sha256Hex } from "../../packages/core/src/index";

const KEY = "lu_test_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";

function setup(provider: ProviderAdapter, configEnv: Record<string, string> = {}) {
  const lines: string[] = [];
  const handle = createDelegateHandler({
    provider,
    authenticate: phase0Authenticator(sha256Hex(KEY)),
    logger: createLogger({ write: (l) => lines.push(l) }),
    config: loadRelayConfig(configEnv),
  });
  const send = async (body: unknown, init: { key?: string | null; method?: string; raw?: string } = {}) => {
    const headers: Record<string, string> = { "content-type": "application/json" };
    const key = init.key === undefined ? KEY : init.key;
    if (key !== null) headers.authorization = `Bearer ${key}`;
    const method = init.method ?? "POST";
    const req = new Request("http://relay.test/v1/delegate", {
      method,
      headers,
      body: method === "GET" ? undefined : (init.raw ?? JSON.stringify(body)),
    });
    const res = await handle(req, { requestId: "req-1" });
    return { res, json: (await res.json()) as Record<string, any>, logs: lines.map((l) => JSON.parse(l)) };
  };
  return { send, lines };
}

const bulk = { mode: "bulk-read", question: "What does a do?", files: [{ path: "src/a.ts", content: "export const a = 1;\n" }] };
const write = {
  mode: "code-write",
  spec: "Export b equal to 2.",
  reference: "src/a.ts",
  target: "src/b.ts",
  files: [{ path: "src/a.ts", content: "export const a = 1;\n" }],
};

describe("access", () => {
  it("rejects a missing or wrong key with 401 and a plain-English message", async () => {
    const { send } = setup(new MockAdapter());
    for (const key of [null, "lu_test_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", "short"]) {
      const { res, json } = await send(bulk, { key });
      expect(res.status).toBe(401);
      expect(json.error.code).toBe("unauthorized");
      expect(json.error.message).toMatch(/key wasn't recognised/);
    }
  });
  it("checks the key before reading the body (an oversized body from a stranger isn't read)", async () => {
    const { send } = setup(new MockAdapter(), { LESSUSAGE_MAX_BODY_BYTES: "100" });
    const { res } = await send(null, { key: null, raw: "x".repeat(10_000) });
    expect(res.status).toBe(401);
  });
  it("only accepts POST", async () => {
    const { send } = setup(new MockAdapter());
    const { res } = await send(null, { method: "GET" });
    expect(res.status).toBe(405);
  });
});

describe("validation", () => {
  it("413 over the body limit", async () => {
    const { send } = setup(new MockAdapter(), { LESSUSAGE_MAX_BODY_BYTES: "100" });
    const { res, json } = await send({ ...bulk, question: "x".repeat(500) });
    expect(res.status).toBe(413);
    expect(json.error.message).toMatch(/too big to send/);
  });
  it("400 with field help for bad bodies", async () => {
    const { send } = setup(new MockAdapter());
    const cases: Array<[unknown, RegExp]> = [
      [{ ...bulk, files: [] }, /between 1 and 64 files/],
      [{ ...bulk, mode: "summarize" }, /"mode"/],
      [{ ...bulk, question: "  " }, /Add a "question"/],
      [{ ...write, spec: "" }, /Add a "spec"/],
      [{ ...write, reference: "other.ts" }, /"reference" must name one of the files/],
      [[1, 2], /JSON object/],
    ];
    for (const [body, msg] of cases) {
      const { res, json } = await send(body);
      expect(res.status).toBe(400);
      expect(json.error.message).toMatch(msg);
    }
    const { res } = await send(null, { raw: "{not json" });
    expect(res.status).toBe(400);
  });
});

describe("bulk-read", () => {
  it("answers with usage and cost, using Haiku 5.5 at low effort by default", async () => {
    const mock = new MockAdapter(() => "- `a` — src/a.ts:1 — the constant 1");
    const { send } = setup(mock);
    const { res, json, logs } = await send(bulk);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("x-request-id")).toBe("req-1");
    expect(json.answer).toBe("- `a` — src/a.ts:1 — the constant 1");
    expect(json.model).toBe("claude-haiku-5-5");
    expect(json.prompt_version).toBe(PROMPT_VERSION);
    expect(json.usage.input_units).toBeGreaterThan(0);
    expect(json.usage.output_units).toBeGreaterThan(0);
    expect(json.usage.cost_cents).toBeGreaterThan(0);
    expect(mock.calls).toEqual([expect.objectContaining({ model: "claude-haiku-5-5", effort: "low", json: false })]);
    expect(logs[0]).toMatchObject({ event: "delegate", status: 200, mode: "bulk-read", files_count: 1, attempts: 1 });
  });
  it("input_units excludes our own instructions", async () => {
    const mock = new MockAdapter(() => "- x");
    const { send } = setup(mock);
    const { json } = await send(bulk);
    const totalInput = Math.ceil((mock.calls[0]!.systemChars + mock.calls[0]!.userChars) / 4);
    expect(json.usage.input_units).toBe(totalInput - Math.ceil(BULK_READ_SYSTEM.length / 4));
  });
  it("an empty model answer is treated as unavailable, not returned", async () => {
    const { send } = setup(new MockAdapter(() => "   "));
    const { res } = await send(bulk);
    expect(res.status).toBe(502);
  });
});

describe("code-write", () => {
  function scripted(selfChecks: string[]) {
    let checks = 0;
    let gens = 0;
    const mock = new MockAdapter((req: DelegationRequest) => {
      if (req.system === CODE_WRITE_SYSTEM) {
        gens++;
        return `<file_content>\nexport const b = ${gens + 1};\n</file_content>`;
      }
      return selfChecks[checks++] ?? JSON.stringify({ passed: true, issues: [] });
    });
    return mock;
  }

  it("writes, self-checks with Sonnet 5.5 and structured output, and passes", async () => {
    const mock = scripted([JSON.stringify({ passed: true, issues: [] })]);
    const { send } = setup(mock);
    const { res, json } = await send(write);
    expect(res.status).toBe(200);
    expect(json.answer).toBe("export const b = 2;\n");
    expect(json.check).toEqual({ passed: true, issues: [], attempts: 1 });
    expect(mock.calls.map((c) => [c.model, c.effort, c.json])).toEqual([
      ["claude-sonnet-5-5", "medium", false],
      ["claude-sonnet-5-5", "low", true],
    ]);
  });
  it("regenerates once with the issues when the check fails, then checks again", async () => {
    const mock = scripted([JSON.stringify({ passed: false, issues: ["b should be 2"] }), JSON.stringify({ passed: true, issues: [] })]);
    const { send } = setup(mock);
    const { json } = await send(write);
    expect(json.check).toEqual({ passed: true, issues: [], attempts: 2 });
    expect(json.answer).toBe("export const b = 3;\n");
    expect(mock.calls).toHaveLength(4);
  });
  it("skips the regeneration when too little time is left", async () => {
    const mock = scripted([JSON.stringify({ passed: false, issues: ["x"] })]);
    const { send } = setup(mock, { LESSUSAGE_DEADLINE_MS: "50000", LESSUSAGE_REGENERATE_MIN_MS: "60000" });
    const { json } = await send(write);
    expect(json.check).toEqual({ passed: false, issues: ["x"], attempts: 1 });
    expect(mock.calls).toHaveLength(2);
  });
  it("marks the file unverified (not failed outright) when the check itself can't run", async () => {
    let n = 0;
    const mock = new MockAdapter((req) => {
      if (req.system === CODE_WRITE_SYSTEM) return "<file_content>\nexport const b = 2;\n</file_content>";
      n++;
      if (n === 1) throw new ProviderError("busy", 529);
      return "not json at all";
    });
    const { send } = setup(mock);
    const { res, json } = await send(write);
    expect(res.status).toBe(200);
    expect(json.check.passed).toBe(false);
    expect(json.check.issues[0]).toMatch(/wasn't verified/);
  });
});

describe("provider failures become plain-English, retry-able errors", () => {
  const cases: Array<[ProviderError | Error, number, string]> = [
    [new ProviderError("declined"), 422, "provider_declined"],
    [new ProviderError("rejected", 400), 422, "provider_rejected"],
    [new ProviderError("busy", 529), 503, "provider_busy"],
    [new ProviderError("unavailable"), 502, "provider_unavailable"],
    [new ProviderError("timeout"), 504, "timeout"],
    [new ProviderError("misconfigured", 401), 500, "internal"],
    [new Error("boom"), 500, "internal"],
  ];
  for (const [err, status, code] of cases) {
    it(`${err instanceof ProviderError ? err.kind : "unexpected"} → ${status} ${code}`, async () => {
      const { send } = setup(
        new MockAdapter(() => {
          throw err;
        }),
      );
      const { res, json, logs } = await send(bulk);
      expect(res.status).toBe(status);
      expect(json.error.code).toBe(code);
      expect(json.error.message).toMatch(/your coding tool/);
      expect(logs[0].status).toBe(status);
    });
  }
  it("a slow model is cut off at the deadline with 504", async () => {
    const { send } = setup(new MockAdapter(() => "- late", { delayMs: 2_000 }), { LESSUSAGE_DEADLINE_MS: "200" });
    const t0 = Date.now();
    const { res } = await send(bulk);
    expect(res.status).toBe(504);
    expect(Date.now() - t0).toBeLessThan(1_500);
  });
});
