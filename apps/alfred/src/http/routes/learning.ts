/**
 * O aprendizado pela API (M11; ADR-049; IMPLEMENTATION §8.8 e §11.2):
 *
 *   POST /api/feedback   "Reportar falha": a queixa do dono sobre UMA entrega; grava, vai ao Ledger e pede a versão seguinte ao agente dono
 *
 * Toda rota exige a sessão (o gancho de `/api`) e a `Idempotency-Key` (§11.1). A API não roda modelo: o Instrutor roda no `alfred-agents`.
 */
import { FeedbackAccepted, OwnerFeedback } from '@homefy/contracts/learning';
import type { Pool } from '@homefy/db';
import type { FastifyInstance } from 'fastify';
import type { CreativesConfig } from '../../creatives/config';
import type { VideoProviderCatalog } from '../../creatives/video-providers';
import { reportFailure } from '../../learning/feedback';
import type { JobQueue } from '../../lib/queue';
import { runIdempotent } from '../idempotency';

export interface LearningRouteDeps {
  pool: Pool;
  /** A fila (o refazer de um rascunho de e-mail vai por ela). `null`/ausente: a queixa é gravada e o refazer diz que não dá agora. */
  jobs: JobQueue | null | undefined;
  creatives: CreativesConfig;
  videoProviders: VideoProviderCatalog;
  fakeConnectors: boolean;
  storeTimeZone: string;
  clock?: () => Date;
}

export function registerLearningRoutes(api: FastifyInstance, deps: LearningRouteDeps): void {
  const { pool } = deps;
  const clock = deps.clock ?? (() => new Date());

  api.post('/feedback', async (request, reply) => {
    const body = OwnerFeedback.parse(request.body);
    return runIdempotent(pool, request, reply, 'POST /api/feedback', body, async (tx) => ({
      status: 201,
      body: FeedbackAccepted.parse(
        await reportFailure(tx, body, {
          jobs: deps.jobs ?? null,
          creatives: deps.creatives,
          videoProviders: deps.videoProviders,
          fakeConnectors: deps.fakeConnectors,
          storeTimeZone: deps.storeTimeZone,
          clock,
        }),
      ),
    }));
  });
}
