-- 0004 · Governança e execução (IMPLEMENTATION.md §5.4, §9, §10.1).
-- Agentes propõem, a política decide, executores executam. Aqui o banco impõe o que o código promete:
--  · a máquina de estados da proposta não pode ser contornada por nenhum papel (INV-002);
--  · uma ação concluída sempre carrega como desfazê-la (INV-003);
--  · decisões da política são evidência e não mudam (INV-009 por analogia);
--  · o kill switch só desce por quem tem passkey (INV-015) e nunca muda sem emitir o evento.
-- As chaves estrangeiras de proposals para workflow_runs e agent_tasks entram com o M2 (expandir).

CREATE TYPE proposal_status AS ENUM (
  'pending_policy', 'allowed', 'awaiting_approval', 'approved', 'denied',
  'rejected', 'expired', 'executing', 'executed', 'failed', 'rolled_back'
);

CREATE TABLE proposals (
  id                  uuid PRIMARY KEY,
  run_id              uuid,
  agent_task_id       uuid,
  proposed_by         text NOT NULL CHECK (proposed_by ~ '^(agent:A[0-9]|engine:E[1-3]|operator)$'),
  action_type         text NOT NULL CHECK (action_type ~ '^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$'),
  target              jsonb NOT NULL,
  payload             jsonb NOT NULL,
  rationale           text NOT NULL CHECK (char_length(rationale) > 0),
  risk                text NOT NULL CHECK (risk IN ('low', 'medium', 'high')),
  money_at_risk_cents bigint NOT NULL DEFAULT 0 CHECK (money_at_risk_cents >= 0),
  status              proposal_status NOT NULL DEFAULT 'pending_policy',
  expires_at          timestamptz NOT NULL,
  created_at          timestamptz NOT NULL DEFAULT now(),
  CHECK (expires_at > created_at)
);
CREATE INDEX proposals_open ON proposals (status, expires_at)
  WHERE status IN ('pending_policy', 'awaiting_approval', 'approved');

CREATE FUNCTION proposal_transition_ok(p_from proposal_status, p_to proposal_status) RETURNS boolean
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT CASE p_from
    WHEN 'pending_policy'    THEN p_to IN ('allowed', 'awaiting_approval', 'denied')
    WHEN 'awaiting_approval' THEN p_to IN ('approved', 'rejected', 'expired', 'denied')
    WHEN 'allowed'           THEN p_to IN ('executing', 'expired')
    WHEN 'approved'          THEN p_to IN ('executing', 'expired')
    WHEN 'executing'         THEN p_to IN ('executed', 'failed')
    WHEN 'executed'          THEN p_to IN ('rolled_back')
    ELSE false -- denied, rejected, expired, failed, rolled_back são terminais
  END
$$;

-- Depois de criada, a proposta só muda de status (e o prazo só anda para a frente, por causa do "adiar").
CREATE FUNCTION proposals_guard() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF (NEW.id, NEW.run_id, NEW.agent_task_id, NEW.proposed_by, NEW.action_type, NEW.target,
      NEW.payload, NEW.rationale, NEW.risk, NEW.money_at_risk_cents, NEW.created_at)
     IS DISTINCT FROM
     (OLD.id, OLD.run_id, OLD.agent_task_id, OLD.proposed_by, OLD.action_type, OLD.target,
      OLD.payload, OLD.rationale, OLD.risk, OLD.money_at_risk_cents, OLD.created_at) THEN
    RAISE EXCEPTION 'PROPOSAL_IMMUTABLE: only status and expires_at may change'
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF NEW.expires_at < OLD.expires_at THEN
    RAISE EXCEPTION 'PROPOSAL_EXPIRY_CANNOT_SHRINK' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status AND NOT proposal_transition_ok(OLD.status, NEW.status) THEN
    RAISE EXCEPTION 'PROPOSAL_BAD_TRANSITION: % -> %', OLD.status, NEW.status
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER proposals_guard BEFORE UPDATE ON proposals
  FOR EACH ROW EXECUTE FUNCTION proposals_guard();

