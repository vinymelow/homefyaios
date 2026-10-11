-- 0008 · M2: Product Engine em rascunho (IMPLEMENTATION.md §5.2, §5.3, §5.5, §7, §8, §9; ADR-033, ADR-034).
--
--  · playbook_versions, workflow_runs e workflow_steps: o orquestrador (alfred-scheduler) e o estado de cada execução;
--  · agent_tasks, artifacts, evidence, product_facts, copy_claims e cost_ledger: o que os agentes produzem;
--  · INV-020: frase de copy sem fato não existe. Cardinalidade E existência, no mesmo produto, com ao menos um fato
--    FACT ou INFERENCE (os que sustentam texto de venda);
--  · um fato nunca ganha confiança sozinho: `FACT` exige evidência ou confirmação do dono, e só o `api_rw` pode
--    declarar `verified_by = operator`;
--  · proposals.run_id e proposals.agent_task_id ganham as chaves estrangeiras que o M0 deixou para este marco, e
--    `proposed_by` aceita `system` (o orquestrador, sem LLM), que só o scheduler_rw consegue declarar (ADR-033).
-- Nada aqui apaga dado: as tabelas de produção do agente são somente-inserção, com as poucas colunas de estado
-- liberadas por gatilho.

CREATE TYPE fact_class AS ENUM ('FACT', 'INFERENCE', 'CLAIM', 'UNVERIFIED');

-- Comando do dono para cancelar ou repetir uma execução bloqueada (§11.2): vira evento para ficar no Ledger.
INSERT INTO event_types (type, added_in) VALUES ('run.control_requested', '0008');

-- Notas e restrições do envio do produto (§13.2). Do dono; escritas só no envio (G-26).
ALTER TABLE products ADD COLUMN notes text;

-- Só o dono (api_rw) envia produtos, e um produto enviado nasce em SUBMITTED. O sincronizador (scheduler_rw) importa
-- produtos que já existem na Shopify em qualquer estágio (M1).
CREATE FUNCTION products_insert_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF session_user = 'api_rw' AND (NEW.stage <> 'SUBMITTED' OR NEW.shopify_gid IS NOT NULL) THEN
    RAISE EXCEPTION 'PRODUCT_BAD_SUBMISSION: o envio cria produto novo em SUBMITTED, sem GID da Shopify'
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER products_insert_guard BEFORE INSERT ON products
  FOR EACH ROW EXECUTE FUNCTION products_insert_guard();

-- --- Playbooks e execuções ------------------------------------------------------------------------------------
-- Cada versão carregada no boot fica guardada: uma execução resolve o playbook pelo (id, hash) dela e "mudar um
-- playbook nunca altera execuções em andamento" (§7.1, G-25).
CREATE TABLE playbook_versions (
  playbook_id   text NOT NULL CHECK (playbook_id ~ '^PLB-[A-Z]+-[0-9]{3}$'),
  hash          text NOT NULL CHECK (hash ~ '^[0-9a-f]{64}$'),
  version       text NOT NULL CHECK (version ~ '^[0-9]+\.[0-9]+\.[0-9]+$'),
  definition    jsonb NOT NULL CHECK (jsonb_typeof(definition) = 'object'),
  first_seen_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (playbook_id, hash)
);
CREATE TRIGGER playbook_versions_immutable
  BEFORE UPDATE OR DELETE ON playbook_versions
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
CREATE TRIGGER playbook_versions_no_truncate
  BEFORE TRUNCATE ON playbook_versions
  FOR EACH STATEMENT EXECUTE FUNCTION forbid_mutation();

CREATE TABLE workflow_runs (
  id               uuid PRIMARY KEY,
  playbook_id      text NOT NULL,
  playbook_version text NOT NULL,
  playbook_hash    text NOT NULL,                    -- o YAML exatamente como foi usado
  subject_type     text NOT NULL CHECK (subject_type = 'product'),
  subject_id       text NOT NULL,
  state            text NOT NULL CHECK (state IN ('running', 'waiting', 'blocked', 'done', 'failed', 'cancelled')),
  current_step     text,
  context          jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(context) = 'object'),
  block_reason     text,                              -- por que parou (cost_cap, budget_exceeded, audit_block...)
  correlation_id   uuid NOT NULL,                     -- o fluxo inteiro: todo evento da execução leva este id
  sla_due_at       timestamptz,
  started_at       timestamptz NOT NULL DEFAULT now(),
  ended_at         timestamptz,
  FOREIGN KEY (playbook_id, playbook_hash) REFERENCES playbook_versions (playbook_id, hash),
  CHECK ((state IN ('done', 'failed', 'cancelled')) = (ended_at IS NOT NULL))
);
-- No máximo uma execução ativa por playbook e produto (§5.3).
CREATE UNIQUE INDEX one_active_run_per_subject
  ON workflow_runs (playbook_id, subject_type, subject_id) WHERE state IN ('running', 'waiting', 'blocked');
