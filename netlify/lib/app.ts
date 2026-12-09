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
  auth0PasswordReset,
  createAdminApi,
  createAdminStripe,
  createAuthRoutes,
  createCollector,
  createEmailJsMailer,
  loadEmailConfig,
  createSiteRoutes,
  createSupportRoutes,
  createBillingRoutes,
  createConnectRoutes,
  createConsoleRoutes,
  createGitHubApp,
  createGitHubRoutes,
  createOAuthRoutes,
  chargingSwitch,
  createOwnerSignin,
  loadPlans,
  ownerSigninConfigured,
  loadFeatures,
  loadGitHubAppConfig,
  createLogger,
  createLicenseRoutes,
  loadLicenseKeys,
  createOidcClient,
  createStripeGateway,
  json,
  loadAuthConfig,
  loadRelayConfig,
  loadPepper,
  ownerEmails,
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
  siteUrl: string;
  auth: ReturnType<typeof createAuthRoutes>;
  console: ReturnType<typeof createConsoleRoutes>;
  connect: ReturnType<typeof createConnectRoutes>;
  /** Null until Stripe test keys are configured. */
  billing: Billing | null;
  admin: ReturnType<typeof createAdminApi>;
  support: ReturnType<typeof createSupportRoutes>;
  site: ReturnType<typeof createSiteRoutes>;
  collect: ReturnType<typeof createCollector>;
  license: ReturnType<typeof createLicenseRoutes>;
  /** Sign-in for chat apps (the GitHub connector). */
  oauth: ReturnType<typeof createOAuthRoutes>;
  owner: ReturnType<typeof createOwnerSignin>;
  github: ReturnType<typeof createGitHubRoutes>;
  /** Null until the owner has put the GitHub App's settings in the environment. */
  githubApp: ReturnType<typeof createGitHubApp> | null;
  /** The owner's switch for the GitHub connector (Features page). */
  connectorOn: () => Promise<boolean>;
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
      plans: () => loadPlans(db),
    });
  }
  const oidc = createOidcClient(config.oidc);
  const auth0Domain = new URL(config.oidc.issuer).hostname;
  const emailConfig = loadEmailConfig();
  const mailer = emailConfig ? createEmailJsMailer(emailConfig) : null;
  const owners = ownerEmails();
  const gh = loadGitHubAppConfig();
  const githubApp = gh.config ? createGitHubApp(gh.config) : null;
  const connectorOn = async () => (await loadFeatures(db)).github_connector;
  const keyEnv = process.env.LESSUSAGE_KEY_ENV === "live" ? "live" : "test";
  // Two-step sign-in for the admin area (PLAN decision 10). Only for testing may it be switched off.
  const requireMfa = process.env.LESSUSAGE_ADMIN_REQUIRE_MFA !== "0";
  // The owner's hidden sign-in page: a username and password set here, in Netlify.
  const ownerUser = process.env.LESSUSAGE_OWNER_USERNAME;
  const ownerPass = process.env.LESSUSAGE_OWNER_PASSWORD;
  const admin = createAdminApi({
    db,
    siteUrl: config.siteUrl,
    pepper,
    owners,
    mailer,
    githubApp: { configured: Boolean(githubApp), missing: gh.missing },
    requireMfa,
    ownerSignin: ownerSigninConfigured(ownerUser, ownerPass),
    stripe: process.env.STRIPE_SECRET_KEY ? createAdminStripe(process.env.STRIPE_SECRET_KEY) : null,
    passwordReset: auth0PasswordReset({
      domain: auth0Domain,
      clientId: config.oidc.clientId,
      connection: process.env.LESSUSAGE_AUTH0_DB_CONNECTION || "Username-Password-Authentication",
    }),
  });
  const onSignedUp = billing ? (userId: string) => billing.ensureStripeTrial(userId) : undefined;
  return {
    db,
    siteUrl: config.siteUrl,
    githubApp,
    connectorOn,
    oauth: createOAuthRoutes({ db, siteUrl: config.siteUrl, pepper, keyEnv, enabled: connectorOn }),
    owner: createOwnerSignin({ db, siteUrl: config.siteUrl, pepper, owners, username: ownerUser, password: ownerPass }),
    github: createGitHubRoutes({ db, siteUrl: config.siteUrl, github: githubApp, enabled: connectorOn }),
    billing,
    admin,
    support: createSupportRoutes({ db, siteUrl: config.siteUrl, mailer, teamEmails: owners }),
    site: createSiteRoutes({ db }),
    collect: createCollector({ db, siteUrl: config.siteUrl }),
    license: createLicenseRoutes({ db, pepper, keys: loadLicenseKeys(), logger, charging: chargingSwitch(db) }),
    auth: createAuthRoutes({ db, oidc, config, logger, pepper, onSignedUp, charging: chargingSwitch(db) }),
    connect: createConnectRoutes({ db, siteUrl: config.siteUrl, pepper, keyEnv }),
    console: createConsoleRoutes({
      db,
      siteUrl: config.siteUrl,
      pepper,
      keyEnv,
      availableProviders: availableProviders(),
      deadlineSeconds: Math.round(loadRelayConfig().deadlineMs / 1000),
    }),
  };
}

export interface Meta {
  requestId: string;
  ip?: string;
  /** Two-letter country from the hosting network (Netlify's geo data). */
  country?: string;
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
    const meta: Meta = { requestId: context.requestId || crypto.randomUUID(), ip: context.ip, country: context.geo?.country?.code };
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
