# ADR-0023: AI work at the provider's price, nothing added

- **Status:** Accepted (decision 17; supersedes decision 2's +25%)
- **Date:** 2026-12-09

## Context

In the owner's words: *"I want people to use it for free … I don't want to make profit out of it NOW, maybe later, so keep the options to make profit but not now."*

## Decision

- The usage margin is **0%** (migration 0019, the settings default in `packages/core/src/pricing-settings.ts`, and the fallback `PLATFORM_MARGIN` in `packages/providers/src/pricing.ts`).
- Pages use the `{usage_price}` placeholder. It reads "the AI provider’s price, nothing added" at 0%, and switches to "+ N%" by itself if the margin is raised on **Control panel → AI usage pricing**.

## Consequences

- Stripe's card fee on each top-up is not passed on, so the owner pays it.
- Making a profit later takes one setting change, with no code.
