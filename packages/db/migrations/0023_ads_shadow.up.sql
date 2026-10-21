-- 0023 · Anúncios em modo sombra (M6; ADR-047 pontos 3, 4, 5, 7 e 8; T-604). Quatro tabelas:
--
--  · `ad_accounts`: a conta de anúncios (plataforma, id externo, moeda, fuso) e se ela é ingerida. Conta fora do dólar só é ingerida
--    depois de o dono registrar a taxa (ADR-047 ponto 5); a coluna `ingestible` guarda o que a última sincronização concluiu.
--  · `ad_entities`: campanha, conjunto e anúncio, espelho do que a plataforma tem. Quem CRIA é o X2 (executor), e ele só cria PAUSADO
--    (INV-006, imposto aqui por gatilho); quem ESPELHA o que a plataforma já tem é o scheduler (ingestão), que pode ver `active`.
--  · `metrics_daily`: uma entidade num dia. SÓ-ACRÉSCIMO: uma recoleta com números diferentes entra como a próxima `revision`; igual não
--    entra. A chave do desenho (plataforma + entidade + data) vira (entidade, instante do início do dia, revisão): a plataforma vem da
--    entidade e o dia é um instante UTC, porque o esquema não tem `date` (INV-010). `day_label` é a data no fuso da conta.
--  · `ad_shadow_proposals`: o que o E1 TERIA feito (ADR-047 ponto 1). Nada aqui executa. A API só responde (concordo, não concordo,
--    adiar), e a resposta `agree` ou `disagree` é definitiva.
-- Dinheiro em centavos de USD inteiros (INV-010); nada se apaga (INV-006).

CREATE TABLE ad_accounts (
  id              uuid PRIMARY KEY,
  platform        text NOT NULL CHECK (platform IN ('meta', 'tiktok', 'google')),
  external_id     text NOT NULL CHECK (external_id <> ''),
  name            text NOT NULL CHECK (name <> ''),
  currency        text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  time_zone       text NOT NULL CHECK (time_zone <> ''),
  state           text NOT NULL CHECK (state IN ('active', 'disabled', 'unknown')),
  spend_cap_cents bigint CHECK (spend_cap_cents >= 0),
  ingestible      boolean NOT NULL,
  last_synced_at  timestamptz,
  last_metrics_at timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (platform, external_id)
);

CREATE FUNCTION ad_accounts_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.id, NEW.platform, NEW.external_id, NEW.created_at) IS DISTINCT FROM (OLD.id, OLD.platform, OLD.external_id, OLD.created_at) THEN
    RAISE EXCEPTION 'AD_ACCOUNT_IMMUTABLE: plataforma e id externo de uma conta não mudam' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END
$$;
CREATE TRIGGER ad_accounts_guard BEFORE UPDATE ON ad_accounts FOR EACH ROW EXECUTE FUNCTION ad_accounts_guard();
CREATE TRIGGER ad_accounts_no_delete BEFORE DELETE ON ad_accounts FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
CREATE TRIGGER ad_accounts_no_truncate BEFORE TRUNCATE ON ad_accounts FOR EACH STATEMENT EXECUTE FUNCTION forbid_mutation();

CREATE TABLE ad_entities (
  id                 uuid PRIMARY KEY,
  account_id         uuid NOT NULL REFERENCES ad_accounts (id),
  platform           text NOT NULL CHECK (platform IN ('meta', 'tiktok', 'google')),
  level              text NOT NULL CHECK (level IN ('campaign', 'adset', 'ad')),
  external_id        text NOT NULL CHECK (external_id <> ''),
  parent_id          uuid REFERENCES ad_entities (id),
  product_id         uuid REFERENCES products (id),
  creative_id        uuid REFERENCES creatives (id),
  -- A proposta `ads.create_paused` que originou o rascunho; nula para o que já existia na plataforma.
  proposal_id        uuid REFERENCES proposals (id),
  name               text NOT NULL CHECK (name <> ''),
  status             text NOT NULL CHECK (status IN ('paused', 'active', 'archived', 'unknown')),
  daily_budget_cents bigint CHECK (daily_budget_cents >= 0),
  -- O estado do E1 (`E1_STATES`) e desde quando; só o scheduler escreve. Nulo até a primeira avaliação.
  e1_state           text CHECK (e1_state IN ('TEST', 'LEARN', 'SCALE_CANDIDATE', 'SCALE', 'FATIGUE', 'KILL', 'PAUSED_STOCK')),
  e1_state_at        timestamptz,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (platform, external_id),
  CONSTRAINT ad_entities_parent_shape CHECK ((level = 'campaign') = (parent_id IS NULL)),
  CONSTRAINT ad_entities_budget_shape CHECK (level <> 'ad' OR daily_budget_cents IS NULL),
  CONSTRAINT ad_entities_state_shape CHECK ((e1_state IS NULL) = (e1_state_at IS NULL))
);
CREATE INDEX ad_entities_product_idx ON ad_entities (product_id) WHERE product_id IS NOT NULL;
CREATE INDEX ad_entities_account_idx ON ad_entities (account_id, level);

