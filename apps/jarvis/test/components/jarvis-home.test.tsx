// @vitest-environment jsdom
/**
 * A home Jarvis (M12; ADR-054 ponto 1): o anel com os sete estados, SÓ as exceções (kill switch, conexão, cartões), a transcrição da conversa e
 * o que os agentes estão fazendo (o feed). A voz é a de sempre (`VoicePanel`).
 */
import { act, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { JarvisHome, workingFrom } from '@/components/jarvis/JarvisHome';
import { useJarvisStore } from '@/lib/store';
import { createVoiceController } from '@/lib/voice/controller';
import { VoiceProvider } from '@/lib/voice/provider';
import type { VoiceTransport, VoiceTransportHandlers } from '@/lib/voice/transport';
import {
  json,
  ledgerEvent,
  ledgerPage,
  mockApi,
  overview,
  renderWithQuery,
  resetStore,
  withLevel,
} from './support';

beforeEach(resetStore);
afterEach(() => vi.unstubAllGlobals());

const serve = (data = overview(), feed = ledgerPage()) =>
  mockApi({
    'GET /api/overview': () => json(200, data),
    'GET /api/ledger': () => json(200, feed),
  });

const ring = () => screen.getByTestId('jarvis-ring');

describe('JarvisHome', () => {
  it('em espera: o anel diz "EM ESPERA", nada precisa do dono, e o feed do Ledger aparece como "o que os agentes estão fazendo"', async () => {
    serve(overview(), ledgerPage(ledgerEvent(1, 'catalog.synced')));
    renderWithQuery(<JarvisHome />);
    expect(await screen.findByText('EM ESPERA')).toBeInTheDocument();
    expect(ring()).toHaveAttribute('data-jarvis-state', 'standby');
    expect(screen.getByTestId('jarvis-all-clear')).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: 'O que os agentes estão fazendo' }),
    ).toBeInTheDocument();
    expect(await screen.findByTestId('event-item')).toHaveTextContent('Catálogo sincronizado');
    expect(screen.getByTestId('jarvis-transcript')).toHaveTextContent('Nada dito ainda');
  });

  it('cartões abertos: o anel conta e a exceção leva ao System Control', async () => {
    serve(
      overview({
        approvals: {
          open: 2,
          oldestRequestedAt: '2026-10-10T09:00:00.000Z',
          nextExpiresAt: '2026-10-12T09:00:00.000Z',
        },
      }),
    );
    renderWithQuery(<JarvisHome />);
    expect(await screen.findByText('cartões esperam você')).toBeInTheDocument();
    expect(ring()).toHaveAttribute('data-jarvis-state', 'card_pending');
    expect(within(screen.getByTestId('jarvis-exception-cards')).getByRole('link')).toHaveAttribute(
      'href',
      '/system-control',
    );
  });

  it('executando: um agente trabalhando (começou e não terminou) vale mais que o cartão', async () => {
    const started = ledgerEvent(1, 'agent.task.started');
    serve(
      overview({
        approvals: { open: 1, oldestRequestedAt: null, nextExpiresAt: null },
      }),
      ledgerPage(started),
    );
    renderWithQuery(<JarvisHome />);
    expect(await screen.findByText('EXECUTANDO')).toBeInTheDocument();
    expect(ring()).toHaveAttribute('data-jarvis-state', 'executing');
  });

  it('parado: o kill switch acima de zero fica no anel e na lista de exceções', async () => {
    serve(withLevel(2));
    renderWithQuery(<JarvisHome />);
    expect(await screen.findByText('PARADO')).toBeInTheDocument();
    expect(ring()).toHaveAttribute('data-jarvis-state', 'stopped');
    expect(screen.getByTestId('jarvis-exception-killswitch')).toHaveTextContent('nível 2');
  });

  it('a conexão caída é exceção e desativa nada da voz (só avisa)', async () => {
    serve();
    renderWithQuery(<JarvisHome />);
    await screen.findByText('EM ESPERA');
    useJarvisStore.setState({ connection: 'stale' });
    expect(await screen.findByTestId('jarvis-exception-stale')).toBeInTheDocument();
    expect(screen.getByTestId('stale-banner')).toBeInTheDocument();
  });

  it('a conversa: ouvindo, pensando e falando mudam o anel, e a transcrição mostra as falas', async () => {
    serve();
    let handlers!: VoiceTransportHandlers;
    const transport: VoiceTransport = {
      kind: 'fake',
      connect: async (_joinUrl, next) => {
        handlers = next;
        next.onStatus('idle');
      },
      setTalking: () => undefined,
      sendText: () => undefined,
      disconnect: async () => undefined,
    };
    const controller = createVoiceController({
      createSession: async () => ({
        callId: '0197a5c0-0000-7000-8000-0000000000c1',
        joinUrl: 'fake:x',
        expiresAt: '2026-10-10T12:10:00.000Z',
        mode: 'fake',
      }),
      endSession: async () => undefined,
      reportHeard: async () => undefined,
      createTransport: async () => transport,
      storage: null,
    });
    renderWithQuery(
      <VoiceProvider controller={controller}>
        <JarvisHome />
      </VoiceProvider>,
    );
    await screen.findByText('EM ESPERA');
    await act(() => controller.start());
    act(() => handlers.onStatus('thinking'));
    expect(ring()).toHaveAttribute('data-jarvis-state', 'thinking');
    act(() => handlers.onStatus('speaking'));
    expect(ring()).toHaveAttribute('data-jarvis-state', 'speaking');
    act(() => handlers.onStatus('listening'));
    act(() => controller.setTalking(true));
    expect(ring()).toHaveAttribute('data-jarvis-state', 'listening');
    act(() =>
      handlers.onTranscripts([
        { ordinal: 1, speaker: 'agent', text: 'Tudo certo por aqui.', final: true },
      ]),
    );
    expect(screen.getByTestId('jarvis-transcript')).toHaveTextContent(
      'Jarvis: Tudo certo por aqui.',
    );
  });
});

describe('workingFrom', () => {
  it('conta os começos sem fim', () => {
    expect(
      workingFrom([
        { type: 'agent.task.started', subject: { id: 't1' } },
        { type: 'agent.task.started', subject: { id: 't2' } },
        { type: 'agent.task.finished', subject: { id: 't1' } },
        { type: 'catalog.synced', subject: { id: 'x' } },
      ]),
    ).toBe(1);
  });
});
