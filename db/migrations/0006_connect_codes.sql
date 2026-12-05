-- One-click connect. An app on the customer's computer asks to connect, the
-- customer clicks Allow in their Less Usage account, and the app receives its
-- own access key. No key is ever shown or copied.
--
--   device_hash  HMAC (server pepper) of a secret only the app holds; the app
--                polls with that secret and is handed the key once.
--   user_code    the short code in the approval link. On its own it can't
--                fetch a key.
--   ip_hash      keyed hash of the address that asked, compared with the
--                approver's to warn when they differ.
-- Rows are deleted an hour after they expire (10 minutes after they're made).
CREATE TABLE connect_codes (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  device_hash  bytea NOT NULL UNIQUE,
  user_code    text NOT NULL UNIQUE,
  app          text NOT NULL CHECK (app IN ('claude_desktop', 'claude_code', 'vscode', 'cursor', 'windsurf', 'codex', 'gemini_cli')),
  platform     text NOT NULL CHECK (platform IN ('mac', 'windows', 'linux', 'other')),
  ip_hash      bytea,
  created_at   timestamptz NOT NULL DEFAULT now(),
  expires_at   timestamptz NOT NULL,
  decided_by   uuid REFERENCES users (id) ON DELETE CASCADE,
  decided_at   timestamptz,
  allowed      boolean,
  claimed_at   timestamptz,
  api_key_id   uuid REFERENCES api_keys (id) ON DELETE SET NULL
);
CREATE INDEX connect_codes_expires_idx ON connect_codes (expires_at);
