/**
 * O SSE não carrega estado: cada evento só diz QUAIS consultas reler (IMPLEMENTATION.md §11.3). Uma única fonte de
 * verdade, a API. A tabela abaixo é a da Especificação; `ledger` e `overview` entram sempre porque o Núcleo mostra o
 * pulso do Ledger e o feed.
 */
import type { EventType, StreamEvent } from '@homefy/contracts';

export type QueryKey = readonly unknown[];

/** Em `BY_TYPE`, `'product'` quer dizer "o produto do evento" e `'product:*'`, "o detalhe de todo produto". */
const BY_TYPE: Partial<Record<EventType, readonly string[]>> = {
  // M1: o sincronizador mexeu no catálogo (carga, reconciliação noturna ou um produto): relê o Pipeline e os detalhes.
  'catalog.synced': ['products', 'product:*'],
  'product.stage.changed': ['products', 'product'],
  'run.control_requested': ['products', 'product'],
  'fact.verified': ['product'],
  'artifact.created': ['products', 'product'],
  'audit.verdict': ['products', 'product'],
  // M2-g: a política decide, o dono responde e o prazo vence; cada um mexe na fila de Decisões e no produto do cartão.
  'proposal.created': ['product'],
  'policy.decided': ['approvals', 'product'],
  'approval.requested': ['approvals', 'product'],
  'approval.decided': ['approvals', 'products', 'product'],
  'approval.expired': ['approvals', 'products', 'product'],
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
  // O Pipeline mostra o estado da última sincronização: uma queda ou recuperação dela chega como `health.*`.
  'health.degraded': ['governance', 'products'],
  'health.recovered': ['governance', 'products'],
};

export function invalidationsFor(event: Pick<StreamEvent, 'type' | 'subject'>): QueryKey[] {
  const keys: QueryKey[] = [['ledger'], ['overview']];
  for (const name of BY_TYPE[event.type] ?? []) {
    if (name === 'product') {
      if (event.subject.type === 'product') keys.push(['product', event.subject.id]);
    } else if (name === 'product:*') {
      keys.push(['product']);
    } else {
      keys.push([name]);
    }
  }
  return keys;
}
