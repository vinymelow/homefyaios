/**
 * Cancelar ou repetir uma execução do Product Engine (`POST /api/runs/:id/cancel` e `.../retry`; IMPLEMENTATION.md §11.2).
 *
 * É um PEDIDO, não uma escrita: a rota confere se o comando faz sentido AGORA (para o dono receber o motivo na hora), grava
 * `run.control_requested` no Ledger e responde `202`. Quem cumpre é o orquestrador, o único que mexe na execução e no estágio do
 * produto (ADR-033), e ele confere tudo de novo ao receber o evento (a execução pode ter mudado no meio-tempo).
 */
import { RunControlRequest, RunControlResponse } from '@homefy/contracts';
import { ConflictError, NotFoundError } from '@homefy/core';
import type { Pool } from '@homefy/db';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { emit } from '../../ledger/emit';
import { runIdempotent } from '../idempotency';

export interface RunRouteDeps {
  pool: Pool;
}

export function registerRunRoutes(api: FastifyInstance, deps: RunRouteDeps): void {
  const { pool } = deps;

  for (const command of ['cancel', 'retry'] as const) {
    api.post(`/runs/:id/${command}`, async (request, reply) => {
      const { id } = z.object({ id: z.uuid() }).parse(request.params);
      const body = RunControlRequest.parse(request.body ?? {});
      return runIdempotent(
        pool,
        request,
        reply,
        `POST /api/runs/${id}/${command}`,
        body,
        async (tx) => {
          const { rows } = await tx.query<{
            subject_id: string;
            state: string;
            block_reason: string | null;
            correlation_id: string;
          }>(
            'SELECT subject_id, state, block_reason, correlation_id FROM workflow_runs WHERE id = $1',
            [id],
          );
          const run = rows[0];
          if (!run) throw new NotFoundError('run.not_found', 'execução não encontrada');

          if (command === 'cancel' && !['running', 'waiting', 'blocked'].includes(run.state)) {
            throw new ConflictError(
              'run.not_active',
              'Esta execução já terminou: não há o que cancelar.',
            );
          }
          if (command === 'retry') {
            if (run.state !== 'blocked') {
              throw new ConflictError(
                'run.not_blocked',
                'Só dá para repetir uma execução que parou (bloqueada).',
              );
            }
            if (run.block_reason === 'cost_cap') {
              throw new ConflictError(
                'run.cost_cap',
                'A execução parou no teto de custo de IA. Entenda por que gastou antes de repetir; ela não se repete sozinha.',
              );
            }
          }

          const event = await emit(tx, {
            type: 'run.control_requested',
            subject: { type: 'product', id: run.subject_id },
            actor: 'operator',
            payload: { runId: id, command, note: body.note },
            correlationId: run.correlation_id,
          });
          return {
            status: 202,
            body: RunControlResponse.parse({ runId: id, command, eventId: event.id }),
          };
        },
      );
    });
  }
}
