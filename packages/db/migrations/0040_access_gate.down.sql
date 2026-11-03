-- Desfaz 0040. Falha de propósito se a API já guardou um dos campos novos do cofre ou se o Ledger já tem evento do portão: nada se apaga (INV-009).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM credential_versions WHERE reader = 'api' AND service = 'google_login') THEN
    RAISE EXCEPTION 'VAULT_API_HAS_GOOGLE_LOGIN: a API já guardou o login Google; a reversão apagaria do cofre';
  END IF;
  IF EXISTS (SELECT 1 FROM events WHERE type IN ('access.gate.allowed', 'access.gate.denied', 'access.allowlist_changed')) THEN
    RAISE EXCEPTION 'LEDGER_HAS_ACCESS_EVENTS: o Ledger já tem eventos do portão Google';
  END IF;
END
$$;
DELETE FROM event_types WHERE type IN ('access.gate.allowed', 'access.gate.denied', 'access.allowlist_changed');

ALTER TABLE credential_versions DROP CONSTRAINT credential_api_reads_only_listed;
ALTER TABLE credential_versions ADD CONSTRAINT credential_api_reads_only_listed
  CHECK (reader <> 'api' OR (NOT is_write AND (service || '.' || field) IN (
    'shopify.shop_domain', 'shopify.client_secret', 'evolution.owner_number', 'r2.endpoint', 'r2.bucket',
    'r2.access_key_read', 'r2.secret_key_read', 'ultravox.api_key'
  )));

DROP TRIGGER IF EXISTS access_allowed_emails_cap ON access_allowed_emails;
DROP FUNCTION IF EXISTS access_allowed_emails_cap();
DROP TABLE IF EXISTS access_allowed_emails;
ALTER TABLE passkeys DROP COLUMN rp_id;
