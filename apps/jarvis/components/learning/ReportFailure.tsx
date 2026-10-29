'use client';

import { Flag, Mic } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { errorMessage } from '@/lib/api';
import {
  FEEDBACK_TEXT_MAX,
  FEEDBACK_TEXT_MIN,
  useReportFailure,
  type FeedbackTargetKind,
} from '@/lib/learning';
import { Button } from '../ui/button';

/**
 * "Reportar falha" (M11; ADR-049 §1; T-1105): em toda entrega de agente. O dono diz, por texto ou ditando, o que está errado; a queixa vai ao
 * Ledger e a entrega volta ao agente que a fez, com a queixa como instrução dele. Quando o dono aprovar uma versão posterior, o Instrutor propõe
 * a lição (cartão "Aprender isto?"). `testId` diferencia os botões de uma mesma tela.
 */
export function ReportFailure({
  kind,
  id,
  label,
  testId,
}: {
  kind: FeedbackTargetKind;
  id: string;
  /** O que é a entrega, curto ("o rascunho de reconquista"): entra no título do diálogo. */
  label: string;
  testId: string;
}) {
  const [open, setOpen] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  return (
    <div className="flex flex-col gap-1">
      <Button
        size="sm"
        variant="ghost"
        data-testid={`report-${testId}`}
        onClick={() => {
          setResult(null);
          setOpen(true);
        }}
      >
        <Flag aria-hidden className="size-4" />
        Reportar falha
      </Button>
      {result ? (
        <p role="status" className="text-sm text-dim" data-testid={`report-result-${testId}`}>
          {result}
        </p>
      ) : null}
      {open ? (
        <ReportDialog
          kind={kind}
          id={id}
          label={label}
          testId={testId}
          onDone={(text) => {
            setResult(text);
            setOpen(false);
          }}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </div>
  );
}

/** O reconhecimento de fala do navegador, quando existe (Chrome, Safari). Sem ele, o botão de ditar não aparece. */
interface Recognition {
  lang: string;
  interimResults: boolean;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onend: (() => void) | null;
  onerror: (() => void) | null;
  start(): void;
  stop(): void;
}
function speechRecognition(): (new () => Recognition) | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: new () => Recognition;
    webkitSpeechRecognition?: new () => Recognition;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

function ReportDialog({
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
  const [listening, setListening] = useState(false);
  const recognition = useRef<Recognition | null>(null);
  const report = useReportFailure();
  // O diálogo só existe depois do clique (nunca no servidor): ler o navegador aqui é seguro.
  const [canDictate] = useState(() => speechRecognition() !== null);

  useEffect(() => {
    const element = dialog.current;
    if (element && !element.open) element.showModal();
    return () => recognition.current?.stop();
  }, []);

  const dictate = () => {
    const Ctor = speechRecognition();
    if (!Ctor) return;
    if (listening) {
      recognition.current?.stop();
      return;
    }
    const r = new Ctor();
    r.lang = 'pt-BR';
    r.interimResults = false;
    r.onresult = (event) => {
      const said = Array.from(event.results)
        .map((result) => result[0]?.transcript ?? '')
        .join(' ')
        .trim();
      if (said) {
        setText((current) => (current ? `${current} ${said}` : said).slice(0, FEEDBACK_TEXT_MAX));
        setDictated(true);
      }
    };
    r.onend = () => setListening(false);
    r.onerror = () => setListening(false);
    recognition.current = r;
    setListening(true);
    r.start();
  };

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
          Reportar falha
        </h2>
        <p className="text-sm text-dim">
          {label}: diga o que está errado. O agente refaz com a sua queixa.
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
