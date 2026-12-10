# Architecture decision records

One file per decision: why it was made, what was decided, and what follows from it. The owner's numbered
decisions (1–17) are in `docs/PLAN.md` at the top; the ADRs below explain them in this standard form and add
the technical decisions made along the way.

**To add one:** copy the last file, give it the next number, set **Status** to *Proposed*, and change it to
*Accepted* once the owner agrees. Never edit an accepted decision to mean something else: write a new ADR that
*supersedes* it, and mark the old one *Superseded by ADR-NNNN*.

| ADR | Decision | Date | Status |
| --- | --- | --- | --- |
| [0001](0001-hosting-netlify-functions.md) | Run everything on Netlify, in TypeScript, with no separate server | 2026-12-03 | Accepted |
| [0002](0002-static-frontend-strict-csp.md) | Hand-written HTML, CSS and small TypeScript modules; no front-end framework | 2026-12-03 | Accepted |
| [0003](0003-neon-postgres-metadata-only.md) | Neon Postgres (free tier, US East), metadata only | 2026-12-03 | Accepted |
| [0004](0004-zero-retention-relay.md) | The relay never stores content | 2026-12-03 | Accepted (owner rule) |
| [0005](0005-auth0-bff-sessions.md) | Sign-in through Auth0, with sessions kept on the server | 2026-12-04 | Accepted |
| [0006](0006-stripe-test-mode-only.md) | Stripe in test mode only; live keys need the owner's go-ahead | 2026-12-04 | Accepted (owner rule) |
| [0007](0007-prepaid-wallet-holds.md) | Prepaid credit with holds and a ledger | 2026-12-04 | Accepted |
| [0008](0008-default-models.md) | Cheap reader by default, chosen per account | 2026-12-03 | Accepted (decision 1, extended by decision 13) |
| [0009](0009-fail-open.md) | Always fail open | 2026-12-03 | Accepted (decision 4) |
| [0010](0010-deadline-25s.md) | The relay gives up at 25 seconds; the client waits 40 | 2026-12-04 | Accepted |
| [0011](0011-split-large-reads.md) | Split large reads into parts read at the same time | 2026-12-04 | Accepted |
| [0012](0012-large-file-hook-rules.md) | What the read hook blocks, and what it lets through | 2026-12-04 | Accepted |
| [0013](0013-multi-provider.md) | Anthropic, OpenAI and Google, all hosted | 2026-12-05 | Accepted (decision 12); OpenAI and Google not yet live-tested |
| [0014](0014-one-click-connect.md) | Connecting an app is one click, with nothing to copy | 2026-12-05 | Accepted (decision 15) |
| [0015](0015-distribution-downloads.md) | Distribute as downloads we package ourselves | 2026-12-05 | Accepted (decision 14; store route updated 2026-12-09) |
| [0016](0016-github-connector-oauth.md) | The Claude.ai GitHub connector, behind an owner switch | 2026-12-06 | Accepted; built, switched off |
| [0017](0017-own-key-licence.md) | Using your own AI key: signed licence, checked daily | 2026-12-05 | Accepted (decision 3 later merged own-key into the free product) |
| [0018](0018-admin-rbac-owner-signin.md) | Control panel: roles, audit log, hidden owner sign-in | 2026-12-05 | Accepted |
| [0019](0019-cookie-free-analytics.md) | Visitor analytics without cookies | 2026-12-05 | Accepted |
| [0020](0020-site-content-control-plane.md) | Website text edited on the control panel | 2026-12-05 | Accepted |
| [0021](0021-no-zdr.md) | No zero-data-retention agreement with Anthropic | 2026-12-03 | Accepted (decision 5); revisit later |
| [0022](0022-free-now-plans-switch.md) | Less Usage is free; paid plans wait behind a switch | 2026-12-09 | Accepted (decision 16; supersedes decision 3's $3/month after 3 months) |
| [0023](0023-at-cost-ai.md) | AI work at the provider's price, nothing added | 2026-12-09 | Accepted (decision 17; supersedes decision 2's +25%) |
| [0024](0024-no-refunds-notice.md) | One no-refunds notice, word for word everywhere | 2026-12-04 | Accepted |
| [0025](0025-real-screenshots-only.md) | Screenshots are real; never imitate another product's screens | 2026-12-06 | Accepted (owner rule) |
| [0026](0026-cost-constraint.md) | No new paid services without asking | 2026-12-03 | Accepted (owner rule) |
| [0027](0027-terms-of-use-page.md) | One static Terms of use page with the files diagram | 2026-12-09 | Accepted; needs a lawyer's review |
