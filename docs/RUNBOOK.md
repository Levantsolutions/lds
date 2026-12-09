# Less Usage runbook

What to do when something goes wrong, and how to change the settings that matter. Every setting below lives
in **Netlify → the site → Site configuration → Environment variables**. A change there takes effect after the
next deploy (**Deploys → Trigger deploy → Deploy site**).

## Quick checks

| Check | How | Healthy answer |
| --- | --- | --- |
| Is the relay up? | Open `https://lessusage.netlify.app/v1/health` | `{"ok":true,...}` |
| Is the website up? | Open `https://lessusage.netlify.app/` | The home page |
| Is the database reachable? | Sign in to the console | The Overview loads |
| Did the last deploy work? | Netlify → Deploys | The newest deploy says **Published** |
| What did staff do? | Control panel → Audit log | Every staff action, with who and when |

If every page shows `{"error":"usage_exceeded"}`, Netlify has paused the site because the account ran out of an
allowance. Open **Netlify → your team → Usage & billing**. It shows which allowance ran out and how to restore it.
That costs money, so it's the owner's decision.

## Settings

| Setting | What it is | If it leaks or must change |
| --- | --- | --- |
| `LESSUSAGE_DATABASE_URL` | The Neon database address and password | Reset the password in Neon (Roles), paste the new address, redeploy. |
| `LESSUSAGE_KEY_PEPPER` | Secret mixed into every stored access key, sign-in code and the owner sign-in check | See "Changing the pepper" below. Never change it casually. |
| `LESSUSAGE_SESSION_SECRET` | Signs sign-in cookies (and self-host licences unless `LESSUSAGE_LICENSE_SECRET` is set) | Make a new one (`openssl rand -hex 32`), redeploy. Everyone is signed out once. |
| `LESSUSAGE_LICENSE_SECRET` | Signs self-host licences | Changing it makes existing licences invalid; customers download new ones from Self-host. |
| `LESSUSAGE_AUTH0_DOMAIN`, `LESSUSAGE_AUTH0_CLIENT_ID`, `LESSUSAGE_AUTH0_CLIENT_SECRET` | Sign-in with Auth0 | Rotate the client secret in Auth0 → Applications, paste it, redeploy. |
| `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY` | The AI providers | Make a new key at the provider, paste it, redeploy, then delete the old key at the provider. |
| `STRIPE_SECRET_KEY`, `STRIPE_PUBLISHABLE_KEY`, `STRIPE_WEBHOOK_SECRET` | Payments (test mode until the owner says otherwise) | Roll the key in Stripe → Developers → API keys; for the webhook secret, roll it on the webhook's page. |
| `GITHUB_APP_CLIENT_ID`, `GITHUB_APP_CLIENT_SECRET`, `GITHUB_APP_PRIVATE_KEY`, `GITHUB_APP_SLUG` | The GitHub connector | Make a new private key or client secret on the GitHub App's settings page, paste it, redeploy, delete the old one there. |
| `EMAILJS_PUBLIC_KEY`, `EMAILJS_PRIVATE_KEY`, `EMAILJS_SERVICE_ID`, `EMAILJS_TEMPLATE_ID` | Emails (invites, support replies) | Regenerate in EmailJS → Account → Security. |
| `LESSUSAGE_OWNER_EMAILS` | Who the owner is (verified sign-in address) | Edit and redeploy. |
| `LESSUSAGE_OWNER_USERNAME`, `LESSUSAGE_OWNER_PASSWORD` | The owner's hidden sign-in page (Shift+A) | Change them and redeploy; that is the password reset. Remove both to go back to the usual sign-in for the owner. |
| `LESSUSAGE_ADMIN_REQUIRE_MFA` | Two-step sign-in for staff | Leave unset (on). `0` switches it off, for testing only. |

## Free, or charging for plans

**Control panel → Plans → "Charge for plans".**
- **Off (now):** Less Usage is free; customers pay only for AI work through Less Usage, from prepaid credit.
- **On:** customers need a plan.

The switch asks you to confirm, is recorded in the Audit log, and shows on the website within about two
minutes. Plans and prices are edited on the same page; the margin and top-ups are on **AI usage pricing**.

## Changing the pepper

Every customer access key and every connected app's key is stored as a hash made with the pepper. A new pepper
makes all of them stop working, so every customer has to connect their apps again. Do it only if the pepper has
leaked.

1. **Terminal:** `openssl rand -hex 32` gives a new value.
2. **Netlify:** replace `LESSUSAGE_KEY_PEPPER` with it and redeploy.
3. **Control panel:** post a banner (**Home text & banner**) telling customers to click **Connect** again in
   their app.

## Incidents

**A customer's key or app was misused.** Control panel → **Customers** → the customer → switch off the access
key, or suspend the account. It stops working at once. The audit log records it.

**Someone is abusing the service.** Control panel → **Safety** lists accounts with unusual use. Suspend from the
customer's page.
The relay also limits each key per minute (`LESSUSAGE_RATE_PER_MINUTE`, `LESSUSAGE_RATE_BURST`).

**An AI provider is down.** Requests answer "provider busy" and nothing is charged (the hold on the customer's
credit is released). Customers' coding tools fall back to reading the file themselves. Nothing to do but wait,
or switch the default model on the AI model settings.

**A secret was committed by mistake.** Rotate it first (table above), then remove it from the repository. CI's
secret scan and the build's scan stop most of these before they ship.

**Lost access to the control panel.** Change `LESSUSAGE_OWNER_PASSWORD` in Netlify and redeploy. If the owner
sign-in page itself is the problem, remove `LESSUSAGE_OWNER_USERNAME` and `LESSUSAGE_OWNER_PASSWORD`: the
owner's usual sign-in (with two-step) opens the control panel again.

## Backups

Neon keeps a history of the database (point-in-time restore, within the free tier's window). To go back:
**Neon → the project → Branches → Restore**, pick the time, restore to a new branch first, check it, then point
`LESSUSAGE_DATABASE_URL` at it or restore over the main branch.

## What is never stored

The content of requests and answers is never written to a log, file or database, at any level. Only metadata is
kept: who, when, provider, model, sizes and cost. An automated test checks the relay's logs during a real request
for any piece of the content. If anyone asks for a customer's prompts or files, there is nothing to hand over.