-- INV-006: o que o EXECUTOR cria nasce pausado. O scheduler espelha o que já existe na plataforma e pode ver `active`.
CREATE FUNCTION ad_entities_insert_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF session_user IN ('api_rw', 'agents_rw') THEN
    RAISE EXCEPTION 'AD_ENTITY_FORBIDDEN_WRITER: só o X2 (executor) e a ingestão (scheduler) escrevem entidades' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF session_user = 'executor_rw' AND NEW.status <> 'paused' THEN
    RAISE EXCEPTION 'AD_ENTITY_MUST_START_PAUSED: toda entidade criada pelo X2 nasce pausada' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF session_user = 'executor_rw' AND NEW.e1_state IS NOT NULL THEN
    RAISE EXCEPTION 'AD_ENTITY_FORBIDDEN_WRITER: o estado do E1 é do scheduler' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER ad_entities_insert_guard BEFORE INSERT ON ad_entities FOR EACH ROW EXECUTE FUNCTION ad_entities_insert_guard();

CREATE FUNCTION ad_entities_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.id, NEW.account_id, NEW.platform, NEW.level, NEW.external_id, NEW.parent_id, NEW.proposal_id, NEW.created_at)
     IS DISTINCT FROM
     (OLD.id, OLD.account_id, OLD.platform, OLD.level, OLD.external_id, OLD.parent_id, OLD.proposal_id, OLD.created_at) THEN
    RAISE EXCEPTION 'AD_ENTITY_IMMUTABLE: conta, nível, id externo, pai e proposta de uma entidade não mudam' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END
$$;
CREATE TRIGGER ad_entities_guard BEFORE UPDATE ON ad_entities FOR EACH ROW EXECUTE FUNCTION ad_entities_guard();
CREATE TRIGGER ad_entities_no_delete BEFORE DELETE ON ad_entities FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
CREATE TRIGGER ad_entities_no_truncate BEFORE TRUNCATE ON ad_entities FOR EACH STATEMENT EXECUTE FUNCTION forbid_mutation();

