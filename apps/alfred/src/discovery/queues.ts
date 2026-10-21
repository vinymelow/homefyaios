/**
 * A fila do lote de descoberta (M5a; ADR-044 §2, G-154). Quem enfileira: o `alfred-scheduler` (domingo) e o `alfred-api` (lote
 * manual); quem consome: o `alfred-agents`, o único processo com a credencial de leitura do WinningHunter (INV-001).
 *
 * SEM TENTATIVA AUTOMÁTICA (`retryLimit: 0`): o lote gasta crédito do plano; repetir sozinho em caso de falha seria um laço de custo
 * (INV-011). Quem falha fecha o lote com o motivo, e o dono pede outro. Política `short`: no máximo um job esperando por vez.
 */
import { z } from 'zod';
import type { QueueSpec } from '@homefy/db';

export const DISCOVERY_QUEUES = { batch: 'discovery.batch' } as const;

export const DISCOVERY_QUEUE_SPECS: readonly QueueSpec[] = [
  { name: DISCOVERY_QUEUES.batch, policy: 'short', retryLimit: 0, expireInSeconds: 3_600 },
];

/** O pedido de um lote. O `query` é DADO do dono (INV-004), nunca instrução. */
export const DiscoveryJob = z.strictObject({
  trigger: z.enum(['weekly', 'manual']),
  /** Identifica o pedido: a mesma ocorrência não abre dois lotes (o agendador manda `dueAt`; a API, `requestId`). */
  dueAt: z.iso.datetime().optional(),
  requestId: z.uuid().optional(),
  query: z.string().trim().min(1).max(200).optional(),
});
export type DiscoveryJob = z.infer<typeof DiscoveryJob>;
