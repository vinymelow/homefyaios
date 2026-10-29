/**
 * Contratos dos DTOs da API (IMPLEMENTATION.md §11). Jarvis e Alfred validam a MESMA forma: aqui se prova que ela é
 * estrita (campo a mais é erro), que os limites valem e que a mudança do T-010 (`expectedLevel`) é aditiva.
 */
import { describe, expect, it } from 'vitest';
import {
  KillswitchChangeRequest,
  KillswitchChangeResponse,
  LedgerPage,
  OverviewResponse,
  StreamEvent,
  TestBriefingRequest,
  TestBriefingResponse,
  TestEventRequest,
} from '../src';

const uuid = '0197a5c0-0000-7000-8000-000000000001';
const event = {
  seq: 7,
  id: uuid,
  type: 'catalog.synced',
  ts: '2026-10-10T12:00:00.000Z',
  subject: { type: 'catalog', id: 'c-1' },
  actor: 'system',
  correlationId: uuid,
  payload: { anything: true },
};

describe('KillswitchChangeRequest', () => {
  it('o formato anterior (nível e motivo) continua válido: expectedLevel é aditivo e opcional', () => {
    expect(KillswitchChangeRequest.parse({ level: 2, reason: 'gasto estranho' })).toEqual({
      level: 2,
      reason: 'gasto estranho',
    });
  });

  it.each([0, 1, 2, 3])('aceita expectedLevel %i (o nível que o dono viu)', (expectedLevel) => {
    expect(
      KillswitchChangeRequest.parse({ level: 0, reason: 'vi e liberei', expectedLevel }),
    ).toMatchObject({ expectedLevel });
  });

  it.each([4, -1, 1.5, '1', null])('recusa expectedLevel %j', (expectedLevel) => {
    expect(
      KillswitchChangeRequest.safeParse({ level: 0, reason: 'vi e liberei', expectedLevel })
        .success,
    ).toBe(false);
  });

  it('o motivo é aparado e precisa de 3 a 500 caracteres', () => {
    expect(KillswitchChangeRequest.parse({ level: 1, reason: '  abc  ' }).reason).toBe('abc');
    expect(KillswitchChangeRequest.safeParse({ level: 1, reason: 'ab' }).success).toBe(false);
    expect(KillswitchChangeRequest.safeParse({ level: 1, reason: '   ' }).success).toBe(false);
    expect(KillswitchChangeRequest.safeParse({ level: 1, reason: 'x'.repeat(501) }).success).toBe(
      false,
    );
  });

  it('campo a mais é erro (contrato estrito): ninguém escolhe o ator por aqui', () => {
    expect(
      KillswitchChangeRequest.safeParse({ level: 1, reason: 'teste', actor: 'system' }).success,
    ).toBe(false);
  });
});

describe('KillswitchChangeResponse', () => {
  it('é estrita', () => {
    expect(KillswitchChangeResponse.parse({ from: 3, to: 0, changed: true })).toEqual({
      from: 3,
      to: 0,
      changed: true,
    });
    expect(
      KillswitchChangeResponse.safeParse({ from: 3, to: 0, changed: true, extra: 1 }).success,
    ).toBe(false);
  });
});

