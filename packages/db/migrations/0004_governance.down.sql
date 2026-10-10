-- Desfaz 0004 (desenvolvimento e testes; produção só sobe).
DROP FUNCTION mark_proposal(uuid, proposal_status);
DROP FUNCTION lower_killswitch(smallint, text, text, uuid, uuid);
DROP FUNCTION raise_killswitch(smallint, text, text, uuid, uuid);
DROP TABLE killswitch;
DROP TABLE autonomy_levels;
DROP TABLE limits;
DROP TABLE actions;
DROP FUNCTION actions_insert_guard();
DROP FUNCTION actions_guard();
DROP TABLE approvals; -- a sequência approval_code_seq pertence à coluna e cai junto
DROP FUNCTION approvals_guard();
DROP TABLE policy_decisions;
DROP TABLE proposals;
DROP FUNCTION proposals_insert_guard();
DROP FUNCTION proposals_guard();
DROP FUNCTION proposal_transition_ok(proposal_status, proposal_status);
DROP TYPE proposal_status;
