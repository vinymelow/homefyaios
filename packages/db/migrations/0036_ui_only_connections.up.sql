-- 0036 · Tudo pelo Conexões (M11; ADR-053; ROADMAP T-1118; G-188).
--
--  · O cofre: a API passa a abrir uma lista FECHADA maior (ADR-052 ampliada): o client secret e o domínio da Shopify (conferir os webhooks),
--    o número do dono (só ele dá ordens) e o endereço, o bucket e as chaves de LEITURA do R2 (o proxy do vídeo), além da chave da Ultravox.
--    Nunca credencial de escrita: a regra continua no banco.
--  · `process_integrations`: o estado de cada integração em cada processo (ligada ou não, o que falta, a frase do motivo, quando o processo subiu
--    e quando recarregou). Cada processo grava SÓ as linhas dele, pela função `report_process_integrations()`, que tira o processo do papel da
--    conexão (ninguém escreve pelo outro). A API lê para a tela Saúde e o `/readyz`. É estado, não histórico: o Ledger guarda as ações
--    (`credential.*`), esta tabela guarda o que cada processo carregou agora.
--  · `channel.webhook_registered`: o executor registrou o webhook da Evolution na instância do dono (sem o segredo).

ALTER TABLE credential_versions DROP CONSTRAINT credential_api_reads_only_listed;
ALTER TABLE credential_versions ADD CONSTRAINT credential_api_reads_only_listed
  CHECK (reader <> 'api' OR (NOT is_write AND (service || '.' || field) IN (
    'shopify.shop_domain', 'shopify.client_secret', 'evolution.owner_number', 'r2.endpoint', 'r2.bucket',
    'r2.access_key_read', 'r2.secret_key_read', 'ultravox.api_key'
  )));

CREATE TABLE process_integrations (
  process      text NOT NULL CHECK (process IN ('alfred-api', 'alfred-scheduler', 'alfred-agents', 'alfred-executor')),
  integration  text NOT NULL CHECK (integration ~ '^[a-z][a-z0-9_]{1,40}$'),
  state        text NOT NULL CHECK (state IN ('on', 'off')),
  -- Ligada contra um serviço falso (desenvolvimento e testes, INV-013).
  simulated    boolean NOT NULL,
  -- Os campos do cofre que faltam (`serviço.campo`), para a tela apontar onde conectar.
  missing      text[] NOT NULL DEFAULT '{}'
                 CHECK (cardinality(missing) <= 12
                        AND array_to_string(missing, ',') ~ '^([a-z][a-z0-9_]{1,30}\.[a-z][a-z0-9_]{1,30}(,[a-z][a-z0-9_]{1,30}\.[a-z][a-z0-9_]{1,30})*)?$'),
  -- Uma frase curta escrita pelo Alfred (nunca o que a plataforma respondeu, INV-004; nunca um segredo, INV-008).
  detail       text CHECK (char_length(detail) BETWEEN 1 AND 200),
  -- Quando o processo (o mesmo PID) subiu, e quando carregou esta configuração (boot ou recarga do cofre).
  started_at   timestamptz NOT NULL,
  loaded_at    timestamptz NOT NULL DEFAULT now(),
  reloads      integer NOT NULL DEFAULT 0 CHECK (reloads >= 0),
  PRIMARY KEY (process, integration)
);

CREATE FUNCTION report_process_integrations(p_started_at timestamptz, p_reloads integer, p_rows jsonb)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_process text := CASE session_user::text
    WHEN 'api_rw' THEN 'alfred-api'
    WHEN 'scheduler_rw' THEN 'alfred-scheduler'
    WHEN 'agents_rw' THEN 'alfred-agents'
    WHEN 'executor_rw' THEN 'alfred-executor'
  END;
BEGIN
  IF v_process IS NULL THEN
    RAISE EXCEPTION 'PROCESS_INTEGRATIONS_ROLE: o papel % não é de um processo da Alfred', session_user
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF jsonb_typeof(p_rows) IS DISTINCT FROM 'array' OR jsonb_array_length(p_rows) > 40 THEN
    RAISE EXCEPTION 'PROCESS_INTEGRATIONS_SHAPE: esperava uma lista de até 40 integrações'
      USING ERRCODE = 'invalid_parameter_value';
  END IF;
  DELETE FROM process_integrations p
   WHERE p.process = v_process
     AND p.integration NOT IN (SELECT r ->> 'integration' FROM jsonb_array_elements(p_rows) r);
  INSERT INTO process_integrations AS p (process, integration, state, simulated, missing, detail, started_at, loaded_at, reloads)
  SELECT v_process,
         r ->> 'integration',
         r ->> 'state',
         COALESCE((r ->> 'simulated')::boolean, false),
         ARRAY(SELECT jsonb_array_elements_text(COALESCE(r -> 'missing', '[]'::jsonb))),
         NULLIF(r ->> 'detail', ''),
         p_started_at,
         now(),
         p_reloads
    FROM jsonb_array_elements(p_rows) r
  ON CONFLICT (process, integration) DO UPDATE
     SET state = EXCLUDED.state, simulated = EXCLUDED.simulated, missing = EXCLUDED.missing, detail = EXCLUDED.detail,
         started_at = EXCLUDED.started_at, loaded_at = EXCLUDED.loaded_at, reloads = EXCLUDED.reloads;
END
$$;

INSERT INTO event_types (type, added_in) VALUES ('channel.webhook_registered', '0036');
