-- Sign-in identities. One person can sign in with Google and with an email and
-- password; both identities lead to one account, linked only when both email
-- addresses are verified. users.auth0_sub stays as the identity the account
-- was created with.
CREATE TABLE user_identities (
  auth0_sub   text PRIMARY KEY,
  user_id     uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX user_identities_user_idx ON user_identities (user_id);

INSERT INTO user_identities (auth0_sub, user_id, created_at)
SELECT auth0_sub, id, created_at FROM users
ON CONFLICT DO NOTHING;
