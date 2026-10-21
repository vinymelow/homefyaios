-- 0020 · Os ativos da página: imagens, infográficos e GIFs gerados a partir de uma referência real do produto (M5b; ADR-046 pontos 2, 3 e 5;
-- T-532). Uma linha por item do roteiro visual do A3 que TEM referência (o item sem referência é um pedido ao dono e nunca vira linha).
--
-- Quem escreve o quê (INV-001, mesmo molde de `creatives`, ADR-041):
--  · o motor do scheduler (`page.produce_assets`) PLANEJA: cria a linha `planned`, liga a proposta (`requested`), nega ou cancela e, depois da
--    porta dos ativos, marca `approved` ou `rejected`;
--  · o X5, no executor, GERA e guarda o arquivo: `generating`, `generated` ou `failed`, com custo, chave, hash, tamanho e tipo;
--  · a API e os agentes só leem. Nada se apaga (INV-006); o arquivo e o custo são gravados UMA vez só.
-- O arquivo nunca muda: a chave do R2 leva o hash (`page-assets/<produto>/<sha256>.<ext>`). Tipo MIME só da lista fechada (SVG não entra: pode
-- levar script, INV-004). Dinheiro em micro-dólares inteiros (INV-010).

CREATE TABLE page_assets (
  id                  uuid PRIMARY KEY,
  product_id          uuid NOT NULL REFERENCES products (id),
  run_id              uuid REFERENCES workflow_runs (id),
  -- A cópia (CopyDoc) cujo roteiro visual originou o ativo.
  copy_artifact_id    uuid NOT NULL REFERENCES artifacts (id),
  slot                text NOT NULL CHECK (slot ~ '^v[1-9][0-9]?$'),
  kind                text NOT NULL CHECK (kind IN ('image', 'infographic', 'gif')),
  section             text NOT NULL CHECK (section <> ''),
  purpose             text NOT NULL CHECK (purpose <> ''),
  width               integer NOT NULL CHECK (width BETWEEN 256 AND 4096),
  height              integer NOT NULL CHECK (height BETWEEN 256 AND 4096),
  alt                 text NOT NULL CHECK (alt <> '' AND char_length(alt) <= 125),
  variant             text,
  fact_ids            uuid[] NOT NULL CHECK (array_length(fact_ids, 1) >= 1),
  -- A imagem REAL do produto de que o ativo parte (HANDOFF §10.4). Sempre há: sem referência não se gera.
  reference_url       text NOT NULL CHECK (reference_url <> ''),
  reference_role      text NOT NULL CHECK (reference_role IN ('packshot', 'in_use', 'detail', 'in_scale')),
  text_on_image       text,
  -- Como o ativo nasceu (visível em toda tela). Hoje só `ai_generated`: `authentic` e `edited` chegam quando o produto trouxer o arquivo.
  provenance          text NOT NULL DEFAULT 'ai_generated' CHECK (provenance IN ('authentic', 'edited', 'ai_generated')),
  -- A D-21 (uma página por ângulo, ADR-047) usa este campo; nulo até lá.
  angle               text CHECK (angle <> ''),
  provider            text NOT NULL CHECK (provider IN ('fake', 'openai', 'google')),
  estimate_usd_micros bigint NOT NULL CHECK (estimate_usd_micros >= 0),
  client_ref          text NOT NULL UNIQUE CHECK (client_ref <> ''),
  status              text NOT NULL DEFAULT 'planned' CHECK (status IN
                        ('planned', 'requested', 'generating', 'generated', 'approved', 'rejected', 'failed', 'denied', 'cancelled')),
  proposal_id         uuid UNIQUE REFERENCES proposals (id),
  failure_code        text CHECK (failure_code IN
                        ('provider_not_licensed', 'provider_unavailable', 'provider_limit', 'policy_changed', 'kill_switch', 'submit_refused',
                         'submission_unknown', 'generation_failed', 'not_image', 'too_large', 'wrong_size', 'store_failed', 'stuck', 'run_cancelled')),
  failure_message     text CHECK (failure_message <> ''),
  -- Produção (só o X5).
  submit_started_at   timestamptz,
  generated_at        timestamptz,
  cost_usd_micros     bigint CHECK (cost_usd_micros >= 0),
  media_uri           text CHECK (media_uri <> ''),
  media_sha256        text CHECK (media_sha256 ~ '^[0-9a-f]{64}$'),
  media_bytes         bigint CHECK (media_bytes >= 1),
  media_type          text CHECK (media_type IN ('image/png', 'image/jpeg', 'image/webp', 'image/gif')),
  media_width         integer CHECK (media_width >= 1),
  media_height        integer CHECK (media_height >= 1),
  provider_meta       jsonb,
  -- A porta dos ativos (o motor do scheduler, depois do sim do dono).
  decided_at          timestamptz,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  -- Um ativo que existe tem tudo o que o descreve: arquivo, hash, tamanho, tipo, medidas, custo e instante.
  CONSTRAINT page_assets_media_present CHECK (
    status NOT IN ('generated', 'approved', 'rejected')
    OR (media_uri IS NOT NULL AND media_sha256 IS NOT NULL AND media_bytes IS NOT NULL AND media_type IS NOT NULL
        AND media_width IS NOT NULL AND media_height IS NOT NULL AND cost_usd_micros IS NOT NULL AND generated_at IS NOT NULL)
  ),
  CONSTRAINT page_assets_failed_has_reason CHECK (status <> 'failed' OR (failure_code IS NOT NULL AND failure_message IS NOT NULL)),
  CONSTRAINT page_assets_denied_has_reason CHECK (status NOT IN ('denied', 'cancelled') OR failure_message IS NOT NULL),
  CONSTRAINT page_assets_requested_has_proposal CHECK (status IN ('planned', 'failed', 'cancelled') OR proposal_id IS NOT NULL),
  CONSTRAINT page_assets_decided_shape CHECK ((decided_at IS NOT NULL) = (status IN ('approved', 'rejected')))
);

