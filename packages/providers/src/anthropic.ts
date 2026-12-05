/**
 * Anthropic provider adapter (Messages API via the official SDK).
 *
 * Zero-retention notes:
 *  - The SDK's own logger is switched off and its OpenTelemetry tracing is
 *    disabled, so neither can ever emit request or response text, whatever
 *    ANTHROPIC_LOG is set to in the environment.
 *  - SDK errors are converted to a ProviderError that carries only a kind and
 *    an HTTP status. Their messages, which can echo content, never travel further.
 */
import Anthropic from "@anthropic-ai/sdk";
import { ProviderError, type DelegationRequest, type DelegationResult, type PartialUsage, type ProviderAdapter } from "./types";

/** Models that accept the server-side refusal fallback (`fallbacks: "default"`). Haiku 5.5 does not. */
const SERVER_FALLBACK_MODELS = new Set(["claude-sonnet-5-5", "claude-opus-5-5", "claude-opus-5", "claude-fable-5-2", "claude-fable-5-1"]);
const FALLBACK_BETA = "server-side-fallback-2026-07-01";

export interface AnthropicAdapterOptions {
  apiKey?: string | undefined;
  baseURL?: string | undefined;
}

export class AnthropicAdapter implements ProviderAdapter {
  readonly id = "anthropic" as const;
  private readonly client: Anthropic;
  private readonly systemTokenCache = new Map<string, Promise<number>>();

  constructor(opts: AnthropicAdapterOptions = {}) {
    this.client = new Anthropic({
      apiKey: opts.apiKey,
      baseURL: opts.baseURL,
      logLevel: "off",
      openTelemetry: false,
      // One quick retry for transient failures; the relay's deadline bounds the total.
      maxRetries: 1,
    });
  }

  async send(req: DelegationRequest): Promise<DelegationResult> {
    // Claude's lowest setting is "low"; the catalog never offers it less, but a stray value must not fail the call.
    const effort = req.effort === "none" || req.effort === "minimal" ? "low" : req.effort;
    const outputConfig: Anthropic.OutputConfig = { effort };
    if (req.jsonSchema) outputConfig.format = { type: "json_schema", schema: req.jsonSchema };

    // Kept so that, if the call fails part-way, the usage reported so far can still be metered.
    let stream: { readonly currentMessage: Anthropic.Message | Anthropic.Beta.BetaMessage | undefined } | undefined;
    try {
      if (SERVER_FALLBACK_MODELS.has(req.model)) {
        const s = this.client.beta.messages.stream(
          {
            model: req.model,
            max_tokens: req.maxTokens,
            system: req.system,
            messages: [{ role: "user", content: req.user }],
            output_config: outputConfig,
            betas: [FALLBACK_BETA],
            fallbacks: "default",
          },
          { signal: req.signal },
        );
        stream = s;
        return this.toResult(await s.finalMessage());
      }
      const s = this.client.messages.stream(
        {
          model: req.model,
          max_tokens: req.maxTokens,
          system: req.system,
          messages: [{ role: "user", content: req.user }],
          output_config: outputConfig,
        },
        { signal: req.signal },
      );
      stream = s;
      return this.toResult(await s.finalMessage());
    } catch (err) {
      const e = toProviderError(err, req.signal);
      e.usage ??= partialUsage(stream?.currentMessage);
      throw e;
    }
  }

  async countSystemTokens(model: string, system: string): Promise<number> {
    const key = `${model}\u0000${system}`;
    let cached = this.systemTokenCache.get(key);
    if (!cached) {
      // A one-character user turn is required; subtract nothing for it (1 token is noise).
      cached = this.client.messages
        .countTokens({ model, system, messages: [{ role: "user", content: "." }] })
        .then((r) => r.input_tokens);
      cached.catch(() => this.systemTokenCache.delete(key));
      this.systemTokenCache.set(key, cached);
    }
    return cached;
  }

