// @vitest-environment jsdom
/**
 * A escuta sempre ligada na tela (M12; ADR-054 ponto 3; INV-011, INV-013): só no computador, desligada por padrão, com o indicador do
 * microfone sempre à vista e o "Pausar escuta". A palavra (do detector FALSO, só porque o servidor está em modo falso) abre a conversa com
 * `wake` no pedido; antes dela nenhuma sessão é criada.
 */
import type { OverviewResponse } from '@homefy/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { VoiceButton } from '@/components/voice/VoiceButton';
import { createVoiceController } from '@/lib/voice/controller';
import { VoiceProvider } from '@/lib/voice/provider';
import { createWakeController } from '@/lib/voice/wake/controller';
import { createFakeWakeDetector } from '@/lib/voice/wake/fake-detector';
import type { DeviceHints } from '@/lib/voice/wake/settings';
import { json, mockApi, overview, renderWithQuery, resetStore } from './support';

vi.mock('@simplewebauthn/browser', () => ({
  browserSupportsWebAuthn: () => true,
  startAuthentication: vi.fn(),
  startRegistration: vi.fn(),
}));

const CALL = '0197a5c0-0000-7000-8000-0000000000c2';
const SESSION = {
  callId: CALL,
  joinUrl: `fake:${CALL}`,
  expiresAt: '2027-01-01T00:00:00.000Z',
  mode: 'fake',
};
const END = {
  callId: CALL,
  seconds: 3,
  costUsdMicros: 2_500,
  endedBy: 'client',
  alreadyEnded: false,
};
const DESKTOP: DeviceHints = {
  userAgent: 'Mozilla/5.0 (Macintosh) Chrome/130',
  maxTouchPoints: 0,
  finePointer: true,
  hasAudioWorklet: true,
  hasWasm: true,
};

type VoiceChannel = OverviewResponse['channels']['voice'];
const ready = (voice: Partial<VoiceChannel> = {}): OverviewResponse => {
  const base = overview();
  return {
    ...base,
    channels: {
      ...base.channels,
      voice: {
        ...base.channels.voice,
        state: 'ready',
        mode: 'fake',
        capMinutes: 30,
        usedSeconds: 0,
        remainingSeconds: 1800,
        idleCloseSeconds: 45,
        ...voice,
      },
    },
  };
};

beforeEach(() => {
  resetStore();
  sessionStorage.clear();
  localStorage.clear();
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
});
afterEach(() => {
  vi.unstubAllGlobals();
  globalThis.__homefyVoiceFake = undefined;
  globalThis.__homefyWakeFake = undefined;
});

async function open(channel: OverviewResponse, hints: DeviceHints = DESKTOP, openSection = true) {
  const api = mockApi({
    'GET /api/overview': () => json(200, channel),
    'POST /api/voice/session': () => json(200, SESSION),
    [`POST /api/voice/session/${CALL}/end`]: () => json(200, END),
    [`POST /api/voice/session/${CALL}/heard`]: () =>
      json(200, { matched: false, untrusted: false }),
  });
  const voice = createVoiceController();
  const wake = createWakeController({
    voice,
    hints,
    storage: localStorage,
    detectorFactory: async () => createFakeWakeDetector(),
  });
  const user = userEvent.setup();
  renderWithQuery(
    <VoiceProvider controller={voice} wake={wake}>
      <VoiceButton />
    </VoiceProvider>,
  );
  await user.click(await screen.findByTestId('voice-trigger'));
  const dialog = within(screen.getByTestId('voice-dialog'));
  // O painel e a seção da escuta descem sob demanda (INV-023): espera o "Carregando…" sumir e abre a seção.
  await waitFor(() => expect(dialog.queryByText('Carregando…')).toBeNull());
  if (openSection) {
    await user.click(await dialog.findByTestId('wake-summary'));
    await waitFor(() => expect(dialog.queryByText('Carregando…')).toBeNull());
  }
  return { api, user, dialog, voice, wake };
}

