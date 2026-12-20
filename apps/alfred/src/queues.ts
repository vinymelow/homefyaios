/**
 * Todas as filas da Alfred num lugar só: o `alfred migrate` as cria (com a política de tentativas) e cada processo confere,
 * ao subir, que elas existem. Fila nova = uma linha aqui; sem isso o worker não sobe (`assertQueues`).
 */
import type { QueueSpec } from '@homefy/db';
import { ADS_QUEUE_SPECS } from './ads/queues';
import { CHANNEL_QUEUE_SPECS } from './channels/queues';
import { CREDENTIAL_QUEUE_SPECS } from './credentials/queues';
import { DREAMINA_QUEUE_SPECS } from './credentials/dreamina-queue';
import { CREATIVE_QUEUE_SPECS } from './creatives/queues';
import { DISCOVERY_QUEUE_SPECS } from './discovery/queues';
import { INSIGHT_QUEUE_SPECS } from './insights/queues';
import { LEARNING_QUEUE_SPECS } from './learning/queues';
import { RETENTION_QUEUE_SPECS } from './retention/queues';
import { SOCIAL_QUEUE_SPECS } from './social/queues';
import { CATALOG_QUEUE_SPECS } from './jobs/catalog/queues';
import { EXECUTOR_QUEUE_SPECS } from './executors/queues';
import { queuesOf, SUBSCRIPTIONS } from './ledger/subscriptions';
import { ORCHESTRATOR_QUEUE_SPECS } from './orchestrator/queues';

/** Filas com política própria de tentativas (as de cada módulo). */
const SPECS: readonly QueueSpec[] = [
  ...ADS_QUEUE_SPECS,
  ...CATALOG_QUEUE_SPECS,
  ...ORCHESTRATOR_QUEUE_SPECS,
  ...EXECUTOR_QUEUE_SPECS,
  ...CHANNEL_QUEUE_SPECS,
  ...CREATIVE_QUEUE_SPECS,
  ...CREDENTIAL_QUEUE_SPECS,
  ...DREAMINA_QUEUE_SPECS,
  ...DISCOVERY_QUEUE_SPECS,
  ...INSIGHT_QUEUE_SPECS,
  ...RETENTION_QUEUE_SPECS,
  ...SOCIAL_QUEUE_SPECS,
  ...LEARNING_QUEUE_SPECS,
];

/**
 * Toda fila que existe: as dos módulos acima e as citadas nas assinaturas do Ledger (as que não têm política própria
 * ficam com o padrão do pg-boss). Em ordem alfabética, para a saída do migrador ser estável.
 */
export function allQueueSpecs(): QueueSpec[] {
  const byName = new Map<string, QueueSpec>(SPECS.map((q) => [q.name, q]));
  for (const name of queuesOf(SUBSCRIPTIONS)) if (!byName.has(name)) byName.set(name, { name });
  return [...byName.values()].sort((a, b) => (a.name < b.name ? -1 : 1));
}
