-- 0025 · O pedido do plano de teste de anúncios é um evento do Ledger, `ads.plan.requested` (M6; ADR-047 ponto 9; T-608). O dono pede no
-- Jarvis; o orquestrador abre `PLB-ADS-001`. Só entra no catálogo.
INSERT INTO event_types (type, added_in) VALUES ('ads.plan.requested', '0025');
