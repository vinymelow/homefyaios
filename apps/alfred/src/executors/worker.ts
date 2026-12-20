/**
 * O worker do executor (alfred-executor; INV-014): consome `executor.run`, a fila que o despachante alimenta com cada
 * `policy.decided` e `approval.decided` e que a varredura do próprio executor também alimenta (ADR-036, ponto 1). Nasce de
 * `defineWorker`, então com o kill switch no nível 3 nenhuma ação começa (o job fica adiado, não perdido).
 *
 * O evento só diz ONDE olhar. Quem decide se há algo a executar é o `X1Executor`, que relê a proposta no banco; este arquivo só
 * descarta o que não libera nada (uma decisão que não é ALLOW, uma resposta que não é "aprovar") antes de acordá-lo.
 */
import { parsePayload } from '@homefy/contracts';
import type { Pool } from '@homefy/db';
import { loadEvent, type EventJob } from '../ledger/event-job';
import { noopLogger, type Logger } from '../lib/logger';
import type { JobQueue } from '../lib/queue';
import { defineWorker } from '../lib/worker';
import { EXECUTOR_QUEUES } from './queues';
import type { X1Executor } from './x1';
import type { X2Executor } from './x2';
import { X2_ACTIONS } from './x2-actions';
import { ACTION_SEND_REPLY, type RetentionReplyExecutor } from './retention-reply';
import { ACTION_KLAVIYO_DRAFT, type RetentionKlaviyoExecutor } from './retention-klaviyo';
import { ACTION_SOCIAL_REPLY, type SocialReplyExecutor } from './social-reply';
import { ACTION_VIDEO } from './x5';
import { ACTION_IMAGE } from './x5-images';
import { enqueueX5 } from './x5-worker';

/** O job da varredura: ids, como os do despachante. O que vem do despachante é um `EventJob`. */
export interface SweepJob {
  proposalId: string;
  trigger: 'sweep';
}

export type ExecutorJob = EventJob | SweepJob;

const isSweep = (data: ExecutorJob): data is SweepJob => 'proposalId' in data;

export interface ExecutorWorkerOptions {
  jobs: JobQueue;
  /** Pool do `executor_rw`: lê o kill switch e os eventos. */
  db: Pool;
  /** O X1 (a loja). `null`: loja não conectada (ADR-053): a proposta liberada espera, e a varredura a retoma quando houver (INV-011). */
  executor: X1Executor | null;
  /**
   * Com o X5 ligado (M5), a proposta `video.generate` (e a `image.generate`, M5b) liberada NÃO é cumprida aqui: este worker só a passa à
   * fila `executor.x5`, onde cada passada do laço roda (e, no vídeo, agenda a seguinte). Sem isto, o X1 a ignora (`not_x1`).
   */
  videoEnabled?: boolean;
  /** O X2 (anúncios, M6): sem ele (sem conta Meta conectada) a proposta de anúncio liberada espera, e a varredura a retoma quando houver (INV-011). */
  ads?: X2Executor;
  /** A resposta pré-venda (M12; ADR-055 §6): só em modo FALSO; em modo real nem é ligada e a proposta espera (nunca a resposta de verdade). */
  retention?: RetentionReplyExecutor;
  /** O rascunho no Klaviyo (T-730; ADR-071): com a chave do Klaviyo (real) ou em modo falso. Sem ele a proposta aprovada espera. */
  klaviyo?: RetentionKlaviyoExecutor;
  /** O comentário → direct (M15; ADR-073): com o token da Página (real) ou a Meta falsa. Sem ele a proposta liberada espera (INV-011). */
  social?: SocialReplyExecutor;
  logger?: Logger;
  /** De quanto em quanto tempo olhar a fila quando está vazia, em segundos. Os testes encurtam. */
  pollingIntervalSeconds?: number;
}

export async function registerExecutorWorker(options: ExecutorWorkerOptions): Promise<void> {
  const { jobs, db, executor } = options;
  const log = options.logger ?? noopLogger;
  await defineWorker<ExecutorJob>({
    name: 'executor',
    queue: EXECUTOR_QUEUES.run,
    jobs,
    db,
    logger: log,
    ...(options.pollingIntervalSeconds === undefined
      ? {}
      : { pollingIntervalSeconds: options.pollingIntervalSeconds }),
    handler: async (job) => {
      let proposalId: string;
      let eventId: string | null = null;
      if (isSweep(job.data)) {
        proposalId = job.data.proposalId;
      } else {
        const event = await loadEvent(db, job.data.eventId);
        if (event.type === 'policy.decided') {
          const decided = parsePayload('policy.decided', event.payload);
          if (decided.decision !== 'ALLOW') return;
          proposalId = decided.proposalId;
        } else if (event.type === 'approval.decided') {
          const decided = parsePayload('approval.decided', event.payload);
          if (decided.decision !== 'approve') return;
          proposalId = decided.proposalId;
        } else {
          return;
        }
        eventId = event.id;
      }
      const { rows } = await db.query<{ action_type: string }>(
        'SELECT action_type FROM proposals WHERE id = $1',
        [proposalId],
      );
      const actionType = rows[0]?.action_type ?? '';
      if (options.videoEnabled && (actionType === ACTION_VIDEO || actionType === ACTION_IMAGE)) {
        await enqueueX5(jobs, { proposalId, trigger: 'event' });
        log.info({ proposalId }, 'proposta de vídeo ou imagem liberada passada à fila do X5');
        return;
      }
      if (actionType === ACTION_SEND_REPLY) {
        if (!options.retention) {
          log.warn(
            { proposalId },
            'resposta pré-venda aprovada, mas o envio só existe em modo falso (CONNECTORS_MODE=fake): ela espera',
          );
          return;
        }
        const outcome = await options.retention.run(proposalId, eventId);
        log.info({ proposalId, ...outcome }, 'resposta pré-venda tratada (modo falso)');
        return;
      }
      if (actionType === ACTION_KLAVIYO_DRAFT) {
        if (!options.klaviyo) {
          log.warn(
            { proposalId },
            'rascunho do Klaviyo aprovado, mas o Klaviyo não está conectado (Conexões): ele espera',
          );
          return;
        }
        const klaviyoOutcome = await options.klaviyo.run(proposalId, eventId);
        log.info({ proposalId, ...klaviyoOutcome }, 'rascunho do Klaviyo tratado pelo X3');
        return;
      }
      if (actionType === ACTION_SOCIAL_REPLY) {
        if (!options.social) {
          log.warn(
            { proposalId },
            'direct do comentário liberado, mas a Página não está conectada (Conexões): ele espera',
          );
          return;
        }
        const socialOutcome = await options.social.run(proposalId, eventId);
        log.info({ proposalId, ...socialOutcome }, 'direct do comentário tratado pelo X3');
        return;
      }
      if (X2_ACTIONS.includes(actionType)) {
        if (!options.ads) {
          log.warn(
            { proposalId },
            'proposta de anúncio liberada, mas o X2 está desligado (sem conta Meta conectada)',
          );
          return;
        }
        const adsOutcome = await options.ads.run(proposalId, eventId);
        log.info({ proposalId, ...adsOutcome }, 'proposta de anúncio liberada tratada pelo X2');
        return;
      }
      if (executor === null) {
        log.warn(
          { proposalId },
          'proposta liberada, mas a loja não está conectada (Conexões): ela espera',
        );
        return;
      }
      const outcome = await executor.run(proposalId, eventId);
      log.info({ proposalId, ...outcome }, 'proposta liberada tratada pelo executor');
    },
  });
}
