# ADR-0025: Screenshots are real; never imitate another product's screens

- **Status:** Accepted (owner rule)
- **Date:** 2026-12-06

## Context

The home page's "whole journey" section and the guide need screens from Claude, VS Code and the terminal.

## Decision

- Screens of our own site are taken from the real site with Playwright.
- Screens of Claude desktop, Claude Code, VS Code and the like must be real captures from the owner's computer, never drawn or faked.
- `site/_partials/journey.html` stays off the home page until every screenshot exists.

## Consequences

- This work waits on the owner (open item 4 in `docs/HANDOFF.md`).
