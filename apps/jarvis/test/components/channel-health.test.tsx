// @vitest-environment jsdom
/**
 * Saúde dos canais no Núcleo (§13.1, M4; G-90; INV-013, INV-025, INV-011): o WhatsApp e a voz, lidos de `channels`. Estado em ícone E
 * texto; o que não existe aparece como "nenhuma ainda" ou "sem dados", nunca como um zero inventado; a voz simulada diz que é simulada.
 */
import type { OverviewResponse } from '@homefy/contracts';
import { render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ChannelHealth } from '@/components/hud/ChannelHealth';
import { Nucleo } from '@/components/hud/Nucleo';
import {
  json,
  ledgerPage,
  mockApi,
  overview,
  pipelineSummary,
  renderWithQuery,
  resetStore,
} from './support';

const NOW = Date.parse('2026-10-10T12:00:00.000Z');
type Channels = OverviewResponse['channels'];

const channels = (
  whatsapp: Partial<Channels['whatsapp']> = {},
  voice: Partial<Channels['voice']> = {},
): Channels => {
  const base = overview().channels;
  return {
    whatsapp: { ...base.whatsapp, ...whatsapp },
    voice: { ...base.voice, ...voice },
  };
};
const show = (c: Channels) => render(<ChannelHealth channels={c} now={NOW} />);

describe('WhatsApp', () => {
  it('sem conversa ainda: diz isso, e as últimas mensagens são "nenhuma ainda" (não um tempo inventado)', () => {
    show(channels());
    const block = screen.getByTestId('nucleo-whatsapp');
    expect(block).toHaveAttribute('data-state', 'idle');
    expect(block).toHaveTextContent('Sem conversa ainda');
    expect(screen.getByTestId('nucleo-whatsapp-received')).toHaveTextContent('nenhuma ainda');
    expect(screen.getByTestId('nucleo-whatsapp-sent')).toHaveTextContent('nenhuma ainda');
    expect(screen.getByTestId('nucleo-whatsapp-outbox')).toHaveTextContent('vazia');
  });

  it('funcionando: as idades das últimas mensagens e os cartões de hoje contra a cota', () => {
    show(
      channels({
        state: 'ok',
        lastReceivedAt: '2026-10-10T11:55:00.000Z',
        lastSentAt: '2026-10-10T09:00:00.000Z',
        cardsToday: 3,
        cardsPerDayMax: 5,
      }),
    );
    expect(screen.getByTestId('nucleo-whatsapp')).toHaveTextContent('Funcionando');
    expect(screen.getByTestId('nucleo-whatsapp-received')).toHaveTextContent('há 5 min');
    expect(screen.getByTestId('nucleo-whatsapp-sent')).toHaveTextContent('há 3 h');
    expect(screen.getByTestId('nucleo-whatsapp-cards')).toHaveTextContent(
      'Cartões no WhatsApp hoje: 3 de 5',
    );
    expect(screen.queryByTestId('nucleo-whatsapp-failed')).toBeNull();
    expect(screen.queryByTestId('nucleo-whatsapp-quiet')).toBeNull();
  });

  it('com problema: escreve QUAIS componentes estão em alerta, e o estado tem texto além da cor', () => {
    show(
      channels({
        state: 'degraded',
        degraded: ['evolution', 'evolution-webhook'],
        failedLast24h: 2,
        queued: 4,
      }),
    );
    const block = screen.getByTestId('nucleo-whatsapp');
    expect(block).toHaveAttribute('data-state', 'degraded');
    expect(block).toHaveTextContent('Com problema');
    expect(block).toHaveTextContent('Problema:'); // o leitor de tela também ouve que é problema
    expect(screen.getByTestId('nucleo-whatsapp-degraded')).toHaveTextContent(
      'Em alerta: envio de mensagens, recebimento de mensagens.',
    );
    expect(screen.getByTestId('nucleo-whatsapp-failed')).toHaveTextContent(
      'Envios que falharam nas últimas 24 h: 2',
    );
    expect(screen.getByTestId('nucleo-whatsapp-outbox')).toHaveTextContent('4 esperando para sair');
  });

  it('horário silencioso: o aviso aparece só enquanto vale', () => {
    const { rerender } = show(channels({ quietNow: true }));
    expect(screen.getByTestId('nucleo-whatsapp-quiet')).toHaveTextContent(
      'Horário silencioso agora: só o crítico é avisado.',
    );
    rerender(<ChannelHealth channels={channels({ quietNow: false })} now={NOW} />);
    expect(screen.queryByTestId('nucleo-whatsapp-quiet')).toBeNull();
  });
});

