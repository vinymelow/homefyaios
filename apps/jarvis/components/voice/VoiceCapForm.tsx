'use client';

import { Fingerprint } from 'lucide-react';
import { useId, useState } from 'react';
import { parseCapMinutes, useSetVoiceCap, VOICE_CAP_MAX_MINUTES } from '@/lib/voice/cap';
import { Button } from '../ui/button';

/**
 * Define o teto diário de minutos de voz. Sem teto definido pelo dono não há conversa (INV-011): nenhum valor vem pronto, o dono
 * escolhe. Confirma com a passkey, porque o teto limita um gasto.
 */
export function VoiceCapForm({ current }: { current: number | null }) {
  const inputId = useId();
  const [raw, setRaw] = useState('');
  const set = useSetVoiceCap();
  const minutes = parseCapMinutes(raw);
  const invalid = raw.trim() !== '' && minutes === null;

  return (
    <form
      data-testid="voice-cap-form"
      className="mt-3 flex flex-col gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        if (minutes !== null) set.mutate(minutes);
      }}
    >
      <label htmlFor={inputId} className="text-sm font-medium">
        Teto diário de voz, em minutos
        {current !== null ? <span className="font-normal text-dim"> (hoje: {current})</span> : null}
      </label>
      <div className="flex gap-2">
        <input
          id={inputId}
          data-testid="voice-cap-input"
          inputMode="numeric"
          autoComplete="off"
          value={raw}
          onChange={(e) => setRaw(e.target.value)}
          aria-invalid={invalid}
          aria-describedby={`${inputId}-help`}
          placeholder="ex.: 30"
          className="h-10 w-28 rounded-(--radius-control) border border-border bg-bg px-3 text-sm"
        />
        <Button
          type="submit"
          variant="primary"
          data-testid="voice-cap-save"
          disabled={minutes === null || set.isPending}
        >
          <Fingerprint aria-hidden className="size-4" />
          {set.isPending ? 'Confirmando…' : 'Definir com a passkey'}
        </Button>
      </div>
      <p id={`${inputId}-help`} className={invalid ? 'text-xs text-attention' : 'text-xs text-dim'}>
        Um número inteiro de 0 a {VOICE_CAP_MAX_MINUTES}. Zero desliga a voz. Cada conversa conta
        pelo prazo inteiro até ser encerrada, e o dia é o do seu relógio.
      </p>
      {set.isError ? (
        <p role="alert" data-testid="voice-cap-error" className="text-sm text-attention">
          {set.error.message}
        </p>
      ) : null}
      {set.isSuccess ? (
        <p role="status" data-testid="voice-cap-saved" className="text-sm text-ok">
          Teto de {set.data.value} min por dia definido.
        </p>
      ) : null}
    </form>
  );
}
