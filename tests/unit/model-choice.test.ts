/**
 * The model catalog and how a customer's choice becomes the provider, models
 * and efforts of a request.
 */
import { describe, expect, it } from "vitest";
import { CATALOG, MockAdapter, availableProviders, isPriced } from "../../packages/providers/src/index";
import { effectiveChoice, loadRelayConfig, resolveRoute, type ModelChoice } from "../../packages/core/src/index";

const cfg = loadRelayConfig({});
const none: Omit<ModelChoice, "provider"> = { readModel: null, readEffort: null, writeModel: null, writeEffort: null };

describe("catalog", () => {
  it("every model has a price, and every recommended setting is one the model accepts", () => {
    for (const p of CATALOG) {
      for (const m of p.models) {
        expect(isPriced(m.id), m.id).toBe(true);
        expect(m.efforts, m.id).toContain(m.defaultEffort);
      }
      for (const mode of [p.recommended.read, p.recommended.write]) {
        const m = p.models.find((x) => x.id === mode.model);
        expect(m, `${p.id} recommends ${mode.model}`).toBeDefined();
        expect(m!.efforts).toContain(mode.effort);
      }
    }
  });

  it("Anthropic's recommended settings match the relay's built-in defaults", () => {
    const a = CATALOG.find((p) => p.id === "anthropic")!;
    expect(a.recommended.read).toEqual({ model: cfg.bulkRead.model, effort: cfg.bulkRead.effort });
    expect(a.recommended.write).toEqual({ model: cfg.codeWrite.model, effort: cfg.codeWrite.effort });
  });

  it("a provider can be chosen only once its server key is set", () => {
    expect(availableProviders({ ANTHROPIC_API_KEY: "x", GEMINI_API_KEY: "y" })).toEqual(["anthropic", "google"]);
    expect(availableProviders({})).toEqual([]);
  });
});

describe("routing a request", () => {
  const anthropic = new MockAdapter(undefined, { id: "anthropic" });
  const openai = new MockAdapter(undefined, { id: "openai" });
  const google = new MockAdapter(undefined, { id: "google" });
  const providers = { anthropic, openai, google };

  it("no choice stored: the service default, as configured", () => {
    const r = resolveRoute(cfg, anthropic, providers, null);
    expect(r.provider).toBe(anthropic);
    expect(r.bulkRead).toBe(cfg.bulkRead);
    expect(r.codeWrite).toBe(cfg.codeWrite);
  });

  it("a provider picked with nothing else: its recommended models; parts read at medium or more; the check at low", () => {
    const r = resolveRoute(cfg, anthropic, providers, { provider: "openai", ...none });
    expect(r.provider).toBe(openai);
    expect(r.bulkRead).toEqual({ model: "gpt-6-luna", effort: "low", maxTokens: cfg.bulkRead.maxTokens });
    expect(r.bulkReadPart).toEqual({ model: "gpt-6-luna", effort: "medium", maxTokens: cfg.bulkReadPart.maxTokens });
    expect(r.codeWrite).toEqual({ model: "gpt-6.2-sol", effort: "medium", maxTokens: cfg.codeWrite.maxTokens });
    expect(r.selfCheck).toEqual({ model: "gpt-6.2-sol", effort: "low", maxTokens: cfg.selfCheck.maxTokens });
  });

  it("the customer's models and efforts are used as chosen", () => {
    const r = resolveRoute(cfg, anthropic, providers, { provider: "google", readModel: "gemini-4-neon", readEffort: "xhigh", writeModel: "gemini-4-carbon", writeEffort: "high" });
    expect(r.provider).toBe(google);
    expect(r.bulkRead).toMatchObject({ model: "gemini-4-neon", effort: "xhigh" });
    expect(r.bulkReadPart).toMatchObject({ model: "gemini-4-neon", effort: "xhigh" });
    expect(r.codeWrite).toMatchObject({ model: "gemini-4-carbon", effort: "high" });
  });

  it("a model never gets an effort it doesn't accept", () => {
    // Gemini 4 Carbon stops at high; GPT-6.2 Sol has no "none".
    const g = resolveRoute(cfg, anthropic, providers, { provider: "google", ...none, writeModel: "gemini-4-carbon", writeEffort: "max" });
    expect(g.codeWrite.effort).toBe("high");
    const o = resolveRoute(cfg, anthropic, providers, { provider: "openai", ...none, writeModel: "gpt-6.2-sol", writeEffort: "none" });
    expect(o.codeWrite.effort).toBe("low");
    const lite = resolveRoute(cfg, anthropic, providers, { provider: "google", ...none, readModel: "gemini-3.5-flash-lite", readEffort: "minimal" });
    expect(lite.bulkRead.effort).toBe("minimal");
    expect(lite.bulkReadPart.effort).toBe("medium");
  });

  it("a model no longer offered falls back to the provider's recommended one", () => {
    const r = resolveRoute(cfg, anthropic, providers, { provider: "openai", ...none, readModel: "gpt-4o", readEffort: "high" });
    expect(r.bulkRead).toMatchObject({ model: "gpt-6-luna", effort: "high" });
  });

  it("a provider without a server key, or unknown, falls back to the service default", () => {
    expect(resolveRoute(cfg, anthropic, { anthropic }, { provider: "openai", ...none }).provider).toBe(anthropic);
    expect(resolveRoute(cfg, anthropic, providers, { provider: "mistral", ...none }).bulkRead).toBe(cfg.bulkRead);
  });

  it("the console shows the same choice the relay will use", () => {
    expect(effectiveChoice({ provider: "google", ...none, writeModel: "gemini-4-carbon", writeEffort: "xhigh" }, ["anthropic", "google"])).toEqual({
      provider: "google",
      read: { model: "gemini-3.5-flash-lite", effort: "low" },
      write: { model: "gemini-4-carbon", effort: "high" },
    });
    expect(effectiveChoice({ provider: "openai", ...none }, ["anthropic"]).provider).toBe("anthropic");
    expect(effectiveChoice(null, ["anthropic"])).toEqual({ provider: "anthropic", read: { model: "claude-haiku-5-5", effort: "low" }, write: { model: "claude-sonnet-5-5", effort: "medium" } });
  });
});
