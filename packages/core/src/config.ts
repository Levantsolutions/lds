/** Relay configuration from environment variables, with the agreed defaults. */
import type { Effort } from "../../providers/src/types";

export interface ModeConfig {
  model: string;
  effort: Effort;
  maxTokens: number;
}

export interface RelayConfig {
  bulkRead: ModeConfig;
  codeWrite: ModeConfig;
  selfCheck: ModeConfig;
  /** Whole-request budget. Netlify's synchronous limit is 60 s; leave room to respond. */
  deadlineMs: number;
  /** Below this much remaining time, code-write skips its one regeneration pass. */
  regenerateMinRemainingMs: number;
  /** Request body ceiling; Netlify's buffered payload limit is 6 MB. */
  maxBodyBytes: number;
}

const EFFORTS: readonly Effort[] = ["low", "medium", "high", "xhigh", "max"];

function effort(value: string | undefined, fallback: Effort): Effort {
  return value && (EFFORTS as readonly string[]).includes(value) ? (value as Effort) : fallback;
}

function int(value: string | undefined, fallback: number): number {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
}

export function loadRelayConfig(env: Record<string, string | undefined> = process.env): RelayConfig {
  return {
    bulkRead: {
      model: env.LESSUSAGE_MODEL_BULK_READ || "claude-haiku-5-5",
      effort: effort(env.LESSUSAGE_EFFORT_BULK_READ, "low"),
      maxTokens: int(env.LESSUSAGE_MAX_TOKENS_BULK_READ, 16_000),
    },
    codeWrite: {
      model: env.LESSUSAGE_MODEL_CODE_WRITE || "claude-sonnet-5-5",
      effort: effort(env.LESSUSAGE_EFFORT_CODE_WRITE, "medium"),
      maxTokens: int(env.LESSUSAGE_MAX_TOKENS_CODE_WRITE, 32_000),
    },
    selfCheck: {
      model: env.LESSUSAGE_MODEL_SELF_CHECK || "claude-sonnet-5-5",
      effort: effort(env.LESSUSAGE_EFFORT_SELF_CHECK, "low"),
      maxTokens: int(env.LESSUSAGE_MAX_TOKENS_SELF_CHECK, 4_000),
    },
    deadlineMs: int(env.LESSUSAGE_DEADLINE_MS, 50_000),
    regenerateMinRemainingMs: int(env.LESSUSAGE_REGENERATE_MIN_MS, 20_000),
    maxBodyBytes: int(env.LESSUSAGE_MAX_BODY_BYTES, 5 * 1024 * 1024),
  };
}
