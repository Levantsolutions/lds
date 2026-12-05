/**
 * The OpenAI and Google adapters against a stand-in for each provider's HTTP
 * API: what they send (no stored copy, the chosen effort, structured output),
 * how they read the answer and the token counts, and how each failure maps to
 * a kind the relay understands, without carrying the provider's message.
 */
import { describe, expect, it } from "vitest";
import { GoogleAdapter, OpenAIAdapter, ProviderError, type DelegationRequest, type ProviderAdapter } from "../../packages/providers/src/index";

interface Seen {
  url: string;
  headers: Record<string, string>;
  body: any;
}

function stub(status: number, reply: unknown) {
  const seen: Seen[] = [];
  const fetch = async (url: string, init: RequestInit) => {
    seen.push({ url, headers: init.headers as Record<string, string>, body: JSON.parse(String(init.body)) });
    if (init.signal?.aborted) throw new DOMException("aborted", "AbortError");
    return new Response(typeof reply === "string" ? reply : JSON.stringify(reply), { status, headers: { "content-type": "application/json" } });
  };
  return { fetch, seen };
}

function req(over: Partial<DelegationRequest> = {}): DelegationRequest {
  return { model: "m", effort: "low", system: "SYSTEM", user: "USER", maxTokens: 1000, signal: new AbortController().signal, ...over };
}

async function failure(adapter: ProviderAdapter, r = req()): Promise<ProviderError> {
  try {
    await adapter.send(r);
  } catch (err) {
    expect(err).toBeInstanceOf(ProviderError);
    return err as ProviderError;
  }
  throw new Error("expected a failure");
}

const SECRET_MESSAGE = "upstream echoed: the customer's file content";

describe("OpenAI adapter (Responses API)", () => {
  const ok = {
    id: "resp_1",
    status: "completed",
    model: "gpt-6-luna-2026-11-01",
    output: [
      { type: "reasoning", summary: [] },
      { type: "message", role: "assistant", content: [{ type: "output_text", text: "Hello " }, { type: "output_text", text: "there" }] },
    ],
    usage: { input_tokens: 1200, input_tokens_details: { cached_tokens: 200 }, output_tokens: 90, output_tokens_details: { reasoning_tokens: 40 } },
  };

  it("sends the system prompt as instructions, the chosen effort, and store: false", async () => {
    const s = stub(200, ok);
    const r = await new OpenAIAdapter({ apiKey: "sk-test", fetch: s.fetch }).send(req({ model: "gpt-6-luna", effort: "none" }));
    expect(s.seen[0]!.url).toBe("https://api.openai.com/v1/responses");
    expect(s.seen[0]!.headers.authorization).toBe("Bearer sk-test");
    expect(s.seen[0]!.body).toEqual({ model: "gpt-6-luna", instructions: "SYSTEM", input: "USER", max_output_tokens: 1000, reasoning: { effort: "none" }, store: false });
    expect(r).toEqual({ text: "Hello there", model: "gpt-6-luna-2026-11-01", inputTokens: 1200, cacheReadTokens: 200, cacheWriteTokens: 0, outputTokens: 90, thinkingTokens: 40, truncated: false });
  });

  it("asks for strict JSON when the relay needs structured output", async () => {
    const s = stub(200, ok);
    const schema = { type: "object", properties: { passed: { type: "boolean" } }, required: ["passed"], additionalProperties: false };
    await new OpenAIAdapter({ apiKey: "k", fetch: s.fetch }).send(req({ jsonSchema: schema }));
    expect(s.seen[0]!.body.text).toEqual({ format: { type: "json_schema", name: "result", schema, strict: true } });
  });

  it("marks an answer cut off at the length limit as truncated", async () => {
    const s = stub(200, { ...ok, status: "incomplete", incomplete_details: { reason: "max_output_tokens" } });
    expect((await new OpenAIAdapter({ apiKey: "k", fetch: s.fetch }).send(req())).truncated).toBe(true);
  });

  it("a refusal is 'declined' and still carries what the call cost", async () => {
    const s = stub(200, { ...ok, output: [{ type: "message", content: [{ type: "refusal", refusal: SECRET_MESSAGE }] }] });
    const e = await failure(new OpenAIAdapter({ apiKey: "k", fetch: s.fetch }));
    expect(e.kind).toBe("declined");
    expect(e.usage).toMatchObject({ inputTokens: 1200, outputTokens: 90 });
    expect(e.message).not.toContain("customer");
  });

  it.each([
    [401, { error: { type: "invalid_request_error", code: "invalid_api_key" } }, "misconfigured"],
    [404, { error: { code: "model_not_found" } }, "misconfigured"],
    [429, { error: { type: "insufficient_quota", code: "insufficient_quota" } }, "quota"],
    [429, { error: { type: "requests", code: "rate_limit_exceeded" } }, "busy"],
    [400, { error: { code: "context_length_exceeded" } }, "rejected"],
    [500, { error: { type: "server_error" } }, "unavailable"],
    [503, "<html>overloaded</html>", "busy"],
  ])("HTTP %i → %s", async (status, body, kind) => {
    const withMessage = typeof body === "string" ? body : { error: { ...(body as any).error, message: SECRET_MESSAGE } };
    const e = await failure(new OpenAIAdapter({ apiKey: "k", fetch: stub(status, withMessage).fetch }));
    expect(e.kind).toBe(kind);
    expect(e.status).toBe(status);
    expect(`${e.message} ${JSON.stringify(e)}`).not.toContain("customer");
  });

  it("no server key is 'misconfigured', without calling OpenAI", async () => {
    const s = stub(200, ok);
    expect((await failure(new OpenAIAdapter({ fetch: s.fetch }))).kind).toBe("misconfigured");
    expect(s.seen).toHaveLength(0);
  });

  it("a network failure is 'unavailable'; our deadline is 'timeout'", async () => {
    const down = async () => {
      throw new TypeError("fetch failed");
    };
    expect((await failure(new OpenAIAdapter({ apiKey: "k", fetch: down }))).kind).toBe("unavailable");
    const ac = new AbortController();
    ac.abort();
    expect((await failure(new OpenAIAdapter({ apiKey: "k", fetch: stub(200, ok).fetch }), req({ signal: ac.signal }))).kind).toBe("timeout");
  });
});

