/**
 * O pedido do plano de teste de anúncios pela API (M6; ADR-047 ponto 9; IMPLEMENTATION.md §10.10 e §11.2).
 *
 * `POST /api/products/:id/ads/plan` é um PEDIDO, como o de criativos: a rota confere se o plano faz sentido AGORA (para o dono receber o
 * motivo na hora, em português), grava `ads.plan.requested` no Ledger e responde `202`. Quem abre a execução é o orquestrador, o único que
 * mexe nela e no estágio do produto (ADR-033), e ele confere tudo de novo ao receber o evento. As conferências são as de `ads/preflight.ts`,
 * as mesmas que ele e o motor `ads.propose_test` usam. Nada é criado na Meta por este pedido.
 */
import { AdsPlanRequestBody, AdsPlanRequestResponse } from '@homefy/contracts/ads';
import { ConflictError, NotFoundError } from '@homefy/core';
import type { Pool } from '@homefy/db';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { storeToday } from '../../ads/envelope';
import { ADS_PLAN_START_STAGES, adsPlanReadiness, hasActiveAdsRun } from '../../ads/preflight';
import { lastIntake } from '../../creatives/preflight';
import { emit } from '../../ledger/emit';
import { runIdempotent } from '../idempotency';

export interface AdsPlanRouteDeps {
  pool: Pool;
  /** O fuso da loja: escolhe o multiplicador sazonal do CPM do envelope. */
  storeTimeZone: string;
  clock?: () => Date;
}

export function registerAdsPlanRoutes(api: FastifyInstance, deps: AdsPlanRouteDeps): void {
  const { pool, storeTimeZone } = deps;
  const clock = deps.clock ?? (() => new Date());

  api.post('/products/:id/ads/plan', async (request, reply) => {
    const { id } = z.object({ id: z.uuid() }).parse(request.params);
    const body = AdsPlanRequestBody.parse(request.body ?? {});
    return runIdempotent(
      pool,
      request,
      reply,
      `POST /api/products/${id}/ads/plan`,
      body,
      async (tx) => {
        const product = await tx.query<{ stage: string }>(
          'SELECT stage FROM products WHERE id = $1',
          [id],
        );
        if (!product.rows[0])
          throw new NotFoundError('product.not_found', 'produto não encontrado');
        const { stage } = product.rows[0];

        if (await hasActiveAdsRun(tx, id)) {
          throw new ConflictError(
            'ads.plan_already_in_progress',
            'Já há um plano de anúncios andando (ou parado à espera de você) para este produto. Acompanhe-o, repita o passo que parou ou cancele-o.',
          );
        }
        if (!ADS_PLAN_START_STAGES.some((s) => s === stage)) {
          throw new ConflictError(
            'ads.bad_stage',
            `O produto está em ${stage}: o plano de anúncios só vem depois de os criativos serem aprovados.`,
          );
        }
        if (!(await lastIntake(tx, id))) {
          throw new ConflictError(
            'ads.no_intake',
            'Este produto não passou pelo envio do Alfred: não há o que o Estrategista de Anúncios leia.',
          );
        }
        const readiness = await adsPlanReadiness(tx, id, storeToday(clock(), storeTimeZone));
        if (!readiness.ready) throw new ConflictError('ads.not_ready', readiness.message);

        const event = await emit(tx, {
          type: 'ads.plan.requested',
          subject: { type: 'product', id },
          actor: 'operator',
          payload: { source: 'owner', note: body.note ?? null },
        });
        return {
          status: 202,
          body: AdsPlanRequestResponse.parse({ productId: id, eventId: event.id }),
        };
      },
    );
  });
}
