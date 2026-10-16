-- 0013 · Os canais com o dono (M4; ADR-039, ADR-040; IMPLEMENTATION.md §5.5, §5.9, §6.3, §10.4, §10.5).
-- O que o banco passa a impor para o WhatsApp e a voz:
--  · `messages` é a caixa de entrada E a de saída (G-76). Só o alfred-api cria linhas (a entrada em `received` ou `ignored`, a
--    saída em `queued`); o conteúdo de uma linha nunca muda; o envio só anda pelas transições permitidas e só o executor (X3) o
--    faz; a entrada só anda `received -> handled` e só a API o faz. Uma mensagem de quem não é o dono é guardada SEM corpo
--    (INV-004, INV-025). A mesma mensagem recebida duas vezes é uma linha só; a mesma `dedupe_key` nunca vira dois envios (G-77);
--  · `voice_calls` guarda a chamada de voz com o HMAC do token (nunca o token) e o encerramento numa única atualização; depois
--    de encerrada não muda mais (INV-026, G-88);
--  · `voice_confirmations` é a segunda fase do `decide` por voz: só vale o que o dono foi OUVIDO dizer (`heard_at`) dentro do
--    prazo, e só uma vez (`consumed_at`) (G-86);
--  · os dois eventos de voz entram no catálogo do Ledger (G-87).

INSERT INTO event_types (type, added_in) VALUES
  ('voice.session.started', '0013'),
  ('voice.session.ended', '0013');

-- --- messages ------------------------------------------------------------------------------------------------------
CREATE TABLE messages (
  id                 uuid PRIMARY KEY,
  channel            text NOT NULL CHECK (channel = 'whatsapp'),
  direction          text NOT NULL CHECK (direction IN ('in', 'out')),
  kind               text NOT NULL CHECK (kind IN ('command', 'text', 'card', 'briefing', 'alert', 'reply')),
  status             text NOT NULL CHECK (status IN ('received', 'handled', 'ignored', 'queued', 'sending', 'sent', 'failed', 'skipped')),
  severity           text NOT NULL DEFAULT 'normal' CHECK (severity IN ('normal', 'critical')),
  external_id        text CHECK (external_id <> ''),
  quoted_external_id text CHECK (quoted_external_id <> ''),
  body               text,
  parsed_command     jsonb,
  approval_id        uuid REFERENCES approvals (id),
  dedupe_key         text CHECK (dedupe_key <> ''),
  send_after         timestamptz,
  attempts           integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  last_error         text,
  ignored_reason     text CHECK (ignored_reason IN ('not_operator', 'group', 'from_me', 'not_text', 'forwarded', 'too_old', 'unverified_sender')),
  handled_note       text,
  created_at         timestamptz NOT NULL DEFAULT now(),
  sent_at            timestamptz,
  handled_at         timestamptz,
  -- Entrada e saída têm formas diferentes, e o banco não deixa uma linha ser as duas.
  CONSTRAINT messages_shape CHECK (
    (direction = 'in'
       AND kind IN ('command', 'text')
       AND status IN ('received', 'handled', 'ignored')
       AND external_id IS NOT NULL
       AND dedupe_key IS NULL AND send_after IS NULL AND sent_at IS NULL AND attempts = 0 AND last_error IS NULL
       AND ((status = 'ignored') = (ignored_reason IS NOT NULL))
       AND ((status = 'ignored') = (body IS NULL))
       AND (status = 'ignored' OR (kind = 'command') = (parsed_command IS NOT NULL))
       AND (status <> 'ignored' OR (kind = 'text' AND parsed_command IS NULL AND quoted_external_id IS NULL))
       AND ((status = 'handled') = (handled_at IS NOT NULL)))
    OR
    (direction = 'out'
       AND kind IN ('card', 'briefing', 'alert', 'reply')
       AND status IN ('queued', 'sending', 'sent', 'failed', 'skipped')
       AND dedupe_key IS NOT NULL
       AND body IS NOT NULL AND body <> '' AND char_length(body) <= 4000
       AND parsed_command IS NULL AND quoted_external_id IS NULL AND ignored_reason IS NULL
       AND handled_at IS NULL AND handled_note IS NULL
       AND ((status = 'sent') = (sent_at IS NOT NULL))
       AND ((status = 'sent') = (external_id IS NOT NULL)))
  )
);