CREATE TABLE metrics_daily (
  entity_id       uuid NOT NULL REFERENCES ad_entities (id),
  -- O início do dia no fuso da conta, como instante UTC (o esquema não tem `date`, INV-010); `day_label` é a data de calendário.
  day_start       timestamptz NOT NULL,
  day_label       text NOT NULL CHECK (day_label ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'),
  revision        integer NOT NULL CHECK (revision >= 1),
  -- O dia já tinha terminado, no fuso da conta, quando esta coleta o leu.
  day_closed      boolean NOT NULL,
  spend_cents     bigint NOT NULL CHECK (spend_cents >= 0),
  impressions     bigint NOT NULL CHECK (impressions >= 0),
  clicks          bigint NOT NULL CHECK (clicks >= 0),
  add_to_carts    bigint NOT NULL CHECK (add_to_carts >= 0),
  checkouts       bigint NOT NULL CHECK (checkouts >= 0),
  purchases       bigint NOT NULL CHECK (purchases >= 0),
  revenue_cents   bigint NOT NULL CHECK (revenue_cents >= 0),
  -- Frequência × 1000 (1,42 = 1420).
  frequency_milli integer NOT NULL CHECK (frequency_milli >= 0),
  collected_at    timestamptz NOT NULL,
  PRIMARY KEY (entity_id, day_start, revision)
);
CREATE INDEX metrics_daily_day_idx ON metrics_daily (day_start, entity_id);

-- A revisão é a seguinte à última daquela entidade naquele dia, e uma linha que repete os números E o estado `day_closed` da última não entra:
-- a mesma coleta duas vezes não duplica (T-606), e o dia que fecha sem mudar de número ainda ganha a revisão que o marca como fechado.
CREATE FUNCTION metrics_daily_insert_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  last metrics_daily%ROWTYPE;
BEGIN
  SELECT * INTO last FROM metrics_daily WHERE entity_id = NEW.entity_id AND day_start = NEW.day_start ORDER BY revision DESC LIMIT 1;
  IF NOT FOUND THEN
    IF NEW.revision <> 1 THEN
      RAISE EXCEPTION 'METRICS_BAD_REVISION: a primeira revisão de um dia é 1' USING ERRCODE = 'integrity_constraint_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.revision <> last.revision + 1 THEN
    RAISE EXCEPTION 'METRICS_BAD_REVISION: esperava a revisão %', last.revision + 1 USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF (NEW.spend_cents, NEW.impressions, NEW.clicks, NEW.add_to_carts, NEW.checkouts, NEW.purchases, NEW.revenue_cents, NEW.frequency_milli, NEW.day_closed)
     IS NOT DISTINCT FROM
     (last.spend_cents, last.impressions, last.clicks, last.add_to_carts, last.checkouts, last.purchases, last.revenue_cents, last.frequency_milli, last.day_closed) THEN
    RAISE EXCEPTION 'METRICS_UNCHANGED: a revisão repete os números e o estado da anterior' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER metrics_daily_insert_guard BEFORE INSERT ON metrics_daily FOR EACH ROW EXECUTE FUNCTION metrics_daily_insert_guard();
CREATE TRIGGER metrics_daily_append_only BEFORE UPDATE OR DELETE ON metrics_daily FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
CREATE TRIGGER metrics_daily_no_truncate BEFORE TRUNCATE ON metrics_daily FOR EACH STATEMENT EXECUTE FUNCTION forbid_mutation();

CREATE TABLE ad_shadow_proposals (
  id          uuid PRIMARY KEY,
  rule        text NOT NULL CHECK (rule IN
                ('kill.no_purchase', 'kill.cpa_over', 'learn.min_purchases', 'scale.step', 'scale.blocked_divergence', 'fatigue.ctr_drop', 'stock.paused')),
  action      text NOT NULL CHECK (action IN ('pause', 'scale_up', 'scale_hold', 'request_creative', 'promote', 'check_tracking')),
  entity_id   uuid NOT NULL REFERENCES ad_entities (id),
  product_id  uuid REFERENCES products (id),
  from_state  text NOT NULL CHECK (from_state IN ('TEST', 'LEARN', 'SCALE_CANDIDATE', 'SCALE', 'FATIGUE', 'KILL', 'PAUSED_STOCK')),
  to_state    text NOT NULL CHECK (to_state IN ('TEST', 'LEARN', 'SCALE_CANDIDATE', 'SCALE', 'FATIGUE', 'KILL', 'PAUSED_STOCK')),
  facts       jsonb NOT NULL CHECK (jsonb_typeof(facts) = 'object'),
  summary     text NOT NULL CHECK (summary <> '' AND char_length(summary) <= 300),
  -- Idempotência: a mesma regra sobre a mesma entidade na mesma janela (o dia avaliado) não dispara duas vezes.
  window_key  text NOT NULL CHECK (window_key <> ''),
  fired_at    timestamptz NOT NULL DEFAULT now(),
  answer      text CHECK (answer IN ('agree', 'disagree', 'defer')),
  answered_at timestamptz,
  UNIQUE (rule, entity_id, window_key),
  CONSTRAINT ad_shadow_answer_shape CHECK ((answer IS NULL) = (answered_at IS NULL))
);
CREATE INDEX ad_shadow_open_idx ON ad_shadow_proposals (fired_at DESC, id DESC) WHERE answer IS NULL OR answer = 'defer';
CREATE INDEX ad_shadow_entity_idx ON ad_shadow_proposals (entity_id, fired_at DESC);

CREATE FUNCTION ad_shadow_insert_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF session_user IN ('executor_rw', 'api_rw', 'agents_rw') THEN
    RAISE EXCEPTION 'AD_SHADOW_FORBIDDEN_WRITER: só o E1 (scheduler) registra o que teria feito' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW.answer IS NOT NULL THEN
    RAISE EXCEPTION 'AD_SHADOW_BAD_INITIAL_STATE: um registro de sombra nasce sem resposta' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER ad_shadow_insert_guard BEFORE INSERT ON ad_shadow_proposals FOR EACH ROW EXECUTE FUNCTION ad_shadow_insert_guard();

-- O que o E1 viu não muda; só a resposta do dono entra. `agree` e `disagree` são definitivas; `defer` ainda pode virar uma delas.
CREATE FUNCTION ad_shadow_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.id, NEW.rule, NEW.action, NEW.entity_id, NEW.product_id, NEW.from_state, NEW.to_state, NEW.facts, NEW.summary, NEW.window_key, NEW.fired_at)
     IS DISTINCT FROM
     (OLD.id, OLD.rule, OLD.action, OLD.entity_id, OLD.product_id, OLD.from_state, OLD.to_state, OLD.facts, OLD.summary, OLD.window_key, OLD.fired_at) THEN
    RAISE EXCEPTION 'AD_SHADOW_IMMUTABLE: o que o E1 viu e propôs não muda' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF OLD.answer IN ('agree', 'disagree') AND (NEW.answer IS DISTINCT FROM OLD.answer OR NEW.answered_at IS DISTINCT FROM OLD.answered_at) THEN
    RAISE EXCEPTION 'AD_SHADOW_ANSWER_FINAL: concordo e não concordo são definitivas' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER ad_shadow_guard BEFORE UPDATE ON ad_shadow_proposals FOR EACH ROW EXECUTE FUNCTION ad_shadow_guard();
CREATE TRIGGER ad_shadow_no_delete BEFORE DELETE ON ad_shadow_proposals FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
CREATE TRIGGER ad_shadow_no_truncate BEFORE TRUNCATE ON ad_shadow_proposals FOR EACH STATEMENT EXECUTE FUNCTION forbid_mutation();
