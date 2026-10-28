-- 0030 · O Instrutor (A10) ganha tarefa e pode propor (M11; ADR-049 §2 e §3; IMPLEMENTATION §8.8; ROADMAP T-1104).
--
-- A 0029 deixou o `agent:A10` assinar eventos. Agora ele também roda tarefas (`agent_tasks.agent`) e grava a proposta do cartão "Aprender
-- isto?" (`proposals.proposed_by`, ação `agent.apply_revision`, que só a aprovação do dono cumpre). Ele continua SEM credencial e sem executor
-- (INV-001): aplicar uma revisão é ato do dono, gravado pela API.

ALTER TABLE agent_tasks DROP CONSTRAINT agent_tasks_agent_check;
ALTER TABLE agent_tasks ADD CONSTRAINT agent_tasks_agent_check CHECK (agent ~ '^A(10|[0-9])$');

ALTER TABLE proposals DROP CONSTRAINT proposals_proposed_by_check;
ALTER TABLE proposals ADD CONSTRAINT proposals_proposed_by_check
  CHECK (proposed_by ~ '^(agent:A(10|[0-9])|engine:E[1-3]|operator|system)$');
-- O Instrutor só propõe o cartão da lição: nenhuma ação externa nasce dele (INV-001; defesa em profundidade além do executor).
ALTER TABLE proposals ADD CONSTRAINT proposals_instructor_only_learns
  CHECK (proposed_by <> 'agent:A10' OR action_type = 'agent.apply_revision');
