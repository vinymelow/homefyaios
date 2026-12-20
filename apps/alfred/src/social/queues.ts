/**
 * A fila do X6 (M15; ADR-073 ponto 4): o comentário com a palavra à espera da DM. Alimentada pelo `alfred-api` (o webhook grava o
 * comentário e enfileira, na mesma transação) e pela varredura do próprio X6; consumida SÓ pelo `alfred-executor`. O nome mora aqui, e
 * não em `executors/`, porque o webhook lê conteúdo não confiável e nunca importa o executor (INV-001, INV-004); `executors/queues.ts`
 * usa este mesmo nome.
 */
import type { SocialPlatform } from '@homefy/contracts/social';

export const X6_QUEUE = 'executor.x6';

/** O job: só a chave do comentário. O texto nunca viaja (nem foi guardado). */
export interface X6CommentJob {
  platform: SocialPlatform;
  commentId: string;
}

/** Um job por comentário: a `singletonKey` é a chave dele. */
export const x6SingletonKey = (job: X6CommentJob): string => `${job.platform}:${job.commentId}`;
