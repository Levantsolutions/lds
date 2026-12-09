# Less Usage: handoff

Up to date as of **9 December 2026**. This is the one page to read first. The longer documents are listed at
the end.

## In one minute

**What it is.** Less Usage makes AI coding apps (Claude Code, Claude desktop, VS Code, Cursor, Windsurf, Codex,
Gemini CLI and others) use far fewer tokens:
- when the app needs to read a big file, a cheaper AI model reads it instead and sends back only a short
  answer with line numbers;
- in our benchmark, the app's chat held **96% fewer tokens** (357,444 → 12,574 over 21 real tasks; 21 of 21
  answers correct).

**Privacy.** Nothing a customer sends or receives is ever written to a log, file or database. Only sizes, times,
models and costs are kept.

**Where it runs:**
- website, console, control panel and relay: Netlify, `https://lessusage.netlify.app`;
- code: GitHub `levantsolutions/lds`, branch `claude/upbeat-faraday-udaty6`. Every push deploys.

**Money right now:**
- **Less Usage itself is free.** The "Charge for plans" switch on the control panel is **off**.
- **AI work through Less Usage is at cost:** customers pay from prepaid credit exactly the AI provider's price,
  nothing added (margin 0%, decision 17). The margin can be raised later on **AI usage pricing**; nothing else
  changes.
- With their own AI key (Anthropic, OpenAI or Google) it costs nothing at all: their provider bills them directly.
- Payments run in **Stripe test mode**. No real money moves.

## The customer journey

The public **Getting started** guide (`/getting-started/`) shows these steps with pictures.

1. **Website:** the customer clicks **Continue with Google**, or types an email, on the home page. No card is
   needed.
2. **Their account (Overview):** a three-step checklist welcomes them:
   1. **Add Less Usage to your AI app.** One click downloads the Claude desktop add-on or the editor extension.
      The third choice is a one-line command for Claude Code in a terminal.
   2. **Choose how to pay for the AI work.** **Add credit** (from $5), or **Use my own AI key (free)**.
   3. **Ask your AI.** For example: "Use Less Usage to explain how sign-in works in my project."
3. **Their app:** after installing, a browser page asks **Allow?** One click, and the app gets its own key.
   Nothing to copy.
4. **Their account:** Overview and Usage then show tokens and money saved, request by request.

Turning it off: **Connected apps** switches any app off at once. Removing the extension takes Less Usage out of
the other apps it had set up.

### Pages

**Public:**
- `/` (home: sign-up, how it works, set up in three steps, apps, price, measured savings)
- `/getting-started/` (step-by-step guide with screenshots)
- `/questions/` (questions and answers, grouped by topic)
- `/terms/` (Terms of use: the "where your files go" diagram at `#files`, then the full terms). The old
  `/privacy` and `/privacy.html` addresses redirect to `/terms/#files`.
- `/p/<address>` (pages written in the control panel)
- `/checkout/`

**Console:** `/app/`:
- Overview, Usage, AI model;
- Get Less Usage, Connected apps, Use in Claude.ai (only when that switch is on);
- Prepaid credit, Billing, Your own AI key;
- Settings, Help & support.

**Control panel:** `/admin/`. See the next section.

**Downloads** (rebuilt on every deploy):
- `/downloads/less-usage.mcpb` (Claude desktop);
- `/downloads/less-usage.vsix` (VS Code, Cursor, Windsurf, and the other apps on the same computer);
- `/install.sh` with `/downloads/lessusage-cli.tar.gz` (Claude Code in a terminal).

## Running it: the control panel

**Getting in:**
- Press **Shift+A** on any public page. It opens the owner's sign-in page; use the username and password set in
  Netlify (`LESSUSAGE_OWNER_USERNAME`, `LESSUSAGE_OWNER_PASSWORD`).
- After 10 wrong tries, it locks for 15 minutes. A session lasts 12 hours.
- Staff you invite sign in the usual way, with two-step sign-in.

