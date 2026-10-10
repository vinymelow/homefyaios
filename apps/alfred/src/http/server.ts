/**
 * Montagem do servidor HTTP do alfred-api (Fastify 5, ADR-003). Esta função só MONTA; quem escuta a porta é o
 * ponto de entrada (`main.api.ts`) e os testes usam `inject()`/`listen(0)`. Assim o mesmo código roda em produção e
 * no teste, sem versão "de teste" do servidor.
 */
import { uuidv7 } from '@homefy/core';
import type { Pool } from '@homefy/db';
import Fastify, { type FastifyBaseLogger, type FastifyInstance } from 'fastify';
import type { ApiConfig } from '../config';
import { registerHealthRoutes } from './health';
import { registerProblemHandlers } from './problem';

export interface ServerDeps {
  config: ApiConfig;
  /** Pool do papel `api_rw`. */
  pool: Pool;
  /** O logger com redação (`createLogger`). */
  logger: FastifyBaseLogger;
  /** Por quanto tempo o `/readyz` reaproveita a conferência da matriz de privilégios (ms). */
  grantsCacheMs?: number;
  /** Gancho para registrar rotas a mais antes de a aplicação ficar pronta (usado pelos testes). */
  configure?: (app: FastifyInstance) => void | Promise<void>;
}

export async function buildServer(deps: ServerDeps): Promise<FastifyInstance> {
  const app = Fastify({
    loggerInstance: deps.logger,
    // Id gerado aqui, nunca aceito do cliente (evita injeção de linhas de log) e devolvido em X-Request-Id.
    genReqId: () => uuidv7(),
    requestIdHeader: false,
    // Atrás do Caddy (rede privada do Compose): o IP real vem de X-Forwarded-For só desses endereços.
    trustProxy: ['loopback', 'linklocal', 'uniquelocal'],
    bodyLimit: 1_048_576,
    forceCloseConnections: 'idle',
  });

  app.addHook('onSend', async (request, reply) => {
    void reply.header('X-Request-Id', request.id);
    void reply.header('X-Content-Type-Options', 'nosniff');
    void reply.header('Referrer-Policy', 'no-referrer');
    if (!reply.hasHeader('Cache-Control')) void reply.header('Cache-Control', 'no-store');
  });

  // A API só fala JSON. `text/plain` é um dos tipos que um formulário de outro site consegue enviar sem
  // pré-verificação (CSRF); sem parser, ele cai em 415. Rotas que precisam de corpo bruto (webhooks, T-103)
  // registram o parser delas dentro do próprio escopo.
  app.removeContentTypeParser('text/plain');

  registerProblemHandlers(app);
  registerHealthRoutes(app, {
    pool: deps.pool,
    expectedRole: 'api_rw',
    ...(deps.grantsCacheMs === undefined ? {} : { grantsCacheMs: deps.grantsCacheMs }),
  });
  await deps.configure?.(app);

  return app;
}
