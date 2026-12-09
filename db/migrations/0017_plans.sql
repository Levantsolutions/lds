-- Plans the owner creates on the admin area's Plans page (kept in app_settings
-- 'plans'). A hosted subscription remembers which plan it is for.
ALTER TABLE subscriptions ADD COLUMN price_plan text;

ALTER TABLE app_settings DROP CONSTRAINT app_settings_key_check;
ALTER TABLE app_settings ADD CONSTRAINT app_settings_key_check CHECK (key IN ('pricing', 'features', 'plans'));
