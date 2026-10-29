'use client';

import { Ear, EarOff, Pause, Play } from 'lucide-react';
import { useEffect, useId } from 'react';
import { Button } from '../ui/button';
import { useWake } from '@/lib/voice/provider';
import { wakeStatusText } from '@/lib/voice/wake/status-text';

/**
 * A escuta em dois estágios (M12; ADR-054 ponto 3), só no computador: a palavra "Jarvis" é detectada LOCALMENTE (sem rede, sem custo) e só
 * então a conversa abre; ela fecha depois do silêncio configurado. A escolha é deste aparelho e começa desligada. "Pausar escuta" fecha o
 * microfone local sem mexer na escolha.
 */
export function WakeSettings({ idleCloseSeconds }: { idleCloseSeconds: number }) {
  const wake = useWake();
  const { controller } = wake;
  const toggleId = useId();
  // Abrir a seção baixa o controlador de verdade: o estado passa a ser o deste aparelho.
  useEffect(() => {
    void controller.load();
  }, [controller]);
  if (!wake.capable) {
    return (
      <p data-testid="wake-unavailable" className="mt-2 text-xs text-dim">
        Neste aparelho a voz é pelo botão: a escuta sempre ligada existe só no computador.
      </p>
    );
  }
  return (
    <section
      data-testid="wake-settings"
      className="mt-2 flex flex-col gap-2 rounded-(--radius-control) border border-border bg-bg p-3"
    >
      <label htmlFor={toggleId} className="flex items-start gap-2">
        <input
          id={toggleId}
          data-testid="wake-toggle"
          type="checkbox"
          className="mt-0.5"
          checked={wake.enabled}
          onChange={(event) => controller.setEnabled(event.currentTarget.checked)}
        />
        <span>
          <span className="font-medium">Escuta sempre ligada neste computador</span>
          <span className="block text-xs text-dim">
            Diga «Jarvis» para falar. A palavra é reconhecida aqui, no navegador, sem rede; a
            conversa abre só depois e fecha após {idleCloseSeconds} s de silêncio. Nenhum áudio é
            guardado.
          </span>
        </span>
      </label>
      {wake.enabled ? (
        <div className="flex flex-wrap items-center gap-2">
          <p
            data-testid="wake-status"
            role="status"
            data-wake={wake.phase}
            className="flex items-center gap-1.5"
          >
            {wake.listening ? (
              <Ear aria-hidden className="size-4 text-ok" />
            ) : (
              <EarOff aria-hidden className="size-4 text-dim" />
            )}
            {wakeStatusText(wake)}
          </p>
          {wake.phase === 'listening' || wake.phase === 'paused' ? (
            <Button
              size="sm"
              variant="secondary"
              data-testid="wake-pause"
              onClick={() => (wake.phase === 'paused' ? controller.resume() : controller.pause())}
            >
              {wake.phase === 'paused' ? (
                <Play aria-hidden className="size-4" />
              ) : (
                <Pause aria-hidden className="size-4" />
              )}
              {wake.phase === 'paused' ? 'Retomar escuta' : 'Pausar escuta'}
            </Button>
          ) : null}
        </div>
      ) : null}
      {wake.error ? (
        <p role="alert" data-testid="wake-error" className="text-xs text-attention">
          {wake.error}
        </p>
      ) : null}
    </section>
  );
}
