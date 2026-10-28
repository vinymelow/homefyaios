-- 0029 · Aprendizado e estúdio de agentes (M11; ADR-049; IMPLEMENTATION §8.8; ROADMAP T-1102; RECONCILIATION G-184).
--
-- A queixa do dono ("Reportar falha"), as revisões de agente (a camada que o carregador aplica sobre os arquivos de `.claude/` e `knowledge/`),
-- os casos de regressão, o registro de agentes criados e desativados pela tela e os pedidos de construção para o agente de código. TUDO
-- só-acréscimo (INV-009): uma revisão não se edita; aplicar e rejeitar são linhas novas (`agent_revision_decisions`); desfazer é aplicar a
-- revisão inversa (`reverts_revision_id`); desativar é uma linha nova em `agent_registry`. Nada se apaga (INV-006).
--
-- O Instrutor (`agent:A10`) passa a poder assinar eventos do Ledger. Ele ainda não tem ficha nem runtime (T-1104), não propõe ação externa
-- (`proposals.proposed_by` continua `A[0-9]`) e não tem tarefa (`agent_tasks.agent` continua `A[0-9]`): só o que muda é quem pode emitir.

ALTER TABLE events DROP CONSTRAINT events_actor_check;
ALTER TABLE events ADD CONSTRAINT events_actor_check
  CHECK (actor ~ '^(agent:A(10|[0-9])|engine:E[1-3]|executor:X[1-5]|operator|shopify|meta|tiktok|system)$');
ALTER TABLE killswitch DROP CONSTRAINT killswitch_changed_by_check;
ALTER TABLE killswitch ADD CONSTRAINT killswitch_changed_by_check
  CHECK (changed_by ~ '^(agent:A(10|[0-9])|engine:E[1-3]|executor:X[1-5]|operator|shopify|meta|tiktok|system)$');

CREATE OR REPLACE FUNCTION actor_allowed_for_role(p_role text, p_actor text) RETURNS boolean
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT CASE p_role
    WHEN 'api_rw'       THEN p_actor ~ '^(operator|shopify|meta|tiktok|system|engine:E[1-3])$'
    WHEN 'agents_rw'    THEN p_actor ~ '^agent:A(10|[0-9])$'
    WHEN 'executor_rw'  THEN p_actor ~ '^executor:X[1-5]$'
    WHEN 'scheduler_rw' THEN p_actor = 'system'
    ELSE true
  END
$$;

