-- 0002 · Ledger: o registro somente-inserção de tudo que o sistema fez (IMPLEMENTATION.md §5.1 e §6).
-- Se não está no Ledger, não aconteceu (INV-009).

-- Catálogo dos tipos de evento aceitos. A semente vem da migração 0003 e é conferida contra
-- @homefy/contracts por teste. Adicionar um tipo = nova migração + schema zod + linha em §6.3.
CREATE TABLE event_types (
  type           text PRIMARY KEY CHECK (type ~ '^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$'),
  schema_version smallint NOT NULL DEFAULT 1 CHECK (schema_version >= 1),
  added_in       text NOT NULL
);

CREATE TABLE events (
  seq             bigserial PRIMARY KEY,                     -- ordem global; Last-Event-ID do SSE
  id              uuid NOT NULL UNIQUE,
  ts              timestamptz NOT NULL DEFAULT now(),
  type            text NOT NULL REFERENCES event_types (type),
  schema_version  smallint NOT NULL DEFAULT 1 CHECK (schema_version >= 1),
  subject_type    text NOT NULL CHECK (subject_type <> ''),
  subject_id      text NOT NULL CHECK (subject_id <> ''),
  actor           text NOT NULL
    CHECK (actor ~ '^(agent:A[0-9]|engine:E[1-3]|executor:X[1-5]|operator|shopify|meta|tiktok|system)$'),
  correlation_id  uuid NOT NULL,                             -- o fluxo inteiro (uma execução de playbook)
  causation_id    uuid,                                      -- o evento que causou este
  idempotency_key text UNIQUE CHECK (char_length(idempotency_key) <= 200),
  payload         jsonb NOT NULL CHECK (jsonb_typeof(payload) = 'object')
);
CREATE INDEX events_subject_idx ON events (subject_type, subject_id, seq);
CREATE INDEX events_type_ts_idx ON events (type, ts);
CREATE INDEX events_corr_idx    ON events (correlation_id, seq);

-- Somente inserção: UPDATE, DELETE e TRUNCATE falham, até para quem tem privilégio.
CREATE FUNCTION forbid_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME USING ERRCODE = 'integrity_constraint_violation';
END
$$;

CREATE TRIGGER events_append_only
  BEFORE UPDATE OR DELETE ON events
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();

CREATE TRIGGER events_no_truncate
  BEFORE TRUNCATE ON events
  FOR EACH STATEMENT EXECUTE FUNCTION forbid_mutation();

-- Avisa o despachante e o SSE. NOTIFY é transacional: só chega depois do COMMIT.
CREATE FUNCTION notify_event() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_notify('events_new', NEW.seq::text);
  RETURN NULL;
END
$$;

CREATE TRIGGER events_notify
  AFTER INSERT ON events
  FOR EACH ROW EXECUTE FUNCTION notify_event();

-- Outbox: o que já foi roteado a consumidores. A PK é a deduplicação definitiva do despachante.
CREATE TABLE event_dispatch (
  event_seq     bigint PRIMARY KEY REFERENCES events (seq),
  dispatched_at timestamptz NOT NULL DEFAULT now()
);

-- Deduplicação de entregas de webhook (Shopify, Evolution).
CREATE TABLE webhook_receipts (
  source      text NOT NULL CHECK (source IN ('shopify', 'evolution')),
  delivery_id text NOT NULL CHECK (delivery_id <> ''),
  topic       text NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  event_seq   bigint REFERENCES events (seq),
  PRIMARY KEY (source, delivery_id)
);

-- Quem pode emitir como quê. Defesa em profundidade: um processo comprometido não forja a identidade
-- de outro no Ledger. Papéis que não são da aplicação (migrador, testes) valem pelo CHECK da tabela.
CREATE FUNCTION actor_allowed_for_role(p_role text, p_actor text) RETURNS boolean
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT CASE p_role
    WHEN 'api_rw'       THEN p_actor ~ '^(operator|shopify|meta|tiktok|system|engine:E[1-3])$'
    WHEN 'agents_rw'    THEN p_actor ~ '^agent:A[0-9]$'
    WHEN 'executor_rw'  THEN p_actor ~ '^executor:X[1-5]$'
    WHEN 'scheduler_rw' THEN p_actor = 'system'
    ELSE true
  END
$$;

-- Único caminho de escrita no Ledger. Valida o tipo no catálogo, a identidade do emissor e aplica
-- idempotência por chave: repetir a chave devolve o evento original (inserted = false).
CREATE FUNCTION append_event(
  p_id              uuid,
  p_type            text,
  p_subject_type    text,
  p_subject_id      text,
  p_actor           text,
  p_correlation_id  uuid,
  p_causation_id    uuid,
  p_idempotency_key text,
  p_payload         jsonb,
  p_schema_version  smallint DEFAULT 1
) RETURNS TABLE (out_seq bigint, out_inserted boolean)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_seq bigint;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM event_types t WHERE t.type = p_type) THEN
    RAISE EXCEPTION 'unknown event type: %', p_type USING ERRCODE = 'invalid_parameter_value';
  END IF;

  IF NOT actor_allowed_for_role(session_user::text, p_actor) THEN
    RAISE EXCEPTION 'role % may not emit events as actor %', session_user, p_actor
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  INSERT INTO events AS e (id, type, schema_version, subject_type, subject_id, actor,
                           correlation_id, causation_id, idempotency_key, payload)
  VALUES (p_id, p_type, p_schema_version, p_subject_type, p_subject_id, p_actor,
          p_correlation_id, p_causation_id, p_idempotency_key, p_payload)
  ON CONFLICT (idempotency_key) DO NOTHING
  RETURNING e.seq INTO v_seq;

  IF v_seq IS NULL THEN
    -- Só uma chave de idempotência existente pode chegar aqui (chave NULL nunca conflita).
    SELECT e.seq INTO v_seq FROM events e WHERE e.idempotency_key = p_idempotency_key;
    RETURN QUERY SELECT v_seq, false;
  ELSE
    RETURN QUERY SELECT v_seq, true;
  END IF;
END
$$;
