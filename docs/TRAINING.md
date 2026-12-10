# Less Usage: training

Training for anyone who runs or builds Less Usage. Work through the modules in order; each ends with a short
self-check, and the answers are at the end.

| Module | For | Time |
| --- | --- | --- |
| 1. What Less Usage is | Everyone | 15 min |
| 2. Privacy, promises and policies | Everyone | 20 min |
| 3. The customer journey, hands on | Everyone | 30 min |
| 4. Support playbook | Support staff, owner | 30 min |
| 5. The control panel | Staff, owner | 30 min |
| 6. For developers | Developers (people or Claude sessions) | 60 min |

Procedures referred to as SOP-NN are in `docs/SOP.md`. Decisions referred to as ADR-NNNN are in `docs/adr/`.

---

## Module 1. What Less Usage is

### The 30-second explanation

> AI coding apps like Claude Code read whole files into their chat, and you pay for every line, again at every
> step after. Less Usage hands big files to a smaller, cheaper AI that reads them and sends back only the
> short answer, with line numbers. Your AI app's chat stays small, fast and cheap. In our test, it held 96% fewer
> tokens, and all 21 answers were correct.

### The three pictures (as on the home page)

1. **Your AI app needs a big file.** Normally it copies every line into its chat. In the real example from our
   test, a 632-line file was 7,562 tokens.
2. **A cheaper AI reads it instead.** Less Usage hands the file to a smaller model you choose. It reads every line.
   Nothing is kept.
3. **Your AI app gets just the answer.** A short answer with line numbers, so it can check. In the example: 577
   tokens.

### Words you'll hear

| Word | Plain meaning |
| --- | --- |
| Token | A small piece of text (about ¾ of a word). AI providers charge per token. |
| AI app / agent | The customer's coding assistant: Claude Code, Claude desktop, Cursor, Codex, and others. |
| Relay | Our server that passes the file to the cheaper AI and the answer back. It keeps nothing. |
| Bulk-read | Asking the cheaper AI a question about one or more big files. |
| Code-write | Asking it to write a new file following an example, with a self-check. |
| Hook | A small rule inside the AI app that stops a big whole-file read and suggests Less Usage instead. |
| Fail open | If anything goes wrong, Less Usage steps aside and the app reads the file itself. Coding never stops. |
| Own AI key | The customer's own Anthropic, OpenAI or Google key. Everything then runs on their computer. |
| Prepaid credit | Money added in advance (from $5) that pays for AI work done on our keys. |

### Supported apps

Claude desktop, Claude Code, VS Code, Cursor, Windsurf, OpenAI Codex, Gemini CLI, GitHub Copilot CLI, Cline,
Kiro and Antigravity. The AI that does the reading is the customer's choice: Anthropic today, with OpenAI and Google
built and coming soon.

### What it costs (today)

- **Less Usage itself:** free. No subscription, no card to sign up.
- **With your own AI key:** free. Your AI provider bills you directly, and your files never touch our servers.
- **With our AI:** at cost. Add credit from $5 and pay the AI provider's price, with nothing added.
- The owner can later add a margin or paid plans with settings on the control panel (ADR-0022, ADR-0023).

### Self-check 1

1. In one sentence, why does Less Usage save money?
2. What happens to a customer's coding if our relay is down?
3. What does a customer pay if they use their own AI key?
4. Where does the "96%" come from?

---

## Module 2. Privacy, promises and policies

### What happens to a file (the diagram on `/terms/#files`)

1. **Your AI app asks** a question about a big file.
2. **Less Usage picks up the file**, only from the folders the customer chose. Password and key files are never
   touched.
3. **Passed on, encrypted** through our relay, held in memory for 25 seconds at most and never saved.
4. **The AI reads it and answers.** The AI is Anthropic, OpenAI or Google, under its own data policy.
5. **Only the short answer comes back** to the AI app. The file itself is forgotten.

With **their own AI key**, step 3 is skipped: the file goes straight from the customer's computer to their
provider.

### What we keep, and what we never keep

| We keep (numbers only) | We never keep |
| --- | --- |
| When a request happened | Files or their content |
| Which AI model | File names |
| How many tokens | Questions |
| What it cost | Answers |

This is tested automatically on every change: a test sends marked text through the relay and fails if the
marker appears in any log or database table (ADR-0004).

**What this means for you:** you can never see what a customer sent, and you must never say you can. If a
customer asks "can you check what went wrong with my file?", the answer is that we can't, because it isn't
stored. We can see the time, model, size and any error code.

### The AI provider's own policy

Our relay keeps nothing, but the AI provider reads the file to answer it, and its own retention policy applies.
We have no zero-data-retention agreement with Anthropic (ADR-0021). Say this plainly if asked; it's in the Terms,
section 9.

### No refunds

