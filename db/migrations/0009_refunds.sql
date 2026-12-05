-- Refunds the owner (or someone they allow) makes on one customer's payment,
-- case by case. The no-refunds policy stays: this is for exceptions. Amounts
-- and references only.
CREATE TABLE refunds (
  id                     text PRIMARY KEY,           -- Stripe's refund id
  user_id                uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  charge_id              text NOT NULL,
  purpose                text NOT NULL CHECK (purpose IN ('plan', 'topup', 'other')),
  amount_micros          bigint NOT NULL CHECK (amount_micros > 0),
  currency               text NOT NULL DEFAULT 'usd',
  reason                 text NOT NULL CHECK (length(reason) BETWEEN 3 AND 300),
  credit_removed_micros  bigint NOT NULL DEFAULT 0 CHECK (credit_removed_micros >= 0),
  actor_user_id          uuid REFERENCES users (id),
  created_at             timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX refunds_user_idx ON refunds (user_id, created_at);
CREATE INDEX refunds_created_idx ON refunds (created_at);
