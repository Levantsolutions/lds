/**
 * The relay (POST /v1/delegate) as one handler, built once per function
 * instance. Shared by /v1/delegate and the GitHub connector (/mcp), so a read
 * through the connector has exactly the same checks, prices and metering.
 *
 * With LESSUSAGE_DATABASE_URL set, keys are per-user keys from the database and
 * every request goes through the account checks (plan, rate limit, trial
 * allowance, prepaid credit) and is metered. Without it (Phase 0), the single
 * key in LESSUSAGE_PHASE0_KEY_SHA256 is accepted and nothing is metered.
 */
import {
  chargingSwitch,
  createAccounts,
  pricingAllowance,
  pricingMargin,
  createDelegateHandler,
  dbAuthenticator,
  loadAccountConfig,
  loadPepper,
  loadRelayConfig,
  phase0Authenticator,
  refuseLiveStripeKeys,
  sharedDb,
  type Logger,
  type ProviderSet,
} from "../../packages/core/src/index";
import { AnthropicAdapter, GoogleAdapter, OpenAIAdapter } from "../../packages/providers/src/index";

export type RelayHandler = ReturnType<typeof createDelegateHandler>;

export async function buildRelay(logger: Logger, opts: { maxDeadlineMs?: number } = {}): Promise<RelayHandler> {
  refuseLiveStripeKeys();
  // Anthropic is the service default. OpenAI and Google can be chosen once their server key is set.
  const anthropic = new AnthropicAdapter({ apiKey: process.env.ANTHROPIC_API_KEY });
  const providers: ProviderSet = { anthropic };
  if (process.env.OPENAI_API_KEY) providers.openai = new OpenAIAdapter({ apiKey: process.env.OPENAI_API_KEY });
  if (process.env.GEMINI_API_KEY) providers.google = new GoogleAdapter({ apiKey: process.env.GEMINI_API_KEY });
  const config = loadRelayConfig();
  if (opts.maxDeadlineMs) config.deadlineMs = Math.min(config.deadlineMs, opts.maxDeadlineMs);
  const base = { provider: anthropic, providers, logger, config };
  if (!process.env.LESSUSAGE_DATABASE_URL) {
    return createDelegateHandler({ ...base, authenticate: phase0Authenticator(process.env.LESSUSAGE_PHASE0_KEY_SHA256) });
  }
  const db = await sharedDb();
  const pepper = loadPepper();
  // Prices and promotions come from the admin area's Pricing & promotions page.
  return createDelegateHandler({
    ...base,
    authenticate: dbAuthenticator(db, pepper),
    accounts: createAccounts(db, { ...loadAccountConfig(), allowance: pricingAllowance(db), charging: chargingSwitch(db) }),
    margin: pricingMargin(db),
  });
}
