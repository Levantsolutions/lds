# ADR-0027: One static Terms of use page with the files diagram

- **Status:** Accepted; needs a lawyer's review
- **Date:** 2026-12-09

## Context

The owner asked to turn the "Your files and privacy" page into full Terms of use, with disclaimers and a clearer diagram.

## Decision

- `/terms/` opens with the "Where your files go" diagram (`site/_partials/file-route.html`), followed by the full terms in 20 sections.
- `/privacy` and `/privacy.html` redirect to `/terms/#files` (301, `netlify.toml`).
- The older Terms, Privacy Policy and Acceptable Use drafts in the control panel (migration 0011) are superseded. Leave them unpublished.
- Four items are marked *to be confirmed*: the legal name and address, the age of majority, unused credit on closure, and the governing law.

## Consequences

- A lawyer must review it before any real customers or real payments.
