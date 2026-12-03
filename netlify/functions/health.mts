/**
 * Netlify Function: GET /v1/health
 * Lets the client's doctor command confirm the relay is reachable. Reveals no
 * configuration and no secrets.
 */
import type { Config } from "@netlify/functions";
import { PROMPT_VERSION } from "../../packages/prompts/src/index";
import { json } from "../../packages/core/src/http";

export default async (): Promise<Response> =>
  json(200, { ok: true, service: "lessusage-relay", api: "v1", prompt_version: PROMPT_VERSION });

export const config: Config = {
  path: "/v1/health",
  method: "GET",
};
