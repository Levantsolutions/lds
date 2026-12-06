-- The owner's own sign-in, on a hidden page: username, password and a 6-digit
-- code from an authenticator app. Once it's set up, only these sessions open
-- the admin area as owner (the Google/email sign-in still opens the console).

ALTER TABLE sessions ADD COLUMN method text NOT NULL DEFAULT 'auth0' CHECK (method IN ('auth0', 'owner_password'));

-- One row at most. The password is an scrypt hash; the authenticator secret is
-- encrypted with a key derived from the pepper, so a copy of the database alone
-- can't produce codes. Recovery codes are kept only as HMACs.
CREATE TABLE owner_credentials (
  id               smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  user_id          uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  username         text NOT NULL CHECK (username ~ '^[a-z0-9._-]{3,64}$'),
  password_hash    text NOT NULL,
  totp_secret      bytea NOT NULL,
  totp_last_step   bigint NOT NULL DEFAULT 0,
  recovery_hashes  bytea[] NOT NULL DEFAULT '{}',
  failed_count     integer NOT NULL DEFAULT 0,
  locked_until     timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);

-- A setup in progress: the new authenticator secret, until the first code confirms it.
CREATE TABLE owner_setup (
  id           smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  user_id      uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  totp_secret  bytea NOT NULL,
  expires_at   timestamptz NOT NULL
);