-- A mesma mensagem entregue duas vezes é uma linha só; a mesma chave de envio nunca vira dois envios.
CREATE UNIQUE INDEX messages_in_external_uidx ON messages (channel, external_id) WHERE direction = 'in';
CREATE UNIQUE INDEX messages_out_external_uidx ON messages (channel, external_id) WHERE direction = 'out' AND external_id IS NOT NULL;
CREATE UNIQUE INDEX messages_dedupe_uidx ON messages (dedupe_key) WHERE dedupe_key IS NOT NULL;
-- A fila do enviador (o que espera, o que ficou parado enviando) e a conversa (a gaveta do Jarvis).
CREATE INDEX messages_outbox_idx ON messages (send_after NULLS FIRST, created_at) WHERE direction = 'out' AND status IN ('queued', 'sending');
CREATE INDEX messages_recent_idx ON messages (created_at DESC, id DESC);
-- O cartão de uma aprovação (para citar, responder e reconhecer a resposta) e a cota do dia.
CREATE INDEX messages_approval_idx ON messages (approval_id, direction, kind, created_at) WHERE approval_id IS NOT NULL;
CREATE INDEX messages_cards_idx ON messages (created_at) WHERE direction = 'out' AND kind = 'card';

CREATE FUNCTION message_transition_ok(p_direction text, p_from text, p_to text) RETURNS boolean
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT CASE p_direction
    WHEN 'in' THEN p_from = 'received' AND p_to = 'handled'
    ELSE CASE p_from
      WHEN 'queued'  THEN p_to IN ('sending', 'skipped')
      WHEN 'sending' THEN p_to IN ('sent', 'failed', 'queued', 'skipped')
      ELSE false -- sent, failed e skipped são finais
    END
  END
$$;

-- Só o alfred-api cria mensagens, e toda linha nasce no estado inicial da sua direção.
CREATE FUNCTION messages_insert_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF session_user IN ('executor_rw', 'scheduler_rw', 'agents_rw') THEN
    RAISE EXCEPTION 'MESSAGE_FORBIDDEN_WRITER: só o alfred-api cria mensagens (G-76)'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW.direction = 'in' AND NEW.status NOT IN ('received', 'ignored') THEN
    RAISE EXCEPTION 'MESSAGE_BAD_INITIAL_STATUS: a entrada nasce received ou ignored, não %', NEW.status
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF NEW.direction = 'out' AND NEW.status <> 'queued' THEN
    RAISE EXCEPTION 'MESSAGE_BAD_INITIAL_STATUS: a saída nasce queued, não %', NEW.status
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER messages_insert_guard BEFORE INSERT ON messages
  FOR EACH ROW EXECUTE FUNCTION messages_insert_guard();

-- O conteúdo nunca muda: só o andamento (status, tentativas, id devolvido pela Evolution, instante do envio, nota de quem tratou).
CREATE FUNCTION messages_guard() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF (NEW.id, NEW.channel, NEW.direction, NEW.kind, NEW.severity, NEW.body, NEW.parsed_command, NEW.quoted_external_id,
      NEW.approval_id, NEW.dedupe_key, NEW.ignored_reason, NEW.created_at)
     IS DISTINCT FROM
     (OLD.id, OLD.channel, OLD.direction, OLD.kind, OLD.severity, OLD.body, OLD.parsed_command, OLD.quoted_external_id,
      OLD.approval_id, OLD.dedupe_key, OLD.ignored_reason, OLD.created_at) THEN
    RAISE EXCEPTION 'MESSAGE_IMMUTABLE: só o andamento de uma mensagem muda' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF OLD.external_id IS NOT NULL AND NEW.external_id IS DISTINCT FROM OLD.external_id THEN
    RAISE EXCEPTION 'MESSAGE_IMMUTABLE: o id da mensagem na plataforma não muda' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF NEW.attempts < OLD.attempts THEN
    RAISE EXCEPTION 'MESSAGE_ATTEMPTS_DECREASE: as tentativas só aumentam' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF NOT message_transition_ok(OLD.direction, OLD.status, NEW.status) THEN
      RAISE EXCEPTION 'MESSAGE_BAD_TRANSITION: % -> %', OLD.status, NEW.status USING ERRCODE = 'integrity_constraint_violation';
    END IF;
    -- A entrada é da API; a saída é do enviador (X3, no executor).
    IF OLD.direction = 'in' AND session_user IN ('executor_rw', 'scheduler_rw', 'agents_rw') THEN
      RAISE EXCEPTION 'MESSAGE_FORBIDDEN_WRITER: só o alfred-api trata a entrada' USING ERRCODE = 'insufficient_privilege';
    END IF;
    IF OLD.direction = 'out' AND session_user IN ('api_rw', 'scheduler_rw', 'agents_rw') THEN
      RAISE EXCEPTION 'MESSAGE_FORBIDDEN_WRITER: só o executor (X3) envia' USING ERRCODE = 'insufficient_privilege';
    END IF;
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER messages_guard BEFORE UPDATE ON messages
  FOR EACH ROW EXECUTE FUNCTION messages_guard();

