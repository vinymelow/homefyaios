-- Falha de propósito se já existe um rascunho no Klaviyo registrado ou uma campanha: nada se apaga (INV-006, INV-009).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM retention_klaviyo_drafts) OR EXISTS (SELECT 1 FROM retention_drafts WHERE flow = 'campaign') THEN
    RAISE EXCEPTION 'há rascunhos no Klaviyo ou campanhas registrados: a reversão de 0047 apagaria histórico';
  END IF;
END
$$;
DELETE FROM event_types WHERE type = 'retention.klaviyo.drafted' AND added_in = '0047';
DROP TRIGGER IF EXISTS retention_klaviyo_drafts_no_truncate ON retention_klaviyo_drafts;
DROP TRIGGER IF EXISTS retention_klaviyo_drafts_append_only ON retention_klaviyo_drafts;
DROP TABLE IF EXISTS retention_klaviyo_drafts;
ALTER TABLE retention_drafts DROP CONSTRAINT IF EXISTS retention_drafts_brief_campaign;
ALTER TABLE retention_drafts DROP COLUMN IF EXISTS brief;
ALTER TABLE retention_drafts DROP CONSTRAINT retention_drafts_flow_check;
ALTER TABLE retention_drafts ADD CONSTRAINT retention_drafts_flow_check
  CHECK (flow IN ('welcome_early_access', 'abandoned_checkout', 'post_purchase_review', 'winback'));
