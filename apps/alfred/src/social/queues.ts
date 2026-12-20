/**
 * A fila do comentário → direct (M15; ADR-073 ponto 4). O despachante do Ledger enfileira aqui cada `social.comment.received` e cada
 * `social.post.linked`; quem consome é o vigia social no `alfred-scheduler`. Como as outras filas de evento: tenta de novo (o evento existe no
 * Ledger) sem duplicar (uma proposta aberta por comentário).
 */
import type { QueueSpec } from '@homefy/db';

export const SOCIAL_QUEUES = {
  comment: 'social.comment',
} as const;

export const SOCIAL_QUEUE_SPECS: readonly QueueSpec[] = [
  { name: SOCIAL_QUEUES.comment, retryLimit: 5, retryDelaySeconds: 10, expireInSeconds: 600 },
];
