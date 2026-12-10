# ADR-0006: Stripe in test mode only; live keys need the owner's go-ahead

- **Status:** Accepted (owner rule)
- **Date:** 2026-12-04

## Context

In the owner's words: *"Do not add live Stripe keys at any point in this phase, or any later phase, without my explicit go-ahead — stop and ask first, every time."*

## Decision

- Every server entry point refuses to start with a `sk_live_` or `rk_live_` key, and a test checks this guard.
- Checkout shows the no-refunds notice before any payment field (ADR-0024).
- Webhooks are verified, applied once (`stripe_events`) and in order. Only `customer.subscription.deleted` ends a plan.
- Do not touch the test subscription `sub_1Uj75t6A0JWOLodF4jPGKo16`.

## Consequences

- No real money moves until the owner says so.
- Going live needs the owner's explicit approval, every time it comes up.
