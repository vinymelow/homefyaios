'use client';

/**
 * A casca da voz (§12.2, §12.4): UM controlador por tela, compartilhado pelo botão, pelo painel e pelo anel do HUD, mais dois
 * cuidados que não pertencem a nenhum deles: encerrar a chamada quando a aba fecha e fechar a que sobrou de uma recarga.
 * Sem o provedor (testes de outros componentes), `useVoice` devolve um controlador inerte em repouso.
 */
import { OverviewResponse } from '@homefy/contracts';
import { useQuery } from '@tanstack/react-query';
import {
  createContext,
  lazy,
  Suspense,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from 'react';
import { useStore } from 'zustand';
import { createStore } from 'zustand/vanilla';
import { apiGet } from '../api';
import {
  createVoiceController,
  INITIAL_VOICE_STATE,
  type VoiceController,
  type VoiceState,
} from './controller';
import { createLazyWakeController } from './wake/lazy';
import { INITIAL_WAKE_UI, type WakeController, type WakeUiState } from './wake/types';

// A navegação do `show_department` só desce quando o modelo pede um departamento (o roteador do Next vive dentro dele).
const VoiceNavigation = lazy(() =>
  import('@/components/voice/VoiceNavigation').then((m) => ({ default: m.VoiceNavigation })),
);

interface VoiceShell {
  voice: VoiceController;
  wake: WakeController;
}

const VoiceContext = createContext<VoiceShell | null>(null);

const INERT_VOICE: VoiceController = {
  store: createVoiceController({
    createSession: () => Promise.reject(new Error('a voz não está montada')),
    endSession: () => Promise.resolve(),
    reportHeard: () => Promise.resolve(),
    createTransport: () => Promise.reject(new Error('a voz não está montada')),
    storage: null,
  }).store,
  start: () => Promise.resolve(),
  end: () => Promise.resolve(),
  setTalking: () => undefined,
  setHandsFree: () => undefined,
  sendText: () => Promise.reject(new Error('a voz não está montada')),
  dismissShownCard: () => undefined,
  endOnPageHide: () => undefined,
  adoptStale: () => Promise.resolve(),
};
const INERT_WAKE: WakeController = {
  store: createStore<WakeUiState>(() => ({ ...INITIAL_WAKE_UI })),
  load: () => Promise.resolve(),
  configure: () => undefined,
  setEnabled: () => undefined,
  pause: () => undefined,
  resume: () => undefined,
  dispose: () => undefined,
};

function VoiceLifecycle({ shell }: { shell: VoiceShell }): ReactNode {
  const { voice: controller, wake } = shell;
  const overview = useQuery({
    queryKey: ['overview'],
    queryFn: () => apiGet('/api/overview', OverviewResponse),
  });
  const channel = overview.data?.channels.voice;
  const { shownDepartment } = useVoice();
  const openCallId = channel?.openCall?.callId ?? null;

  useEffect(() => {
    void controller.adoptStale(openCallId);
  }, [controller, openCallId]);

  // A escuta em dois estágios (M12) lê os seus parâmetros do servidor: o modo (de verdade ou falso), o silêncio que fecha e o padrão.
  useEffect(() => {
    if (!channel || channel.mode === null) return;
    wake.configure({
      mode: channel.mode,
      idleCloseSeconds: channel.idleCloseSeconds,
      serverDefault: channel.wakeWordDefault,
      voiceReady: channel.state === 'ready',
    });
  }, [wake, channel]);

  useEffect(() => {
    const leave = (): void => controller.endOnPageHide();
    window.addEventListener('pagehide', leave);
    return () => {
      window.removeEventListener('pagehide', leave);
      controller.endOnPageHide();
      wake.dispose();
    };
  }, [controller, wake]);
  return shownDepartment === null ? null : (
    <Suspense fallback={null}>
      <VoiceNavigation />
    </Suspense>
  );
}

export function VoiceProvider({
  controller,
  wake,
  children,
}: {
  /** Os testes passam o seu; em produção o provedor cria um com o cliente de verdade. */
  controller?: VoiceController;
  wake?: WakeController;
  children: ReactNode;
}): ReactNode {
  // A navegação do `show_department` fica em `components/voice/VoiceNavigation.tsx` (precisa do roteador do Next, que o provedor não tem).
  const [shell] = useState<VoiceShell>(() => {
    const voice = controller ?? createVoiceController();
    return { voice, wake: wake ?? createLazyWakeController({ voice }) };
  });
  return (
    <VoiceContext.Provider value={shell}>
      <VoiceLifecycle shell={shell} />
      {children}
    </VoiceContext.Provider>
  );
}

export function useVoiceController(): VoiceController {
  return useContext(VoiceContext)?.voice ?? INERT_VOICE;
}

/** A escuta em dois estágios (M12): o estado e o controlador (inertes sem provedor). */
export function useWake(): WakeUiState & { controller: WakeController } {
  const controller = useContext(VoiceContext)?.wake ?? INERT_WAKE;
  const state = useStore(controller.store);
  return { ...state, controller };
}

/** O estado da conversa por voz (em repouso, sem provedor). */
export function useVoice(): VoiceState & { controller: VoiceController } {
  const controller = useVoiceController();
  const state = useStore(controller.store);
  return { ...state, controller };
}

export { INITIAL_VOICE_STATE };
