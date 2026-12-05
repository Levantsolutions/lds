-- AI model choice: any hosted provider, and an effort for each mode.
--
-- Metadata only: which provider, model and effort answer the account's
-- requests. Null means "the provider's recommended setting".

ALTER TABLE provider_configs DROP CONSTRAINT provider_configs_provider_check;
ALTER TABLE provider_configs ADD CONSTRAINT provider_configs_provider_check
  CHECK (provider IN ('anthropic', 'openai', 'google'));

ALTER TABLE provider_configs
  ADD COLUMN bulk_read_effort text CHECK (bulk_read_effort IN ('none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max')),
  ADD COLUMN code_write_effort text CHECK (code_write_effort IN ('none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'));
