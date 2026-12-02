'use client';

import type { OverviewResponse } from '@homefy/contracts';
import { Info, Mic, MicOff, PhoneOff } from 'lucide-react';
import { lazy, Suspense, useRef, useState, useSyncExternalStore } from 'react';
import { cn } from '@/lib/cn';
import { formatDuration, formatMicroUsd } from '@/lib/format';
import {
  chooseMicMode,
  getMicModeServerSnapshot,
  getMicModeSnapshot,
  subscribeMicMode,
  type MicMode,
} from '@/lib/voice/mic-mode';
import { initialPress, pressCancel, pressDown, pressUp, type PressState } from '@/lib/voice/press';
import { useVoice, useWake } from '@/lib/voice/provider';
import { voiceStatusText } from '@/lib/voice/status';
import { Button } from '../ui/button';
import { Composer } from './Composer';
import { ShownCard } from './ShownCard';
import { VoiceCapForm } from './VoiceCapForm';

const WakeSettings = lazy(() =>
  import('./WakeSettings').then((m) => ({ default: m.WakeSettings })),
);

type VoiceChannel = OverviewResponse['channels']['voice'];

/** Quanto sobra do dia, em minutos inteiros, para o dono decidir se vale começar. */
function remaining(channel: VoiceChannel): string {
  if (channel.remainingSeconds === null) return 'sem teto definido';
  const left = Math.max(0, channel.remainingSeconds);
  return `${Math.floor(left / 60)} min de ${channel.capMinutes ?? 0} min`;
}

/** O conteúdo do painel de voz: o que falta para falar (ligar, definir o teto) ou a conversa em si. */
export function VoicePanel({ channel }: { channel: VoiceChannel }) {
  const voice = useVoice();

  if (channel.state === 'off') {
    return (
      <p data-testid="voice-off" className="mt-2 text-sm text-dim">
        A voz não está ligada neste ambiente (falta a chave da Ultravox no alfred-api). O resto do
        Jarvis funciona normalmente.
      </p>
    );
  }

  const conversing = voice.phase !== 'idle';
  return (
    <div className="mt-2 flex flex-col gap-3 text-sm">
      {channel.mode === 'fake' ? (
        <p data-testid="voice-fake-badge" className="flex items-center gap-1.5 text-xs text-dim">
          <Info aria-hidden className="size-3.5 shrink-0 text-working" />
          Voz simulada: nenhuma Ultravox de verdade, nenhum áudio.
        </p>
      ) : null}

      {channel.state === 'needs_cap' ? (
        <>
          <p data-testid="voice-needs-cap">
            Antes da primeira conversa, defina quantos minutos de voz o Jarvis pode gastar por dia.
            Sem teto, não há voz.
          </p>
          <VoiceCapForm current={null} />
        </>
      ) : null}

      {channel.state === 'cap_reached' && !conversing ? (
        <>
          <p data-testid="voice-cap-reached">
            O teto de hoje ({channel.capMinutes} min) já foi usado. A voz volta amanhã, ou você sobe
            o teto.
          </p>
          <VoiceCapForm current={channel.capMinutes} />
        </>
      ) : null}

      {!conversing && voice.lastCall !== null ? <LastCall summary={voice.lastCall} /> : null}

      {conversing ? (
        <ActiveCall />
      ) : channel.state === 'ready' ? (
        <>
          <StartCall channel={channel} />
          <ChangeCap current={channel.capMinutes} />
        </>
      ) : null}

      {channel.state === 'ready' || conversing ? <Composer /> : null}

      {channel.state === 'ready' || channel.state === 'cap_reached' ? (
        <WakeSection idleCloseSeconds={channel.idleCloseSeconds} />
      ) : null}

      {voice.error ? (
        <p role="alert" data-testid="voice-error" className="text-attention">
          {voice.error}
        </p>
      ) : null}
    </div>
  );
}

/**
 * O teto já definido pode mudar (subir, baixar ou zerar para desligar a voz) sem sair do painel. Fica atrás de um `<details>`
 * (nativo: abre e fecha pelo teclado) para o formulário não disputar o lugar do botão de começar a conversa.
 */
function ChangeCap({ current }: { current: number | null }) {
  return (
    <details data-testid="voice-cap-change" className="text-sm">
      <summary className="w-fit cursor-pointer text-dim underline-offset-2 hover:underline">
        Mudar o teto diário
      </summary>
      <VoiceCapForm current={current} />
    </details>
  );
}

/**
 * A escuta em dois estágios (M12; ADR-054 ponto 3): uma seção recolhida. O conteúdo (a escolha, o estado, "Pausar escuta") é um pedaço à parte,
 * baixado só quando o dono abre a seção ou quando a escuta já está ligada neste aparelho (INV-023: nada dela na primeira carga).
 */
