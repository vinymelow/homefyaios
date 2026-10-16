-- 0015 · Os criativos UGC (M5; ADR-041; IMPLEMENTATION.md §5.5, §5.10, §6.3, §10.6; RECONCILIATION G-101 a G-116).
-- O que o banco passa a impor para os vídeos:
--  · `creatives` é uma linha por vídeo (um par conceito × gancho num provedor). Três processos escrevem nela, cada um nas suas
--    colunas (privilégio por coluna, matriz de privilégios) E nas suas transições (gatilho, `session_user`): o motor do scheduler
--    planeja, checa e aplica o Auditor e a amostragem; o X5 do executor gera e guarda; a API recebe a revisão do dono (G-114).
--    O agente só lê. O roteiro, o provedor, a estimativa e a referência enviada ao provedor nunca mudam depois de criados;
--    o arquivo (URI, hash, tamanho, custo) é gravado uma vez só (INV-006: o vídeo nunca é apagado nem trocado);
--  · o motor não aprova o que não passou: `checked` exige as checagens em dia, e `in_review`/`approved` exigem PASS do Auditor.
--    O recurso do dono leva um vídeo rejeitado pelo Auditor de volta à revisão, mas não muda o veredicto (`audit_verdict` fica);
--  · `creative_reviews` é o histórico das decisões do dono: só-acréscimo (alimenta a avaliação do A6 e a taxa de rejeição);
--  · seis tipos de evento entram no catálogo do Ledger (`creative.ready` já existia desde a 0003; G-102 só muda o payload).
-- Dinheiro é micro-dólar inteiro (INV-010): nenhuma coluna numérica de dinheiro é float.

INSERT INTO event_types (type, added_in) VALUES
  ('creatives.requested', '0015'),
  ('creative.planned', '0015'),
  ('creative.checked', '0015'),
  ('creative.audited', '0015'),
  ('creative.reviewed', '0015'),
  ('creative.failed', '0015');

