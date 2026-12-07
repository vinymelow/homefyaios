/**
 * A fila pedida pelo dono para o A9 escrever um fluxo de e-mail (M7; T-722; G-179). Quem enfileira: o `alfred-api` (o dono pede pelo Jarvis, na mesma
 * transação da idempotência); quem consome: o `alfred-agents`, o único processo com a chave do modelo. SEM TENTATIVA AUTOMÁTICA (`retryLimit: 0`): um
 * rascunho gasta modelo, e repetir sozinho seria um laço de custo (INV-011); o dono pede outro. Política `short`: um pedido esperando por vez.
 */
import { RetentionFlow } from '@homefy/contracts/agents';
import type { QueueSpec } from '@homefy/db';
import { z } from 'zod';

export const RETENTION_QUEUES = {
  draft: 'retention.draft',
  /** Sinais da loja (M12; ADR-055 §6; T-1211): o agendador consome cada `store.signal.received` e, se é dúvida pré-venda, escreve o rascunho de resposta. */
  signal: 'retention.signal',
} as const;

export const RETENTION_QUEUE_SPECS: readonly QueueSpec[] = [
  { name: RETENTION_QUEUES.draft, policy: 'short', retryLimit: 0, expireInSeconds: 1_800 },
  // Como as outras filas de evento do despachante: tenta de novo (o evento existe no Ledger), sem duplicar (um rascunho por sinal).
  { name: RETENTION_QUEUES.signal, retryLimit: 5, retryDelaySeconds: 10, expireInSeconds: 600 },
];

export const RetentionDraftJob = z.strictObject({
  flow: RetentionFlow,
  /** Identifica o pedido: o mesmo pedido não escreve duas versões. */
  requestId: z.uuid(),
  /** O tema da campanha (T-729): só em `campaign`. Texto do DONO. */
  brief: z.string().min(3).max(500).optional(),
});
export type RetentionDraftJob = z.infer<typeof RetentionDraftJob>;