describe('OverviewResponse e LedgerPage', () => {
  const overview = {
    generatedAt: '2026-10-10T12:00:00.000Z',
    environment: 'local',
    connectorsMode: 'fake',
    killswitch: {
      level: 0,
      changedAt: '2026-10-10T11:00:00.000Z',
      changedBy: 'system',
      reason: null,
    },
    ledger: { head: 10, eventsLast24h: 4 },
    approvals: { open: 2, oldestRequestedAt: '2026-10-10T09:00:00.000Z', nextExpiresAt: null },
    channels: {
      whatsapp: {
        state: 'idle',
        queued: 0,
        failedLast24h: 0,
        lastSentAt: null,
        lastReceivedAt: null,
        degraded: [],
        cardsToday: 0,
        cardsPerDayMax: 5,
        quietNow: false,
      },
      voice: {
        state: 'needs_cap',
        mode: 'fake',
        capMinutes: null,
        usedSeconds: 0,
        remainingSeconds: null,
        openCall: null,
        idleCloseSeconds: 30,
        wakeWordDefault: false,
      },
    },
  };

  it('o Núcleo tem ambiente, modo dos conectores, kill switch, o pulso do Ledger e os cartões abertos', () => {
    expect(OverviewResponse.parse(overview)).toEqual(overview);
  });

  it('sem cartões abertos, a idade e o prazo vêm nulos', () => {
    const none = {
      ...overview,
      approvals: { open: 0, oldestRequestedAt: null, nextExpiresAt: null },
    };
    expect(OverviewResponse.parse(none)).toEqual(none);
  });

  it.each([
    ['ambiente desconhecido', { ...overview, environment: 'dev' }],
    ['modo de conectores desconhecido', { ...overview, connectorsMode: 'mock' }],
    ['nível inválido', { ...overview, killswitch: { ...overview.killswitch, level: 5 } }],
    ['contagem negativa', { ...overview, ledger: { head: 10, eventsLast24h: -1 } }],
    ['cartões abertos negativos', { ...overview, approvals: { ...overview.approvals, open: -1 } }],
    ['sem o bloco de cartões', { ...overview, approvals: undefined }],
    ['sem o bloco de canais', { ...overview, channels: undefined }],
    ['campo a mais', { ...overview, vendas: 1 }],
  ])('recusa %s', (_name, body) => {
    expect(OverviewResponse.safeParse(body).success).toBe(false);
  });

  it('a página do Ledger tem itens do mesmo formato do fluxo ao vivo e um cursor (ou null)', () => {
    expect(StreamEvent.parse(event)).toEqual(event);
    expect(LedgerPage.parse({ items: [event], nextCursor: '7' }).nextCursor).toBe('7');
    expect(LedgerPage.parse({ items: [], nextCursor: null }).items).toEqual([]);
    expect(LedgerPage.safeParse({ items: [{ ...event, seq: 0 }], nextCursor: null }).success).toBe(
      false,
    );
    expect(LedgerPage.safeParse({ items: [], nextCursor: null, total: 0 }).success).toBe(false);
  });
});

describe('TestEventRequest (INV-017)', () => {
  it('só aceita tipos do catálogo e atores no padrão', () => {
    const ok = {
      type: 'shopify.order.paid',
      subject: { type: 'order', id: 'o-1' },
      actor: 'shopify',
      payload: {},
    };
    expect(TestEventRequest.safeParse(ok).success).toBe(true);
    expect(TestEventRequest.safeParse({ ...ok, type: 'nao.existe' }).success).toBe(false);
    expect(TestEventRequest.safeParse({ ...ok, actor: 'agent:A99' }).success).toBe(false);
    expect(TestEventRequest.safeParse({ ...ok, extra: 1 }).success).toBe(false);
  });
});

describe('TestBriefingRequest / TestBriefingResponse (INV-017; G-90)', () => {
  it('o pedido: manhã ou noite, o dia é opcional e no formato AAAA-MM-DD, sem campo a mais', () => {
    expect(TestBriefingRequest.parse({ kind: 'morning' })).toEqual({ kind: 'morning' });
    expect(TestBriefingRequest.parse({ kind: 'evening', day: '2026-10-16' })).toEqual({
      kind: 'evening',
      day: '2026-10-16',
    });
    for (const bad of [
      {},
      { kind: 'afternoon' },
      { kind: 'evening', day: '16/10/2026' },
      { kind: 'evening', day: '2026-1-6' },
      { kind: 'evening', extra: 1 },
    ]) {
      expect(TestBriefingRequest.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
  });

  it('a resposta: só `queued` ou `duplicate` (o teste força o atraso e o silêncio, então não há "descartado"), com o id da mensagem', () => {
    const ok = { outcome: 'queued', period: '2026-10-16', messageId: uuid };
    expect(TestBriefingResponse.parse(ok)).toEqual(ok);
    expect(TestBriefingResponse.safeParse({ ...ok, outcome: 'duplicate' }).success).toBe(true);
    expect(TestBriefingResponse.safeParse({ ...ok, outcome: 'late' }).success).toBe(false);
    expect(TestBriefingResponse.safeParse({ ...ok, messageId: 'nao-e-uuid' }).success).toBe(false);
    expect(TestBriefingResponse.safeParse({ ...ok, extra: 1 }).success).toBe(false);
  });
});
