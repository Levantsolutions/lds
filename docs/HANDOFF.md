# Less Usage: handoff

Up to date as of **10 December 2026**. Read this page first. It covers:
- how to carry on from a new Claude account;
- the owner's standing rules;
- what Less Usage is and what has been built;
- the history, and the decisions behind it;
- what is in progress, what is planned, and what waits on the owner.

Other documents: `docs/adr/` (one file per decision), `docs/SOP.md` (how to run it day to day),
`docs/TRAINING.md` (training for staff and new developers), `docs/RUNBOOK.md` (settings and incidents),
`docs/PLAN.md` (the original plan with every decision and build note).

---

## 1. Carrying on from a new Claude account

Everything lives in the GitHub repository and in the owner's own accounts (Netlify, Neon, Auth0, Stripe). Nothing
important is kept in Claude itself. To carry on in a new Claude account:

1. **GitHub:** in the new Claude account, connect GitHub (claude.ai → Settings → Connectors) and make sure the
   Claude GitHub App is installed on the `Levantsolutions` organisation with access to **`levantsolutions/lds`**.
2. **Claude Code on the web:** create a cloud environment for `Levantsolutions/lds` with:
   - **Network: limited**, with package managers allowed and these hosts: `api.anthropic.com`,
     `docs.netlify.com`, `code.visualstudio.com`, `cursor.com`, `docs.windsurf.com`, `developers.openai.com`,
     `platform.openai.com`, `ai.google.dev`, `geminicli.com`, `docs.grok.com`, `docs.devin.ai`,
     `learn.chatgpt.com`, `aistudio.google.com`, `docs.github.com`, `docs.cline.bot`, `kiro.dev`,
     `antigravity.google`. Only `api.anthropic.com` is needed for building; the others are for checking apps' docs.
   - **Setup script:**
     ```bash
     #!/bin/bash
     if [ -d lds ]; then (cd lds && npm ci --no-audit --no-fund); fi
     command -v shellcheck >/dev/null || pip install -q shellcheck-py==0.11.0.1
     ```
   - **Secrets.** Add each one through the environment's secure settings, never in chat:
     - `LESSUSAGE_ANTHROPIC_API_KEY` as an environment variable, used only by the real-provider leak test and
       the benchmark;
     - optionally, a Stripe **test-mode** key for `api.stripe.com`, and a Less Usage test access key for
       `lessusage.netlify.app`, as network secrets.
3. **First message to the new Claude:** *"Read docs/HANDOFF.md, docs/adr/README.md and docs/SOP.md in
   levantsolutions/lds, then carry on from section 7 of the handoff. Work on branch
   claude/upbeat-faraday-udaty6."*
4. **Branch.** The repository has **one branch, `claude/upbeat-faraday-udaty6`, and Netlify deploys the live site
   from it.** There is no `main` yet. Keep working on that branch, or ask Netlify (Site configuration → Build &
   deploy → Branches) to deploy from a new one before switching.
5. **Local check.** In the session, run `npm ci`, then `npm run check`. Everything should pass: 0 audit findings,
   typecheck, 403 tests, 69 terminal-plugin tests and shell lint.

### The owner's standing rules (keep every one)

These are the owner's own words where quoted. They apply to every change, forever, unless the owner says otherwise.

- **Repository:** *"You can use the Lds repo to save all the work. And don't ever access any other repo in this
  connected GitHub account."*
- **Live payments:** *"Do not add live Stripe keys at any point … without my explicit go-ahead — stop and ask
  first, every time."* Don't touch the test subscription `sub_1Uj75t6A0JWOLodF4jPGKo16`.
- **No content stored:** *"The relay must NEVER write request or response payload content to any log, file, or
  database, at any log level, under any circumstances. Only metadata may be persisted."* An automated test
  enforces it (ADR-0004).
- **Security:** *"no secrets in any client-shipped file, no sensitive logic running in the browser, HTTPS and
  security headers everywhere, rate limiting, dependency scanning."*
