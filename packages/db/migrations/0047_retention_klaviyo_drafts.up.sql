-- 0047 · O rascunho do A9 no Klaviyo (T-729, T-730; ADR-071; RECONCILIATION C-23, Q-34a, Q-37; INV-001, INV-003, INV-006, INV-009).
--
--  · `retention_drafts.flow` aceita `campaign`: uma campanha avulsa de UM e-mail sobre o tema que o dono pediu (`brief`, só nela);
--  · `retention_klaviyo_drafts`: o que o executor X3 criou no Klaviyo, SÓ-ACRÉSCIMO: os templates e, se campanha, a campanha em RASCUNHO.
--    Nada agenda nem envia (enviar é do dono, no Klaviyo). Um registro por rascunho; o `rollback_ref` diz o que apagar à mão, se o dono quiser
--    (nada se apaga sozinho, INV-006);
--  · o evento `retention.klaviyo.drafted`.

ALTER TABLE retention_drafts DROP CONSTRAINT retention_drafts_flow_check;
ALTER TABLE retention_drafts ADD CONSTRAINT retention_drafts_flow_check
  CHECK (flow IN ('welcome_early_access', 'abandoned_checkout', 'post_purchase_review', 'winback', 'campaign'));
ALTER TABLE retention_drafts ADD COLUMN brief text
  CHECK (brief IS NULL OR (brief <> '' AND char_length(brief) <= 500));
-- O tema é da campanha e só dela (o contrato da API impõe o mesmo).
ALTER TABLE retention_drafts ADD CONSTRAINT retention_drafts_brief_campaign
  CHECK ((flow = 'campaign') = (brief IS NOT NULL));

CREATE TABLE retention_klaviyo_drafts (
  id           uuid PRIMARY KEY,
  draft_id     uuid NOT NULL UNIQUE REFERENCES retention_drafts (id),
  proposal_id  uuid NOT NULL REFERENCES proposals (id),
  mode         text NOT NULL CHECK (mode IN ('real', 'fake')),
  template_ids text[] NOT NULL CHECK (cardinality(template_ids) BETWEEN 1 AND 6),
  campaign_id  text CHECK (campaign_id IS NULL OR (campaign_id <> '' AND char_length(campaign_id) <= 64)),
  rollback_ref text NOT NULL CHECK (rollback_ref <> '' AND char_length(rollback_ref) <= 400),
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TRIGGER retention_klaviyo_drafts_append_only BEFORE UPDATE OR DELETE ON retention_klaviyo_drafts FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
CREATE TRIGGER retention_klaviyo_drafts_no_truncate BEFORE TRUNCATE ON retention_klaviyo_drafts FOR EACH STATEMENT EXECUTE FUNCTION forbid_mutation();

INSERT INTO event_types (type, added_in) VALUES ('retention.klaviyo.drafted', '0047');
