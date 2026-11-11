-- 0042 · "Verificar agora" na tela Atualizar (M11; ADR-051 ponto 2; G-203).
--
-- O atualizador relia a versão publicada só de tempos em tempos e a tela dizia "você está na versão mais nova" por horas depois de uma publicação
-- (incidente real de 06/11/2026). A API nunca fala com o Docker: ela grava o PEDIDO do dono aqui; o `alfred-updater` (que confere esta tabela
-- a cada poucos segundos) relê o canal na hora e marca o pedido como atendido, com a versão que viu (`NULL` = não conseguiu conferir).
-- É só leitura do canal: nada é instalado. Ninguém apaga.
CREATE TABLE system_channel_checks (
  id            uuid PRIMARY KEY,
  requested_at  timestamptz NOT NULL DEFAULT now(),
  done_at       timestamptz,
  seen_version  text CHECK (seen_version ~ '^[0-9]{4}\.[0-9]{2}\.[0-9]{2}\.[0-9]{1,6}$'),
  CONSTRAINT system_channel_checks_seen_only_when_done CHECK (seen_version IS NULL OR done_at IS NOT NULL)
);
CREATE INDEX system_channel_checks_recent_idx ON system_channel_checks (requested_at DESC, id DESC);
CREATE TRIGGER system_channel_checks_no_delete BEFORE DELETE ON system_channel_checks FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
CREATE TRIGGER system_channel_checks_no_truncate BEFORE TRUNCATE ON system_channel_checks FOR EACH STATEMENT EXECUTE FUNCTION forbid_mutation();
