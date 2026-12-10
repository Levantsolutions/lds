# ADR-0010: The relay gives up at 25 seconds; the client waits 40

- **Status:** Accepted
- **Date:** 2026-12-04

## Context

`@netlify/functions` caps a synchronous function at 30 s.

## Decision

- The relay gives up at 25 s (`LESSUSAGE_DEADLINE_MS`), leaving 5 s to record usage and answer.
- The client waits up to 40 s (`LESSUSAGE_TIMEOUT`).
- Calls cut off at the deadline or failing part-way are still metered for our own cost. Customers pay only for calls that finished.

## Consequences

- Very large reads rely on splitting (ADR-0011) to finish in time. The 38,907-line test file took 8.8 s in 10 parts.
