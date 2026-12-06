/**
 * Netlify Function: a chat app's sign-in (authorize, token) and our Allow page's
 * calls (info, decide). See packages/core/src/oauth.ts. Thin wiring only.
 */
import type { Config } from "@netlify/functions";
import { serve } from "../lib/app";

export default serve((app, req) => {
  switch (new URL(req.url).pathname) {
    case "/oauth/authorize":
      return app.oauth.authorize(req);
    case "/oauth/token":
      return app.oauth.token(req);
    case "/api/oauth/info":
      return app.oauth.info(req);
    default:
      return app.oauth.decide(req);
  }
});

export const config: Config = {
  path: ["/oauth/authorize", "/oauth/token", "/api/oauth/info", "/api/oauth/decide"],
  rateLimit: { windowLimit: 60, windowSize: 60, aggregateBy: ["ip", "domain"] },
};
