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

  it('os consumidores são o catálogo (M1), o orquestrador, o motor de políticas (M2), o executor (M3), os canais do WhatsApp (M4), o motor de criativos (M5), o vigia da lição (M11) e o vigia social (M15)', () => {
    expect(queuesOf(SUBSCRIPTIONS)).toEqual([
      'catalog.inventory.sync',
      'catalog.product.sync',
      'channels.inbound',
      'channels.outbound',
      'creatives.advance',
      'executor.run',
      'learning.events',
      'orchestrator.events',
      'policy.evaluate',
      'retention.signal',
      'social.comment',
      'social.posts',
    ]);
    const withConsumers = Object.entries(SUBSCRIPTIONS)
      .filter(([, subs]) => subs.length > 0)
      .map(([type]) => type)
      .sort();
    expect(withConsumers).toEqual([
      'action.failed',
      'action.rolled_back',
      'action.succeeded',
      'ads.plan.requested',
      'agent.task.finished',
      'approval.decided',
      'approval.expired',
      'approval.requested',
      'creative.audited',
      'creative.checked',
      'creative.failed',
      'creative.ready',
      'creative.reviewed',
      'creatives.requested',
      'health.degraded',
      'health.recovered',
      'killswitch.changed',
      'limit.breached',
      'message.received',
      'page.published',
      'policy.decided',
      'product.submitted',
      'proposal.created',
      'retention.draft.pasted',
      'run.control_requested',
      'shopify.inventory.updated',
      'shopify.product.created',
      'shopify.product.updated',
      'social.comment.received',
      'social.post.linked',
      'social.posts.sync_requested',
      'store.signal.received',
    ]);
  });

  it('o motor de criativos (M5-g) escuta só o vídeo que o X5 guardou e o fim das tarefas de agente (que ele filtra pelo Auditor de vídeo)', () => {
    const judge = (type: keyof typeof SUBSCRIPTIONS) =>
      SUBSCRIPTIONS[type].some(
        (s) => s.name === 'creatives-judge' && s.queue === 'creatives.advance',
      );
    const listening = Object.keys(SUBSCRIPTIONS).filter((t) =>
      judge(t as keyof typeof SUBSCRIPTIONS),
    );
    expect(listening.sort()).toEqual(['agent.task.finished', 'creative.ready']);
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
      // M3 (G-70): o orquestrador sabe quando a escrita terminou, falhou ou foi revertida.
      'action.succeeded',
      'action.failed',
      'action.rolled_back',
      // M5 (ADR-041): o pedido de criativos, o início automático depois de publicar e tudo o que acontece com um vídeo.
      'creatives.requested',
      'page.published',
      'creative.ready',
      'creative.checked',
      'creative.audited',
      'creative.reviewed',
      'creative.failed',
    ] as const) {
      expect(orchestrator(type), type).toBe(true);
    }
    expect(SUBSCRIPTIONS['proposal.created']).toEqual([
      { name: 'policy-evaluate', queue: 'policy.evaluate' },
    ]);
  });

  it('a mensagem do dono vai só para a entrada dos canais (ADR-039, ponto 3): nenhum outro consumidor lê o que o dono escreveu', () => {
    expect(SUBSCRIPTIONS['message.received']).toEqual([
      { name: 'channels-inbound', queue: 'channels.inbound' },
    ]);
    expect(SUBSCRIPTIONS['message.sent']).toEqual([]);
  });

  it('o planejador de avisos recebe só o que o dono precisa saber (ADR-039 ponto 4) — e nunca a mensagem que ele mesmo escreveu', () => {
    const planner = Object.entries(SUBSCRIPTIONS)
      .filter(([, subs]) => subs.some((s) => s.queue === 'channels.outbound'))
      .map(([type]) => type)
      .sort();
    expect(planner).toEqual([
      'action.failed',
      'action.rolled_back',
      'action.succeeded',
      'approval.decided',
      'approval.expired',
      'approval.requested',
      'health.degraded',
      'health.recovered',
      'killswitch.changed',
      'limit.breached',
      // M12 (ADR-054 ponto 6): a liberação automática de uma regra `auto_notice` vira "Automático: …" (ads.pause).
      'policy.decided',
    ]);
    // o que o planejador dispara não volta para ele: nenhum laço (a mensagem enviada e a recebida não o acordam)
    expect(SUBSCRIPTIONS['message.sent']).toEqual([]);
    expect(SUBSCRIPTIONS['message.received'].some((s) => s.queue === 'channels.outbound')).toBe(
      false,
    );
  });

  it('o executor só recebe o que libera uma proposta: a decisão da política e a resposta do dono (ADR-036, ponto 1)', () => {
    const executor = Object.entries(SUBSCRIPTIONS)
      .filter(([, subs]) => subs.some((s) => s.queue === 'executor.run'))
      .map(([type]) => type)
      .sort();
    expect(executor).toEqual(['approval.decided', 'policy.decided']);
    expect(SUBSCRIPTIONS['policy.decided']).toContainEqual({
      name: 'executor-run',
      queue: 'executor.run',
    });
  });
});
