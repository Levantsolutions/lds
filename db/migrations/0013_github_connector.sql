-- Phase 5: the GitHub connector for Claude.ai and other chat apps.
--
-- Nothing here holds a file, a question, an answer or a GitHub token. GitHub
-- tokens are made for each request and dropped when it ends.

-- The owner's on/off switches ('features'), next to the prices.
ALTER TABLE app_settings DROP CONSTRAINT app_settings_key_check;
ALTER TABLE app_settings ADD CONSTRAINT app_settings_key_check CHECK (key IN ('pricing', 'features'));

-- Which GitHub accounts a customer has shared with Less Usage (through our
-- GitHub App), as GitHub reported them when the customer signed in there.
CREATE TABLE github_installations (
  user_id          uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  installation_id  bigint NOT NULL CHECK (installation_id > 0),
  account_login    text NOT NULL CHECK (length(account_login) BETWEEN 1 AND 100),
  created_at       timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, installation_id)
);

-- Chat apps that registered themselves to sign in (OAuth dynamic client
-- registration). Public clients only: no client secret exists.
CREATE TABLE oauth_clients (
  id             text PRIMARY KEY CHECK (id ~ '^luc_[A-Za-z0-9_-]{22}$'),
  name           text NOT NULL CHECK (length(name) BETWEEN 1 AND 60),
  redirect_uris  text[] NOT NULL CHECK (cardinality(redirect_uris) BETWEEN 1 AND 5),
  created_at     timestamptz NOT NULL DEFAULT now(),
  last_used_at   timestamptz
);

-- One sign-in by a chat app: asked (authorize), answered by the customer on
-- our page, then exchanged once for an access key. Kept a day, then deleted.
CREATE TABLE oauth_grants (
  id              text PRIMARY KEY CHECK (id ~ '^[A-Za-z0-9_-]{22}$'),
  client_id       text NOT NULL REFERENCES oauth_clients (id) ON DELETE CASCADE,
  redirect_uri    text NOT NULL,
  state           text,
  code_challenge  text NOT NULL CHECK (code_challenge ~ '^[A-Za-z0-9_-]{43}$'),
  created_at      timestamptz NOT NULL DEFAULT now(),
  expires_at      timestamptz NOT NULL,
  user_id         uuid REFERENCES users (id) ON DELETE CASCADE,
  allowed         boolean,
  decided_at      timestamptz,
  code_hash       bytea UNIQUE,
  code_expires_at timestamptz,
  used_at         timestamptz
);
CREATE INDEX oauth_grants_created_idx ON oauth_grants (created_at);

-- An access key given to a chat app remembers which app has it, so signing in
-- again replaces the old key instead of piling up new ones.
ALTER TABLE api_keys ADD COLUMN oauth_client_id text REFERENCES oauth_clients (id) ON DELETE SET NULL;
