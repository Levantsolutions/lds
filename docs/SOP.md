# Less Usage: standard operating procedures

How to run Less Usage day to day. Each procedure says who may do it (the permission on **Team & roles**), the
steps, and how you know it's done. The owner has every permission.

Where things are:
- **Control panel:** press **Shift+A** on any public page (owner), or sign in and open `/admin/` (staff).
- **Netlify, Neon, Auth0, Stripe:** the owner's accounts.
- Every setting is explained in `docs/RUNBOOK.md`; how the product works is in `docs/TRAINING.md`.

**Golden rules for everyone:**
1. We never have a customer's files, questions or answers. Never ask a customer to send code or files to us, and
   never promise to "look at what was sent". There is nothing stored to look at.
2. No refunds is the policy. A refund is a rare exception (SOP-06), never a promise.
3. Never paste a secret (key, password, database address) into a ticket, chat, email or document.
4. Payments stay in Stripe **test mode** until the owner gives an explicit go-ahead (SOP-20).
5. Every action in the control panel is recorded in the **Audit log** with your name.

---

## Routine

### SOP-01 Daily check (5 minutes)

**Who:** owner or anyone with `support.view` and `reports.view`.

1. **Browser:** open `https://lessusage.netlify.app/v1/health`. Expect `{"ok":true,...}`.
2. **Browser:** open the home page. Expect it to load with the numbers (96% fewer tokens etc.).
3. **Control panel → Dashboard:** look at sign-ups, requests, money in and open support requests.
4. **Control panel → Support:** answer anything **open** (SOP-03).
5. **Control panel → Safety:** review any new flags (SOP-08).

**Done when:** health is ok, no support request is older than one working day, no flag is unreviewed.

### SOP-02 Weekly check (15 minutes)

**Who:** owner.

1. **Neon → the project → Monitoring:** check storage and compute against the free tier. If storage is above
   about 70% of the limit, tell the developer; nothing new is paid for without the owner's decision.
2. **Netlify → your team → Usage & billing:** check function time, bandwidth and build minutes.
3. **Auth0 → Dashboard:** check monthly active users against the free tier.
4. **Control panel → Audit log:** skim the week's staff actions. Anything unexpected → SOP-17 (E).
5. **Control panel → Payments & finance:** look at money in, AI cost and refunds.
6. **GitHub → levantsolutions/lds → Actions:** the latest run is green. **Security → Dependabot:** no open alerts.

**Done when:** every allowance has room, the audit log has no surprises, CI is green.

---

## Customers and support

### SOP-03 Answer a support request

**Who:** `support.view` + `support.reply` (assigning: `support.manage`).

1. **Control panel → Support:** open the oldest **open** request.
2. Read the customer's history on the right. Their usage, plan and recent errors are there as metadata. Their
   files and questions are **not**, and never will be.
3. Find the matching answer in `docs/TRAINING.md`, module 4 (common questions). Use a **saved reply** if one fits.
4. Write the reply in plain English, with no jargon. Steps are numbered and each starts with where to click (for
   example "**Your account → Connected apps:** …").
5. Choose the status:
   - **waiting:** you asked the customer something (sending a reply sets this by default);
   - **closed:** it's solved;
   - **open:** you still owe them something.
6. Need a colleague? Add an **internal note** (never shown to the customer) and assign the request.

**Done when:** the customer has a reply. They see it on their **Help & support** page, and by email once EmailJS
is set up.

**Never:** ask for code, files, screenshots of private code or their AI key. Ask only for what they see on
screen (the message in their app), the app name and the time it happened.

### SOP-04 Add or remove prepaid credit

**Who:** `credits.adjust`.

Use it for a goodwill credit, to fix a mistake, or to give a test balance.

1. **Control panel → Customers:** search by email, ID or Stripe ID; open the customer.
2. **Prepaid credit → Add or remove:** enter the amount (up to $1,000; a negative amount removes credit, and the
   balance can never go below zero).
3. **Reason:** write why. It is kept in the customer's history and the audit log.
4. Confirm.

