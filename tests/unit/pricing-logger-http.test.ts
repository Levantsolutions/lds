import { describe, expect, it } from "vitest";
import { PLATFORM_MARGIN, isPriced, priceCall } from "../../packages/providers/src/index";
import { createLogger, sanitize } from "../../packages/core/src/logger";
import { readBodyLimited } from "../../packages/core/src/http";
import { RelayError } from "../../packages/core/src/errors";

const usage = (inputTokens: number, outputTokens: number, cacheReadTokens = 0, cacheWriteTokens = 0) => ({
  inputTokens,
  outputTokens,
  cacheReadTokens,
  cacheWriteTokens,
});

describe("pricing", () => {
  it("prices Haiku 5.5 on the short-prompt card up to 100K prompt tokens", () => {
    // 100,000 × $0.10/M + 1,000 × $0.50/M = $0.0105 = 1.05 cents
    expect(priceCall("claude-haiku-5-5", usage(100_000, 1_000)).providerCostCents).toBeCloseTo(1.05, 10);
  });
  it("switches Haiku 5.5 to the long-prompt card above 100K", () => {
    // 100,001 × $0.50/M + 1,000 × $2.50/M
    expect(priceCall("claude-haiku-5-5", usage(100_001, 1_000)).providerCostCents).toBeCloseTo(5.25005, 6);
  });
  it("prices cache reads and writes separately from uncached input", () => {
    // Sonnet 5.5: 1,000 uncached × 2 + 4,000 read × 0.1 + 5,000 write × 2.5, per million
    const c = priceCall("claude-sonnet-5-5", usage(10_000, 0, 4_000, 5_000));
    expect(c.providerCostCents).toBeCloseTo((1_000 * 2 + 4_000 * 0.1 + 5_000 * 2.5) / 10_000, 10);
  });
  it("charges at cost when no margin is set (AI work is at cost for now)", () => {
    const c = priceCall("claude-sonnet-5-5", usage(1_000_000, 0));
    expect(PLATFORM_MARGIN).toBe(0);
    expect(c.providerCostCents).toBeCloseTo(200, 10);
    expect(c.chargedCents).toBeCloseTo(200, 10);
  });
  it("knows which models are priced and refuses to guess the others", () => {
    expect(isPriced("claude-haiku-5-5")).toBe(true);
    expect(isPriced("gpt-9")).toBe(false);
    expect(() => priceCall("gpt-9", usage(1, 1))).toThrow();
  });
});

describe("closed-schema logger", () => {
  it("drops unknown fields and redacts strings that don't look like identifiers", () => {
    const out = sanitize({
      request_id: "abc-123",
      model: "this has spaces and could be content",
      mode: "src/secret/path.ts",
      question: "what is the password?",
      content: "const key = 1",
      input_units: 12.6,
      self_check_passed: "yes",
    });
    expect(out).toEqual({ request_id: "abc-123", model: "[redacted]", mode: "[redacted]", input_units: 13, self_check_passed: null });
  });
  it("writes one JSON line per event", () => {
    const lines: string[] = [];
    createLogger({ write: (l) => lines.push(l) }, () => new Date(0)).log("delegate", { status: 200 });
    expect(lines).toEqual(['{"ts":"1970-01-01T00:00:00.000Z","event":"delegate","status":200}\n']);
  });
});

describe("readBodyLimited", () => {
  const post = (body: string, headers: Record<string, string> = {}) => new Request("http://x/v1/delegate", { method: "POST", body, headers });
  it("reads a body under the limit", async () => {
    await expect(readBodyLimited(post("hello"), 10)).resolves.toBe("hello");
  });
  it("refuses a declared length over the limit before reading", async () => {
    await expect(readBodyLimited(post("x", { "content-length": "999999" }), 10)).rejects.toMatchObject({ code: "payload_too_large" });
  });
  it("refuses a body that grows past the limit while streaming", async () => {
    const err = await readBodyLimited(post("x".repeat(50)), 10).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(RelayError);
    expect((err as RelayError).code).toBe("payload_too_large");
  });
});