-- --- creatives -------------------------------------------------------------------------------------------------------
CREATE TABLE creatives (
  id                  uuid PRIMARY KEY,
  product_id          uuid NOT NULL REFERENCES products (id),
  run_id              uuid REFERENCES workflow_runs (id),
  brief_artifact_id   uuid NOT NULL REFERENCES artifacts (id),
  sprint_id           text NOT NULL CHECK (sprint_id <> ''),
  concept_id          text NOT NULL CHECK (concept_id ~ '^c[1-9][0-9]?$'),
  hook_id             text NOT NULL CHECK (hook_id ~ '^h[1-9]$'),
  variant             integer NOT NULL DEFAULT 1 CHECK (variant >= 1),
  name                text NOT NULL UNIQUE CHECK (name <> ''),
  -- As cinco escolhas do conceito (as linhas e as colunas da matriz do Jarvis).
  angle               text NOT NULL CHECK (angle <> ''),
  format              text NOT NULL CHECK (format <> ''),
  persona             text NOT NULL CHECK (persona <> ''),
  setting             text NOT NULL CHECK (setting <> ''),
  proof_type          text NOT NULL CHECK (proof_type <> ''),
  production_mode     text NOT NULL CHECK (production_mode IN ('REAL_UGC', 'AI_PRESENTER_DEMO', 'PRODUCT_DEMO')),
  ai_generated        boolean NOT NULL,
  ai_disclosure       boolean NOT NULL,
  -- Só o X2 liga o rótulo, ao subir o anúncio (M6; G-116). Nasce falso.
  ai_label_applied    boolean NOT NULL DEFAULT false,
  script              jsonb NOT NULL,
  provider            text NOT NULL CHECK (provider IN ('kling', 'veo', 'fake')),
  estimate_usd_micros bigint NOT NULL CHECK (estimate_usd_micros >= 0),
  client_ref          text NOT NULL UNIQUE CHECK (client_ref <> ''),
  -- Estado (as arestas estão em `creative_transition_ok`).
  status              text NOT NULL DEFAULT 'planned' CHECK (status IN
                        ('planned', 'requested', 'generating', 'generated', 'checked', 'in_review', 'approved', 'rejected',
                         'failed', 'denied', 'cancelled')),
  proposal_id         uuid UNIQUE REFERENCES proposals (id),
  failure_code        text CHECK (failure_code IN
                        ('provider_not_licensed', 'provider_unavailable', 'provider_limit', 'needs_real_creator', 'policy_changed', 'kill_switch',
                         'submit_refused', 'submission_unknown', 'generation_failed', 'generation_timeout', 'fetch_failed',
                         'not_mp4', 'too_large', 'store_failed', 'stuck', 'run_cancelled')),
  failure_message     text CHECK (failure_message <> ''),
  rejected_by         text CHECK (rejected_by IN ('checks', 'auditor', 'owner')),
  -- Produção (só o X5).
  provider_state      text NOT NULL DEFAULT 'none' CHECK (provider_state IN ('none', 'submitting', 'submitted', 'succeeded', 'failed')),
  provider_job_id     text CHECK (provider_job_id <> ''),
  submit_started_at   timestamptz,
  submitted_at        timestamptz,
  generated_at        timestamptz,
  resumes             integer NOT NULL DEFAULT 0 CHECK (resumes >= 0),
  cost_usd_micros     bigint CHECK (cost_usd_micros >= 0),
  -- Mídia (só o X5): o arquivo no R2, a sondagem do MP4 e o que o provedor devolveu (NÃO CONFIÁVEL, INV-004).
  media_uri           text CHECK (media_uri <> ''),
  media_sha256        text CHECK (media_sha256 ~ '^[0-9a-f]{64}$'),
  media_bytes         bigint CHECK (media_bytes >= 0),
  media_type          text CHECK (media_type <> ''),
  media               jsonb,
  visual              jsonb,
  provider_meta       jsonb,
  -- Julgamento (só o motor do scheduler).
  checks              jsonb,
  checks_passed       boolean,
  checked_at          timestamptz,
  audit_task_id       uuid REFERENCES agent_tasks (id),
  audit_verdict       text CHECK (audit_verdict IN ('PASS', 'REWORK', 'BLOCK')),
  audit_issues        jsonb,
  audited_at          timestamptz,
  sampled             boolean,
  sample_reason       text CHECK (sample_reason IN
                        ('first_in_category', 'sampled', 'visual_unverified', 'rejection_rate_high', 'appealed')),
  -- Revisão (a API, o dono; o motor só marca a aprovação sem amostra).
  review_decision     text CHECK (review_decision IN ('approve', 'reject', 'appeal')),
  review_reasons      text[] NOT NULL DEFAULT '{}'
                        CHECK (review_reasons <@ ARRAY['wrong_product', 'illegible_text', 'claim', 'artificial_look', 'other']::text[]),
  review_note         text CHECK (char_length(review_note) <= 500),
  reviewed_at         timestamptz,
  reviewed_via        text CHECK (reviewed_via IN ('owner', 'auto')),
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  -- Um vídeo que existe tem tudo o que o descreve: arquivo, hash, tamanho, custo e instante.
  CONSTRAINT creatives_media_present CHECK (
    status NOT IN ('generated', 'checked', 'in_review', 'approved', 'rejected')
    OR (media_uri IS NOT NULL AND media_sha256 IS NOT NULL AND media_bytes IS NOT NULL AND media_type IS NOT NULL
        AND media IS NOT NULL AND cost_usd_micros IS NOT NULL AND generated_at IS NOT NULL)
  ),
  CONSTRAINT creatives_failed_has_reason CHECK (status <> 'failed' OR (failure_code IS NOT NULL AND failure_message IS NOT NULL)),
  CONSTRAINT creatives_denied_has_reason CHECK (status NOT IN ('denied', 'cancelled') OR failure_message IS NOT NULL),
  CONSTRAINT creatives_rejected_by_matches CHECK ((status = 'rejected') = (rejected_by IS NOT NULL)),
  CONSTRAINT creatives_requested_has_proposal CHECK (status IN ('planned', 'failed', 'cancelled') OR proposal_id IS NOT NULL),
  CONSTRAINT creatives_checks_shape CHECK ((checks_passed IS NULL) = (checks IS NULL) AND (checked_at IS NULL) = (checks IS NULL)),
  CONSTRAINT creatives_audit_shape CHECK ((audit_verdict IS NULL) = (audited_at IS NULL)),
  CONSTRAINT creatives_review_shape CHECK ((reviewed_at IS NULL) = (reviewed_via IS NULL)),
  CONSTRAINT creatives_sample_shape CHECK (sample_reason IS NULL OR sampled IS TRUE),
  -- Um criador real não é gerado: o motor nunca cria `requested` para ele (G-103), então nunca há provedor, custo ou arquivo.
  CONSTRAINT creatives_real_ugc_not_generated CHECK (
    production_mode <> 'REAL_UGC' OR status IN ('planned', 'cancelled')
  )
);

