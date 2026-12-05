/**
 * Netlify Function: POST /v1/delegate
 * Thin wiring only. All relay logic lives in packages/core (runtime-agnostic).
 *
 * The provider, model and effort come from the account's AI model choice
 * (console), among the providers with a server key set.
 *
 * With LESSUSAGE_DATABASE_URL set, keys are per-user keys from the database and
 * every request goes through the account checks (plan, rate limit, trial
 * allowance, prepaid credit) and is metered. Without it (Phase 0), the single
 * key in LESSUSAGE_PHASE0_KEY_SHA256 is accepted and nothing is metered.
 */
import type { Config, Context } from "@netlify/functions";
import {
  RelayError,
  createAccounts,
  pricingAllowance,
  pricingMargin,
  createDelegateHandler,
  createLogger,
  dbAuthenticator,
  errorResponse,
  loadAccountConfig,
  loadPepper,
  loadRelayConfig,
  phase0Authenticator,
  refuseLiveStripeKeys,
  sharedDb,
  type ProviderSet,
} from "../../packages/core/src/index";
import { AnthropicAdapter, GoogleAdapter, OpenAIAdapter } from "../../packages/providers/src/index";

type Handler = ReturnType<typeof createDelegateHandler>;

const logger = createLogger();
let handler: Promise<Handler> | null = null;

async function build(): Promise<Handler> {
  refuseLiveStripeKeys();
  // Anthropic is the service default. OpenAI and Google can be chosen once their server key is set.
  const anthropic = new AnthropicAdapter({ apiKey: process.env.ANTHROPIC_API_KEY });
  const providers: ProviderSet = { anthropic };
  if (process.env.OPENAI_API_KEY) providers.openai = new OpenAIAdapter({ apiKey: process.env.OPENAI_API_KEY });
  if (process.env.GEMINI_API_KEY) providers.google = new GoogleAdapter({ apiKey: process.env.GEMINI_API_KEY });
  const base = {
    provider: anthropic,
    providers,
    logger,
    config: loadRelayConfig(),
  };
  if (!process.env.LESSUSAGE_DATABASE_URL) {
    return createDelegateHandler({ ...base, authenticate: phase0Authenticator(process.env.LESSUSAGE_PHASE0_KEY_SHA256) });
  }
  const db = await sharedDb();
  const pepper = loadPepper();
  // Prices and promotions come from the admin area's Pricing & promotions page.
  return createDelegateHandler({
    ...base,
    authenticate: dbAuthenticator(db, pepper),
    accounts: createAccounts(db, { ...loadAccountConfig(), allowance: pricingAllowance(db) }),
    margin: pricingMargin(db),
  });
}

export default async (req: Request, context: Context): Promise<Response> => {
  const requestId = context.requestId || crypto.randomUUID();
  let handle: Handler;
  try {
    handle = await (handler ??= build());
  } catch {
    // Missing or invalid server settings. Nothing from the error is logged: it could name a setting's value.
    handler = null;
    logger.log("config_error", { request_id: requestId, error_code: "relay_misconfigured" });
    return errorResponse(new RelayError("internal"), requestId);
  }
  return handle(req, { requestId });
};

export const config: Config = {
  path: "/v1/delegate",
  method: "POST",
  rateLimit: {
    windowLimit: 120,
    windowSize: 60,
    aggregateBy: ["ip", "domain"],
  },
};
