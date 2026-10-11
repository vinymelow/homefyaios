/**
 * O mapa de assinaturas decide quem recebe cada evento; um tipo sem entrada seria um evento sem decisão (INV-022).
 */
import { EVENT_TYPES } from '@homefy/contracts';
import { describe, expect, it } from 'vitest';
import { makeSubscriptions, queuesOf, SUBSCRIPTIONS } from '../../src/ledger/subscriptions';

describe('assinaturas', () => {
  it('todo tipo do catálogo tem entrada, vazia se ninguém o consome', () => {
    const subs = makeSubscriptions({ 'catalog.synced': [{ name: 'x', queue: 'q.x' }] });
    expect(Object.keys(subs).sort()).toEqual([...EVENT_TYPES].sort());
    expect(subs['catalog.synced']).toEqual([{ name: 'x', queue: 'q.x' }]);
    expect(subs['shopify.order.paid']).toEqual([]);
  });

  it('as filas citadas saem sem repetição e em ordem estável', () => {
    const subs = makeSubscriptions({
      'shopify.order.paid': [
        { name: 'b', queue: 'q.b' },
        { name: 'a', queue: 'q.a' },
      ],
      'catalog.synced': [{ name: 'a2', queue: 'q.a' }],
    });
    expect(queuesOf(subs)).toEqual(['q.a', 'q.b']);
  });

  it('no M2 os consumidores são o catálogo (M1), o orquestrador e o motor de políticas', () => {
    expect(queuesOf(SUBSCRIPTIONS)).toEqual([
      'catalog.inventory.sync',
      'catalog.product.sync',
      'orchestrator.events',
      'policy.evaluate',
    ]);
    const withConsumers = Object.entries(SUBSCRIPTIONS)
      .filter(([, subs]) => subs.length > 0)
      .map(([type]) => type)
      .sort();
    expect(withConsumers).toEqual([
      'agent.task.finished',
      'approval.decided',
      'approval.expired',
      'policy.decided',
      'product.submitted',
      'proposal.created',
      'run.control_requested',
      'shopify.inventory.updated',
      'shopify.product.created',
      'shopify.product.updated',
    ]);
  });

  it('o orquestrador recebe os eventos que andam uma execução; o motor de políticas, só as propostas novas', () => {
    const orchestrator = (type: keyof typeof SUBSCRIPTIONS) =>
      SUBSCRIPTIONS[type].some((s) => s.queue === 'orchestrator.events');
    for (const type of [
      'product.submitted',
      'agent.task.finished',
      'policy.decided',
      'approval.decided',
      'approval.expired',
      'run.control_requested',
    ] as const) {
      expect(orchestrator(type), type).toBe(true);
    }
    expect(SUBSCRIPTIONS['proposal.created']).toEqual([
      { name: 'policy-evaluate', queue: 'policy.evaluate' },
    ]);
  });
});
