# ADR-0017: Using your own AI key: signed licence, checked daily

- **Status:** Accepted (decision 3 later merged own-key into the free product)
- **Date:** 2026-12-05

## Context

Customers with their own AI key run everything on their computer; our servers aren't in the path.

## Decision

- The licence is a signed string (ECDSA P-256, `openssl` can verify it) with a 7-day expiry.
- The app renews it daily from `/api/license`, sending only the licence id.
- When offline, it keeps working until expiry. When expired, it fails open.
- While Less Usage is free (ADR-0022), any active account gets a licence.

## Consequences

- The check runs on the customer's computer, so it can be removed by someone editing their copy. The Terms and minified files are the protection. That's acceptable because the hosted relay is checked on the server.
