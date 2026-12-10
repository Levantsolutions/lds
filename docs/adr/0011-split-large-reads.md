# ADR-0011: Split large reads into parts read at the same time

- **Status:** Accepted
- **Date:** 2026-12-04

## Context

Haiku 5.5 charges 5× more per token once a prompt passes 100,000 tokens. In the first proof run, a 10,790-line read cost $0.1153.

## Decision

- Reads estimated over 90,000 tokens (`LESSUSAGE_PART_TOKENS`) are split at line boundaries into even parts, at most 10 at the same time.
- One more call combines the part answers.
- Part readers run at **medium** effort. At low effort, they missed answers in 4 of 4 real checks; at medium they found 4 of 4, for about 8% more cost.
- If any part fails, the whole request fails, because a partial answer could mislead.

## Consequences

- The same 10,790-line read dropped to $0.0241. Details are in `docs/PHASE0-PROOF.md`, sections 7–8.