- **Cost:** *"no new paid subscriptions beyond what I already have (Netlify paid, Neon free tier, GitHub
  paid)."*
  - Auth0: free tier only, no custom domain.
  - Neon: stay within the free tier, and warn before anything would outgrow it.
  - If the relay outgrows Netlify Functions, report it. Don't move hosts.
  - No other paid tool, API or service without asking, even a cheap one.
- **Ask first** before any decision that affects cost, security or data retention.
- **Privacy of the owner:** never put the owner's email or personal details in code, commits or requests to outside
  services. Never ask the owner to paste secrets in chat; use Netlify's settings or the secure credential form.
- **No pull requests** unless the owner asks.
- **Screenshots:** of other products' screens (Claude, VS Code…) must be real, never imitated (ADR-0025).
- **Writing style for the owner:**
  - plain English, no jargon without a one-line explanation;
  - numbered steps, each starting with the platform in bold (for example **Netlify:** …);
  - customers are often non-technical.
- **Commits:** no model names or IDs in commits or code. Push once at the end of a piece of work, because every
  push deploys and uses some of the Netlify allowance.

---

## 2. In one minute

**What it is.** Less Usage makes AI coding apps (Claude Code, Claude desktop, VS Code, Cursor, Windsurf, Codex,
Gemini CLI, GitHub Copilot CLI, Cline, Kiro, Antigravity) use far fewer tokens:
- when the app needs to read a big file, a cheaper AI model reads it instead and sends back only a short answer
  with line numbers;
- in our benchmark, the app's chat held **96% fewer tokens** (357,444 → 12,574 over 21 real tasks, 21 of 21
  answers correct, typical answer in 3.5 s).

**Privacy.** Nothing a customer sends or receives is ever written to a log, file or database. Only sizes, times,
models and costs are kept.

**Where it runs:**
- website, console, control panel and relay: Netlify, `https://lessusage.netlify.app`;
- database: Neon Postgres (free tier, US East);
- sign-in: Auth0 (free tier);
- payments: Stripe (**test mode**);
- code: GitHub `levantsolutions/lds`, branch `claude/upbeat-faraday-udaty6`. Every push deploys.

**Money right now:**
- **Less Usage itself is free.** The "Charge for plans" switch is **off** (ADR-0022).
- **AI work through Less Usage is at cost:** customers pay from prepaid credit exactly the AI provider's price,
  with nothing added. The margin is 0% (ADR-0023). Raising it later is one setting on **AI usage pricing**.
- **With their own AI key** (Anthropic, OpenAI or Google), it costs nothing: their provider bills them directly.
- **Payments run in Stripe test mode.** No real money moves.

---

## 3. What has been built

### For customers

