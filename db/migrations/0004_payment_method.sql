-- Whether the hosted plan has a card to charge when the trial ends, so the
-- console asks for one only when it is missing. Mirrored from Stripe's
-- subscription (default_payment_method), and set when a card is added in Checkout.
ALTER TABLE subscriptions ADD COLUMN has_payment_method boolean NOT NULL DEFAULT false;
