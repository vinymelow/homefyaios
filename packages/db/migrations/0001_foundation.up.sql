-- 0001 · Fundação: papéis de aplicação e permissões base (ADR-027, IMPLEMENTATION.md §5.6)
--
-- Os quatro papéis são objetos do CLUSTER, não do banco: criados se não existirem e preservados no down.
-- O login e a senha de cada um são provisionados fora da migração (provisionRoles), a partir do cofre de segredos.
-- Privilégios sobre tabelas NÃO ficam aqui: vêm da matriz declarativa (src/roles/matrix.ts), reaplicada
-- após cada migração, e um teste exige decisão explícita para cada tabela × papel (INV-021).

DO $$
DECLARE
  r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['api_rw', 'agents_rw', 'executor_rw', 'scheduler_rw'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      BEGIN
        EXECUTE format('CREATE ROLE %I NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE', r);
      EXCEPTION
        WHEN duplicate_object OR unique_violation THEN
          NULL; -- criado em paralelo por outra migração do mesmo cluster
      END;
    END IF;
  END LOOP;
END
$$;

REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO api_rw, agents_rw, executor_rw, scheduler_rw;

-- Funções novas não nascem executáveis por todos: cada EXECUTE é concedido de propósito.
ALTER DEFAULT PRIVILEGES REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