| Page | What it's for |
| --- | --- |
| Dashboard | Today at a glance: sign-ups, requests, money in, open support requests. |
| Customers | Find anyone. Their usage, payments, keys and notes. Suspend, switch off a key, add or remove credit, refund one payment as an exception. |
| Support | Customers' help requests. Reply there; the customer sees it on their Help page. |
| Payments & finance | Money in, AI cost, margin, refunds. |
| **Plans** | **The "Charge for plans" switch (off = free), and your plans: create, price, trial, what's included, order, offered or not.** |
| AI usage pricing | The margin on AI work (0% now: at cost), smallest and largest top-up ($5 / $500), and a free-AI-usage promotion (off). |
| Features | On/off switches. Today: the Claude.ai connector (off). |
| Reports | Sign-ups, activity, plans and models over any period, with a usage download (CSV). |
| Safety | Accounts with unusual use. |
| Audit log | Every staff action: who, what, when, from and to. |
| Website pages | Pages like Terms and Privacy: edit a draft, publish, bring back an older version. |
| Home text & banner | The home page's headline and sign-up box wording, footer text, and an announcement strip. |
| Visitors | Page views without cookies: pages, referrers, countries, screen sizes. |
| Team & roles | Invite staff and choose what each can see and do. |

### Plans and the charging switch

**Switch off (now):** Less Usage is free for everyone:
- no plan, no trial, no card;
- customers pay only for AI work through Less Usage;
- with their own AI key, nothing.

**Switch on:** customers need a plan to use Less Usage's AI:
- new sign-ups start the first offered plan's free trial;
- everyone else picks a plan on their Billing page;
- the website, Billing page and checkout change their wording by themselves, and the home page lists your
  offered plans.

**Editing plans:**
- Each plan has a name, a short description, a monthly price, a free-trial length and up to 8 "what's
  included" lines.
- **Save plans** sends each price to Stripe. If Stripe refuses, nothing is saved.
- A new price applies to new subscriptions only.
- A plan with customers can't be deleted: untick "Offered to customers" instead.

**Timing:** changes show everywhere within about two minutes, and are recorded in the Audit log.

**Already in Stripe:** switching to free doesn't cancel subscriptions already in Stripe (all test mode). The
accounts that started a trial before the switch keep that subscription in Stripe. Cancel them in Stripe if you
want them gone. Do not touch `sub_1Uj75t6A0JWOLodF4jPGKo16`.

## How it's built

```
AI app on the customer's computer ──(encrypted)──► Netlify Functions (relay) ──► AI provider
  (add-on, extension or terminal plugin)            in memory, 25 s at most       (Anthropic now;
                                                    keeps only metadata            OpenAI, Google ready)
Website, console, control panel ──► Netlify Functions (API) ──► Neon Postgres (metadata only)
                                                            ├─► Auth0 (sign-in, free tier, default domain)
                                                            ├─► Stripe (test mode)
                                                            └─► EmailJS (staff invites, support replies)
```

**With their own AI key,** the customer's app talks to their AI provider directly. Less Usage only checks once a
day that the account is active (a signed 7-day licence).

| Folder | What's in it |
| --- | --- |
| `packages/core` | Everything on the server: relay, accounts, wallet, billing, plans, admin, site API. |
| `packages/providers`, `packages/prompts` | The Anthropic, OpenAI and Google adapters and model list; the prompts. |
| `netlify/functions` | One small file per web address, each calling `packages/core`. |
| `db/migrations` | Database changes `0001`–`0019`, applied automatically before every deploy. |
| `site` | Website, console and control panel (plain HTML + TypeScript, built by `scripts/build-site.mjs`). |
| `client` | The Claude desktop add-on, the editor extension, the terminal plugin and the shared Node program. |
| `bench` | The savings benchmark and its published results (`bench/results/latest.json`, used on the home page). |
| `tests` | 402 automated tests, plus 69 for the terminal plugin. |

