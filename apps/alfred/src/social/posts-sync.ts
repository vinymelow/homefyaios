/**
 * A leitura dos posts publicados (ADR-074), no `alfred-scheduler` (`scheduler_rw`). O dono publica pelo ClickUp (ou por qualquer outro lugar); a cada
 * `posts.sync_every_minutes` de `social.yaml`, no "Atualizar agora" do Jarvis e quando chega "I want" num post que a lista ainda não conhece, este
 * job lê os posts mais recentes da Página e do Instagram com o token SÓ de leitura e grava o espelho `social_posts`. Nada é publicado nem enviado.
 *
 * O Ledger recebe `social.posts.synced` quando há post novo ou quando o dono pediu (a leitura de hora em hora sem novidade não enche o Ledger).
 * A Meta recusando (token vencido, conta desligada) vira UM `health.degraded` por dia, e nada mais muda (INV-011).
 */
import { withTransaction, type Pool } from '@homefy/db';
import { isMetaSocialError } from '../connectors/meta-social/errors';
import type { MetaPostsReader } from '../connectors/meta-social/reader';
import { emit } from '../ledger/emit';
import { loadEvent, type EventJob } from '../ledger/event-job';
import type { JobQueue } from '../lib/queue';
import { noopLogger, type Logger } from '../lib/logger';
import { defineWorker } from '../lib/worker';
import { loadSocialConfig, type SocialConfig } from './config';
import { SOCIAL_QUEUES } from './queues';

export type PostsSyncTrigger = 'schedule' | 'owner' | 'comment';

/** A carga do job: o agendamento manda `trigger`; o despachante do Ledger manda o evento do pedido do dono. */
export type PostsSyncJob = { trigger: 'schedule' | 'comment' } | EventJob;

export interface PostsSyncDeps {
  pool: Pool;
  reader: MetaPostsReader;
  config?: () => SocialConfig;
  clock?: () => Date;
  logger?: Logger;
}

export type PostsSyncResult =
  { ok: true; found: number; added: number } | { ok: false; reason: string };

export async function syncPublishedPosts(
  deps: PostsSyncDeps,
  trigger: PostsSyncTrigger,
): Promise<PostsSyncResult> {
  const config = (deps.config ?? (() => loadSocialConfig()))();
  const now = (deps.clock ?? (() => new Date()))();
  const log = deps.logger ?? noopLogger;

  let posts;
  try {
    posts = await deps.reader.listRecentPosts(config.posts.per_platform);
  } catch (error) {
    if (!isMetaSocialError(error)) throw error;
    // Tentar de novo só adianta quando a Meta pediu (limite, rede); o resto espera a próxima leitura.
    if (error.retryable && trigger !== 'schedule') throw error;
    await withTransaction(deps.pool, (tx) =>
      emit(tx, {
        type: 'health.degraded',
        subject: { type: 'component', id: 'meta-posts' },
        actor: 'system',
        payload: { component: 'meta-posts', detail: error.message },
        // No máximo um aviso por dia: a leitura de meia em meia hora não pode inundar o Ledger.
        idempotencyKey: `health:meta-posts:${now.toISOString().slice(0, 10)}`,
      }),
    );
    log.warn({ reason: error.reason }, 'leitura dos posts publicados recusada pela Meta');
    return { ok: false, reason: error.message };
  }

  return withTransaction(deps.pool, async (tx) => {
    let added = 0;
    for (const post of posts) {
      const { rows } = await tx.query<{ inserted: boolean }>(
        `INSERT INTO social_posts (platform, post_id, permalink, caption, media_kind, published_at, first_seen_at, synced_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $7)
         ON CONFLICT (platform, post_id) DO UPDATE
           SET permalink = EXCLUDED.permalink, caption = EXCLUDED.caption, media_kind = EXCLUDED.media_kind,
               synced_at = EXCLUDED.synced_at
         RETURNING (xmax = 0) AS inserted`,
        [
          post.platform,
          post.postId,
          post.permalink,
          post.caption,
          post.mediaKind,
          post.publishedAt,
          now,
        ],
      );
      if (rows[0]?.inserted === true) added += 1;
    }
    if (added > 0 || trigger !== 'schedule') {
      await emit(tx, {
        type: 'social.posts.synced',
        subject: { type: 'social_posts', id: 'published' },
        actor: 'system',
        payload: { trigger, found: posts.length, added },
      });
    }
    log.info({ trigger, found: posts.length, added }, 'posts publicados lidos');
    return { ok: true, found: posts.length, added };
  });
}

/**
 * Quando chega "I want" num post que a lista ainda não conhece (acabou de sair pelo ClickUp), pede uma leitura. A fila é `short` com chave única:
 * uma onda de comentários vira UMA leitura.
 */
export async function requestPostsSyncFor(
  jobs: JobQueue,
  db: Pool,
  post: { platform: string; postId: string },
): Promise<boolean> {
  const { rows } = await db.query(
    'SELECT 1 FROM social_posts WHERE platform = $1 AND post_id = $2',
    [post.platform, post.postId],
  );
  if (rows.length > 0) return false;
  await jobs.send(SOCIAL_QUEUES.posts, { trigger: 'comment' }, { singletonKey: 'posts-sync' });
  return true;
}

export async function registerPostsSyncWorker(
  deps: PostsSyncDeps & { jobs: JobQueue; pollingIntervalSeconds?: number },
): Promise<void> {
  const log = deps.logger ?? noopLogger;
  await defineWorker<PostsSyncJob>({
    name: 'social-posts-sync',
    queue: SOCIAL_QUEUES.posts,
    jobs: deps.jobs,
    db: deps.pool,
    logger: log,
    ...(deps.pollingIntervalSeconds === undefined
      ? {}
      : { pollingIntervalSeconds: deps.pollingIntervalSeconds }),
    handler: async (job) => {
      let trigger: PostsSyncTrigger;
      if ('eventId' in job.data) {
        const event = await loadEvent(deps.pool, job.data.eventId);
        if (event.type !== 'social.posts.sync_requested') return;
        trigger = 'owner';
      } else {
        trigger = job.data.trigger;
      }
      await syncPublishedPosts({ ...deps, logger: log }, trigger);
    },
  });
}
