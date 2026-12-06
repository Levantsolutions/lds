/**
 * Netlify Function: the owner's hidden sign-in page's API (see
 * packages/core/src/owner-signin.ts). Thin wiring only; kept apart for its
 * tight per-address rate limit, on top of the lock after ten wrong tries.
 */
import type { Config } from "@netlify/functions";
import { serve } from "../lib/app";

export default serve((app, req) => app.owner.login(req));

export const config: Config = {
  path: ["/api/owner/login"],
  rateLimit: { windowLimit: 10, windowSize: 60, aggregateBy: ["ip", "domain"] },
};
