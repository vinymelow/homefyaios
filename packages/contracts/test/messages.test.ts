/**
 * Contrato da conversa com o Alfred (`GET /api/messages`; G-90) e do bloco `channels` do Núcleo. Estrito (campo a mais é erro) e
 * sem espaço para o texto de quem não é o dono (INV-004, INV-025).
 */
import { describe, expect, it } from 'vitest';
import { MessagesPage, MessageView, OverviewResponse } from '../src';

const uuid = '0197a5c0-0000-7000-8000-000000000001';
const message = {
  id: uuid,
  direction: 'out',
  kind: 'card',
  status: 'queued',
  severity: 'normal',
  body: 'DECISÃO #214',
  approvalCode: 214,
  command: null,
  createdAt: '2026-10-16T12:00:00.000Z',
  scheduledFor: '2026-10-16T19:00:00.000Z',
  sentAt: null,
  handledAt: null,
  attempts: 0,
  ignoredReason: null,
};

describe('MessageView', () => {
  it('a saída na fila, com o cartão e a hora programada', () => {
    expect(MessageView.parse(message)).toEqual(message);
  });

  it('a entrada ignorada vem sem corpo e com o motivo', () => {
    const ignored = {
      ...message,
      direction: 'in',
      kind: 'text',
      status: 'ignored',
      body: null,
      approvalCode: null,
      scheduledFor: null,
      ignoredReason: 'not_operator',
    };
    expect(MessageView.parse(ignored)).toEqual(ignored);
  });

  it.each([
    ['campo a mais', { extra: 1 }],
    ['estado desconhecido', { status: 'lido' }],
    ['tipo desconhecido', { kind: 'audio' }],
    ['motivo desconhecido', { ignoredReason: 'spam' }],
    ['cartão zero', { approvalCode: 0 }],
    ['tentativas negativas', { attempts: -1 }],
    ['id que não é UUID', { id: 'x' }],
  ])('recusa %s', (_why, patch) => {
    expect(MessageView.safeParse({ ...message, ...patch }).success).toBe(false);
  });
});

describe('MessagesPage', () => {
  it('a página tem os itens e o cursor da seguinte (nulo no fim)', () => {
    expect(MessagesPage.parse({ items: [message], nextCursor: null })).toEqual({
      items: [message],
      nextCursor: null,
    });
    expect(MessagesPage.safeParse({ items: [], nextCursor: null, total: 0 }).success).toBe(false);
  });
});

describe('OverviewResponse.channels', () => {
  const base = {
    generatedAt: '2026-10-16T12:00:00.000Z',
    environment: 'local',
    connectorsMode: 'fake',
    killswitch: {
      level: 0,
      changedAt: '2026-10-16T11:00:00.000Z',
      changedBy: 'system',
      reason: null,
    },
    ledger: { head: 1, eventsLast24h: 1 },
    approvals: { open: 0, oldestRequestedAt: null, nextExpiresAt: null },
    channels: {
      whatsapp: {
        state: 'ok',
        queued: 1,
        failedLast24h: 0,
        lastSentAt: '2026-10-16T11:59:00.000Z',
        lastReceivedAt: null,
        degraded: [],
        cardsToday: 2,
        cardsPerDayMax: 5,
        quietNow: false,
      },
      voice: {
        state: 'ready',
        mode: 'real',
        capMinutes: 30,
        usedSeconds: 120,
        remainingSeconds: 1680,
        openCall: { callId: uuid, expiresAt: '2026-10-16T12:10:00.000Z' },
        idleCloseSeconds: 30,
        wakeWordDefault: false,
      },
    },
  };

  it('aceita o estado completo dos dois canais', () => {
    expect(OverviewResponse.safeParse(base).success).toBe(true);
  });

  it('os estados da voz e do WhatsApp são fechados, e o bloco é obrigatório', () => {
    const withVoice = (patch: object) => ({
      ...base,
      channels: { ...base.channels, voice: { ...base.channels.voice, ...patch } },
    });
    for (const state of ['off', 'needs_cap', 'ready', 'cap_reached']) {
      expect(OverviewResponse.safeParse(withVoice({ state })).success, state).toBe(true);
    }
    expect(OverviewResponse.safeParse(withVoice({ state: 'broken' })).success).toBe(false);
    expect(OverviewResponse.safeParse(withVoice({ mode: 'off' })).success).toBe(false);
    const { channels: _channels, ...without } = base;
    expect(OverviewResponse.safeParse(without).success).toBe(false);
  });
});
