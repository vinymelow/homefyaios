/**
 * A Dreamina na tela Conexões pela API (M11, T-1111; ADR-050 ponto 3; IMPLEMENTATION.md §8.8 e §11.2):
 *
 *   GET  /api/credentials/dreamina              a ficha: conectada, conta (nome, créditos, vencimento), último teste, login em andamento
 *   POST /api/credentials/dreamina/login        conectar (`{ switch: true }` = trocar de conta): passkey recente; 202 com o pedido
 *   GET  /api/credentials/dreamina/login/:id    o estado do pedido: o link oficial e o código enquanto o login espera o dono
 *   POST /api/credentials/dreamina/test         testar conexão (só leitura, `auth account`); sem passkey, como o teste do cofre
 *   POST /api/credentials/dreamina/logout       desconectar: passkey recente
 *
 * A API NUNCA toca a sessão (INV-001): ela grava o pedido do dono (`dreamina_requests`, só `id` e `action`) e o põe na fila do executor
 * (`dreamina.session`), o único com a CLI. O Ledger recebe o que o executor fez (`credential.connected`, `tested`, `revoked`). Conectar não gera
 * nada nem gasta crédito: gerar continua atrás da licença (P3), dos tetos (P8) e de cada proposta.
 */
import { DreaminaAccepted, DreaminaLoginRequest, DreaminaState } from '@homefy/contracts/dreamina';
import { ConflictError, NotFoundError, uuidv7, ValidationError } from '@homefy/core';
import type { Pool } from '@homefy/db';
import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import { DREAMINA_QUEUE, DreaminaJob } from '../../credentials/dreamina-queue';
import {
  dreaminaState,
  findDreaminaRequest,
  insertDreaminaRequest,
  openDreaminaRequest,
} from '../../credentials/dreamina-store';
import type { JobQueue } from '../../lib/queue';
import type { AuthHooks } from '../auth-hooks';

export interface DreaminaRouteDeps {
  pool: Pool;
  hooks: AuthHooks;
  /** Sem fila (teste sem pg-boss) os pedidos respondem que não há quem os atenda. */
  jobs?: JobQueue;
  clock?: () => Date;
}

const IdParams = z.strictObject({ id: z.uuid() });

export function registerDreaminaRoutes(api: FastifyInstance, deps: DreaminaRouteDeps): void {
  const { pool, hooks, jobs } = deps;
  const now = (): Date => (deps.clock ? deps.clock() : new Date());

  const enqueue = async (
    reply: FastifyReply,
    action: 'login' | 'switch' | 'test' | 'logout',
  ): Promise<DreaminaAccepted> => {
    if (jobs === undefined) {
      throw new ConflictError(
        'dreamina.unavailable',
        'O executor não atende a Dreamina neste ambiente.',
      );
    }
    const id = uuidv7();
    const request = await insertDreaminaRequest(pool, id, action, now());
    await jobs.send(DREAMINA_QUEUE, DreaminaJob.parse({ requestId: id, action }));
    reply.code(202);
    return DreaminaAccepted.parse({ request });
  };

  api.get('/credentials/dreamina', async () =>
    DreaminaState.parse(await dreaminaState(pool, now())),
  );

  api.post('/credentials/dreamina/login', async (request, reply) => {
    await hooks.requireStrong(request);
    const body = DreaminaLoginRequest.safeParse(request.body ?? {});
    if (!body.success) {
      throw new ValidationError('dreamina.invalid_request', 'Pedido de login inválido.');
    }
    const open = await openDreaminaRequest(pool, ['login', 'switch', 'logout'], now());
    if (open !== null) {
      throw new ConflictError(
        'dreamina.login_pending',
        'Já há um login ou uma saída da Dreamina em andamento. Termine ou espere vencer.',
        { details: { requestId: open.id } },
      );
    }
    const state = await dreaminaState(pool, now());
    const action = body.data.switch && state.connected ? 'switch' : 'login';
    const accepted = await enqueue(reply, action);
    request.log.warn(
      { requestId: accepted.request.id, action },
      'login da Dreamina pedido pelo dono',
    );
    return accepted;
  });

  api.get('/credentials/dreamina/login/:id', async (request) => {
    const params = IdParams.safeParse(request.params);
    const found = params.success ? await findDreaminaRequest(pool, params.data.id, now()) : null;
    if (found === null)
      throw new NotFoundError('dreamina.request_unknown', 'Este pedido da Dreamina não existe.');
    return found;
  });

  api.post('/credentials/dreamina/test', async (_request, reply) => {
    const state = await dreaminaState(pool, now());
    if (!state.connected) {
      throw new ConflictError('dreamina.not_connected', 'Conecte a Dreamina antes de testar.');
    }
    if ((await openDreaminaRequest(pool, ['test'], now())) !== null) {
      throw new ConflictError(
        'dreamina.test_pending',
        'Já há um teste na fila. Espere o resultado.',
      );
    }
    return enqueue(reply, 'test');
  });

  api.post('/credentials/dreamina/logout', async (request, reply) => {
    await hooks.requireStrong(request);
    const state = await dreaminaState(pool, now());
    if (!state.connected) {
      throw new ConflictError('dreamina.not_connected', 'A Dreamina já está desconectada.');
    }
    if ((await openDreaminaRequest(pool, ['login', 'switch', 'logout'], now())) !== null) {
      throw new ConflictError(
        'dreamina.login_pending',
        'Já há um login ou uma saída da Dreamina em andamento. Espere terminar.',
      );
    }
    const accepted = await enqueue(reply, 'logout');
    request.log.warn({ requestId: accepted.request.id }, 'saída da Dreamina pedida pelo dono');
    return accepted;
  });
}
