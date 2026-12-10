# ADR-0024: One no-refunds notice, word for word everywhere

- **Status:** Accepted
- **Date:** 2026-12-04

## Context

Prepaid credit and plans are non-refundable, and the wording must match everywhere it appears.

## Decision

- The canonical text is in `site/_partials/no-refunds.html`.
- It must appear word for word on the home page, checkout and billing pages (a site test enforces this), in the Terms (section 6) and in Stripe's checkout text.
- Refunds remain possible case by case for staff with the `billing.refund` permission, and they move real money.

## Consequences

- Change the wording in one place and update the test. Never paraphrase it.