CREATE UNIQUE INDEX page_assets_slot_uidx ON page_assets (run_id, slot) WHERE run_id IS NOT NULL;
CREATE INDEX page_assets_product_idx ON page_assets (product_id, created_at DESC, id DESC);
CREATE INDEX page_assets_open_idx ON page_assets (status, updated_at) WHERE status IN ('requested', 'generating');

-- As arestas do estado e quem as cumpre. `PAGE_ASSET_TRANSITIONS` em `@homefy/contracts` é a mesma tabela; um teste percorre todos os pares.
CREATE FUNCTION page_asset_transition_ok(p_from text, p_to text, p_by text) RETURNS boolean
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT CASE
    WHEN p_from = 'planned'    AND p_to IN ('requested', 'failed', 'cancelled') THEN p_by = 'scheduler'
    WHEN p_from = 'requested'  AND p_to IN ('generating', 'failed')             THEN p_by = 'executor'
    WHEN p_from = 'requested'  AND p_to IN ('denied', 'cancelled')              THEN p_by = 'scheduler'
    WHEN p_from = 'generating' AND p_to IN ('generated', 'failed')              THEN p_by = 'executor'
    WHEN p_from = 'generated'  AND p_to IN ('approved', 'rejected')             THEN p_by = 'scheduler'
    WHEN p_from IN ('generated', 'approved') AND p_to = 'cancelled'             THEN p_by = 'scheduler'
    ELSE false
  END
$$;

-- Só o motor do scheduler cria linhas, e todo ativo nasce `planned`, sem proposta, sem custo e sem arquivo.
CREATE FUNCTION page_assets_insert_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF session_user IN ('executor_rw', 'api_rw', 'agents_rw') THEN
    RAISE EXCEPTION 'PAGE_ASSET_FORBIDDEN_WRITER: só o motor dos ativos (scheduler) cria ativos' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW.status <> 'planned' OR NEW.proposal_id IS NOT NULL OR NEW.media_uri IS NOT NULL OR NEW.cost_usd_micros IS NOT NULL
     OR NEW.submit_started_at IS NOT NULL OR NEW.decided_at IS NOT NULL THEN
    RAISE EXCEPTION 'PAGE_ASSET_BAD_INITIAL_STATE: um ativo nasce planned, sem proposta, sem arquivo e sem custo' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER page_assets_insert_guard BEFORE INSERT ON page_assets
  FOR EACH ROW EXECUTE FUNCTION page_assets_insert_guard();