**Settings stored in the database** (changed on the control panel, never in code), in the `app_settings` table:
- `pricing`: margin, top-ups, promotion, and a copy of the first plan's price and trial;
- `plans`: the switch and the plans;
- `features`: the on/off switches.

### Rules every change must keep

- **No content is ever stored.** The relay never writes request or response content to any log, file or
  database, at any level. Only user, time, provider, model, sizes and cost are kept. A test reads the relay's
  log output during a real request and fails if any piece of the content appears.
- **No secrets in anything sent to a browser or customer's computer.** The build scans every file it ships, and
  CI runs gitleaks.
- **Security headers and CSP on every page.** Every page allows scripts only from this site, and Stripe only on
  checkout.
- **Rate limiting.** Each key gets 30 requests a minute, with bursts of 10.
- **Dependency checks.** `npm audit` must report 0 findings. CI fails otherwise.
- **No live Stripe keys without the owner's explicit go-ahead, every time.**
- **No new paid service without asking first.** That includes moving off Netlify Functions, a paid Auth0
  plan, or anything that would outgrow Neon's free tier.

## Settings in Netlify

All in **Netlify → the site → Site configuration → Environment variables**. A change takes effect after the next
deploy. What each one is, and what to do if one leaks, is in `docs/RUNBOOK.md`.

| Setting | Status |
| --- | --- |
| `LESSUSAGE_DATABASE_URL`, `LESSUSAGE_KEY_PEPPER`, `LESSUSAGE_SESSION_SECRET` | Set. |
| `LESSUSAGE_AUTH0_DOMAIN`, `LESSUSAGE_AUTH0_CLIENT_ID`, `LESSUSAGE_AUTH0_CLIENT_SECRET` | Set. |
| `ANTHROPIC_API_KEY` | Set. |
| `STRIPE_SECRET_KEY`, `STRIPE_PUBLISHABLE_KEY`, `STRIPE_WEBHOOK_SECRET` | Set, **test mode**. |
| `LESSUSAGE_OWNER_EMAILS` | Set. |
| `LESSUSAGE_OWNER_USERNAME`, `LESSUSAGE_OWNER_PASSWORD` | Owner sets these (password 12+ characters). Without them, the owner uses the usual sign-in with two-step. |
| `OPENAI_API_KEY`, `GEMINI_API_KEY` | **Not set yet.** Until they are, OpenAI and Google show "coming soon". |
| `GITHUB_APP_CLIENT_ID`, `GITHUB_APP_CLIENT_SECRET`, `GITHUB_APP_PRIVATE_KEY`, `GITHUB_APP_SLUG` | **Not set yet.** Needed for the Claude.ai connector. |
| `EMAILJS_PUBLIC_KEY`, `EMAILJS_PRIVATE_KEY`, `EMAILJS_SERVICE_ID`, `EMAILJS_TEMPLATE_ID` | Owner to confirm. Without them, emails aren't sent; replies still show on the customer's Help page. |
| `LESSUSAGE_RATE_PER_MINUTE`, `LESSUSAGE_RATE_BURST`, `LESSUSAGE_OWNER_PATH`, `LESSUSAGE_ADMIN_REQUIRE_MFA` | Optional. Leave unset for the defaults. |

## Working on it

1. **Terminal:** `npm ci` installs everything.
2. **Terminal:** `node scripts/dev-stack.mjs` runs the whole site at `http://localhost:8888`. It needs a local
   Postgres; sign-in is stood in for, so no outside accounts are needed.
3. **Terminal:** `npm run check` runs the audit, typecheck, all tests and the shell lint, the same as CI.
4. **Terminal:** `npm run build` builds everything into `dist/`, with the secret scan.
5. **GitHub:** push to `claude/upbeat-faraday-udaty6`. Netlify applies database changes and deploys by itself.
   Each deploy uses some of the Netlify allowance, so batch changes into one push.

## What's still open, and who acts

