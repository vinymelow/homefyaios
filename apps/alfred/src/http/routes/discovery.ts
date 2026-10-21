/**
 * A descoberta na API (M5a; ADR-044 §2, G-158):
 *
 *   POST /api/discovery/batch   o dono pede um lote AGORA, fora do domingo
 *
 * A API não busca nada e não tem a credencial do WinningHunter (INV-001): ela só ENFILEIRA o pedido (`discovery.batch`) na mesma
 * transação da idempotência; quem roda o lote é o `alfred-agents`, sob o teto de pesquisa e o crédito do plano (INV-011). O termo
 * (`query`) é dado do dono (INV-004). Só um pedido espera por vez: com um já na fila, a rota responde 409 em vez de empilhar custo.
 */
import { DiscoveryBatchAccepted, DiscoveryBatchRequest } from '@homefy/contracts';
import { ConflictError } from '@homefy/core';
import type { Pool } from '@homefy/db';
import { uuidv7 } from '@homefy/core';
import type { FastifyInstance } from 'fastify';
import { DISCOVERY_QUEUES } from '../../discovery/queues';
import type { JobQueue } from '../../lib/queue';
import { runIdempotent } from '../idempotency';
import { problemFor, sendProblem } from '../problem';

export interface DiscoveryRouteDeps {
  pool: Pool;
  /** A fila. `null`/ausente = a descoberta não está ligada neste processo (503). */
  jobs: JobQueue | null | undefined;
}

export function registerDiscoveryRoutes(api: FastifyInstance, deps: DiscoveryRouteDeps): void {
  const { pool, jobs } = deps;

  api.post('/discovery/batch', async (request, reply) => {
    const body = DiscoveryBatchRequest.parse(request.body ?? {});
    if (!jobs) {
      return sendProblem(
        request,
        reply,
        problemFor(503, 'discovery.unavailable', 'Descoberta indisponível', {
          detail: 'A descoberta não está ligada neste ambiente.',
        }),
      );
    }
    return runIdempotent(pool, request, reply, 'POST /api/discovery/batch', body, async (tx) => {
      const requestId = uuidv7();
      const query = body.query && body.query.length > 0 ? body.query : null;
      const id = await jobs.send(
        DISCOVERY_QUEUES.batch,
        { trigger: 'manual', requestId, ...(query === null ? {} : { query }) },
        { tx },
      );
      if (id === null) {
        throw new ConflictError(
          'discovery.batch_pending',
          'Já há um lote na fila. Espere ele começar.',
        );
      }
      return { status: 202, body: DiscoveryBatchAccepted.parse({ requestId, query }) };
    });
  });
}