-- A matriz de um produto, a retomada de um vídeo parado e a conta de cada dia.
CREATE UNIQUE INDEX creatives_take_uidx ON creatives (product_id, concept_id, hook_id, variant);
CREATE INDEX creatives_product_idx ON creatives (product_id, created_at DESC, id DESC);
CREATE INDEX creatives_run_idx ON creatives (run_id) WHERE run_id IS NOT NULL;
CREATE INDEX creatives_open_idx ON creatives (status, updated_at) WHERE status IN ('requested', 'generating', 'generated', 'checked');
CREATE INDEX creatives_review_idx ON creatives (updated_at DESC) WHERE status = 'in_review';

-- As arestas do estado e quem as cumpre (G-114). `creative_transition_ok` é a tabela `CREATIVE_TRANSITIONS` de
-- `@homefy/contracts`; um teste percorre todos os pares de estados contra as duas.
CREATE FUNCTION creative_transition_ok(p_from text, p_to text, p_by text) RETURNS boolean
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT CASE
    WHEN p_from = 'planned'    AND p_to IN ('requested', 'failed', 'cancelled') THEN p_by = 'scheduler'
    WHEN p_from = 'requested'  AND p_to IN ('generating', 'failed')             THEN p_by = 'executor'
    WHEN p_from = 'requested'  AND p_to IN ('denied', 'cancelled')              THEN p_by = 'scheduler'
    WHEN p_from = 'generating' AND p_to IN ('generated', 'failed')              THEN p_by = 'executor'
    WHEN p_from = 'generated'  AND p_to IN ('checked', 'rejected')              THEN p_by = 'scheduler'
    WHEN p_from = 'checked'    AND p_to IN ('in_review', 'approved', 'rejected') THEN p_by = 'scheduler'
    WHEN p_from = 'in_review'  AND p_to IN ('approved', 'rejected')             THEN p_by = 'api'
    WHEN p_from = 'rejected'   AND p_to = 'in_review'                           THEN p_by = 'api'
    WHEN p_from = 'approved'   AND p_to = 'rejected'                            THEN p_by = 'api'
    ELSE false
  END
$$;

-- Só o motor do scheduler cria linhas, e todo vídeo nasce `planned`, sem proposta, sem provedor e sem arquivo.
CREATE FUNCTION creatives_insert_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF session_user IN ('executor_rw', 'api_rw', 'agents_rw') THEN
    RAISE EXCEPTION 'CREATIVE_FORBIDDEN_WRITER: só o motor de criativos (scheduler) cria vídeos (G-114)'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW.status <> 'planned' OR NEW.proposal_id IS NOT NULL OR NEW.provider_state <> 'none' OR NEW.media_uri IS NOT NULL
     OR NEW.cost_usd_micros IS NOT NULL OR NEW.checks IS NOT NULL OR NEW.audit_verdict IS NOT NULL OR NEW.reviewed_at IS NOT NULL
     OR NEW.ai_label_applied OR NEW.resumes <> 0 THEN
    RAISE EXCEPTION 'CREATIVE_BAD_INITIAL_STATE: um vídeo nasce planned, sem proposta, sem arquivo, sem custo e sem julgamento'
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER creatives_insert_guard BEFORE INSERT ON creatives
  FOR EACH ROW EXECUTE FUNCTION creatives_insert_guard();

-- SECURITY DEFINER como `messages_guard`: o gatilho chama `creative_transition_ok`, que nenhum papel de aplicação executa. O papel que
-- escreve continua sendo o `session_user` (que o DEFINER não muda).
CREATE FUNCTION creatives_guard() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  actor text := CASE session_user
    WHEN 'scheduler_rw' THEN 'scheduler'
    WHEN 'executor_rw' THEN 'executor'
    WHEN 'api_rw' THEN 'api'
    ELSE NULL
  END;
  rank_old integer;
  rank_new integer;
