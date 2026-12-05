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

  it.each([
    'product.submitted',
    'product.stage.changed',
    'run.control_requested',
    'run.control_resolved',
  ])('%s relê o Pipeline e o detalhe DAQUELE produto', (type) => {
    expect(keys(type)).toEqual(expect.arrayContaining(['["products"]', '["product","p-9"]']));
  });

  it.each([
    'discovery.batch.opened',
    'discovery.candidate.found',
    'discovery.candidate.selected',
    'discovery.batch.closed',
  ])('%s relê o lote da Descoberta', (type) => {
    expect(keys(type, { type: 'discovery_batch', id: 'b-1' })).toContain('["discovery"]');
  });

  it('um fato confirmado relê o detalhe do produto dele', () => {
    expect(keys('fact.verified')).toContain('["product","p-9"]');
  });

  // O assunto destes eventos é a tarefa, o artefato, a proposta ou o cartão: o payload não diz de que produto são, então o
  // Jarvis relê o detalhe de todo produto (prefixo `["product"]`). Com a chave do produto o detalhe NUNCA seria relido.
  it.each([
    ['agent.task.started', 'agent_task'],
    ['agent.task.finished', 'agent_task'],
    ['artifact.created', 'artifact'],
    ['audit.verdict', 'artifact'],
    ['proposal.created', 'proposal'],
    ['policy.decided', 'proposal'],
    ['approval.requested', 'approval'],
    ['approval.decided', 'approval'],
    ['approval.expired', 'approval'],
    ['action.started', 'action'],
    ['action.succeeded', 'action'],
    ['action.failed', 'action'],
    ['action.rolled_back', 'action'],
    ['ad.created_paused', 'ad_entity'],
    ['ad.activated', 'ad_entity'],
    ['ad.paused', 'ad_entity'],
  ])('%s (assunto %s) relê o detalhe de todo produto', (type, subjectType) => {
    const k = keys(type, { type: subjectType, id: 'x-1' });
    expect(k).toContain('["product"]');
    expect(k.some((key) => key.startsWith('["product","'))).toBe(false);
  });

  it.each(['artifact.created', 'audit.verdict'])('%s relê também o Pipeline', (type) => {
    expect(keys(type, { type: 'artifact', id: 'a-1' })).toContain('["products"]');
  });

  it.each([
    'approval.requested',
    'approval.decided',
    'approval.expired',
    'policy.decided',
    'action.started',
    'action.succeeded',
    'action.failed',
    'action.rolled_back',
  ])('%s relê as decisões (o cartão mostra o andamento)', (type) => {
    expect(keys(type, { type: 'approval', id: 'ap-1' })).toContain('["approvals"]');
  });

  it.each(['approval.decided', 'approval.expired'])(
    '%s relê o Pipeline (a proposta decidida muda o estado do produto)',
    (type) => {
      expect(keys(type, { type: 'approval', id: 'ap-1' })).toContain('["products"]');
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
  ])('%s relê anúncios', (type) => {
    expect(keys(type, { type: 'action', id: 'a-1' })).toContain('["ads"]');
  });

  it('a página no ar (page.published) relê as decisões, o Pipeline e o detalhe de todo produto (M3)', () => {
    const k = keys('page.published', { type: 'product', id: 'p-9' });
    expect(k).toEqual(expect.arrayContaining(['["approvals"]', '["products"]', '["product"]']));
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
    expect(keys('agent.task.finished', { type: 'agent_task', id: 't-1' })).toEqual(
      expect.arrayContaining(['["costs"]', '["product"]']),
    );
  });

  it.each(['killswitch.changed', 'limit.breached', 'health.degraded', 'health.recovered'])(
    '%s relê a governança',
    (type) => {
      expect(keys(type)).toContain('["governance"]');
    },
  );

  it('a chave de UM produto só vale quando o assunto é um produto (o id de outro assunto nunca vira id de produto)', () => {
    for (const type of ['action.succeeded', 'artifact.created', 'approval.decided']) {
      const k = keys(type, { type: 'action', id: 'a-1' });
      expect(k).not.toContain('["product","a-1"]');
      expect(k.some((key) => key.startsWith('["product","'))).toBe(false);
    }
  });

  it.each(['message.received', 'message.sent', 'briefing.sent'])(
    '%s relê a gaveta da conversa com o Alfred (M4)',
    (type) => {
      expect(keys(type, { type: 'message', id: 'm-1' })).toEqual([
        '["ledger"]',
        '["overview"]',
        '["messages"]',
      ]);
    },
  );

  it('um evento sem regra própria só relê o básico (a voz já vem no bloco `channels` do Núcleo)', () => {
    expect(keys('voice.session.started', { type: 'voice_call', id: 'c-1' })).toEqual([
      '["ledger"]',
      '["overview"]',
    ]);
  });

  it('um teto novo relê a tela dos tetos, a governança e o Painel (as taxas mudam a margem; ADR-069)', () => {
    expect(keys('limit.changed', { type: 'limit', id: 'ai.video_max_cents' })).toEqual([
      '["ledger"]',
      '["overview"]',
      '["limits"]',
      '["governance"]',
      '["dashboard"]',
    ]);
  });

  it('um pedido pago ou um reembolso relê o Painel (ADR-069)', () => {
    for (const type of ['shopify.order.paid', 'shopify.refund.created'] as const) {
      expect(keys(type, { type: 'order', id: 'gid://shopify/Order/1' })).toContain('["dashboard"]');
    }
    expect(keys('metrics.ingested', { type: 'metrics', id: 'm1' })).toContain('["dashboard"]');
  });

  it.each([
    'creative.planned',
    'creative.ready',
    'creative.checked',
    'creative.audited',
    'creative.reviewed',
    'creative.failed',
  ])(
    '%s relê TODAS as consultas de criativos (resumo, lista, detalhe e relatório) (M5)',
    (type) => {
      expect(keys(type, { type: 'creative', id: 'v-1' })).toContain('["creatives"]');
    },
  );

  it('o pedido de uma rodada relê os criativos e o produto que o pediu (M5)', () => {
    expect(keys('creatives.requested')).toEqual(
      expect.arrayContaining(['["creatives"]', '["products"]', '["product","p-9"]']),
    );
  });

  it.each(['artifact.created', 'creative.ready', 'creative.reviewed', 'creative.failed'])(
    '%s relê a Biblioteca (M5b, T-530)',
    (type) => {
      expect(keys(type, { type: 'artifact', id: 'a-1' })).toContain('["library"]');
    },
  );

  it('o custo do vídeo e o do Auditor atualizam os custos; o evento do vídeo não vira id de produto', () => {
    expect(keys('creative.ready', { type: 'creative', id: 'v-1' })).toContain('["costs"]');
    const k = keys('creative.reviewed', { type: 'creative', id: 'v-1' });
    expect(k.some((key) => key.startsWith('["product","'))).toBe(false);
  });
});
