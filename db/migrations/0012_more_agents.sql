-- Phase 4: more coding agents. GitHub Copilot CLI, Cline, Kiro and Antigravity
-- can connect themselves, and another app (the Claude desktop add-on, the
-- editor extension) can offer to set them up on the Allow page.
ALTER TABLE connect_codes DROP CONSTRAINT connect_codes_app_check;
ALTER TABLE connect_codes ADD CONSTRAINT connect_codes_app_check
  CHECK (app IN ('claude_desktop', 'claude_code', 'vscode', 'cursor', 'windsurf', 'codex', 'gemini_cli', 'copilot_cli', 'cline', 'kiro', 'antigravity'));
ALTER TABLE connect_codes DROP CONSTRAINT connect_codes_offered_check;
ALTER TABLE connect_codes ADD CONSTRAINT connect_codes_offered_check
  CHECK (offered <@ ARRAY['claude_code', 'codex', 'gemini_cli', 'cursor', 'windsurf', 'copilot_cli', 'cline', 'kiro', 'antigravity']::text[]);
