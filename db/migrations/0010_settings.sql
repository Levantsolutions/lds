-- Business settings the owner changes from the admin area (no code change needed).
-- One row per group; today only 'pricing'. Every change is also written to audit_log.
CREATE TABLE app_settings (
  key         text PRIMARY KEY CHECK (key IN ('pricing')),
  value       jsonb NOT NULL,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  updated_by  uuid REFERENCES users (id) ON DELETE SET NULL
);
