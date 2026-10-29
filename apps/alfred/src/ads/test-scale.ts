/**
 * O motor da regra teste→escala (M12; ADR-055 §5; T-1210): roda no `alfred-scheduler` como `scheduler_rw`, sem modelo e sem credencial. Lê os
 * produtos EM TESTE e os parâmetros do corte (`test-data.ts`), decide com a função pura (`test-verdict.ts`) e ESCREVE o resultado — o estágio do
 * produto (`TESTING`/`LEARN`/`KILLED`), os eventos no Ledger e, quando o corte ainda não existe, o cartão "Defina o corte do teste". NUNCA gasta
 * nem pausa anúncio: a pausa já é automática (POL-PAUSE-001) e o E1 segue em sombra; aqui só muda o estágio do produto (bookkeeping) e abre cartões.
 *
 *   - `params_missing` → abre UM cartão `product.define_test_cutoff` por produto (idempotente), com os números medidos. Nenhum veredicto.
 *   - `KEEP_TESTING`   → garante `TESTING` e segue (sem evento de veredicto).
 *   - `SCALE_CANDIDATE`→ `LEARN` + evento do veredicto.
 *   - `PAUSE_AND_NEXT` → `KILLED` + evento do veredicto + propõe o próximo candidato recomendado da descoberta (a porta 1 que já existe).
 */
import { uuidv7 } from '@homefy/core';
import type { ProductStage } from '@homefy/contracts';
import { PROPOSAL_CONTRACTS, parseProposalParts } from '@homefy/contracts/proposals';
import { TEST_SCALE_LIMIT_KEYS } from '@homefy/contracts/ads';
import { withTransaction, type Pool, type Queryable } from '@homefy/db';
import { emit } from '../ledger/emit';
import { noopLogger, type Logger } from '../lib/logger';
import { insertSystemProposal } from '../orchestrator/proposal-store';
import { formatUsd } from '../channels/format';
import { readProductsUnderTest, readTestParams, type ProductUnderTest } from './test-data';
import { testVerdict, type TestVerdictResult } from './test-verdict';

const ACTION_DEFINE_CUTOFF = 'product.define_test_cutoff' as const;
const RULE = 'test.scale';

/** Os estados em que o cartão do corte ainda vale: repetir a passada não abre outro. */
const LIVE_STATUSES = ['pending_policy', 'allowed', 'awaiting_approval', 'approved'] as const;

export interface TestScaleReport {
  evaluated: number;
  verdicts: { productId: string; verdict: string; reason: string | null }[];
  cardsOpened: number;
  stageChanges: number;
}

export interface TestScaleEngineOptions {
  /** Pool do `scheduler_rw`. */
  pool: Pool;
  /** Quanto o cartão do corte espera pelo dono (horas). Vem da configuração, nunca fixo no código. */
  cardTtlHours: number;
  logger?: Logger;
}

export class TestScaleEngine {
  readonly #pool: Pool;
  readonly #cardTtlSeconds: number;
  readonly #log: Logger;

  constructor(options: TestScaleEngineOptions) {
    this.#pool = options.pool;
    this.#cardTtlSeconds = options.cardTtlHours * 3_600;
    this.#log = options.logger ?? noopLogger;
  }

