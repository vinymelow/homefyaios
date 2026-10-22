-- 0027 · Os relatórios do A8, Analista de Insights (M7; AGENTS-MANUAL §13; ROADMAP T-710; RECONCILIATION G-176). A retro semanal é da LOJA, e
-- artefato é de um produto (`artifacts.product_id NOT NULL`), então o relatório mora numa tabela própria. Só-acréscimo (INV-009): um
-- relatório gravado não se edita nem se apaga; uma correção é outro relatório. Um por tipo e por janela (a semana), para repetir a
-- tarefa da semana não duplicar nada.

CREATE TABLE insight_reports (
  id               uuid PRIMARY KEY,
  kind             text NOT NULL CHECK (kind IN ('weekly_retro', 'diagnosis', 'audit')),
  -- Identifica a janela (semana ISO da loja, `2026-W43`; diagnóstico e auditoria usam a data do pedido): repetir não duplica.
  window_key       text NOT NULL CHECK (window_key <> '' AND char_length(window_key) <= 40),
  -- Instantes UTC (INV-010: nada de `date` solto): o começo do primeiro dia e o fim do último dia do período, no fuso da loja.
  period_from      timestamptz NOT NULL,
  period_to        timestamptz NOT NULL,
  headline         text NOT NULL CHECK (headline <> '' AND char_length(headline) <= 600),
  -- A margem de contribuição da semana (centavos de USD, INV-010), duplicada do conteúdo só para listar e ordenar sem abrir o JSON.
  contribution_cents bigint NOT NULL,
  content          jsonb NOT NULL CHECK (jsonb_typeof(content) = 'object'),
  content_hash     text NOT NULL,
  produced_by_task uuid REFERENCES agent_tasks (id),
  created_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (kind, window_key),
  CHECK (period_to >= period_from)
);
CREATE INDEX insight_reports_recent_idx ON insight_reports (kind, period_to DESC);

CREATE TRIGGER insight_reports_append_only BEFORE UPDATE OR DELETE ON insight_reports FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
CREATE TRIGGER insight_reports_no_truncate BEFORE TRUNCATE ON insight_reports FOR EACH STATEMENT EXECUTE FUNCTION forbid_mutation();

INSERT INTO event_types (type, added_in) VALUES ('insight.report.created', '0027');