-- Uma proposta SEMPRE nasce em pending_policy (ninguém a cria já aprovada) e só pode declarar uma origem
-- compatível com o papel que a insere: um agente não se passa por "operator" nem por um motor.
CREATE FUNCTION proposals_insert_guard() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.status <> 'pending_policy' THEN
    RAISE EXCEPTION 'PROPOSAL_BAD_INITIAL_STATUS: %', NEW.status USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF NOT actor_allowed_for_role(session_user::text, NEW.proposed_by) THEN
    RAISE EXCEPTION 'PROPOSAL_FORGED_ORIGIN: role % may not propose as %', session_user, NEW.proposed_by
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER proposals_insert_guard BEFORE INSERT ON proposals
  FOR EACH ROW EXECUTE FUNCTION proposals_insert_guard();

CREATE TABLE policy_decisions (
  id             uuid PRIMARY KEY,
  proposal_id    uuid NOT NULL REFERENCES proposals (id),
  decision       text NOT NULL CHECK (decision IN ('ALLOW', 'REQUIRE_APPROVAL', 'DENY')),
  rule_ids       text[] NOT NULL CHECK (cardinality(rule_ids) > 0),
  policy_version text NOT NULL,
  facts          jsonb NOT NULL,                              -- os números exatos usados na decisão
  evaluated_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX policy_decisions_proposal_idx ON policy_decisions (proposal_id, evaluated_at);

CREATE TRIGGER policy_decisions_append_only
  BEFORE UPDATE OR DELETE ON policy_decisions
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();

-- "#214": código curto sequencial do cartão de decisão.
CREATE SEQUENCE approval_code_seq START 100;

CREATE TABLE approvals (
  id           uuid PRIMARY KEY,
  proposal_id  uuid NOT NULL UNIQUE REFERENCES proposals (id),
  short_code   int NOT NULL UNIQUE DEFAULT nextval('approval_code_seq'),
  requested_at timestamptz NOT NULL DEFAULT now(),
  expires_at   timestamptz NOT NULL,
  decision     text CHECK (decision IN ('approve', 'reject', 'defer')),
  decided_at   timestamptz,
  decided_via  text CHECK (decided_via IN ('whatsapp', 'jarvis', 'voice')),
  note         text,
  CHECK ((decision IS NULL) = (decided_at IS NULL)),
  CHECK ((decision IS NULL) = (decided_via IS NULL))
);
ALTER SEQUENCE approval_code_seq OWNED BY approvals.short_code;

-- Aprovar ou rejeitar é definitivo; só "adiar" pode ser substituído por uma decisão.
CREATE FUNCTION approvals_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.id, NEW.proposal_id, NEW.short_code, NEW.requested_at)
     IS DISTINCT FROM (OLD.id, OLD.proposal_id, OLD.short_code, OLD.requested_at) THEN
    RAISE EXCEPTION 'APPROVAL_IMMUTABLE' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF OLD.decision IN ('approve', 'reject') THEN
    RAISE EXCEPTION 'APPROVAL_FINAL: already % ', OLD.decision USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER approvals_guard BEFORE UPDATE ON approvals
  FOR EACH ROW EXECUTE FUNCTION approvals_guard();

CREATE TABLE actions (
  id              uuid PRIMARY KEY,
  proposal_id     uuid NOT NULL UNIQUE REFERENCES proposals (id),
  executor        text NOT NULL CHECK (executor ~ '^X[1-5]$'),
  idempotency_key text NOT NULL UNIQUE,
  status          text NOT NULL CHECK (status IN ('started', 'succeeded', 'failed', 'rolled_back')),
  request         jsonb NOT NULL,
  response        jsonb,
  external_ref    text,
  rollback        jsonb,                                       -- como desfazer; {"kind":"none",...} se irreversível
  started_at      timestamptz NOT NULL DEFAULT now(),
  finished_at     timestamptz,
  error           text,
  -- INV-003: nada é "concluído" sem dizer como desfazer (ou dizer, explicitamente, que não dá)
  CHECK (status IN ('started', 'failed') OR rollback IS NOT NULL)
);

