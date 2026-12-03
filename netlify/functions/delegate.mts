/**
 * Netlify Function: POST /v1/delegate
 * Thin wiring only. All relay logic lives in packages/core (runtime-agnostic).
 */
import type { Config, Context } from "@netlify/functions";
import { createDelegateHandler, createLogger, loadRelayConfig, phase0Authenticator } from "../../packages/core/src/index";
import { AnthropicAdapter } from "../../packages/providers/src/index";

const handler = createDelegateHandler({
  provider: new AnthropicAdapter({ apiKey: process.env.ANTHROPIC_API_KEY }),
  authenticate: phase0Authenticator(process.env.LESSUSAGE_PHASE0_KEY_SHA256),
  logger: createLogger(),
  config: loadRelayConfig(),
});

export default async (req: Request, context: Context): Promise<Response> => {
  return handler(req, { requestId: context.requestId || crypto.randomUUID() });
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
