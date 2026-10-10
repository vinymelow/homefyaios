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

  it('no M0 não há consumidores: só a infraestrutura', () => {
    expect(queuesOf(SUBSCRIPTIONS)).toEqual([]);
  });
});
