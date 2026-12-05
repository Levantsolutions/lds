/**
 * OpenAI provider adapter (Responses API, POST /v1/responses).
 *
 * Zero-retention notes:
 *  - `store: false` on every call, so OpenAI keeps no copy for later retrieval.
 *  - Nothing here logs. Failures become a ProviderError with a kind and an
 *    HTTP status; OpenAI's error messages, which can echo content, are dropped.
 */
import { field, list, num, postJson, str, type FetchLike } from "./http-json";
import { ProviderError, type DelegationRequest, type DelegationResult, type PartialUsage, type ProviderAdapter } from "./types";

export interface OpenAIAdapterOptions {
  apiKey?: string | undefined;
  baseURL?: string | undefined;
  /** Injectable for tests. */
  fetch?: FetchLike;
}

export class OpenAIAdapter implements ProviderAdapter {
  readonly id = "openai" as const;
  private readonly apiKey: string | undefined;
  private readonly baseURL: string;
  private readonly fetchImpl: FetchLike;

  constructor(opts: OpenAIAdapterOptions = {}) {
    this.apiKey = opts.apiKey;
    this.baseURL = (opts.baseURL ?? "https://api.openai.com/v1").replace(/\/+$/, "");
    this.fetchImpl = opts.fetch ?? ((url, init) => fetch(url, init));
  }

  async send(req: DelegationRequest): Promise<DelegationResult> {
    if (!this.apiKey) throw new ProviderError("misconfigured");
    const body: Record<string, unknown> = {
      model: req.model,
      instructions: req.system,
      input: req.user,
      max_output_tokens: req.maxTokens,
      // "minimal" is Google's word; OpenAI's nearest is "low". The catalog never sends it here.
      reasoning: { effort: req.effort === "minimal" ? "low" : req.effort },
      store: false,
    };
    if (req.jsonSchema) body.text = { format: { type: "json_schema", name: "result", schema: req.jsonSchema, strict: true } };

    const reply = await postJson(this.fetchImpl, `${this.baseURL}/responses`, { authorization: `Bearer ${this.apiKey}` }, body, req.signal);
    if (!reply.ok) throw toProviderError(reply.status, reply.data);
    return toResult(reply.data, req.model);
  }
}

function usageOf(data: unknown, requested: string): PartialUsage & { thinkingTokens: number } {
  const u = field(data, "usage");
  return {
    model: str(field(data, "model")) ?? requested,
    inputTokens: num(field(u, "input_tokens")),
    cacheReadTokens: num(field(field(u, "input_tokens_details"), "cached_tokens")),
    cacheWriteTokens: 0,
    outputTokens: num(field(u, "output_tokens")),
    thinkingTokens: num(field(field(u, "output_tokens_details"), "reasoning_tokens")),
    estimated: false,
  };
}

function toResult(data: unknown, requested: string): DelegationResult {
  const usage = usageOf(data, requested);
  const status = str(field(data, "status"));
  const reason = str(field(field(data, "incomplete_details"), "reason"));

  let text = "";
  let refused = false;
  for (const item of list(field(data, "output"))) {
    if (field(item, "type") !== "message") continue;
    for (const part of list(field(item, "content"))) {
      const type = field(part, "type");
      if (type === "output_text") text += str(field(part, "text")) ?? "";
      else if (type === "refusal") refused = true;
    }
  }

  if (reason === "content_filter" || (refused && !text)) {
    const e = new ProviderError("declined");
    e.usage = usage;
    throw e;
  }
  if (status !== "completed" && status !== "incomplete") {
    const e = new ProviderError("unavailable");
    e.usage = usage.inputTokens || usage.outputTokens ? usage : undefined;
    throw e;
  }
  return {
    text,
    model: usage.model,
    inputTokens: usage.inputTokens,
    cacheReadTokens: usage.cacheReadTokens,
    cacheWriteTokens: 0,
    outputTokens: usage.outputTokens,
    thinkingTokens: usage.thinkingTokens,
    truncated: status === "incomplete",
  };
}

/** Error codes that mean our OpenAI account is out of credit or at its limit. */
const ACCOUNT_LIMIT_CODES = new Set(["insufficient_quota", "billing_hard_limit_reached", "billing_not_active"]);

function toProviderError(status: number, data: unknown): ProviderError {
  const err = field(data, "error");
  const code = str(field(err, "code")) ?? str(field(err, "type")) ?? "";
  if (ACCOUNT_LIMIT_CODES.has(code)) return new ProviderError("quota", status);
  if (status === 401 || status === 403 || status === 404) return new ProviderError("misconfigured", status);
  if (status === 429 || status === 503) return new ProviderError("busy", status);
  if (status === 400 || status === 413 || status === 422) return new ProviderError("rejected", status);
  if (status === 408 || status === 504) return new ProviderError("timeout", status);
  return new ProviderError("unavailable", status);
}
