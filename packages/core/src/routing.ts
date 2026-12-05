/**
 * Which provider, model and effort answer a request.
 *
 * The customer picks a provider and, for reading files and for writing code,
 * a model and an effort (console: AI model). Anything they haven't picked, or
 * picked but is no longer offered, falls back to the provider's recommended
 * setting; a provider with no server key falls back to the service default.
 * A model is only ever sent an effort it accepts.
 */
import {
  EFFORT_ORDER,
  atLeast,
  findProvider,
  nearestEffort,
  type Effort,
  type HostedProviderId,
  type ModeChoice,
  type ModelInfo,
  type ProviderAdapter,
  type ProviderInfo,
} from "../../providers/src/index";
import type { ModeConfig, RelayConfig } from "./config";

/** A customer's stored choice (a provider_configs row). Null means "recommended". */
export interface ModelChoice {
  provider: string;
  readModel: string | null;
  readEffort: string | null;
  writeModel: string | null;
  writeEffort: string | null;
}

/** The choice after checking it against the catalog: every value is one the provider offers. */
export interface EffectiveChoice {
  provider: HostedProviderId;
  read: ModeChoice;
  write: ModeChoice;
}

export interface Route {
  provider: ProviderAdapter;
  bulkRead: ModeConfig;
  bulkReadPart: ModeConfig;
  codeWrite: ModeConfig;
  selfCheck: ModeConfig;
}

export type ProviderSet = Partial<Record<HostedProviderId, ProviderAdapter>>;

export const DEFAULT_PROVIDER: HostedProviderId = "anthropic";

export function isEffort(value: unknown): value is Effort {
  return typeof value === "string" && (EFFORT_ORDER as readonly string[]).includes(value);
}

function pick(info: ProviderInfo, model: string | null, effort: string | null, recommended: ModeChoice): { model: ModelInfo; effort: Effort } {
  const m = (model ? info.models.find((x) => x.id === model) : undefined) ?? info.models.find((x) => x.id === recommended.model)!;
  const wanted: Effort = isEffort(effort) ? effort : m.id === recommended.model ? recommended.effort : m.defaultEffort;
  return { model: m, effort: nearestEffort(m, wanted) };
}

/**
 * The choice as it will be used, given which providers have a server key.
 * Returns the default provider's recommended settings when the stored
 * provider isn't available.
 */
export function effectiveChoice(choice: ModelChoice | null | undefined, available: readonly HostedProviderId[]): EffectiveChoice {
  let info = choice ? findProvider(choice.provider) : undefined;
  if (!info || !available.includes(info.id)) {
    info = findProvider(DEFAULT_PROVIDER)!;
    choice = null;
  }
  const read = pick(info, choice?.readModel ?? null, choice?.readEffort ?? null, info.recommended.read);
  const write = pick(info, choice?.writeModel ?? null, choice?.writeEffort ?? null, info.recommended.write);
  return { provider: info.id, read: { model: read.model.id, effort: read.effort }, write: { model: write.model.id, effort: write.effort } };
}

function hasPicks(choice: ModelChoice): boolean {
  return Boolean(choice.readModel || choice.readEffort || choice.writeModel || choice.writeEffort);
}

/**
 * The route for one request. `fallback` with the configured modes is the
 * service default; it answers when the customer has no choice stored, chose
 * the default provider without changing anything, or chose a provider this
 * server has no key for.
 */
export function resolveRoute(cfg: RelayConfig, fallback: ProviderAdapter, providers: ProviderSet, choice: ModelChoice | null | undefined): Route {
  const base: Route = { provider: fallback, bulkRead: cfg.bulkRead, bulkReadPart: cfg.bulkReadPart, codeWrite: cfg.codeWrite, selfCheck: cfg.selfCheck };
  if (!choice) return base;
  const info = findProvider(choice.provider);
  const adapter = info ? providers[info.id] : undefined;
  if (!info || !adapter) return base;
  if (adapter === fallback && !hasPicks(choice)) return base;

  const read = pick(info, choice.readModel, choice.readEffort, info.recommended.read);
  const write = pick(info, choice.writeModel, choice.writeEffort, info.recommended.write);
  return {
    provider: adapter,
    bulkRead: { model: read.model.id, effort: read.effort, maxTokens: cfg.bulkRead.maxTokens },
    // Each part of a split read needs at least medium effort (see config.ts).
    bulkReadPart: { model: read.model.id, effort: atLeast(read.model, read.effort, "medium"), maxTokens: cfg.bulkReadPart.maxTokens },
    codeWrite: { model: write.model.id, effort: write.effort, maxTokens: cfg.codeWrite.maxTokens },
    // The check is a short yes/no review: the writing model at its lightest real setting.
    selfCheck: { model: write.model.id, effort: nearestEffort(write.model, "low"), maxTokens: cfg.selfCheck.maxTokens },
  };
}
