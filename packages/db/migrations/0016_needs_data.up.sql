-- M5a (ADR-044, T-519): o estágio NEEDS_DATA, entre RESEARCH e STRATEGY.
-- Um produto em NEEDS_DATA está na triagem, à espera de um dado que falta (o custo que só o dono dá, ou algo que a fonte não
-- trouxe). Ele não entra na fila de criação de página nem de anúncios (INV-011). A ordem do enum segue a dos contratos
-- (packages/contracts/src/primitives.ts PRODUCT_STAGES); catalog.test.ts confere que batem, na mesma ordem.
--
-- ALTER TYPE ... ADD VALUE roda dentro da transação do runner (Postgres 17); o valor novo só é usado depois do COMMIT, e esta
-- migração não o usa. AFTER 'RESEARCH' posiciona o enumsortorder entre RESEARCH e STRATEGY.
ALTER TYPE product_stage ADD VALUE IF NOT EXISTS 'NEEDS_DATA' AFTER 'RESEARCH';
