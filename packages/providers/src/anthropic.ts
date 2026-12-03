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
import { ProviderError, type DelegationRequest, type DelegationResult, type ProviderAdapter } from "./types";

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
    const outputConfig: Anthropic.OutputConfig = { effort: req.effort };
    if (req.jsonSchema) outputConfig.format = { type: "json_schema", schema: req.jsonSchema };

    try {
      if (SERVER_FALLBACK_MODELS.has(req.model)) {
        const message = await this.client.beta.messages
          .stream(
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
          )
          .finalMessage();
        return this.toResult(message);
      }
      const message = await this.client.messages
        .stream(
          {
            model: req.model,
            max_tokens: req.maxTokens,
            system: req.system,
            messages: [{ role: "user", content: req.user }],
            output_config: outputConfig,
          },
          { signal: req.signal },
        )
        .finalMessage();
      return this.toResult(message);
    } catch (err) {
      throw toProviderError(err, req.signal);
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
    if (message.stop_reason === "refusal") throw new ProviderError("declined");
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

function toProviderError(err: unknown, signal: AbortSignal): ProviderError {
  if (err instanceof ProviderError) return err;
  if (signal.aborted) return new ProviderError("timeout");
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
