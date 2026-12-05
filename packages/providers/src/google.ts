/**
 * Google Gemini provider adapter (Interactions API, POST /v1beta/interactions).
 *
 * Zero-retention notes:
 *  - `store: false` on every call, so Google keeps no copy for later retrieval.
 *  - The server key must belong to a project with billing turned on: on
 *    Google's free tier, content may be used to improve Google's products.
 *  - Nothing here logs. Failures become a ProviderError with a kind and an
 *    HTTP status; Google's error messages, which can echo content, are only
 *    tested for an account-limit hint, never passed on.
 */
import { field, list, num, postJson, str, type FetchLike } from "./http-json";
import { ProviderError, type DelegationRequest, type DelegationResult, type PartialUsage, type ProviderAdapter } from "./types";

export interface GoogleAdapterOptions {
  apiKey?: string | undefined;
  baseURL?: string | undefined;
  /** Injectable for tests. */
  fetch?: FetchLike;
}

export class GoogleAdapter implements ProviderAdapter {
  readonly id = "google" as const;
  private readonly apiKey: string | undefined;
  private readonly baseURL: string;
  private readonly fetchImpl: FetchLike;

  constructor(opts: GoogleAdapterOptions = {}) {
    this.apiKey = opts.apiKey;
    this.baseURL = (opts.baseURL ?? "https://generativelanguage.googleapis.com/v1beta").replace(/\/+$/, "");
    this.fetchImpl = opts.fetch ?? ((url, init) => fetch(url, init));
  }

  async send(req: DelegationRequest): Promise<DelegationResult> {
    if (!this.apiKey) throw new ProviderError("misconfigured");
    const body: Record<string, unknown> = {
      model: req.model,
      system_instruction: req.system,
      input: req.user,
      store: false,
      generation_config: { thinking_level: thinkingLevel(req.effort), max_output_tokens: req.maxTokens },
    };
    if (req.jsonSchema) body.response_format = { type: "text", mime_type: "application/json", schema: req.jsonSchema };

    const reply = await postJson(this.fetchImpl, `${this.baseURL}/interactions`, { "x-goog-api-key": this.apiKey }, body, req.signal);
    if (!reply.ok) throw toProviderError(reply.status, reply.data);
    return toResult(reply.data, req.model);
  }
}

/** Gemini's levels stop at "xhigh" and start at "minimal". The catalog only sends levels the model accepts. */
function thinkingLevel(effort: DelegationRequest["effort"]): string {
  if (effort === "max") return "xhigh";
  if (effort === "none") return "minimal";
  return effort;
}

function usageOf(data: unknown, requested: string): PartialUsage & { thinkingTokens: number } {
  const u = field(data, "usage");
  const thought = num(field(u, "total_thought_tokens"));
  return {
    model: str(field(data, "model")) ?? requested,
    inputTokens: num(field(u, "total_input_tokens")),
    cacheReadTokens: num(field(u, "total_cached_tokens")),
    cacheWriteTokens: 0,
    // Thinking is billed as output; Google counts it separately from the answer.
    outputTokens: num(field(u, "total_output_tokens")) + thought,
    thinkingTokens: thought,
    estimated: false,
  };
}

function toResult(data: unknown, requested: string): DelegationResult {
  const usage = usageOf(data, requested);
  const status = str(field(data, "status"));
  if (status !== "completed" && status !== "incomplete") {
    const e = new ProviderError("unavailable");
    e.usage = usage.inputTokens || usage.outputTokens ? usage : undefined;
    throw e;
  }
  let text = "";
  for (const step of list(field(data, "steps"))) {
    if (field(step, "type") !== "model_output") continue;
    for (const part of list(field(step, "content"))) {
      if (field(part, "type") === "text") text += str(field(part, "text")) ?? "";
    }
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

/** Tested only, never logged or passed on: tells a spending cap apart from a rate limit. */
const ACCOUNT_LIMIT = /spend(ing)? cap|spend(ing)? limit|billing|prepa(id|yment)|credit/i;

function toProviderError(status: number, data: unknown): ProviderError {
  const err = field(data, "error");
  const state = str(field(err, "status")) ?? "";
  const reasons = list(field(err, "details")).map((d) => str(field(d, "reason")) ?? "");
  if (reasons.includes("API_KEY_INVALID") || state === "UNAUTHENTICATED" || state === "PERMISSION_DENIED") return new ProviderError("misconfigured", status);
  if (status === 429 || state === "RESOURCE_EXHAUSTED") {
    return ACCOUNT_LIMIT.test(str(field(err, "message")) ?? "") ? new ProviderError("quota", status) : new ProviderError("busy", status);
  }
  // Billing not set up on the project, or the API not available where the server runs.
  if (state === "FAILED_PRECONDITION") return new ProviderError("misconfigured", status);
  if (status === 401 || status === 403 || status === 404) return new ProviderError("misconfigured", status);
  if (status === 400 || status === 413) return new ProviderError("rejected", status);
  if (status === 503) return new ProviderError("busy", status);
  if (status === 504 || state === "DEADLINE_EXCEEDED") return new ProviderError("timeout", status);
  return new ProviderError("unavailable", status);
}
