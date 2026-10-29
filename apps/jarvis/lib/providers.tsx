'use client';

/**
 * Casca de dados do Jarvis: TanStack Query (`staleTime` de 30 s; o SSE invalida antes disso quando algo muda) e UMA
 * conexão SSE para a tela inteira (§12.2).
 */
import { QueryClient, QueryClientProvider, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState, type ReactNode } from 'react';
import { ApiError, setUnauthorizedHandler } from './api';
import { connectEventStream } from './event-stream';
import { invalidationsFor } from './invalidate';
import { useJarvisStore } from './store';
import { VoiceNavigation } from '@/components/voice/VoiceNavigation';
import { VoiceProvider } from './voice/provider';
import { fetchAuthState } from './webauthn';

function makeQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        retry: (failures, error) =>
          failures < 2 &&
          (!(error instanceof ApiError) || error.status === 0 || error.status >= 500),
      },
    },
  });
}

function toLogin(): void {
  window.location.assign('/login');
}

function RealtimeBridge(): null {
  const queryClient = useQueryClient();
  const setConnection = useJarvisStore((s) => s.setConnection);

  useEffect(() => {
    setUnauthorizedHandler(toLogin);
    const stream = connectEventStream({
      url: '/api/stream',
      createSource: (url) => new EventSource(url, { withCredentials: true }),
      onStatus: setConnection,
      onEvent: (event) => {
        for (const queryKey of invalidationsFor(event))
          void queryClient.invalidateQueries({ queryKey });
      },
      onResync: () => void queryClient.invalidateQueries(),
      onReconnected: () => void queryClient.invalidateQueries(),
      onDisconnected: () => {
        // O EventSource não diz POR QUE caiu. Se foi a sessão que acabou, volta ao login em vez de insistir.
        fetchAuthState()
          .then((state) => {
            if (!state.authenticated) toLogin();
          })
          .catch(() => undefined);
      },
    });
    return () => {
      stream.close();
      setUnauthorizedHandler(null);
    };
  }, [queryClient, setConnection]);

  return null;
}

export function Providers({ children }: { children: ReactNode }): ReactNode {
  const [queryClient] = useState(makeQueryClient);
  return (
    <QueryClientProvider client={queryClient}>
      <RealtimeBridge />
      <VoiceProvider>
        <VoiceNavigation />
        {children}
      </VoiceProvider>
    </QueryClientProvider>
  );
}
