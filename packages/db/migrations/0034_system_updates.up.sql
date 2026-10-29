-- 0034 · Atualizar pela interface e saúde da VPS (M11; ADR-051 pontos 2 e 3; IMPLEMENTATION.md §17.6; ROADMAP T-1114).
--
--  · Papel novo `updater_rw`: o do `alfred-updater`, o único processo com o socket do Docker. Ele não tem credencial de loja nem de anúncio, não lê o
--    cofre e só toca estas duas tabelas (e assina eventos como `system`). Como os outros, é objeto do CLUSTER: criado se não existir e preservado
--    no down; a senha vem de `DB_PASSWORD_UPDATER_RW` (provisionRoles).
--  · `system_update_requests`: o pedido do dono ("atualizar para a versão X"). A API GRAVA só `id`, `from_version` e `target_version` (privilégio por
--    coluna) e o evento `system.update_requested`; o updater anda com o estado. Um pedido aberto por vez; terminado não muda; ninguém apaga.
--  · `system_health_samples`: a leitura da VPS a cada minuto (CPU, memória, disco, processos, versão, último backup), só-acréscimo.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'updater_rw') THEN
    BEGIN
      CREATE ROLE updater_rw NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE;
    EXCEPTION
      WHEN duplicate_object OR unique_violation THEN
        NULL; -- criado em paralelo por outra migração do mesmo cluster
    END;
  END IF;
END
$$;
GRANT USAGE ON SCHEMA public TO updater_rw;

-- O updater assina só como `system` (os outros papéis seguem como na 0031).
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

CREATE TABLE system_update_requests (
  id              uuid PRIMARY KEY,
  -- A versão em que o sistema estava quando o dono pediu (uma publicação ou `local`).
  from_version    text NOT NULL CHECK (from_version ~ '^[A-Za-z0-9._-]{1,64}$'),
  -- Só uma publicação do CI (AAAA.MM.DD.N): nunca `latest`, commit solto ou caminho.
  target_version  text NOT NULL CHECK (target_version ~ '^[0-9]{4}\.[0-9]{2}\.[0-9]{2}\.[0-9]{1,6}$'),
  status          text NOT NULL DEFAULT 'queued'
                    CHECK (status IN ('queued', 'running', 'updated', 'rolled_back', 'failed', 'expired')),
  phase           text CHECK (phase IN ('backup', 'pull', 'migrate', 'up', 'health', 'rollback')),
  backup_ref      text CHECK (backup_ref ~ '^[A-Za-z0-9._-]{1,120}$'),
  -- Uma frase curta escrita pelo Alfred (nunca saída do Docker, INV-004).
  message         text CHECK (char_length(message) BETWEEN 1 AND 200),
  requested_at    timestamptz NOT NULL DEFAULT now(),
  started_at      timestamptz,
  finished_at     timestamptz,
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT system_update_requests_finished
    CHECK ((status IN ('updated', 'rolled_back', 'failed', 'expired')) = (finished_at IS NOT NULL)),
  CONSTRAINT system_update_requests_started
    CHECK (status IN ('queued', 'expired') OR started_at IS NOT NULL),
  CONSTRAINT system_update_requests_phase_only_while_running
    CHECK (status = 'running' OR status IN ('rolled_back', 'failed') OR phase IS NULL),
  CONSTRAINT system_update_requests_updated_has_backup
    CHECK (status <> 'updated' OR backup_ref IS NOT NULL),
  CONSTRAINT system_update_requests_bad_end_has_message
    CHECK (status NOT IN ('rolled_back', 'failed', 'expired') OR message IS NOT NULL)
);
-- Um pedido aberto por vez: o segundo "Atualizar" espera o primeiro terminar.
CREATE UNIQUE INDEX system_update_requests_one_open_idx ON system_update_requests ((true)) WHERE status IN ('queued', 'running');
CREATE INDEX system_update_requests_recent_idx ON system_update_requests (requested_at DESC, id DESC);