-- --- voice_calls ---------------------------------------------------------------------------------------------------
CREATE TABLE voice_calls (
  id               uuid PRIMARY KEY,
  external_call_id text CHECK (external_call_id <> ''),
  token_hash       text NOT NULL UNIQUE CHECK (token_hash <> ''),
  prompt_hash      text NOT NULL CHECK (prompt_hash <> ''),
  mode             text NOT NULL CHECK (mode IN ('real', 'fake')),
  created_at       timestamptz NOT NULL DEFAULT now(),
  expires_at       timestamptz NOT NULL,
  ended_at         timestamptz,
  ended_by         text CHECK (ended_by IN ('client', 'expired')),
  seconds          integer CHECK (seconds >= 0),
  cost_usd_micros  bigint CHECK (cost_usd_micros >= 0),
  CHECK (expires_at > created_at),
  CHECK ((ended_at IS NULL) = (ended_by IS NULL)),
  CHECK ((ended_at IS NULL) = (seconds IS NULL)),
  CHECK ((ended_at IS NULL) = (cost_usd_micros IS NULL))
);
CREATE INDEX voice_calls_created_idx ON voice_calls (created_at);
CREATE INDEX voice_calls_open_idx ON voice_calls (expires_at) WHERE ended_at IS NULL;

CREATE FUNCTION voice_calls_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.id, NEW.external_call_id, NEW.token_hash, NEW.prompt_hash, NEW.mode, NEW.created_at, NEW.expires_at)
     IS DISTINCT FROM
     (OLD.id, OLD.external_call_id, OLD.token_hash, OLD.prompt_hash, OLD.mode, OLD.created_at, OLD.expires_at) THEN
    RAISE EXCEPTION 'VOICE_CALL_IMMUTABLE: só o encerramento de uma chamada muda' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF OLD.ended_at IS NOT NULL THEN
    RAISE EXCEPTION 'VOICE_CALL_ENDED: a chamada já foi encerrada' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER voice_calls_guard BEFORE UPDATE ON voice_calls
  FOR EACH ROW EXECUTE FUNCTION voice_calls_guard();

-- --- voice_confirmations -------------------------------------------------------------------------------------------
CREATE TABLE voice_confirmations (
  id          uuid PRIMARY KEY,
  call_id     uuid NOT NULL REFERENCES voice_calls (id),
  short_code  integer NOT NULL CHECK (short_code > 0),
  decision    text NOT NULL CHECK (decision IN ('approve', 'reject', 'defer')),
  phrase      text NOT NULL CHECK (phrase <> ''),
  created_at  timestamptz NOT NULL DEFAULT now(),
  expires_at  timestamptz NOT NULL,
  heard_at    timestamptz,
  consumed_at timestamptz,
  CHECK (expires_at > created_at),
  CHECK (consumed_at IS NULL OR heard_at IS NOT NULL) -- só se consome o que o dono foi ouvido dizendo
);
CREATE INDEX voice_confirmations_call_idx ON voice_confirmations (call_id, short_code, created_at DESC);

CREATE FUNCTION voice_confirmations_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.id, NEW.call_id, NEW.short_code, NEW.decision, NEW.phrase, NEW.created_at, NEW.expires_at)
     IS DISTINCT FROM
     (OLD.id, OLD.call_id, OLD.short_code, OLD.decision, OLD.phrase, OLD.created_at, OLD.expires_at) THEN
    RAISE EXCEPTION 'VOICE_CONFIRMATION_IMMUTABLE: só ouvir e consumir mudam uma confirmação' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  -- `heard_at` e `consumed_at` só passam de nulo para um instante, uma vez, e nunca depois do prazo.
  IF OLD.heard_at IS NOT NULL AND NEW.heard_at IS DISTINCT FROM OLD.heard_at THEN
    RAISE EXCEPTION 'VOICE_CONFIRMATION_FINAL: a fala já foi registrada' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF OLD.consumed_at IS NOT NULL AND NEW.consumed_at IS DISTINCT FROM OLD.consumed_at THEN
    RAISE EXCEPTION 'VOICE_CONFIRMATION_FINAL: a confirmação já foi usada' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF (NEW.heard_at IS DISTINCT FROM OLD.heard_at OR NEW.consumed_at IS DISTINCT FROM OLD.consumed_at)
     AND now() > OLD.expires_at THEN
    RAISE EXCEPTION 'VOICE_CONFIRMATION_EXPIRED: o prazo da confirmação passou' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER voice_confirmations_guard BEFORE UPDATE ON voice_confirmations
  FOR EACH ROW EXECUTE FUNCTION voice_confirmations_guard();