**Done when:** the new balance shows and the audit log has the entry.

### SOP-05 Switch off a key, sign a customer out, or reset a password

**Who:**
- switching off a key: `customers.keys`;
- signing a customer out: `customers.sign_out`;
- a password reset email: `customers.password_reset`.

1. **Control panel → Customers →** the customer.
2. Pick the action:
   - **Keys / Connected apps → Switch off:** a lost laptop, or a key that may be misused. It stops at once; the
     customer reconnects with **Connect → Allow**.
   - **Sign out everywhere:** a shared or stolen computer.
   - **Send password reset:** for email-and-password accounts only. Google accounts reset with Google.

**Done when:** the action shows on the customer's page and in the audit log.

### SOP-06 Refund a payment (exception only)

**Who:** `billing.refund`. **This moves real money once payments are live.**

The policy is no refunds; the notice is shown before every payment. Refund only when the owner agrees: for
example a double charge, a charge after a fault on our side, or where the law requires it.

1. **Owner:** agree the refund in writing (an internal note on the support request is enough).
2. **Control panel → Customers →** the customer **→ Payments:** pick the payment.
3. **Refund:** enter the amount (part or all) and **What happened** (the reason). For a top-up, also tick to
   remove the same amount of unused credit, so the money isn't returned twice.
4. Confirm.
5. **Control panel → Support:** tell the customer, without promising refunds in future.

**Done when:** the payment shows **Refunded**, and the refund appears under **Refunds** and in the audit log.

### SOP-07 Suspend, ban or reactivate an account

**Who:** `customers.status`.

- **Suspend:** temporary, for example during an investigation or a payment dispute.
- **Ban:** for serious or repeated misuse (`docs/TRAINING.md`, module 2, acceptable use).

1. **Control panel → Customers →** the customer **→ Status.**
2. Choose **Suspended** or **Banned** and write the reason. The customer is signed out and their keys stop. Their
   coding tool keeps working, without the savings (fail open).
3. To undo it, choose **Active**.

**Done when:** the status shows and the audit log has the reason.

### SOP-08 Review a safety flag

**Who:** `abuse.view` (resolving: `abuse.manage`).

1. **Control panel → Safety:** open the flag. It shows unusual patterns (request bursts, many sign-ups from one
   place, failed payments), all as metadata.
2. Look at the customer's usage (SOP-03, step 2).
3. Decide:
   - **Nothing wrong:** resolve the flag with a note.
   - **Misuse:** switch off the keys (SOP-05) or suspend (SOP-07), then resolve with a note.
   - **Repeated sign-ups after a ban:** add the address to **Blocked addresses** (stored only as a keyed hash).

**Done when:** the flag is resolved with a note.

### SOP-09 Close or erase an account (customer asks to delete their data)

**Who:** `customers.delete`.

1. **Control panel → Customers →** the customer. If a plan will still renew, cancel it first (**Cancel plan**).
2. **Erase account:** confirm. This removes their identity, keys, notes and requests. Amounts are kept,
   anonymised, for the books.
3. **Support:** confirm to the customer that it's done. Their files and questions were never stored, so there's
   nothing else to delete.

**Done when:** the customer no longer appears in search, and the audit log has the erase.

Unused prepaid credit on closure: the rule is still *to be confirmed* in the Terms (section 5). Until the owner
decides, ask the owner before erasing an account that has credit left.

### SOP-10 Someone asks for a customer's data (the customer, police, a court)

**Who:** owner only.

1. **Owner:** check that the request is genuine. Get legal advice for anything from an authority.
2. What exists: account email, sign-in method, dates, payments (in Stripe), and usage metadata (when, which AI
   model, token counts, cost). **Content does not exist:** no files, file names, questions or answers.
3. **Control panel → Reports:** download the customer's usage (CSV) if it's needed. Downloads are audited.

---

## Money and settings

### SOP-11 Change the AI price, top-up limits or the free-usage promotion

**Who:** `pricing.manage`.

