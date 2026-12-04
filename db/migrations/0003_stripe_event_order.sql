-- Stripe can deliver events out of order. Each subscription row remembers the
-- creation time of the newest Stripe event applied to it, and older events are
-- ignored, so a late "updated" can never undo a newer change.
ALTER TABLE subscriptions ADD COLUMN stripe_event_at timestamptz;
