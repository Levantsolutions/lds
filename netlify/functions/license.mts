/**
 * Netlify Function: GET /api/license (a self-host licence for the account
 * behind the bearer key). The add-on calls it about once a day.
 * Thin wiring only; the logic is in packages/core/src/license-routes.ts.
 */
import type { Config } from "@netlify/functions";
import { serve } from "../lib/app";

export default serve((app, req, meta) => app.license.issue(req, meta));

export const config: Config = {
  path: "/api/license",
  method: ["GET"],
  rateLimit: { windowLimit: 30, windowSize: 60, aggregateBy: ["ip", "domain"] },
};
