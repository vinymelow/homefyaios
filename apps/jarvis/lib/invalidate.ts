/**
 * O SSE não carrega estado: cada evento só diz QUAIS consultas reler (IMPLEMENTATION.md §11.3). Uma única fonte de
 * verdade, a API. A tabela abaixo é a da Especificação; `ledger` e `overview` entram sempre porque o Núcleo mostra o
 * pulso do Ledger e o feed.
 */
import type { EventType, StreamEvent } from '@homefy/contracts';

export type QueryKey = readonly unknown[];

const BY_TYPE: Partial<Record<EventType, readonly string[]>> = {
  'product.stage.changed': ['products', 'product'],
  'artifact.created': ['products', 'product'],
  'audit.verdict': ['products', 'product'],
  'approval.requested': ['approvals'],
  'approval.decided': ['approvals'],
  'approval.expired': ['approvals'],
  'action.started': ['ads', 'product'],
  'action.succeeded': ['ads', 'product'],
  'action.failed': ['ads', 'product'],
  'action.rolled_back': ['ads', 'product'],
  'ad.created_paused': ['ads', 'product'],
  'ad.activated': ['ads', 'product'],
  'ad.paused': ['ads', 'product'],
  'metrics.ingested': ['ads'],
  'agent.task.finished': ['costs', 'product'],
  'killswitch.changed': ['governance'],
  'limit.breached': ['governance'],
  'health.degraded': ['governance'],
  'health.recovered': ['governance'],
};

export function invalidationsFor(event: Pick<StreamEvent, 'type' | 'subject'>): QueryKey[] {
  const keys: QueryKey[] = [['ledger'], ['overview']];
  for (const name of BY_TYPE[event.type] ?? []) {
    if (name === 'product') {
      if (event.subject.type === 'product') keys.push(['product', event.subject.id]);
    } else {
      keys.push([name]);
    }
  }
  return keys;
}
