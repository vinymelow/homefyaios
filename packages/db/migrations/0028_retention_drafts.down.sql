-- Falha de propósito se já existe um rascunho ou um registro de "colei": nada se apaga (INV-006, INV-009) e o histórico não some por reversão.
DELETE FROM event_types WHERE type IN ('retention.draft.created', 'retention.draft.pasted') AND added_in = '0028';
DROP TRIGGER IF EXISTS retention_draft_pastes_no_truncate ON retention_draft_pastes;
DROP TRIGGER IF EXISTS retention_draft_pastes_append_only ON retention_draft_pastes;
DROP TABLE IF EXISTS retention_draft_pastes;
DROP TRIGGER IF EXISTS retention_drafts_no_truncate ON retention_drafts;
DROP TRIGGER IF EXISTS retention_drafts_append_only ON retention_drafts;
DROP TABLE IF EXISTS retention_drafts;
