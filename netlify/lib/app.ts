/**
 * Shared wiring for the website's API functions (sign-in, account, billing).
 * Built once per function instance, on first use. Every handler runs inside
 * `serve`, so no error ever reaches the platform's own logging (which would
 * print its message and stack): the person gets a plain-English answer and
 * the log gets one metadata line.
 *
 * Refuses to start with a live Stripe key anywhere in the environment.
 */
import type { Context } from "@netlify/functions";
import {
  apiError,
  createAuthRoutes,
  createBillingRoutes,
  createConnectRoutes,
  createConsoleRoutes,
  createLogger,
  createOidcClient,
  createStripeGateway,
  json,
  loadAuthConfig,
  loadRelayConfig,
  loadPepper,
  redirect,
  refuseLiveStripeKeys,
  sharedDb,
  type Db,
} from "../../packages/core/src/index";
import { availableProviders } from "../../packages/providers/src/index";

export const logger = createLogger();

type Billing = ReturnType<typeof createBillingRoutes>;

export interface App {
  db: Db;
  auth: ReturnType<typeof createAuthRoutes>;
  console: ReturnType<typeof createConsoleRoutes>;
  connect: ReturnType<typeof createConnectRoutes>;
  /** Null until Stripe test keys are configured. */
  billing: Billing | null;
}

let app: Promise<App> | null = null;

async function build(): Promise<App> {
  refuseLiveStripeKeys();
  const config = loadAuthConfig();
  const db = await sharedDb();
  const pepper = loadPepper();
  let billing: Billing | null = null;
  if (process.env.STRIPE_SECRET_KEY) {
    billing = createBillingRoutes({
      db,
      gateway: createStripeGateway({
        secretKey: process.env.STRIPE_SECRET_KEY,
        webhookSecret: process.env.STRIPE_WEBHOOK_SECRET,
        termsConsent: process.env.STRIPE_TERMS_CONSENT === "1",
      }),
      siteUrl: config.siteUrl,
      logger,
      publishableKey: process.env.STRIPE_PUBLISHABLE_KEY ?? "",
    });
  }
  const oidc = createOidcClient(config.oidc);
  const onSignedUp = billing ? (userId: string) => billing.ensureStripeTrial(userId) : undefined;
  return {
    db,
    billing,
    auth: createAuthRoutes({ db, oidc, config, logger, pepper, onSignedUp }),
    connect: createConnectRoutes({ db, siteUrl: config.siteUrl, pepper, keyEnv: process.env.LESSUSAGE_KEY_ENV === "live" ? "live" : "test" }),
    console: createConsoleRoutes({
      db,
      siteUrl: config.siteUrl,
      pepper,
      keyEnv: process.env.LESSUSAGE_KEY_ENV === "live" ? "live" : "test",
      availableProviders: availableProviders(),
      deadlineSeconds: Math.round(loadRelayConfig().deadlineMs / 1000),
    }),
  };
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

/** For billing endpoints: a plain answer while Stripe isn't set up. */
export function withBilling(fn: (billing: Billing, req: Request, meta: Meta) => Promise<Response>) {
  return serve(async (app, req, meta) =>
    app.billing ? fn(app.billing, req, meta) : apiError(503, "billing_not_set_up", "Payments aren't switched on yet, so nothing was charged."),
  );
}
