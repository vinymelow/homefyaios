/**
 * Quando o cartão vai ao WhatsApp (ADR-039 ponto 6; G-78, G-79): função pura, o tempo testado sem esperar nada.
 *   T-405   cartão crítico ignora cota e silêncio; o normal vai numa janela dos cartões, dentro da cota, fora do silêncio;
 *   T-411   as janelas dos cartões são 18:30 e 20:00 (D-12): o briefing da manhã (08:30) só informa e nunca é janela de cartão;
 *   INV-010 todos os horários no relógio do dono (Europe/Lisbon), inclusive na virada do horário de verão;
 *   INV-011 o que não coube fica só no Jarvis — e sem resposta no prazo, nada acontece.
 */
import { describe, expect, it } from 'vitest';
import { afterQuietHours, planCardPush, type CardPlanInput } from '../../src/channels/plan';

const LIMITS = {
  ownerTimeZone: 'Europe/Lisbon',
  cardsPerDayMax: 5,
  quietHours: { from: '23:00', to: '08:00' },
  cardWindows: ['18:30', '20:00'] as const,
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

  it('com prazo folgado, espera a primeira janela dos cartões: 14:00 em Lisboa → 18:30 do mesmo dia (o dono sai do expediente)', () => {
    const p = plan({
      now: new Date('2026-10-16T13:00:00Z'),
      expiresAt: new Date('2026-10-17T13:00:00Z'),
    });
    expect(p).toEqual({ kind: 'at', at: new Date('2026-10-16T17:30:00Z'), reason: 'window' });
  });

  it('entre as duas janelas, espera a das 20:00: 19:00 em Lisboa → 20:00', () => {
    const p = plan({
      now: new Date('2026-10-16T18:00:00Z'),
      expiresAt: new Date('2026-10-17T18:00:00Z'),
    });
    expect(p).toEqual({ kind: 'at', at: new Date('2026-10-16T19:00:00Z'), reason: 'window' });
  });

  it('depois da janela das 20:00, espera as 18:30 do dia seguinte: nunca as 08:30, que só informa (D-12)', () => {
    const p = plan({
      now: new Date('2026-10-16T19:30:00Z'), // 20:30 em Lisboa
      expiresAt: new Date('2026-10-18T19:30:00Z'),
    });
    expect(p).toEqual({ kind: 'at', at: new Date('2026-10-17T17:30:00Z'), reason: 'window' });
  });

  it('o cartão que chega de manhã (08:20 em Lisboa) não sai às 08:30: espera as 18:30 (o briefing da manhã só informa)', () => {
    const p = plan({
      now: new Date('2026-10-16T07:20:00Z'),
      expiresAt: new Date('2026-10-17T07:20:00Z'),
    });
    expect(p).toEqual({ kind: 'at', at: new Date('2026-10-16T17:30:00Z'), reason: 'window' });
  });

  it('chegando exatamente numa janela (ou a menos de 1 s dela), sai na hora', () => {
    expect(
      plan({
        now: new Date('2026-10-16T19:00:00.400Z'),
        expiresAt: new Date('2026-10-17T19:00:00Z'),
      }),
    ).toEqual({ kind: 'now', reason: 'window' });
    expect(
      plan({
        now: new Date('2026-10-16T17:30:00.200Z'),
        expiresAt: new Date('2026-10-17T17:30:00Z'),
      }),
    ).toEqual({ kind: 'now', reason: 'window' });
  });

  it('um prazo que ainda dá para a janela das 18:30 usa ela (e não a antecedência do prazo)', () => {
    const p = plan({
      now: new Date('2026-10-16T13:00:00Z'),
      expiresAt: new Date('2026-10-16T19:00:00Z'), // vence às 20:00; 60 min antes = 19:00, e as 18:30 cabem
    });
    expect(p).toEqual({ kind: 'at', at: new Date('2026-10-16T17:30:00Z'), reason: 'window' });
  });

  it('o cartão que vence antes da próxima janela sai 60 min antes de vencer (prazo de 4 h às 14:00 → 17:00)', () => {
    const p = plan({
      now: new Date('2026-10-16T13:00:00Z'),
      expiresAt: new Date('2026-10-16T17:00:00Z'),
    });
    // 14:00 + 4 h = 18:00 em Lisboa (17:00Z); as janelas das 18:30 e das 20:00 vêm depois do prazo; sai às 17:00 em Lisboa (16:00Z)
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

  it('prazo longo que atravessa a noite espera a janela das 18:30 do dia seguinte, não acorda o dono', () => {
    const p = plan({
      now: new Date('2026-10-16T22:30:00Z'),
      expiresAt: new Date('2026-10-17T22:30:00Z'),
    });
    expect(p).toEqual({ kind: 'at', at: new Date('2026-10-17T17:30:00Z'), reason: 'window' });
  });

  it('o silêncio desligado (só em desenvolvimento) deixa o aviso de prazo curto sair de madrugada', () => {
    const p = plan({
      now: new Date('2026-10-16T22:30:00Z'),
      expiresAt: new Date('2026-10-17T02:30:00Z'),
      quietHoursOff: true,
    });
    expect(p).toEqual({ kind: 'at', at: new Date('2026-10-17T01:30:00Z'), reason: 'expiry_lead' });
  });

  it('uma janela de cartão dentro do silêncio (o carregador recusa o arquivo; o planejador é defensivo) é pulada, nunca usada', () => {
    const p = plan({
      now: new Date('2026-10-16T13:00:00Z'),
      expiresAt: new Date('2026-10-17T13:00:00Z'),
      limits: { ...LIMITS, cardWindows: ['23:30', '09:00'] as const },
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
    expect(p).toEqual({ kind: 'at', at: new Date('2026-10-17T17:30:00Z'), reason: 'window' });
  });

  it('a cota é do DIA: 4 usados ainda deixam o quinto; 5 não', () => {
    // O prazo cobre a janela das 18:30 do dia seguinte (17:30Z de 17/10), que é para onde a cota cheia empurra o cartão.
    const base = {
      now: new Date('2026-10-16T13:00:00Z'),
      expiresAt: new Date('2026-10-18T13:00:00Z'),
    };
    expect(plan({ ...base, usedOnDay: (d) => (d === day16 ? 4 : 0) }).kind).toBe('at');
    expect(plan({ ...base, usedOnDay: (d) => (d === day16 ? 5 : 0) })).toEqual({
      kind: 'at',
      at: new Date('2026-10-17T17:30:00Z'),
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
  it('a janela das 18:30 é 18:30 locais antes e depois da volta do relógio (17:30Z em 24/10, 18:30Z em 25/10)', () => {
    // Até 25/10 Lisboa está em UTC+1; nesse dia volta para UTC+0 às 02:00 locais.
    const before = plan({
      now: new Date('2026-10-24T10:00:00Z'),
      expiresAt: new Date('2026-10-26T10:00:00Z'),
    });
    expect(before).toEqual({ kind: 'at', at: new Date('2026-10-24T17:30:00Z'), reason: 'window' });
    const after = plan({
      now: new Date('2026-10-24T20:00:00Z'), // 21:00 locais de 24/10, já passou das 20:00
      expiresAt: new Date('2026-10-26T20:00:00Z'),
    });
    expect(after).toEqual({ kind: 'at', at: new Date('2026-10-25T18:30:00Z'), reason: 'window' });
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
