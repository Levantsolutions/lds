# ADR-0012: What the read hook blocks, and what it lets through

- **Status:** Accepted
- **Date:** 2026-12-04

## Context

Measured in real Claude Code sessions, blocking everything sometimes cost more than searching.

## Decision

- The hook blocks a whole read of a text file over 350 lines and gives Claude the exact bulk-read command.
- Targeted reads (with a line limit), images and PDFs are never blocked.
- Files over 256 KB: Claude Code refuses to open them whole anyway, so the hook lets that read through and Claude falls back to searching (Grep), which is cheapest for a narrow question. A read of more than 350 lines of such a file is still blocked.
- The bulk-reader skill's description says the same, because Claude reads it when choosing a skill.

## Consequences

- On the 10,790-line file, blocking everything cost 1.76× more than not using Less Usage. Letting the whole-file read through fixed that case.
