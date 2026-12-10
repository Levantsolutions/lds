# ADR-0019: Visitor analytics without cookies

- **Status:** Accepted
- **Date:** 2026-12-05

## Context

The owner wanted visitor numbers. The privacy promise rules out trackers.

## Decision

- For each page view we keep the path, country, local hour, referring site and device type. The IP address and browser details are never stored.
- A visitor is a hash with a daily random salt.
- Raw rows are rolled into daily totals each night and deleted.
- Do-Not-Track and Global Privacy Control are respected.

## Consequences

- No cookie banner is needed for analytics.
