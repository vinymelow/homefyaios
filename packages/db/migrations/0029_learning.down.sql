-- Falha de propósito se já existe uma queixa, uma revisão, um caso, um agente criado ou desativado, um pedido de construção, ou um evento
-- assinado pelo Instrutor: nada se apaga (INV-006, INV-009) e o histórico não some por reversão.
DELETE FROM event_types
 WHERE added_in = '0029'
   AND type IN ('feedback.reported', 'lesson.proposed', 'agent.revision.proposed', 'agent.revision.applied',
                'agent.revision.rejected', 'agent.created', 'agent.disabled', 'build.requested');

DROP TRIGGER IF EXISTS build_requests_no_truncate ON build_requests;
DROP TRIGGER IF EXISTS build_requests_append_only ON build_requests;
DROP TABLE IF EXISTS build_requests;
DROP TRIGGER IF EXISTS agent_registry_no_truncate ON agent_registry;
DROP TRIGGER IF EXISTS agent_registry_append_only ON agent_registry;
DROP TABLE IF EXISTS agent_registry;
DROP TRIGGER IF EXISTS agent_eval_cases_no_truncate ON agent_eval_cases;
DROP TRIGGER IF EXISTS agent_eval_cases_append_only ON agent_eval_cases;
DROP TABLE IF EXISTS agent_eval_cases;
DROP TRIGGER IF EXISTS agent_revision_decisions_no_truncate ON agent_revision_decisions;
DROP TRIGGER IF EXISTS agent_revision_decisions_append_only ON agent_revision_decisions;
DROP TABLE IF EXISTS agent_revision_decisions;
DROP TRIGGER IF EXISTS agent_revisions_no_truncate ON agent_revisions;
DROP TRIGGER IF EXISTS agent_revisions_append_only ON agent_revisions;
DROP TABLE IF EXISTS agent_revisions;
DROP TRIGGER IF EXISTS owner_feedback_no_truncate ON owner_feedback;
DROP TRIGGER IF EXISTS owner_feedback_append_only ON owner_feedback;
DROP TABLE IF EXISTS owner_feedback;

CREATE OR REPLACE FUNCTION actor_allowed_for_role(p_role text, p_actor text) RETURNS boolean
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT CASE p_role
    WHEN 'api_rw'       THEN p_actor ~ '^(operator|shopify|meta|tiktok|system|engine:E[1-3])$'
    WHEN 'agents_rw'    THEN p_actor ~ '^agent:A[0-9]$'
    WHEN 'executor_rw'  THEN p_actor ~ '^executor:X[1-5]$'
    WHEN 'scheduler_rw' THEN p_actor = 'system'
    ELSE true
  END
$$;

ALTER TABLE killswitch DROP CONSTRAINT killswitch_changed_by_check;
ALTER TABLE killswitch ADD CONSTRAINT killswitch_changed_by_check
  CHECK (changed_by ~ '^(agent:A[0-9]|engine:E[1-3]|executor:X[1-5]|operator|shopify|meta|tiktok|system)$');
ALTER TABLE events DROP CONSTRAINT events_actor_check;
ALTER TABLE events ADD CONSTRAINT events_actor_check
  CHECK (actor ~ '^(agent:A[0-9]|engine:E[1-3]|executor:X[1-5]|operator|shopify|meta|tiktok|system)$');
