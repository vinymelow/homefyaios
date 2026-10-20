/**
 * A leitura dos criativos pela API (M5, T-510; IMPLEMENTATION.md §11.2 e §13.5; ADR-041): a lista e o detalhe de cada vídeo, o resumo
 * por produto (a tela `/creatives`), as opções do pedido de uma rodada e o relatório por provedor (o bake-off e o custo por vídeo
 * aprovado). Só LEITURA: quem escreve em `creatives` é o motor, o X5 e a revisão do dono, cada um nas suas colunas (G-114).
 *
 * Nada que veio do provedor chega à tela como texto (INV-004), e dinheiro é micro-dólar inteiro (INV-010): o custo por vídeo
 * aprovado é arredondado PARA CIMA, para a média nunca ficar abaixo do que se gastou.
 */
import {
  CreativeListQuery,
  CreativeListResponse,
  CreativeReport,
  CreativeReportQuery,
  CreativesOptionsResponse,
  CreativesSummaryResponse,
  CREATIVE_STATUSES,
  type CreativeReportGroup,
  type CreativeStatus,
  type VideoProviderId,
} from '@homefy/contracts';
import { NotFoundError, ValidationError } from '@homefy/core';
import type { Pool } from '@homefy/db';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { CreativesConfig } from '../../creatives/config';
import { CREATIVE_PLAYBOOK_ID, CREATIVE_START_STAGES } from '../../creatives/preflight';
import { allowedSeconds, type VideoProviderCatalog } from '../../creatives/video-providers';
import {
  CREATIVE_VIEW_FROM,
  CREATIVE_VIEW_SELECT,
  toCreativeDetail,
  toCreativeView,
  type CreativeRow,
  type ReviewRow,
} from '../../creatives/view';

export interface CreativeReadDeps {
  pool: Pool;
  creatives: CreativesConfig;
  videoProviders: VideoProviderCatalog;
  /** `CONNECTORS_MODE=fake`: só então o provedor falso existe e a tela diz que nada é de verdade (INV-013). */
  fakeConnectors: boolean;
}

// O cursor é opaco para o cliente: o instante de criação (com microssegundos, como texto) e o id. Mesmo formato da lista de produtos.
const Cursor = z.strictObject({ t: z.string().min(1).max(40), i: z.uuid() });

const encodeCursor = (createdAtText: string, id: string): string =>
  Buffer.from(JSON.stringify({ t: createdAtText, i: id })).toString('base64url');