Today the margin is **0%**: customers pay the AI provider's price with nothing added (ADR-0023).

1. **Control panel → AI usage pricing:** change the margin (percent), the smallest and largest top-up, or the
   free-AI-usage promotion (monthly amount and daily cap). The owner pays the AI provider for any free usage.
2. Read the live preview of the website wording.
3. **Save** and confirm.

**Done when:** the website, checkout and the relay show the new values, which takes about two minutes. The audit
log has the change from and to.

### SOP-12 Switch charging for plans on or off, or edit plans

**Who:** `pricing.manage`. **Owner decision only.**

1. **Control panel → Plans:** edit a plan's name, one line, monthly price, free-trial days and what's included.
   Tick **Offered to customers** to show it. The first offered plan is the one new customers start on.
2. **Save plans.** Each price is sent to Stripe; if Stripe refuses, nothing is saved.
3. **Charge for plans:** switch on or off and confirm.
   - **On:** new sign-ups start the first plan's trial; others choose a plan on **Billing**; the website changes
     its wording by itself.
   - **Off:** Less Usage is free again. Subscriptions already in Stripe are **not** cancelled; cancel them in Stripe
     if wanted.

**Done when:** the home page shows the right wording, about two minutes later.

### SOP-13 Add an AI provider key (OpenAI or Google)

**Who:** owner.

1. **Provider (platform.openai.com or aistudio.google.com):** create an API key and set a monthly spending limit.
2. **Netlify → Site configuration → Environment variables:** add `OPENAI_API_KEY` or `GEMINI_API_KEY`.
3. **Netlify → Deploys → Trigger deploy → Deploy site.**
4. **Developer:** run one real request with each new provider. Until then, keep telling customers "coming soon".

**Done when:** the provider is selectable on the console's **AI model** page and a real request has worked.

### SOP-14 Switch a feature on or off (the Claude.ai GitHub connector)

**Who:** `features.manage`.

1. **Control panel → Features:** the page lists anything still missing (the four `GITHUB_APP_*` settings).
2. **GitHub:** register the GitHub App as described in `docs/PLAN.md` §13. **Netlify:** add the four settings and
   redeploy.
3. **Control panel → Features:** switch it on and confirm. Customers see the page within 30 seconds, and the home page's **Browser** tab swaps "coming soon" for the setup steps within about two minutes.

Switching it off hides the page and stops the connector at once; nothing is deleted.

---

## Website

### SOP-15 Post an announcement banner, or change home-page or footer text

**Who:** `site.edit` + `site.publish`.

1. **Control panel → Home text & banner:** edit the text. Placeholders such as `{usage_price}`, `{topup_min}` and
   `{trial}` fill in from the price settings by themselves.
2. Banner: write the text, choose a tone (info, good, warn) and an optional link.
3. **Publish.** It shows within about two minutes.

To remove the banner, clear its text and publish.

### SOP-16 Publish a website page

**Who:** `site.edit` (drafting), `site.publish` (publishing).

1. **Control panel → Website pages → New page** (or open one). Write in the simple formatting shown on the page;
   raw HTML isn't allowed.
2. Choose its address (`/p/<address>`) and whether it shows in the top or bottom menu.
3. **Save draft**, preview, then **Publish**. **Versions** can bring back an older one.

The main pages (home, Getting started, Questions, Terms of use) are in the code. Changing them is a developer
task (SOP-19).

---

## Team

### SOP-17 Invite staff, set a role, remove someone

**Who:** `staff.manage`. Only the owner can give out `staff.manage` itself.

1. **Control panel → Team & roles → Roles:** use a starting role (Support agent, Finance, Website editor) or
   create one by ticking permissions. Give the fewest permissions the job needs.
2. **Invite:** enter their email and pick the role. They get a one-time link (7 days, works only for that verified
   address) and must use two-step sign-in.
3. **To remove someone:** switch them off on **Team & roles**. Their sessions end at once.

**Done when:** they appear on the team list with the right role, and the audit log has the invite.

---

## Incidents

### SOP-18 Something is wrong

