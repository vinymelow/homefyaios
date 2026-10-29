-- Desfaz 0036. Falha de propósito se a API já guardou um dos campos novos: nada se apaga do cofre (INV-009). O estado das integrações é só o
-- que cada processo carregou agora; sai junto. O tipo de evento só sai se nenhum evento o usa (o Ledger não perde nada).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM credential_versions WHERE reader = 'api' AND NOT (service = 'ultravox' AND field = 'api_key')) THEN
    RAISE EXCEPTION 'VAULT_API_HAS_NEW_FIELDS: a API já guardou campos que a 0035 não aceita; a reversão apagaria do cofre';
  END IF;
  IF EXISTS (SELECT 1 FROM events WHERE type = 'channel.webhook_registered') THEN
    RAISE EXCEPTION 'LEDGER_HAS_WEBHOOK_EVENTS: o Ledger já tem channel.webhook_registered';
  END IF;
END
$$;
DELETE FROM event_types WHERE type = 'channel.webhook_registered';

DROP FUNCTION IF EXISTS report_process_integrations(timestamptz, integer, jsonb);
DROP TABLE IF EXISTS process_integrations;

ALTER TABLE credential_versions DROP CONSTRAINT credential_api_reads_only_listed;
ALTER TABLE credential_versions ADD CONSTRAINT credential_api_reads_only_listed
  CHECK (reader <> 'api' OR (NOT is_write AND service = 'ultravox' AND field = 'api_key'));
