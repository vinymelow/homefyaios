'use client';

import { OverviewResponse } from '@homefy/contracts';
import { useQuery } from '@tanstack/react-query';
import { AudioLines, Ear, EarOff, Mic } from 'lucide-react';
import { useId, useRef } from 'react';
import { apiGet } from '@/lib/api';
import { useVoice, useWake } from '@/lib/voice/provider';
import { voiceStatusText } from '@/lib/voice/status';
import { wakeIndicator } from '@/lib/voice/wake/status';
import { Button } from '../ui/button';
import { VoicePanel } from './VoicePanel';

/**
 * O botão de voz da casca (§12.4): abre o painel da conversa. Em repouso diz "Voz"; com a conversa em andamento mostra o estado
 * (ouvindo, falando) e continua à vista mesmo com o painel fechado, para o dono nunca esquecer um microfone aberto. Só mostra o que
 * o servidor diz em `channels.voice`: sem a chave (off) ou sem o teto, o painel explica o que falta, em vez de esconder o botão.
 */
export function VoiceButton() {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const voice = useVoice();
  const wake = useWake();
  const overview = useQuery({
    queryKey: ['overview'],
    queryFn: () => apiGet('/api/overview', OverviewResponse),
  });
  const channel = overview.data?.channels.voice;
  if (!channel) return null;

  const conversing = voice.phase !== 'idle';
  // Com a escuta ligada (M12), o botão é o indicador do microfone, sempre à vista: ouvindo a palavra, pausada, ou na conversa.
  const indicator = wakeIndicator(wake, voice.phase);
  const label = conversing
    ? voice.phase === 'active'
      ? voiceStatusText(voice.status, voice.talking)
      : 'Voz…'
    : (indicator?.label ?? 'Voz');

  return (
    <>
      <Button
        data-testid="voice-trigger"
        className="max-lg:w-10 max-lg:px-0"
        data-phase={voice.phase}
        data-wake={indicator?.state ?? 'off'}
        variant={conversing ? 'primary' : 'secondary'}
        aria-haspopup="dialog"
        onClick={() => dialog.current?.showModal()}
      >
        {conversing ? (
          <AudioLines aria-hidden className="size-4" />
        ) : indicator?.state === 'listening' ? (
          <Ear aria-hidden className="size-4 text-ok" />
        ) : indicator?.state === 'paused' ? (
          <EarOff aria-hidden className="size-4 text-dim" />
        ) : (
          <Mic aria-hidden className="size-4" />
        )}
        <span className="max-lg:sr-only">{label}</span>
      </Button>

      <dialog
        ref={dialog}
        data-testid="voice-dialog"
        aria-labelledby={titleId}
        className="m-auto w-[min(92vw,30rem)] rounded-(--radius-card) border border-border bg-surface shadow-card p-5 text-text backdrop:bg-black/60"
      >
        <div className="flex items-start justify-between gap-3">
          <h2 id={titleId} className="text-lg font-semibold">
            Conversa por voz
          </h2>
          <Button size="sm" variant="ghost" onClick={() => dialog.current?.close()}>
            Fechar
          </Button>
        </div>
        <VoicePanel channel={channel} />
      </dialog>
    </>
  );
}
