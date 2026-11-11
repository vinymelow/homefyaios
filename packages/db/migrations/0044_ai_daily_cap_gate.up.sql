-- 0044 · O teto de IA do dia vale também para as tarefas dos agentes (G-208; auditoria de 10/11/2026; INV-010, INV-011).
--
-- O processo dos agentes (`agents_rw`) não lê `limits` nem `cost_ledger` (INV-001, INV-021: ele não vê tetos nem o dinheiro já gasto), e continua
-- sem ler. Esta função responde UMA pergunta: no intervalo dado (o dia do dono), o gasto do livro já chegou ao teto `ai.daily_cap_cents`?
-- Devolve uma linha (o teto e o gasto) só quando chegou; nenhuma linha quando há margem ou quando o dono ainda não definiu o teto.
CREATE FUNCTION ai_daily_cap_reached(p_from timestamptz, p_to timestamptz)
RETURNS TABLE (cap_cents bigint, spent_micros bigint)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT l.value::bigint, s.micros
    FROM limits l,
         LATERAL (SELECT COALESCE(sum(c.cost_usd_micros), 0)::bigint AS micros
                    FROM cost_ledger c WHERE c.ts >= p_from AND c.ts < p_to) s
   WHERE l.key = 'ai.daily_cap_cents'
     AND l.value >= 0
     AND s.micros >= l.value * 10000
$$;
REVOKE ALL ON FUNCTION ai_daily_cap_reached(timestamptz, timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ai_daily_cap_reached(timestamptz, timestamptz) TO agents_rw;
