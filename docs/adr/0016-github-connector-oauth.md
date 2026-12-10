# ADR-0016: The Claude.ai GitHub connector, behind an owner switch

- **Status:** Accepted; built, switched off
- **Date:** 2026-12-06

## Context

Claude chat on the web can't see a customer's computer. The way to cover it is a remote MCP server that reads GitHub.

## Decision

- `/mcp` is a stateless Streamable HTTP MCP server. Its tools are `list_repositories`, `list_files`, `read_lines` and `ask_about_files` (the last one goes through the same relay and billing).
- Chat apps sign in through our own small OAuth 2.1 server (dynamic registration, PKCE S256, public clients only). Auth0's free tier fitted poorly.
- It needs a GitHub App the owner registers. Each read uses a one-hour token limited to one repository with read-only access.
- An owner on/off switch lives on **Control panel → Features**, off by default.

## Consequences

- Nothing works for customers until the owner registers the GitHub App, adds the four `GITHUB_APP_*` settings and switches it on.
