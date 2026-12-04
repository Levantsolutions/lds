/** Relay configuration from environment variables, with the agreed defaults. */
import type { Effort } from "../../providers/src/types";

export interface ModeConfig {
  model: string;
  effort: Effort;
  maxTokens: number;
}

export interface RelayConfig {
  bulkRead: ModeConfig;
  /**
   * Each part of a split read. Medium effort: at low effort, a part reader
   * given a two-part question whose first half is not in its lines answered
   * "nothing relevant" even when the second half was (4 of 4 real reads).
   */
  bulkReadPart: ModeConfig;
  codeWrite: ModeConfig;
  selfCheck: ModeConfig;
  /**
   * Whole-request budget. Designed against a 30 s platform limit (the
   * @netlify/functions default; Netlify's docs say 60 s, to be confirmed on a
   * real deploy), leaving 5 s to log and respond.
   */
  deadlineMs: number;
  /** Below this much remaining time, code-write skips its one regeneration pass. */
  regenerateMinRemainingMs: number;
  /**
   * Estimated tokens per part when a bulk-read is split. Kept under Haiku 5.5's
   * 100,000-token price step (the estimate errs about 8% high).
   */
  partTokens: number;
  /** Most parts read at the same time. */
  maxParallelParts: number;
  /** Below this much remaining time, part answers are joined as they are instead of combined by the model. */
  mergeMinRemainingMs: number;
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
    bulkReadPart: {
      model: env.LESSUSAGE_MODEL_BULK_READ || "claude-haiku-5-5",
      effort: effort(env.LESSUSAGE_EFFORT_BULK_READ_PART, "medium"),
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
    deadlineMs: int(env.LESSUSAGE_DEADLINE_MS, 25_000),
    regenerateMinRemainingMs: int(env.LESSUSAGE_REGENERATE_MIN_MS, 12_000),
    partTokens: int(env.LESSUSAGE_PART_TOKENS, 90_000),
    maxParallelParts: int(env.LESSUSAGE_MAX_PARALLEL_PARTS, 10),
    mergeMinRemainingMs: int(env.LESSUSAGE_MERGE_MIN_MS, 3_000),
    maxBodyBytes: int(env.LESSUSAGE_MAX_BODY_BYTES, 5 * 1024 * 1024),
  };
}
