-- 0032 · A Dreamina (Seedance) como provedor de vídeo, com login e troca de conta pelo Jarvis (M11; ADR-050; IMPLEMENTATION.md §8.8;
-- ROADMAP T-1110 e T-1111).
--
--  · `creatives.provider` aceita `dreamina`: o X5 gera pela CLI oficial, que mora só no `alfred-executor` (INV-001).
--  · `dreamina_requests`: o que o dono pediu na tela Conexões (entrar, trocar de conta, testar, sair) e o que o executor fez. A API GRAVA o
--    pedido (só `id` e `action`) e o lê; o executor, dono da sessão da CLI, anda com o estado. A sessão NUNCA está aqui: nem o token, nem o
--    código de dispositivo (que o executor guarda só na memória enquanto espera). O que fica é o que o próprio dono digita no site da
--    Dreamina (o link oficial e o código curto), só enquanto o login espera, e o que `auth account` diz da conta (nome, créditos, vencimento).
--  · Um pedido terminado não muda mais; nada se apaga (INV-006).

ALTER TABLE creatives DROP CONSTRAINT creatives_provider_check;
ALTER TABLE creatives ADD CONSTRAINT creatives_provider_check CHECK (provider IN ('kling', 'veo', 'dreamina', 'fake'));

CREATE TABLE dreamina_requests (
  id                 uuid PRIMARY KEY,
  action             text NOT NULL CHECK (action IN ('login', 'switch', 'test', 'logout')),
  status             text NOT NULL DEFAULT 'queued'
                       CHECK (status IN ('queued', 'awaiting_owner', 'connected', 'tested', 'disconnected', 'failed')),
  -- Só enquanto o login espera o dono: o link oficial e o código curto (o código de dispositivo da CLI não sai do executor).
  verification_uri   text CHECK (verification_uri ~ '^https://[^/@]+/' AND char_length(verification_uri) <= 500),
  user_code          text CHECK (user_code ~ '^[A-Z0-9-]{4,16}$'),
  code_expires_at    timestamptz,
  -- O resultado: uma frase curta em português, escrita pelo Alfred (nunca texto vindo da Dreamina, INV-004).
  ok                 boolean,
  message            text CHECK (char_length(message) BETWEEN 1 AND 200),
  -- A conta, como `auth account` a mostrou ao fim do pedido.
  account_name       text CHECK (char_length(account_name) BETWEEN 1 AND 120),
  account_credits    bigint CHECK (account_credits >= 0),
  credits_expire_at  timestamptz,
  account_checked_at timestamptz,
  requested_at       timestamptz NOT NULL DEFAULT now(),
  started_at         timestamptz,
  finished_at        timestamptz,
  updated_at         timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT dreamina_requests_code_only_while_waiting
    CHECK (status = 'awaiting_owner' OR (verification_uri IS NULL AND user_code IS NULL AND code_expires_at IS NULL)),
  CONSTRAINT dreamina_requests_waiting_has_code
    CHECK (status <> 'awaiting_owner' OR (verification_uri IS NOT NULL AND user_code IS NOT NULL)),
  CONSTRAINT dreamina_requests_finished
    CHECK ((status IN ('connected', 'tested', 'disconnected', 'failed')) = (finished_at IS NOT NULL)),
  CONSTRAINT dreamina_requests_outcome_matches_action CHECK (
    (status <> 'connected' OR action IN ('login', 'switch'))
    AND (status <> 'tested' OR action = 'test')
    AND (status <> 'disconnected' OR action = 'logout')
    AND (status <> 'awaiting_owner' OR action IN ('login', 'switch'))
  ),
  CONSTRAINT dreamina_requests_failed_has_message CHECK (status <> 'failed' OR (message IS NOT NULL AND ok IS FALSE)),
  -- A conta pode não ter nome, mas tem o instante em que foi lida.
  CONSTRAINT dreamina_requests_account_shape
    CHECK (account_checked_at IS NOT NULL OR (account_name IS NULL AND account_credits IS NULL AND credits_expire_at IS NULL))
);

CREATE INDEX dreamina_requests_recent_idx ON dreamina_requests (requested_at DESC, id DESC);
CREATE INDEX dreamina_requests_open_idx ON dreamina_requests (requested_at) WHERE status IN ('queued', 'awaiting_owner');

-- O estado só anda para frente, e um pedido terminado não muda (o histórico do que o dono fez com a conta).
CREATE FUNCTION dreamina_requests_guard() RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF (NEW.id, NEW.action, NEW.requested_at) IS DISTINCT FROM (OLD.id, OLD.action, OLD.requested_at) THEN
    RAISE EXCEPTION 'DREAMINA_REQUEST_IMMUTABLE: o pedido do dono não muda' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF OLD.status IN ('connected', 'tested', 'disconnected', 'failed') THEN
    RAISE EXCEPTION 'DREAMINA_REQUEST_FINISHED: um pedido terminado não muda' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF OLD.status = 'awaiting_owner' AND NEW.status = 'queued' THEN
    RAISE EXCEPTION 'DREAMINA_REQUEST_BACKWARDS: o login não volta para a fila' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END
$$;
CREATE TRIGGER dreamina_requests_guard BEFORE UPDATE ON dreamina_requests FOR EACH ROW EXECUTE FUNCTION dreamina_requests_guard();
CREATE TRIGGER dreamina_requests_no_delete BEFORE DELETE ON dreamina_requests FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
CREATE TRIGGER dreamina_requests_no_truncate BEFORE TRUNCATE ON dreamina_requests FOR EACH STATEMENT EXECUTE FUNCTION forbid_mutation();
