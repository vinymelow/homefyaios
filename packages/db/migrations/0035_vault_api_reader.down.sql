-- Desfaz 0035. Falha de propósito se a chave da Ultravox já foi guardada para a API: nada se apaga do cofre (INV-009).
DROP FUNCTION IF EXISTS vault_sealed_for_api();
ALTER TABLE credential_versions DROP CONSTRAINT credential_api_reads_only_listed;
ALTER TABLE credential_versions DROP CONSTRAINT credential_versions_reader_check;
ALTER TABLE credential_versions ADD CONSTRAINT credential_versions_reader_check
  CHECK (reader IN ('executor', 'agents', 'scheduler'));
