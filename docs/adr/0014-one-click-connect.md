# ADR-0014: Connecting an app is one click, with nothing to copy

- **Status:** Accepted (decision 15)
- **Date:** 2026-12-05

## Context

The owner tried the first install and it failed: terminal steps, `jq`, a key to paste. New bar, in the owner's words: *"100% user friendly … 0 codes or technical steps … 2–3 UI clicks."*

## Decision

- The app asks `POST /api/connect/start` for a code and opens `/app/connect.html?code=…`.
- The signed-in customer clicks **Allow**, and the app collects its own key once from `POST /api/connect/poll`.
- Codes last 10 minutes and are stored hashed. A warning shows if the request came from a different network.
- The key is saved in `~/.config/lessusage/config` (owner-only), shared by every Less Usage tool on that computer.

## Consequences

- Customers never see or paste a key.
- Every connected app has its own key, listed under **Connected apps**, where it can be switched off.