The canonical wording is in `site/_partials/no-refunds.html` and appears word for word on the home page,
checkout, billing and in the Terms (section 6). Don't paraphrase it in a way that changes its meaning, and
never promise a refund. A refund is a rare exception the owner agrees to (SOP-06).

### Acceptable use, in short

Customers may not:
- break the law or anyone else's rights (copyright, privacy);
- send malware, or try to break into, overload or disrupt Less Usage or anyone else's systems;
- get around limits, payments or promotions, for example by opening several accounts;
- copy, resell or rebuild Less Usage, or share their account's keys with others;
- break the usage policies of the AI provider that answers.

Breaking these can lead to suspension or a ban (SOP-07). The full text is in the Terms, section 10.

### Self-check 2

5. A customer asks you to look at the file they sent yesterday. What do you say?
6. With their own AI key, does a customer's file pass through our servers?
7. Which policy covers what Anthropic does with a file it reads?
8. Can you promise a customer a refund if they're unhappy?

---

## Module 3. The customer journey, hands on

Do this yourself with a test account, ideally on a spare computer or a fresh user account.

1. **Website:** open `https://lessusage.netlify.app`, click **Continue with Google** or enter an email. No card.
2. **Your account → Overview:** a three-step welcome checklist:
   1. **Add Less Usage to your AI app.** **Get Less Usage** offers three choices:
      - **Claude desktop:** download `less-usage.mcpb` and double-click it. Claude asks to install it and to
        choose the folders it may read.
      - **VS Code, Cursor, Windsurf:** download `less-usage.vsix`. **Extensions → … → Install from VSIX…**
      - **Claude Code in a terminal:** copy the one-line command and paste it into a terminal (Mac, Linux, or
        Windows with Git Bash or WSL).
   2. **Choose how to pay for the AI work:** **Add credit** (from $5, test mode today), or **Use my own AI key**.
   3. **Ask your AI**, for example: "Use Less Usage to explain how sign-in works in this project."
3. **Browser:** the first time, the app opens an **Allow?** page. Click **Allow**. The app gets its own key, with
   nothing to copy. The Allow page may offer to turn on other apps it found on the same computer.
4. **Your account → Overview:** after the first request, an "It works: your first saving" card shows tokens
   read, tokens returned and the cost.
5. **Your account → Usage:** request by request, with the chart of tokens with and without Less Usage. The
   "without" line is an **estimate**, and is labelled as one.
6. **Your account → AI model:** pick the provider, model and effort.
7. **Your account → Connected apps:** switch any app off at once.
8. **Your account → Help & support:** open a request; it appears in the control panel's **Support**.

**Turning it off:**
- **Connected apps → Switch off** stops an app at once.
- Uninstalling the editor extension also removes the settings it added to other apps.
- In Claude desktop, remove the add-on in **Settings → Extensions**.

### Self-check 3

9. Does a customer ever copy or paste a key?
10. Where does a customer switch off one app?
11. Why is the "without Less Usage" line marked as an estimate?

---

## Module 4. Support playbook

Answer in plain English and use numbered steps that start with where to click. Never ask for code or files (SOP-03).

| The customer says | What's going on | What to answer |
| --- | --- | --- |
| "It's not saving anything." | Small files aren't sent (fewer than about 350 lines), or the app read only part of a file, or the app isn't connected. | 1. **Your account → Connected apps:** check the app is listed and on. 2. Ask about a big file, for example "Use Less Usage to explain …". 3. **Usage** shows each request. If nothing shows, reconnect: in the app, **Connect → Allow**. |
| "Claude desktop says the add-on isn't from a verified developer." | We don't pay for code-signing yet (ADR-0015). | That's expected. It's our add-on from our website; click **Install**. |
| "The Allow page warned me about a different network." | The request to connect came from a different internet connection than the browser. | If you just clicked **Connect** in your own app (for example on a VPN or a work network), it's safe to allow. If you didn't, click **Don't allow**. |
| "It says Less Usage paused: out of credit." | Prepaid credit is used up. The app reads files itself meanwhile. | **Your account → Prepaid credit → Add credit**, or **Use my own AI key** (free). |
| "It says provider busy / try again." | The AI provider is slow or down, or another request is holding your credit for a moment. | Nothing is charged for a failed request. It retries by itself; your app keeps working. |
| "Is it really free?" | Yes, today. | Less Usage is free. With your own AI key, everything is free; with ours, you pay the AI provider's price, nothing added, from credit you add. |
| "Does it work in Claude on the web (claude.ai)?" | Web chat can't see files on your computer. | Use the Claude desktop app, or Claude Code. (A GitHub connector for claude.ai is built but not switched on yet; don't promise a date.) |
| "Which AI does the reading?" | The customer's choice. | **Your account → AI model.** Anthropic now; OpenAI and Google are coming soon. |
| "Can you see my code?" | No. | No. Your files, file names, questions and answers are never stored, and staff can't see them. The page `/terms/#files` shows exactly where your files go. |
| "The answer was wrong." | The cheaper AI can make mistakes; answers carry line numbers so the app can check. | Ask the app to check the lines it was given, or ask a narrower question. You can choose a stronger model under **AI model**. We can't see the question or answer to investigate. |
| "Codex / Cline doesn't seem to use it on its own." | Some apps have no read hook (Codex reads through shell commands; a Cline hook would stop the whole task). They get the tools only. | Ask it directly: "Use Less Usage to …". |
| "I want a refund." | Policy: no refunds (shown before every payment). | Explain the policy kindly. If there's a fault on our side or a double charge, pass it to the owner (SOP-06). Don't promise anything. |
| "Delete my account." | Data request. | Follow SOP-09 and confirm when done. |
| "How do I turn it off?" | | **Connected apps → Switch off**, or uninstall the add-on or extension. |
| "Is my password / Google account safe?" | Sign-in is handled by Auth0; we never see passwords. | We never see your password. Sign-in is handled by our sign-in provider. If a device was lost, we can sign you out of every device (SOP-05). |

