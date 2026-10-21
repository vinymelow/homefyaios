-- 0024 · O plano de teste de anúncios (A7) é um artefato de tipo próprio, `ad_plan` (M6; ADR-047 ponto 9; T-608). Só amplia a lista de tipos.
ALTER TABLE artifacts DROP CONSTRAINT artifacts_kind_check;
ALTER TABLE artifacts ADD CONSTRAINT artifacts_kind_check
  CHECK (kind IN ('intel_brief', 'evidence_pack', 'strategy', 'copy', 'html', 'creative_brief', 'ad_plan'));
