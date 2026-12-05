/**
 * The models a customer can choose in the console, per provider, with the
 * effort levels each one accepts. Plain-English labels: the console shows
 * them as they are.
 *
 * Every model here must have a price in pricing.ts (a test checks). Sources:
 * docs/research/agents-and-providers.md and Anthropic's model list, read
 * 2026-12-05.
 *
 * Left out on purpose: Claude Fable 5.2 (single requests can run for minutes,
 * far past the relay's 25-second limit).
 */
import { EFFORT_ORDER, type Effort, type HostedProviderId } from "./types";

export interface ModelInfo {
  id: string;
  label: string;
  /** One short line: what it's good for. */
  blurb: string;
  efforts: readonly Effort[];
  defaultEffort: Effort;
}

export interface ModeChoice {
  model: string;
  effort: Effort;
}

export interface ProviderInfo {
  id: HostedProviderId;
  label: string;
  /** Environment variable that holds the server's key for this provider. */
  keyEnv: string;
  models: readonly ModelInfo[];
  /** What the console fills in when the customer picks this provider. */
  recommended: { read: ModeChoice; write: ModeChoice };
}

const CLAUDE_EFFORTS: readonly Effort[] = ["low", "medium", "high", "xhigh", "max"];
const GPT_LIGHT_EFFORTS: readonly Effort[] = ["none", "low", "medium", "high", "xhigh", "max"];
const GPT_EFFORTS: readonly Effort[] = ["low", "medium", "high", "xhigh", "max"];

export const CATALOG: readonly ProviderInfo[] = [
  {
    id: "anthropic",
    label: "Anthropic (Claude)",
    keyEnv: "ANTHROPIC_API_KEY",
    models: [
      { id: "claude-haiku-5-5", label: "Claude Haiku 5.5", blurb: "Fastest and cheapest. Great for reading files.", efforts: CLAUDE_EFFORTS, defaultEffort: "medium" },
      { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5", blurb: "Strong everyday coder at a fair price.", efforts: CLAUDE_EFFORTS, defaultEffort: "high" },
      { id: "claude-opus-5-5", label: "Claude Opus 5.5", blurb: "Anthropic's strongest model for this work. Costs more.", efforts: CLAUDE_EFFORTS, defaultEffort: "medium" },
    ],
    recommended: { read: { model: "claude-haiku-5-5", effort: "low" }, write: { model: "claude-sonnet-5-5", effort: "medium" } },
  },
  {
    id: "openai",
    label: "OpenAI (GPT)",
    keyEnv: "OPENAI_API_KEY",
    models: [
      { id: "gpt-6-luna", label: "GPT-6 Luna", blurb: "Fastest and cheapest. Great for reading files.", efforts: GPT_LIGHT_EFFORTS, defaultEffort: "low" },
      { id: "gpt-6.1-terra", label: "GPT-6.1 Terra", blurb: "Quick and inexpensive middle option.", efforts: GPT_LIGHT_EFFORTS, defaultEffort: "medium" },
      { id: "gpt-6.2-sol", label: "GPT-6.2 Sol", blurb: "Balanced: strong coder at a fair price.", efforts: GPT_EFFORTS, defaultEffort: "medium" },
      { id: "gpt-6.2-astra", label: "GPT-6.2 Astra", blurb: "OpenAI's flagship. Costs the most.", efforts: GPT_EFFORTS, defaultEffort: "medium" },
    ],
    recommended: { read: { model: "gpt-6-luna", effort: "low" }, write: { model: "gpt-6.2-sol", effort: "medium" } },
  },
  {
    id: "google",
    label: "Google (Gemini)",
    keyEnv: "GEMINI_API_KEY",
    models: [
      { id: "gemini-3.5-flash-lite", label: "Gemini 3.5 Flash-Lite", blurb: "Google's cheapest. Fine for reading files.", efforts: ["minimal", "low", "medium", "high"], defaultEffort: "minimal" },
      { id: "gemini-4-hydrogen", label: "Gemini 4 Hydrogen", blurb: "Everyday model: good coder at a fair price.", efforts: ["low", "medium", "high", "xhigh"], defaultEffort: "high" },
      { id: "gemini-4-neon", label: "Gemini 4 Neon", blurb: "Frontier model, tuned for speed.", efforts: ["low", "medium", "high", "xhigh"], defaultEffort: "high" },
      { id: "gemini-4-carbon", label: "Gemini 4 Carbon", blurb: "Google's strongest model. Costs the most.", efforts: ["low", "medium", "high"], defaultEffort: "medium" },
    ],
    recommended: { read: { model: "gemini-3.5-flash-lite", effort: "low" }, write: { model: "gemini-4-hydrogen", effort: "medium" } },
  },
];

/** Plain-English names for each effort, as the console shows them. */
export const EFFORT_LABELS: Record<Effort, string> = {
  none: "Off (fastest)",
  minimal: "Minimal",
  low: "Low",
  medium: "Medium",
  high: "High",
  xhigh: "Extra high",
  max: "Maximum",
};

export function findProvider(id: string): ProviderInfo | undefined {
  return CATALOG.find((p) => p.id === id);
}

export function findModel(provider: string, model: string): ModelInfo | undefined {
  return findProvider(provider)?.models.find((m) => m.id === model);
}

/** The effort closest to `wanted` that the model accepts, preferring the next one up. */
export function nearestEffort(model: ModelInfo, wanted: Effort): Effort {
  if (model.efforts.includes(wanted)) return wanted;
  const rank = EFFORT_ORDER.indexOf(wanted);
  const above = model.efforts.find((e) => EFFORT_ORDER.indexOf(e) > rank);
  return above ?? model.efforts[model.efforts.length - 1]!;
}

/** At least `floor`, if the model goes that high. */
export function atLeast(model: ModelInfo, effort: Effort, floor: Effort): Effort {
  return EFFORT_ORDER.indexOf(effort) >= EFFORT_ORDER.indexOf(floor) ? effort : nearestEffort(model, floor);
}

/** Which hosted providers have a server key set, so customers can pick them. */
export function availableProviders(env: Record<string, string | undefined> = process.env): HostedProviderId[] {
  return CATALOG.filter((p) => Boolean(env[p.keyEnv])).map((p) => p.id);
}
