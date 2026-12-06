/**
 * Netlify Function: POST /v1/delegate
 * Thin wiring only. All relay logic lives in packages/core (runtime-agnostic);
 * the handler is built in ../lib/relay.ts.
 *
 * The provider, model and effort come from the account's AI model choice
 * (console), among the providers with a server key set.
 */
import type { Config, Context } from "@netlify/functions";
import { RelayError, createLogger, errorResponse } from "../../packages/core/src/index";
import { buildRelay, type RelayHandler } from "../lib/relay";

const logger = createLogger();
let handler: Promise<RelayHandler> | null = null;

export default async (req: Request, context: Context): Promise<Response> => {
  const requestId = context.requestId || crypto.randomUUID();
  let handle: RelayHandler;
  try {
    handle = await (handler ??= buildRelay(logger));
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
