/**
 * The relay handler end to end (auth → limits → validation → model → pricing →
 * response), with the mock model so every branch is deterministic.
 */
import { describe, expect, it } from "vitest";
import {
  BULK_READ_MERGE_SYSTEM,
  BULK_READ_PART_SYSTEM,
  BULK_READ_SYSTEM,
  CODE_WRITE_SYSTEM,
  NOTHING_RELEVANT,
  PROMPT_VERSION,
  SELF_CHECK_SYSTEM,
} from "../../packages/prompts/src/index";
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
    [new ProviderError("quota", 400), 500, "internal"],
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
  it("our account's spending limit says 'on our side' (not 'files too large') and logs provider_quota", async () => {
    const { send } = setup(
      new MockAdapter(() => {
        throw new ProviderError("quota", 400);
      }),
    );
    const { json, logs } = await send(bulk);
    expect(json.error.message).toMatch(/on our side/);
    expect(json.error.message).not.toMatch(/too large/);
    expect(logs[0].error_code).toBe("provider_quota");
  });
  it("a slow model is cut off at the deadline with 504", async () => {
    const { send } = setup(new MockAdapter(() => "- late", { delayMs: 2_000 }), { LESSUSAGE_DEADLINE_MS: "200" });
    const t0 = Date.now();
    const { res } = await send(bulk);
    expect(res.status).toBe(504);
    expect(Date.now() - t0).toBeLessThan(1_500);
  });
});

describe("the default time limits", () => {
  it("give up at 25 s (designed against a 30 s platform limit) and skip code-write's second pass under 12 s left", () => {
    const cfg = loadRelayConfig({});
    expect(cfg.deadlineMs).toBe(25_000);
    expect(cfg.regenerateMinRemainingMs).toBe(12_000);
    expect(cfg.partTokens).toBe(90_000);
  });
});

/** A file of `n` small functions separated by blank lines (4 lines each). */
function bigFile(n: number): string {
  const out: string[] = [];
  for (let i = 1; i <= n; i++) out.push(`export function f${i}(x: number): number {`, `  return x + ${i};`, "}", "");
  return `${out.join("\n")}\n`;
}
const partNumber = (req: DelegationRequest) => Number(/<part number="(\d+)"/.exec(req.user)?.[1] ?? 0);
// About 3 parts of 2,000 estimated tokens each.
const SPLIT = { LESSUSAGE_PART_TOKENS: "2000" };
const bigRead = { mode: "bulk-read", question: "Where is f150 defined?", files: [{ path: "src/big.ts", content: bigFile(400) }] };

