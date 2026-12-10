# ADR-0015: Distribute as downloads we package ourselves

- **Status:** Accepted (decision 14; store route updated 2026-12-09)
- **Date:** 2026-12-05

## Context

We needed to reach Claude desktop, VS Code-based editors and terminal agents without paid code-signing or a public package.

## Decision

- **Claude desktop:** an add-on, `/downloads/less-usage.mcpb`. Claude's directory no longer accepts these, so customers download it.
- **VS Code, Cursor, Windsurf:** an extension, `/downloads/less-usage.vsix`. It also sets up Claude Code, Codex, Gemini CLI and the others it finds on the same computer.
- **Terminal:** `curl -fsSL https://lessusage.netlify.app/install.sh | bash` with `/downloads/lessusage-cli.tar.gz`.
- All are packaged by our own code (`scripts/zip.mjs`, `build-addon.mjs`, `build-cli.mjs`), so `npm audit` stays at 0 findings.
- No paid code-signing for now.

## Consequences

- Claude desktop warns that the add-on "isn't from a verified developer".
- Store listings (VS Code Marketplace, Open VSX) need accounts in the owner's name (`docs/STORE-LISTINGS.md`).