describe('a escolha por aparelho', () => {
  it('no computador, a opção aparece desligada (o padrão do servidor); num celular, só a frase de que a voz é pelo botão', async () => {
    const { dialog } = await open(ready());
    expect(dialog.getByTestId('wake-toggle')).not.toBeChecked();
    expect(dialog.getByText(/fecha após 45 s de silêncio/)).toBeInTheDocument();
    expect(dialog.queryByTestId('wake-status')).toBeNull();
    expect(screen.getByTestId('voice-trigger')).toHaveAttribute('data-wake', 'off');
    expect(globalThis.__homefyWakeFake).toBeUndefined();
  });

  it('num celular (iPhone) a escuta não é oferecida', async () => {
    const { dialog } = await open(ready(), { ...DESKTOP, userAgent: 'Mozilla/5.0 (iPhone)' });
    expect(dialog.queryByTestId('wake-toggle')).toBeNull();
    expect(dialog.getByTestId('wake-unavailable')).toHaveTextContent('só no computador');
  });

  it('ligar guarda a escolha, começa a ouvir sem criar sessão, mostra o indicador na barra; pausar e retomar; desligar some', async () => {
    const { dialog, user, api } = await open(ready());
    await user.click(dialog.getByTestId('wake-toggle'));
    await waitFor(() =>
      expect(dialog.getByTestId('wake-status')).toHaveTextContent(
        'Ouvindo a palavra «Jarvis» (sem rede)',
      ),
    );
    expect(localStorage.getItem('hfy.voice.wake_word')).toBe('on');
    expect(screen.getByTestId('voice-trigger')).toHaveAttribute('data-wake', 'listening');
    expect(screen.getByTestId('voice-trigger')).toHaveTextContent('Ouvindo «Jarvis»');
    expect(api.to('POST /api/voice/session')).toEqual([]);
    expect(globalThis.__homefyWakeFake?.listening()).toBe(true);

    await user.click(dialog.getByRole('button', { name: 'Pausar escuta' }));
    await waitFor(() =>
      expect(dialog.getByTestId('wake-status')).toHaveTextContent('Escuta pausada'),
    );
    expect(screen.getByTestId('voice-trigger')).toHaveAttribute('data-wake', 'paused');
    expect(globalThis.__homefyWakeFake).toBeUndefined();
    await user.click(dialog.getByRole('button', { name: 'Retomar escuta' }));
    await waitFor(() => expect(globalThis.__homefyWakeFake?.listening()).toBe(true));

    await user.click(dialog.getByTestId('wake-toggle'));
    await waitFor(() => expect(dialog.queryByTestId('wake-status')).toBeNull());
    expect(localStorage.getItem('hfy.voice.wake_word')).toBe('off');
    expect(screen.getByTestId('voice-trigger')).toHaveAttribute('data-wake', 'off');
  });

  it('com o teto do dia gasto, a escuta ligada fica à espera (sem microfone) e diz isso', async () => {
    const { dialog, user } = await open(ready({ state: 'cap_reached', remainingSeconds: 0 }));
    await user.click(dialog.getByTestId('wake-toggle'));
    await waitFor(() => expect(dialog.getByTestId('wake-status')).toHaveTextContent('à espera'));
    expect(globalThis.__homefyWakeFake).toBeUndefined();
    expect(screen.getByTestId('voice-trigger')).toHaveAttribute('data-wake', 'blocked');
  });
});

describe('a palavra abre a conversa', () => {
  it('o detector ouve «Jarvis»: a sessão nasce com `wake` (modelo e pontuação), o microfone fica aberto e a tela mostra a conversa', async () => {
    const { dialog, user, api } = await open(ready());
    await user.click(dialog.getByTestId('wake-toggle'));
    await waitFor(() => expect(globalThis.__homefyWakeFake?.listening()).toBe(true));
    globalThis.__homefyWakeFake?.trigger(0.77);
    await waitFor(() => expect(dialog.getByTestId('voice-active')).toBeInTheDocument());
    expect(api.to('POST /api/voice/session').map((c) => c.body)).toEqual([
      { wake: { model: 'fake', score: 0.77 } },
    ]);
    await waitFor(() => expect(globalThis.__homefyVoiceFake?.talking()).toBe(true));
    expect(screen.getByTestId('voice-trigger')).toHaveAttribute('data-wake', 'calling');
    // Encerrar devolve a escuta.
    await user.click(dialog.getByTestId('voice-end'));
    await waitFor(() => expect(globalThis.__homefyWakeFake?.listening()).toBe(true));
    expect(api.to(`POST /api/voice/session/${CALL}/end`)).toHaveLength(1);
  });
});
