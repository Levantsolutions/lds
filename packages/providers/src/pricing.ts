/**
 * Provider list prices, USD per million tokens, from each provider's published
 * paid-tier API rates: Anthropic as of PRICES_AS_OF, OpenAI and Google as of
 * OTHER_PRICES_AS_OF (docs/research/agents-and-providers.md). Update this
 * table (and the date) when a provider changes prices; the dashboard shows
 * the date beside every dollar estimate.
 */

export const PRICES_AS_OF = "2026-11-03";
export const OTHER_PRICES_AS_OF = "2026-12-05";

/**
 * Fallback margin over provider cost, used only when no margin is passed in.
 * The live margin comes from the owner's pricing settings (pricingMargin);
 * AI work is at cost for now (decision 17, ADR-0023), so the fallback is 0 too.
 */
export const PLATFORM_MARGIN = 0;

interface Rate {
  /** Applies when the prompt has at most this many tokens (undefined = no limit). */
  maxPromptTokens?: number;
  input: number;
  output: number;
  cacheRead: number;
  /** 5-minute cache write. OpenAI and Google don't charge extra to write their caches. */
  cacheWrite: number;
}

/** A card for a provider whose cache costs nothing extra to write. */
const card = (input: number, cacheRead: number, output: number, maxPromptTokens?: number): Rate => ({
  ...(maxPromptTokens === undefined ? {} : { maxPromptTokens }),
  input,
  output,
  cacheRead,
  cacheWrite: input,
});

const TABLE: Record<string, Rate[]> = {
  // Haiku 5.5 has two rate cards chosen by prompt length.
  "claude-haiku-5-5": [
    { maxPromptTokens: 100_000, input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 },
    { input: 0.5, output: 2.5, cacheRead: 0.05, cacheWrite: 0.625 },
  ],
  "claude-sonnet-5-5": [{ input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 }],
  "claude-sonnet-5": [{ input: 2, output: 10, cacheRead: 0.2, cacheWrite: 2.5 }],
  "claude-opus-5-5": [{ input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 }],

  // OpenAI. The two larger models cost more once the prompt passes 272K tokens.
  "gpt-6-luna": [card(0.1, 0.01, 0.5)],
  "gpt-6.1-terra": [card(1, 0.05, 5)],
  "gpt-6.2-sol": [card(2, 0.1, 10, 272_000), card(4, 0.2, 15)],
  "gpt-6.2-astra": [card(8, 0.4, 40, 272_000), card(16, 0.8, 60)],

  // Google. Thinking is billed as output.
  "gemini-3.5-flash-lite": [card(0.3, 0.03, 2.5)],
  "gemini-4-hydrogen": [card(1.5, 0.075, 7.5)],
  "gemini-4-neon": [card(3, 0.15, 15)],
  "gemini-4-carbon": [card(4, 0.2, 20)],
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

/** List output price per million tokens (the first card). */
export function listOutputPrice(model: string): number {
  const cards = TABLE[model];
  if (!cards) throw new Error(`No price configured for model ${model}`);
  return cards[0]!.output;
}

/** List input price per million tokens, used for the dashboard's "estimated $ saved". */
export function listInputPrice(model: string): number {
  const cards = TABLE[model];
  if (!cards) throw new Error(`No price configured for model ${model}`);
  return cards[0]!.input;
}