-- O estado só anda para frente e um pedido terminado não muda (o histórico das versões que estiveram no ar).
CREATE FUNCTION system_update_requests_guard() RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF (NEW.id, NEW.from_version, NEW.target_version, NEW.requested_at)
       IS DISTINCT FROM (OLD.id, OLD.from_version, OLD.target_version, OLD.requested_at) THEN
    RAISE EXCEPTION 'SYSTEM_UPDATE_IMMUTABLE: o pedido do dono não muda' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF OLD.status IN ('updated', 'rolled_back', 'failed', 'expired') THEN
    RAISE EXCEPTION 'SYSTEM_UPDATE_FINISHED: um pedido terminado não muda' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF OLD.status = 'running' AND NEW.status IN ('queued', 'expired') THEN
    RAISE EXCEPTION 'SYSTEM_UPDATE_BACKWARDS: uma atualização em andamento não volta para a fila' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END
$$;
CREATE TRIGGER system_update_requests_guard BEFORE UPDATE ON system_update_requests FOR EACH ROW EXECUTE FUNCTION system_update_requests_guard();
CREATE TRIGGER system_update_requests_no_delete BEFORE DELETE ON system_update_requests FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
CREATE TRIGGER system_update_requests_no_truncate BEFORE TRUNCATE ON system_update_requests FOR EACH STATEMENT EXECUTE FUNCTION forbid_mutation();

CREATE TABLE system_health_samples (
  id                    uuid PRIMARY KEY,
  sampled_at            timestamptz NOT NULL DEFAULT now(),
  current_version       text NOT NULL CHECK (current_version ~ '^[A-Za-z0-9._-]{1,64}$'),
  available_version     text CHECK (available_version ~ '^[0-9]{4}\.[0-9]{2}\.[0-9]{2}\.[0-9]{1,6}$'),
  -- CPU da máquina inteira (não só dos contêineres), média do intervalo, em %.
  cpu_pct               numeric(5, 2) NOT NULL CHECK (cpu_pct BETWEEN 0 AND 100),
  mem_used_bytes        bigint NOT NULL CHECK (mem_used_bytes >= 0),
  mem_total_bytes       bigint NOT NULL CHECK (mem_total_bytes > 0 AND mem_used_bytes <= mem_total_bytes),
  disk_used_bytes       bigint NOT NULL CHECK (disk_used_bytes >= 0),
  disk_total_bytes      bigint NOT NULL CHECK (disk_total_bytes > 0 AND disk_used_bytes <= disk_total_bytes),
  -- [{ "name": "alfred-api", "state": "healthy" }, …]
  processes             jsonb NOT NULL CHECK (jsonb_typeof(processes) = 'array'),
  last_backup_ref       text CHECK (last_backup_ref ~ '^[A-Za-z0-9._-]{1,120}$'),
  last_backup_at        timestamptz,
  last_backup_bytes     bigint CHECK (last_backup_bytes >= 0),
  CONSTRAINT system_health_samples_backup_shape
    CHECK ((last_backup_ref IS NULL) = (last_backup_at IS NULL) AND (last_backup_ref IS NULL) = (last_backup_bytes IS NULL))
);
CREATE INDEX system_health_samples_recent_idx ON system_health_samples (sampled_at DESC);
CREATE TRIGGER system_health_samples_append_only BEFORE UPDATE OR DELETE ON system_health_samples FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
CREATE TRIGGER system_health_samples_no_truncate BEFORE TRUNCATE ON system_health_samples FOR EACH STATEMENT EXECUTE FUNCTION forbid_mutation();

-- A ordem do dono está no Ledger? O updater pergunta só isto (não lê o Ledger): o evento `system.update_requested` do pedido, assinado
-- `operator` (só a API consegue, `actor_allowed_for_role`), com a mesma versão de destino.
CREATE FUNCTION system_update_order_recorded(p_update_id uuid, p_target_version text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM events e
     WHERE e.type = 'system.update_requested'
       AND e.subject_type = 'system_update'
       AND e.subject_id = p_update_id::text
       AND e.actor = 'operator'
       AND e.payload ->> 'targetVersion' = p_target_version
  )
$$;

INSERT INTO event_types (type, added_in) VALUES
  ('system.update_requested', '0034'),
  ('system.updated', '0034'),
  ('system.update_rolled_back', '0034');