CREATE INDEX workflow_runs_open_idx ON workflow_runs (state, started_at) WHERE state IN ('running', 'waiting');
CREATE INDEX workflow_runs_subject_idx ON workflow_runs (subject_id, started_at DESC);

-- Execução concluída (done, failed, cancelled) é definitiva; o resto só anda pelas transições da máquina de estados.
CREATE FUNCTION workflow_runs_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.id, NEW.playbook_id, NEW.playbook_version, NEW.playbook_hash, NEW.subject_type, NEW.subject_id,
      NEW.correlation_id, NEW.started_at)
     IS DISTINCT FROM
     (OLD.id, OLD.playbook_id, OLD.playbook_version, OLD.playbook_hash, OLD.subject_type, OLD.subject_id,
      OLD.correlation_id, OLD.started_at) THEN
    RAISE EXCEPTION 'RUN_IMMUTABLE: só estado, passo atual, contexto, motivo, prazo e fim mudam'
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF OLD.state IN ('done', 'failed', 'cancelled') THEN
    RAISE EXCEPTION 'RUN_FINAL: execução % é definitiva', OLD.state USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER workflow_runs_guard BEFORE UPDATE ON workflow_runs
  FOR EACH ROW EXECUTE FUNCTION workflow_runs_guard();

CREATE TABLE workflow_steps (
  id              uuid PRIMARY KEY,
  run_id          uuid NOT NULL REFERENCES workflow_runs (id),
  step_key        text NOT NULL,
  attempt         integer NOT NULL DEFAULT 1 CHECK (attempt >= 1),
  seq             integer NOT NULL CHECK (seq >= 1),   -- ordem de criação na execução: "o passo mais recente"
  status          text NOT NULL CHECK (status IN ('queued', 'running', 'succeeded', 'failed', 'waiting')),
  output_artifact uuid,                                 -- FK abaixo (artifacts nasce depois)
  outcome         jsonb,                                -- {"verdict":"PASS"}, {"failure":"invalid_output"}...
  error           jsonb,
  started_at      timestamptz,
  ended_at        timestamptz,
  -- A duplicata de um passo é impossível no banco (T-202): duas chamadas de advance não criam o mesmo passo.
  UNIQUE (run_id, step_key, attempt),
  UNIQUE (run_id, seq),
  CHECK ((status IN ('succeeded', 'failed')) = (ended_at IS NOT NULL))
);
CREATE INDEX workflow_steps_run_idx ON workflow_steps (run_id, seq);

CREATE FUNCTION workflow_steps_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.id, NEW.run_id, NEW.step_key, NEW.attempt, NEW.seq)
     IS DISTINCT FROM (OLD.id, OLD.run_id, OLD.step_key, OLD.attempt, OLD.seq) THEN
    RAISE EXCEPTION 'STEP_IMMUTABLE: identidade do passo não muda' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status AND NOT (
       (OLD.status = 'queued'  AND NEW.status IN ('running', 'succeeded', 'failed', 'waiting'))
    OR (OLD.status = 'running' AND NEW.status IN ('succeeded', 'failed', 'waiting'))
    OR (OLD.status = 'waiting' AND NEW.status IN ('succeeded', 'failed'))
  ) THEN
    RAISE EXCEPTION 'STEP_BAD_TRANSITION: % -> %', OLD.status, NEW.status USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER workflow_steps_guard BEFORE UPDATE ON workflow_steps
  FOR EACH ROW EXECUTE FUNCTION workflow_steps_guard();

