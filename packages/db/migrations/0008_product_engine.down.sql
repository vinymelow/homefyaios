-- Desfaz 0008 (desenvolvimento e testes; produção só sobe).
CREATE OR REPLACE FUNCTION proposals_insert_guard() RETURNS trigger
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

ALTER TABLE proposals DROP CONSTRAINT proposals_proposed_by_check;
ALTER TABLE proposals
  ADD CONSTRAINT proposals_proposed_by_check
  CHECK (proposed_by ~ '^(agent:A[0-9]|engine:E[1-3]|operator)$');
ALTER TABLE proposals DROP CONSTRAINT proposals_agent_task_fk, DROP CONSTRAINT proposals_run_fk;

DROP TABLE cost_ledger;
DROP TABLE copy_claims;
DROP FUNCTION copy_claims_guard();
DROP TABLE product_facts;
DROP FUNCTION product_facts_guard();
DROP FUNCTION product_facts_insert_guard();
DROP TABLE evidence;
ALTER TABLE workflow_steps DROP CONSTRAINT workflow_steps_output_artifact_fk;
DROP TABLE artifacts;
DROP FUNCTION artifacts_guard();
DROP TABLE agent_tasks;
DROP FUNCTION agent_tasks_guard();
DROP TABLE workflow_steps;
DROP FUNCTION workflow_steps_guard();
DROP TABLE workflow_runs;
DROP FUNCTION workflow_runs_guard();
DROP TABLE playbook_versions;

DROP TRIGGER products_insert_guard ON products;
DROP FUNCTION products_insert_guard();
ALTER TABLE products DROP COLUMN notes;
DROP TYPE fact_class;
DELETE FROM event_types WHERE type = 'run.control_requested';
