-- 0045 · A voz do Jarvis se escolhe na tela Conexões (G-214).
--
-- `ultravox.voice` é configuração (não segredo): o nome ou o ID da voz que a Ultravox usa na conversa. Só a API a lê (é ela que cria a
-- chamada), então entra na lista FECHADA do que a API abre do cofre. Nunca credencial de escrita: a regra continua no banco.
ALTER TABLE credential_versions DROP CONSTRAINT credential_api_reads_only_listed;
ALTER TABLE credential_versions ADD CONSTRAINT credential_api_reads_only_listed
  CHECK (reader <> 'api' OR (NOT is_write AND (service || '.' || field) IN (
    'shopify.shop_domain', 'shopify.client_secret', 'evolution.owner_number', 'r2.endpoint', 'r2.bucket',
    'r2.access_key_read', 'r2.secret_key_read', 'ultravox.api_key', 'ultravox.voice',
    'google_login.client_id', 'google_login.client_secret'
  )));