-- --- Tarefas de agente, artefatos, evidências, fatos --------------------------------------------------------
CREATE TABLE agent_tasks (
  id              uuid PRIMARY KEY,
  step_id         uuid REFERENCES workflow_steps (id),
  product_id      uuid REFERENCES products (id),         -- o ÚNICO produto que as ferramentas da tarefa enxergam
  agent           text NOT NULL CHECK (agent ~ '^A[0-9]$'),
  model           text NOT NULL,
  prompt_version  text NOT NULL,                          -- SHA-256 do prompt montado (ADR-034)
  input           jsonb NOT NULL,
  output          jsonb,
  status          text NOT NULL CHECK (status IN ('running', 'succeeded', 'invalid_output', 'budget_exceeded', 'error')),
  num_turns       integer CHECK (num_turns IS NULL OR num_turns >= 0),
  input_tokens    integer CHECK (input_tokens IS NULL OR input_tokens >= 0),
  output_tokens   integer CHECK (output_tokens IS NULL OR output_tokens >= 0),
  cost_usd_micros bigint CHECK (cost_usd_micros IS NULL OR cost_usd_micros >= 0),
  duration_ms     integer CHECK (duration_ms IS NULL OR duration_ms >= 0),
  sdk_session_id  text,
  error           text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  finished_at     timestamptz,
  CHECK ((status = 'running') = (finished_at IS NULL))
);
CREATE INDEX agent_tasks_step_idx ON agent_tasks (step_id);
CREATE INDEX agent_tasks_product_idx ON agent_tasks (product_id, created_at DESC);
CREATE INDEX agent_tasks_running_idx ON agent_tasks (created_at) WHERE status = 'running';

-- Entrada e identidade da tarefa não mudam (§7.5: reprodutibilidade); depois de terminar, nada muda.
CREATE FUNCTION agent_tasks_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.id, NEW.step_id, NEW.product_id, NEW.agent, NEW.model, NEW.prompt_version, NEW.input, NEW.created_at)
     IS DISTINCT FROM
     (OLD.id, OLD.step_id, OLD.product_id, OLD.agent, OLD.model, OLD.prompt_version, OLD.input, OLD.created_at) THEN
    RAISE EXCEPTION 'TASK_IMMUTABLE: a entrada da tarefa não muda' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF OLD.status <> 'running' THEN
    RAISE EXCEPTION 'TASK_FINAL: tarefa % é definitiva', OLD.status USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER agent_tasks_guard BEFORE UPDATE ON agent_tasks
  FOR EACH ROW EXECUTE FUNCTION agent_tasks_guard();

CREATE TABLE artifacts (
  id               uuid PRIMARY KEY,
  product_id       uuid NOT NULL REFERENCES products (id),
  kind             text NOT NULL CHECK (kind IN ('intel_brief', 'evidence_pack', 'strategy', 'copy', 'html', 'creative_brief')),
  version          integer NOT NULL CHECK (version >= 1),
  status           text NOT NULL CHECK (status IN ('draft', 'audited', 'rejected', 'published')),
  content          jsonb,
  uri              text,
  content_hash     text NOT NULL,
  produced_by_task uuid REFERENCES agent_tasks (id),
  created_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (product_id, kind, version),
  CHECK (content IS NOT NULL OR uri IS NOT NULL)
);
CREATE INDEX artifacts_task_idx ON artifacts (produced_by_task);

-- O conteúdo de um artefato é imutável: só o status anda (rascunho → auditado → publicado, ou rejeitado).
CREATE FUNCTION artifacts_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.id, NEW.product_id, NEW.kind, NEW.version, NEW.content, NEW.uri, NEW.content_hash,
      NEW.produced_by_task, NEW.created_at)
     IS DISTINCT FROM
     (OLD.id, OLD.product_id, OLD.kind, OLD.version, OLD.content, OLD.uri, OLD.content_hash,
      OLD.produced_by_task, OLD.created_at) THEN
    RAISE EXCEPTION 'ARTIFACT_IMMUTABLE: só o status do artefato muda' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status AND NOT (
       (OLD.status = 'draft'   AND NEW.status IN ('audited', 'rejected'))
    OR (OLD.status = 'audited' AND NEW.status IN ('published', 'rejected'))
  ) THEN
    RAISE EXCEPTION 'ARTIFACT_BAD_TRANSITION: % -> %', OLD.status, NEW.status USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER artifacts_guard BEFORE UPDATE ON artifacts
  FOR EACH ROW EXECUTE FUNCTION artifacts_guard();

ALTER TABLE workflow_steps
  ADD CONSTRAINT workflow_steps_output_artifact_fk FOREIGN KEY (output_artifact) REFERENCES artifacts (id);

