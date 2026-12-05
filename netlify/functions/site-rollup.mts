/**
 * Scheduled Netlify Function (nightly): adds yesterday's page views to the
 * daily totals and deletes the detailed rows and old visitor salts.
 */
import type { Config } from "@netlify/functions";
import { rollUpViews, sharedDb } from "../../packages/core/src/index";
import { logger } from "../lib/app";

export default async (): Promise<Response> => {
  try {
    const r = await rollUpViews(await sharedDb());
    logger.log("rollup", { chunks: r.days, files_count: r.deleted });
  } catch {
    logger.log("rollup", { error_code: "unexpected" });
  }
  return new Response(null, { status: 204 });
};

export const config: Config = { schedule: "17 3 * * *" };
