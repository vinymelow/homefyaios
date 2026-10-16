/**
 * Quando o cartão vai ao WhatsApp (ADR-039 ponto 6; G-78, G-79): função pura, o tempo testado sem esperar nada.
 *   T-405   cartão crítico ignora cota e silêncio; o normal vai na janela do briefing, dentro da cota, fora do silêncio;
 *   INV-010 todos os horários no relógio do dono (Europe/Lisbon), inclusive na virada do horário de verão;
 *   INV-011 o que não coube fica só no Jarvis — e sem resposta no prazo, nada acontece.
 */
import { describe, expect, it } from 'vitest';
import { afterQuietHours, planCardPush, type CardPlanInput } from '../../src/channels/plan';

const LIMITS = {
  ownerTimeZone: 'Europe/Lisbon',
  cardsPerDayMax: 5,
  quietHours: { from: '23:00', to: '08:00' },
  briefingTimes: ['08:30', '20:00'] as const,
};
function plan(over: Partial<CardPlanInput> & Pick<CardPlanInput, 'now' | 'expiresAt'>) {
  return planCardPush({
    critical: false,
    wantsWhatsapp: true,
    limits: LIMITS,
    expiryLeadMinutes: 60,
    usedOnDay: () => 0,
    ...over,
  });
}

describe('o cartão crítico (G-78)', () => {
  it('sai na hora, mesmo no silêncio e com a cota estourada', () => {
    const p = plan({
      now: new Date('2026-10-16T00:30:00Z'), // 01:30 em Lisboa: silêncio
      expiresAt: new Date('2026-10-16T08:00:00Z'),
      critical: true,
      wantsWhatsapp: false, // nem precisa a regra ter pedido
      usedOnDay: () => 99,
    });
    expect(p).toEqual({ kind: 'now', reason: 'critical' });
  });
});

describe('o cartão normal', () => {
  it('sem `push: whatsapp` na regra: só no Jarvis', () => {
    expect(
      plan({
        now: new Date('2026-10-16T13:00:00Z'),
        expiresAt: new Date('2026-10-17T13:00:00Z'),
        wantsWhatsapp: false,
      }),
    ).toEqual({ kind: 'jarvis_only', reason: 'not_requested' });
  });

  it('com prazo folgado, espera a próxima janela do briefing: 14:00 em Lisboa → 20:00 do mesmo dia', () => {
    const p = plan({
      now: new Date('2026-10-16T13:00:00Z'),
      expiresAt: new Date('2026-10-17T13:00:00Z'),
    });
    expect(p).toEqual({ kind: 'at', at: new Date('2026-10-16T19:00:00Z'), reason: 'window' });
  });

  it('depois da janela da noite, espera a da manhã seguinte (08:30 em Lisboa)', () => {
    const p = plan({
      now: new Date('2026-10-16T19:30:00Z'),
      expiresAt: new Date('2026-10-18T19:30:00Z'),
    });
    expect(p).toEqual({ kind: 'at', at: new Date('2026-10-17T07:30:00Z'), reason: 'window' });
  });

  it('chegando exatamente na janela (ou a menos de 1 s dela), sai na hora', () => {
    const p = plan({
      now: new Date('2026-10-16T19:00:00.400Z'),
      expiresAt: new Date('2026-10-17T19:00:00Z'),
    });
    expect(p).toEqual({ kind: 'now', reason: 'window' });
  });

  it('o cartão que vence antes da próxima janela sai 60 min antes de vencer (prazo de 4 h às 14:00 → 17:00)', () => {
    const p = plan({
      now: new Date('2026-10-16T13:00:00Z'),
      expiresAt: new Date('2026-10-16T17:00:00Z'),
    });
    // 14:00 + 4 h = 18:00 em Lisboa (17:00Z); a janela das 20:00 vem depois do prazo; sai às 17:00 em Lisboa (16:00Z)
    expect(p).toEqual({ kind: 'at', at: new Date('2026-10-16T16:00:00Z'), reason: 'expiry_lead' });
  });

  it('com menos que a antecedência para vencer, sai na hora (é o que dá para fazer)', () => {
    const p = plan({
      now: new Date('2026-10-16T13:00:00Z'),
      expiresAt: new Date('2026-10-16T13:30:00Z'),
    });
    expect(p).toEqual({ kind: 'now', reason: 'expiry_lead' });
  });

  it('a antecedência é configuração: 0 = sem folga (só janelas), 120 = duas horas antes', () => {
    const base = {
      now: new Date('2026-10-16T13:00:00Z'),
      expiresAt: new Date('2026-10-16T17:00:00Z'),
    };
    expect(plan({ ...base, expiryLeadMinutes: 0 })).toEqual({
      kind: 'jarvis_only',
      reason: 'too_late',
    });
    expect(plan({ ...base, expiryLeadMinutes: 120 })).toEqual({
      kind: 'at',
      at: new Date('2026-10-16T15:00:00Z'),
      reason: 'expiry_lead',
    });
  });

  it('o prazo que já passou: só no Jarvis (nada acontece, INV-011)', () => {
    expect(
      plan({ now: new Date('2026-10-16T13:00:00Z'), expiresAt: new Date('2026-10-16T12:59:00Z') }),
    ).toEqual({ kind: 'jarvis_only', reason: 'too_late' });
  });
});

