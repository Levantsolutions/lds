# ADR-0008: Cheap reader by default, chosen per account

- **Status:** Accepted (decision 1, extended by decision 13)
- **Date:** 2026-12-03

## Context

The saving comes from a cheaper model doing the reading.

## Decision

- The defaults are Claude Haiku 5.5 for bulk-read, and Claude Sonnet 5.5 for code-write and its self-check.
- Customers can change the provider, model and effort on the console's **AI model** page (three dropdowns, saved per account).
- Each model offers only the effort levels its provider accepts (`packages/providers/src/catalog.ts`).

## Consequences

- A provider's prices sit in one versioned table with an "as of" date (`packages/providers/src/pricing.ts`). Update it when a provider changes prices.
