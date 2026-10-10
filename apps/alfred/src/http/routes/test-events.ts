/**
 * `POST /api/test/events`: injeta um evento no Ledger para os testes de ponta a ponta (RECONCILIATION.md G-03).
 *
 * Esta rota só é REGISTRADA com `ALLOW_TEST_INJECTION=1`, e a configuração recusa essa combinação em produção
 * (INV-017). Fora disso ela simplesmente não existe (404). Mesmo ligada, exige sessão e CSRF como qualquer rota, e o
 * banco continua conferindo a identidade do emissor: `api_rw` não consegue injetar eventos como `agent:*`.
 */
import { TestEventRequest, TestEventResponse } from '@homefy/contracts';
import type { FastifyInstance } from 'fastify';
import type { Pool } from '@homefy/db';
import { emitDynamic } from '../../ledger/emit';
import { runIdempotent } from '../idempotency';

export function registerTestEventRoutes(api: FastifyInstance, deps: { pool: Pool }): void {
  api.post('/test/events', async (request, reply) => {
    const body = TestEventRequest.parse(request.body);

    return runIdempotent(deps.pool, request, reply, 'POST /api/test/events', body, async (tx) => {
      // `emit` valida assunto, emissor e payload contra o catálogo; o payload chega como objeto livre e é conferido lá.
      const result = await emitDynamic(tx, {
        type: body.type,
        subject: body.subject,
        actor: body.actor,
        payload: body.payload,
      });
      request.log.warn(
        { type: body.type, actor: body.actor, seq: result.seq },
        'evento de teste injetado',
      );
      return { status: 201, body: TestEventResponse.parse(result) };
    });
  });
}
