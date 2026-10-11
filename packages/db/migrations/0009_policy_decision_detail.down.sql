-- Desfaz 0009 (desenvolvimento e testes; produção só sobe).
DROP INDEX policy_decisions_one_per_moment;
ALTER TABLE policy_decisions DROP COLUMN failed, DROP COLUMN reason, DROP COLUMN moment;
