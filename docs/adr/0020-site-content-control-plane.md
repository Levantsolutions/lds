# ADR-0020: Website text edited on the control panel

- **Status:** Accepted
- **Date:** 2026-12-05

## Context

The owner wanted to change website text without code changes.

## Decision

- **Website pages** are served at `/p/<address>`, with draft, publish, versions and restore.
- **Home text & banner** holds the editable headline and sign-up wording, footer text and an announcement strip.
- Text is a small Markdown subset with every character escaped. Raw HTML is never written.
- Placeholders such as `{usage_price}`, `{topup_min}` and `{trial}` follow the pricing settings.

## Consequences

- The main public pages (`/`, `/getting-started/`, `/questions/`, `/terms/`) are in the code, so changing them needs a code change and a deploy.