| Piece | Where | What it does |
| --- | --- | --- |
| Home page | `/` (`site/index.html`) | Sign-up (Google or email), how it works (3 pictures), set up in three steps with a tab for each way of working (**Desktop app**, **Command line**, **Browser**; partials `site/_partials/setup-*.html`), supported apps on one line, price (own key: Free; our AI: At cost), measured savings, link to questions. The Browser tab shows "coming soon" while the Claude.ai connector is switched off on **Features**, and its three steps once it's on (read from `/api/site` → `features`). |
| Getting started | `/getting-started/` | Step-by-step guide with real screenshots of our pages, one tab per app, copy button for the terminal line. |
| Questions and answers | `/questions/` | Grouped answers: Cost, Your files, Setting up, Using it, Turning it off. |
| Terms of use | `/terms/` | "Where your files go" diagram, then the full terms in 20 sections. `/privacy` and `/privacy.html` redirect here. |
| Not found, search engines | `/404.html`, `/robots.txt`, `/sitemap.xml` | A friendly 404 page; robots and sitemap are made at build time from the site address and list only the public pages. |
| Checkout | `/checkout/` | No-refunds notice first, then Stripe's embedded form, for top-ups (and plans, if switched on). |
| Console | `/app/` | Overview (welcome checklist, first saving, tiles, chart), Usage, AI model (provider/model/effort), Get Less Usage (downloads), Connected apps, Prepaid credit, Billing, Your own AI key, Settings, Help & support, and the Claude.ai connector page when switched on. |
| Allow page | `/app/connect.html` | The one-click step that gives an app its own key. It can also turn on other apps found on the same computer. |
| Claude desktop add-on | `/downloads/less-usage.mcpb` (`client/claude-desktop`) | Tools: ask about files, write file, list files, read lines, status. It reads only the folders chosen at install and never secret files. |
| Editor extension | `/downloads/less-usage.vsix` (`client/vscode`) | For VS Code, Cursor and Windsurf. It also sets up Claude Code, Codex, Gemini CLI, Copilot CLI, Cline, Kiro and Antigravity where found, and removes itself cleanly. |
| Terminal install | `/install.sh` + `/downloads/lessusage-cli.tar.gz` (`client/plugin`, `client/node`) | Claude Code plugin with the read hook and skills, plus `bulk-read` and `code-write` commands. |
| Claude.ai GitHub connector | `/mcp` (built, **switched off**) | Lets Claude chat on the web read a customer's GitHub repositories through Less Usage. |

### On the server

| Piece | Where | What it does |
| --- | --- | --- |
| Relay | `POST /v1/delegate` (`packages/core/src/delegate.ts`) | Checks the key, rate limit (30 a minute, bursts of 10), account and credit; takes a hold; calls the provider; splits big reads; settles the cost; stores metadata only. |
| Providers | `packages/providers/` | Anthropic, OpenAI and Google adapters; the model catalog; price table with "as of" date. |
| Prompts | `packages/prompts/` | The one source of the bulk-read, code-write and self-check instructions. |
| Accounts and sign-in | `packages/core/src/auth*`, `sessions.ts` | Auth0 sign-in done by the server; HttpOnly session cookie. |
| Billing | `packages/core/src/billing*`, `stripe*` | Stripe Checkout, webhooks, prepaid credit with holds and a ledger, case-by-case refunds. |
| Own-key licence | `/api/license` | Signed 7-day licence, renewed daily. |
| Site API | `/api/site` | Prices, plans, switches and editable text for the public pages. |
| Control panel | `/admin/` (`packages/core/src/admin/`) | See section 4. |
| Analytics | `/api/collect`, nightly `site-rollup` | Cookie-free page-view counts. |
| Database | `db/migrations/0001`–`0019` | Metadata only, applied automatically on every deploy. |

### Quality and safety nets

- **Tests:**
  - 403 automated tests (`npx vitest run`) and 69 terminal-plugin tests (`npm run test:client`);
  - a zero-retention leak test that scans logs and every table during a real request;
  - a schema guard that stops any table holding content;
  - live-key guards for Stripe.
- **CI** (`.github/workflows/`): dependency audit (0 findings allowed), typecheck, all tests, shell lint, build
  with a no-secrets scan of every shipped file, and gitleaks over the git history.
- **Security headers and a strict CSP** on every path (`netlify.toml`).
- **Proof and benchmark:**
  - `docs/PHASE0-PROOF.md`: real end-to-end runs, with costs and timings;
  - `bench/RESULTS.md`: the 21-task savings benchmark that feeds the home page's numbers.

---

## 4. The control panel (for running the business)

**Getting in:**
- **Owner:** press **Shift+A** on any public page and use the username and password set in Netlify
  (`LESSUSAGE_OWNER_USERNAME`, `LESSUSAGE_OWNER_PASSWORD`). Ten wrong tries lock it for 15 minutes; a session lasts
  12 hours.
- **Staff:** sign in the usual way, with two-step sign-in.