function decodeCursor(raw: string): z.infer<typeof Cursor> {
  try {
    return Cursor.parse(JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')));
  } catch {
    throw new ValidationError('creatives.bad_cursor', 'cursor inválido');
  }
}

/** Os estágios de um produto em que a tela de criativos o mostra mesmo sem nenhum vídeo ainda. */
const SUMMARY_STAGES: readonly string[] = [...CREATIVE_START_STAGES, 'CREATIVE_BRIEF', 'CREATIVES'];

const emptyCounts = (): Record<CreativeStatus, number> =>
  Object.fromEntries(CREATIVE_STATUSES.map((status) => [status, 0])) as Record<
    CreativeStatus,
    number
  >;

/** Divisão de micro-dólares arredondada para cima (INV-010: a média nunca fica abaixo do gasto). */
const ceilDiv = (numerator: number, denominator: number): number | null =>
  denominator > 0 ? Math.ceil(numerator / denominator) : null;

export function registerCreativeReadRoutes(api: FastifyInstance, deps: CreativeReadDeps): void {
  const { pool, creatives, videoProviders } = deps;
  // Com conectores falsos todo vídeo é simulado, seja qual for o provedor que fala o protocolo (INV-013).
  const view = { simulated: deps.fakeConnectors };

  // --- Lista --------------------------------------------------------------------------------------------------------------
  api.get('/creatives', async (request) => {
    const query = CreativeListQuery.parse(request.query);
    const where: string[] = [];
    const params: unknown[] = [];
    const param = (value: unknown): string => `$${params.push(value)}`;
    if (query.product) where.push(`c.product_id = ${param(query.product)}::uuid`);
    if (query.status) where.push(`c.status = ${param(query.status)}`);
    if (query.cursor) {
      const cursor = decodeCursor(query.cursor);
      where.push(
        `(c.created_at, c.id) > (${param(cursor.t)}::timestamptz, ${param(cursor.i)}::uuid)`,
      );
    }
    const { rows } = await pool.query<CreativeRow>(
      `SELECT ${CREATIVE_VIEW_SELECT} ${CREATIVE_VIEW_FROM}
        ${where.length > 0 ? `WHERE ${where.join(' AND ')}` : ''}
        ORDER BY c.created_at, c.id
        LIMIT ${param(query.limit + 1)}`, // uma a mais para saber se há próxima página
      params,
    );
    const page = rows.slice(0, query.limit);
    const last = page.at(-1);
    return CreativeListResponse.parse({
      items: page.map((row) => toCreativeView(row, view)),
      nextCursor:
        rows.length > query.limit && last ? encodeCursor(last.created_at_text, last.id) : null,
    });
  });

  // --- Resumo por produto -----------------------------------------------------------------------------------------------
  api.get('/creatives/summary', async () => {
    const products = await pool.query<{
      id: string;
      title: string | null;
      stage: string;
      last_activity: Date | null;
    }>(
      `SELECT p.id, p.title, p.stage::text AS stage,
              (SELECT max(c.updated_at) FROM creatives c WHERE c.product_id = p.id) AS last_activity
         FROM products p
        WHERE p.removed_at IS NULL
          AND (p.stage = ANY($1::product_stage[])
               OR EXISTS (SELECT 1 FROM creatives c WHERE c.product_id = p.id))`,
      [SUMMARY_STAGES],
    );
    const ids = products.rows.map((row) => row.id);
    const [counts, runs] = await Promise.all([
      pool.query<{ product_id: string; status: CreativeStatus; n: number }>(
        `SELECT product_id, status, count(*)::int AS n
           FROM creatives WHERE product_id = ANY($1::uuid[])
          GROUP BY product_id, status`,
        [ids],
      ),
      pool.query<{
        id: string;
        subject_id: string;
        state: 'running' | 'waiting' | 'blocked';
        current_step: string | null;
        block_reason: string | null;
      }>(
        `SELECT id, subject_id, state, current_step, block_reason
           FROM workflow_runs
          WHERE playbook_id = $1 AND subject_type = 'product' AND subject_id = ANY($2::text[])
            AND state IN ('running', 'waiting', 'blocked')`,
        [CREATIVE_PLAYBOOK_ID, ids],
      ),
    ]);

    const countsByProduct = new Map<string, Record<CreativeStatus, number>>();
    for (const row of counts.rows) {
      const current = countsByProduct.get(row.product_id) ?? emptyCounts();
      current[row.status] = row.n;
      countsByProduct.set(row.product_id, current);
    }
    const runByProduct = new Map(runs.rows.map((row) => [row.subject_id, row]));

    let inReview = 0;
    const summaries = products.rows.map((product) => {
      const byStatus = countsByProduct.get(product.id) ?? emptyCounts();
      const run = runByProduct.get(product.id) ?? null;
      inReview += byStatus.in_review;
      return {
        productId: product.id,
        title: product.title,
        stage: product.stage,
        total: Object.values(byStatus).reduce((sum, n) => sum + n, 0),
        counts: byStatus,
        run:
          run === null
            ? null
            : {
                id: run.id,
                state: run.state,
                step: run.current_step,
                blockReason: run.block_reason,
              },
        canRequest: run === null && CREATIVE_START_STAGES.some((stage) => stage === product.stage),
        lastActivityAt: product.last_activity?.toISOString() ?? null,
      };
    });
    // Quem espera o dono primeiro; depois a atividade mais recente; produto sem vídeo por último, em ordem de título.
    summaries.sort(
      (a, b) =>
        b.counts.in_review - a.counts.in_review ||
        (b.lastActivityAt ?? '').localeCompare(a.lastActivityAt ?? '') ||
        (a.title ?? '').localeCompare(b.title ?? '') ||
        a.productId.localeCompare(b.productId),
    );
    return CreativesSummaryResponse.parse({ products: summaries, inReview });
  });

  // --- Opções do pedido -------------------------------------------------------------------------------------------------
  api.get('/creatives/options', async () => {
    const providers = videoProviders
      .ids()
      .filter((id) => id !== 'fake' || deps.fakeConnectors)
      .map((id) => {
        const config = videoProviders.get(id);
        return {
          id,
          commercialUseOk: config.commercial_use_ok,
          verified: config.verified,
          pricePerSecondUsdMicros: config.price_per_second_usd_micros,
          allowedSeconds: allowedSeconds(config),
        };
      });
    return CreativesOptionsResponse.parse({
      concepts: creatives.round.concepts,
      hooksPerConcept: creatives.round.hooks_per_concept,
      defaultProvider: creatives.default_provider,
      minApprovedForTest: creatives.min_approved_for_test,
      providers,
      simulated: deps.fakeConnectors,
    });
  });

  // --- Relatório por provedor (o bake-off e o custo por vídeo aprovado) -------------------------------------------------
  api.get('/creatives/report', async (request) => {
    const query = CreativeReportQuery.parse(request.query);
    interface Row {
      key: VideoProviderId | null;
      requested: number;
      generated: number;
      failed: number;
      checks_passed: number;
      audit_passed: number;
      approved: number;
      rejected: number;
      cost: string;
      avg_seconds: string | null;
    }
    // `ROLLUP` devolve, depois de uma linha por provedor, a linha do total (provedor nulo).
    const { rows } = await pool.query<Row>(
      `WITH base AS (
         SELECT c.*,
                (c.checks IS NOT NULL AND jsonb_array_length(c.checks) > 0
                 AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(c.checks) e WHERE e->>'result' <> 'pass')) AS all_checks_pass
           FROM creatives c
          WHERE ($1::uuid IS NULL OR c.product_id = $1::uuid)
       )
       SELECT provider AS key,
              count(*) FILTER (WHERE proposal_id IS NOT NULL)::int AS requested,
              count(*) FILTER (WHERE generated_at IS NOT NULL)::int AS generated,
              count(*) FILTER (WHERE status = 'failed' AND proposal_id IS NOT NULL)::int AS failed,
              count(*) FILTER (WHERE all_checks_pass)::int AS checks_passed,
              count(*) FILTER (WHERE audit_verdict = 'PASS')::int AS audit_passed,
              count(*) FILTER (WHERE status = 'approved')::int AS approved,
              count(*) FILTER (WHERE status = 'rejected')::int AS rejected,
              COALESCE(sum(cost_usd_micros), 0)::text AS cost,
              (avg(EXTRACT(EPOCH FROM (generated_at - submit_started_at)))
                 FILTER (WHERE generated_at IS NOT NULL AND submit_started_at IS NOT NULL))::text AS avg_seconds
         FROM base
        GROUP BY ROLLUP (provider)
        ORDER BY provider NULLS LAST`,
      [query.product ?? null],
    );
    const toGroup = (row: Row): Omit<CreativeReportGroup, 'key'> => {
      const cost = Number(row.cost);
      return {
        requested: row.requested,
        generated: row.generated,
        failed: row.failed,
        checksPassed: row.checks_passed,
        auditPassed: row.audit_passed,
        approved: row.approved,
        rejected: row.rejected,
        costUsdMicros: cost,
        costPerGeneratedUsdMicros: ceilDiv(cost, row.generated),
        costPerApprovedUsdMicros: ceilDiv(cost, row.approved),
        avgSecondsToReady: row.avg_seconds === null ? null : Math.round(Number(row.avg_seconds)),
      };
    };
    const totalRow = rows.find((row) => row.key === null);
    const empty: Row = {
      key: null,
      requested: 0,
      generated: 0,
      failed: 0,
      checks_passed: 0,
      audit_passed: 0,
      approved: 0,
      rejected: 0,
      cost: '0',
      avg_seconds: null,
    };
    return CreativeReport.parse({
      by: query.by,
      groups: rows
        .filter((row) => row.key !== null)
        .map((row) => ({ key: row.key as string, ...toGroup(row) })),
      totals: toGroup(totalRow ?? empty),
    });
  });

  // --- Detalhe ------------------------------------------------------------------------------------------------------------
  api.get('/creatives/:id', async (request) => {
    const { id } = z.object({ id: z.uuid() }).parse(request.params);
    const found = await pool.query<CreativeRow>(
      `SELECT ${CREATIVE_VIEW_SELECT} ${CREATIVE_VIEW_FROM} WHERE c.id = $1`,
      [id],
    );
    const row = found.rows[0];
    if (!row) throw new NotFoundError('creative.not_found', 'vídeo não encontrado');
    const reviews = await pool.query<ReviewRow>(
      `SELECT id, decision, reasons, note, decided_at
         FROM creative_reviews WHERE creative_id = $1 ORDER BY decided_at, id`,
      [id],
    );
    return toCreativeDetail(row, reviews.rows, view);
  });
}
