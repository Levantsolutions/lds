# ADR-0026: No new paid services without asking

- **Status:** Accepted (owner rule)
- **Date:** 2026-12-03

## Context

In the owner's words: *"no new paid subscriptions beyond what I already have (Netlify paid, Neon free tier, GitHub paid)."*

## Decision

- Auth0: free tier only, no custom domain.
- Neon: stay within the free tier; warn before anything would outgrow it.
- Netlify Functions: if the relay outgrows them, report it. Do not set up Fly.io, Render or anything else.
- No other paid tool, API or service of any kind without asking first, even a cheap one.

## Consequences

- Ask before any decision that affects cost, security or data retention.