| Page | What it's for |
| --- | --- |
| Dashboard | Today at a glance: sign-ups, requests, money in, open support requests. |
| Customers | Find anyone. See their usage, payments, keys and notes. Suspend them, switch off a key, add or remove credit, or refund one payment as an exception. |
| Support | Customers' help requests. Reply here; the customer sees it on their Help page (and by email, once EmailJS is set). |
| Payments & finance | Money in, AI cost, margin, refunds. |
| Plans | The "Charge for plans" switch (**off** = free) and the plans themselves. |
| AI usage pricing | Margin on AI work (**0%, at cost**), smallest and largest top-up ($5 / $500), free-AI-usage promotion (off). |
| Features | On/off switches. Today: the Claude.ai GitHub connector (off). |
| Reports | Sign-ups, activity, plans and models over any period; CSV download. |
| Safety | Accounts with unusual use; blocked addresses. |
| Audit log | Every staff action: who, what, when, from and to. |
| Website pages | Pages at `/p/<address>`: draft, publish, versions. (The old legal drafts here are superseded by `/terms/`.) |
| Home text & banner | Editable headline and sign-up wording, footer text, announcement strip. |
| Visitors | Page views without cookies. |
| Team & roles | Invite staff; build roles from 26 permissions. |

Step-by-step procedures for each task are in `docs/SOP.md`.

---

## 5. History

