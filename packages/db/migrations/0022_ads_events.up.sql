-- 0022 · Os eventos de anúncio do modo sombra (M6; ADR-047 ponto 11). Só entram no catálogo do Ledger; as tabelas vêm da 0023.
INSERT INTO event_types (type, added_in) VALUES
  ('ads.plan.proposed', '0022'),
  ('ads.shadow.proposed', '0022'),
  ('ads.shadow.answered', '0022'),
  ('ads.account.synced', '0022');
