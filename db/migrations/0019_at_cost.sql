-- The owner (2026-12-09): "I don't want to make profit out of it NOW, maybe later,
-- so keep the options to make profit but not now." AI work through Less Usage is
-- charged at the AI provider's own price, with nothing added: the usage margin
-- becomes 0%. The setting stays on the admin area's "AI usage pricing" page, so a
-- margin can be set again later without a code change. Other saved prices stay.
INSERT INTO app_settings (key, value, updated_at)
VALUES ('pricing', '{"usage_margin_percent": 0}'::jsonb, now())
ON CONFLICT (key) DO UPDATE
  SET value = app_settings.value || '{"usage_margin_percent": 0}'::jsonb,
      updated_at = now();
