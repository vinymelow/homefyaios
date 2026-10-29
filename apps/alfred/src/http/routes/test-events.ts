/**
 * `POST /api/test/events`: injeta um evento no Ledger para os testes de ponta a ponta (RECONCILIATION.md G-03).
 *
 * Esta rota só é REGISTRADA com `ALLOW_TEST_INJECTION=1`, e a configuração recusa essa combinação em produção
 * (INV-017). Fora disso ela simplesmente não existe (404). Mesmo ligada, exige sessão e CSRF como qualquer rota, e o
 * banco continua conferindo a identidade do emissor: `api_rw` não consegue injetar eventos como `agent:*`.
 */
import {
  TestBriefingRequest,
  TestBriefingResponse,
  TestEventRequest,
  TestEventResponse,
} from '@homefy/contracts';
import { StoreSignalKind, StoreSignalSource } from '@homefy/contracts/store-signals';
import type { FastifyInstance } from 'fastify';
import type { Pool } from '@homefy/db';
import { z } from 'zod';
import { emitDynamic } from '../../ledger/emit';
import { recordStoreSignal } from '../../retention/signals';
import { runIdempotent } from '../idempotency';

/**
 * A FONTE FALSA de sinais da loja (M12; ADR-055 §6; T-1211): imita o Klaviyo e o helpdesk (cadastro, dúvida pré-venda, pagamento recusado) para o
 * e2e cobrir a Retenção sem conta real. Como a rota de injeção, só existe com `ALLOW_TEST_INJECTION=1` (nunca em produção, INV-017).
 */
const TestSignalRequest = z.strictObject({
  kind: StoreSignalKind,
  source: StoreSignalSource.default('helpdesk'),
  subjectRef: z.string().min(1).max(200).default('h:fake'),
  payload: z.record(z.string(), z.unknown()).default({}),
});

/** Quem monta o briefing agora: `main.api.ts` liga ao compositor de verdade (`channels/briefing.ts`). */
export type BriefingTrigger = (
  kind: 'morning' | 'evening',
  day?: string,
) => Promise<
  | { outcome: 'queued' | 'duplicate'; messageId: string; period: string }
  | { outcome: 'late' | 'quiet'; period: string }
>;

export function registerTestEventRoutes(
  api: FastifyInstance,
  deps: { pool: Pool; briefing?: BriefingTrigger },
): void {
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

  // A fonte falsa de sinais da loja (M12; ADR-055 §6): grava o sinal como o webhook da Shopify faria (evento + linha em `store_signals`).
  api.post('/test/store-signal', async (request, reply) => {
    const body = TestSignalRequest.parse(request.body);
    return runIdempotent(
      deps.pool,
      request,
      reply,
      'POST /api/test/store-signal',
      body,
      async (tx) => {
        const result = await recordStoreSignal(tx, {
          kind: body.kind,
          source: body.source,
          subjectRef: body.subjectRef,
          payload: body.payload,
        });
        request.log.warn(
          { kind: body.kind, signalId: result.signalId },
          'sinal da loja falso injetado',
        );
        return { status: 201, body: { signalId: result.signalId } };
      },
    );
  });

  // G-90: o briefing AGORA, para o e2e não esperar 08:30 nem 20:00. Sem o compositor ligado (testes de rota), a rota não existe.
  const briefing = deps.briefing;
  if (briefing !== undefined) {
    api.post('/test/briefing', async (request, reply) => {
      const body = TestBriefingRequest.parse(request.body);
      return runIdempotent(deps.pool, request, reply, 'POST /api/test/briefing', body, async () => {
        const result = await briefing(body.kind, body.day);
        // `force` ignora a trava de atraso e a do silêncio, então só `queued` e `duplicate` voltam por aqui.
        if (result.outcome === 'late' || result.outcome === 'quiet') {
          throw new Error('o briefing de teste não pode ser descartado por atraso');
        }
        return { status: 201, body: TestBriefingResponse.parse(result) };
      });
    });
  }
}
