-- 0021 · Os eventos dos ativos da página (M5b; ADR-046 ponto 9). Só entram no catálogo do Ledger; as tabelas vêm da 0020.
INSERT INTO event_types (type, added_in) VALUES
  ('page.asset.planned', '0021'),
  ('page.asset.generated', '0021'),
  ('page.asset.failed', '0021'),
  ('page.assets.approved', '0021');