function WakeSection({ idleCloseSeconds }: { idleCloseSeconds: number }) {
  const { enabled } = useWake();
  const [opened, setOpened] = useState(false);
  return (
    <details
      data-testid="wake-details"
      className="text-sm"
      onToggle={(event) => event.currentTarget.open && setOpened(true)}
    >
      <summary
        data-testid="wake-summary"
        className="w-fit cursor-pointer text-dim underline-offset-2 hover:underline"
      >
        Escuta sempre ligada (só no computador)
      </summary>
      {opened || enabled ? (
        <Suspense fallback={<p className="mt-2 text-xs text-dim">Carregando…</p>}>
          <WakeSettings idleCloseSeconds={idleCloseSeconds} />
        </Suspense>
      ) : null}
    </details>
  );
}

/** A escolha de como falar fica neste aparelho (ADR-066): mãos livres (padrão) ou segurar para falar. */
function useMicMode(): [MicMode, (mode: MicMode) => void] {
  const mode = useSyncExternalStore(subscribeMicMode, getMicModeSnapshot, getMicModeServerSnapshot);
  return [mode, chooseMicMode];
}

/** O resumo da conversa que acabou: quanto durou e o custo ESTIMADO (a fatura da Ultravox é a que vale). */
function LastCall({ summary }: { summary: { seconds: number; costUsdMicros: number } }) {
  return (
    <p
      data-testid="voice-last-call"
      role="status"
      className="rounded-(--radius-control) border border-border bg-bg p-2"
    >
      <span className="font-medium">Conversa finalizada.</span> Duração:{' '}
      <span className="num">{formatDuration(summary.seconds)}</span>. Custo estimado:{' '}
      <span data-testid="voice-last-cost" className="num font-medium">
        {formatMicroUsd(summary.costUsdMicros)}
      </span>
      .<span className="block text-xs text-dim">A fatura da Ultravox é a que vale.</span>
    </p>
  );
}

function StartCall({ channel }: { channel: VoiceChannel }) {
  const { controller } = useVoice();
  const [mode, setMode] = useMicMode();
  return (
    <div className="flex flex-col gap-2">
      <p data-testid="voice-remaining" className="text-dim">
        Hoje: sobram {remaining(channel)}.
      </p>
      <Button
        variant="primary"
        data-testid="voice-start"
        className="w-fit"
        onClick={() => void controller.start({ handsFree: mode === 'free' })}
      >
        <Mic aria-hidden className="size-4" />
        Começar conversa
      </Button>
      <p className="text-xs text-dim">
        {mode === 'free'
          ? 'Depois de começar, fale à vontade: o microfone fica aberto até você finalizar.'
          : 'Você vai segurar o botão para falar.'}
      </p>
      <button
        type="button"
        data-testid="voice-mode-start"
        className="w-fit text-xs text-dim underline underline-offset-2"
        onClick={() => setMode(mode === 'free' ? 'ptt' : 'free')}
      >
        {mode === 'free' ? 'Prefiro segurar para falar' : 'Voltar para mãos livres'}
      </button>
    </div>
  );
}

function ActiveCall() {
  const voice = useVoice();
  const { controller } = voice;
  const starting = voice.phase === 'starting';
  const ending = voice.phase === 'ending';
  const recent = voice.transcripts.slice(-6);
  const [, setMode] = useMicMode();
  const quiet = voice.status === 'idle' || voice.status === 'listening';
  const switchMode = (next: MicMode): void => {
    setMode(next);
    controller.setHandsFree(next === 'free');
  };

  return (
    <div className="flex flex-col gap-3" data-testid="voice-active">
      <p data-testid="voice-status" role="status" className="font-medium">
        {starting
          ? 'Iniciando a conversa…'
          : ending
            ? 'Encerrando…'
            : voice.handsFree && !voice.talking && quiet
              ? 'Microfone silenciado'
              : voiceStatusText(voice.status, voice.talking)}
      </p>

      {voice.handsFree ? (
        <MuteButton disabled={voice.phase !== 'active'} />
      ) : (
        <TalkButton disabled={voice.phase !== 'active'} />
      )}
      <button
        type="button"
        data-testid="voice-mode-switch"
        disabled={voice.phase !== 'active'}
        className="w-fit text-xs text-dim underline underline-offset-2 disabled:opacity-50"
        onClick={() => switchMode(voice.handsFree ? 'ptt' : 'free')}
      >
        {voice.handsFree ? 'Prefiro segurar para falar' : 'Voltar para mãos livres'}
      </button>

      <ol
        aria-label="Conversa"
        aria-live="polite"
        data-testid="voice-transcripts"
        className="flex max-h-48 flex-col gap-1 overflow-y-auto rounded-(--radius-control) border border-border bg-bg p-2"
      >
        {recent.length === 0 ? (
          <li className="text-dim">Nada dito ainda.</li>
        ) : (
          recent.map((line) => (
            <li key={line.ordinal} data-speaker={line.speaker}>
              <span className="font-medium">
                {line.speaker === 'user'
                  ? line.medium === 'text'
                    ? 'Você (texto)'
                    : 'Você'
                  : 'Jarvis'}
                :{' '}
              </span>
              <span className={cn(!line.final && 'text-dim')}>{line.text}</span>
            </li>
          ))
        )}
      </ol>

      {voice.shownCard !== null ? (
        <ShownCard code={voice.shownCard} onDismiss={() => controller.dismissShownCard()} />
      ) : null}

      <Button
        variant="danger"
        data-testid="voice-end"
        className="w-fit"
        disabled={ending}
        onClick={() => void controller.end()}
      >
        <PhoneOff aria-hidden className="size-4" />
        Finalizar conversa
      </Button>
    </div>
  );
}

