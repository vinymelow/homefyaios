import { EVENT_TYPES, EVENTS, type EventType, type StreamEvent } from '@homefy/contracts';
import { EVENT_EXAMPLES } from '@homefy/contracts/event-examples';
import { describe, expect, it } from 'vitest';
import { actorLabel, describeEvent } from '../lib/describe-event';

const SUBJECT_ID = 'sujeito-1';

function eventOf(
  type: EventType,
  payload: Record<string, unknown> = EVENT_EXAMPLES[type] as Record<string, unknown>,
): StreamEvent {
  return {
    seq: 1,
    id: '0197a5c0-0000-7000-8000-000000000001',
    type,
    ts: '2026-10-10T12:00:00.000Z',
    subject: { type: EVENTS[type].subjects[0] ?? 'unknown', id: SUBJECT_ID },
    actor: EVENTS[type].actors[0] ?? 'system',
    correlationId: '0197a5c0-0000-7000-8000-000000000002',
    payload,
  };
}

describe('describeEvent', () => {
  it.each(EVENT_TYPES)('%s vira uma frase em português, sem dado cru', (type) => {
    const { text } = describeEvent(eventOf(type));
    expect(text.length).toBeGreaterThan(8);
    for (const garbage of ['[object', 'undefined', 'NaN', 'null', '{"', '=>'])
      expect(text).not.toContain(garbage);
  });

  it('dinheiro em dólar no formato pt-BR, a partir de centavos inteiros', () => {
    expect(describeEvent(eventOf('shopify.order.paid')).text).toBe(
      'Pedido pago: US$ 49,98 em 1 item',
    );
    expect(describeEvent(eventOf('creative.ready')).text).toBe('Criativo pronto · custo US$ 1,26');
    expect(describeEvent(eventOf('agent.task.finished')).text).toBe(
      'A1 terminou: concluída · custo US$ 0,0845',
    );
  });

  it('kill switch: subir é alerta; descer é neutro; os níveis têm nome', () => {
    const raised = describeEvent(eventOf('killswitch.changed'));
    expect(raised).toEqual({
      text: 'Kill switch: Normal → Anúncios pausados · gasto por hora acima do teto',
      tone: 'alert',
    });
    const lowered = describeEvent(
      eventOf('killswitch.changed', { from: 3, to: 0, reason: 'causa corrigida' }),
    );
    expect(lowered.tone).toBe('neutral');
    expect(lowered.text).toBe('Kill switch: Parado → Normal · causa corrigida');
  });

  it('o tom acompanha a gravidade', () => {
    expect(describeEvent(eventOf('limit.breached')).tone).toBe('alert');
    expect(describeEvent(eventOf('action.failed')).tone).toBe('alert');
    expect(describeEvent(eventOf('health.degraded')).tone).toBe('warn');
    expect(describeEvent(eventOf('audit.verdict')).tone).toBe('warn'); // BLOCK no exemplo
    expect(describeEvent(eventOf('approval.expired')).tone).toBe('warn');
    expect(describeEvent(eventOf('catalog.synced')).tone).toBe('neutral');
    expect(
      describeEvent(
        eventOf('audit.verdict', {
          verdict: 'PASS',
          issues: [],
          artifactId: '0197a5c0-0000-7000-8000-000000000003',
        }),
      ).tone,
    ).toBe('neutral');
  });

  it('M1: o catálogo diz quem sincronizou e, sem diferença, diz isso', () => {
    const synced = (id: string, diff: Record<string, number>) =>
      describeEvent({
        ...eventOf('catalog.synced', { productsTotal: 68, diff }),
        subject: { type: 'catalog', id },
      }).text;

    expect(synced('shopify:full', { created: 68, updated: 0, removed: 0 })).toBe(
      'Carga do catálogo: 68 produtos (68 novos, 0 atualizados, 0 removidos)',
    );
    expect(synced('shopify:reconcile', { created: 0, updated: 0, removed: 0 })).toBe(
      'Reconciliação noturna: 68 produtos, nenhuma diferença',
    );
    expect(synced('shopify:reconcile', { created: 0, updated: 2, removed: 1 })).toBe(
      'Reconciliação noturna: 68 produtos (0 novos, 2 atualizados, 1 removidos)',
    );
    expect(synced('shopify:product', { created: 0, updated: 1, removed: 0 })).toContain(
      'Produto sincronizado',
    );
    expect(synced('c-1', { created: 0, updated: 0, removed: 0 })).toContain(
      'Catálogo sincronizado',
    );
  });

  it('M1: os avisos da Shopify mostram o número do recurso, não o GID inteiro', () => {
    const e = {
      ...eventOf('shopify.product.updated'),
      subject: { type: 'product', id: 'gid://shopify/Product/8100000000008' },
    };
    expect(describeEvent(e).text).toBe('Shopify: produto atualizado (#8100000000008)');
    const c = {
      ...eventOf('shopify.product.created'),
      subject: { type: 'product', id: 'gid://shopify/Product/9' },
    };
    expect(describeEvent(c).text).toBe('Shopify: produto novo (#9)');
  });

  it('M2: a resposta do orquestrador ao pedido do dono: cumprido é neutro; recusado avisa e diz por quê', () => {
    const runId = '0197a5c0-0000-7000-8000-00000000abcd';
    const done = describeEvent(
      eventOf('run.control_resolved', { runId, command: 'cancel', applied: true, reason: null }),
    );
    expect(done).toEqual({
      text: 'Pedido cumprido: a execução 0197a5c0 foi cancelada',
      tone: 'neutral',
    });
    expect(
      describeEvent(
        eventOf('run.control_resolved', { runId, command: 'retry', applied: true, reason: null }),
      ).text,
    ).toContain('foi refeita');

    const refused = describeEvent(
      eventOf('run.control_resolved', {
        runId,
        command: 'retry',
        applied: false,
        reason: 'cost_cap',
      }),
    );
    expect(refused.tone).toBe('warn');
    expect(refused.text).toBe(
      'Pedido de repetir recusado: ela parou no teto de custo, e repetir gastaria de novo (confira o custo antes)',
    );
  });

  it('M5a: a descoberta fala curto — abriu, achou, fechou (e avisa quando vem menor)', () => {
    expect(describeEvent(eventOf('discovery.batch.opened')).text).toBe(
      'Descoberta: busca semanal aberta (alvo 10)',
    );
    const found = describeEvent(eventOf('discovery.candidate.found'));
    expect(found.text).toBe('Descoberta achou: Collapsible Silicone Colander — nota 82');
    expect(found.tone).toBe('neutral');
    expect(
      describeEvent(
        eventOf('discovery.candidate.found', {
          candidateId: '0197a5c0-0000-7000-8000-000000000004',
          title: 'Mystery Gadget',
          status: 'needs_data',
          score: null,
          reason: 'falta o custo',
        }),
      ).tone,
    ).toBe('warn');
    expect(describeEvent(eventOf('discovery.candidate.selected')).text).toBe(
      'Você escolheu na Descoberta: Collapsible Silicone Colander',
    );
    expect(
      describeEvent(
        eventOf('discovery.candidate.selected', {
          ...EVENT_EXAMPLES['discovery.candidate.selected'],
          unitCostCents: null,
        }),
      ).text,
    ).toBe(
      'Você escolheu na Descoberta: Collapsible Silicone Colander (sem custo: o A1 vai pedir)',
    );
    expect(describeEvent(eventOf('discovery.batch.closed')).text).toBe(
      'Descoberta fechou: 10 recomendados de 12',
    );
    const short = describeEvent(
      eventOf('discovery.batch.closed', {
        status: 'closed',
        found: 4,
        recommended: 4,
        shortReason: 'crédito do plano acabou',
      }),
    );
    expect(short.tone).toBe('warn');
    expect(short.text).toContain('crédito do plano acabou');
    expect(
      describeEvent(
        eventOf('discovery.batch.closed', {
          status: 'failed',
          found: 0,
          recommended: 0,
          shortReason: 'a fonte caiu',
        }),
      ).tone,
    ).toBe('alert');
  });

  it('M2: o dono que confirma um fato aparece com a chave do fato', () => {
    const { text, tone } = describeEvent(eventOf('fact.verified'));
    expect(text).toMatch(/^Você confirmou o fato \S+$/);
    expect(tone).toBe('neutral');
  });

  it('usa o assunto quando o payload não traz o nome', () => {
    expect(describeEvent(eventOf('product.stage.changed')).text).toBe(
      `Produto ${SUBJECT_ID}: SUBMITTED → INTAKE (playbook PLB-SALES-001 iniciado)`,
    );
    expect(
      describeEvent(
        eventOf('product.stage.changed', { from: null, to: 'SUBMITTED', reason: 'envio' }),
      ).text,
    ).toContain('Produto novo no pipeline (Enviado): envio');
  });

  it('payload que não bate com o contrato cai numa linha genérica, nunca mostra o dado cru', () => {
    const broken = eventOf('shopify.order.paid', { totalCents: 'barato', segredo: 'xyz' });
    const { text, tone } = describeEvent(broken);
    expect(text).toBe(`Evento shopify.order.paid (order:${SUBJECT_ID})`);
    expect(tone).toBe('neutral');
    expect(text).not.toContain('xyz');
  });

  it('o singular e o plural saem certos', () => {
    expect(
      describeEvent(
        eventOf('audit.verdict', {
          verdict: 'REWORK',
          issues: [],
          artifactId: '0197a5c0-0000-7000-8000-000000000003',
        }),
      ).text,
    ).toContain('(0 problemas)');
  });
});

describe('actorLabel', () => {
  it('traduz os atores conhecidos e simplifica os de processo', () => {
    expect(actorLabel('operator')).toBe('Você');
    expect(actorLabel('system')).toBe('Sistema');
    expect(actorLabel('agent:A5')).toBe('A5');
    expect(actorLabel('engine:E2')).toBe('E2');
    expect(actorLabel('executor:X1')).toBe('X1');
    expect(actorLabel('shopify')).toBe('Shopify');
  });
});
