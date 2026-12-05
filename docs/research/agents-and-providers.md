# Agents and providers: what their official docs say (read 2026-12-05)

Read from each product's own documentation, fetched on 2026-12-05. Things move fast: several
products were renamed this year. Re-check a section before building on it if it is more than a
few weeks old.

## Product names and doc homes (as of today)

| Product | Now | Docs |
| --- | --- | --- |
| Cursor | **Grok Build** (Agents Window). Still reads `~/.cursor/…` | docs.grok.com (cursor.com redirects there) |
| Windsurf | **Devin Desktop** (Devin Local); Windsurf Plugins bring Devin to VS Code/JetBrains | docs.devin.ai (docs.windsurf.com redirects there) |
| Codex | Codex CLI, IDE extension, and Codex inside the ChatGPT desktop app | learn.chatgpt.com (developers.openai.com/codex redirects there) |
| Gemini CLI | Replaced by **Antigravity CLI** for unpaid and Google One users (June 2026) | geminicli.com |
| Claude desktop extensions | **MCPB** (`.mcpb`, renamed from DXT) | github.com/modelcontextprotocol/mcpb |

## Connecting Less Usage to each app (no typing by the customer)

| App | Where a local MCP server is registered | Can it intercept file reads? |
| --- | --- | --- |
| Claude desktop app | Install a `.mcpb` file (open it → install dialog). Node ships with Claude for macOS and Windows. Manifest `manifest_version` `0.3`; `user_config` fields can be `sensitive`. | No hooks; tools only. |
| Claude Code (terminal, VS Code, desktop Code tab share settings) | `~/.claude.json` (user scope, written by `claude mcp add --scope user`; the docs call it Claude-managed). Plugins: `enabledPlugins` in `~/.claude/settings.json`. | Yes: `PreToolUse` hook, matcher `Read`, in `~/.claude/settings.json`; applies without restart. On Windows hooks run in Git Bash, or PowerShell when Git Bash is missing. |
| VS Code (Copilot) | Extension API `vscode.lm.registerMcpServerDefinitionProvider(id, provider)` + `contributes.mcpServerDefinitionProviders`; `vscode.McpStdioServerDefinition`. Install link `vscode:mcp/install?<url-encoded JSON>` (opens a review screen). Copilot native user config `~/.copilot/mcp-config.json`. The "Local" harness (`mcp.json`) is deprecated (removal Feb 2027). | Not documented for Copilot. |
| Grok Build (ex-Cursor) | `~/.cursor/mcp.json` → `{"mcpServers":{"name":{"command","args","env"}}}` (also `type: "stdio"`). Extension API `vscode.cursor.mcp.registerServer()`. | Yes: `~/.cursor/hooks.json` `{"version":1,"hooks":{"beforeReadFile":[{"command":…}]}}`. Input has `file_path` and `content`; output `{"permission":"allow"|"deny","user_message":…}`. Exit 2 = deny. |
| Devin Desktop (ex-Windsurf) | `~/.config/devin/mcp_config.json` (user); `.devin/mcp_config.json` (project). | Not checked yet. |
| Codex (CLI, IDE extension, ChatGPT desktop app) | `~/.codex/config.toml` (`%USERPROFILE%\.codex` on Windows), `[mcp_servers.<name>]` with `command`, `args`, `env`, `startup_timeout_sec` (10), `tool_timeout_sec` (60); all three surfaces share it. Server `instructions` (first 512 chars) guide tool use. | Partly: `~/.codex/hooks.json` `PreToolUse` with matchers like `Bash`; deny with `hookSpecificOutput.permissionDecision: "deny"`. Codex reads files through shell commands. |
| Gemini CLI / Antigravity CLI | `~/.gemini/settings.json` → `mcpServers.<name>` (`command`, `args`, `env`, `timeout` ms, `trust`). | Yes: `hooks.BeforeTool` with matcher `read_file`; deny with `{"decision":"deny","reason":…}` or exit 2. Antigravity CLI's own docs not checked yet. |

**What this means:** a local MCP server (Node) is the common piece. Each app gets it through its
own config, plus a read hook where the app has one, so big reads go to Less Usage automatically
rather than only when the agent chooses the tool.

## Model providers

Prices are USD per 1M tokens, paid tier, as listed today.

**Anthropic.** Unchanged from `packages/providers/src/pricing.ts` (as of 2026-11-03).

**OpenAI** (Responses API `POST /v1/responses`, field `reasoning.effort`; usage `input_tokens`,
`input_tokens_details.cached_tokens`, `output_tokens`, `output_tokens_details.reasoning_tokens`):

| Model | Input | Cached | Output | Effort values |
| --- | --- | --- | --- | --- |
| gpt-6-luna (cheap, fast) | 0.10 | 0.01 | 0.50 | none, low, medium, high, xhigh, max |
| gpt-6.1-terra (mid) | 1.00 | 0.05 | 5.00 | none, low, medium, high, xhigh, max |
| gpt-6.2-sol (balanced) | 2.00 | 0.10 | 10.00 (4.00/0.20/15.00 over 272K input) | low, medium, high, xhigh, max |
| gpt-6.2-astra (flagship) | 8.00 | 0.40 | 40.00 (16.00/0.80/60.00 over 272K input) | low, medium, high, xhigh, max |

Context 1.05M, max output 128K. Hitting `max_output_tokens` gives `status: "incomplete"`.

**Google Gemini** (header `x-goog-api-key`; the docs now lead with the Interactions API
`POST /v1beta/interactions` with `generation_config.thinking_level`; `generateContent` remains):

| Model | Input | Cached | Output | thinking_level (default) |
| --- | --- | --- | --- | --- |
| gemini-3.5-flash-lite (cheapest) | 0.30 | 0.03 | 2.50 | minimal, low, medium, high (minimal) |
| gemini-4-hydrogen (everyday) | 1.50 | 0.075 | 7.50 | low, medium, high, xhigh (high) |
| gemini-4-neon (frontier, fast) | 3.00 | 0.15 | 15.00 | low, medium, high, xhigh (high) |
| gemini-4-carbon (strongest) | 4.00 | 0.20 | 20.00 | low, medium, high (medium) |

Thinking tokens are billed as output. Gemini 4 models are not on the free tier. Context 1M.
Still to confirm before shipping the Google adapter: the Interactions API response and usage
field names.
