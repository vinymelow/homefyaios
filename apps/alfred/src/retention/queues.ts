/**
 * A fila pedida pelo dono para o A9 escrever um fluxo de e-mail (M7; T-722; G-179). Quem enfileira: o `alfred-api` (o dono pede pelo Jarvis, na mesma
 * transação da idempotência); quem consome: o `alfred-agents`, o único processo com a chave do modelo. SEM TENTATIVA AUTOMÁTICA (`retryLimit: 0`): um
 * rascunho gasta modelo, e repetir sozinho seria um laço de custo (INV-011); o dono pede outro. Política `short`: um pedido esperando por vez.
 */
import { RetentionFlow } from '@homefy/contracts/agents';
import type { QueueSpec } from '@homefy/db';
import { z } from 'zod';

export const RETENTION_QUEUES = { draft: 'retention.draft' } as const;

export const RETENTION_QUEUE_SPECS: readonly QueueSpec[] = [
  { name: RETENTION_QUEUES.draft, policy: 'short', retryLimit: 0, expireInSeconds: 1_800 },
];

export const RetentionDraftJob = z.strictObject({
  flow: RetentionFlow,
  /** Identifica o pedido: o mesmo pedido não escreve duas versões. */
  requestId: z.uuid(),
});
export type RetentionDraftJob = z.infer<typeof RetentionDraftJob>;
