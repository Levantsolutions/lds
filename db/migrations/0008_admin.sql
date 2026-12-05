-- The owner's control panel and control plane.
--
--   Staff and roles: the owner (named in the environment, never in a table)
--   invites helpers and gives each a role; a role is a list of permissions the
--   owner picks. Every admin action writes an audit_log row.
--   Support: tickets customers open from their console, with replies.
--   Notes: private staff notes about a customer.
--   Website: pages and home-page text the owner edits, with drafts, publishing
--   and a version history.
--   Analytics: page views on the public website, without cookies. No IP
--   address is stored: a visitor is counted by a hash that changes every day,
--   made with a random daily salt that is deleted the next day.

-- Staff ------------------------------------------------------------------------

CREATE TABLE staff_roles (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name         text NOT NULL UNIQUE CHECK (length(name) BETWEEN 1 AND 60),
  description  text NOT NULL DEFAULT '' CHECK (length(description) <= 300),
  permissions  text[] NOT NULL DEFAULT '{}',
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE staff_members (
  user_id     uuid PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
  role_id     uuid NOT NULL REFERENCES staff_roles (id),
  status      text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled')),
  added_by    uuid REFERENCES users (id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

-- An invitation link, shown once to the owner to send. Only its hash is kept.
CREATE TABLE staff_invites (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email        text NOT NULL CHECK (length(email) BETWEEN 3 AND 254),
  role_id      uuid NOT NULL REFERENCES staff_roles (id) ON DELETE CASCADE,
  token_hash   bytea NOT NULL UNIQUE,
  invited_by   uuid REFERENCES users (id),
  created_at   timestamptz NOT NULL DEFAULT now(),
  expires_at   timestamptz NOT NULL,
  accepted_by  uuid REFERENCES users (id),
  accepted_at  timestamptz,
  revoked_at   timestamptz
);

-- The old fixed-role table from 0001 was never used; staff_members replaces it.
DROP TABLE admin_users;

-- Starting roles. The owner can change or delete them, and add others.
INSERT INTO staff_roles (name, description, permissions) VALUES
  ('Support agent', 'Answers customers and helps with their accounts. Can''t move money or change the website.',
   ARRAY['customers.view', 'customers.notes', 'customers.sign_out', 'customers.password_reset', 'customers.keys', 'support.view', 'support.reply', 'billing.view']),
  ('Finance', 'Sees payments, invoices and reports, and can adjust credit.',
   ARRAY['customers.view', 'billing.view', 'billing.manage', 'credits.adjust', 'reports.view', 'finance.view', 'exports.download']),
  ('Website editor', 'Edits and publishes website pages and sees visitor analytics.',
   ARRAY['site.edit', 'site.publish', 'analytics.view']);

-- Support ------------------------------------------------------------------------

CREATE TABLE support_tickets (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  number       bigserial UNIQUE,
  user_id      uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  subject      text NOT NULL CHECK (length(subject) BETWEEN 1 AND 150),
  category     text NOT NULL DEFAULT 'other' CHECK (category IN ('account', 'billing', 'technical', 'other')),
  status       text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'waiting', 'closed')),
  priority     text NOT NULL DEFAULT 'normal' CHECK (priority IN ('low', 'normal', 'high')),
  assigned_to  uuid REFERENCES users (id) ON DELETE SET NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  closed_at    timestamptz
);
CREATE INDEX support_tickets_status_idx ON support_tickets (status, updated_at);
CREATE INDEX support_tickets_user_idx ON support_tickets (user_id, created_at);

-- What the customer and staff write to each other. Written by people, for
-- people; it never holds files or relay content.
CREATE TABLE support_messages (
  id          bigserial PRIMARY KEY,
  ticket_id   uuid NOT NULL REFERENCES support_tickets (id) ON DELETE CASCADE,
  author_id   uuid REFERENCES users (id) ON DELETE SET NULL,
  from_staff  boolean NOT NULL,
  internal    boolean NOT NULL DEFAULT false,
  body        text NOT NULL CHECK (length(body) BETWEEN 1 AND 10000),
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX support_messages_ticket_idx ON support_messages (ticket_id, id);

-- Reusable replies.
CREATE TABLE support_canned (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title       text NOT NULL CHECK (length(title) BETWEEN 1 AND 80),
  body        text NOT NULL CHECK (length(body) BETWEEN 1 AND 5000),
  created_by  uuid REFERENCES users (id) ON DELETE SET NULL,
  updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE customer_notes (
  id          bigserial PRIMARY KEY,
  user_id     uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  author_id   uuid REFERENCES users (id) ON DELETE SET NULL,
  body        text NOT NULL CHECK (length(body) BETWEEN 1 AND 5000),
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX customer_notes_user_idx ON customer_notes (user_id, id);

-- Website ------------------------------------------------------------------------

CREATE TABLE site_pages (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug               text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND length(slug) <= 60),
  title              text NOT NULL CHECK (length(title) BETWEEN 1 AND 120),
  summary            text NOT NULL DEFAULT '' CHECK (length(summary) <= 300),
  body               text NOT NULL DEFAULT '' CHECK (length(body) <= 100000),
  nav                text NOT NULL DEFAULT 'none' CHECK (nav IN ('none', 'header', 'footer')),
  nav_order          integer NOT NULL DEFAULT 100,
  -- What visitors see; null until first published. Unpublishing clears it.
  published_title    text,
  published_summary  text,
  published_body     text,
  published_at       timestamptz,
  updated_by         uuid REFERENCES users (id) ON DELETE SET NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE site_page_versions (
  id            bigserial PRIMARY KEY,
  page_id       uuid NOT NULL REFERENCES site_pages (id) ON DELETE CASCADE,
  title         text NOT NULL,
  summary       text NOT NULL,
  body          text NOT NULL,
  published_by  uuid REFERENCES users (id) ON DELETE SET NULL,
  published_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX site_page_versions_page_idx ON site_page_versions (page_id, id);

-- Editable text on fixed pages (the home page's headline and so on), and site
-- settings such as an announcement banner. One row per key; draft and live.
CREATE TABLE site_content (
  key           text PRIMARY KEY CHECK (key ~ '^[a-z0-9_.]+$'),
  draft         text NOT NULL CHECK (length(draft) <= 5000),
  published     text,
  updated_by    uuid REFERENCES users (id) ON DELETE SET NULL,
  updated_at    timestamptz NOT NULL DEFAULT now(),
  published_at  timestamptz
);

-- Analytics ----------------------------------------------------------------------

-- One row per page view on the public website, kept only until the nightly
-- job adds it to the daily totals below (about a day). No cookie, no IP
-- address, no user agent: `visitor` is a hash of those with today's salt.
CREATE TABLE site_views (
  id           bigserial PRIMARY KEY,
  ts           timestamptz NOT NULL DEFAULT now(),
  path         text NOT NULL CHECK (length(path) <= 200),
  country      text CHECK (country ~ '^[A-Z]{2}$'),
  local_hour   smallint CHECK (local_hour BETWEEN 0 AND 23),
  referrer     text CHECK (length(referrer) <= 100),
  device       text NOT NULL CHECK (device IN ('desktop', 'mobile', 'tablet')),
  visitor      bytea NOT NULL,
  new_visit    boolean NOT NULL DEFAULT false
);
CREATE INDEX site_views_ts_idx ON site_views (ts);

-- The salt for today's visitor hashes. Earlier days' salts are deleted, so a
-- visitor can't be followed from one day to the next.
CREATE TABLE site_view_salts (
  day   date PRIMARY KEY,
  salt  bytea NOT NULL
);

-- Daily totals, one row per day and breakdown: the whole site ('total', key
-- ''), each page ('path'), country, device, referring site and the visitor's
-- local hour of day. `visitors` counts different visitors that day; `visits`
-- counts arrivals (the first page of a visit).
CREATE TABLE site_view_daily (
  day       date NOT NULL,
  dim       text NOT NULL CHECK (dim IN ('total', 'path', 'country', 'device', 'referrer', 'hour')),
  key       text NOT NULL,
  views     integer NOT NULL,
  visitors  integer NOT NULL,
  visits    integer NOT NULL,
  PRIMARY KEY (day, dim, key)
);
