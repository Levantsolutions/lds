# ADR-0009: Always fail open

- **Status:** Accepted (decision 4)
- **Date:** 2026-12-03

## Context

Less Usage must never stop someone from coding.

## Decision

- Every non-success answer from the relay carries a plain-English `message` with its machine `code`: no credit, inactive account, bad key, timeout, provider down, relay down.
- The client steps aside and lets the AI app read the file itself, showing a one-line notice.
- The hook records the state, so it doesn't block again in a loop.

## Consequences

- The worst case is the normal token cost, never a blocked customer.
