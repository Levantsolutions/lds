/**
 * Netlify Function: POST /oauth/register, a chat app registers itself to sign
 * in (see packages/core/src/oauth.ts). Thin wiring only; kept apart for its
 * tighter rate limit.
 */
import type { Config } from "@netlify/functions";
import { serve } from "../lib/app";

export default serve((app, req) => app.oauth.register(req));

export const config: Config = {
  path: "/oauth/register",
  method: "POST",
  rateLimit: { windowLimit: 10, windowSize: 60, aggregateBy: ["ip", "domain"] },
};