-- "Reportar falha" (ADR-049 §1): o que o dono disse sobre UMA entrega. A API grava (o dono é quem fala); o Instrutor e o orquestrador leem.
CREATE TABLE owner_feedback (
  id          uuid PRIMARY KEY,
  target_kind text NOT NULL
    CHECK (target_kind IN ('artifact', 'creative', 'page_asset', 'insight_report', 'retention_draft', 'agent_task')),
  target_id   uuid NOT NULL,
  -- O agente dono da entrega (a API o descobre pelo alvo), ou `NULL` se não deu para saber.
  agent       text CHECK (agent IS NULL OR agent ~ '^(A(10|[0-9])|U(0[1-9]|[1-9][0-9]))$'),
  -- O produto da entrega, quando há um (serve ao escopo `product` e `category` da lição).
  product_id  uuid REFERENCES products (id),
  text        text NOT NULL CHECK (char_length(btrim(text)) >= 3 AND char_length(text) <= 2000),
  channel     text NOT NULL CHECK (channel IN ('whatsapp', 'jarvis', 'voice')),
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX owner_feedback_target_idx ON owner_feedback (target_kind, target_id, created_at);

CREATE TRIGGER owner_feedback_append_only BEFORE UPDATE OR DELETE ON owner_feedback FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
CREATE TRIGGER owner_feedback_no_truncate BEFORE TRUNCATE ON owner_feedback FOR EACH STATEMENT EXECUTE FUNCTION forbid_mutation();

-- Uma revisão proposta (o `AgentRevision` validado, INV-005). A linha existir = "proposta"; o estado seguinte está em `agent_revision_decisions`.
CREATE TABLE agent_revisions (
  id                  uuid PRIMARY KEY,
  -- O agente que muda. Num `create`, o código escolhe o número (`U01`…) ao gravar: um `create` por agente.
  agent               text NOT NULL CHECK (agent ~ '^(A[0-9]|U(0[1-9]|[1-9][0-9]))$'),
  kind                text NOT NULL CHECK (kind IN ('lesson', 'edit', 'create', 'disable')),
  scope               text NOT NULL CHECK (scope IN ('product', 'category', 'agent', 'all')),
  scope_ref           text CHECK (scope_ref IS NULL OR (scope_ref <> '' AND char_length(scope_ref) <= 64)),
  -- Os arquivos que a revisão muda (cópia de `content.changes[].path`), para o carregador achar a camada de um prompt sem abrir o JSON.
  paths               text[] NOT NULL DEFAULT '{}',
  content             jsonb NOT NULL CHECK (jsonb_typeof(content) = 'object'),
  content_hash        text NOT NULL CHECK (content_hash ~ '^[0-9a-f]{64}$'),
  feedback_id         uuid REFERENCES owner_feedback (id),
  -- Desfazer (ADR-049 §4): esta revisão é a inversa daquela; aplicada, a outra deixa de valer, e nada é apagado.
  reverts_revision_id uuid REFERENCES agent_revisions (id),
  -- A tarefa do Instrutor que a propôs; `NULL` quando a API grava a inversa de um "desfazer".
  produced_by_task    uuid REFERENCES agent_tasks (id),
  created_at          timestamptz NOT NULL DEFAULT now(),
  CHECK ((scope IN ('product', 'category')) = (scope_ref IS NOT NULL)),
  CHECK ((kind = 'disable') = (cardinality(paths) = 0)),
  CHECK (reverts_revision_id IS NULL OR (kind = 'edit' AND reverts_revision_id <> id))
);
CREATE UNIQUE INDEX agent_revisions_one_create_idx ON agent_revisions (agent) WHERE kind = 'create';
CREATE INDEX agent_revisions_agent_idx ON agent_revisions (agent, created_at);
CREATE INDEX agent_revisions_paths_idx ON agent_revisions USING gin (paths);

CREATE TRIGGER agent_revisions_append_only BEFORE UPDATE OR DELETE ON agent_revisions FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
CREATE TRIGGER agent_revisions_no_truncate BEFORE TRUNCATE ON agent_revisions FOR EACH STATEMENT EXECUTE FUNCTION forbid_mutation();

-- O que aconteceu com a revisão: aplicada (aprovação do dono registrada; no Jarvis, passkey recente) ou rejeitada (o dono, ou o avaliador que achou
-- um caso antigo voltando a falhar). Uma decisão por revisão: a primeira vale. A camada do carregador = as revisões `applied`, na ordem de `decided_at`.
CREATE TABLE agent_revision_decisions (
  id          uuid PRIMARY KEY,
  revision_id uuid NOT NULL UNIQUE REFERENCES agent_revisions (id),
  decision    text NOT NULL CHECK (decision IN ('applied', 'rejected')),
  reason      text NOT NULL CHECK (reason IN ('owner', 'regression')),
  channel     text CHECK (channel IS NULL OR channel IN ('whatsapp', 'jarvis', 'voice')),
  decided_at  timestamptz NOT NULL DEFAULT now(),
  -- Só o dono aplica (INV-002 no espírito: nada se aplica sozinho na V1, ADR-049 §3); o avaliador só rejeita.
  CHECK (decision = 'rejected' OR reason = 'owner')
);
CREATE INDEX agent_revision_decisions_applied_idx ON agent_revision_decisions (decided_at) WHERE decision = 'applied';

CREATE TRIGGER agent_revision_decisions_append_only BEFORE UPDATE OR DELETE ON agent_revision_decisions FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
CREATE TRIGGER agent_revision_decisions_no_truncate BEFORE TRUNCATE ON agent_revision_decisions FOR EACH STATEMENT EXECUTE FUNCTION forbid_mutation();

-- Os casos de regressão (ADR-049 §5): gravados quando o dono aplica uma lição; o avaliador os roda antes de aplicar a próxima revisão do agente.
CREATE TABLE agent_eval_cases (
  id          uuid PRIMARY KEY,
  agent       text NOT NULL CHECK (agent ~ '^(A[0-9]|U(0[1-9]|[1-9][0-9]))$'),
  revision_id uuid NOT NULL UNIQUE REFERENCES agent_revisions (id),
  input       text NOT NULL CHECK (input <> '' AND char_length(input) <= 2000),
  must_not    text NOT NULL CHECK (must_not <> '' AND char_length(must_not) <= 600),
  expected    text NOT NULL CHECK (expected <> '' AND char_length(expected) <= 600),
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX agent_eval_cases_agent_idx ON agent_eval_cases (agent, created_at);

CREATE TRIGGER agent_eval_cases_append_only BEFORE UPDATE OR DELETE ON agent_eval_cases FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
CREATE TRIGGER agent_eval_cases_no_truncate BEFORE TRUNCATE ON agent_eval_cases FOR EACH STATEMENT EXECUTE FUNCTION forbid_mutation();

-- Os agentes criados pela tela e os desativados (de qualquer origem). Sem linha, um agente do pacote está ativo. Criar e desativar são linhas;
-- o estado é a última linha do agente. Desativar não apaga a ficha, as tarefas nem o Ledger (INV-006, INV-009).
CREATE TABLE agent_registry (
  id              uuid PRIMARY KEY,
  agent           text NOT NULL CHECK (agent ~ '^(A(10|[0-9])|U(0[1-9]|[1-9][0-9]))$'),
  action          text NOT NULL CHECK (action IN ('created', 'disabled')),
  -- Num `created`, o nome do arquivo e o contrato genérico; `NULL` num `disabled`.
  slug            text CHECK (slug IS NULL OR slug ~ '^[a-z][a-z0-9-]{2,40}$'),
  output_contract text CHECK (output_contract IS NULL OR output_contract IN ('AgentNote', 'AgentProposal')),
  revision_id     uuid NOT NULL UNIQUE REFERENCES agent_revisions (id),
  created_at      timestamptz NOT NULL DEFAULT now(),
  -- Só agente da tela nasce aqui (os do pacote nascem no repositório), e com nome e contrato.
  CHECK (action <> 'created' OR (agent ~ '^U' AND slug IS NOT NULL AND output_contract IS NOT NULL)),
  CHECK (action <> 'disabled' OR (slug IS NULL AND output_contract IS NULL))
);
CREATE UNIQUE INDEX agent_registry_created_once_idx ON agent_registry (agent) WHERE action = 'created';
CREATE UNIQUE INDEX agent_registry_slug_idx ON agent_registry (slug) WHERE action = 'created';
CREATE UNIQUE INDEX agent_registry_disabled_once_idx ON agent_registry (agent) WHERE action = 'disabled';

CREATE TRIGGER agent_registry_append_only BEFORE UPDATE OR DELETE ON agent_registry FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
CREATE TRIGGER agent_registry_no_truncate BEFORE TRUNCATE ON agent_registry FOR EACH STATEMENT EXECUTE FUNCTION forbid_mutation();

-- O que falta em código (ADR-049 §7 e §8): o `BuildRequest` do Instrutor, para o agente de código. Fica registrado; a tela mostra ao dono.
CREATE TABLE build_requests (
  id               uuid PRIMARY KEY,
  agent            text CHECK (agent IS NULL OR agent ~ '^(A(10|[0-9])|U(0[1-9]|[1-9][0-9]))$'),
  origin           text NOT NULL CHECK (origin IN ('change_request', 'feedback', 'refused_revision')),
  title            text NOT NULL CHECK (title <> '' AND char_length(title) <= 120),
  content          jsonb NOT NULL CHECK (jsonb_typeof(content) = 'object'),
  content_hash     text NOT NULL CHECK (content_hash ~ '^[0-9a-f]{64}$'),
  feedback_id      uuid REFERENCES owner_feedback (id),
  produced_by_task uuid REFERENCES agent_tasks (id),
  created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX build_requests_recent_idx ON build_requests (created_at);

CREATE TRIGGER build_requests_append_only BEFORE UPDATE OR DELETE ON build_requests FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
CREATE TRIGGER build_requests_no_truncate BEFORE TRUNCATE ON build_requests FOR EACH STATEMENT EXECUTE FUNCTION forbid_mutation();

INSERT INTO event_types (type, added_in) VALUES
  ('feedback.reported', '0029'),
  ('lesson.proposed', '0029'),
  ('agent.revision.proposed', '0029'),
  ('agent.revision.applied', '0029'),
  ('agent.revision.rejected', '0029'),
  ('agent.created', '0029'),
  ('agent.disabled', '0029'),
  ('build.requested', '0029');
