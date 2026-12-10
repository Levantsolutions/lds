# ADR-0005: Sign-in through Auth0, with sessions kept on the server

- **Status:** Accepted
- **Date:** 2026-12-04

## Context

Customers sign in with Google or email and password. The owner allowed Auth0's free tier only, with no custom domain.

## Decision

- Auth0 Universal Login on Auth0's default domain.
- Our functions do the code exchange (PKCE, state and nonce, all checked). The browser only ever holds an HttpOnly `__Host-` session cookie, an opaque id stored hashed in `sessions`.
- Sessions last 30 days, or 7 days idle, and can be revoked per user.
- Email verification is required. Google and password identities link only when both emails are verified.

## Consequences

- No tokens or auth logic in browser JavaScript.
- The password step happens on Auth0's hosted page, not on our home page.
- Watch Auth0's free-tier limit on monthly active users.
