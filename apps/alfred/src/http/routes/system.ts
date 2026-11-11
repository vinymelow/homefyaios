/**
 * A tela Ajustes → Atualizar e Saúde pela API (M11; ADR-051 pontos 2 e 3; IMPLEMENTATION.md §11.2 e §17.6; ROADMAP T-1114):
 *
 *   GET  /api/system           versão no ar e publicada, o pedido mais recente, a saúde da VPS e os avisos (só a sessão)
 *   POST /api/system/updates   "Atualizar para a versão X": passkey recente; 202 com o pedido
 *   POST /api/system/check     "Verificar agora": pede ao updater que releia o canal de versões (só a sessão; nada é instalado); 202
 *
 * A API NUNCA mexe no Docker: ela grava o pedido do dono e o evento `system.update_requested`; quem atualiza é o `alfred-updater`, que confere
 * esse evento no Ledger antes de agir.
 */
import {
  SystemCheckAccepted,
  SystemStatus,
  SystemUpdateAccepted,
  SystemUpdateRequest,
} from '@homefy/contracts/system';
import { ValidationError } from '@homefy/core';
import type { Pool } from '@homefy/db';
import type { FastifyInstance } from 'fastify';
import type { SystemOpsConfig } from '../../config';
import { requestChannelCheck, requestSystemUpdate, systemStatus } from '../../system/status';
import type { AuthHooks } from '../auth-hooks';

export interface SystemRouteDeps {
  pool: Pool;
  hooks: AuthHooks;
  settings: SystemOpsConfig;
  clock?: () => Date;
}

export function registerSystemRoutes(api: FastifyInstance, deps: SystemRouteDeps): void {
  const now = (): Date => (deps.clock ? deps.clock() : new Date());

  api.get('/system', async () =>
    SystemStatus.parse(await systemStatus(deps.pool, deps.settings, now())),
  );

  api.post('/system/check', async (_request, reply) => {
    reply.code(202);
    return SystemCheckAccepted.parse({ check: await requestChannelCheck(deps.pool, now()) });
  });

  api.post('/system/updates', async (request, reply) => {
    await deps.hooks.requireStrong(request);
    const body = SystemUpdateRequest.safeParse(request.body ?? {});
    if (!body.success) {
      throw new ValidationError('system.invalid_request', 'Versão inválida.');
    }
    const update = await requestSystemUpdate(
      deps.pool,
      deps.settings,
      body.data.targetVersion,
      now(),
    );
    request.log.warn(
      { updateId: update.id, from: update.fromVersion, to: update.targetVersion },
      'atualização pedida pelo dono',
    );
    reply.code(202);
    return SystemUpdateAccepted.parse({ update });
  });
}
