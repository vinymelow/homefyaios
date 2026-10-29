/**
 * A regra teste→escala em FUNÇÃO PURA (M12; ADR-055 §5; T-1210): dado um produto em teste, a sua janela de métricas e os parâmetros do corte,
 * diz o que FARIA — `SCALE_CANDIDATE`, `PAUSE_AND_NEXT` ou `KEEP_TESTING`. Nada de relógio, banco ou rede aqui; o serviço (`test-scale.ts`) monta
 * a entrada e escreve o estágio, o cartão e os eventos. Inteiros só (INV-010): dinheiro é centavo, ROAS é milésimo.
 *
 * O padrão seguro é parar (INV-011): sem os TRÊS parâmetros (a janela, a verba e o par do corte metric+value) nenhum veredicto sai
 * (`params_missing`) e o serviço abre o cartão "Defina o corte do teste". Com os parâmetros, só decide quando a janela já passou E há dado bastante
 * — "bastante" é ao menos UM dia fechado com gasto; senão `KEEP_TESTING` com o motivo.
 */
import type { TestCutoffMetric, TestVerdict, TestVerdictReason } from '@homefy/contracts/ads';

/** O corte do dono: por CPA (centavos máximos) ou por ROAS (razão mínima em milésimos). */
export interface TestCutoff {
  metric: TestCutoffMetric;
  /** Centavos quando `cpa`; razão em milésimos quando `roas` (2000 = 2,0×). */
  value: number;
}

/** Os parâmetros da regra, todos `null` até o dono defini-los com a passkey. */
export interface TestParams {
  windowDays: number | null;
  dailyBudgetCents: number | null;
  cutoff: TestCutoff | null;
}

/** Os números medidos da janela de teste de um produto, já inteiros. */
export interface TestMeasured {
  spendCents: number;
  purchases: number;
  revenueCents: number;
  /** Dias fechados com gasto. */
  spendDays: number;
  /** Dias decorridos desde o começo do teste (do evento de estágio, não um temporizador). */
  elapsedDays: number;
}

export interface TestVerdictResult {
  /** `null` quando faltam parâmetros: nenhum veredicto, o serviço abre o cartão. */
  verdict: TestVerdict | null;
  /** O motivo de `KEEP_TESTING`/`params_missing`, ou `null` num veredicto decidido. */
  reason: TestVerdictReason | null;
  /** CPA em centavos (`null` sem compra) e ROAS em milésimos (`null` sem gasto), para o cartão e o evento. */
  cpaCents: number | null;
  roasMilli: number | null;
}

/** `⌈a ÷ b⌉` em inteiros. */
const ceilDiv = (a: number, b: number): number => Math.floor((a + b - 1) / b);

/** CPA em centavos (gasto ÷ compras, para cima); `null` sem compra. */
export const cpaOf = (spendCents: number, purchases: number): number | null =>
  purchases > 0 ? ceilDiv(spendCents, purchases) : null;

/** ROAS em milésimos (receita × 1000 ÷ gasto, para baixo); `null` sem gasto. */
export const roasMilliOf = (revenueCents: number, spendCents: number): number | null =>
  spendCents > 0 ? Math.floor((revenueCents * 1000) / spendCents) : null;

export function testVerdict(params: TestParams, measured: TestMeasured): TestVerdictResult {
  const cpaCents = cpaOf(measured.spendCents, measured.purchases);
  const roasMilli = roasMilliOf(measured.revenueCents, measured.spendCents);

  // 1. Sem os três parâmetros, nenhum veredicto (INV-011): o serviço abre o cartão com os números medidos.
  if (params.windowDays === null || params.dailyBudgetCents === null || params.cutoff === null) {
    return { verdict: null, reason: 'params_missing', cpaCents, roasMilli };
  }

  // 2. A janela ainda não passou: segue testando.
  if (measured.elapsedDays < params.windowDays) {
    return { verdict: 'KEEP_TESTING', reason: 'window_open', cpaCents, roasMilli };
  }

  // 3. Janela passou, mas sem dado bastante (ao menos um dia fechado com gasto): segue testando.
  if (measured.spendDays < 1) {
    return { verdict: 'KEEP_TESTING', reason: 'insufficient_data', cpaCents, roasMilli };
  }

  // 4. O corte decide.
  if (params.cutoff.metric === 'cpa') {
    // Gastou a janela sem nenhuma compra, ou o CPA ficou acima do corte: para e testa o próximo.
    const pass = cpaCents !== null && cpaCents <= params.cutoff.value;
    return {
      verdict: pass ? 'SCALE_CANDIDATE' : 'PAUSE_AND_NEXT',
      reason: null,
      cpaCents,
      roasMilli,
    };
  }
  // ROAS: o dado basta (há dia com gasto), então `roasMilli` existe; >= corte passa.
  const pass = roasMilli !== null && roasMilli >= params.cutoff.value;
  return {
    verdict: pass ? 'SCALE_CANDIDATE' : 'PAUSE_AND_NEXT',
    reason: null,
    cpaCents,
    roasMilli,
  };
}
