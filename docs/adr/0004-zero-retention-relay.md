# ADR-0004: The relay never stores content

- **Status:** Accepted (owner rule)
- **Date:** 2026-12-03

## Context

This is the product's core promise. In the owner's words: *"The relay must NEVER write request or response payload content to any log, file, or database, at any log level, under any circumstances."*

## Decision

- The logger has a closed schema. Only request id, user, key, provider, model, token counts, cost, latency, status and error code are kept; anything else is dropped.
- Provider error bodies and stack traces are never logged, because they can echo content.
- `tests/retention/zero-retention.test.ts` sends a real request with marker strings in the file, question and answer. It then scans stdout, stderr, every log sink and every database table for them (plain, base64 and URL-encoded) and fails if any appears.
- There is no third-party error tracker or APM in the request path.

## Consequences

- When a customer or authority asks for content, there is nothing to hand over.
- Debugging relies on metadata only. Never add a log line that could carry content, even temporarily.