describe("Google adapter (Interactions API)", () => {
  const ok = {
    id: "v1_x",
    status: "completed",
    model: "gemini-4-hydrogen",
    steps: [
      { type: "thought", content: [] },
      { type: "model_output", content: [{ type: "text", text: "Hello " }, { type: "text", text: "there" }] },
    ],
    usage: { total_input_tokens: 1500, total_cached_tokens: 300, total_output_tokens: 60, total_thought_tokens: 140, total_tokens: 1700 },
  };

  it("sends the system instruction, the thinking level, the output limit and store: false", async () => {
    const s = stub(200, ok);
    const r = await new GoogleAdapter({ apiKey: "g-test", fetch: s.fetch }).send(req({ model: "gemini-4-hydrogen", effort: "high" }));
    expect(s.seen[0]!.url).toBe("https://generativelanguage.googleapis.com/v1beta/interactions");
    expect(s.seen[0]!.headers["x-goog-api-key"]).toBe("g-test");
    expect(s.seen[0]!.body).toEqual({
      model: "gemini-4-hydrogen",
      system_instruction: "SYSTEM",
      input: "USER",
      store: false,
      generation_config: { thinking_level: "high", max_output_tokens: 1000 },
    });
    // Thinking is billed as output, so it is counted in outputTokens.
    expect(r).toEqual({ text: "Hello there", model: "gemini-4-hydrogen", inputTokens: 1500, cacheReadTokens: 300, cacheWriteTokens: 0, outputTokens: 200, thinkingTokens: 140, truncated: false });
  });

  it("asks for JSON matching the schema when the relay needs structured output", async () => {
    const s = stub(200, ok);
    const schema = { type: "object", properties: { passed: { type: "boolean" } }, required: ["passed"] };
    await new GoogleAdapter({ apiKey: "k", fetch: s.fetch }).send(req({ jsonSchema: schema }));
    expect(s.seen[0]!.body.response_format).toEqual({ type: "text", mime_type: "application/json", schema });
  });

  it("maps efforts Gemini doesn't have to its nearest level", async () => {
    const s = stub(200, ok);
    const a = new GoogleAdapter({ apiKey: "k", fetch: s.fetch });
    await a.send(req({ effort: "max" }));
    await a.send(req({ effort: "minimal" }));
    expect(s.seen.map((x) => x.body.generation_config.thinking_level)).toEqual(["xhigh", "minimal"]);
  });

  it("marks an incomplete answer as truncated; a failed one is 'unavailable' with its cost", async () => {
    expect((await new GoogleAdapter({ apiKey: "k", fetch: stub(200, { ...ok, status: "incomplete" }).fetch }).send(req())).truncated).toBe(true);
    const e = await failure(new GoogleAdapter({ apiKey: "k", fetch: stub(200, { ...ok, status: "failed" }).fetch }));
    expect(e.kind).toBe("unavailable");
    expect(e.usage).toMatchObject({ inputTokens: 1500, outputTokens: 200 });
  });

  it.each([
    [400, { error: { code: 400, status: "INVALID_ARGUMENT", details: [{ reason: "API_KEY_INVALID" }] } }, "misconfigured"],
    [400, { error: { code: 400, status: "FAILED_PRECONDITION" } }, "misconfigured"],
    [400, { error: { code: 400, status: "INVALID_ARGUMENT" } }, "rejected"],
    [403, { error: { code: 403, status: "PERMISSION_DENIED" } }, "misconfigured"],
    [429, { error: { code: 429, status: "RESOURCE_EXHAUSTED", message: "Your project has exceeded its monthly spending cap." } }, "quota"],
    [429, { error: { code: 429, status: "RESOURCE_EXHAUSTED" } }, "busy"],
    [503, { error: { code: 503, status: "UNAVAILABLE" } }, "busy"],
    [500, { error: { code: 500, status: "INTERNAL" } }, "unavailable"],
  ])("HTTP %i %j → %s", async (status, body, kind) => {
    const err = (body as any).error;
    const withMessage = { error: { ...err, message: err.message ?? SECRET_MESSAGE } };
    const e = await failure(new GoogleAdapter({ apiKey: "k", fetch: stub(status, withMessage).fetch }));
    expect(e.kind).toBe(kind);
    expect(`${e.message} ${JSON.stringify(e)}`).not.toContain("customer");
  });
});
