# ADR-0001: Run everything on Netlify, in TypeScript, with no separate server

- **Status:** Accepted
- **Date:** 2026-12-03

## Context

The owner already pays for Netlify. The website, the customer console, the control panel and the relay all needed a home, and the owner ruled out new paid services.

## Decision

- Website, console and control panel are static files on Netlify's CDN.
- Every API, including the relay `POST /v1/delegate`, is a Netlify Function (Node 22, TypeScript, ESM).
- One function file per web address in `netlify/functions/`, each a thin wrapper around `packages/core`.
- `packages/core` doesn't depend on Netlify, so it could move to another host without code changes.

## Consequences

- No extra hosting bill.
- Functions have a hard time limit (designed against 30 s; see ADR-0010) and a request body limit of about 6 MB.
- If the relay ever outgrows Netlify Functions, **report it to the owner. Do not move to Fly.io, Render or anything else without asking** (ADR-0026).
