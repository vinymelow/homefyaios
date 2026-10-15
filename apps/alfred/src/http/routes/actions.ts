/**
 * O que o executor fez numa página, e reverter (IMPLEMENTATION.md §11.2, §13.2 "Publicações"; RECONCILIATION G-65):
 *
 *   GET  /api/products/:id/actions     as ações do X1 do produto: estado, snapshot de antes, e se dá para reverter
 *   GET  /api/products/:id/store-page  a página como a loja a tinha no último snapshot (ou no pedido), já sanitizada (G-71)
 *   POST /api/actions/:id/rollback     reverter: cria a proposta `shopify.revert_page` (a API nunca escreve na loja, INV-001)
 *
 * Reverter exige a passkey recente (§11.2) e, se a loja foi editada depois da publicação, a segunda confirmação (`force`, INV-006).
 */
import {
  ActionRollbackRequest,
  ActionRollbackResponse,
  ProductActions,
  ProductStorePage,
  StorePageQuery,
} from '@homefy/contracts';
import { NotFoundError } from '@homefy/core';
import type { Pool } from '@homefy/db';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { listActions, requestRevert } from '../../products/actions';
import { getStorePage } from '../../products/store-page';
import type { AuthHooks } from '../auth-hooks';
import { runIdempotent } from '../idempotency';

export interface ActionRouteDeps {
  pool: Pool;
  hooks: AuthHooks;
  /** Quanto a proposta de reversão espera pelo executor, em minutos. */
  revertTtlMinutes: number;
}

const Id = z.object({ id: z.uuid() });

export function registerActionRoutes(api: FastifyInstance, deps: ActionRouteDeps): void {
  const { pool, hooks, revertTtlMinutes } = deps;

  api.get('/products/:id/actions', async (request) => {
    const { id } = Id.parse(request.params);
    const { rows } = await pool.query('SELECT 1 FROM products WHERE id = $1', [id]);
    if (rows.length === 0) throw new NotFoundError('product.not_found', 'produto não encontrado');
    return ProductActions.parse(await listActions(pool, id));
  });

  api.get('/products/:id/store-page', async (request) => {
    const { id } = Id.parse(request.params);
    const query = StorePageQuery.parse(request.query);
    const { rows } = await pool.query('SELECT 1 FROM products WHERE id = $1', [id]);
    if (rows.length === 0) throw new NotFoundError('product.not_found', 'produto não encontrado');
    return ProductStorePage.parse(await getStorePage(pool, id, query.snapshot ?? null));
  });

  api.post('/actions/:id/rollback', async (request, reply) => {
    const { id } = Id.parse(request.params);
    const body = ActionRollbackRequest.parse(request.body ?? {});
    await hooks.requireStrong(request); // reverter mexe na loja: só com a passkey recente
    return runIdempotent(
      pool,
      request,
      reply,
      `POST /api/actions/${id}/rollback`,
      body,
      async (tx) => {
        const result = await requestRevert(tx, id, body, revertTtlMinutes);
        request.log.warn(
          { actionId: id, proposalId: result.proposalId, force: body.force },
          'reversão pedida',
        );
        return { status: 202, body: ActionRollbackResponse.parse(result) };
      },
    );
  });
}
