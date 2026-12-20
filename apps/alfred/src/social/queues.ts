/**
 * A fila do comentário → direct (M15; ADR-073 ponto 4). O despachante do Ledger enfileira aqui cada `social.comment.received` e cada
 * `social.post.linked`; quem consome é o vigia social no `alfred-scheduler`. Como as outras filas de evento: tenta de novo (o evento existe no
 * Ledger) sem duplicar (uma proposta aberta por comentário).
 */
import type { QueueSpec } from '@homefy/db';

export const SOCIAL_QUEUES = {
  comment: 'social.comment',
  /** ADR-074: a leitura dos posts publicados (agendada, "Atualizar agora" e o comentário num post que a lista não conhece). */
  posts: 'social.posts',
} as const;

export const SOCIAL_QUEUE_SPECS: readonly QueueSpec[] = [
  { name: SOCIAL_QUEUES.comment, retryLimit: 5, retryDelaySeconds: 10, expireInSeconds: 600 },
  // `short`: no máximo uma leitura esperando; uma onda de pedidos vira uma leitura só.
  {
    name: SOCIAL_QUEUES.posts,
    policy: 'short',
    retryLimit: 2,
    retryDelaySeconds: 60,
    expireInSeconds: 300,
  },
];