**When to hand over to the owner:**
- refunds;
- anything legal;
- press;
- a suspected leak (SOP-18 G);
- requests for data from authorities (SOP-10);
- a customer asking about paid plans or pricing changes.

### Self-check 4

12. A customer says nothing shows on Usage after installing. What are your first two steps?
13. What do you tell a customer whose app says "out of credit"?
14. Which three things should you never ask a customer for?

---

## Module 5. The control panel

### Getting in

- **Owner:** press **Shift+A** on any public page, then use the username and password from Netlify.
- **Staff:** accept the invite email, then sign in with two-step sign-in and open `/admin/`.

You only see what your role allows. Every check also happens on the server.

### Tour (do each with a test account)

| Page | Try this | Procedure |
| --- | --- | --- |
| Dashboard | Read today's numbers. | SOP-01 |
| Customers | Find your test account; read its usage, keys, history. | SOP-04 to SOP-09 |
| Support | Reply to the request you opened in module 3; add an internal note; close it. | SOP-03 |
| Payments & finance | See money in, AI cost, margin. | SOP-02 |
| Plans | Look, don't change: the "Charge for plans" switch is off on purpose. | SOP-12 |
| AI usage pricing | Look at the margin (0%), top-ups, promotion. | SOP-11 |
| Features | See the GitHub connector switch and what it still needs. | SOP-14 |
| Reports | Pick a date range; download a CSV (audited). | — |
| Safety | Read any flags. | SOP-08 |
| Audit log | Find the actions you just did. | SOP-18 E |
| Website pages, Home text & banner | Edit a draft; don't publish. | SOP-15, SOP-16 |
| Visitors | See page views (no cookies, no IPs). | — |
| Team & roles | See the starting roles and the 26 permissions. | SOP-17 |

### Permissions in one look

- **Customers:** view, notes, sign out, password reset, keys, status, delete.
- **Support:** view, reply, manage.
- **Payments:**
  - view;
  - cancel or resume plans;
  - adjust credit;
  - refund (moves real money);
  - change prices and promotions.
- **Reports:** reports, finance, CSV downloads.
- **Safety:** see flags, manage flags and blocked addresses, see the audit log.
- **Website:** edit drafts, publish, analytics.
- **Team:** manage staff. **Features:** switch features.

Give each person the fewest permissions their job needs.

### Self-check 5

15. Where do you see who changed the AI price last week?
16. Which permission lets someone refund a payment, and why is it special?
17. Can a staff member act on their own account or on the owner's?

---

## Module 6. For developers

### The shape of the system

```
AI app on the customer's computer ──(HTTPS)──► Netlify Functions: relay POST /v1/delegate ──► AI provider
 (add-on, extension, terminal plugin)            checks key, credit, limits; holds;           (Anthropic; OpenAI
                                                 splits big reads; settles; metadata only      and Google ready)

Website, console, control panel ──► Netlify Functions /api/* ──► Neon Postgres (metadata only)
 (static files, strict CSP)                                  ├─► Auth0 (sign-in)
                                                             ├─► Stripe (test mode)
                                                             └─► EmailJS (emails, when set)
```

With their own AI key, the customer's app calls their provider directly. It only checks a signed 7-day licence
with us daily.

### One request, step by step (`packages/core/src/delegate.ts`)

