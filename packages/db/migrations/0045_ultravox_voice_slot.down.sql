-- Desfaz 0045. Falha de propósito se a API já guardou a voz no cofre: nada se apaga (INV-009), como na 0040.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM credential_versions WHERE reader = 'api' AND service = 'ultravox' AND field = 'voice') THEN
    RAISE EXCEPTION 'VAULT_API_HAS_ULTRAVOX_VOICE: a API já guardou a voz do Jarvis; a reversão apagaria do cofre';
  END IF;
END
$$;
ALTER TABLE credential_versions DROP CONSTRAINT credential_api_reads_only_listed;
ALTER TABLE credential_versions ADD CONSTRAINT credential_api_reads_only_listed
  CHECK (reader <> 'api' OR (NOT is_write AND (service || '.' || field) IN (
    'shopify.shop_domain', 'shopify.client_secret', 'evolution.owner_number', 'r2.endpoint', 'r2.bucket',
    'r2.access_key_read', 'r2.secret_key_read', 'ultravox.api_key',
    'google_login.client_id', 'google_login.client_secret'
  )));
