-- Falha de propósito se o Instrutor já rodou uma tarefa ou propôs um cartão: as checagens antigas não aceitam essas linhas, e nada se apaga
-- (INV-006, INV-009).
ALTER TABLE proposals DROP CONSTRAINT proposals_instructor_only_learns;
ALTER TABLE proposals DROP CONSTRAINT proposals_proposed_by_check;
ALTER TABLE proposals ADD CONSTRAINT proposals_proposed_by_check
  CHECK (proposed_by ~ '^(agent:A[0-9]|engine:E[1-3]|operator|system)$');

ALTER TABLE agent_tasks DROP CONSTRAINT agent_tasks_agent_check;
ALTER TABLE agent_tasks ADD CONSTRAINT agent_tasks_agent_check CHECK (agent ~ '^A[0-9]$');
