import { EVENT_TYPES } from '@homefy/contracts';
import { describe, expect, it } from 'vitest';
import { invalidationsFor } from '../lib/invalidate';

const keys = (type: string, subject = { type: 'product', id: 'p-9' }) =>
  invalidationsFor({ type: type as never, subject }).map((k) => JSON.stringify(k));

describe('invalidationsFor (tabela da Especificação §11.3)', () => {
  it('todo evento relê o feed e o Núcleo', () => {
    for (const type of EVENT_TYPES) {
      const k = keys(type);
      expect(k).toContain('["ledger"]');
      expect(k).toContain('["overview"]');
    }
  });

  it.each(['product.stage.changed', 'artifact.created', 'audit.verdict'])(
    '%s relê o pipeline e o produto',
    (type) => {
      expect(keys(type)).toEqual(expect.arrayContaining(['["products"]', '["product","p-9"]']));
    },
  );

  it.each(['approval.requested', 'approval.decided', 'approval.expired', 'policy.decided'])(
    '%s relê as aprovações',
    (type) => {
      expect(keys(type)).toContain('["approvals"]');
    },
  );

  it.each([
    'proposal.created',
    'policy.decided',
    'approval.requested',
    'approval.decided',
    'approval.expired',
    'fact.verified',
  ])('M2: %s relê o detalhe do produto do cartão', (type) => {
    expect(keys(type)).toContain('["product","p-9"]');
  });

  it.each(['approval.decided', 'approval.expired'])(
    'M2: %s relê o Pipeline (a proposta decidida muda o estado do produto)',
    (type) => {
      expect(keys(type)).toContain('["products"]');
    },
  );

  it.each([
    'action.started',
    'action.succeeded',
    'action.failed',
    'action.rolled_back',
    'ad.created_paused',
    'ad.activated',
    'ad.paused',
  ])('%s relê anúncios e o produto', (type) => {
    expect(keys(type)).toEqual(expect.arrayContaining(['["ads"]', '["product","p-9"]']));
  });

  it('o catálogo sincronizado relê o Pipeline e o detalhe de TODO produto (M1)', () => {
    const k = keys('catalog.synced', { type: 'catalog', id: 'shopify:reconcile' });
    expect(k).toEqual(expect.arrayContaining(['["products"]', '["product"]']));
  });

  it('a queda ou a recuperação de um componente relê o Pipeline (o estado da sincronização mora lá)', () => {
    expect(keys('health.degraded', { type: 'component', id: 'catalog-sync' })).toContain(
      '["products"]',
    );
    expect(keys('health.recovered', { type: 'component', id: 'catalog-sync' })).toContain(
      '["products"]',
    );
  });

  it('métricas relêem anúncios; tarefa de agente relê custos', () => {
    expect(keys('metrics.ingested')).toContain('["ads"]');
    expect(keys('agent.task.finished')).toEqual(
      expect.arrayContaining(['["costs"]', '["product","p-9"]']),
    );
  });

  it.each(['killswitch.changed', 'limit.breached', 'health.degraded', 'health.recovered'])(
    '%s relê a governança',
    (type) => {
      expect(keys(type)).toContain('["governance"]');
    },
  );

  it('a chave do produto só vale quando o assunto é um produto', () => {
    expect(keys('action.succeeded', { type: 'action', id: 'a-1' })).not.toContain(
      '["product","a-1"]',
    );
    expect(
      keys('action.succeeded', { type: 'action', id: 'a-1' }).some((k) =>
        k.startsWith('["product"'),
      ),
    ).toBe(false);
  });

  it('um evento sem regra própria só relê o básico', () => {
    expect(keys('briefing.sent')).toEqual(['["ledger"]', '["overview"]']);
  });
});