/** Mãos livres (ADR-066): o microfone já está aberto; este botão só o silencia e reabre, sem encerrar a conversa. */
function MuteButton({ disabled }: { disabled: boolean }) {
  const { talking, controller } = useVoice();
  return (
    <button
      type="button"
      data-testid="voice-mute"
      aria-pressed={!talking}
      disabled={disabled}
      onClick={() => controller.setTalking(!talking)}
      className={cn(
        'flex min-h-16 w-full items-center justify-center gap-3 rounded-(--radius-card) border border-border px-4 text-base font-medium select-none transition-colors duration-(--motion-ui) disabled:opacity-50',
        talking ? 'bg-accent text-on-accent' : 'bg-surface-2 text-text hover:bg-border',
      )}
    >
      {talking ? <Mic aria-hidden className="size-5" /> : <MicOff aria-hidden className="size-5" />}
      <span>
        {talking ? 'Microfone aberto: toque para silenciar' : 'Silenciado: toque para falar'}
      </span>
    </button>
  );
}

const TALK_KEYS = new Set(['Space', 'Enter']);

/**
 * Segurar para falar (push-to-talk): o microfone só abre enquanto o botão está apertado. Um toque curto o trava aberto até o
 * próximo toque (para quem não consegue segurar). Funciona só com o teclado: Espaço ou Enter, seguros ou em toque curto.
 * Quem diz se o microfone está aberto é o controlador (`talking`); a máquina de toques só decide quando pedir a ele.
 */
function TalkButton({ disabled }: { disabled: boolean }) {
  const { talking, controller } = useVoice();
  const [press, setPress] = useState<PressState>(initialPress);
  const pressRef = useRef<PressState>(initialPress);

  const apply = (next: PressState): void => {
    pressRef.current = next;
    setPress(next);
    controller.setTalking(next.talking);
  };
  const down = (): void => apply(pressDown(pressRef.current, performance.now()));
  const up = (): void => apply(pressUp(pressRef.current, performance.now()));
  const cancel = (): void => {
    // Perdeu o foco no meio da fala: nunca deixa o microfone aberto por acidente (salvo o travado de propósito).
    if (pressRef.current.latched) return;
    if (pressRef.current.downAt === null && !pressRef.current.talking) return;
    apply(pressCancel());
  };

  const latched = talking && press.latched;
  return (
    <button
      type="button"
      data-testid="voice-talk"
      aria-pressed={talking}
      disabled={disabled}
      onPointerDown={(event) => {
        event.currentTarget.setPointerCapture?.(event.pointerId);
        down();
      }}
      onPointerUp={up}
      onPointerCancel={cancel}
      onContextMenu={(event) => event.preventDefault()}
      onKeyDown={(event) => {
        if (!TALK_KEYS.has(event.code)) return;
        event.preventDefault();
        if (!event.repeat) down();
      }}
      onKeyUp={(event) => {
        if (!TALK_KEYS.has(event.code)) return;
        event.preventDefault();
        up();
      }}
      onBlur={cancel}
      className={cn(
        'flex min-h-16 w-full touch-none items-center justify-center gap-3 rounded-(--radius-card) border border-border px-4 text-base font-medium select-none transition-colors duration-(--motion-ui) disabled:opacity-50',
        talking ? 'bg-accent text-on-accent' : 'bg-surface-2 text-text hover:bg-border',
      )}
    >
      {talking ? <Mic aria-hidden className="size-5" /> : <MicOff aria-hidden className="size-5" />}
      <span>
        {latched
          ? 'Microfone aberto: toque para fechar'
          : talking
            ? 'Falando: solte para enviar'
            : 'Segure para falar'}
      </span>
    </button>
  );
}