CREATE FUNCTION actions_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.id, NEW.proposal_id, NEW.executor, NEW.idempotency_key, NEW.request, NEW.started_at)
     IS DISTINCT FROM (OLD.id, OLD.proposal_id, OLD.executor, OLD.idempotency_key, OLD.request, OLD.started_at) THEN
    RAISE EXCEPTION 'ACTION_IMMUTABLE: only status, response, external_ref, rollback, finished_at and error may change'
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status AND NOT (
       (OLD.status = 'started'   AND NEW.status IN ('succeeded', 'failed'))
    OR (OLD.status = 'succeeded' AND NEW.status = 'rolled_back')
  ) THEN
    RAISE EXCEPTION 'ACTION_BAD_TRANSITION: % -> %', OLD.status, NEW.status
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER actions_guard BEFORE UPDATE ON actions
  FOR EACH ROW EXECUTE FUNCTION actions_guard();

-- Uma ação nasce "started": o executor registra a intenção ANTES de agir e conclui depois.
CREATE FUNCTION actions_insert_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status <> 'started' THEN
    RAISE EXCEPTION 'ACTION_BAD_INITIAL_STATUS: %', NEW.status USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER actions_insert_guard BEFORE INSERT ON actions
  FOR EACH ROW EXECUTE FUNCTION actions_insert_guard();