BEGIN
  -- Identidade e roteiro: o que foi auditado e pedido não muda.
  IF (NEW.id, NEW.product_id, NEW.run_id, NEW.brief_artifact_id, NEW.sprint_id, NEW.concept_id, NEW.hook_id, NEW.variant,
      NEW.name, NEW.angle, NEW.format, NEW.persona, NEW.setting, NEW.proof_type, NEW.production_mode, NEW.ai_generated,
      NEW.ai_disclosure, NEW.script, NEW.provider, NEW.estimate_usd_micros, NEW.client_ref, NEW.created_at)
     IS DISTINCT FROM
     (OLD.id, OLD.product_id, OLD.run_id, OLD.brief_artifact_id, OLD.sprint_id, OLD.concept_id, OLD.hook_id, OLD.variant,
      OLD.name, OLD.angle, OLD.format, OLD.persona, OLD.setting, OLD.proof_type, OLD.production_mode, OLD.ai_generated,
      OLD.ai_disclosure, OLD.script, OLD.provider, OLD.estimate_usd_micros, OLD.client_ref, OLD.created_at) THEN
    RAISE EXCEPTION 'CREATIVE_IMMUTABLE: o roteiro, o provedor e a referência de um vídeo não mudam' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF OLD.proposal_id IS NOT NULL AND NEW.proposal_id IS DISTINCT FROM OLD.proposal_id THEN
    RAISE EXCEPTION 'CREATIVE_IMMUTABLE: a proposta de um vídeo não muda' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  -- O arquivo e o custo são gravados uma vez só (INV-006: nada é trocado nem apagado).
  IF OLD.media_sha256 IS NOT NULL
     AND (NEW.media_uri, NEW.media_sha256, NEW.media_bytes, NEW.media_type, NEW.media, NEW.cost_usd_micros, NEW.generated_at)
         IS DISTINCT FROM
         (OLD.media_uri, OLD.media_sha256, OLD.media_bytes, OLD.media_type, OLD.media, OLD.cost_usd_micros, OLD.generated_at) THEN
    RAISE EXCEPTION 'CREATIVE_MEDIA_IMMUTABLE: o arquivo e o custo de um vídeo são gravados uma vez só' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF OLD.provider_job_id IS NOT NULL AND NEW.provider_job_id IS DISTINCT FROM OLD.provider_job_id THEN
    RAISE EXCEPTION 'CREATIVE_IMMUTABLE: o job do provedor não muda' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF OLD.submit_started_at IS NOT NULL AND NEW.submit_started_at IS DISTINCT FROM OLD.submit_started_at THEN
    RAISE EXCEPTION 'CREATIVE_IMMUTABLE: o instante do envio ao provedor não muda' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  -- O estado do provedor só anda para a frente; as retomadas só aumentam; o rótulo de IA só liga.
  rank_old := CASE OLD.provider_state WHEN 'none' THEN 0 WHEN 'submitting' THEN 1 WHEN 'submitted' THEN 2 ELSE 3 END;
  rank_new := CASE NEW.provider_state WHEN 'none' THEN 0 WHEN 'submitting' THEN 1 WHEN 'submitted' THEN 2 ELSE 3 END;
  IF rank_new < rank_old OR (OLD.provider_state IN ('succeeded', 'failed') AND NEW.provider_state <> OLD.provider_state) THEN
    RAISE EXCEPTION 'CREATIVE_PROVIDER_STATE_BACKWARDS: % -> %', OLD.provider_state, NEW.provider_state USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF NEW.resumes < OLD.resumes THEN
    RAISE EXCEPTION 'CREATIVE_RESUMES_DECREASE: as retomadas só aumentam' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF OLD.ai_label_applied AND NOT NEW.ai_label_applied THEN
    RAISE EXCEPTION 'CREATIVE_LABEL_ONLY_UP: o rótulo de IA só liga' USING ERRCODE = 'integrity_constraint_violation';
  END IF;

  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF actor IS NULL THEN
      -- O dono do esquema (migrações, testes): qualquer aresta que exista.
      IF NOT (creative_transition_ok(OLD.status, NEW.status, 'scheduler') OR creative_transition_ok(OLD.status, NEW.status, 'executor')
              OR creative_transition_ok(OLD.status, NEW.status, 'api')) THEN
        RAISE EXCEPTION 'CREATIVE_BAD_TRANSITION: % -> %', OLD.status, NEW.status USING ERRCODE = 'integrity_constraint_violation';
      END IF;
    ELSIF NOT creative_transition_ok(OLD.status, NEW.status, actor) THEN
      RAISE EXCEPTION 'CREATIVE_BAD_TRANSITION: % -> % (por %)', OLD.status, NEW.status, actor USING ERRCODE = 'integrity_constraint_violation';
    END IF;

    -- O motor não passa adiante o que não passou: as checagens, e depois o Auditor.
    IF OLD.status = 'generated' AND NEW.status = 'checked' AND NEW.checks_passed IS NOT TRUE THEN
      RAISE EXCEPTION 'CREATIVE_UNCHECKED: só passa para checked quem passou em todas as checagens' USING ERRCODE = 'integrity_constraint_violation';
    END IF;
    IF OLD.status = 'generated' AND NEW.status = 'rejected' AND (NEW.checks_passed IS NOT FALSE OR NEW.rejected_by IS DISTINCT FROM 'checks') THEN
      RAISE EXCEPTION 'CREATIVE_BAD_REJECTION: rejeitar na checagem exige checks_passed falso e rejected_by checks' USING ERRCODE = 'integrity_constraint_violation';
    END IF;
    IF OLD.status = 'checked' AND NEW.status IN ('in_review', 'approved') AND NEW.audit_verdict IS DISTINCT FROM 'PASS' THEN
      RAISE EXCEPTION 'CREATIVE_UNAUDITED: só segue quem tem PASS do Auditor' USING ERRCODE = 'integrity_constraint_violation';
    END IF;
    IF OLD.status = 'checked' AND NEW.status = 'rejected' AND (NEW.audit_verdict IS NULL OR NEW.audit_verdict = 'PASS' OR NEW.rejected_by IS DISTINCT FROM 'auditor') THEN
      RAISE EXCEPTION 'CREATIVE_BAD_REJECTION: rejeitar pelo Auditor exige REWORK ou BLOCK e rejected_by auditor' USING ERRCODE = 'integrity_constraint_violation';
    END IF;
    -- O recurso (rejected -> in_review) só vale para o que o Auditor rejeitou, e limpa quem rejeitou.
    IF OLD.status = 'rejected' AND NEW.status = 'in_review' AND OLD.rejected_by IS DISTINCT FROM 'auditor' THEN
      RAISE EXCEPTION 'CREATIVE_APPEAL_NOT_ALLOWED: só o veredicto do Auditor admite recurso' USING ERRCODE = 'integrity_constraint_violation';
    END IF;
    IF NEW.status = 'rejected' AND OLD.status IN ('in_review', 'approved') AND NEW.rejected_by IS DISTINCT FROM 'owner' THEN
      RAISE EXCEPTION 'CREATIVE_BAD_REJECTION: a rejeição do dono leva rejected_by owner' USING ERRCODE = 'integrity_constraint_violation';
    END IF;
  END IF;

  NEW.updated_at := now();
  RETURN NEW;