-- Tudo que veio de fora é conteúdo NÃO confiável: guardamos só a estrutura extraída (§5.2).
CREATE TABLE evidence (
  id           uuid PRIMARY KEY,
  product_id   uuid REFERENCES products (id),
  kind         text NOT NULL CHECK (kind IN ('supplier_page', 'competitor', 'ad_library', 'review', 'shopify_product')),
  url          text,
  fetched_at   timestamptz NOT NULL,
  content_hash text NOT NULL,
  extracted    jsonb NOT NULL CHECK (jsonb_typeof(extracted) = 'object'),
  raw_uri      text                                       -- cópia bruta no R2, para auditoria
);
CREATE INDEX evidence_product_idx ON evidence (product_id, fetched_at DESC);
CREATE TRIGGER evidence_immutable
  BEFORE UPDATE OR DELETE ON evidence
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
CREATE TRIGGER evidence_no_truncate
  BEFORE TRUNCATE ON evidence
  FOR EACH STATEMENT EXECUTE FUNCTION forbid_mutation();

CREATE TABLE product_facts (
  id            uuid PRIMARY KEY,
  product_id    uuid NOT NULL REFERENCES products (id),
  key           text NOT NULL CHECK (key ~ '^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)*$'),
  value         text NOT NULL CHECK (value <> ''),
  unit          text,
  class         fact_class NOT NULL,
  evidence_id   uuid REFERENCES evidence (id),
  verified_by   text CHECK (verified_by IS NULL OR verified_by = 'operator'),
  verified_at   timestamptz,
  superseded_by uuid REFERENCES product_facts (id),
  created_at    timestamptz NOT NULL DEFAULT now(),
  CHECK ((verified_by IS NULL) = (verified_at IS NULL)),
  -- Um FACT tem de onde veio: uma evidência registrada ou a confirmação do dono (INV-020).
  CHECK (class <> 'FACT' OR evidence_id IS NOT NULL OR verified_by IS NOT NULL)
);
CREATE INDEX product_facts_live ON product_facts (product_id, key) WHERE superseded_by IS NULL;

-- Só o dono declara `verified_by = operator` (o botão "confirmar" do Jarvis): um agente que o declarasse falsificaria
-- a confirmação. A tabela não permite editar um fato: o que muda é a marca de "substituído por" (G-30).
CREATE FUNCTION product_facts_insert_guard() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.verified_by IS NOT NULL AND NOT actor_allowed_for_role(session_user::text, NEW.verified_by) THEN
    RAISE EXCEPTION 'FACT_FORGED_VERIFICATION: o papel % não pode declarar verified_by = %', session_user, NEW.verified_by
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW.superseded_by IS NOT NULL THEN
    RAISE EXCEPTION 'FACT_BORN_SUPERSEDED' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER product_facts_insert_guard BEFORE INSERT ON product_facts
  FOR EACH ROW EXECUTE FUNCTION product_facts_insert_guard();

CREATE FUNCTION product_facts_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.id, NEW.product_id, NEW.key, NEW.value, NEW.unit, NEW.class, NEW.evidence_id, NEW.verified_by,
      NEW.verified_at, NEW.created_at)
     IS DISTINCT FROM
     (OLD.id, OLD.product_id, OLD.key, OLD.value, OLD.unit, OLD.class, OLD.evidence_id, OLD.verified_by,
      OLD.verified_at, OLD.created_at) THEN
    RAISE EXCEPTION 'FACT_IMMUTABLE: um fato não se edita, ele é substituído' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF OLD.superseded_by IS NOT NULL AND NEW.superseded_by IS DISTINCT FROM OLD.superseded_by THEN
    RAISE EXCEPTION 'FACT_ALREADY_SUPERSEDED' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER product_facts_guard BEFORE UPDATE ON product_facts
  FOR EACH ROW EXECUTE FUNCTION product_facts_guard();

-- --- Rastreabilidade frase → fatos (INV-020) -----------------------------------------------------------------
CREATE TABLE copy_claims (
  artifact_id uuid NOT NULL REFERENCES artifacts (id),
  claim_id    text NOT NULL CHECK (claim_id ~ '^c[0-9]{2,3}$'),
  text        text NOT NULL CHECK (text <> ''),
  fact_ids    uuid[] NOT NULL,
  PRIMARY KEY (artifact_id, claim_id),
  CHECK (cardinality(fact_ids) > 0)
);