describe("bulk-read of files too large for one part", () => {
  it("reads the parts at the same time, combines the answers, and meters every call", async () => {
    const mock = new MockAdapter((req) => {
      if (req.system === BULK_READ_MERGE_SYSTEM) return "- `f150` — src/big.ts:597-599 — returns x + 150 (merged)";
      return `- \`part${partNumber(req)}\` — src/big.ts:1 — something`;
    });
    const { send } = setup(mock, SPLIT);
    const { res, json, logs } = await send(bigRead);
    expect(res.status).toBe(200);
    const parts = mock.calls.filter((c) => c.systemChars === BULK_READ_PART_SYSTEM.length).length;
    expect(parts).toBeGreaterThanOrEqual(3);
    expect(mock.calls.filter((c) => c.systemChars === BULK_READ_MERGE_SYSTEM.length)).toHaveLength(1);
    // Parts at medium effort (at low, a part reader skipped half of a two-part question); the merge stays at low.
    const isPart = (c: { systemChars: number }) => c.systemChars === BULK_READ_PART_SYSTEM.length;
    expect(mock.calls.every((c) => c.model === "claude-haiku-5-5")).toBe(true);
    expect(mock.calls.filter(isPart).every((c) => c.effort === "medium")).toBe(true);
    expect(mock.calls.filter((c) => !isPart(c)).map((c) => c.effort)).toEqual(["low"]);
    expect(json.answer).toBe("- `f150` — src/big.ts:597-599 — returns x + 150 (merged)");
    expect(logs[0]).toMatchObject({ status: 200, chunks: parts, attempts: parts + 1 });
    expect(logs[0].cost_cents).toBeCloseTo(logs[0].provider_cost_cents, 6); // at cost (no margin)
    expect(json.usage.cost_cents).toBeCloseTo(logs[0].cost_cents, 4);
    expect(logs[0].estimated_cost).toBeUndefined();
  });

  it("each part sees real line numbers and its own range", async () => {
    const seen: string[] = [];
    const mock = new MockAdapter((req) => {
      if (req.system === BULK_READ_PART_SYSTEM) seen.push(/showing="(\d+-\d+)"/.exec(req.user)?.[1] ?? "whole");
      return NOTHING_RELEVANT;
    });
    const { send } = setup(mock, SPLIT);
    await send(bigRead);
    const ranges = seen.map((r) => r.split("-").map(Number) as [number, number]).sort((a, b) => a[0] - b[0]);
    expect(ranges[0]![0]).toBe(1);
    for (let i = 1; i < ranges.length; i++) expect(ranges[i]![0]).toBe(ranges[i - 1]![1] + 1);
    expect(ranges.at(-1)![1]).toBe(1600);
  });

  it("skips the merge when only one part found something", async () => {
    const mock = new MockAdapter((req) => (partNumber(req) === 2 ? "- `f150` — src/big.ts:597-599 — returns x + 150" : NOTHING_RELEVANT));
    const { send } = setup(mock, SPLIT);
    const { json } = await send(bigRead);
    expect(json.answer).toBe("- `f150` — src/big.ts:597-599 — returns x + 150");
    expect(mock.calls.some((c) => c.systemChars === BULK_READ_MERGE_SYSTEM.length)).toBe(false);
  });

  it("says so plainly when no part found anything", async () => {
    const { send } = setup(new MockAdapter(() => NOTHING_RELEVANT), SPLIT);
    const { res, json } = await send(bigRead);
    expect(res.status).toBe(200);
    expect(json.answer).toMatch(/^- Not in the provided files:/);
  });

  it("if the combining step fails, returns the part answers joined, not an error", async () => {
    const mock = new MockAdapter((req) => {
      if (req.system === BULK_READ_MERGE_SYSTEM) throw new ProviderError("busy", 529);
      return `- \`part${partNumber(req)}\` — src/big.ts:1 — something`;
    });
    const { send } = setup(mock, SPLIT);
    const { res, json } = await send(bigRead);
    expect(res.status).toBe(200);
    expect(json.answer).toContain("`part1`");
    expect(json.answer).toContain("`part2`");
  });

  it("reads at most the configured number of parts at once", async () => {
    let inFlight = 0;
    let most = 0;
    const mock = new MockAdapter(async (req) => {
      inFlight++;
      most = Math.max(most, inFlight);
      await new Promise((r) => setTimeout(r, 20));
      inFlight--;
      return req.system === BULK_READ_MERGE_SYSTEM ? "- merged" : `- \`p${partNumber(req)}\` — a:1 — x`;
    });
    const { send } = setup(mock, { LESSUSAGE_PART_TOKENS: "1000", LESSUSAGE_MAX_PARALLEL_PARTS: "2" });
    const { res } = await send(bigRead);
    expect(res.status).toBe(200);
    expect(mock.calls.length).toBeGreaterThan(4);
    expect(most).toBe(2);
  });

  it("all or nothing: one failed part fails the request, cancels the others, and the customer pays nothing", async () => {
    const mock = new MockAdapter(
      (req) => {
        if (partNumber(req) === 1) throw new ProviderError("busy", 529);
        return "- late";
      },
      { delayMs: (req) => (partNumber(req) === 1 ? 0 : 5_000) },
    );
    const { send } = setup(mock, SPLIT);
    const t0 = Date.now();
    const { res, json, logs } = await send(bigRead);
    expect(res.status).toBe(503);
    expect(json.error.code).toBe("provider_busy");
    expect(Date.now() - t0).toBeLessThan(2_000); // the other parts were cancelled, not awaited
    expect(logs[0].cost_cents).toBe(0);
    expect(logs[0].provider_cost_cents).toBeGreaterThan(0); // the cancelled parts had already read their input
    expect(logs[0].estimated_cost).toBe(true);
  });
});

describe("metering calls that fail or are cut off", () => {
  it("a call cut off at the deadline is recorded as our estimated cost; the customer pays nothing", async () => {
    const { send } = setup(new MockAdapter(() => "- late", { delayMs: 2_000 }), { LESSUSAGE_DEADLINE_MS: "200" });
    const { res, logs } = await send(bulk);
    expect(res.status).toBe(504);
    expect(logs[0]).toMatchObject({ status: 504, cost_cents: 0, attempts: 1, estimated_cost: true });
    expect(logs[0].provider_cost_cents).toBeGreaterThan(0);
  });

  it("uses the usage the provider reported before a failure, not an estimate", async () => {
    const err = new ProviderError("unavailable", 500);
    err.usage = { model: "claude-haiku-5-5", inputTokens: 50_000, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: 1_000, estimated: false };
    const { send } = setup(
      new MockAdapter(() => {
        throw err;
      }),
    );
    const { res, logs } = await send(bulk);
    expect(res.status).toBe(502);
    // 50,000 × $0.10/M + 1,000 × $0.50/M = $0.0055 = 0.55 cents
    expect(logs[0].provider_cost_cents).toBeCloseTo(0.55, 6);
    expect(logs[0].cost_cents).toBe(0);
    expect(logs[0].estimated_cost).toBeUndefined();
  });

  it("a request that succeeds is charged only for the calls that finished", async () => {
    let checks = 0;
    const mock = new MockAdapter((req) => {
      if (req.system === CODE_WRITE_SYSTEM) return "<file_content>\nexport const b = 2;\n</file_content>";
      if (req.system === SELF_CHECK_SYSTEM && checks++ === 0) {
        const e = new ProviderError("unavailable", 500);
        e.usage = { model: "claude-sonnet-5-5", inputTokens: 1_000, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: 0, estimated: false };
        throw e;
      }
      return JSON.stringify({ passed: true, issues: [] });
    });
    const { send } = setup(mock, { LESSUSAGE_REGENERATE_MIN_MS: "999999" });
    const { res, json, logs } = await send(write);
    expect(res.status).toBe(200);
    expect(json.check.passed).toBe(false); // the check couldn't run, so the file is marked unverified
    expect(logs[0].attempts).toBe(2);
    // The failed check cost us 1,000 × $2/M = 0.2 cents; the customer pays for the finished calls only.
    expect(logs[0].provider_cost_cents - logs[0].cost_cents).toBeCloseTo(0.2, 6);
  });
});
