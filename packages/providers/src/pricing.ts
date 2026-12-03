/**
 * Provider list prices, USD per million tokens. Source: Anthropic's published
 * first-party API rates as of PRICES_AS_OF. Update this table (and the date)
 * when the provider changes prices; the dashboard shows the date beside every
 * dollar estimate.
 */

export const PRICES_AS_OF = "2026-11-03";

/** Platform margin over provider cost for hosted pay-as-you-go (decided: +25%). */
export const PLATFORM_MARGIN = 0.25;

interface Rate {
  /** Applies when the prompt has at most this many tokens (undefined = no limit). */
  maxPromptTokens?: number;
  input: number;
  output: number;
  cacheRead: number;
  /** 5-minute cache write. */
  cacheWrite: number;
}

const TABLE: Record<string, Rate[]> = {
  // Haiku 5.5 has two rate cards chosen by prompt length.
  "claude-haiku-5-5": [
    { maxPromptTokens: 100_000, input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 },
    { input: 0.5, output: 2.5, cacheRead: 0.05, cacheWrite: 0.625 },
  ],
  "claude-sonnet-5-5": [{ input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 }],
  "claude-sonnet-5": [{ input: 2, output: 10, cacheRead: 0.2, cacheWrite: 2.5 }],
  "claude-opus-5-5": [{ input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 }],
};

export interface CostBreakdown {
  /** What the provider charges us, in cents (fractional). */
  providerCostCents: number;
  /** What the customer is charged, in cents (fractional): provider cost + margin. */
  chargedCents: number;
}

export function isPriced(model: string): boolean {
  return model in TABLE;
}

export function priceCall(
  model: string,
  usage: { inputTokens: number; cacheReadTokens: number; cacheWriteTokens: number; outputTokens: number },
): CostBreakdown {
  const cards = TABLE[model];
  if (!cards) throw new Error(`No price configured for model ${model}`);
  const uncached = Math.max(0, usage.inputTokens - usage.cacheReadTokens - usage.cacheWriteTokens);
  const prompt = usage.inputTokens;
  const rate = cards.find((c) => c.maxPromptTokens === undefined || prompt <= c.maxPromptTokens) ?? cards[cards.length - 1]!;
  const usd =
    (uncached * rate.input +
      usage.cacheReadTokens * rate.cacheRead +
      usage.cacheWriteTokens * rate.cacheWrite +
      usage.outputTokens * rate.output) /
    1_000_000;
  const providerCostCents = usd * 100;
  return { providerCostCents, chargedCents: providerCostCents * (1 + PLATFORM_MARGIN) };
}

/** List input price per million tokens, used for the dashboard's "estimated $ saved". */
export function listInputPrice(model: string): number {
  const cards = TABLE[model];
  if (!cards) throw new Error(`No price configured for model ${model}`);
  return cards[0]!.input;
}
