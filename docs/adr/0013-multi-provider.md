# ADR-0013: Anthropic, OpenAI and Google, all hosted

- **Status:** Accepted (decision 12); OpenAI and Google not yet live-tested
- **Date:** 2026-12-05

## Context

In the owner's words: *"don't hardcode it to Claude … the user chooses through a dropdown menu the LLM of their choice and their model and effort."*

## Decision

- One adapter per provider behind a single interface (`packages/providers/`): Anthropic (official SDK), OpenAI (Responses API) and Google (Interactions API).
- The OpenAI and Google adapters both use `store: false`.
- A provider becomes selectable once its server key is set in Netlify (`OPENAI_API_KEY`, `GEMINI_API_KEY`).

## Consequences

- OpenAI and Google show "coming soon" until the owner adds their keys. Then they need one real request each to confirm they work (open item).
