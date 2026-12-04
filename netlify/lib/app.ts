/**
 * Shared wiring for the website's API functions (sign-in, account, billing).
 * Built once per function instance, on first use. Every handler runs inside
 * `serve`, so no error ever reaches the platform's own logging (which would
 * print its message and stack): the person gets a plain-English 500 and the
 * log gets one metadata line.
 */
import type { Context } from "@netlify/functions";
import {
  createAuthRoutes,
  createLogger,
  createOidcClient,
  json,
  loadAuthConfig,
  redirect,
  loadPepper,
  sharedDb,
  type Db,
} from "../../packages/core/src/index";

export const logger = createLogger();

export interface App {
  db: Db;
  auth: ReturnType<typeof createAuthRoutes>;
}

let app: Promise<App> | null = null;

async function build(): Promise<App> {
  const config = loadAuthConfig();
  const db = await sharedDb();
  const pepper = loadPepper();
  const oidc = createOidcClient(config.oidc);
  return { db, auth: createAuthRoutes({ db, oidc, config, logger, pepper }) };
}

export interface Meta {
  requestId: string;
  ip?: string;
}

const failed = () => json(500, { error: { code: "internal", message: "Something went wrong on our side. Please try again in a few minutes." } });

/**
 * @param opts.page The browser navigates to this endpoint (sign-in links), so a
 *                  failure sends the person back to the home page with a plain
 *                  message rather than showing an error body.
 */
export function serve(handler: (app: App, req: Request, meta: Meta) => Promise<Response>, opts: { page?: boolean } = {}) {
  const fail = () => (opts.page ? redirect("/?auth=unavailable") : failed());
  return async (req: Request, context: Context): Promise<Response> => {
    const meta: Meta = { requestId: context.requestId || crypto.randomUUID(), ip: context.ip };
    let ready: App;
    try {
      ready = await (app ??= build());
    } catch {
      app = null;
      logger.log("config_error", { request_id: meta.requestId, error_code: "site_misconfigured" });
      return fail();
    }
    try {
      return await handler(ready, req, meta);
    } catch {
      logger.log("auth", { request_id: meta.requestId, status: 500, error_code: "unexpected" });
      return fail();
    }
  };
}
