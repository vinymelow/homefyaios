-- Desfaz 0041. Falha de propósito se o A11 já rodou, assinou evento, propôs, foi alvo do aprendizado, ou se algum candidato já guarda o que o
-- Research concluiu: as checagens antigas não aceitam essas linhas e a reversão apagaria dado. Nada se apaga (INV-006, INV-009).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM events WHERE actor = 'agent:A11' OR type = 'discovery.research.completed') THEN
    RAISE EXCEPTION 'LEDGER_HAS_RESEARCH_EVENTS: o Ledger já tem eventos do Research (A11)';
  END IF;
  IF EXISTS (SELECT 1 FROM agent_tasks WHERE agent = 'A11') THEN
    RAISE EXCEPTION 'RESEARCH_HAS_TASKS: o Research (A11) já rodou tarefas';
  END IF;
  IF EXISTS (SELECT 1 FROM discovery_candidates WHERE research IS NOT NULL OR research_score IS NOT NULL OR research_decision IS NOT NULL) THEN
    RAISE EXCEPTION 'CANDIDATES_HAVE_RESEARCH: há candidatos com o resultado do Research; a reversão o apagaria';
  END IF;
  IF EXISTS (SELECT 1 FROM proposals WHERE proposed_by = 'agent:A11')
     OR EXISTS (SELECT 1 FROM killswitch WHERE changed_by = 'agent:A11')
     OR EXISTS (SELECT 1 FROM owner_feedback WHERE agent = 'A11')
     OR EXISTS (SELECT 1 FROM agent_registry WHERE agent = 'A11')
     OR EXISTS (SELECT 1 FROM build_requests WHERE agent = 'A11')
     OR EXISTS (SELECT 1 FROM delivery_adjustments WHERE agent = 'A11')
     OR EXISTS (SELECT 1 FROM agent_revisions WHERE agent = 'A11')
     OR EXISTS (SELECT 1 FROM agent_eval_cases WHERE agent = 'A11') THEN
    RAISE EXCEPTION 'RESEARCH_IS_REFERENCED: há linhas do A11 em propostas ou no aprendizado';
  END IF;
END
$$;

ALTER TABLE discovery_candidates DROP CONSTRAINT discovery_candidates_research_consistent;
ALTER TABLE discovery_candidates
  DROP COLUMN research_decision,
  DROP COLUMN research_score,
  DROP COLUMN research;

ALTER TABLE agent_eval_cases DROP CONSTRAINT agent_eval_cases_agent_check;
ALTER TABLE agent_eval_cases ADD CONSTRAINT agent_eval_cases_agent_check
  CHECK (agent ~ '^(A[0-9]|U(0[1-9]|[1-9][0-9]))$');
ALTER TABLE agent_revisions DROP CONSTRAINT agent_revisions_agent_check;
ALTER TABLE agent_revisions ADD CONSTRAINT agent_revisions_agent_check
  CHECK (agent ~ '^(A[0-9]|U(0[1-9]|[1-9][0-9]))$');
ALTER TABLE delivery_adjustments DROP CONSTRAINT delivery_adjustments_agent_check;
ALTER TABLE delivery_adjustments ADD CONSTRAINT delivery_adjustments_agent_check
  CHECK (agent IS NULL OR agent ~ '^(A(10|[0-9])|U(0[1-9]|[1-9][0-9]))$');
ALTER TABLE build_requests DROP CONSTRAINT build_requests_agent_check;
ALTER TABLE build_requests ADD CONSTRAINT build_requests_agent_check
  CHECK (agent IS NULL OR agent ~ '^(A(10|[0-9])|U(0[1-9]|[1-9][0-9]))$');
ALTER TABLE agent_registry DROP CONSTRAINT agent_registry_agent_check;
ALTER TABLE agent_registry ADD CONSTRAINT agent_registry_agent_check
  CHECK (agent ~ '^(A(10|[0-9])|U(0[1-9]|[1-9][0-9]))$');
ALTER TABLE owner_feedback DROP CONSTRAINT owner_feedback_agent_check;
ALTER TABLE owner_feedback ADD CONSTRAINT owner_feedback_agent_check
  CHECK (agent IS NULL OR agent ~ '^(A(10|[0-9])|U(0[1-9]|[1-9][0-9]))$');

ALTER TABLE proposals DROP CONSTRAINT proposals_proposed_by_check;
ALTER TABLE proposals ADD CONSTRAINT proposals_proposed_by_check
  CHECK (proposed_by ~ '^(agent:(A(10|[0-9])|U(0[1-9]|[1-9][0-9]))|engine:E[1-3]|operator|system)$');

CREATE OR REPLACE FUNCTION actor_allowed_for_role(p_role text, p_actor text) RETURNS boolean
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT CASE p_role
    WHEN 'api_rw'       THEN p_actor ~ '^(operator|shopify|meta|tiktok|system|engine:E[1-3])$'
    WHEN 'agents_rw'    THEN p_actor ~ '^agent:(A(10|[0-9])|U(0[1-9]|[1-9][0-9]))$'
    WHEN 'executor_rw'  THEN p_actor ~ '^executor:X[1-5]$'
    WHEN 'scheduler_rw' THEN p_actor = 'system'
    WHEN 'updater_rw'   THEN p_actor = 'system'
    ELSE true
  END
$$;

ALTER TABLE killswitch DROP CONSTRAINT killswitch_changed_by_check;
ALTER TABLE killswitch ADD CONSTRAINT killswitch_changed_by_check
  CHECK (changed_by ~ '^(agent:(A(10|[0-9])|U(0[1-9]|[1-9][0-9]))|engine:E[1-3]|executor:X[1-5]|operator|shopify|meta|tiktok|system)$');
ALTER TABLE events DROP CONSTRAINT events_actor_check;
ALTER TABLE events ADD CONSTRAINT events_actor_check
  CHECK (actor ~ '^(agent:(A(10|[0-9])|U(0[1-9]|[1-9][0-9]))|engine:E[1-3]|executor:X[1-5]|operator|shopify|meta|tiktok|system)$');

ALTER TABLE agent_tasks DROP CONSTRAINT agent_tasks_agent_check;
ALTER TABLE agent_tasks ADD CONSTRAINT agent_tasks_agent_check
  CHECK (agent ~ '^(A(10|[0-9])|U(0[1-9]|[1-9][0-9]))$');

DELETE FROM event_types WHERE type = 'discovery.research.completed';
