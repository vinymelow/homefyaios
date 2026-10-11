-- 0012 · O executor X1 (M3; ADR-036; IMPLEMENTATION.md §5.4, §10.1).
-- O que o banco passa a impor para quem escreve na loja:
--  · o snapshot que antecede uma escrita (`pre_write`) só o executor grava, e o executor só grava esse; o sincronizador grava
--    `initial` e `nightly` e nunca `pre_write`. Cada tipo de snapshot tem um dono: uma reversão confia no que o executor
--    guardou, não no retrato da noite;
--  · índices para o que o executor e a API perguntam: as ações de um produto (a última bem-sucedida é a única que se reverte,
--    G-65), as ações paradas em `started` (a varredura retoma) e as propostas liberadas que ainda esperam execução.
-- Nenhum tipo de evento novo: `action.*` e `page.published` existem no catálogo desde o M0.

CREATE FUNCTION shopify_snapshots_insert_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF session_user = 'executor_rw' AND NEW.reason <> 'pre_write' THEN
    RAISE EXCEPTION 'SNAPSHOT_BAD_REASON: o executor só grava o estado anterior a uma escrita (pre_write), não %', NEW.reason
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF session_user = 'scheduler_rw' AND NEW.reason = 'pre_write' THEN
    RAISE EXCEPTION 'SNAPSHOT_BAD_REASON: o sincronizador grava initial e nightly; pre_write é do executor'
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER shopify_snapshots_insert_guard
  BEFORE INSERT ON shopify_snapshots
  FOR EACH ROW EXECUTE FUNCTION shopify_snapshots_insert_guard();

-- As ações de um produto: o alvo da proposta carrega o `productId` (publicar e reverter, G-65).
CREATE INDEX proposals_target_product_idx ON proposals ((target ->> 'productId'));

-- A varredura do executor: ações que ficaram `started` (retomar) e propostas liberadas sem ação (reenfileirar).
CREATE INDEX actions_started_idx ON actions (started_at) WHERE status = 'started';
CREATE INDEX proposals_released_idx ON proposals (status, expires_at) WHERE status IN ('allowed', 'approved', 'executing');
