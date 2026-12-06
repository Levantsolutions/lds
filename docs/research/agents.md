# Phase 4: more coding agents, from their official docs (read 2026-12-06)

Each finding below comes from the agent's own documentation, fetched on 2026-12-06. Products
move fast, so re-check a section before building on it if it's more than a few weeks old. The
earlier agents (Claude Code, Codex, Gemini CLI, Grok Build/Cursor, Devin Desktop/Windsurf) are in
[agents-and-providers.md](agents-and-providers.md).

Every agent gets the same thing: the Less Usage program as a local MCP server (pattern A), added
to the agent's own user-level settings file. Where the agent also has a documented hook that runs
before a file read, Less Usage adds a read hook (pattern B), but only where a hook that fails can't
stop the agent working.

## Summary

| Agent | Tools (MCP) | Read hook | Why |
| --- | --- | --- | --- |
| GitHub Copilot CLI | Yes | Yes, only with Node installed | A command hook that crashes blocks the tool, so the hook needs a runtime that won't move |
| Cline (extension, CLI, SDK) | Yes | No | A Cline hook that cancels a tool stops the whole task, not just that read |
| Kiro (editor and CLI; was Amazon Q Developer CLI) | Yes | CLI only, with Node, not on Windows | A failed Kiro hook lets the read through, but it runs in a shell |
| Antigravity (app, editor, CLI) | Yes | Yes, with Node, not on Windows | What it does with a failed hook isn't documented |
| Devin Desktop (Windsurf) | Yes (since Phase 1) | No | No read hook documented clearly enough |
| Amazon Q Developer CLI | n/a | n/a | Now Kiro; Kiro's docs cover moving from it |

"With Node installed" means the program runs on Node found on the computer, not on an editor's or
Claude's own runtime (`Runtime.system`). "Not on Windows" is for hooks given as one shell command
line: those docs don't say which shell runs them on Windows, so the quoting can't be trusted there.

## GitHub Copilot CLI (docs.github.com/copilot)

- **MCP:** `~/.copilot/mcp-config.json` (or `$COPILOT_HOME/mcp-config.json`):
  `{"mcpServers": {"name": {"type": "local", "command", "args", "env", "tools": ["*"]}}}`.
  `copilot mcp add` writes the same file.
- **Hooks:** every `*.json` in `~/.copilot/hooks/` (or `$COPILOT_HOME/hooks/`), format
  `{"version": 1, "hooks": {"preToolUse": [...]}}`. Copilot CLI accepts `exec` and `args` to run a
  program without a shell, plus `env`, `matcher` (a regex anchored to the whole tool name) and
  `timeoutSec` (default 30).
- **preToolUse input:** `{sessionId, timestamp, cwd, toolName, toolArgs}`. The file-read tool is
  `view` (Claude's `Read`). `toolArgs` is "unknown", so the hook accepts an object or a JSON string.
- **Output:** `{"permissionDecision": "deny", "permissionDecisionReason": …}`; the reason is shown
  to the agent. Empty output means "carry on as usual".
- **Failure:** "Command preToolUse hooks are fail-closed on errors: a crash or non-zero exit
  (including exit 2) denies the tool call." A timeout lets it through.
- **Built:** server entry, plus our own `~/.copilot/hooks/less-usage.json` with `exec`, matcher
  `view`, `timeoutSec` 10, only when the runtime is Node on the computer. The hook always exits 0.
- **Not documented:** a line range on `view`. So the hook stops a large file once, then lets the
  next read of that same file through (`secondReadPasses`), and says so in its message.

## Cline (docs.cline.bot)

- **MCP:** `~/.cline/data/settings/cline_mcp_settings.json`, overridden by
  `CLINE_MCP_SETTINGS_PATH`; `CLINE_DATA_DIR` replaces `~/.cline/data` and `CLINE_DIR` replaces
  `~/.cline`. Global config under `~/.cline/` "applies across all Cline applications, including
  IDE, CLI, and SDK". Entry: `{command, args, env, disabled, autoApprove}`.
- **Hooks:** `~/.cline/hooks/` and `.cline/hooks/`, with `PreToolUse` returning `{"cancel": true}`.
  The docs: when the hook cancels, "the file is never accessed, and the current task run stops."
- **Built:** server entry only. Stopping the whole task to save tokens on one read is the wrong
  trade.

## Kiro (kiro.dev/docs)

- **MCP:** `~/.kiro/settings/mcp.json` ("Kiro IDE and Kiro CLI read the same user-level file"):
  `{"mcpServers": {"name": {command, args, env, disabled, autoApprove, disabledTools}}}`. Changes
  apply when the file is saved.
- **Hooks:** `.kiro/hooks/*.json` in a project; "Kiro CLI V3 also loads global Hooks from
  `~/.kiro/hooks/`". Format `{"version": "v1", "hooks": [{name, trigger, matcher, action: {type:
  "command", command}, timeout}]}`. The command runs in a shell, in the project root.
- **PreToolUse:** the read tool is `read_file`, input `{hook_event_name, cwd, session_id,
  tool_name, tool_input: {path}}`. Exit 2 blocks and "returns STDERR to LLM"; any other non-zero
  exit "shows a warning and allows the tool". Matcher `^read_file$` (anchored regex).
- **Built:** server entry, plus `~/.kiro/hooks/less-usage.json` (CLI only; the editor loads only
  project hooks). Not on Windows; only with Node.
- **Not documented:** a line range on `read_file`, so the same "next read passes" rule as Copilot.

## Antigravity (antigravity.google/docs, `.md` pages)

- **MCP:** `~/.gemini/config/mcp_config.json` (global; `<workspace>/.agents/mcp_config.json` per
  project), shared by the Antigravity app, editor and CLI: `{"mcpServers": {"name": {command, args,
  env, cwd, disabled, timeoutSeconds, …}}}`.
- **Hooks:** `~/.gemini/config/hooks.json`, an object keyed by hook name:
  `{"name": {"PreToolUse": [{"matcher", "hooks": [{"type": "command", "command", "timeout"}]}]}}`.
  Hooks in `~/.gemini/antigravity-cli/settings.json` aren't loaded.
- **PreToolUse:** input `{toolCall: {id, name, args}, cwd, …}`; `read_file` args are `Path`,
  `StartLine`, `EndLine`, `ByteOffset`. Output `{"decision": "deny" | "allow" | …, "reason"}`;
  `decision` is required.
- **Not documented:** what happens when the hook command fails. So the hook is added only with Node
  installed, not on Windows, and the program always prints a decision (`allow` on any problem).
- **Built:** server entry, plus a `less-usage` entry in the shared `hooks.json` (everyone else's
  entries are kept).

## Devin Desktop (ex-Windsurf)

Unchanged from Phase 1: tools only, in `~/.config/devin/mcp_config.json` (and the older
`~/.codeium/windsurf/mcp_config.json`, `%APPDATA%\devin` on Windows).

## How each change stays safe

- Only Less Usage's own entry changes; a file we can't read safely is left alone.
- A one-time backup of each shared file (`<file>.lessusage-backup`), atomic writes, and running it
  twice changes nothing.
- Hook files that belong only to Less Usage (`~/.copilot/hooks/less-usage.json`,
  `~/.kiro/hooks/less-usage.json`) are removed when Less Usage is turned off or the runtime changes.
- Tests: `tests/unit/apps.test.ts` (files written, kept, removed, the Node and Windows rules) and
  `tests/integration/agent-e2e.test.ts` (the bundled program answering each agent's hook input in
  that agent's documented format).
