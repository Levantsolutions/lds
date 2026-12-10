# ADR-0002: Hand-written HTML, CSS and small TypeScript modules; no front-end framework

- **Status:** Accepted
- **Date:** 2026-12-03

## Context

The build prompt required a literal `index.html`. Security rules required no secrets and no sensitive logic in the browser.

## Decision

- Plain multi-page HTML in `site/`, with small TypeScript modules bundled by esbuild (`scripts/build-site.mjs`).
- Shared fragments are included at build time with `<!-- @include name -->` from `site/_partials/`.
- A strict Content Security Policy on every page (`netlify.toml`): scripts only from this site, no inline scripts or inline `style` attributes. Stripe is allowed on checkout and billing pages only.
- Charts and diagrams are hand-drawn SVG; there is no chart library.
- Fonts are self-hosted.

## Consequences

- Tiny pages and total control over design.
- Every visual must be built without inline styles: use CSS classes or SVG attributes.
- Pages fetch their changing numbers from `/api/site` (cached 60 s in the browser, 30 s on the server).
