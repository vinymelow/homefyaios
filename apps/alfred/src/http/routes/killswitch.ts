/**
 * Kill switch pela API (IMPLEMENTATION.md §10.4, §11.2, §14.3; INV-015).
 *
 *  - SUBIR é imediato: com a sessão aberta, sem biometria. Parar é sempre mais seguro que continuar.
 *  - DESCER exige confirmação forte (passkey nos últimos 5 minutos) e um motivo registrado.
 *  - Quem decide a direção é o banco: `raise_killswitch` só sobe e `lower_killswitch` só desce, e cada mudança grava
 *    `killswitch.changed` na MESMA transação. Aqui só escolhemos qual das duas chamar.
 */
import {
  KillswitchChangeRequest,
  KillswitchChangeResponse,
  KillswitchStateResponse,
} from '@homefy/contracts';
import { getKillswitch, lowerKillswitch, raiseKillswitch, type Pool } from '@homefy/db';
import type { FastifyInstance } from 'fastify';
import type { AuthHooks } from '../auth-hooks';
import { runIdempotent } from '../idempotency';

export interface KillswitchRouteDeps {
  pool: Pool;
  hooks: AuthHooks;
}

export function registerKillswitchRoutes(api: FastifyInstance, deps: KillswitchRouteDeps): void {
  const { pool, hooks } = deps;

  api.get('/killswitch', async () => {
    const state = await getKillswitch(pool);
    return KillswitchStateResponse.parse({
      level: state.level,
      changedAt: state.changedAt.toISOString(),
      changedBy: state.changedBy,
      reason: state.reason,
    });
  });

  api.post('/killswitch', async (request, reply) => {
    const body = KillswitchChangeRequest.parse(request.body);

    return runIdempotent(pool, request, reply, 'POST /api/killswitch', body, async (tx) => {
      const current = await getKillswitch(tx);
      let result: { from: number; to: number; changed: boolean };
      if (body.level > current.level) {
        result = await raiseKillswitch(tx, {
          level: body.level,
          reason: body.reason,
          actor: 'operator',
        });
      } else if (body.level < current.level) {
        await hooks.requireStrong(request); // descer: só com passkey recente
        result = await lowerKillswitch(tx, {
          level: body.level,
          reason: body.reason,
          actor: 'operator',
        });
      } else {
        result = { from: current.level, to: current.level, changed: false };
      }
      if (result.changed) {
        request.log.warn(
          { from: result.from, to: result.to, reason: body.reason },
          'kill switch alterado',
        );
      }
      return { status: 200, body: KillswitchChangeResponse.parse(result) };
    });
  });
}
