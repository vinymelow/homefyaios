'use client';

import { Mic, Send } from 'lucide-react';
import { useId, useState } from 'react';
import { errorMessage } from '@/lib/api';
import { useDictation } from '@/lib/dictation';
import { REQUEST_TEXT_MAX, REQUEST_TEXT_MIN } from '@/lib/studio';
import type { StudioAccepted, StudioRequest } from '@homefy/contracts/studio';
import type { UseMutationResult } from '@tanstack/react-query';
import { Button } from '../ui/button';

/**
 * Um pedido por texto ou voz (M11; T-1108, T-1109): "Pedir mudança" na ficha e "Criar agente" na lista. O texto é do dono (instrução dele); ditado,
 * vai com `channel: voice`. Depois de enviado, a resposta do Instrutor volta como cartão nesta tela; aqui só fica a frase da API.
 */
export function RequestBox({
  label,
  hint,
  placeholder,
  sendLabel,
  testId,
  mutation,
  disabled = false,
}: {
  label: string;
  hint: string;
  placeholder: string;
  sendLabel: string;
  testId: string;
  mutation: UseMutationResult<StudioAccepted, Error, StudioRequest>;
  disabled?: boolean;
}) {
  const fieldId = useId();
  const hintId = useId();
  const [text, setText] = useState('');
  const [dictated, setDictated] = useState(false);
  const { canDictate, listening, toggle } = useDictation((said) => {
    setText((current) => (current ? `${current} ${said}` : said).slice(0, REQUEST_TEXT_MAX));
    setDictated(true);
  });
  const trimmed = text.trim();
  const valid = trimmed.length >= REQUEST_TEXT_MIN && trimmed.length <= REQUEST_TEXT_MAX;

  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        if (!valid || mutation.isPending || disabled) return;
        mutation.mutate(
          { text: trimmed, channel: dictated ? 'voice' : 'jarvis' },
          {
            onSuccess: () => {
              setText('');
              setDictated(false);
            },
          },
        );
      }}
    >
      <label htmlFor={fieldId} className="text-sm font-medium">
        {label}
      </label>
      <p id={hintId} className="text-xs text-dim">
        {hint}
      </p>
      <textarea
        id={fieldId}
        aria-describedby={hintId}
        data-testid={`${testId}-text`}
        value={text}
        maxLength={REQUEST_TEXT_MAX}
        rows={3}
        placeholder={placeholder}
        onChange={(event) => setText(event.target.value)}
        className="rounded-(--radius-control) border border-border bg-bg px-3 py-2 text-sm"
      />
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="submit"
          variant="primary"
          size="sm"
          data-testid={`${testId}-send`}
          disabled={!valid || mutation.isPending || disabled}
        >
          <Send aria-hidden className="size-4" />
          {mutation.isPending ? 'Enviando…' : sendLabel}
        </Button>
        {canDictate ? (
          <Button variant="ghost" size="sm" onClick={toggle} aria-pressed={listening}>
            <Mic aria-hidden className="size-4" />
            {listening ? 'Parar' : 'Ditar'}
          </Button>
        ) : null}
      </div>
      {mutation.isSuccess ? (
        <p role="status" data-testid={`${testId}-result`} className="text-sm text-dim">
          {mutation.data.detail}
        </p>
      ) : null}
      {mutation.isError ? (
        <p role="alert" className="text-sm text-attention">
          {errorMessage(mutation.error)}
        </p>
      ) : null}
    </form>
  );
}
