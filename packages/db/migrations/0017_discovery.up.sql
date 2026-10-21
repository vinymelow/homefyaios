-- 0017 · Descoberta de produtos (M5a; ADR-044 §9; D-25, Q-19; IMPLEMENTATION.md §6.3; RECONCILIATION G-155 a G-157).
-- O lote semanal (domingo) procura winners no WinningHunter e traz ~10 candidatos recomendados, cada um com o DOSSIÊ
-- (api/discovery.ts, D-25): o anúncio que levou até ele, a oferta, o preço e a página do concorrente. O que o banco passa a impor:
--  · `discovery_batches` é um lote: nasce `open`, fecha `closed` (ou `failed`); a identidade (fonte, gatilho, alvo, correlação) é
--    imutável, e um lote terminado não reabre. Só o processo dos agentes (`agents_rw`) escreve — a credencial de leitura do WH só
--    existe lá (G-154); o scheduler (domingo) e a API (lote manual) só DISPARAM, via fila. Nada se apaga (INV-006);
--  · `discovery_candidates` é um candidato com o dossiê: só-acréscimo e imutável (um retrato do que a busca achou naquele instante);
--    `evidence` é DADO NÃO CONFIÁVEL já saneado pela borda (INV-004). O custo que só o dono dá não está aqui — um candidato
--    `recommended` tem nota; `needs_data` pode não ter (parou antes de pontuar);
--  · três tipos de evento entram no catálogo do Ledger (assunto `discovery_batch`, ator `agent:A1` — o A1 em modo de descoberta).
-- Dinheiro é inteiro em centavos (INV-010): `evidence.offer.priceCents` vive no JSON do dossiê, validado pelo zod na escrita.

INSERT INTO event_types (type, added_in) VALUES
  ('discovery.batch.opened', '0017'),
  ('discovery.candidate.found', '0017'),
  ('discovery.batch.closed', '0017');

-- --- discovery_batches -----------------------------------------------------------------------------------------------
CREATE TABLE discovery_batches (
  id             uuid PRIMARY KEY,
  source         text NOT NULL CHECK (source = 'winninghunter'),
  trigger_kind   text NOT NULL CHECK (trigger_kind IN ('weekly', 'manual')),
  status         text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed', 'failed')),
  opened_at      timestamptz NOT NULL DEFAULT now(),
  closed_at      timestamptz,
  -- Quantos produtos o lote mira (o alvo semanal é 10; o teto vem de knowledge/ops/limits.yaml research.*).
  target         integer NOT NULL CHECK (target BETWEEN 1 AND 100),
  -- Quantos a busca achou (após a deduplicação) e quantos viraram recomendação. Zero enquanto aberto.
  found          integer NOT NULL DEFAULT 0 CHECK (found >= 0),
  recommended    integer NOT NULL DEFAULT 0 CHECK (recommended >= 0),
  -- "Lote menor com o motivo" (§6.5): crédito do plano acabou, cota do dia atingida, ou a fonte caiu. NULL quando completou.
  short_reason   text CHECK (short_reason <> '' AND char_length(short_reason) <= 300),
  correlation_id uuid NOT NULL,
  -- Aberto não tem fechamento; fechado/falho tem.
  CONSTRAINT discovery_batches_closed_shape CHECK ((status = 'open') = (closed_at IS NULL)),
  -- Recomendados são um subconjunto dos achados.
  CONSTRAINT discovery_batches_recommended_le_found CHECK (recommended <= found),
  -- O motivo do lote menor só aparece depois que ele fecha.
  CONSTRAINT discovery_batches_short_reason_after_open CHECK (short_reason IS NULL OR status <> 'open')
);

CREATE INDEX discovery_batches_recent_idx ON discovery_batches (opened_at DESC, id DESC);
CREATE INDEX discovery_batches_open_idx ON discovery_batches (opened_at) WHERE status = 'open';

-- A identidade de um lote não muda, e um lote terminado não reabre. (As colunas que o lote fecha — status, closed_at, found,
-- recommended, short_reason — ficam livres; a matriz de privilégios restringe quem as escreve a `agents_rw`.)
CREATE FUNCTION discovery_batches_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.id, NEW.source, NEW.trigger_kind, NEW.opened_at, NEW.target, NEW.correlation_id)
     IS DISTINCT FROM
     (OLD.id, OLD.source, OLD.trigger_kind, OLD.opened_at, OLD.target, OLD.correlation_id) THEN
    RAISE EXCEPTION 'DISCOVERY_BATCH_IMMUTABLE: a fonte, o gatilho, o alvo e a correlação de um lote não mudam'
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF OLD.status IN ('closed', 'failed') THEN
    RAISE EXCEPTION 'DISCOVERY_BATCH_TERMINAL: um lote % não reabre nem muda', OLD.status
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER discovery_batches_guard BEFORE UPDATE ON discovery_batches
  FOR EACH ROW EXECUTE FUNCTION discovery_batches_guard();

-- Nada se apaga (INV-006).
CREATE TRIGGER discovery_batches_no_delete BEFORE DELETE ON discovery_batches
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
CREATE TRIGGER discovery_batches_no_truncate BEFORE TRUNCATE ON discovery_batches
  FOR EACH STATEMENT EXECUTE FUNCTION forbid_mutation();

-- --- discovery_candidates --------------------------------------------------------------------------------------------
CREATE TABLE discovery_candidates (
  id                uuid PRIMARY KEY,
  batch_id          uuid NOT NULL REFERENCES discovery_batches (id),
  source            text NOT NULL CHECK (source = 'winninghunter'),
  -- As URLs consultadas (o anúncio e a página do concorrente). DADO NÃO CONFIÁVEL (INV-004).
  source_urls       text[] NOT NULL CHECK (array_length(source_urls, 1) BETWEEN 1 AND 20),
  retrieved_at      timestamptz NOT NULL,
  title             text NOT NULL CHECK (title <> '' AND char_length(title) <= 200),
  -- O dossiê (DiscoveryEvidence): observado, saneado e clipado pela borda. Validado pelo zod na escrita (INV-005).
  evidence          jsonb NOT NULL CHECK (jsonb_typeof(evidence) = 'object'),
  -- A nota 0-100 do A1, ou NULL se parou antes de pontuar (falta de dado).
  score             integer CHECK (score BETWEEN 0 AND 100),
  status            text NOT NULL CHECK (status IN ('recommended', 'needs_data', 'dismissed')),
  reason            text NOT NULL CHECK (reason <> '' AND char_length(reason) <= 300),
  -- O IntelBrief completo do A1, quando houve; a tela o abre sob demanda.
  brief_artifact_id uuid REFERENCES artifacts (id),
  created_at        timestamptz NOT NULL DEFAULT now(),
  -- Um candidato recomendado tem nota (o A1 decidiu TEST e pontuou).
  CONSTRAINT discovery_candidates_recommended_has_score CHECK (status <> 'recommended' OR score IS NOT NULL)
);

CREATE INDEX discovery_candidates_batch_idx ON discovery_candidates (batch_id, created_at, id);

-- Um candidato é um retrato imutável do que a busca achou: nada se edita nem se apaga (INV-006).
CREATE TRIGGER discovery_candidates_immutable
  BEFORE UPDATE OR DELETE ON discovery_candidates
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
CREATE TRIGGER discovery_candidates_no_truncate
  BEFORE TRUNCATE ON discovery_candidates
  FOR EACH STATEMENT EXECUTE FUNCTION forbid_mutation();