| Date | What happened |
| --- | --- |
| 2026-12-03 | **Plan approved** (`docs/PLAN.md`) from the build prompt, the architecture document and the brand kit. **Phase 0:** relay, client scripts, Claude Code plugin, tests, and the first real proof run. |
| 2026-12-04 | **Phase 0 fixes from real data:** large reads are split into parts, the block message is clearer, calls cut off are metered, and the deadline is 25 s. Split-read accuracy was fixed (medium effort for parts), and files over 256 KB are let through to Claude Code's own refusal. Second proof run. |
| 2026-12-04 | **Phase 1:** database and migrations, per-user keys, wallet with holds, Auth0 sign-in, Stripe test-mode billing with the no-refunds notice, console pages and dashboard, cancellation gating tested end to end, brand mark chosen (concept A, "funnel gate"). |
| 2026-12-05 | **Change of direction** after the owner's first install failed: zero-typing connect and any AI provider. Built: AI model page (provider, model and effort), OpenAI and Google adapters, one-click Allow page, Claude desktop add-on, editor extension, own packager (0 audit findings). |
| 2026-12-05 | **Control panel and control plane:** staff roles, customers, support, payments, reports, website editor, analytics, EmailJS emails, case-by-case refunds. **Phase 2:** self-host / own-key licence. Smoother first run. Pricing set on the control panel. **Phase 3:** storefront, savings benchmark (96% fewer tokens), legal drafts. |
| 2026-12-06 | **Phase 4:** GitHub Copilot CLI, Cline, Kiro, Antigravity. One-line terminal install with nothing to paste. **Phase 5:** Claude.ai GitHub connector behind an owner switch. Home page diagram. Hidden owner sign-in (Shift+A), simplified to username and password. Started the "whole journey" section (waits for real app screenshots). |
| 2026-12-09 | Downloads for every customer (Claude's directory closed to add-ons); store-listing pack; runbook. **Less Usage made free**, with a plans switch and Plans editor; **Getting started** guide; new "How it works" pictures; journey reviewed for ease. |
| 2026-12-09 | **At cost** (0% margin); lighter home page with "Set up in three steps" illustrations; **Questions** page; **Terms of use** page with the new "Where your files go" diagram, replacing the privacy page. |
| 2026-12-10 | This handoff, the ADRs, the SOP and the training material. Then: the built-in fallback margin set to 0% (matching ADR-0023); `robots.txt`, `sitemap.xml` and a friendly 404 page; an accessibility pass (axe-core, WCAG 2.2 AA) over every public, console and control-panel page in light and dark mode, which fixed dark-mode text on orange link buttons and made wide scrolling tables reachable by keyboard. |

The full commit list is in `git log`; each commit message says what changed and why.

---

## 6. Decisions

Every decision has a record in **`docs/adr/`** (index: `docs/adr/README.md`). The most important:

| ADR | Decision |
| --- | --- |
| 0001 | Everything on Netlify, TypeScript, no separate server |
| 0004 | The relay never stores content (owner rule, tested) |
| 0006 | Stripe test mode only; live needs the owner's go-ahead every time |
| 0007 | Prepaid credit with holds and a ledger |
| 0009 | Always fail open: never block someone's coding |
| 0011 | Split large reads into parts read at the same time |
| 0014 | Connecting an app is one click, nothing to copy |
| 0015 | Distribute as downloads we package ourselves |
| 0022 | Less Usage is free; paid plans wait behind a switch |
| 0023 | AI work at the provider's price, nothing added |
| 0026 | No new paid services without asking |
| 0027 | One static Terms of use page; needs a lawyer |

The owner's own numbered decisions (1–17), with dates and quotes, are at the top of `docs/PLAN.md`.

---

## 7. In progress

| What | State | What finishes it |
| --- | --- | --- |
| Home page "whole journey" section and app screenshots for the guide | Section built (`site/_partials/journey.html`), kept off the page. Our own pages' screenshots are done. | Real screenshots of Claude desktop, VS Code and the terminal, taken on the owner's computer (list below). Then add the section to the home page and the screenshots to `/getting-started/`. |
| OpenAI and Google models | Built and tested offline; show "coming soon" on the site. | The owner adds `OPENAI_API_KEY` and `GEMINI_API_KEY` in Netlify. Then run one real request with each and switch them on. |
| Terms of use | Live, but four items are marked *to be confirmed*. | A lawyer's review; the owner supplies the legal name and address, the age of majority, the unused-credit rule and the governing law. |

**Screenshots wanted** (light mode, window about 1400 px wide, a demo project, nothing private; file names as
given):
1. `claude-1-install.png`: Claude desktop's install screen after double-clicking `less-usage.mcpb`, before
   **Install**.
2. `claude-2-folders.png`: the folder chooser, with a demo folder picked.
3. `claude-3-chat.png`: a chat answer to "Use Less Usage to explain how sign-in works in this project.", with the
   Less Usage tool box expanded.
4. `vscode-1-vsix.png`: VS Code Extensions panel, "…" menu open on **Install from VSIX…**.
5. `vscode-2-connect.png`: the connect message after installing.
6. `vscode-3-status.png`: the status bar showing Less Usage on.
7. `terminal-1-install.png`: the finished one-line install.
8. `terminal-2-answer.png`: a Claude Code answer showing the Less Usage line.

How to capture them:
- **Mac:** Cmd+Shift+4, then Space, then click the window.
- **Windows:** Win+Shift+S, choose Window, then click the window.

---

## 8. Planned (not started)

In rough order. Items marked **owner** need the owner's accounts, money or decision first.

1. **Store listings** for the editor extension: VS Code Marketplace and Open VSX (**owner**: free publisher
   accounts; steps in `docs/STORE-LISTINGS.md`).
2. **Real-install checks** of the extension in VS Code, Cursor and Windsurf, and of the add-on on Mac and Windows
   (needs the owner's computer attached).
3. **Claude.ai GitHub connector go-live** (**owner**: register the GitHub App, add the four `GITHUB_APP_*`
   settings, switch it on under Features).
4. **Emails** through EmailJS (**owner**: add the four `EMAILJS_*` settings).
5. **Domain `lessusage.com`** (**owner**): registrar, then Netlify, Auth0 callback URLs and the extension's
   built-in site address.
6. **Real payments** (**owner's explicit go-ahead required**): live Stripe keys, live webhook, Stripe's Terms URL,
   then switch on `STRIPE_TERMS_CONSENT=1`.
7. **Making a profit later** (**owner decision**): raise the margin on **AI usage pricing**, and/or switch on
   **Charge for plans**. Both are settings, not code.
8. **Revisit later:** zero-data-retention agreement with Anthropic (ADR-0021), paid code-signing for the add-on
   (ADR-0015), Gemini CLI read-hook and Grok Build hook details once their docs settle.

---

## 9. Waiting on the owner

| # | What | How |
| --- | --- | --- |
| 1 | Owner sign-in username and password | **Netlify:** add `LESSUSAGE_OWNER_USERNAME` and `LESSUSAGE_OWNER_PASSWORD` (12+ characters), redeploy. |
| 2 | OpenAI and Google keys | **Netlify:** add `OPENAI_API_KEY` and `GEMINI_API_KEY` (with spending limits at each provider), redeploy. |
| 3 | App screenshots | Section 7, or attach the computer to a Claude session. |
| 4 | Terms review | A lawyer; the four *to be confirmed* items. |
| 5 | GitHub App for the connector | Steps in `docs/PLAN.md` §13 and on Control panel → Features. |
| 6 | EmailJS | **Netlify:** the four `EMAILJS_*` settings. |
| 7 | Store accounts | `docs/STORE-LISTINGS.md`. |
| 8 | Old test subscriptions | **Stripe (test mode):** cancel trials started before Less Usage went free, if wanted. Never touch `sub_1Uj75t6A0JWOLodF4jPGKo16`. |
| 9 | Live payments | Only with the owner's explicit go-ahead. |

**Decided, not open:**
- no paid code-signing for now;
- Auth0 stays on its default domain;
- no zero-data-retention agreement with Anthropic yet; the Questions and Terms pages describe the providers'
  own retention.

---

## 10. Settings in Netlify

All in **Netlify → the site → Site configuration → Environment variables**. A change takes effect after the next
deploy. What each one does, and what to do if one leaks, is in `docs/RUNBOOK.md`.

| Setting | Status |
| --- | --- |
| `LESSUSAGE_DATABASE_URL`, `LESSUSAGE_KEY_PEPPER`, `LESSUSAGE_SESSION_SECRET` | Set. |
| `LESSUSAGE_AUTH0_DOMAIN`, `LESSUSAGE_AUTH0_CLIENT_ID`, `LESSUSAGE_AUTH0_CLIENT_SECRET` | Set. |
| `ANTHROPIC_API_KEY` | Set. |
| `STRIPE_SECRET_KEY`, `STRIPE_PUBLISHABLE_KEY`, `STRIPE_WEBHOOK_SECRET` | Set, **test mode**. |
| `LESSUSAGE_OWNER_EMAILS` | Set. |
| `LESSUSAGE_OWNER_USERNAME`, `LESSUSAGE_OWNER_PASSWORD` | Owner to set. |
| `OPENAI_API_KEY`, `GEMINI_API_KEY` | **Not set yet.** |
| `GITHUB_APP_CLIENT_ID`, `GITHUB_APP_CLIENT_SECRET`, `GITHUB_APP_PRIVATE_KEY`, `GITHUB_APP_SLUG` | **Not set yet.** |
| `EMAILJS_PUBLIC_KEY`, `EMAILJS_PRIVATE_KEY`, `EMAILJS_SERVICE_ID`, `EMAILJS_TEMPLATE_ID` | Owner to confirm. |
| `LESSUSAGE_RATE_PER_MINUTE`, `LESSUSAGE_RATE_BURST`, `LESSUSAGE_OWNER_PATH`, `LESSUSAGE_ADMIN_REQUIRE_MFA` | Optional; leave unset for the defaults. |

**Stored in the database** (changed on the control panel, never in code), in `app_settings`:
- `pricing`: margin, top-ups, promotion;
- `plans`: the charging switch and the plans;
- `features`: on/off switches.

---

## 11. Working on the code

| Folder | What's in it |
| --- | --- |
| `packages/core` | Everything on the server: relay, accounts, wallet, billing, plans, admin, site API. |
| `packages/providers`, `packages/prompts` | The provider adapters, model catalog and prices; the prompts. |
| `netlify/functions` | One small file per web address, each calling `packages/core`. |
| `db/migrations` | Database changes `0001`–`0019`. |
| `site` | Website, console and control panel (HTML + TypeScript; partials in `site/_partials/`). |
| `client` | Claude desktop add-on (`claude-desktop`), editor extension (`vscode`), terminal plugin (`plugin`), shared Node program (`node`), the bundled Less Usage program (`agent`), the terminal installer (`install.sh`). |
| `bench` | The savings benchmark and its results (feed the home page's numbers at build time). |
| `tests` | Unit, integration, retention and client tests. |
| `scripts` | Build, packaging, dev stack, Stripe setup, migrations. |

Run it locally:
1. **Terminal:** `npm ci`.
2. **Terminal:** start Postgres (`service postgresql start` in a cloud session), then
   `LESSUSAGE_AUTH0_DOMAIN=http://localhost:8899/ node scripts/dev-stack.mjs`. The whole site runs at
   `http://localhost:8888`, with stand-ins for Auth0 and GitHub. Stripe stays off unless a test key is set; the relay calls Anthropic only
   if `ANTHROPIC_API_KEY` is set. It builds the site once at start, so
   restart it after changes.
3. **Terminal:** `npm run check` runs everything CI runs.
4. **Terminal:** `npm run build` builds `dist/` with the secret scan.
5. **GitHub:** commit and push once to `claude/upbeat-faraday-udaty6`. Netlify migrates the database and deploys.

The full developer walk-through is in `docs/TRAINING.md`, module 6.

### Limits to watch (to stay free)

- **Neon free tier:** storage and compute; only metadata is stored, so growth is slow. Tell the owner before it gets
  close.
- **Netlify:** function time, bandwidth, deploy minutes. If any allowance runs out, every page shows
  `usage_exceeded`.
- **Netlify Functions time limit:** each relay request has about 25 s. Report timeouts; don't move hosts.
- **Auth0 free tier:** its monthly active-user limit.

---

## 12. Document map

| Document | What's in it |
| --- | --- |
| `docs/HANDOFF.md` | This page. |
| `docs/adr/` | One record per decision. |
| `docs/SOP.md` | Standard operating procedures: daily checks, support, customers, money, website, team, incidents, releases. |
| `docs/TRAINING.md` | Training in six modules, with self-checks, for support staff, the owner and new developers. |
| `docs/RUNBOOK.md` | Every setting, rotating secrets, incidents, backups. |
| `docs/PLAN.md` | The original plan, the owner's decisions 1–17, and detailed build notes. |
| `docs/STORE-LISTINGS.md` | Listing the extension in stores. |
| `docs/PHASE0-PROOF.md` | Real end-to-end proof runs with costs and timings. |
| `docs/SESSION-TEST-2026-12-10.md` | 32 real Claude Code sessions with and without Less Usage: −53% when Claude would read a file whole, no difference when it searches; all answers correct. |
| `docs/research/free-llm-apis.md` | 100 LLM API providers checked for free access (Dec 2026), with confidence marks, data-training catches and what fits Less Usage. |
| `docs/research/free-ai-chat-sites.md` | Top 40 free websites like Arena (blind-vote arenas and side-by-side model comparison), plus free single-company chatbots, with limits and privacy notes (Dec 2026). |
| `scripts/build-research-site.mjs` + `.github/workflows/research-pages.yml` | Turn `docs/research/*.md` into the research website on GitHub Pages (https://levantsolutions.github.io/lds/). Rebuilds on every push that changes the research. |
| `bench/RESULTS.md` | The savings benchmark. |
| `docs/research/` | How each AI app and provider is set up, checked against its own docs. |