1. Size guard on the request body.
2. Authenticate the `lu_` key (stored only as an HMAC with the pepper).
3. Rate limit per user: 30 a minute, bursts of 10.
4. Account check: active, not suspended. Plans are checked only when charging is on.
5. Hold the worst-case cost on prepaid credit (or the promotion), with the wallet row locked.
6. Call the provider through its adapter. Reads over about 90,000 tokens are split into parts read at the same
   time, then combined. Code-write runs a self-check, with one retry.
7. Settle: write the `usage_events` row (metadata), charge the real cost, release the rest of the hold.
8. Answer. The content goes out of scope; nothing is written anywhere.

Every failure returns a machine `code` and a plain-English `message`, and the client fails open.

### Repository tour

See `docs/HANDOFF.md` §11 for the folder table. Start with:
- `packages/core/src/delegate.ts`
- `packages/providers/src/catalog.ts`
- `packages/core/src/admin/router.ts`
- `site/index.html`
- `scripts/build-site.mjs`
- `client/node/src/`

### Run it

1. **Terminal:** `npm ci`.
2. **Terminal:** start Postgres, then `LESSUSAGE_AUTH0_DOMAIN=http://localhost:8899/ node scripts/dev-stack.mjs`.
   Open `http://localhost:8888`; the stand-in sign-in accepts any test email.
3. **Terminal:** `npm run check`: audit, typecheck, 403 tests, 69 terminal-plugin tests, shell lint.
4. **Terminal:** `npm run build`: builds `dist/`, the add-on, the extension and the terminal bundle, and scans every
   shipped file for secrets.

### Rules the code must keep (break one and CI or the owner will stop you)

- **No content in any log, file or table.** The logger has a closed schema. Never log provider error bodies.
  Run `tests/retention/` with a real key after touching the relay.
- **No secrets in shipped files.** The build scan and gitleaks enforce it.
- **No inline scripts or styles** (CSP). Use classes, or SVG attributes.
- **No live Stripe keys.** The guard refuses them; lifting it needs the owner.
- **0 audit findings.** Prefer writing small code over adding a dependency.
- **Plain English** in every message a customer sees, with a `code` for machines.
- **Database changes** go in a new numbered migration; never edit an old one.
- **No new paid service**, and no other repository, without the owner.

### Common tasks

| Task | Where |
| --- | --- |
| Change a price shown on the site | Don't hard-code it. Use `{usage_price}`, `{topup_min}` and similar placeholders filled from `/api/site` (`site/scripts/lib/pricing.ts`). |
| Text that differs when plans are charged | `data-if-free` / `data-if-paid` attributes. |
| Add a model | `packages/providers/src/catalog.ts` and the price table in `pricing.ts` (with the "as of" date). |
| Add a provider | A new adapter in `packages/providers/src/`, behind the `ProviderAdapter` interface; a server key in Netlify. |
| Add a supported app | `client/node/src/` (setup per app), the Allow page's offer list (migration), `docs/research/agents.md`. |
| Add a control-panel action | `packages/core/src/admin/` with a permission from `rbac.ts` and an audit row, plus a test. |
| Update home-page benchmark numbers | Run `bench/run.mjs` (costs a little real API money; ask first). The build reads `bench/results/latest.json`. |

### Self-check 6

18. Name three things the relay does before it calls the provider.
19. Where do you put a new database change?
20. A page needs a coloured box. Why can't you write `style="…"` on it?

---

## Answers

1. A cheaper AI reads the big file and sends back only a short answer, so the expensive AI's chat holds far fewer
   tokens.
2. Nothing stops: Less Usage fails open and the app reads the file itself.
3. Nothing to us. Their AI provider bills them directly.
4. Our own benchmark: 21 real tasks on three public open-source projects, counted with Anthropic's token
   counter, every answer checked (`bench/RESULTS.md`).
5. We can't: files and questions are never stored. We can see when it happened, the model, sizes and any error.
6. No. It goes straight from their computer to their AI provider.
7. The AI provider's own data policy (Terms, section 9).
8. No. The policy is no refunds; exceptions go to the owner (SOP-06).
9. Never. The Allow page gives the app its own key.
10. **Your account → Connected apps.**
11. Because the large read never happens with Less Usage, so the "without" number is reconstructed from the
    file's size.
12. Check **Connected apps** for the app; ask them to ask about a big file using "Use Less Usage to …". If still
    nothing, reconnect with **Connect → Allow**.
13. Add credit on **Prepaid credit**, or switch to their own AI key (free). Their app keeps working meanwhile.
14. Their code or files, their AI key, and their password.
15. **Control panel → Audit log.**
16. `billing.refund`. Once payments are live, it moves real money.
17. No. Staff can't act on themselves, the owner or other staff.
18. Any three of: checks the body size, checks the key, applies the rate limit, checks the account, takes a hold on
    credit.
19. A new numbered file in `db/migrations/`.
20. The Content Security Policy forbids inline styles. Use a CSS class in `site/styles/`.
