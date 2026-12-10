# ADR-0003: Neon Postgres (free tier, US East), metadata only

- **Status:** Accepted
- **Date:** 2026-12-03

## Context

We needed a database for accounts, keys, wallets and usage, within the free tier, close to Netlify's default function region.

## Decision

- Neon Postgres in US East (Ohio). Local development and tests use Postgres 16.
- Plain numbered SQL migrations in `db/migrations/` (`0001`–`0019` so far), applied automatically before every deploy (`npm run db:migrate && npm run build` in `netlify.toml`).
- Only metadata is stored. A schema-guard test lists every text column and fails if one isn't on a short allowlist.

## Consequences

- Growth is slow, because no content is stored.
- **Tell the owner before anything would outgrow Neon's free tier.**
