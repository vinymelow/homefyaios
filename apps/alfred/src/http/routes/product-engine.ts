/**
 * O Product Engine na API do produto (IMPLEMENTATION.md §11.2, §13.2):
 *
 *   POST /api/products                              envia um produto novo (o gatilho do playbook)
 *   POST /api/products/:id/rewrite                  reescreve a página de um produto que já está na loja (G-63)
 *   GET  /api/products/:id/runs                     as execuções, os passos e as tarefas dos agentes (aba "Execuções")
 *   GET  /api/products/:id/facts                    os fatos, com a fonte (aba "Fatos")
 *   POST /api/products/:id/facts/:factId/verify     você confirma um fato
 *   GET  /api/products/:id/artifacts                todas as versões dos artefatos (aba "Artefatos")
 *   GET  /api/artifacts/:id                         um artefato; a página sai ligada às frases e aos fatos (aba "Página")
 *
 * A API não executa nada do trabalho: lê o que o orquestrador e os agentes gravaram. As duas escritas do dono (enviar e
 * confirmar) são atômicas com o evento do Ledger (INV-009) e idempotentes pelo `Idempotency-Key` (§11.1).
 */
import {
  ArtifactDetail,
  FactVerifyRequest,
  FactVerifyResponse,
  ProductArtifacts,
  ProductFacts,
  ProductFactsQuery,
  ProductRewriteRequest,
  ProductRewriteResponse,
  ProductRuns,
  ProductSubmitRequest,
  ProductSubmitResponse,
} from '@homefy/contracts';
import { NotFoundError } from '@homefy/core';
import type { Pool, Queryable } from '@homefy/db';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  getArtifact,
  listArtifacts,
  listFacts,
  listRuns,
  verifyFact,
} from '../../products/engine-views';
import { rewriteProduct } from '../../products/rewrite';
import { submitProduct } from '../../products/submit';
import { runIdempotent } from '../idempotency';

export interface ProductEngineRouteDeps {
  pool: Pool;
}

const ProductId = z.object({ id: z.uuid() });

async function requireProduct(db: Queryable, id: string): Promise<void> {
  const { rows } = await db.query('SELECT 1 FROM products WHERE id = $1', [id]);
  if (rows.length === 0) throw new NotFoundError('product.not_found', 'produto não encontrado');
}

export function registerProductEngineRoutes(
  api: FastifyInstance,
  deps: ProductEngineRouteDeps,
): void {
  const { pool } = deps;

  api.post('/products', async (request, reply) => {
    const body = ProductSubmitRequest.parse(request.body);
    return runIdempotent(pool, request, reply, 'POST /api/products', body, async (tx) => ({
      status: 201,
      body: ProductSubmitResponse.parse(await submitProduct(tx, body)),
    }));
  });

  api.post('/products/:id/rewrite', async (request, reply) => {
    const { id } = ProductId.parse(request.params);
    const body = ProductRewriteRequest.parse(request.body);
    return runIdempotent(
      pool,
      request,
      reply,
      `POST /api/products/${id}/rewrite`,
      body,
      async (tx) => ({
        status: 202,
        body: ProductRewriteResponse.parse(await rewriteProduct(tx, id, body)),
      }),
    );
  });

  api.get('/products/:id/runs', async (request) => {
    const { id } = ProductId.parse(request.params);
    await requireProduct(pool, id);
    return ProductRuns.parse(await listRuns(pool, id));
  });

  api.get('/products/:id/facts', async (request) => {
    const { id } = ProductId.parse(request.params);
    const query = ProductFactsQuery.parse(request.query);
    await requireProduct(pool, id);
    return ProductFacts.parse(await listFacts(pool, id, query.history));
  });

  api.post('/products/:id/facts/:factId/verify', async (request, reply) => {
    const { id, factId } = z.object({ id: z.uuid(), factId: z.uuid() }).parse(request.params);
    const body = FactVerifyRequest.parse(request.body ?? {});
    return runIdempotent(
      pool,
      request,
      reply,
      `POST /api/products/${id}/facts/${factId}/verify`,
      body,
      async (tx) => ({
        status: 200,
        body: FactVerifyResponse.parse(await verifyFact(tx, id, factId)),
      }),
    );
  });

  api.get('/products/:id/artifacts', async (request) => {
    const { id } = ProductId.parse(request.params);
    await requireProduct(pool, id);
    return ProductArtifacts.parse(await listArtifacts(pool, id));
  });

  api.get('/artifacts/:id', async (request) => {
    const { id } = ProductId.parse(request.params);
    const artifact = await getArtifact(pool, id);
    if (!artifact) throw new NotFoundError('artifact.not_found', 'artefato não encontrado');
    return ArtifactDetail.parse(artifact);
  });
}