  async run(): Promise<TestScaleReport> {
    const params = await readTestParams(this.#pool);
    const products = await readProductsUnderTest(this.#pool);
    const report: TestScaleReport = { evaluated: 0, verdicts: [], cardsOpened: 0, stageChanges: 0 };
    for (const product of products) {
      const result = testVerdict(params, product.measured);
      report.evaluated += 1;
      report.verdicts.push({
        productId: product.productId,
        verdict: result.verdict ?? 'NONE',
        reason: result.reason,
      });
      const [cards, stages] = await this.#apply(product, result);
      report.cardsOpened += cards;
      report.stageChanges += stages;
    }
    this.#log.info(
      { avaliados: report.evaluated, cartoes: report.cardsOpened, estagios: report.stageChanges },
      'regra teste→escala avaliou os produtos em teste',
    );
    return report;
  }

  /** Grava o estágio, os eventos e o cartão de UM produto numa transação. Devolve [cartões abertos, mudanças de estágio]. */
  async #apply(product: ProductUnderTest, result: TestVerdictResult): Promise<[number, number]> {
    return withTransaction(this.#pool, async (tx) => {
      let cards = 0;
      let stages = 0;
      if (result.verdict === null) {
        // Faltam os parâmetros do corte: garante TESTING e abre o cartão com os números medidos (nenhum veredicto, INV-011).
        stages += await this.#setStage(
          tx,
          product,
          'TESTING',
          'em teste, aguardando o corte do dono',
        );
        cards += await this.#openCutoffCard(tx, product, result);
        return [cards, stages];
      }
      if (result.verdict === 'KEEP_TESTING') {
        stages += await this.#setStage(tx, product, 'TESTING', 'em teste');
        return [cards, stages];
      }
      // Veredicto decidido: muda o estágio e grava o evento.
      const toStage: ProductStage = result.verdict === 'SCALE_CANDIDATE' ? 'LEARN' : 'KILLED';
      stages += await this.#setStage(
        tx,
        product,
        toStage,
        result.verdict === 'SCALE_CANDIDATE'
          ? 'passou no teste: candidato a escalar'
          : 'reprovado no teste: parar e testar o próximo',
      );
      await emit(tx, {
        type: 'rule.fired',
        subject: { type: 'rule', id: RULE },
        actor: 'system',
        payload: {
          rule: RULE,
          entity: product.productId,
          facts: {
            verdict: result.verdict,
            spendCents: product.measured.spendCents,
            purchases: product.measured.purchases,
            revenueCents: product.measured.revenueCents,
            cpaCents: result.cpaCents,
            roasMilli: result.roasMilli,
            daysInTest: product.measured.elapsedDays,
            spendDays: product.measured.spendDays,
          },
        },
        idempotencyKey: `test-verdict:${product.productId}:${result.verdict}`,
      });
      if (result.verdict === 'PAUSE_AND_NEXT') await this.#proposeNext(tx, product);
      return [cards, stages];
    });
  }

  /** Muda o estágio do produto e emite `product.stage.changed`, só na mudança (idempotente). Devolve 1 se mudou. */
  async #setStage(
    tx: Queryable,
    product: ProductUnderTest,
    to: ProductStage,
    reason: string,
  ): Promise<number> {
    if (product.stage === to) return 0;
    const { rows } = await tx.query<{ stage: ProductStage }>(
      'UPDATE products SET stage = $2::product_stage, updated_at = now() WHERE id = $1 AND stage <> $2 RETURNING stage',
      [product.productId, to],
    );
    if (rows.length === 0) return 0;
    await emit(tx, {
      type: 'product.stage.changed',
      subject: { type: 'product', id: product.productId },
      actor: 'system',
      payload: { from: product.stage as ProductStage, to, reason },
    });
    product.stage = to;
    return 1;
  }

  /** Abre UM cartão "Defina o corte do teste" por produto (idempotente). Devolve 1 se abriu. */
  async #openCutoffCard(
    tx: Queryable,
    product: ProductUnderTest,
    result: TestVerdictResult,
  ): Promise<number> {
    const live = await tx.query(
      `SELECT 1 FROM proposals
        WHERE action_type = $1 AND target ->> 'productId' = $2 AND status::text = ANY($3::text[])
        LIMIT 1`,
      [ACTION_DEFINE_CUTOFF, product.productId, [...LIVE_STATUSES]],
    );
    if (live.rows.length > 0) return 0;
    const runId = await this.#latestRunId(tx, product.productId);
    const parts = parseProposalParts(ACTION_DEFINE_CUTOFF, {
      target: { type: 'product', productId: product.productId },
      payload: {
        spendCents: product.measured.spendCents,
        purchases: product.measured.purchases,
        cpaCents: result.cpaCents,
        roasMilli: result.roasMilli,
        daysInTest: product.measured.elapsedDays,
        limitKeys: [...TEST_SCALE_LIMIT_KEYS],
      },
    });
    const correlationId = uuidv7();
    await insertSystemProposal(tx, {
      id: uuidv7(),
      runId,
      actionType: ACTION_DEFINE_CUTOFF,
      target: parts.target,
      payload: parts.payload,
      rationale: `"${product.title}" já tem dados reais: gasto ${formatUsd(product.measured.spendCents)}, ${product.measured.purchases} compras em ${product.measured.elapsedDays} dias. Defina o corte do teste em Ajustes (janela, verba e CPA ou ROAS) para o motor decidir. Aprovar só reconhece; nada é gasto.`,
      risk: PROPOSAL_CONTRACTS[ACTION_DEFINE_CUTOFF].risk,
      moneyAtRiskCents: 0,
      ttlSeconds: this.#cardTtlSeconds,
      correlationId,
      causationId: null,
    });
    return 1;
  }

  /** O próximo candidato recomendado da descoberta (a porta 1 que já existe), para o laço "descartar e testar o próximo" (ADR-055 §5). */
  async #proposeNext(tx: Queryable, product: ProductUnderTest): Promise<void> {
    const { rows } = await tx.query<{ id: string; title: string }>(
      `SELECT c.id::text, c.title
         FROM discovery_candidates c
        WHERE c.status = 'recommended'
          AND NOT EXISTS (SELECT 1 FROM discovery_selections s WHERE s.candidate_id = c.id)
        ORDER BY c.score DESC NULLS LAST, c.created_at DESC
        LIMIT 1`,
    );
    const next = rows[0];
    if (next === undefined) return; // sem candidato na porta 1: o lote semanal traz mais (INV-011)
    await emit(tx, {
      type: 'rule.fired',
      subject: { type: 'rule', id: 'test.next_candidate' },
      actor: 'system',
      payload: {
        rule: 'test.next_candidate',
        entity: next.id,
        facts: { fromProduct: product.productId, candidateTitle: next.title },
      },
      idempotencyKey: `test-next:${product.productId}`,
    });
  }

  async #latestRunId(tx: Queryable, productId: string): Promise<string | null> {
    const { rows } = await tx.query<{ id: string }>(
      'SELECT id::text FROM workflow_runs WHERE subject_id = $1 ORDER BY started_at DESC LIMIT 1',
      [productId],
    );
    return rows[0]?.id ?? null;
  }
}