-- Todo fato citado existe, é do MESMO produto do artefato, e ao menos um deles sustenta texto de venda (FACT ou
-- INFERENCE). Frase com CLAIM/UNVERIFIED apenas é a que o `check_claims` devolve para o Auditor recusar.
CREATE FUNCTION copy_claims_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  v_product uuid;
  v_found   integer;
  v_support integer;
BEGIN
  IF cardinality(NEW.fact_ids) = 0 THEN
    RAISE EXCEPTION 'CLAIM_WITHOUT_FACT: a frase % não cita nenhum fato', NEW.claim_id USING ERRCODE = 'check_violation';
  END IF;
  SELECT product_id INTO v_product FROM artifacts WHERE id = NEW.artifact_id;
  SELECT count(*), count(*) FILTER (WHERE f.class IN ('FACT', 'INFERENCE'))
    INTO v_found, v_support
    FROM product_facts f
   WHERE f.product_id = v_product AND f.id = ANY (NEW.fact_ids);
  IF v_found <> (SELECT count(DISTINCT x) FROM unnest(NEW.fact_ids) AS x) THEN
    RAISE EXCEPTION 'CLAIM_UNKNOWN_FACT: a frase % cita fato que não existe neste produto', NEW.claim_id
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF v_support = 0 THEN
    RAISE EXCEPTION 'CLAIM_UNSUPPORTED: a frase % só cita fatos CLAIM ou UNVERIFIED', NEW.claim_id
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER copy_claims_guard BEFORE INSERT ON copy_claims
  FOR EACH ROW EXECUTE FUNCTION copy_claims_guard();
CREATE TRIGGER copy_claims_immutable
  BEFORE UPDATE OR DELETE ON copy_claims
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
CREATE TRIGGER copy_claims_no_truncate
  BEFORE TRUNCATE ON copy_claims
  FOR EACH STATEMENT EXECUTE FUNCTION forbid_mutation();

-- --- Custos (micro-dólares, INV-010) ---------------------------------------------------------------------------
CREATE TABLE cost_ledger (
  id              uuid PRIMARY KEY,
  ts              timestamptz NOT NULL DEFAULT now(),
  provider        text NOT NULL CHECK (provider <> ''),   -- 'anthropic' | 'apify' | 'video'...
  kind            text NOT NULL CHECK (kind <> ''),       -- 'llm' | 'scrape' | 'render'...
  units           bigint NOT NULL DEFAULT 0 CHECK (units >= 0),
  cost_usd_micros bigint NOT NULL CHECK (cost_usd_micros >= 0),
  product_id      uuid REFERENCES products (id),
  ref_type        text,
  ref_id          text
);
CREATE INDEX cost_ledger_product_idx ON cost_ledger (product_id, ts);
CREATE INDEX cost_ledger_ts_idx ON cost_ledger (ts);
CREATE TRIGGER cost_ledger_immutable
  BEFORE UPDATE OR DELETE ON cost_ledger
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
CREATE TRIGGER cost_ledger_no_truncate
  BEFORE TRUNCATE ON cost_ledger
  FOR EACH STATEMENT EXECUTE FUNCTION forbid_mutation();

-- --- Propostas: chaves estrangeiras do M2 e o proponente `system` (ADR-033) -----------------------------
ALTER TABLE proposals
  ADD CONSTRAINT proposals_run_fk FOREIGN KEY (run_id) REFERENCES workflow_runs (id),
  ADD CONSTRAINT proposals_agent_task_fk FOREIGN KEY (agent_task_id) REFERENCES agent_tasks (id);

ALTER TABLE proposals DROP CONSTRAINT proposals_proposed_by_check;
ALTER TABLE proposals
  ADD CONSTRAINT proposals_proposed_by_check
  CHECK (proposed_by ~ '^(agent:A[0-9]|engine:E[1-3]|operator|system)$');

-- `system` é o orquestrador (determinístico, sem LLM): só o scheduler_rw pode declará-lo. O api_rw, que também emite
-- eventos como `system`, não se passa por orquestrador numa proposta.
CREATE OR REPLACE FUNCTION proposals_insert_guard() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.status <> 'pending_policy' THEN
    RAISE EXCEPTION 'PROPOSAL_BAD_INITIAL_STATUS: %', NEW.status USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF NOT actor_allowed_for_role(session_user::text, NEW.proposed_by)
     OR (NEW.proposed_by = 'system' AND session_user <> 'scheduler_rw') THEN
    RAISE EXCEPTION 'PROPOSAL_FORGED_ORIGIN: role % may not propose as %', session_user, NEW.proposed_by
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END
$$;