  private toResult(message: Anthropic.Message | Anthropic.Beta.BetaMessage): DelegationResult {
    if (message.stop_reason === "refusal") {
      // A declined call is still billed for what it read and wrote.
      const e = new ProviderError("declined");
      e.usage = partialUsage(message, false);
      throw e;
    }
    let text = "";
    for (const block of message.content) {
      if (block.type === "text") text += block.text;
    }
    const u = message.usage;
    const cacheRead = u.cache_read_input_tokens ?? 0;
    const cacheWrite = u.cache_creation_input_tokens ?? 0;
    return {
      text,
      model: message.model,
      inputTokens: u.input_tokens + cacheRead + cacheWrite,
      cacheReadTokens: cacheRead,
      cacheWriteTokens: cacheWrite,
      outputTokens: u.output_tokens,
      thinkingTokens: u.output_tokens_details?.thinking_tokens ?? 0,
      truncated: message.stop_reason === "max_tokens",
    };
  }
}

/**
 * Usage of a message that did not complete. The input count arrives with the
 * first event; the output count only arrives at the end, so for a call cut off
 * mid-answer it is estimated from the text received so far (about 4 characters
 * per token). Returns undefined when nothing was received: no usage to report.
 */
function partialUsage(message: Anthropic.Message | Anthropic.Beta.BetaMessage | undefined, cutOff = true): PartialUsage | undefined {
  if (!message) return undefined;
  const u = message.usage;
  let chars = 0;
  for (const block of message.content) {
    if (block.type === "text") chars += block.text.length;
    else if (block.type === "thinking") chars += block.thinking.length;
  }
  const outputEstimate = Math.ceil(chars / 4);
  const outputTokens = cutOff ? Math.max(u.output_tokens, outputEstimate) : u.output_tokens;
  const cacheRead = u.cache_read_input_tokens ?? 0;
  const cacheWrite = u.cache_creation_input_tokens ?? 0;
  return {
    model: message.model,
    inputTokens: u.input_tokens + cacheRead + cacheWrite,
    cacheReadTokens: cacheRead,
    cacheWriteTokens: cacheWrite,
    outputTokens,
    estimated: cutOff && outputEstimate > u.output_tokens,
  };
}

/**
 * Anthropic reports a spending limit or an empty credit balance as an ordinary
 * 400 ("You have reached your specified API usage limits…"). That is our
 * account's problem, not the customer's files, so it gets its own kind. The
 * message is only tested here; it is never logged or passed on.
 */
const ACCOUNT_LIMIT = /usage limit|spend(ing)? limit|credit balance|billing/i;

function toProviderError(err: unknown, signal: AbortSignal): ProviderError {
  if (err instanceof ProviderError) return err;
  if (signal.aborted) return new ProviderError("timeout");
  if (err instanceof Anthropic.APIError && (err.status === 400 || err.status === 402 || err.status === 403) && ACCOUNT_LIMIT.test(err.message)) {
    return new ProviderError("quota", err.status);
  }
  if (err instanceof Anthropic.APIUserAbortError) return new ProviderError("timeout");
  if (err instanceof Anthropic.APIConnectionTimeoutError) return new ProviderError("timeout");
  if (err instanceof Anthropic.APIConnectionError) return new ProviderError("unavailable");
  if (err instanceof Anthropic.AuthenticationError) return new ProviderError("misconfigured", 401);
  if (err instanceof Anthropic.PermissionDeniedError) return new ProviderError("misconfigured", 403);
  if (err instanceof Anthropic.NotFoundError) return new ProviderError("misconfigured", 404);
  if (err instanceof Anthropic.RateLimitError) return new ProviderError("busy", 429);
  if (err instanceof Anthropic.BadRequestError) return new ProviderError("rejected", 400);
  if (err instanceof Anthropic.UnprocessableEntityError) return new ProviderError("rejected", 422);
  if (err instanceof Anthropic.APIError) {
    const status = typeof err.status === "number" ? err.status : undefined;
    if (status === 529) return new ProviderError("busy", status);
    return new ProviderError("unavailable", status);
  }
  return new ProviderError("unavailable");
}