CREATE TABLE limits (
  key        text PRIMARY KEY CHECK (key ~ '^[a-z][a-z0-9_.]*$'),   -- 'ads.daily_spend_cap_cents'
  value      numeric NOT NULL,
  updated_by text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE autonomy_levels (
  action_type text PRIMARY KEY CHECK (action_type ~ '^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$'),
  level       smallint NOT NULL CHECK (level BETWEEN 0 AND 4),
  unlocked_at timestamptz,
  unlocked_by text,
  evidence    jsonb                                            -- prova de que o critério foi cumprido
);

-- Kill switch: 0 normal · 1 sem escala · 2 anúncios pausados · 3 congelado (IMPLEMENTATION.md §14.3).
CREATE TABLE killswitch (
  id         smallint PRIMARY KEY CHECK (id = 1),
  level      smallint NOT NULL DEFAULT 0 CHECK (level BETWEEN 0 AND 3),
  changed_at timestamptz NOT NULL DEFAULT now(),
  changed_by text NOT NULL
    CHECK (changed_by ~ '^(agent:A[0-9]|engine:E[1-3]|executor:X[1-5]|operator|shopify|meta|tiktok|system)$'),
  reason     text
);
INSERT INTO killswitch (id, level, changed_by, reason) VALUES (1, 0, 'system', 'estado inicial');

-- Subir é sempre seguro: reduz risco. Só sobe, nunca desce, e é idempotente (nível igual ou menor = não faz nada).
-- A tabela e o evento killswitch.changed mudam na MESMA transação: se o evento falhar, o nível não muda.
CREATE FUNCTION raise_killswitch(
  p_level          smallint,
  p_reason         text,
  p_actor          text,
  p_event_id       uuid,
  p_correlation_id uuid
) RETURNS TABLE (out_from smallint, out_to smallint, out_changed boolean)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_old smallint;
BEGIN
  IF p_level NOT BETWEEN 1 AND 3 THEN
    RAISE EXCEPTION 'KILLSWITCH_BAD_LEVEL: % (raise accepts 1 to 3)', p_level USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF p_reason IS NULL OR btrim(p_reason) = '' THEN
    RAISE EXCEPTION 'KILLSWITCH_REASON_REQUIRED' USING ERRCODE = 'invalid_parameter_value';
  END IF;

  SELECT k.level INTO v_old FROM killswitch k WHERE k.id = 1 FOR UPDATE;
  IF p_level <= v_old THEN
    RETURN QUERY SELECT v_old, v_old, false;
    RETURN;
  END IF;

  UPDATE killswitch k
     SET level = p_level, changed_at = now(), changed_by = p_actor, reason = p_reason
   WHERE k.id = 1;

  PERFORM append_event(p_event_id, 'killswitch.changed', 'killswitch', 'global', p_actor,
                       p_correlation_id, NULL, NULL,
                       jsonb_build_object('from', v_old, 'to', p_level, 'reason', p_reason));
  RETURN QUERY SELECT v_old, p_level, true;
END
$$;

-- Descer é exclusivo da api, e a rota exige passkey recente (INV-015). Aqui o banco só garante a mecânica.
CREATE FUNCTION lower_killswitch(
  p_level          smallint,
  p_reason         text,
  p_actor          text,
  p_event_id       uuid,
  p_correlation_id uuid
) RETURNS TABLE (out_from smallint, out_to smallint, out_changed boolean)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_old smallint;
BEGIN
  IF p_level NOT BETWEEN 0 AND 2 THEN
    RAISE EXCEPTION 'KILLSWITCH_BAD_LEVEL: % (lower accepts 0 to 2)', p_level USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF p_reason IS NULL OR btrim(p_reason) = '' THEN
    RAISE EXCEPTION 'KILLSWITCH_REASON_REQUIRED' USING ERRCODE = 'invalid_parameter_value';
  END IF;

  SELECT k.level INTO v_old FROM killswitch k WHERE k.id = 1 FOR UPDATE;
  IF p_level >= v_old THEN
    RETURN QUERY SELECT v_old, v_old, false;
    RETURN;
  END IF;

  UPDATE killswitch k
     SET level = p_level, changed_at = now(), changed_by = p_actor, reason = p_reason
   WHERE k.id = 1;

  PERFORM append_event(p_event_id, 'killswitch.changed', 'killswitch', 'global', p_actor,
                       p_correlation_id, NULL, NULL,
                       jsonb_build_object('from', v_old, 'to', p_level, 'reason', p_reason));
  RETURN QUERY SELECT v_old, p_level, true;
END
$$;

-- Único caminho de mudança de status para o executor (INV-002). Confere, no banco, o que o laço do
-- executor também confere: proposta liberada pela política (ALLOW) ou aprovada por humano, não expirada,
-- sem negativa registrada e com o kill switch abaixo do nível 3.
CREATE FUNCTION mark_proposal(p_proposal_id uuid, p_to proposal_status) RETURNS proposal_status
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v        proposals%ROWTYPE;
  v_level  smallint;
BEGIN
  IF p_to NOT IN ('executing', 'executed', 'failed', 'rolled_back') THEN
    RAISE EXCEPTION 'MARK_FORBIDDEN_TARGET: executors may only move a proposal to executing, executed, failed or rolled_back'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  SELECT * INTO v FROM proposals WHERE id = p_proposal_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'PROPOSAL_NOT_FOUND: %', p_proposal_id USING ERRCODE = 'no_data_found';
  END IF;

  IF p_to = 'executing' THEN
    IF v.status NOT IN ('allowed', 'approved') THEN
      RAISE EXCEPTION 'PROPOSAL_NOT_RELEASED: status is %', v.status USING ERRCODE = 'integrity_constraint_violation';
    END IF;
    IF v.expires_at <= now() THEN
      RAISE EXCEPTION 'PROPOSAL_EXPIRED: %', v.expires_at USING ERRCODE = 'integrity_constraint_violation';
    END IF;
    IF EXISTS (SELECT 1 FROM policy_decisions d WHERE d.proposal_id = v.id AND d.decision = 'DENY') THEN
      RAISE EXCEPTION 'PROPOSAL_DENIED' USING ERRCODE = 'integrity_constraint_violation';
    END IF;
    IF v.status = 'allowed' AND NOT EXISTS (
         SELECT 1 FROM policy_decisions d WHERE d.proposal_id = v.id AND d.decision = 'ALLOW') THEN
      RAISE EXCEPTION 'PROPOSAL_WITHOUT_ALLOW' USING ERRCODE = 'integrity_constraint_violation';
    END IF;
    IF v.status = 'approved' AND NOT EXISTS (
         SELECT 1 FROM approvals a WHERE a.proposal_id = v.id AND a.decision = 'approve') THEN
      RAISE EXCEPTION 'PROPOSAL_WITHOUT_APPROVAL' USING ERRCODE = 'integrity_constraint_violation';
    END IF;
    SELECT k.level INTO v_level FROM killswitch k WHERE k.id = 1;
    IF v_level >= 3 THEN
      RAISE EXCEPTION 'KILLSWITCH_FROZEN: level %', v_level USING ERRCODE = 'integrity_constraint_violation';
    END IF;
  END IF;

  UPDATE proposals SET status = p_to WHERE id = p_proposal_id; -- proposals_guard valida a transição
  RETURN p_to;
END
$$;
