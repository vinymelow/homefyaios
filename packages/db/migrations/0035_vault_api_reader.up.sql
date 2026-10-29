-- 0035 · O cofre ganha a API como leitora de UM campo: a chave da Ultravox (M11; ADR-052; T-1116; G-173).
--
-- A voz é criada pelo `alfred-api`, então a chave da Ultravox só serve a ele. A ADR-052 deixa o dono conectá-la pela tela Conexões, como as outras
-- (ADR-051 ponto 2), sem abrir o resto do cofre para a API:
--  · `credential_versions.reader` aceita `api`, mas SÓ para `ultravox.api_key` e nunca para credencial de escrita (a regra mora no banco);
--  · a API continua sem privilégio no texto cifrado da tabela (matriz): ela lê o que é dela pela função `vault_sealed_for_api()`, que só devolve as
--    linhas com `reader = 'api'` (e a chave privada dela só abre o que foi cifrado para ela);
--  · o "testar conexão" da Ultravox é feito pela própria API (só leitura, `GET /api/accounts/me`): ela passa a gravar `credential_tests`.

ALTER TABLE credential_versions DROP CONSTRAINT credential_versions_reader_check;
ALTER TABLE credential_versions ADD CONSTRAINT credential_versions_reader_check
  CHECK (reader IN ('executor', 'agents', 'scheduler', 'api'));
ALTER TABLE credential_versions ADD CONSTRAINT credential_api_reads_only_listed
  CHECK (reader <> 'api' OR (NOT is_write AND service = 'ultravox' AND field = 'api_key'));

CREATE FUNCTION vault_sealed_for_api()
RETURNS TABLE (service text, field text, version integer, key_id text, ephemeral_pub bytea, nonce bytea, ciphertext bytea,
               created_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT v.service, v.field, v.version, v.key_id, v.ephemeral_pub, v.nonce, v.ciphertext, v.created_at
    FROM credential_versions v
   WHERE v.reader = 'api'
   ORDER BY v.service, v.field, v.version DESC
$$;