describe('Voz', () => {
  it.each([
    ['off', 'Desligada neste ambiente', 'sem dados (a voz está desligada)'],
    ['needs_cap', 'Falta definir o teto diário', 'sem teto definido'],
  ] as const)('estado %s: "%s" e o uso diz "%s"', (state, text, usage) => {
    show(channels({}, { state, mode: state === 'off' ? null : 'real', capMinutes: null }));
    const block = screen.getByTestId('nucleo-voice');
    expect(block).toHaveAttribute('data-state', state);
    expect(block).toHaveTextContent(text);
    expect(screen.getByTestId('nucleo-voice-usage')).toHaveTextContent(`Hoje: ${usage}`);
  });

  it('pronta: minutos inteiros de hoje contra o teto', () => {
    show(
      channels(
        {},
        { state: 'ready', mode: 'real', capMinutes: 30, usedSeconds: 725, remainingSeconds: 1075 },
      ),
    );
    expect(screen.getByTestId('nucleo-voice')).toHaveTextContent('Pronta');
    expect(screen.getByTestId('nucleo-voice-usage')).toHaveTextContent('Hoje: 12 de 30 min');
    expect(screen.queryByTestId('nucleo-voice-fake')).toBeNull();
  });

  it('teto usado: avisa com texto de atenção', () => {
    show(
      channels(
        {},
        {
          state: 'cap_reached',
          mode: 'real',
          capMinutes: 30,
          usedSeconds: 1800,
          remainingSeconds: 0,
        },
      ),
    );
    expect(screen.getByTestId('nucleo-voice')).toHaveTextContent('Atenção:');
    expect(screen.getByTestId('nucleo-voice')).toHaveTextContent('Teto de hoje usado');
  });

  it('a voz simulada diz que é simulada (INV-013); uma conversa aberta aparece', () => {
    show(
      channels(
        {},
        {
          state: 'ready',
          mode: 'fake',
          capMinutes: 30,
          openCall: {
            callId: '0197a5c0-0000-7000-8000-0000000000c1',
            expiresAt: '2026-10-10T12:10:00.000Z',
          },
        },
      ),
    );
    expect(screen.getByTestId('nucleo-voice-fake')).toHaveTextContent('Simulada');
    expect(screen.getByTestId('nucleo-voice-open')).toHaveTextContent('conversa aberta');
  });
});

describe('no Núcleo', () => {
  beforeEach(resetStore);
  afterEach(() => vi.unstubAllGlobals());

  const serve = (data = overview()) =>
    mockApi({
      'GET /api/overview': () => json(200, data),
      'GET /api/ledger': () => json(200, ledgerPage()),
      'GET /api/products/summary': () => json(200, pipelineSummary()),
    });

  it('antes da resposta da Alfred nenhum bloco de canal é inventado', () => {
    mockApi({
      'GET /api/overview': () => new Promise<Response>(() => undefined),
      'GET /api/ledger': () => new Promise<Response>(() => undefined),
    });
    renderWithQuery(<Nucleo />);
    expect(screen.queryByTestId('nucleo-channels')).toBeNull();
  });

  it('com os dados, mostra os dois blocos como uma lista de definição válida (dt/dd)', async () => {
    serve();
    renderWithQuery(<Nucleo />);
    const list = await screen.findByTestId('nucleo-channels');
    expect(list.tagName).toBe('DL');
    for (const child of Array.from(list.children)) {
      expect(child.tagName).toBe('DIV');
      expect(child.querySelectorAll('dt')).toHaveLength(1);
      expect(child.querySelectorAll('dd')).toHaveLength(1);
    }
    expect(screen.getByTestId('nucleo-whatsapp')).toBeInTheDocument();
    expect(screen.getByTestId('nucleo-voice')).toBeInTheDocument();
  });
});