CREATE FUNCTION page_assets_guard() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  actor text := CASE session_user
    WHEN 'scheduler_rw' THEN 'scheduler'
    WHEN 'executor_rw' THEN 'executor'
    ELSE NULL
  END;
BEGIN
  IF (NEW.id, NEW.product_id, NEW.run_id, NEW.copy_artifact_id, NEW.slot, NEW.kind, NEW.section, NEW.purpose, NEW.width, NEW.height, NEW.alt,
      NEW.variant, NEW.fact_ids, NEW.reference_url, NEW.reference_role, NEW.text_on_image, NEW.provenance, NEW.angle, NEW.provider,
      NEW.estimate_usd_micros, NEW.client_ref, NEW.created_at)
     IS DISTINCT FROM
     (OLD.id, OLD.product_id, OLD.run_id, OLD.copy_artifact_id, OLD.slot, OLD.kind, OLD.section, OLD.purpose, OLD.width, OLD.height, OLD.alt,
      OLD.variant, OLD.fact_ids, OLD.reference_url, OLD.reference_role, OLD.text_on_image, OLD.provenance, OLD.angle, OLD.provider,
      OLD.estimate_usd_micros, OLD.client_ref, OLD.created_at) THEN
    RAISE EXCEPTION 'PAGE_ASSET_IMMUTABLE: o roteiro, a referência e o provedor de um ativo não mudam' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF OLD.proposal_id IS NOT NULL AND NEW.proposal_id IS DISTINCT FROM OLD.proposal_id THEN
    RAISE EXCEPTION 'PAGE_ASSET_IMMUTABLE: a proposta de um ativo não muda' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  -- O arquivo e o custo são gravados uma vez só (INV-006: nada é trocado nem apagado).
  IF OLD.media_sha256 IS NOT NULL
     AND (NEW.media_uri, NEW.media_sha256, NEW.media_bytes, NEW.media_type, NEW.media_width, NEW.media_height, NEW.cost_usd_micros, NEW.generated_at)
         IS DISTINCT FROM
         (OLD.media_uri, OLD.media_sha256, OLD.media_bytes, OLD.media_type, OLD.media_width, OLD.media_height, OLD.cost_usd_micros, OLD.generated_at) THEN
    RAISE EXCEPTION 'PAGE_ASSET_MEDIA_IMMUTABLE: o arquivo e o custo de um ativo são gravados uma vez só' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF OLD.submit_started_at IS NOT NULL AND NEW.submit_started_at IS DISTINCT FROM OLD.submit_started_at THEN
    RAISE EXCEPTION 'PAGE_ASSET_IMMUTABLE: o instante do envio ao provedor não muda' USING ERRCODE = 'integrity_constraint_violation';
  END IF;

  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF actor IS NULL THEN
      IF NOT (page_asset_transition_ok(OLD.status, NEW.status, 'scheduler') OR page_asset_transition_ok(OLD.status, NEW.status, 'executor')) THEN
        RAISE EXCEPTION 'PAGE_ASSET_BAD_TRANSITION: % -> %', OLD.status, NEW.status USING ERRCODE = 'integrity_constraint_violation';
      END IF;
    ELSIF NOT page_asset_transition_ok(OLD.status, NEW.status, actor) THEN
      RAISE EXCEPTION 'PAGE_ASSET_BAD_TRANSITION: % -> % (por %)', OLD.status, NEW.status, actor USING ERRCODE = 'integrity_constraint_violation';
    END IF;
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END
$$;

CREATE TRIGGER page_assets_guard BEFORE UPDATE ON page_assets
  FOR EACH ROW EXECUTE FUNCTION page_assets_guard();

-- Nada se apaga (INV-006).
CREATE TRIGGER page_assets_no_delete BEFORE DELETE ON page_assets
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
CREATE TRIGGER page_assets_no_truncate BEFORE TRUNCATE ON page_assets
  FOR EACH STATEMENT EXECUTE FUNCTION forbid_mutation();
