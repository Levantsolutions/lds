/**
 * Netlify Function: GET /api/site (menu links and published text) and
 * GET /api/site/page?slug= (one published page as safe HTML).
 */
import type { Config } from "@netlify/functions";
import { serve } from "../lib/app";

export default serve((app, req) => (new URL(req.url).pathname === "/api/site/page" ? app.site.page(req) : app.site.site(req)));

export const config: Config = {
  path: ["/api/site", "/api/site/page"],
  method: "GET",
  rateLimit: { windowLimit: 120, windowSize: 60, aggregateBy: ["ip", "domain"] },
};