**Who:** owner, with a developer for code issues. Write down what happened, when and what you did (an internal
note or a doc). Keep secrets out of it.

**(A) The site shows `{"error":"usage_exceeded"}` everywhere.**
Netlify paused the site because an allowance ran out.
1. **Netlify → your team → Usage & billing:** see which allowance ran out.
2. Restoring it costs money, so it's the owner's decision.

**(B) The site or relay is down, or a deploy failed.**
1. **Netlify → Deploys:** the newest deploy should say **Published**.
2. If a deploy failed, open it and read the log.
3. To go back: on the last good deploy, click **Publish deploy**.
4. **Developer:** fix the problem on the branch and push.

**(C) An AI provider is down.**
- Requests answer "provider busy" and nothing is charged; customers' apps read files themselves.
- Wait. Optionally post a banner (SOP-15).

**(D) A secret leaked** (in a commit, a ticket, a screenshot).
1. Rotate it first. `docs/RUNBOOK.md` → Settings has the steps for each secret.
2. Then remove it from where it leaked.
3. If it was the pepper, every customer must reconnect: post a banner (RUNBOOK → Changing the pepper).

**(E) Someone did something unexpected in the control panel.**
1. **Control panel → Audit log:** find who and what.
2. **Team & roles:** switch that person off.
3. If it was the owner's sign-in, change `LESSUSAGE_OWNER_PASSWORD` in Netlify and redeploy.

**(F) A customer's key or account is being misused.** SOP-05 (switch off key) or SOP-07 (suspend).

**(G) Anyone believes customer content was stored anywhere.** **Treat this as the most serious incident.**
1. **Owner:** stop and inform the developer at once.
2. **Developer:**
   - find the source;
   - remove the stored content;
   - add a test that would have caught it;
   - re-run `tests/retention/zero-retention.test.ts` with a real key.
3. **Owner:** decide whether customers must be told. Get legal advice.

**(H) The database needs restoring.** `docs/RUNBOOK.md` → Backups (Neon point-in-time restore, to a new branch
first).

---

## Releases and changes

### SOP-19 Release a code change

**Who:** developer (a person or a Claude session), on branch `claude/upbeat-faraday-udaty6`.

1. **Terminal:** `npm ci`, then make the change. Add or update tests for it.
2. **Terminal:** `npm run check`. It must pass: 0 audit findings, typecheck, every test, shell lint.
3. **Terminal:** `npm run build`. It must pass, including the secret scan.
4. For website changes, run `node scripts/dev-stack.mjs` and look at the page at desktop and phone width, light
   and dark.
5. Database change: add the next numbered file in `db/migrations/` (never edit an old one).
6. Update the docs that the change touches:
   - `docs/HANDOFF.md` and the relevant ADR;
   - a new ADR for any new decision.
7. **Git:** one commit with a plain message (what and why). Push **once**; every push deploys.
8. **Browser:** after the deploy (a few minutes), check the changed pages on `https://lessusage.netlify.app`.

**Never:** add live Stripe keys, add a paid service, log content, or put a secret in a file.

### SOP-20 Going live with real payments (gated)

**Who:** owner's explicit go-ahead, **every time**. Not before the Terms review.

Order of work, once the owner says go:
1. **Lawyer:** Terms of use reviewed; the four *to be confirmed* items filled in.
2. **Stripe:** activate the account, set the Terms URL in Checkout settings, create live keys and a live webhook.
3. **Netlify:** replace the three `STRIPE_*` settings with live values; set `STRIPE_TERMS_CONSENT=1`.
4. **Developer:**
   - remove the "test mode" wording from the footer;
   - lift the code's live-key guard on purpose (today every server entry point refuses a `sk_live_` key), then
     run `npm run stripe:setup` against live;
   - redeploy;
   - make a small real top-up and refund it (SOP-06).

### SOP-21 Rotate a secret, restore a backup

See `docs/RUNBOOK.md`: **Settings** (each secret, and what to do if it leaks), **Changing the pepper**, and
**Backups**.
