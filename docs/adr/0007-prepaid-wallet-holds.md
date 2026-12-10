# ADR-0007: Prepaid credit with holds and a ledger

- **Status:** Accepted
- **Date:** 2026-12-04

## Context

AI work on our provider keys must never leave a customer with a surprise negative balance, even with requests running in parallel.

## Decision

- Before a provider call, the relay reserves the worst-case cost in one transaction with the wallet row locked.
- When the call finishes, it records the real charge and releases the rest. Holds expire after 2 minutes, so a killed function can't leave money stuck.
- Every balance change is a ledger row (`credits`).
- Top-ups run from $5 to $500 through Stripe Checkout.

## Consequences

- A customer can never be charged more than they hold.
- When money is only tied up by requests still running, the answer is "busy, try again in a minute" (429), not "out of credit".
