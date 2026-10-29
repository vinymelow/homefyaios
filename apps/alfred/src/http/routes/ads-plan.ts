/**
 * O pedido do plano de teste de anúncios pela API (M6; ADR-047 ponto 9; IMPLEMENTATION.md §10.10 e §11.2).
 *
 * `POST /api/products/:id/ads/plan` é um PEDIDO, como o de criativos: a rota confere se o plano faz sentido AGORA (para o dono receber o
 * motivo na hora, em português), grava `ads.plan.requested` no Ledger e responde `202`. Quem abre a execução é o orquestrador, o único que
 * mexe nela e no estágio do produto (ADR-033), e ele confere tudo de novo ao receber o evento. As conferências são as de `ads/preflight.ts`,
 * as mesmas que ele e o motor `ads.propose_test` usam. Nada é criado na Meta por este pedido.
 */
import { AdsPlanRequestBody, AdsPlanRequestResponse } from '@homefy/contracts/ads';
import type { Pool } from '@homefy/db';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { requestAdsPlan } from '../../ads/request';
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
        const { eventId } = await requestAdsPlan(tx, id, body.note ?? null, {
          storeTimeZone,
          clock,
        });
        return {
          status: 202,
          body: AdsPlanRequestResponse.parse({ productId: id, eventId }),
        };
      },
    );
  });
}
