-- "Also turn on Less Usage for …" on the Allow page. An app that can set up
-- other apps on the same computer (the Claude desktop add-on can set up Claude
-- Code) lists them when it asks to connect; the customer ticks the ones they
-- want; the app is told which, along with its key.
--   offered  apps the asking app found and can set up
--   also     the ones the customer chose (only ever a subset of offered)
ALTER TABLE connect_codes
  ADD COLUMN offered text[] NOT NULL DEFAULT '{}'
    CHECK (offered <@ ARRAY['claude_code', 'codex', 'gemini_cli', 'cursor', 'windsurf']::text[]),
  ADD COLUMN also text[] NOT NULL DEFAULT '{}';
ALTER TABLE connect_codes ADD CONSTRAINT connect_codes_also_offered CHECK (also <@ offered);
