/**
 * Netlify Function: the owner's hidden sign-in page's API (see
 * packages/core/src/owner-signin.ts). Thin wiring only; kept apart for its
 * tight per-address rate limit, on top of the lock after ten wrong tries.
 */
import type { Config } from "@netlify/functions";
import { serve } from "../lib/app";

export default serve((app, req) => {
  const path = new URL(req.url).pathname;
  if (path === "/api/owner/status") return app.owner.status(req);
  if (path === "/api/owner/setup/start") return app.owner.setupStart(req);
  if (path === "/api/owner/setup/confirm") return app.owner.setupConfirm(req);
  return app.owner.login(req);
});

export const config: Config = {
  path: ["/api/owner/status", "/api/owner/setup/start", "/api/owner/setup/confirm", "/api/owner/login"],
  rateLimit: { windowLimit: 10, windowSize: 60, aggregateBy: ["ip", "domain"] },
};
