-- 0014 · O dono define um teto (M4; ADR-040, RECONCILIATION G-88 e G-94; IMPLEMENTATION.md §6.3 e §11.2).
-- `limit.changed` entra no catálogo do Ledger: definir ou mudar um teto (o da voz, `voice.daily_minutes_cap`, por ora) é uma
-- decisão do dono sobre dinheiro e fica registrada com o valor de antes e o de depois (INV-009). A tabela `limits` continua
-- vazia de fábrica (INV-011, P-08): nenhum teto nasce com valor inventado.

INSERT INTO event_types (type, added_in) VALUES
  ('limit.changed', '0014');
