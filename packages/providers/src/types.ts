/**
 * Provider adapter contract. The relay talks only to this interface, so adding a
 * second provider (OpenAI, etc.) means one new file, not a relay change.
 */

export type ProviderId = "anthropic" | "mock";
export type Effort = "low" | "medium" | "high" | "xhigh" | "max";

export interface DelegationRequest {
  model: string;
  effort: Effort;
  system: string;
  user: string;
  maxTokens: number;
  /** Ask for JSON matching this schema (structured output). */
  jsonSchema?: Record<string, unknown> | undefined;
  /** Absolute deadline for this one call; the adapter must abort past it. */
  signal: AbortSignal;
}

export interface DelegationResult {
  text: string;
  /** Model that actually served the request (may differ after a server-side fallback). */
  model: string;
  /** All input tokens billed: uncached + cache read + cache write. */
  inputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  /** All output tokens billed, reasoning included. */
  outputTokens: number;
  /** Output tokens spent on internal reasoning (never shown to the agent). */
  thinkingTokens: number;
  /** True when the reply hit max_tokens and is incomplete. */
  truncated: boolean;
}

export interface ProviderAdapter {
  readonly id: ProviderId;
  send(req: DelegationRequest): Promise<DelegationResult>;
  /** Exact token count of a system prompt alone, used to report file tokens only. */
  countSystemTokens?(model: string, system: string): Promise<number>;
}

/**
 * Typed provider failure. `kind` drives the relay's response; nothing in here
 * may carry request or response content.
 */
export type ProviderFailureKind =
  | "declined" // model safety decline
  | "rejected" // provider refused the request shape (often: too large for the model)
  | "busy" // provider rate limit / overload
  | "unavailable" // network or 5xx
  | "timeout" // deadline reached
  | "quota" // our provider account reached its spending limit or ran out of credit
  | "misconfigured"; // our credentials or model id are wrong

/**
 * Tokens a failed call may still have cost (counts only). Set when the provider
 * reported usage before the failure, for example a call cut off mid-answer.
 */
export interface PartialUsage {
  model: string;
  inputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  outputTokens: number;
  /** True when any count is our estimate rather than the provider's figure. */
  estimated: boolean;
}

export class ProviderError extends Error {
  /** What the failed call may still have cost us; never content. */
  usage?: PartialUsage | undefined;

  constructor(
    readonly kind: ProviderFailureKind,
    readonly status?: number,
  ) {
    super(`provider_${kind}`);
    this.name = "ProviderError";
  }
}
