-- Volta a lista de tipos. Falha de propósito se já existe um `ad_plan`: nada se apaga (INV-006) e um plano gravado não some por reversão.
ALTER TABLE artifacts DROP CONSTRAINT artifacts_kind_check;
ALTER TABLE artifacts ADD CONSTRAINT artifacts_kind_check
  CHECK (kind IN ('intel_brief', 'evidence_pack', 'strategy', 'copy', 'html', 'creative_brief'));
