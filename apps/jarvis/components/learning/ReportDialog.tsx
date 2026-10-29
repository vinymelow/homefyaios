'use client';

import { Mic } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { errorMessage } from '@/lib/api';
import { useDictation } from '@/lib/dictation';
import {
  FEEDBACK_TEXT_MAX,
  FEEDBACK_TEXT_MIN,
  useReportFailure,
  type FeedbackTargetKind,
} from '@/lib/learning';
import { Button } from '../ui/button';

/** O diálogo do "Reportar falha": o texto do dono (digitado ou ditado) e o envio. Carregado só no clique. */
export function ReportDialog({
  kind,
  id,
  label,
  testId,
  onDone,
  onClose,
}: {
  kind: FeedbackTargetKind;
  id: string;
  label: string;
  testId: string;
  onDone: (text: string) => void;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const fieldId = useId();
  const [text, setText] = useState('');
  const [dictated, setDictated] = useState(false);
  const report = useReportFailure();
  const {
    canDictate,
    listening,
    toggle: dictate,
  } = useDictation((said) => {
    setText((current) => (current ? `${current} ${said}` : said).slice(0, FEEDBACK_TEXT_MAX));
    setDictated(true);
  });

  useEffect(() => {
    const element = dialog.current;
    if (element && !element.open) element.showModal();
  }, []);

  const trimmed = text.trim();
  const valid = trimmed.length >= FEEDBACK_TEXT_MIN && trimmed.length <= FEEDBACK_TEXT_MAX;

  return (
    <dialog
      ref={dialog}
      data-testid={`report-dialog-${testId}`}
      aria-labelledby={titleId}
      onClose={onClose}
      className="m-auto max-h-[92dvh] w-[min(94vw,32rem)] overflow-y-auto rounded-(--radius-card) border border-border bg-surface p-5 text-text shadow-card backdrop:bg-black/60"
    >
      <form
        className="flex flex-col gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          if (!valid || report.isPending) return;
          report.mutate(
            { target: { kind, id }, text: trimmed, channel: dictated ? 'voice' : 'jarvis' },
            { onSuccess: (accepted) => onDone(`Anotado. ${accepted.redo.detail}`) },
          );
        }}
      >
        <h2 id={titleId} className="text-lg font-semibold">
          Ajustar
        </h2>
        <p className="text-sm text-dim">
          {label}: diga o que mudar. O agente refaz com a sua observação e, quando você aprovar a
          versão nova, o sistema aprende para a próxima vir certa.
        </p>
        <label htmlFor={fieldId} className="text-sm font-medium">
          O que está errado
        </label>
        <textarea
          id={fieldId}
          data-testid={`report-text-${testId}`}
          value={text}
          maxLength={FEEDBACK_TEXT_MAX}
          rows={4}
          onChange={(event) => setText(event.target.value)}
          className="rounded-(--radius-control) border border-border bg-bg p-2 text-sm"
        />
        {report.isError ? (
          <p role="alert" className="text-sm text-attention">
            {errorMessage(report.error)}
          </p>
        ) : null}
        <div className="flex flex-wrap items-center justify-end gap-2">
          {canDictate ? (
            <Button variant="ghost" size="sm" onClick={dictate} aria-pressed={listening}>
              <Mic aria-hidden className="size-4" />
              {listening ? 'Parar' : 'Ditar'}
            </Button>
          ) : null}
          <Button variant="secondary" size="sm" onClick={() => dialog.current?.close()}>
            Cancelar
          </Button>
          <Button
            type="submit"
            variant="primary"
            size="sm"
            disabled={!valid || report.isPending}
            data-testid={`report-send-${testId}`}
          >
            Enviar
          </Button>
        </div>
      </form>
    </dialog>
  );
}
