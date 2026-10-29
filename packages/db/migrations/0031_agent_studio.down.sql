-- Falha de propósito se um agente da tela já rodou, propôs ou assinou um evento, ou se algum agente foi reativado: as checagens antigas não
-- aceitam essas linhas, e nada se apaga (INV-006, INV-009).
DELETE FROM event_types WHERE type IN ('agent.enabled', 'agent.requested');

DROP INDEX agent_registry_agent_idx;
CREATE UNIQUE INDEX agent_registry_disabled_once_idx ON agent_registry (agent) WHERE action = 'disabled';
ALTER TABLE agent_registry DROP CONSTRAINT agent_registry_toggle_check;
ALTER TABLE agent_registry ADD CONSTRAINT agent_registry_check1
  CHECK (action <> 'disabled' OR (slug IS NULL AND output_contract IS NULL));
ALTER TABLE agent_registry DROP CONSTRAINT agent_registry_action_check;
ALTER TABLE agent_registry ADD CONSTRAINT agent_registry_action_check CHECK (action IN ('created', 'disabled'));

ALTER TABLE agent_revisions DROP CONSTRAINT agent_revisions_reverts_check;
ALTER TABLE agent_revisions ADD CONSTRAINT agent_revisions_check2
  CHECK (reverts_revision_id IS NULL OR (kind = 'edit' AND reverts_revision_id <> id));
ALTER TABLE agent_revisions DROP CONSTRAINT agent_revisions_text_check;
ALTER TABLE agent_revisions ADD CONSTRAINT agent_revisions_check1 CHECK ((kind = 'disable') = (cardinality(paths) = 0));
ALTER TABLE agent_revisions DROP CONSTRAINT agent_revisions_kind_check;
ALTER TABLE agent_revisions ADD CONSTRAINT agent_revisions_kind_check
  CHECK (kind IN ('lesson', 'edit', 'create', 'disable'));

ALTER TABLE proposals DROP CONSTRAINT proposals_custom_agent_only_asks;
ALTER TABLE proposals DROP CONSTRAINT proposals_proposed_by_check;
ALTER TABLE proposals ADD CONSTRAINT proposals_proposed_by_check
  CHECK (proposed_by ~ '^(agent:A(10|[0-9])|engine:E[1-3]|operator|system)$');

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

ALTER TABLE killswitch DROP CONSTRAINT killswitch_changed_by_check;
ALTER TABLE killswitch ADD CONSTRAINT killswitch_changed_by_check
  CHECK (changed_by ~ '^(agent:A(10|[0-9])|engine:E[1-3]|executor:X[1-5]|operator|shopify|meta|tiktok|system)$');
ALTER TABLE events DROP CONSTRAINT events_actor_check;
ALTER TABLE events ADD CONSTRAINT events_actor_check
  CHECK (actor ~ '^(agent:A(10|[0-9])|engine:E[1-3]|executor:X[1-5]|operator|shopify|meta|tiktok|system)$');

ALTER TABLE agent_tasks DROP CONSTRAINT agent_tasks_agent_check;
ALTER TABLE agent_tasks ADD CONSTRAINT agent_tasks_agent_check CHECK (agent ~ '^A(10|[0-9])$');
