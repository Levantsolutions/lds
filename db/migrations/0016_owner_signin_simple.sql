-- The owner's sign-in is now just a username and password, both kept in
-- Netlify's environment (LESSUSAGE_OWNER_USERNAME, LESSUSAGE_OWNER_PASSWORD).
-- No setup step, authenticator or recovery codes, so their tables go. Only the
-- lock after ten wrong tries needs storing.
DROP TABLE IF EXISTS owner_setup;
DROP TABLE IF EXISTS owner_credentials;

CREATE TABLE owner_signin_guard (
  id smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  failed_count integer NOT NULL DEFAULT 0,
  locked_until timestamptz
);
INSERT INTO owner_signin_guard (id) VALUES (1);