describe('o horário silencioso (23:00 a 08:00 em Lisboa)', () => {
  it('prazo curto cuja antecedência cai no silêncio: só no Jarvis (só o crítico fala de madrugada)', () => {
    // 23:30 em Lisboa; vence 03:30; sair 60 min antes = 02:30: silêncio. Nenhuma janela serve.
    const p = plan({
      now: new Date('2026-10-16T22:30:00Z'),
      expiresAt: new Date('2026-10-17T02:30:00Z'),
    });
    expect(p).toEqual({ kind: 'jarvis_only', reason: 'quiet_hours' });
  });

  it('prazo longo que atravessa a noite espera a janela da manhã, não acorda o dono', () => {
    const p = plan({
      now: new Date('2026-10-16T22:30:00Z'),
      expiresAt: new Date('2026-10-17T22:30:00Z'),
    });
    expect(p).toEqual({ kind: 'at', at: new Date('2026-10-17T07:30:00Z'), reason: 'window' });
  });

  it('o silêncio desligado (só em desenvolvimento) deixa o aviso de prazo curto sair de madrugada', () => {
    const p = plan({
      now: new Date('2026-10-16T22:30:00Z'),
      expiresAt: new Date('2026-10-17T02:30:00Z'),
      quietHoursOff: true,
    });
    expect(p).toEqual({ kind: 'at', at: new Date('2026-10-17T01:30:00Z'), reason: 'expiry_lead' });
  });

  it('uma janela do briefing dentro do silêncio (arquivo mal configurado) é pulada, nunca usada', () => {
    const p = plan({
      now: new Date('2026-10-16T13:00:00Z'),
      expiresAt: new Date('2026-10-17T13:00:00Z'),
      limits: { ...LIMITS, briefingTimes: ['23:30', '09:00'] as const },
    });
    expect(p).toEqual({ kind: 'at', at: new Date('2026-10-17T08:00:00Z'), reason: 'window' });
  });
});

describe('a cota do dia (5, no relógio do dono)', () => {
  const day16 = '2026-10-16';
  const day17 = '2026-10-17';

  it('com a cota do dia cheia, passa para a janela do dia seguinte se o prazo deixar', () => {
    const p = plan({
      now: new Date('2026-10-16T13:00:00Z'),
      expiresAt: new Date('2026-10-18T13:00:00Z'),
      usedOnDay: (day) => (day === day16 ? 5 : 0),
    });
    expect(p).toEqual({ kind: 'at', at: new Date('2026-10-17T07:30:00Z'), reason: 'window' });
  });

  it('a cota é do DIA: 4 usados ainda deixam o quinto; 5 não', () => {
    const base = {
      now: new Date('2026-10-16T13:00:00Z'),
      expiresAt: new Date('2026-10-17T13:00:00Z'),
    };
    expect(plan({ ...base, usedOnDay: (d) => (d === day16 ? 4 : 0) }).kind).toBe('at');
    expect(plan({ ...base, usedOnDay: (d) => (d === day16 ? 5 : 0) })).toEqual({
      kind: 'at',
      at: new Date('2026-10-17T07:30:00Z'),
      reason: 'window',
    });
  });

  it('cota cheia e prazo curto: só no Jarvis, com o motivo `quota`', () => {
    const p = plan({
      now: new Date('2026-10-16T13:00:00Z'),
      expiresAt: new Date('2026-10-16T17:00:00Z'),
      usedOnDay: () => 5,
    });
    expect(p).toEqual({ kind: 'jarvis_only', reason: 'quota' });
  });

  it('o dia da cota é o do relógio do dono, não o UTC: 23:30Z de 16/10 já é 17/10 em Lisboa', () => {
    const seen: string[] = [];
    plan({
      now: new Date('2026-10-16T23:30:00Z'),
      expiresAt: new Date('2026-10-17T23:30:00Z'),
      usedOnDay: (day) => {
        seen.push(day);
        return 0;
      },
    });
    expect(seen).toContain(day17);
    expect(seen).not.toContain(day16);
  });

  it('a cota é configuração: 1 por dia', () => {
    const p = plan({
      now: new Date('2026-10-16T13:00:00Z'),
      expiresAt: new Date('2026-10-16T17:00:00Z'),
      limits: { ...LIMITS, cardsPerDayMax: 1 },
      usedOnDay: () => 1,
    });
    expect(p).toEqual({ kind: 'jarvis_only', reason: 'quota' });
  });
});

describe('a virada do horário de verão (25/10/2026 em Lisboa)', () => {
  it('a janela das 08:30 no dia da volta do relógio é 08:30 locais (09:30Z → 08:30Z)', () => {
    // Em 25/10 Lisboa volta para UTC+0 às 02:00 locais: 08:30 local = 08:30Z.
    const p = plan({
      now: new Date('2026-10-24T20:00:00Z'),
      expiresAt: new Date('2026-10-26T20:00:00Z'),
    });
    expect(p).toEqual({ kind: 'at', at: new Date('2026-10-25T08:30:00Z'), reason: 'window' });
  });
});

describe('o aviso que não é cartão', () => {
  it('fora do silêncio sai na hora (`null`); dentro dele espera o fim do silêncio, no relógio do dono', () => {
    expect(afterQuietHours(new Date('2026-10-16T13:00:00Z'), LIMITS)).toBeNull();
    expect(afterQuietHours(new Date('2026-10-16T22:30:00Z'), LIMITS)).toEqual(
      new Date('2026-10-17T07:00:00Z'),
    );
    expect(afterQuietHours(new Date('2026-10-17T03:00:00Z'), LIMITS)).toEqual(
      new Date('2026-10-17T07:00:00Z'),
    );
  });

  it('com o silêncio desligado, sempre na hora', () => {
    expect(afterQuietHours(new Date('2026-10-16T22:30:00Z'), LIMITS, true)).toBeNull();
  });
});
