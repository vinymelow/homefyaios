-- 0031 · Estúdio de agentes: criar, rodar, desativar e reativar pela tela Agentes (M11; ADR-049 §6 e §7; IMPLEMENTATION §8.8; ROADMAP T-1108, T-1109).
--
-- Um agente criado pela tela (`U01`–`U99`) nasce de uma revisão `create` que o dono aplicou (`agent_registry`, ação `created`). Agora ele também:
--   - roda tarefas (`agent_tasks.agent`), só com ferramentas de leitura do catálogo e um dos contratos genéricos (`AgentNote`, `AgentProposal`);
--   - assina eventos do Ledger pelo processo dos agentes (`agent:U01`), como os do pacote;
--   - propõe, mas SÓ a decisão do dono (`agent.owner_decision`, cartão sem executor): nenhuma ação externa nasce dele (INV-001).
-- Desativar continua sendo uma linha nova; reativar também (`enabled`), com a revisão `enable` que desfaz a `disable`. Nada se apaga (INV-006, INV-009).

ALTER TABLE agent_tasks DROP CONSTRAINT agent_tasks_agent_check;
ALTER TABLE agent_tasks ADD CONSTRAINT agent_tasks_agent_check
  CHECK (agent ~ '^(A(10|[0-9])|U(0[1-9]|[1-9][0-9]))$');

ALTER TABLE events DROP CONSTRAINT events_actor_check;
ALTER TABLE events ADD CONSTRAINT events_actor_check
  CHECK (actor ~ '^(agent:(A(10|[0-9])|U(0[1-9]|[1-9][0-9]))|engine:E[1-3]|executor:X[1-5]|operator|shopify|meta|tiktok|system)$');
ALTER TABLE killswitch DROP CONSTRAINT killswitch_changed_by_check;
ALTER TABLE killswitch ADD CONSTRAINT killswitch_changed_by_check
  CHECK (changed_by ~ '^(agent:(A(10|[0-9])|U(0[1-9]|[1-9][0-9]))|engine:E[1-3]|executor:X[1-5]|operator|shopify|meta|tiktok|system)$');

CREATE OR REPLACE FUNCTION actor_allowed_for_role(p_role text, p_actor text) RETURNS boolean
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT CASE p_role
    WHEN 'api_rw'       THEN p_actor ~ '^(operator|shopify|meta|tiktok|system|engine:E[1-3])$'
    WHEN 'agents_rw'    THEN p_actor ~ '^agent:(A(10|[0-9])|U(0[1-9]|[1-9][0-9]))$'
    WHEN 'executor_rw'  THEN p_actor ~ '^executor:X[1-5]$'
    WHEN 'scheduler_rw' THEN p_actor = 'system'
    ELSE true
  END
$$;

ALTER TABLE proposals DROP CONSTRAINT proposals_proposed_by_check;
ALTER TABLE proposals ADD CONSTRAINT proposals_proposed_by_check
  CHECK (proposed_by ~ '^(agent:(A(10|[0-9])|U(0[1-9]|[1-9][0-9]))|engine:E[1-3]|operator|system)$');
-- Um agente da tela só pede a decisão do dono: nada que um executor cumpra (INV-001; defesa em profundidade além do executor).
ALTER TABLE proposals ADD CONSTRAINT proposals_custom_agent_only_asks
  CHECK (proposed_by !~ '^agent:U' OR action_type = 'agent.owner_decision');

-- Reativar: a revisão `enable` desfaz uma `disable` (sem texto, como ela) e o registro ganha a linha `enabled`.
ALTER TABLE agent_revisions DROP CONSTRAINT agent_revisions_kind_check;
ALTER TABLE agent_revisions ADD CONSTRAINT agent_revisions_kind_check
  CHECK (kind IN ('lesson', 'edit', 'create', 'disable', 'enable'));
ALTER TABLE agent_revisions DROP CONSTRAINT agent_revisions_check1;
ALTER TABLE agent_revisions ADD CONSTRAINT agent_revisions_text_check
  CHECK ((kind IN ('disable', 'enable')) = (cardinality(paths) = 0));
ALTER TABLE agent_revisions DROP CONSTRAINT agent_revisions_check2;
ALTER TABLE agent_revisions ADD CONSTRAINT agent_revisions_reverts_check
  CHECK (reverts_revision_id IS NULL OR (kind IN ('edit', 'enable') AND reverts_revision_id <> id));

ALTER TABLE agent_registry DROP CONSTRAINT agent_registry_action_check;
ALTER TABLE agent_registry ADD CONSTRAINT agent_registry_action_check
  CHECK (action IN ('created', 'disabled', 'enabled'));
ALTER TABLE agent_registry DROP CONSTRAINT agent_registry_check1;
ALTER TABLE agent_registry ADD CONSTRAINT agent_registry_toggle_check
  CHECK (action = 'created' OR (slug IS NULL AND output_contract IS NULL));
-- Desativar e reativar podem se repetir (o estado é a última linha do agente); criar continua uma vez só.
DROP INDEX agent_registry_disabled_once_idx;
CREATE INDEX agent_registry_agent_idx ON agent_registry (agent, created_at);

INSERT INTO event_types (type, added_in) VALUES ('agent.enabled', '0031'), ('agent.requested', '0031');
