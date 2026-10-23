-- 0028 · Os rascunhos de e-mail do A9, Redator de Retenção (M7; AGENTS-MANUAL §14; ROADMAP T-721; RECONCILIATION G-179). Cada tarefa do A9 escreve UM
-- fluxo do Klaviyo (todos os e-mails dele). É da LOJA (sem produto, sem artefato), como `insight_reports` (G-176). Só-acréscimo (INV-009): um
-- rascunho gravado não se edita nem se apaga; pedir de novo gera a versão seguinte do mesmo fluxo. Nada é enviado: o dono cola no Klaviyo
-- (modo manual) e marca que colou, num registro à parte, também só-acréscimo.

CREATE TABLE retention_drafts (
  id               uuid PRIMARY KEY,
  flow             text NOT NULL CHECK (flow IN ('welcome_early_access', 'abandoned_checkout', 'post_purchase_review', 'winback')),
  -- 1, 2, 3… por fluxo: a versão mais recente é a que a tela mostra.
  version          integer NOT NULL CHECK (version >= 1),
  -- O pedido do dono que originou o rascunho: o mesmo pedido nunca escreve duas versões.
  request_id       uuid NOT NULL UNIQUE,
  flow_name        text NOT NULL CHECK (flow_name <> '' AND char_length(flow_name) <= 160),
  -- A oferta de `offers/active.yaml` que o rascunho usa; `NULL` = nenhuma (sem oferta ativa não há desconto nem urgência).
  offer_id         text CHECK (offer_id IS NULL OR (offer_id <> '' AND char_length(offer_id) <= 80)),
  content          jsonb NOT NULL CHECK (jsonb_typeof(content) = 'object'),
  content_hash     text NOT NULL,
  produced_by_task uuid REFERENCES agent_tasks (id),
  created_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (flow, version)
);
CREATE INDEX retention_drafts_recent_idx ON retention_drafts (flow, version DESC);

CREATE TRIGGER retention_drafts_append_only BEFORE UPDATE OR DELETE ON retention_drafts FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
CREATE TRIGGER retention_drafts_no_truncate BEFORE TRUNCATE ON retention_drafts FOR EACH STATEMENT EXECUTE FUNCTION forbid_mutation();

-- "Colei no Klaviyo": o registro do que o DONO fez fora do Alfred. Um por rascunho; marcar de novo devolve o primeiro.
CREATE TABLE retention_draft_pastes (
  id        uuid PRIMARY KEY,
  draft_id  uuid NOT NULL UNIQUE REFERENCES retention_drafts (id),
  pasted_at timestamptz NOT NULL DEFAULT now()
);

CREATE TRIGGER retention_draft_pastes_append_only BEFORE UPDATE OR DELETE ON retention_draft_pastes FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
CREATE TRIGGER retention_draft_pastes_no_truncate BEFORE TRUNCATE ON retention_draft_pastes FOR EACH STATEMENT EXECUTE FUNCTION forbid_mutation();

INSERT INTO event_types (type, added_in) VALUES ('retention.draft.created', '0028'), ('retention.draft.pasted', '0028');
