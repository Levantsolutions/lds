-- Less Usage: initial schema.
--
-- Metadata only. No table or column holds request or response content (file
-- text, questions, answers, specs, generated code); tests/unit/schema-guard
-- checks every column against a reviewed list.
--
-- Money is stored as whole micro-dollars (1 = $0.000001) in bigint columns, so
-- sums are exact. A typical bulk-read costs about 25,000 micros.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- People ---------------------------------------------------------------------

CREATE TABLE users (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  auth0_sub           text NOT NULL UNIQUE,
  email               text NOT NULL,
  email_verified      boolean NOT NULL DEFAULT false,
  status              text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended', 'banned')),
  stripe_customer_id  text UNIQUE,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX users_email_idx ON users (lower(email));

-- One row per sign-in. The cookie holds a random token; only its SHA-256 is stored.
CREATE TABLE sessions (
  token_hash     bytea PRIMARY KEY,
  user_id        uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  mfa            boolean NOT NULL DEFAULT false,
  created_at     timestamptz NOT NULL DEFAULT now(),
  last_seen_at   timestamptz NOT NULL DEFAULT now(),
  expires_at     timestamptz NOT NULL,
  revoked_at     timestamptz
);
CREATE INDEX sessions_user_idx ON sessions (user_id);

CREATE TABLE admin_users (
  user_id     uuid PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
  role        text NOT NULL CHECK (role IN ('superadmin', 'admin', 'support')),
  created_at  timestamptz NOT NULL DEFAULT now()
);

-- Plans and billing (mirrors of Stripe) --------------------------------------

CREATE TABLE subscriptions (
  id                      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id                 uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  plan                    text NOT NULL CHECK (plan IN ('hosted', 'self_host')),
  status                  text NOT NULL CHECK (status IN ('trialing', 'active', 'past_due', 'unpaid', 'canceled', 'incomplete', 'incomplete_expired', 'paused')),
  stripe_subscription_id  text UNIQUE,
  trial_ends_at           timestamptz,
  current_period_end      timestamptz,
  cancel_at_period_end    boolean NOT NULL DEFAULT false,
  created_at              timestamptz NOT NULL DEFAULT now(),
  updated_at              timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, plan)
);

-- Webhook idempotency: an event id is processed once.
CREATE TABLE stripe_events (
  id            text PRIMARY KEY,
  type          text NOT NULL,
  received_at   timestamptz NOT NULL DEFAULT now(),
  processed_at  timestamptz
);

-- Paid subscription invoices, for "Spend this period".
CREATE TABLE invoices (
  id            text PRIMARY KEY,
  user_id       uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  amount_micros bigint NOT NULL CHECK (amount_micros >= 0),
  currency      text NOT NULL DEFAULT 'usd',
  paid_at       timestamptz NOT NULL,
  period_start  timestamptz,
  period_end    timestamptz
);
CREATE INDEX invoices_user_paid_idx ON invoices (user_id, paid_at);

-- Access keys ------------------------------------------------------------------

-- The key is shown once. Stored: its visible prefix and an HMAC-SHA256 under a
-- server-side pepper, so a copy of this table can't be used to call the relay.
CREATE TABLE api_keys (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  name          text NOT NULL DEFAULT 'Access key' CHECK (length(name) BETWEEN 1 AND 60),
  prefix        text NOT NULL,
  key_hash      bytea NOT NULL UNIQUE,
  created_at    timestamptz NOT NULL DEFAULT now(),
  last_used_at  timestamptz,
  revoked_at    timestamptz
);
CREATE INDEX api_keys_user_idx ON api_keys (user_id);

-- One-time codes that hand a key to the installer without pasting it.
CREATE TABLE install_codes (
  code_hash   bytea PRIMARY KEY,
  user_id     uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  created_at  timestamptz NOT NULL DEFAULT now(),
  expires_at  timestamptz NOT NULL,
  used_at     timestamptz
);

-- Model choice per account (null = the service default).
CREATE TABLE provider_configs (
  user_id           uuid PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
  provider          text NOT NULL DEFAULT 'anthropic' CHECK (provider IN ('anthropic')),
  bulk_read_model   text,
  code_write_model  text,
  updated_at        timestamptz NOT NULL DEFAULT now()
);

-- Money ------------------------------------------------------------------------

-- The balance is a cached total of the ledger, changed only together with a
-- ledger row in the same transaction.
CREATE TABLE wallets (
  user_id         uuid PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
  balance_micros  bigint NOT NULL DEFAULT 0,
  updated_at      timestamptz NOT NULL DEFAULT now()
);