| # | What | Why it waits | Who | How |
| --- | --- | --- | --- | --- |
| 1 | Owner sign-in username and password | They're secrets, so only the owner sets them | Owner | **Netlify:** add `LESSUSAGE_OWNER_USERNAME` and `LESSUSAGE_OWNER_PASSWORD`, then redeploy |
| 2 | OpenAI and Google models | Need the owner's API accounts (with spending limits) | Owner, then Claude tests live | **Netlify:** add `OPENAI_API_KEY` and `GEMINI_API_KEY`, redeploy. Claude then runs a real request with each |
| 3 | Claude.ai connector (ask about GitHub repos in a normal chat) | Needs a GitHub App in the owner's account | Owner, then Claude | **GitHub:** register the GitHub App (`docs/PLAN.md` §13 lists what it needs) → **Netlify:** add the four `GITHUB_APP_*` settings → **Control panel:** Features → switch on. The Features page lists anything still missing |
| 4 | Home page "whole journey" section with real screenshots | The Claude app screens must be real, taken on the owner's computer (never imitated) | Owner attaches a computer; Claude takes them | **Claude app:** connect your computer to this session. The section (`site/_partials/journey.html`) is ready and goes on the page once every screenshot exists |
| 5 | Terms of use (`/terms/`) | Live, but not yet reviewed by a lawyer. Four places are marked *to be confirmed* (shown highlighted on the page): the company's legal name and address, the age of majority, what happens to unused credit when an account closes, and the governing law and courts | Owner and a lawyer | **GitHub:** edit `site/terms/index.html` (or ask Claude). The older Terms / Privacy Policy / Acceptable Use drafts in **Control panel → Website pages** are superseded by `/terms/`; leave them unpublished |
| 6 | Real payments (live Stripe) | Owner's rule: never without an explicit go-ahead | Owner decides | Ask Claude when ready; nothing is switched without that |
| 7 | Emails | EmailJS keys | Owner | **Netlify:** add the four `EMAILJS_*` settings |
| 8 | Store listings (VS Code Marketplace, Open VSX) | Accounts in the owner's name | Owner | Steps in `docs/STORE-LISTINGS.md`. Customers can already download everything without a store |
| 9 | Checks on real installs | Can't be done from the build machine | Owner, or Claude with an attached computer | Extension in real VS Code, Cursor and Windsurf; Claude desktop add-on on Mac and Windows |
| 10 | Old test subscriptions in Stripe | Accounts that started a trial before Less Usage went free | Owner decides | **Stripe (test mode):** cancel them if wanted. Never touch `sub_1Uj75t6A0JWOLodF4jPGKo16` |
| 11 | Domain `lessusage.com` | Later | Owner | Registrar, then Netlify and Auth0 settings |

**Decided, not open:**
- no paid code-signing for now, so Claude desktop shows "not from a verified developer";
- Auth0 stays on its default domain (free tier);
- no zero-data-retention agreement with Anthropic yet, and the FAQ and Terms describe Anthropic's standard
  retention.

### Limits to watch (to stay free)

- **Neon free tier.** Watch storage and compute in Neon's dashboard. Only metadata is stored, so growth is slow.
  Tell the owner before it gets close.
- **Netlify.** Function time and deploy minutes. Every page shows `usage_exceeded` if an allowance runs out
  (`docs/RUNBOOK.md` → Quick checks).
- **Netlify Functions time limit.** Each relay request has about 25 seconds. If customers' requests start
  timing out, report it. Don't move to another host without asking.
- **Auth0 free tier.** It has a monthly active-user limit; check it in Auth0's dashboard as sign-ups grow.

## Other documents

| Document | What's in it |
| --- | --- |
| `docs/PLAN.md` | Every decision with its date, and how each part works in detail (7b: plans and the switch). |
| `docs/RUNBOOK.md` | Settings, rotating secrets, incidents, backups. |
| `docs/STORE-LISTINGS.md` | Listing the editor extension in the stores; what Claude's directory accepts. |
| `docs/PHASE0-PROOF.md` | The first end-to-end proof with real numbers. |
| `docs/research/` | How each AI app is set up, checked against its docs. |
