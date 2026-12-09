# Less Usage — Implementation Plan (Step Zero)

Status: **approved 2026-12-03 — Phase 0 in progress.** This plan is written from the build prompt, the
Solution Architecture document (all sections, including the Changelog), and the LDS Brand Kit.

## Decisions recorded at approval (these override anything below)

| # | Decision |
| --- | --- |
| 1 | Models: **Claude Haiku 5.5** for bulk-read; **Claude Sonnet 5.5** for code-write *and* its self-check. Overridable per account. |
| 2 | ~~Pay-as-you-go = provider cost **+25%**~~ **Superseded 2026-12-09 (decision 17): at cost, +0%.** **$5** minimum top-up. *(Changeable on the admin area, see 7a.)* |
| 3 | ~~Trial starts with no card. The service is free for 3 months, then $3/month.~~ **Superseded 2026-12-09 (decision 16): Less Usage itself is free for now.** AI usage is paid from day one: prepaid credit, or free with the customer's own AI key (no separate Self-host plan). No free AI usage by default; the owner can switch on a free-usage promotion on the admin area (7a). |
| 16 | **Free of charge now (owner, 2026-12-09):** *"make it free of charge as of now … the only thing that customer pays is to use our API, but if they use their API it's completely free."* The plan fee is an on/off switch on **Admin → Plans**, currently **off**. Plans (name, price, trial, what's included) are created and priced there, ready for when the switch goes on (7b). |
| 17 | **At cost, no profit for now (owner, 2026-12-09):** *"I want people to use it for free … I don't want to make profit out of it NOW, maybe later, so keep the options to make profit but not now."* The usage margin is **0%** (migration 0019 and the code default); every page says "the AI provider's price, nothing added" through the `{usage_price}` placeholder, which switches to "+ N%" by itself if the owner raises the margin on **AI usage pricing**. The plans switch (7b) stays off. Stripe's card fee on top-ups is not passed on, so the owner absorbs it. |
| 4 | Every non-success relay response fails open with a visible one-line, plain-English notice. |
| 5 | **No ZDR agreement with Anthropic.** FAQ and Terms describe Anthropic's standard API retention policy. Revisit later. |
| 6 | `past_due` keeps serving during Stripe's retry window; block only on `unpaid` / `canceled`. |
| 7 | Auth0 Universal Login on **Auth0's default domain** (free tier, no custom domain). |
| 8 | Hero: "We built this so we can't see your code." The "up to 90%" is replaced by our own benchmark figure. |
| 9 | Benchmark approved: 2–3 public OSS repos (not from the owner's GitHub account), up to ~$5 of API usage. |
| 10 | Admin MFA required. First superadmin: the account owner's address (configured via env, not committed). |
| 11 | Operating name "Levant Digital Solutions Inc." — **placeholder**, marked as such in the Terms until confirmed. |

**Cost constraint (every phase):** no new paid subscriptions. Auth0 free tier, no custom domain. Neon free tier —
warn before anything would outgrow it. If `/delegate` outgrows Netlify Functions, **report it; do not set up
Fly.io, Render or any other service.** No other paid tool, API or service without asking. Exception: registering
`lessusage.com` when Phase 3 needs it.

**UI/UX bar (every phase):** many customers are non-technical. No jargon without a one-line plain-English
explanation beside it; every error is written for a person ("Your trial has ended — add a payment method to keep
saving tokens"), never a bare code. The relay therefore returns a human `message` with every machine `code`, and
the client prints the message. The terminal install is the one developer-only step, which is why the **Phase 5
one-click chat connector gets real priority**, not "optional" treatment.

Product: **Less Usage** · lessusage.com — a token-saving relay for AI coding agents.

### Change of direction, 2026-12-05 (overrides the phase order below)

The owner tried the install and it failed: no installer was published, the client pointed at a domain that
isn't live, and it needed `jq` and a terminal. New requirements, in the owner's words: *"100% user friendly …
0 codes or technical steps … 2–3 UI clicks and everything is connected … don't hardcode it to Claude … the user
chooses through a dropdown menu the LLM of their choice and their model and effort."*

| # | Decision (owner, 2026-12-05) |
| --- | --- |
| 12 | **Providers:** Anthropic, OpenAI and Google, all **hosted** and resold from prepaid credit at provider cost (+25% at first; at cost since decision 17). The owner opens OpenAI and Google API accounts with spending limits; their keys go into Netlify's environment only. |
| 13 | **Model choice:** the console has three dropdowns (provider, model, effort), saved per account. The relay uses that choice. Each model lists only the effort levels its provider accepts. |
| 14 | **Connecting apps, free route first:** (a) a Claude desktop add-on (`.mcpb`); (b) one editor extension for VS Code, Grok Build (ex-Cursor) and Devin Desktop (ex-Windsurf) that also connects Claude Code, Codex and Gemini/Antigravity CLI on the same computer. No paid code-signing and no standalone desktop app for now. |
| 15 | **Connecting is one click, with no copying of keys.** The app opens the console; the customer clicks **Allow**; the app receives its own key. |

What is honestly out of reach: Claude **chat on the web** (claude.ai) has no access to files on the customer's
computer, so there is nothing for Less Usage to read there. The Claude *desktop* app is covered by (a).

New order (before Phase 1.5): provider and model dropdowns → one-click connect → Claude desktop add-on → editor
extension. The research behind each app's setup is in `docs/research/agents-and-providers.md`.

**Done 2026-12-05: provider and model dropdowns.** Console page *AI model* (`/app/models.html`, `GET/POST
/api/models`); the catalog with each model's efforts and prices (`packages/providers/src/catalog.ts`); OpenAI
(Responses API) and Google (Interactions API) adapters, both with `store: false`; the relay routes each request by
the account's saved choice (migration 0005). A provider becomes selectable once its server key
(`OPENAI_API_KEY`, `GEMINI_API_KEY`) is set in Netlify. Not yet tried against the real OpenAI and Google APIs: that
needs those keys.

**Done 2026-12-05: one-click connect.** An app asks `POST /api/connect/start` for a code and opens
`/app/connect.html?code=…`; the signed-in customer clicks **Allow**; the app collects its own key once from
`POST /api/connect/poll` (codes last 10 minutes; device codes are stored hashed; a warning shows when the request
came from a different network). Migration 0006. The key is saved in `~/.config/lessusage/config` (owner-only),
shared by every Less Usage tool on the computer.

**Done 2026-12-05: Claude desktop add-on** (`dist/downloads/less-usage.mcpb`, built on every deploy). Tools:
ask_about_files, write_file, list_files, read_lines, less_usage_status. Reads only the folders chosen at install,
never secret files; opens the Allow page by itself on first start.

**Done 2026-12-05: editor extension** (`dist/downloads/less-usage.vsix`, built on every deploy) for VS Code,
Grok Build (Cursor) and Devin Desktop (Windsurf). On **Connect** → **Allow** it:
- keeps the Less Usage program (`client/agent`, one bundled file) in a fixed per-user folder;
- gives VS Code the MCP server through `vscode.lm.registerMcpServerDefinitionProvider` (nothing written);
- adds the server, and a large-file read hook where the app has one, to the other apps found:
  Claude Code (`~/.claude.json` + `PreToolUse` Read hook in `~/.claude/settings.json`), Codex (`config.toml`
  block), Gemini CLI (`~/.gemini/settings.json`), Grok Build (`~/.cursor/mcp.json` + `beforeReadFile` hook),
  Devin Desktop / Windsurf (`mcp_config.json`);
- touches only its own entries, keeps a one-time backup of each file, skips files it can't safely edit, and takes
  everything out again from the status-bar menu or on uninstall.
The read hook (`client/node/src/guard.ts`) follows the terminal plugin's rules: whole reads of large text files
only; steps aside when not connected, after account or provider failures, and for a file the tool just failed on.
Runs on the computer's Node 18+ when found, otherwise on the editor's own runtime (`ELECTRON_RUN_AS_NODE=1`).

Still to check on real installs (not reachable from the build machine): the extension inside real VS Code, Grok
Build and Devin Desktop; Grok Build's `beforeReadFile` answer fields beyond `permission`; Devin Desktop's settings
path; Gemini CLI's read hook (not added yet, only its MCP server); Codex reads files through shell commands, so it
gets the tools but no read hook. Publishing to the VS Code Marketplace and Open VSX (free, needs the owner's
publisher account) would turn the download into a single Install button.

**Also turn on for … (2026-12-05).** The Allow page can offer to set up other apps on the same computer: the
Claude desktop add-on offers Claude Code, Codex and Gemini CLI when it finds them, ticked by default (migration
0007: `offered`, `also`). Kept ticked, the add-on installs the Less Usage program (shipped inside it) and adds it to
those apps' settings, so a customer with only Claude desktop gets Claude Code's Code tab covered too. The add-on's
`less_usage_other_apps` tool shows where it's on and turns it off.

Checked against each app's docs on 2026-12-05: Gemini CLI gets a `BeforeTool` `read_file` hook; Grok Build gets
the tools only (its `beforeReadFile` hook can't tell the agent why a read was stopped, and runs through PowerShell
on Windows); Devin Desktop's settings are `~/.config/devin/mcp_config.json` (`%APPDATA%\devin` on Windows).

Both downloads are packaged by our own code (`scripts/zip.mjs`, using Node's zlib), with our own manifest checks,
so no third-party packaging tool is needed: `npm audit` reports 0 findings for every package, build tools included,
and CI fails on any new finding. The add-on manifest was cross-checked once with the official MCPB validator,
outside the repository. The add-on is not code-signed (owner decision 14: no paid code-signing for now), so
Claude desktop says it isn't from a verified developer.

**2026-12-09: downloads for customers.** Claude's directory no longer accepts desktop add-ons (`.mcpb`), so the
store route for the add-on is closed. The console's Get Less Usage page now offers both files as downloads to
every customer (double-click for Claude desktop; Install from VSIX for editors), marked Available now. The
marketplace steps for the editor extension, and what Claude's directory does accept, are in
`docs/STORE-LISTINGS.md`. Operations (settings, rotating secrets, incidents, backups) are in `docs/RUNBOOK.md`.

**2026-12-09: free of charge, Plans editor, Getting started, new home page story.**
- **Free, with a switch.** Less Usage is free (decision 16), with the switch and a Plans editor on the admin area
  (7b).
- **Getting started guide.** New public page at `/getting-started/`:
  - the four steps (account, add to your app, who does the AI work, ask), with real screenshots, one tab per app
    and a copy button for the terminal line;
  - linked from the home page header, footer and FAQ, from console Help, the install page and the Overview
    checklist.
- **Home page "How it works".** Now three pictures:
  - a big file;
  - a cheaper AI reads it;
  - your AI gets just the answer.

  They use one real example from the benchmark, then a before/after bar of the benchmark's token totals
  (357,444 → 12,574, 96% fewer) and three plain promises about your files. The detailed flow diagram stays on
  `/privacy.html` (since moved to `/terms/#files`).
- **Pricing on the home page.** Two choices: your own AI key (free) or our AI (pay as you go).
- **Wording.** Every page and the apps now say "free" instead of trial or plan wording.
- **Terms draft.** Its §4 was reworded the same way (draft only, migration 0018; the owner reviews and publishes).
- **Screenshots.** The four journey screenshots that showed the trial were retaken.
- **Handoff.** The up-to-date handoff is `docs/HANDOFF.md`.

**2026-12-09 (later): at cost, lighter home page, Questions and Terms of use pages.**
- **At cost.** AI work through Less Usage is at the provider's price, nothing added (decision 17).
- **Home page.** Much less text: a short hero with three numbers, the three-picture "How it works", a new
  "Set up in three steps" row of illustrations (`site/_partials/setup-story.html`), the apps, two price cards
  (your own key: Free; our AI: At cost), three measured-savings tiles, and a closing link to the questions.
- **Questions and answers** moved to `/questions/`, grouped (Cost, Your files, Setting up, Using it, Turning it
  off) and rewritten for free / at cost.
- **Terms of use** at `/terms/` replaces `/privacy.html` (redirected). It opens with a new "Where your files go"
  diagram (`site/_partials/file-route.html`: four numbered stops, the short answer coming back, what we keep and
  never keep, and the own-key route that skips our servers), then full terms in 20 sections with disclaimers,
  limitation of liability and the no-refunds notice. Items needing a lawyer are marked *to be confirmed*.

---

## 1. Decisions taken without asking (framework, layout, naming)

| Area | Choice | Why |
| --- | --- | --- |
| Server language | TypeScript on Node 22, Netlify Functions v2 (ESM, `Request`/`Response`) | Native to Netlify; same language for relay, functions and the MCP server; official Anthropic + Stripe SDKs |
| Front end | Hand-written HTML + CSS + small vanilla TS modules, bundled and minified with esbuild. Multi-page, no SPA framework | The prompt requires a literal `index.html`; also gives total control over the design and a tiny payload |
| Charts | Hand-drawn SVG, no chart library | Full control over the "estimated" labelling on the chart itself; zero dependency |
| Client scripts | POSIX-ish **bash + curl + jq** (`bulk-read`, `code-write`, hooks) | Same shape as `shunt`; runs from any terminal with no agent; Windows via Git Bash/WSL. The installer fetches a checksum-pinned static `jq` if it is missing, so hosted users install nothing by hand |
| Auth | Auth0 Universal Login behind a **server-side BFF** (Netlify Functions do the code exchange; the browser only ever holds an HttpOnly session cookie) | No tokens or auth logic in browser JS |
| Database | Neon Postgres, **US East (Ohio, aws-us-east-2)** — same region as Netlify Functions' default, so the relay's DB round trips stay short. Local dev/tests use the Postgres 16 already in this container | Confirmed decision; colocated for latency |
| DB access | `@neondatabase/serverless` Pool in production, `pg` locally, behind one small interface. Plain numbered SQL migrations | Interactive transactions are needed for wallet holds |
| Tests | Vitest (unit, integration, zero-retention log scan, schema guard), Playwright (end-to-end + screenshots), Stripe **test clocks** for the real period-end cancellation | Test clocks make Stripe itself fire `customer.subscription.deleted` at period end, a real test of item 12 |
| Admin | Static `/admin` pages in the same site (the architecture doc says "Next.js app" in one place; the build prompt says a protected area of the same site — I follow the build prompt, no framework) | Consistency with the index.html requirement |
| Env-var names | `LESSUSAGE_*`; also accept `SHUNT_MIN_LINES` and `MIN_LINES` (both appear in the docs) as aliases for the line threshold | The documents use both names |

---

## 2. Repository structure (`levantsolutions/lds`)

```
lds/
├── site/                          # Static source → built to dist/ (Netlify publish dir)
│   ├── index.html                 # Storefront + sign-up / sign-in (literal HTML)
│   ├── app/                       # Customer console (left-sidebar shell, multi-page)
│   │   ├── index.html             #   Overview (tiles + chart) / first-run onboarding
│   │   ├── usage.html  keys.html  wallet.html  billing.html
│   │   ├── provider.html  install.html  license.html  settings.html
│   ├── admin/                     # Admin console (same shell, gated by role)
│   ├── checkout/index.html        # Plan summary + No-refunds notice + Stripe Embedded Checkout
│   ├── docs/                      # Quickstarts, self-host guide, API reference (left-sidebar nav)
│   ├── legal/                     # terms.html, privacy.html (drafts, pending counsel)
│   ├── brand/                     # New Less Usage mark, lockups, favicons, OG card (SVG master)
│   ├── styles/                    # tokens.css (from the kit), components.css, console.css
│   └── scripts/                   # TS modules → bundled per page
├── netlify/
│   ├── functions/                 # One file per endpoint (see §3)
│   └── edge-functions/guard.ts    # Redirects signed-out users from /app, non-admins from /admin
├── packages/
│   ├── core/                      # db, closed-schema logger, sessions, api keys, wallet (holds),
│   │                              # pricing, subscription gate, rate limit, typed errors
│   ├── providers/                 # ProviderAdapter interface, catalog.ts, anthropic.ts, openai.ts, google.ts
│   ├── prompts/                   # ONE source of truth for bulk-read / code-write / self-check
│   │                              # instructions, used by the relay AND baked into the self-host client
│   └── mcp-server/                # Phase 5
├── client/                        # Portable CLI + Claude Code plugin (source)
│   ├── bin/                       # bulk-read, code-write, lessusage (doctor | update | uninstall)
│   ├── lib/                       # config, http, fail-open policy, self-host provider call, license verify
│   ├── plugin/                    # .claude-plugin/plugin.json, hooks/hooks.json,
│   │                              # hooks/check-file-size, hooks/check-bash-read,
│   │                              # skills/bulk-reader/SKILL.md, skills/code-writer/SKILL.md
│   ├── adapters/                  # Phase 4 (other agents) — thin, call the same bin/ scripts
│   └── build/                     # minify + copyright header + SHA-256 checksums → site/dl/
├── db/migrations/                 # 0001_init.sql …
├── bench/                         # Phase 3: our own savings benchmark harness + results
├── tests/                         # unit/, integration/, retention/, e2e/
├── docs/                          # PLAN.md, ARCHITECTURE.md, SECURITY.md, RUNBOOK.md, research/
├── netlify.toml                   # build, redirects, per-path security headers, function config
└── .github/                       # CI: typecheck, tests, npm audit, gitleaks, shellcheck; dependabot
```

---

## 3. What runs where

| Tier | Contents | Secrets? |
| --- | --- | --- |
| **Static (Netlify CDN)** | All HTML/CSS/JS, docs, brand assets, the minified client bundle under `/dl/` | **None.** Only the Stripe publishable key, which Stripe designs to be public. A build step fails the deploy if any file in `dist/` matches a secret pattern (`sk_`, `rk_`, `whsec_`, `-----BEGIN`, `postgres://`, Auth0 client secret format) |
| **Netlify Functions** | Auth BFF (`/api/auth/login`, `/callback`, `/logout`), `/api/me`, keys, usage aggregates, wallet, billing (checkout session, portal session, cancel/resume), provider config, install-code exchange, license issue/revalidate, Stripe webhook, admin APIs, and the relay **`POST /v1/delegate`** | Yes — Netlify environment only |
| **Netlify Edge Function** | Page guard for `/app/*` and `/admin/*` (redirect before HTML ships). Defence in depth only: every data API enforces auth on its own | Session check only |
| **Separate service** | None at the start. See risk below | — |

**Risk to flag now — /delegate on Netlify Functions.** Synchronous Netlify Functions have a hard execution
cap (historically 10 s by default and 26 s at most; I could not confirm today's figure because docs.netlify.com
is blocked from this container) and a ~6 MB request body cap. A large read on a slow model can exceed the time
cap. Phase 0 measures p50/p95 latency on real files with the chosen model. If p95 gets close to the cap, **I stop
and show you the numbers** rather than work around it; the fallback is the identical `/v1/delegate` contract on a
small Fly.io/Render service. `packages/core` is runtime-agnostic, so that move changes the deployment, not the
code. The client enforces a payload ceiling and fails open above it.

---

## 4. The relay — `POST /v1/delegate`

Contract (exactly as specified): `{ mode: "bulk-read"|"code-write", files: [{path, content}], question?, spec?, reference? }`,
API key in `Authorization: Bearer lu_…` (the same header the MCP sample uses). Response:
`{ answer, check?, usage: { input_units, output_units, cost_cents }, model, request_id }`.

Pipeline, in order; every step touches metadata only:

1. **Size guard** before parsing.
2. **Authenticate.** Phase 0: one key from an env var. Phase 1: per-user keys — `lu_` + 32 random bytes,
   shown once, stored as HMAC-SHA256(server pepper, key) with an 8-character prefix for lookup and display.
   *(Built: `lu_test_`/`lu_live_` + 40 base62 characters (≈238 bits). Lookup is by the HMAC itself, one
   indexed equality match; the stored prefix is 12 characters, since `lu_test_` alone is 8 and would show
   nothing to tell keys apart.)*
   Constant-time compare. Checks `revoked_at` and user status (suspended or blocked).
3. **Rate limit** per key (token bucket in Postgres) and per IP. *(Built per user rather than per key, so
   extra keys don't buy extra requests: 30/minute, bursts of 10. Per IP is Netlify's own limit in the
   function config.)*
4. **Subscription gate** on every call: `subscriptions.status` must be live. Rejection returns 402 with machine
   code `subscription_inactive`. Key validity alone is never enough.
5. **Wallet hold** (no surprise negative balance, even with parallel calls): reserve the worst-case cost
   (counted input tokens × input price + `max_tokens` × output price, with margin) via one conditional
   `UPDATE … WHERE balance >= hold`. Not enough balance returns 402 `insufficient_balance` with the top-up URL.
   *(Built: the hold is taken in one transaction with the wallet row locked. Worst case means every call
   that can run, at its full input (estimated 10% high) and its full `max_tokens` output, at the price card
   that input falls under, plus the margin. When the full amount isn't free, a smaller hold covering the
   calls that always run is taken and code-write's optional second attempt is skipped; the charge is never
   more than the hold. When the money is only tied up by requests still running, the answer is 429 "busy,
   try again in a minute" (a short pause on the client), not "you've run out" (a long one). Holds expire
   after 2 minutes, so a killed function can't leave money stuck; no sweeper is needed. If the owner has
   switched on the free-usage promotion (7a), during the trial this month's allowance and a daily cap fund
   requests first, then prepaid credit; by default there is none and prepaid credit pays from day one. The daily cap is
   $1, not lower, because one code-write's worst case (32K-token output limit) is $0.55 or more.)*
6. **Provider call** through the adapter. `code-write` runs generation, then a cheap **self-check pass** (parses?
   matches the reference's conventions?). On failure it makes one regeneration with the issues listed, then
   returns the answer plus the check verdict.
7. **Settle** in one transaction: insert the `usage_events` row, convert the hold into the real charge, release
   the remainder. A sweeper releases holds orphaned by a killed function.
8. Return. The payload goes out of scope; nothing is written anywhere.

**Zero-retention enforcement (a correctness requirement):**
- The logger has a **closed schema**: request_id, user_id, key_id, provider, model, units, cost, latency,
  status, error_code. Any other field is dropped. `console.*` is banned by lint in all server code.
- Provider error bodies and stack traces are never logged, because they can echo content. Every function
  has a top-level catch, so the platform never prints an unhandled exception that might carry payload.
- No third-party error tracker or APM in the request path.
- **Automated test:** a real request through the real handler (local mock provider by default, real
  Anthropic when the key is present) with canary strings in the file content, question and answer. It
  captures stdout, stderr, every logger sink and a dump of every table, then asserts that no canary appears,
  including base64 and URL-encoded variants. Runs in CI on every push.
- **Schema guard test:** lists every column in the database and fails if any free-text column is not on a
  short allowlist (email, reason, note …). This proves no table can hold content, even by mistake.
- **Disclosed exception** (worded exactly as the architecture doc allows): the chosen provider reads the
  content to answer, and its own retention policy applies.

**Provider adapter** — `interface ProviderAdapter { send(req): Promise<{ text, inputTokens, outputTokens, model }>; price(model) }`.
Anthropic is first: official `@anthropic-ai/sdk`, streamed with the final message collected, files wrapped in
`<file path="…">`, system prompt from `packages/prompts` with prompt caching, and effort configurable. The prices
are kept in a versioned table with an "as of" date. Adding OpenAI later means writing one file; the relay does not change.

**Token units:** `output_units` = the provider-reported output tokens (the condensed answer, measured).
`input_units` = the provider-reported input tokens minus the fixed instruction overhead for that prompt version,
so the dashboard's "without" line reflects the file content, not our instructions. Both columns also store
`provider_cost_cents` (what we pay) and `cost_cents` (what the customer is charged), so the admin margin view needs
no extra table. Cost columns are `NUMERIC` with sub-cent precision; a Haiku read can cost a fraction of a cent.

---

## 5. Client — portable scripts + thin Claude Code adapter

- `bulk-read --question "…" --paths a.java b.java` prints the answer on stdout and a one-line savings note on stderr.
- `code-write --spec "…" --reference ref.ts --target out.ts` writes the file only after the self-check passes, then prints a summary.
- Both run by hand from any terminal; neither knows Claude Code exists.
- Config: env vars, then `~/.config/lessusage/config` (mode 0600).
- **Fail-open matrix.** On `subscription_inactive`, `license_expired`, `insufficient_balance`, `invalid_key`, a
  timeout, a network error or a 5xx, the scripts exit with a dedicated code and print a clear message.
- **Hooks.** `hooks.json` registers `PreToolUse` on `Read` and `Bash`.
  - `check-file-size` blocks a `Read` of a text file over the threshold (default 350 lines) unless it is a
    targeted read (`limit` ≤ threshold). Images and PDFs are never blocked.
  - `check-bash-read` catches `cat`, `head`, `tail`, `less` and `sed -n` on large files.
  - The block reason gives the agent the exact `bulk-read` command.
- **No fail-open loops.** If delegation comes back inactive, the script records that state (and a short-lived
  bypass for that path). The hook then **allows the normal Read** instead of blocking again, so the agent reads
  the file directly. This is item 12's "hook falls back to a normal read".
- **Skills.** `skills/bulk-reader/SKILL.md` and `skills/code-writer/SKILL.md` tell Claude when to delegate and how.
- **Distribution without a public repo.** The installer unpacks the minified, checksummed bundle into
  `~/.lessusage/` and registers it as a **local-directory plugin marketplace**
  (`claude plugin marketplace add ~/.lessusage/marketplace` → `claude plugin install lessusage@lessusage`).
  No GitHub repo other than `lds` is involved. I will verify these exact commands against the Claude Code
  2.1.336 installed here during Phase 0.
- **Claude Code cloud/web:** a one-line setup-script snippet, documented right after Phase 0, as the
  architecture doc recommends.

---

## 6. Auth flow — end to end (Google + email/password)

1. **Google, one click.** `index.html` "Continue with Google" → `GET /api/auth/login?connection=google-oauth2`.
   - The function generates `state`, a PKCE verifier and a `nonce`, and stores them in a 10-minute signed
     `__Host-` HttpOnly cookie.
   - It redirects to Auth0 `/authorize`. The `connection` parameter skips the Auth0 page and goes straight
     to Google's account chooser.
2. **Email.** The visitor types their email on `index.html` → `/api/auth/login?login_hint=…&screen_hint=signup|login`.
   - Auth0 Universal Login handles the password step, with the email already filled in.
   - The page is branded as Less Usage: logo, colours, type, copy. Ideally it is served at `auth.lessusage.com`.
   - Auth0 handles password policy, breached-password detection and email verification.
3. **Callback** `/api/auth/callback`:
   - Verifies `state`.
   - Exchanges the code using the client secret, server-side only.
   - Validates the ID token (signature via JWKS, `iss`, `aud`, `nonce`, `exp`).
   - Requires `email_verified` for password users.
   - Upserts the user, then creates the wallet, the default provider config and (per Q3) the trial.
   - A Google and a password identity are linked to one account only when both emails are verified.
4. **Session.** The `__Host-lu_session` cookie holds an opaque random id, stored hashed in a `sessions` table.
   - Cookie flags: HttpOnly, Secure, SameSite=Lax.
   - Idle and absolute expiry.
   - Revocable: an admin suspend kills every session at once.
5. **Land back on `index.html`, signed in** (item 7). The auth panel becomes a "You're in — trial active until
   <date>" card with one primary action, *Open console*. First-time users go to the one-screen onboarding.
6. **CSRF.** SameSite=Lax, plus an `Origin` check and a custom header on every state-changing call.
7. **Logout.** Clears the session, then calls Auth0 logout.
8. **Admins.** Same login, plus the owner (from the environment) or a staff role, checked server-side on
   every admin endpoint. Two-step sign-in is required (requested with `acr_values`, checked through the
   `amr` claim) — see Q10 and section 10.

*(Built, Phase 1. Every refusal lands on `/?auth=<reason>` (cancelled, expired, failed, unavailable,
verify_email, suspended, blocked) for the home page to explain in plain words. The 10-minute sign-in
cookie is encrypted (AES-256-GCM, `LESSUSAGE_SESSION_SECRET`) and holds state, nonce, PKCE verifier and the
return path; a callback from another browser, a replayed code, a forged state, or an ID token with the wrong
nonce, audience, issuer, signature, expiry or `alg` is refused before any session exists, each with a test
against a stand-in Auth0. Email verification is required for every identity, not only password ones.
Linking uses a small `user_identities` table (migration 0002). New accounts get the wallet, default model
settings and a local 90-day trial row; the Stripe customer and trial subscription are added with billing.
Sessions: 30 days absolute, 7 days idle, revocable per user. New accounts from a blocklisted IP (keyed hash)
are refused; existing accounts still sign in.)*

---

## 7a. AI usage pricing & promotions, set on the admin area (no code changes)

The owner (or a team member given "Change prices and promotions") changes these on **Admin → AI usage
pricing**, with a live preview of the website text and a confirm step. Saved values reach the website,
customers' accounts, checkout and the relay within two minutes. Stored in `app_settings` (key `pricing`).

| Setting | Default | Notes |
| --- | --- | --- |
| Margin on AI usage | 0% (at cost, decision 17) | Customers pay the provider's price plus this. |
| Smallest / largest top-up | $5 / $500 | |
| Free AI usage (promotion) | $0 / month, $1 / day cap | Off at 0. While Less Usage is free it applies to everyone; with plans on, to customers in a trial. The owner pays the AI provider for it. |

The trial length and monthly price moved to the Plans page (7b). `pricing.trial_days` and
`pricing.monthly_price_cents` are kept in step with the first offered plan, both ways, so older code and
website placeholders keep working.

Every change is in the activity log with who changed what, from and to. Website text uses placeholders
({trial}, {trial_adj}, {price}, {margin}, {topup_min}, {topup_max}, {free_usage}) so home-page copy edited on
the control plane follows the settings too.

## 7b. Plans and the charging switch (2026-12-09)

**Admin → Plans** (`/admin/plans.html`; needs "Change prices and promotions" to edit, "View finances" to look).
Stored in `app_settings` (key `plans`) as `{ charging, plans[] }`; code in `packages/core/src/plans.ts` and
`packages/core/src/admin/plans.ts`; migration 0017.

- **Charge for plans: Off (now).** Less Usage is free for everyone:
  - the relay skips the plan check;
  - sign-up creates no subscription and no Stripe trial;
  - an own-AI-key licence is issued to any active account (7 days, renewed daily by the app);
  - checkout for a plan answers "Less Usage is free";
  - the free-AI-usage promotion, if switched on, applies to everyone.

  Customers pay only for AI work through Less Usage, from prepaid credit.
- **On.** Customers need a plan to use Less Usage's AI:
  - new sign-ups start the first offered plan's trial;
  - others choose a plan on **Billing**;
  - a plan's trial is only for someone who has never had a plan.
- **Plans** (up to 6): name, a fixed code, one line, monthly price, free-trial days, what's included (up to 8
  lines), offered or not, and order.
  - The first offered plan is the one new customers start on.
  - Saving sends each offered plan's price to Stripe (lookup key `lessusage_hosted_monthly` for `standard`,
    `lessusage_plan_<code>` for others). If Stripe refuses, nothing is saved.
  - A plan with customers on it can't be deleted; untick "Offered" instead.
- **Switching off doesn't cancel subscriptions already in Stripe.** Cancel those in Stripe if wanted.
- **The website follows the switch.** The pages are written for "free"; the wording marked `data-if-paid`
  replaces `data-if-free` when charging is on, and the home page lists the offered plans.
- **Timing.** A change shows within about two minutes: 30 s server cache plus 60 s browser cache on
  `/api/site`.
- **Tests.** `tests/integration/plans.test.ts`.

## 7. Billing flow — Stripe, **TEST MODE ONLY**

- **Hard guard.** Every server entry point refuses to start if `STRIPE_SECRET_KEY` begins with `sk_live_` or
  `rk_live_`. A CI test asserts this guard. Switching to live keys needs your explicit go-ahead, every time.
- **Setup script** (`npm run stripe:setup`, idempotent, test keys only). It creates:
  - "Less Usage Hosted" at $3/mo, only if there's no monthly price yet (after that the admin area sets it, 7a);
  - the wallet top-up configuration;
  - the Customer Portal configuration (cancel at period end only, invoices, payment methods).
- **Trial:** 90 days by default, set on the admin area (7a). How the trial starts (card or no card) is Q3.
- **Checkout page `/checkout`** (ours). The **No-refunds notice** is shown in full above the payment form, with
  a required acknowledgement checkbox. **Stripe Embedded Checkout is mounted only after the box is ticked**, so
  no payment field can appear before the policy has been read.
  - Stripe's own form repeats the notice (`custom_text.submit`) and links the Terms (`consent_collection`).
  - The acknowledgement timestamp is stored as metadata.
  - Wording is the same everywhere: storefront, pricing, FAQ, Terms §8 and the top-up flow.
- **Wallet top-ups:** Checkout in `payment` mode (preset and custom amounts), with the same notice placement.
- **Webhooks** `/api/stripe/webhook`:
  - The signature is verified against the raw body, and events are made idempotent through a
    `stripe_events` table.
  - `checkout.session.completed` links the subscription, or credits the wallet through the ledger.
  - `customer.subscription.created` / `.updated` mirror trial and period dates and `cancel_at_period_end`.
  - **`customer.subscription.updated` never sets status to `canceled`. Only `customer.subscription.deleted`
    does** (item 12).
  - `invoice.paid` records the fee for "Spend this period" and renews self-host licences.
  - `invoice.payment_failed` mirrors `past_due` (see Q6).
- **Cancel.** "Cancel plan" calls `subscriptions.update(cancel_at_period_end: true)`. Our row records only the
  flag; status stays `active`/`trialing`. The console shows "Active until <date> — won't renew" with *Resume*.
  The relay keeps serving until Stripe's period-end `deleted` webhook flips the status.
- **Item 12 tests.**
  - (a) Cancel a test subscription, then confirm `/delegate` still succeeds.
  - (b) Deliver the period-end webhook, then confirm `/delegate` returns `subscription_inactive` and the hook
    allows a normal Read.
  - Both run in CI with signed synthetic events. They also run once **for real**: a Stripe test clock is
    advanced past the period end, Stripe itself sends the webhook to the deployed site, and I show you the
    result.
  - *(Built, Phase 1: `tests/integration/item12.test.ts` runs the real `bulk-read` and Read hook over HTTP
    against the real relay, cancel and webhook handlers on Postgres. Checked to fail if cancelling ends the
    plan early, or if the period-end event is ignored. The live test-clock run waits for a Stripe test key.)*
- **Left to Stripe** (per the Admin section): invoices, receipts, payment methods, dunning, refund mechanics,
  coupons. Trial-ending reminder emails are turned on in Stripe's settings, which satisfies the FAQ's "you'll
  get an email before the trial ends".

*(Built, Phase 1, offline-tested; a live test-mode run waits for a Stripe test key. Stripe SDK 23.2.0, API
`2026-11-18.endive`: Embedded Checkout is `ui_mode: "embedded_page"`, the period end lives on subscription
items, and card-only is `allowed_payment_method_types`. The trial starts in our database at sign-up and its
Stripe side (customer + cardless subscription ending on the same date, `missing_payment_method: cancel`) is
created right after, best effort, and again on first billing action if that failed. "Add a card" is Checkout
in setup mode; the webhook makes that card the default for customer and subscription. Top-ups are $5–$500,
credited through the ledger once per Checkout session. Events are applied once (`stripe_events`) and in order
(`subscriptions.stripe_event_at`, migration 0003): a late older event can't undo a newer one, an ended plan
stays ended, and the end of an old subscription can't end a newer one. `consent_collection` is behind
`STRIPE_TERMS_CONSENT=1`, because Stripe rejects it until a Terms URL is set in its Checkout settings.
`npm run stripe:setup` creates plans and the portal; the webhook endpoint is added in the Dashboard so its
signing secret goes straight into Netlify's environment.)*

---

## 8. Dashboard data flow (item 11)

```
usage_events (metadata only) ──► GET /api/usage/summary?from&to&tz ──► tiles + chart (SVG)
invoices mirror (from invoice.paid) ─┘        (one aggregate SQL, index on user_id, ts)
```

| Tile | Computation | Labelling |
| --- | --- | --- |
| Spend This Period | Σ `cost_cents` in range + subscription fees invoiced in range ($0.00 during the trial) | Exact (real charges) |
| Estimated Tokens Saved | Σ max(`input_units` − `output_units`, 0) | **"Estimated" badge on the tile** |
| Estimated $ Saved | tokens saved × the list input price of your agent's model (default Claude Opus 5.5, $4/MTok, stated on the tile with an "as of" date; changeable) | **"Estimated"** badge + basis line |
| Biggest Single Save | max per-request (`input_units` − `output_units`), with date and mode — e.g. "182,431 tokens · Dec 2 · bulk-read" | Estimated (same reconstruction) |

**Chart:** two daily series in the user's timezone, with missing days filled as zero.
- **Tokens used with Less Usage — measured** (`output_units`): a solid line.
- **Estimated tokens without Less Usage** (`input_units`): a dashed line, labelled directly on the line as
  *estimated*. A caption printed on the chart itself says the line is reconstructed from the size of blocked
  reads, because the undelegated read never happens. The disclosure is never only in a tooltip.

Range control: current billing period (default), 7 d, 30 d, 90 d, custom. A recent-activity table uses the same
rows: time, mode, model, tokens in/out, cost. Nothing on the page ever comes from content, because none is stored.

---

## 9. Data model (all metadata; no content table exists)

The architecture doc's tables:

| Table | Fields |
| --- | --- |
| `users` | id, auth0 sub, email, status, created_at |
| `subscriptions` | id, user_id, plan (`hosted`\|`self_host`), stripe ids, status, trial_ends_at, current_period_end, cancel_at_period_end |
| `api_keys` | id, user_id, prefix, key_hash, created_at, last_used_at, revoked_at |
| `wallets` | user_id, balance_cents |
| `usage_events` | id, user_id, ts, provider, model, mode, input_units, output_units, provider_cost_cents, cost_cents, status |
| `provider_configs` | user_id, provider, model, effort |
| `self_host_licenses` | id, user_id, signed_license, issued_at, expires_at |

Admin tables: `staff_roles`, `staff_members`, `staff_invites`, `audit_log` (append-only, enforced by a DB trigger), `credits` (the ledger),
`support_tickets`, `customer_notes`, `abuse_flags`.

Tables I add, all metadata:

| Table | Purpose |
| --- | --- |
| `sessions` | Login sessions |
| `wallet_holds` | Reservations taken before a provider call |
| `stripe_events` | Webhook idempotency |
| `invoices` | Mirror for the Spend tile |
| `install_codes` | One-time onboarding codes |
| `rate_limits` | Token buckets |
| `ip_blocklist` | Repeat sign-ups after a ban |
| `schema_migrations` | Migration bookkeeping |

Every balance change is a ledger row; there are no in-place edits without a row.

---

## 10. Admin: control panel and control plane (built 2026-12-05)

The owner asked for a granular control panel (customers, support, payments, password reset, account issues,
reports, financials, invoices), a control plane (website pages and text), role-based staff accounts and
visitor analytics. Built as static `/admin/*.html` pages in the same shell, over one API, `/api/admin/*`
(`packages/core/src/admin/`).

- **Who:** the owner is named only in the environment (`LESSUSAGE_OWNER_EMAILS`, verified address) and has
  every permission. Everyone else is staff, invited by a one-time link (7 days, only for the invited,
  verified address) and given one role. A role is any set of the 22 permissions the owner ticks (Customers,
  Support, Payments, Reports, Safety, Website, Team). Only the owner can hand out team management.
  Three starting roles: Support agent, Finance, Website editor. Switching someone off ends their sessions.
- **The owner's own sign-in** (2026-12-06, owner's request, simplified the same day): a hidden page at
  `/<LESSUSAGE_OWNER_PATH>/` (default `/rbMnjpfjbYbfK49D/`), opened with **Shift+A** on any public page.
  Just a username and password, both set in Netlify (`LESSUSAGE_OWNER_USERNAME`, `LESSUSAGE_OWNER_PASSWORD`,
  12+ characters); changing them there is the reset. No setup step and no authenticator code, by the owner's
  choice. While they're set, only sessions from this page (12 hours at most) open the admin area as owner; the
  usual sign-in still opens the console. Ten wrong tries lock it for 15 minutes (audited), on top of 10 tries
  a minute per address. Staff keep signing in the usual way, with two-step sign-in.
- **Two-step sign-in** is required for the whole admin area (decision 10): `/api/auth/login?mfa=1` asks
  Auth0 for it, and the session records it from the `amr` claim. Needs MFA switched on in Auth0.
- **Every check is on the server**; the pages only hide what a role can't use. Every change writes an
  `audit_log` row. Staff can't act on themselves, the owner or other staff.
- **Customers:** search (email, ID, Stripe ID), filters, profile (account, sign-in methods, devices, plan,
  credit, invoices from Stripe, 30-day usage, keys, notes, requests, flags, history); suspend/ban/reactivate,
  sign out everywhere, password reset email (Auth0's change-password call; email-and-password accounts
  only), switch off keys, private notes, credit adjustments through the ledger (reason required, $1,000 cap,
  never below zero), cancel/resume plan, erase (identity, keys, notes and requests removed; amounts kept for
  the books; refused while a plan will still renew). Card refunds are not offered: they move money.
- **Support:** customers open requests from Help & support in their console (limits: 5 a day, 10 open,
  30 messages a day); staff reply, add internal notes (never shown to the customer), set status, priority and
  assignment, and keep saved replies. No email service: replies show on the customer's Help page with a dot
  in their menu.
- **Reports and financials:** sign-ups, activity, plans, models; money in (plans, top-ups), usage charged,
  provider cost (trial share shown apart) and margin on paid use; top customers; CSV downloads (cells that
  would be spreadsheet formulas are defused; every download is audited).
- **Safety:** flags to review, blocked addresses (stored only as a keyed hash).
- **Control plane:** website pages at `/p/<address>` with draft, publish, unpublish, versions and restore,
  top/bottom menu links; editable home-page text, footer text and an announcement banner, published together.
  Page text is a small Markdown subset rendered on the server with every character escaped, and checked again
  in the browser against a short tag list; nothing is written as raw HTML.
- **Visitor analytics:** cookie-free. Per page view: path, country (from Netlify's network), the visitor's
  local hour, referring site name and device type. The IP address and browser details are never stored; a
  visitor is a hash with a random salt that changes daily (old salts deleted). A nightly scheduled function
  adds each finished day to daily totals and deletes the detailed rows, so raw rows live about a day.
  Do-Not-Track and Global Privacy Control are respected.
- **Isolation:** tests prove a signed-in customer is refused by every admin route, can't read or touch
  another customer's support requests or keys, and that tables of human-written text have no link to relay
  usage.

---

## 11. Self-host (Phase 2)

- **Licence:** a signed string `base64url(payload).base64url(signature)`, **ECDSA P-256**, carrying
  `{lic_id, sub, plan, iat, exp, ver}`.
  - P-256 rather than Ed25519, so plain `openssl dgst -verify` checks it on both Linux OpenSSL and macOS
    LibreSSL, with no extra dependency.
  - The private key exists only in Netlify's environment. The public key ships in the client.
- **Issuing and renewal:** issued when the self-host checkout completes. `exp` = trial end or period end, plus
  3 days of grace. It is re-issued on `invoice.paid` and is not renewed after `customer.subscription.deleted`.
- **Daily revalidation:** the client sends only the licence id and a timestamp to `/api/license/check` and
  caches the answer.
  - Offline: it keeps working on the last good licence until `exp`.
  - Expired: it **fails open** and stops delegating; the agent reads directly.
- **Provider calls:** direct from the script to the customer's own provider, using their key, which never
  leaves their machine. The same `packages/prompts` instructions and the same self-check run locally.
- **Doctor command** (Self-Host Guide step 4) checks: licence, provider key reachability, `jq`, hooks registered.
- **Caveat you should see explicitly:** self-host has no server in the request path, so its licence check is
  necessarily client-side. Someone who edits their local copy can remove it. The protection there is friction
  (minified files) plus the Terms. The **authoritative server-side check** applies to hosted mode, where every
  `/v1/delegate` call checks key, status and balance on the server. This is consistent with your code-protection
  note.

---

## 12. Storefront + onboarding (Phase 3)

- **`index.html`**, using the architecture doc's copy, in this order:
  - hero: the headline you pick (Q8) + the exact caveat line;
  - the trust strip;
  - the 5-step explainer diagram (custom SVG);
  - the "why this is actually safe" section, with its precise claim and caveat;
  - the "Maximum privacy? Self-host instead" secondary call to action;
  - how it works;
  - savings: **our own benchmark**, shown as "up to", with the method;
  - the comparison, from the competitor section;
  - pricing, including the No-refunds notice;
  - the FAQ;
  - the footer and the legal drafts.
- **The sign-in panel lives in the page itself.** Google is the most prominent button; the email path is one
  field away. The trial terms are stated before anyone clicks. No dark patterns.
- **Spotify by name:** off by default. I use the doc's safe wording ("inspired by a proven internal technique
  used at a major tech company"). If you want the name, **legal review is required before publishing**, and I
  will raise it again at that gate.
- **Two-minute onboarding, one screen, three steps:**
  1. **Signed up** with Google (card per Q3). The trial is active.
  2. **One pasted command:** `curl -fsSL https://<site>/install.sh | bash`. **Built 2026-12-06 (task #38):**
     the site publishes `/install.sh` and `/downloads/lessusage-cli.tar.gz` (`scripts/build-cli.mjs`; the
     bundle has the site address built in, and `install.sh` carries its sha256). The installer fetches jq
     1.8.1 from jq's own releases, checked against jq's published checksums, when the computer has none.
     Connecting uses the same Allow page as the apps (`lessusage setup` opens it; nothing is pasted), so
     the one-time-code design below was not needed.
     - The code is single-use with a 15-minute life.
     - It is exchanged server-side for a **freshly minted API key**, written to `~/.config/lessusage` (0600),
       so the key never appears in shell history.
     - The installer detects Claude Code (and later other agents) and installs the plugin, hooks and skills
       with no manual file editing.
  3. **An automatic test delegation** on a bundled ~1,200-line sample file. The console polls and shows the
     **real token-savings number** from that `usage_events` row on the same screen.
- **Benchmark harness (`bench/`):** fixed questions over 2–3 public open-source codebases, with the
  distribution of savings published, method included (Q9).
- **Live Stripe keys:** not switched in this phase. Your explicit go-ahead is required.

---

**Done 2026-12-05 (Phase 3, first part):**
- **Benchmark** (`bench/run.mjs`, tasks in `bench/tasks.mjs`, results in `bench/RESULTS.md` and
  `bench/results/latest.json`): 21 fixed tasks (18 questions about large files, 3 new files) on Express 5.1.0,
  Commander 14.0.0 and Axios 1.10.0 from the npm registry, through the relay's own code with its default model
  choice. Tokens counted with Anthropic's token counter for Claude Opus 5.5; every answer checked against facts
  in the code. Result: 21/21 correct, median 96% fewer tokens in the agent's chat (87% to 99%), median 3.5 s,
  $0.18 of AI work against $1.39 of Opus tokens. Total spend on runs: about $0.60. The site build fills the
  home page's figures from `latest.json`, so a new run updates the website on the next deploy.
- The run found the small model sometimes wrote a wrong path prefix (`src/adapters/http.js`); the relay now
  puts the real path back (`fixAnswerPaths`), and the rerun had none.
- **Storefront** (`site/index.html`): how it works, measured savings with the method and every task, supported
  apps, why it's safe, with/without comparison, pricing (from the admin pricing settings), own AI key, FAQ.
  Spotify is not named.
- **Legal drafts** (migration 0011): Terms of Service, Privacy Policy and Acceptable Use Policy as
  **unpublished** Website pages (`/p/terms`, `/p/privacy-policy`, `/p/acceptable-use`), each marked as a draft
  with `[TO CONFIRM: …]` where the owner or a lawyer must decide (legal name and address, contact email,
  governing law, credit expiry, record-keeping period, GDPR/CCPA wording). Terms §8 is the No-refunds notice
  word for word (tested). They appear in the footer once published from the admin area.
- **First saving** on the Overview: while the welcome checklist is up, the page checks every 8 s (only while in view, up to 30 min); the first request swaps in an "It works: your first saving" card (tokens read, tokens returned, % fewer, cost) until dismissed. A stepped-aside first request shows why instead.

## 13. Phase 4 — additional agents · Phase 5 — MCP connector

- **Phase 4.**
  - A written research spike per agent, taken only from each agent's own official docs (Codex CLI, Gemini CLI,
    Copilot CLI, Cursor, Cline, Windsurf, Amazon Q).
  - Output: `docs/research/agents.md` with the confirmed hook/extension surface and its pattern (A or B).
  - Then build adapters only where confirmed. Each calls the same `bin/bulk-read` and `bin/code-write`.
  - The "Antigravity" cell is not built until verified.
  - Needs network access to those docs sites.
  - **Built 2026-12-06** (findings in `docs/research/agents.md`):
    - GitHub Copilot CLI: tools, plus a `view` read hook when Node is installed (a crashed Copilot
      hook blocks the tool, so it needs a runtime that won't move).
    - Cline: tools only (a Cline hook that cancels a read stops the whole task).
    - Kiro (was Amazon Q Developer CLI): tools in the editor and CLI, plus a `read_file` hook for the
      CLI on Mac and Linux.
    - Antigravity (verified from its own docs): tools, plus a `read_file` hook on Mac and Linux with
      Node.
    - Copilot's and Kiro's read tools have no documented line range, so their hook stops a large file
      once and lets the next read of it through.
    - The Claude desktop add-on offers all of these on the Allow page; the editor extension sets up
      whichever it finds. Migration `0012_more_agents.sql` lets them connect.
- **Phase 5.**
  - The doc's MCP server (`delegate_read`, `delegate_write`) calling the identical `/v1/delegate` with the
    same per-user key. This covers Claude Desktop and Claude Code over stdio.
  - **Flag:** Claude.ai *web* connectors need a *remote* MCP server (HTTP + OAuth), not stdio. I would add a
    remote MCP endpoint as one more Netlify Function using Auth0 as the OAuth server. It is the same relay and
    the same billing, but it is a new endpoint, so I'll confirm before building it.
  - Surfaces with no tool-calling at all are flagged to you, not worked around.
  - **Built 2026-12-06: the GitHub connector** (approved with one condition: an owner on/off switch).
    Findings in `docs/research/phase5.md`.
    - **Switch:** admin area → Features (`features.manage`, owner has it), stored in `app_settings`
      `features`, off by default, read within 30 s everywhere. Off means `/mcp` and the sign-in
      addresses answer 404, the console hides the page, and nothing is deleted.
    - **Sign-in for chat apps:** our own small OAuth 2.1 server rather than Auth0 (Auth0's free tier
      and no custom domain made its dynamic registration a poor fit). Dynamic client registration,
      PKCE S256 only, public clients only, one-time codes (5 min) hashed with the pepper, and an Allow
      page in the console that names the app and the site it returns to. The token is an ordinary
      Less Usage access key named "<app> (connector)", so it is listed, revocable and metered like
      any other; signing the same app in again replaces it. Migration `0013_github_connector.sql`.
    - **GitHub:** a GitHub App the owner registers (free). Which installations a customer may use
      comes only from `GET /user/installations` with their own GitHub sign-in (never an id from a
      link); that token is revoked straight away. Each read makes a one-hour token limited to one
      repository and read-only contents. Only account names and installation ids are stored.
    - **`/mcp`:** stateless Streamable HTTP (JSON responses). Tools `list_repositories`,
      `list_files`, `read_lines` (free) and `ask_about_files` (the same relay handler as
      `/v1/delegate`, so the same checks, prices and metering; deadline 20 s to leave time for
      GitHub). Secret-looking files are never listed, read or sent. Limits: 64 files, 1 MB each,
      4 MB in all.
    - **Local:** `scripts/dev-stack.mjs` starts a stand-in GitHub serving `tests/fixtures/demo-shop`.
    - **Owner steps before customers can use it:** register the GitHub App and put
      `GITHUB_APP_CLIENT_ID`, `GITHUB_APP_CLIENT_SECRET`, `GITHUB_APP_PRIVATE_KEY` and
      `GITHUB_APP_SLUG` in Netlify; then switch it on. The Features page lists anything missing.

---

## 14. Security baseline (every phase)

- **HTTPS, set per path in `netlify.toml`:**
  - HSTS: 2 years, includeSubDomains, preload.
  - A strict CSP with no inline scripts: `default-src 'self'`; Stripe allowed only on `/checkout` and billing
    pages; `frame-ancestors 'none'`; `base-uri 'none'`; `form-action` limited to self and the auth domain.
  - `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy`, COOP.
- **Fonts are self-hosted** (Plus Jakarta Sans, and Inter for the wordmark), so there is no third-party request
  on page load.
- **No secrets in shipped files:** the build-time scan above, plus gitleaks in CI. `.env*` is git-ignored and
  never published.
- **CI:** rate limiting is tested; `npm audit` + Dependabot; `shellcheck` on every client script; typecheck +
  tests on every push.
- **Key and session handling:** API keys are hashed and revocable; sessions are revocable; admin MFA; the audit
  log is immutable; abuse blocking is in place.
- **Operations:** Neon point-in-time restore for backups, and a runbook (rotate the pepper and keys, incident
  steps).

---

## 15. Design direction

**Brand.** Taken from the LDS kit, with the name and mark replaced completely by Less Usage.
- Kept as is:
  - Star canvas `#F8F9FA`;
  - navy bands `#1E3A8A` / `#172554`;
  - green accent: mint `#6EE7B7` on dark grounds, emerald `#065F46` on light;
  - amber `#B45309` reserved for the primary call to action and the focus ring;
  - Plus Jakarta Sans;
  - 14 px / 10 px radii, the soft slate shadow, the faint line grid on bands, and quiet motion that respects
    `prefers-reduced-motion`.
- **New mark**, built on the kit's construction grid (x unit, 0.5x clear space, a two-line wordmark flush with
  the plate — **LESS / USAGE** — outlined Inter Bold/Light, green dot).
  - Concept: a wide band of lines passes through a gate and leaves as one thin mint line. It shows the product
    (a large read in, a small answer out) and is a deliberate sibling of the LDS arrow-through-letters device.
  - I'll show you 2–3 mark concepts before applying one.
- **Console (customer + admin): an enterprise-console feel** (the gravity of the Azure portal or Oracle Cloud
  Console, with Linear-level finish).
  - A **fixed left sidebar holds every module and list**, as you asked: Overview, Usage, API Keys, Wallet,
    Billing & Plan, Provider & Model, Install & Agents, Self-host License, Settings, Docs. The admin console
    lists Customers, Credits Ledger, Audit Log, Abuse, Tickets, Reports.
  - The sidebar is grouped, collapsible and fully keyboard-navigable.
  - The top bar has breadcrumbs, a permanent **TEST MODE** badge while Stripe is in test, and the account menu.
  - Data tables use tabular figures, right-aligned numbers and sticky headers.
  - The docs use the same sidebar.
- **Deliberate deviations from the kit** (yours to veto):
  - A monospace face (JetBrains Mono, self-hosted) **only** for code, commands and API keys.
  - I fix the kit's failing contrast pairs inside the product (for example, a mint focus ring on navy instead
    of 2.1:1 amber) to meet WCAG 2.2 AA.

---

## 16. Phase sequence and demo gates

| Phase | Build | Gate (I stop and show you real requests) |
| --- | --- | --- |
| **0** | Scaffold + CI → prompts + Anthropic adapter → relay with env key → `bulk-read`/`code-write` → plugin (hooks + skills) → zero-retention test → latency measurement | A real file over 350 lines: the hook blocking a Read in a real `claude` session, `bulk-read` answering through the hook **and** by hand in a plain terminal, tokens saved, latency against the Netlify cap |
| **1** | Migrations → brand mark + design system + console shell → Auth0 BFF → Stripe setup + checkout with the notice → webhooks → wallet with holds → per-user keys → dashboard → cancellation gating + both tests + a real test-clock run | Sign-up → console with real tiles and chart, both halves of item 12, Stripe in test mode (screenshots and a short recording) |
| **1.5** | Admin: search, ledger, audit log → profile, abuse, tickets, notes, reports | Admin actions with their audit rows |
| **2** | Licence signing + revalidation + self-host client + doctor | A self-host delegation with nothing touching our servers; licence lapse failing open |
| **3** | Storefront, polished auth, two-minute onboarding, benchmark, legal drafts | The full public journey; **legal flag** for any company naming |
| **4** | Research spike → adapters | Findings doc first, then a working adapter |
| **5** | MCP connector | A delegated read from Claude Desktop |

Commits go to `claude/upbeat-faraday-udaty6` in `levantsolutions/lds` only.

---

## 17. Access I need (this container's network reaches only package registries)

| When | What | How |
| --- | --- | --- |
| Phase 0 | Anthropic API key | Secure credential form for `api.anthropic.com` (never pasted in chat), plus allowing that host |
| Phase 1 | Auth0 tenant (US): Google + Database connections, a Regular Web App | Domain/client id in Netlify env; client secret in Netlify env only. Allow the tenant host here for end-to-end tests |
| Phase 1 | Stripe account in **test mode** | Test secret key via the credential form (`api.stripe.com`); publishable key is public |
| Phase 1 | Neon project, US East (Ohio) | Connection string goes **only** into Netlify env vars; I use local Postgres here |
| Phase 1 | Netlify site connected to `levantsolutions/lds`, branch deploys on | You connect it in the Netlify UI; I supply `netlify.toml`. I'll need the branch-deploy hostname allowed for live tests |
| Phase 3 | DNS for `lessusage.com` (+ `auth.lessusage.com` for Auth0) | Your registrar |
| Phase 4 | Docs sites for each agent | Allowed hosts, exact names |

I will propose each network/credential change through the environment tools at the moment it is needed; you
approve each one in a prompt.

---

## 18. Open questions (cost / security / data retention)

1. **Default delegation model.**
   - Recommended: **Claude Haiku 5.5** ($0.10 / $0.50 per MTok) for `bulk-read`, and **Claude Sonnet 5.5**
     ($2 / $10) for `code-write` generation, with Haiku 5.5 running the self-check. Users can switch.
   - The architecture doc's "Claude Sonnet 5, high effort" as the default for everything would cost about 20×
     more per read and runs slower, which raises the timeout risk.
2. **Pay-as-you-go price.** Item 9 says to charge "actual provider cost"; the Pricing section says provider cost
   plus a 20–30% margin.
   - Recommended: provider cost **+25%**, minimum top-up **$5**.
3. **How the trial starts.**
   - (A) Recommended, and matches the Phase 3 onboarding: **no card at sign-up**. The trial is created
     server-side, a card is added via Stripe Checkout before the trial ends, and the No-refunds notice and
     acknowledgement come before any card field. With no card at trial end, Stripe ends the subscription and
     the client fails open.
   - (B) Card required up front: more friction, much lower abuse.
   - Trial usage allowance from our pooled key: recommended **$3/month**. The doc's $10 example is a large
     abuse surface for no-card accounts. It comes with daily caps and abuse flags.
4. **Other non-success responses** (`insufficient_balance`, `invalid_key`, relay down): recommended **fail open**
   with a visible one-line notice ("Less Usage paused — wallet empty, top up at …"), the same as
   `subscription_inactive`. The agent is never blocked.
5. **Data retention at the provider.** The pooled Anthropic key falls under Anthropic's standard API retention
   unless your organisation has a zero-data-retention agreement with Anthropic.
   - Do you have one, or want to pursue one? This changes how strong the FAQ and Terms wording can be.
6. **`past_due`** (a payment failed while Stripe retries): recommended **keep serving** during Stripe's retry
   window, and block on `unpaid` and `canceled`.
7. **Password step location.** With Universal Login, the password field lives on Auth0's hosted page (branded as
   Less Usage; ideally at `auth.lessusage.com`, which may need a paid Auth0 plan). `index.html` holds the
   Google button and the email field that hands off.
   - Is that acceptable? Putting the password field literally on `index.html` would need Auth0's embedded
     login, which Auth0 discourages.
8. **Hero headline**, from the three options in the doc.
   - Recommended: *"We built this so we can't see your code."*
   - Its "up to 90%" is replaced by our own benchmark figure once measured.
9. **Benchmark.** May I clone 2–3 public open-source repositories (not from your GitHub account) and spend
   roughly $5 of API usage on the benchmark?
10. **Admin accounts.** Require MFA? Recommended yes. Also: which email(s) should be the first `superadmin`?
11. **Legal entity.** Is Less Usage operated by **Levant Digital Solutions Inc.** (footer, Terms, Stripe
    statement descriptor), or by another entity? Governing law is a placeholder until counsel decides.

---

## 19. Phase 0 build notes (verified against Claude Code 2.1.336)

- **Layout.** The client is one self-contained plugin folder, `client/plugin/` (`bin/`, `lib/`, `hooks/`, `skills/`,
  `.claude-plugin/plugin.json`), inside a local-directory marketplace, `client/.claude-plugin/marketplace.json`.
  The same `bin/` scripts are what a plain terminal runs. `client/install.sh` copies the marketplace to
  `~/.lessusage/marketplace`, links the commands into `~/.local/bin`, then runs `claude plugin marketplace add` and
  `claude plugin install lessusage@lessusage` (verified in an isolated home: installed, user scope, enabled).
- **PATH.** Claude Code puts an installed plugin's `bin/` on the Bash tool's PATH, so `bulk-read` works inside
  sessions even before the installer's PATH step.
- **Hook contract.** A block is `{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"deny",
  "permissionDecisionReason":…}}`. The hooks never return `allow`, so the user's own permission rules always apply.
  One-time notices use `systemMessage`.
- **`claude plugin validate`** passes. Warnings to close later:
  - no icon (Phase 3, with the logo);
  - the claude.ai plugin directory refuses plugins with a `bin/` folder. This only matters for a future directory
    listing; the Phase 5 connector is an MCP server and is unaffected.
- **Plugin `userConfig`** can prompt for values when the plugin is enabled and keep sensitive ones in the OS
  keychain. Only hooks receive them (`CLAUDE_PLUGIN_OPTION_<KEY>`), not the Bash tool, so the access key stays in
  `~/.config/lessusage/config` (mode 0600) for now. It's worth revisiting for the Phase 3 two-minute onboarding.
- **Node 22 quirk.** `node --check` passes a broken `.js` file that uses `export`. `code-write` therefore checks a
  `.js` file as both an ES module and CommonJS.
- **Netlify timeout.** The docs give 60 s; `@netlify/functions` 6.1.2 hard-codes 30 s. Decision: design against
  30 s. The relay gives up at 25 s (`LESSUSAGE_DEADLINE_MS`), leaving 5 s to log and answer; the client waits up
  to 40 s (`LESSUSAGE_TIMEOUT`). To confirm the real figure on the first real deploy, before Phase 3.
- **Large reads are split (after the first proof run).** Haiku 5.5 charges 5× more per token once a prompt
  passes 100,000 tokens. Reads estimated over 90,000 tokens (`LESSUSAGE_PART_TOKENS`) are split at line
  boundaries into even parts, read at the same time (at most 10, `LESSUSAGE_MAX_PARALLEL_PARTS`), and the
  answers are combined by one more Haiku call. If combining fails or time is short, the part answers are joined
  as they are. If any part fails, the whole request fails (an answer missing a part could mislead), and the
  other parts are cancelled. Part readers run at medium effort (`LESSUSAGE_EFFORT_BULK_READ_PART`): at low
  effort, a part given a two-part question whose first half wasn't in its lines answered "nothing relevant"
  even when the second half was there (0 of 4 real reads right; 4 of 4 at medium, for about 8% more per read).
  Single reads and the combining step stay at low.
- **Block message by size.** Up to 256 KB, Claude's alternative to bulk-read is reading the whole file, so the
  message names bulk-read as the tool for any question about the file. Over 256 KB, Claude Code itself refuses to
  open the file whole, so its alternative is searching. The hook lets that whole-file Read through, so Claude Code's
  own refusal sends Claude to Grep, which is cheapest for a narrow question (blocking it cost 1.76× on the
  10,790-line file). A read of more than 350 lines of such a file is still blocked; that message says Grep is
  cheapest for one exact name and bulk-read is for questions that need much of the file. The bulk-reader skill's
  description says the same, because Claude reads it when choosing a skill: with the earlier wording, Claude chose
  bulk-read on its own for a narrow question about the 10,790-line file in 2 of 3 sessions, at about twice the cost
  of searching.
- **Metering failed and cut-off calls.** Every model call is priced, including one that failed part-way or was
  cut off at the deadline (usage reported so far, or an estimate of the input read, flagged `estimated_cost`).
  Customers pay only for calls that finished, and nothing for a request that failed. Phase 1's usage events
  carry both figures, so our own cost of failures stays visible.