-- The ledger: every change to a balance is one row here.
CREATE TABLE credits (
  id             bigserial PRIMARY KEY,
  user_id        uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  ts             timestamptz NOT NULL DEFAULT now(),
  delta_micros   bigint NOT NULL,
  kind           text NOT NULL CHECK (kind IN ('topup', 'usage', 'admin_credit', 'admin_debit', 'refund')),
  ref            text,
  actor_user_id  uuid REFERENCES users (id),
  UNIQUE (kind, ref)
);
CREATE INDEX credits_user_ts_idx ON credits (user_id, ts);

-- Money reserved before a model call and settled after it, so two requests at
-- once can't spend the same balance.
CREATE TABLE wallet_holds (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id        uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  funding        text NOT NULL CHECK (funding IN ('wallet', 'trial')),
  amount_micros  bigint NOT NULL CHECK (amount_micros > 0),
  created_at     timestamptz NOT NULL DEFAULT now(),
  expires_at     timestamptz NOT NULL,
  settled_at     timestamptz
);
CREATE INDEX wallet_holds_open_idx ON wallet_holds (user_id) WHERE settled_at IS NULL;

-- Usage: one row per relay request. Sizes, timings and cost; never content.
CREATE TABLE usage_events (
  id                    bigserial PRIMARY KEY,
  user_id               uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  api_key_id            uuid REFERENCES api_keys (id) ON DELETE SET NULL,
  ts                    timestamptz NOT NULL DEFAULT now(),
  mode                  text NOT NULL CHECK (mode IN ('bulk_read', 'code_write')),
  provider              text NOT NULL,
  model                 text,
  status                integer NOT NULL,
  error_code            text,
  funding               text CHECK (funding IN ('wallet', 'trial')),
  input_units           integer NOT NULL DEFAULT 0,
  output_units          integer NOT NULL DEFAULT 0,
  thinking_units        integer NOT NULL DEFAULT 0,
  chunks                integer NOT NULL DEFAULT 1,
  calls                 integer NOT NULL DEFAULT 0,
  provider_cost_micros  bigint NOT NULL DEFAULT 0,
  cost_micros           bigint NOT NULL DEFAULT 0,
  estimated_cost        boolean NOT NULL DEFAULT false,
  duration_ms           integer NOT NULL DEFAULT 0,
  prompt_version        text
);
CREATE INDEX usage_events_user_ts_idx ON usage_events (user_id, ts);

-- Self-host licences (issued in Phase 2).
CREATE TABLE self_host_licenses (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  signed_license  text NOT NULL,
  issued_at       timestamptz NOT NULL DEFAULT now(),
  expires_at      timestamptz NOT NULL
);

-- Protection -------------------------------------------------------------------

-- Token buckets, keyed by what is limited (e.g. "delegate:<user id>").
CREATE TABLE rate_limits (
  key         text PRIMARY KEY,
  tokens      double precision NOT NULL,
  updated_at  timestamptz NOT NULL DEFAULT now()
);

-- Repeat sign-ups after a ban. Only a keyed hash of the address is kept.
CREATE TABLE ip_blocklist (
  ip_hash     bytea PRIMARY KEY,
  reason      text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE abuse_flags (
  id           bigserial PRIMARY KEY,
  user_id      uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  kind         text NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  resolved_at  timestamptz
);
CREATE INDEX abuse_flags_open_idx ON abuse_flags (user_id) WHERE resolved_at IS NULL;

-- Append-only record of admin and account actions. Rows can't be changed or removed.
CREATE TABLE audit_log (
  id              bigserial PRIMARY KEY,
  ts              timestamptz NOT NULL DEFAULT now(),
  actor_user_id   uuid REFERENCES users (id),
  action          text NOT NULL,
  target_user_id  uuid REFERENCES users (id),
  details         jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX audit_log_target_idx ON audit_log (target_user_id, ts);

CREATE FUNCTION audit_log_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'audit_log is append-only';
END;
$$;
CREATE TRIGGER audit_log_no_update BEFORE UPDATE OR DELETE ON audit_log
  FOR EACH ROW EXECUTE FUNCTION audit_log_append_only();
CREATE TRIGGER audit_log_no_truncate BEFORE TRUNCATE ON audit_log
  FOR EACH STATEMENT EXECUTE FUNCTION audit_log_append_only();
