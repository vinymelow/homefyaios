import { EVENT_TYPES, EVENTS, type EventType, type StreamEvent } from '@homefy/contracts';
import { describe, expect, it } from 'vitest';
import { actorLabel, describeEvent } from '../lib/describe-event';

const SUBJECT_ID = 'sujeito-1';

function eventOf(
  type: EventType,
  payload: Record<string, unknown> = EVENTS[type].example as Record<string, unknown>,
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

  it('usa o assunto quando o payload não traz o nome', () => {
    expect(describeEvent(eventOf('product.stage.changed')).text).toBe(
      `Produto ${SUBJECT_ID}: SUBMITTED → INTAKE (playbook PLB-SALES-001 iniciado)`,
    );
    expect(
      describeEvent(
        eventOf('product.stage.changed', { from: null, to: 'SUBMITTED', reason: 'envio' }),
      ).text,
    ).toContain('início → SUBMITTED');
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
