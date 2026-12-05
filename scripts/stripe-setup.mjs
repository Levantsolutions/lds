#!/usr/bin/env node
// Sets up Stripe for Less Usage, in TEST MODE ONLY. Safe to run again: it finds
// what already exists (by lookup key / metadata) and only creates what's missing.
//
//   STRIPE_SECRET_KEY=sk_test_... [LESSUSAGE_SITE_URL=https://...] npm run stripe:setup
//
// Creates:
//   - "Less Usage Hosted"    $3/month   (lookup key lessusage_hosted_monthly), only if
//     there's no monthly price yet. After that the price is set on the admin area's
//     Pricing & promotions page, and this script leaves it as it is.
//   - the Customer Portal configuration: invoices, payment methods, and
//     cancellation at the end of the period only (never immediately).
// Prepaid credit top-ups need no setup: each Checkout session carries its amount.
//
// Not done here, on purpose (do these in the Stripe Dashboard, test mode):
//   - the webhook endpoint <site>/api/stripe/webhook, listening to events from
//     "Your account" (not "Connected accounts", which never sees our own payments);
//     its signing secret goes straight into Netlify's environment as
//     STRIPE_WEBHOOK_SECRET, never into chat or this repository. With
//     LESSUSAGE_SITE_URL set, this script checks that endpoint;
//   - Settings → Billing → Subscriptions and emails: turn on trial-ending reminders.
// Prints ids and settings only, never a key.
import Stripe from "stripe";

const key = process.env.STRIPE_SECRET_KEY ?? "";
if (/^(sk|rk)_live_/.test(key)) {
  console.error("Refusing a live Stripe key. Less Usage runs Stripe in test mode until the owner approves live keys.");
  process.exit(1);
}
if (!/^(sk|rk)_test_/.test(key)) {
  console.error("Set STRIPE_SECRET_KEY to a Stripe test key (sk_test_...).");
  process.exit(1);
}
const site = (process.env.LESSUSAGE_SITE_URL ?? "").replace(/\/+$/, "");
// Behind an HTTPS proxy (some development machines), Node's own HTTP client doesn't use it;
// fetch does when NODE_USE_ENV_PROXY=1, so use Stripe's fetch client there.
const viaProxy = Boolean(process.env.HTTPS_PROXY || process.env.https_proxy);
const stripe = new Stripe(key, { maxNetworkRetries: 2, ...(viaProxy ? { httpClient: Stripe.createFetchHttpClient() } : {}) });

const PLANS = [
  { lookup: "lessusage_hosted_monthly", name: "Less Usage Hosted", cents: 300, description: "Token savings for your coding agent. AI usage is paid from prepaid credit, or free with your own AI key." },
];

async function ensurePrice(plan) {
  const { data } = await stripe.prices.list({ lookup_keys: [plan.lookup], limit: 1, expand: ["data.product"] });
  const existing = data[0];
  // The price set on the admin area wins: any active monthly USD price is kept.
  if (existing && existing.active && existing.currency === "usd" && existing.recurring?.interval === "month") {
    console.log(`  ok       ${plan.name}: ${existing.id} ($${((existing.unit_amount ?? 0) / 100).toFixed(2)}/month, set on the admin area)`);
    return existing.id;
  }
  const productId = typeof existing?.product === "object" ? existing.product.id : undefined;
  const product = productId
    ? await stripe.products.retrieve(productId)
    : await stripe.products.create({ name: plan.name, description: plan.description, metadata: { lessusage: plan.lookup } });
  const price = await stripe.prices.create({
    product: product.id,
    currency: "usd",
    unit_amount: plan.cents,
    recurring: { interval: "month" },
    lookup_key: plan.lookup,
    transfer_lookup_key: true, // moves the key from an older, different price
  });
  console.log(`  created  ${plan.name}: ${price.id} ($${(plan.cents / 100).toFixed(2)}/month)`);
  return price.id;
}

async function ensurePortal() {
  const settings = {
    business_profile: { headline: "Less Usage: your plan, card and invoices" },
    features: {
      invoice_history: { enabled: true },
      payment_method_update: { enabled: true },
      customer_update: { enabled: true, allowed_updates: ["email", "address"] },
      subscription_cancel: { enabled: true, mode: "at_period_end", proration_behavior: "none" },
      subscription_update: { enabled: false },
    },
    ...(site ? { default_return_url: `${site}/app/billing.html` } : {}),
    metadata: { lessusage: "1" },
  };
  const { data } = await stripe.billingPortal.configurations.list({ limit: 100 });
  const ours = data.find((c) => c.metadata?.lessusage === "1");
  if (ours) {
    await stripe.billingPortal.configurations.update(ours.id, settings);
    console.log(`  updated  Customer Portal: ${ours.id}${ours.is_default ? " (default)" : ""}`);
    return;
  }
  const created = await stripe.billingPortal.configurations.create(settings);
  console.log(`  created  Customer Portal: ${created.id}${created.is_default ? " (default)" : ""}`);
}

const WEBHOOK_EVENTS = [
  "checkout.session.completed",
  "checkout.session.async_payment_succeeded",
  "customer.subscription.created",
  "customer.subscription.updated",
  "customer.subscription.deleted",
  "invoice.paid",
  "invoice.payment_failed",
];

/** Checks only; the endpoint (and its secret) is made in the Dashboard. Returns whether it's right. */
async function checkWebhook() {
  if (!site) return true;
  const url = `${site}/api/stripe/webhook`;
  const { data } = await stripe.webhookEndpoints.list({ limit: 100 });
  const mine = data.filter((w) => w.url === url && w.status === "enabled");
  if (mine.length === 0) {
    console.log(`  missing  webhook endpoint for ${url}`);
    return false;
  }
  let ok = true;
  for (const w of mine) {
    const dest = await stripe.v2.core.eventDestinations.retrieve(w.id);
    const fromSelf = (dest.events_from ?? ["@self"]).includes("@self");
    const missing = WEBHOOK_EVENTS.filter((e) => !w.enabled_events.includes(e) && !w.enabled_events.includes("*"));
    if (fromSelf && missing.length === 0) {
      console.log(`  ok       webhook ${w.id}: your account's events, all ${WEBHOOK_EVENTS.length} needed`);
      continue;
    }
    ok = false;
    if (!fromSelf) console.log(`  WRONG    webhook ${w.id} listens to connected accounts only, so it never sees Less Usage's own payments. Make a new one for "Your account".`);
    if (missing.length) console.log(`  WRONG    webhook ${w.id} is missing: ${missing.join(", ")}`);
  }
  return ok;
}

try {
  console.log("Stripe setup (test mode):");
  for (const plan of PLANS) await ensurePrice(plan);
  await ensurePortal();
  const webhookOk = await checkWebhook();
  console.log(
    webhookOk
      ? "Done. Remaining Dashboard step (test mode): turn on trial-ending reminder emails; see the top of this script."
      : "Done, except the webhook (above). Remaining Dashboard steps (test mode): fix the webhook endpoint and turn on trial-ending reminder emails; see the top of this script.",
  );
} catch (err) {
  // Stripe's error message names the parameter at fault, not a secret.
  console.error(`Stripe setup failed: ${err?.message ?? err}`);
  process.exitCode = 1;
}
