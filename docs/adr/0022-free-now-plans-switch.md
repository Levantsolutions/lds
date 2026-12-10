# ADR-0022: Less Usage is free; paid plans wait behind a switch

- **Status:** Accepted (decision 16; supersedes decision 3's $3/month after 3 months)
- **Date:** 2026-12-09

## Context

In the owner's words: *"make it free of charge as of now … the only thing that customer pays is to use our API, but if they use their API it's completely free."*

## Decision

- **Control panel → Plans** has a "Charge for plans" switch, currently **off**, and a Plans editor (name, price, trial, what's included).
- Saving a plan sends its price to Stripe.
- Pages are written for "free". Text marked `data-if-paid` replaces `data-if-free` when charging is on.
- Stored in `app_settings` under the key `plans` (migration 0017).

## Consequences

- Switching to free doesn't cancel subscriptions already in Stripe (test mode). Cancel those by hand if wanted.
