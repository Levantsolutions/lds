/**
 * Netlify Function: the console's Connect GitHub button and page
 * (see packages/core/src/github-routes.ts). Thin wiring only.
 */
import type { Config } from "@netlify/functions";
import { serve } from "../lib/app";

export default serve((app, req) => {
  switch (new URL(req.url).pathname) {
    case "/api/github/connect":
      return app.github.connect(req);
    case "/api/github/callback":
      return app.github.callback(req);
    case "/api/github/disconnect":
      return app.github.disconnect(req);
    default:
      return app.github.status(req);
  }
});

export const config: Config = {
  path: ["/api/github/status", "/api/github/connect", "/api/github/callback", "/api/github/disconnect"],
  rateLimit: { windowLimit: 30, windowSize: 60, aggregateBy: ["ip", "domain"] },
};