END
$$;

CREATE TRIGGER creatives_guard BEFORE UPDATE ON creatives
  FOR EACH ROW EXECUTE FUNCTION creatives_guard();

-- Nada se apaga (INV-006): nem o vídeo, nem a decisão do dono.
CREATE TRIGGER creatives_no_delete BEFORE DELETE ON creatives
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
CREATE TRIGGER creatives_no_truncate BEFORE TRUNCATE ON creatives
  FOR EACH STATEMENT EXECUTE FUNCTION forbid_mutation();

-- --- creative_reviews --------------------------------------------------------------------------------------------------
CREATE TABLE creative_reviews (
  id          uuid PRIMARY KEY,
  creative_id uuid NOT NULL REFERENCES creatives (id),
  decision    text NOT NULL CHECK (decision IN ('approve', 'reject', 'appeal')),
  reasons     text[] NOT NULL DEFAULT '{}'
                CHECK (reasons <@ ARRAY['wrong_product', 'illegible_text', 'claim', 'artificial_look', 'other']::text[]),
  note        text CHECK (char_length(note) <= 500),
  via         text NOT NULL DEFAULT 'owner' CHECK (via = 'owner'),
  decided_at  timestamptz NOT NULL DEFAULT now(),
  -- Só a rejeição tem motivo.
  CONSTRAINT creative_reviews_reasons_only_on_reject CHECK (decision = 'reject' OR reasons = '{}')
);
CREATE INDEX creative_reviews_creative_idx ON creative_reviews (creative_id, decided_at);
CREATE INDEX creative_reviews_recent_idx ON creative_reviews (decided_at DESC);
CREATE TRIGGER creative_reviews_immutable
  BEFORE UPDATE OR DELETE ON creative_reviews
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
CREATE TRIGGER creative_reviews_no_truncate
  BEFORE TRUNCATE ON creative_reviews
  FOR EACH STATEMENT EXECUTE FUNCTION forbid_mutation();
