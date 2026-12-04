/**
 * The Anthropic adapter, through the real SDK, against a local stand-in for the
 * API that streams Server-Sent Events. Checks that a call cut off part-way, or
 * declined, still reports what it used, so the relay can meter it.
 */
import { createServer, type Server } from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import { AnthropicAdapter, ProviderError } from "../../packages/providers/src/index";

const sse = (type: string, data: Record<string, unknown>) => `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`;

const start = (inputTokens: number) =>
  sse("message_start", {
    message: { id: "msg_test", type: "message", role: "assistant", model: "claude-haiku-5-5", content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: inputTokens, output_tokens: 1 } },
  });

let server: Server | undefined;
afterEach(() => {
  server?.closeAllConnections();
  server?.close();
  server = undefined;
});

function fakeApi(write: (res: import("node:http").ServerResponse) => void): Promise<string> {
  return new Promise((resolve) => {
    server = createServer((req, res) => {
      req.resume();
      req.on("end", () => {
        res.writeHead(200, { "content-type": "text/event-stream" });
        write(res);
      });
    });
    server.listen(0, "127.0.0.1", () => {
      const addr = server!.address() as import("node:net").AddressInfo;
      resolve(`http://127.0.0.1:${addr.port}`);
    });
  });
}

const request = (signal: AbortSignal) => ({ model: "claude-haiku-5-5", effort: "low" as const, system: "s", user: "u", maxTokens: 100, signal });

describe("AnthropicAdapter error kinds", () => {
  it("our account's spending limit is reported as quota, not as a problem with the request", async () => {
    await new Promise<void>((resolve) => {
      server = createServer((req, res) => {
        req.resume();
        req.on("end", () => {
          res.writeHead(400, { "content-type": "application/json" });
          res.end(JSON.stringify({ type: "error", error: { type: "invalid_request_error", message: "You have reached your specified API usage limits. You will regain access on 2027-01-01 at 00:00 UTC." } }));
        });
      });
      server.listen(0, "127.0.0.1", () => resolve());
    });
    const addr = server!.address() as import("node:net").AddressInfo;
    const adapter = new AnthropicAdapter({ apiKey: "test-key", baseURL: `http://127.0.0.1:${addr.port}` });
    const err = await adapter.send(request(AbortSignal.timeout(5_000))).catch((e: unknown) => e);
    expect((err as ProviderError).kind).toBe("quota");
    expect((err as ProviderError).message).toBe("provider_quota"); // nothing from the provider's text travels on
  });
});

describe("AnthropicAdapter usage on failure", () => {
  it("a call cut off mid-answer reports its input tokens and an estimate of the output so far", async () => {
    const baseURL = await fakeApi((res) => {
      res.write(start(1234));
      res.write(sse("content_block_start", { index: 0, content_block: { type: "text", text: "" } }));
      res.write(sse("content_block_delta", { index: 0, delta: { type: "text_delta", text: "x".repeat(400) } }));
      // …and then nothing more: the model is still writing when the deadline arrives.
    });
    const adapter = new AnthropicAdapter({ apiKey: "test-key", baseURL });
    const err = await adapter.send(request(AbortSignal.timeout(400))).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ProviderError);
    expect((err as ProviderError).kind).toBe("timeout");
    expect((err as ProviderError).usage).toEqual({ model: "claude-haiku-5-5", inputTokens: 1234, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: 100, estimated: true });
  });

  it("a call cut off before anything arrived reports no usage (the relay estimates it)", async () => {
    const baseURL = await fakeApi(() => {
      // Headers only; no events.
    });
    const adapter = new AnthropicAdapter({ apiKey: "test-key", baseURL });
    const err = await adapter.send(request(AbortSignal.timeout(300))).catch((e: unknown) => e);
    expect((err as ProviderError).kind).toBe("timeout");
    expect((err as ProviderError).usage).toBeUndefined();
  });

  it("a declined answer reports the provider's own usage figures", async () => {
    const baseURL = await fakeApi((res) => {
      res.write(start(500));
      res.write(sse("content_block_start", { index: 0, content_block: { type: "text", text: "" } }));
      res.write(sse("content_block_delta", { index: 0, delta: { type: "text_delta", text: "No." } }));
      res.write(sse("content_block_stop", { index: 0 }));
      res.write(sse("message_delta", { delta: { stop_reason: "refusal", stop_sequence: null }, usage: { output_tokens: 7 } }));
      res.end(sse("message_stop", {}));
    });
    const adapter = new AnthropicAdapter({ apiKey: "test-key", baseURL });
    const err = await adapter.send(request(AbortSignal.timeout(5_000))).catch((e: unknown) => e);
    expect((err as ProviderError).kind).toBe("declined");
    expect((err as ProviderError).usage).toMatchObject({ inputTokens: 500, outputTokens: 7, estimated: false });
  });
});
