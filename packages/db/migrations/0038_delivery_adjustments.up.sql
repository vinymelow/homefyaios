-- 0038 · "Aprovar ou Ajustar": o número de "certo de primeira" (M12; ADR-055 §2 e §3; ROADMAP T-1212; INV-006, INV-009).
--
-- Cada "Ajustar" (o mesmo caminho de "Reportar falha" da ADR-049) grava uma linha aqui: a entrega (a LINHA, como em `learning/deliveries.ts`),
-- o agente dono, o departamento (só apresentação, ADR-054 ponto 2), o produto quando há, a RODADA (a 1ª, 2ª… "Ajustar" da mesma linha) e a
-- queixa que a originou. Só-acréscimo (INV-009): nada se edita nem se apaga (INV-006). O System Control lê a média dos últimos 30 dias por
-- departamento e a compara com a meta (`quality.target_adjust_rounds`, padrão 0); a retro do A8 lista os agentes acima da meta.
--
-- A API (`api_rw`) grava: o "Ajustar" é um ato do DONO, pelo mesmo serviço de `POST /api/feedback`. O Instrutor e o agendador só leem.

CREATE TABLE delivery_adjustments (
  id          uuid PRIMARY KEY,
  -- A linha da entrega (o mesmo `Delivery.line`: `artifact:<produto>:<kind>`, `retention:<fluxo>`…): duas linhas iguais são a mesma entrega.
  line        text NOT NULL CHECK (line <> '' AND char_length(line) <= 200),
  -- O agente dono da entrega, ou NULL se a API não o identificou (então não há a quem ensinar).
  agent       text CHECK (agent IS NULL OR agent ~ '^(A(10|[0-9])|U(0[1-9]|[1-9][0-9]))$'),
  -- O departamento do System Control onde a entrega vive (ADR-054 ponto 2): só apresentação.
  department  text NOT NULL
    CHECK (department IN ('research', 'generate_1', 'page_builder', 'generate_2', 'ads_test', 'ads_scale', 'retention')),
  product_id  uuid REFERENCES products (id),
  -- Qual "Ajustar" desta linha (1 = o primeiro). "Certo de primeira" é 0 ajustes antes de aprovar.
  round       integer NOT NULL CHECK (round >= 1),
  feedback_id uuid NOT NULL REFERENCES owner_feedback (id),
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX delivery_adjustments_dept_idx ON delivery_adjustments (department, created_at);
CREATE INDEX delivery_adjustments_line_idx ON delivery_adjustments (line, created_at);
-- Uma queixa gera no máximo um ajuste.
CREATE UNIQUE INDEX delivery_adjustments_feedback_idx ON delivery_adjustments (feedback_id);

CREATE TRIGGER delivery_adjustments_append_only BEFORE UPDATE OR DELETE ON delivery_adjustments
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
CREATE TRIGGER delivery_adjustments_no_truncate BEFORE TRUNCATE ON delivery_adjustments
  FOR EACH STATEMENT EXECUTE FUNCTION forbid_mutation();

INSERT INTO event_types (type, added_in) VALUES ('delivery.adjusted', '0038');
