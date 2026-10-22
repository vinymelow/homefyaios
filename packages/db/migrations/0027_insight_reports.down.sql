-- Falha de propósito se já existe um relatório: nada se apaga (INV-006, INV-009) e o histórico da retro não some por reversão.
DELETE FROM event_types WHERE type = 'insight.report.created' AND added_in = '0027';
DROP TRIGGER IF EXISTS insight_reports_no_truncate ON insight_reports;
DROP TRIGGER IF EXISTS insight_reports_append_only ON insight_reports;
DROP TABLE IF EXISTS insight_reports;
