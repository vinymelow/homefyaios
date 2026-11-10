-- 0041 · O agente Research, A11 (M14; ADR-057; RECONCILIATION G-197; IMPLEMENTATION §8.9; ROADMAP T-1403).
--
-- O A11 garimpa e tria candidatos ANTES do A1, uma vez por lote de descoberta. Ele roda tarefas (`agent_tasks.agent`), assina um evento do Ledger
-- pelo processo dos agentes (`agent:A11`) e pode ser alvo de lição do Instrutor, como A0 a A9. Não ganha credencial nem papel novo (INV-001): é o
-- mesmo `agents_rw`. Toda expressão que hoje casa `A(10|[0-9])` passa a casar `A(1[01]|[0-9])`; nada mais muda nela.
--
-- O candidato da descoberta ganha três colunas, todas anuláveis (lote antigo, ou lote em que o Research não rodou = NULL):
--   `research`           o resumo do que o Research concluiu (problema, hipóteses, eliminatórios, perguntas em aberto), validado pelo zod na escrita;
--   `research_score`     a nota de 0 a 100 CALCULADA PELO CÓDIGO (soma dos cinco portões × 4), nunca a do modelo;
--   `research_decision`  PROCEED, INVESTIGATE ou STOP, também do código.
-- O candidato continua imutável (gatilho da 0017): as colunas são gravadas no INSERT. O Ledger continua só-inserção (INV-009).

INSERT INTO event_types (type, added_in) VALUES ('discovery.research.completed', '0041');

ALTER TABLE agent_tasks DROP CONSTRAINT agent_tasks_agent_check;
ALTER TABLE agent_tasks ADD CONSTRAINT agent_tasks_agent_check
  CHECK (agent ~ '^(A(1[01]|[0-9])|U(0[1-9]|[1-9][0-9]))$');

ALTER TABLE events DROP CONSTRAINT events_actor_check;
ALTER TABLE events ADD CONSTRAINT events_actor_check
  CHECK (actor ~ '^(agent:(A(1[01]|[0-9])|U(0[1-9]|[1-9][0-9]))|engine:E[1-3]|executor:X[1-5]|operator|shopify|meta|tiktok|system)$');
ALTER TABLE killswitch DROP CONSTRAINT killswitch_changed_by_check;
ALTER TABLE killswitch ADD CONSTRAINT killswitch_changed_by_check
  CHECK (changed_by ~ '^(agent:(A(1[01]|[0-9])|U(0[1-9]|[1-9][0-9]))|engine:E[1-3]|executor:X[1-5]|operator|shopify|meta|tiktok|system)$');

-- Os outros papéis seguem como na 0034.
CREATE OR REPLACE FUNCTION actor_allowed_for_role(p_role text, p_actor text) RETURNS boolean
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT CASE p_role
    WHEN 'api_rw'       THEN p_actor ~ '^(operator|shopify|meta|tiktok|system|engine:E[1-3])$'
    WHEN 'agents_rw'    THEN p_actor ~ '^agent:(A(1[01]|[0-9])|U(0[1-9]|[1-9][0-9]))$'
    WHEN 'executor_rw'  THEN p_actor ~ '^executor:X[1-5]$'
    WHEN 'scheduler_rw' THEN p_actor = 'system'
    WHEN 'updater_rw'   THEN p_actor = 'system'
    ELSE true
  END
$$;

ALTER TABLE proposals DROP CONSTRAINT proposals_proposed_by_check;
ALTER TABLE proposals ADD CONSTRAINT proposals_proposed_by_check
  CHECK (proposed_by ~ '^(agent:(A(1[01]|[0-9])|U(0[1-9]|[1-9][0-9]))|engine:E[1-3]|operator|system)$');

-- As tabelas do aprendizado e do estúdio (0029, 0038): o A11 pode ter entrega reportada, lição, caso de regressão, estado e pedido de construção.
ALTER TABLE owner_feedback DROP CONSTRAINT owner_feedback_agent_check;
ALTER TABLE owner_feedback ADD CONSTRAINT owner_feedback_agent_check
  CHECK (agent IS NULL OR agent ~ '^(A(1[01]|[0-9])|U(0[1-9]|[1-9][0-9]))$');
ALTER TABLE agent_registry DROP CONSTRAINT agent_registry_agent_check;
ALTER TABLE agent_registry ADD CONSTRAINT agent_registry_agent_check
  CHECK (agent ~ '^(A(1[01]|[0-9])|U(0[1-9]|[1-9][0-9]))$');
ALTER TABLE build_requests DROP CONSTRAINT build_requests_agent_check;
ALTER TABLE build_requests ADD CONSTRAINT build_requests_agent_check
  CHECK (agent IS NULL OR agent ~ '^(A(1[01]|[0-9])|U(0[1-9]|[1-9][0-9]))$');
ALTER TABLE delivery_adjustments DROP CONSTRAINT delivery_adjustments_agent_check;
ALTER TABLE delivery_adjustments ADD CONSTRAINT delivery_adjustments_agent_check
  CHECK (agent IS NULL OR agent ~ '^(A(1[01]|[0-9])|U(0[1-9]|[1-9][0-9]))$');
-- Alvo de revisão: todos menos o Instrutor (A10; ADR-049 §8), agora com o A11.
ALTER TABLE agent_revisions DROP CONSTRAINT agent_revisions_agent_check;
ALTER TABLE agent_revisions ADD CONSTRAINT agent_revisions_agent_check
  CHECK (agent ~ '^(A(11|[0-9])|U(0[1-9]|[1-9][0-9]))$');
ALTER TABLE agent_eval_cases DROP CONSTRAINT agent_eval_cases_agent_check;
ALTER TABLE agent_eval_cases ADD CONSTRAINT agent_eval_cases_agent_check
  CHECK (agent ~ '^(A(11|[0-9])|U(0[1-9]|[1-9][0-9]))$');

-- O que o Research concluiu sobre o candidato. Anuláveis; o gatilho de imutabilidade não dispara em ALTER TABLE.
ALTER TABLE discovery_candidates
  ADD COLUMN research          jsonb   CHECK (research IS NULL OR jsonb_typeof(research) = 'object'),
  ADD COLUMN research_score    integer CHECK (research_score BETWEEN 0 AND 100),
  ADD COLUMN research_decision text    CHECK (research_decision IN ('PROCEED', 'INVESTIGATE', 'STOP'));
-- A decisão e o resumo andam juntos: sem resumo não há decisão, e a nota só existe com decisão.
ALTER TABLE discovery_candidates ADD CONSTRAINT discovery_candidates_research_consistent
  CHECK ((research IS NULL) = (research_decision IS NULL) AND (research_score IS NULL OR research_decision IS NOT NULL));
