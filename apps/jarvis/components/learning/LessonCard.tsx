'use client';

import type { ApprovalCard, ApprovalSummary } from '@homefy/contracts';
import { CheckCircle2, CircleAlert, Fingerprint, Undo2 } from 'lucide-react';
import { useId, useState } from 'react';
import { errorMessage } from '@/lib/api';
import {
  useApproveRevision,
  useRejectRevision,
  useUndoRevision,
  type RevisionDecisionResponse,
} from '@/lib/learning';
import { formatDateTime } from '@/lib/format';
import { REVISION_QUESTION } from '@/lib/revision-labels';
import { Button } from '../ui/button';

type RevisionSummary = Extract<ApprovalSummary, { kind: 'agent_revision' }>;

const SCOPE_LABEL: Record<RevisionSummary['scope'], string> = {
  product: 'só neste produto',
  category: 'na categoria',
  agent: 'em toda tarefa do agente',
  all: 'em todos os agentes',
};

const scopeText = (s: RevisionSummary): string =>
  s.scope === 'category' && s.scopeRef
    ? `${SCOPE_LABEL.category} ${s.scopeRef}`
    : SCOPE_LABEL[s.scope];

/**
 * O cartão "Aprender isto?" (M11; ADR-049 §3; T-1106): a lição que o Instrutor propôs, curta, com o diff de cada arquivo e o caso de teste. O
 * texto da lição é do Instrutor (dado de agente): aparece como texto, nunca como HTML.
 */
export function LessonSummary({ summary }: { summary: RevisionSummary }) {
  return (
    <div data-testid="lesson-summary" className="flex flex-col gap-3 text-sm">
      {summary.rule ? (
        <p data-testid="lesson-rule" className="font-semibold break-words">
          {summary.rule}
        </p>
      ) : null}
      <p data-testid="lesson-owner-summary" className="break-words">
        {summary.ownerSummary}
      </p>
      <p className="text-dim">
        {summary.agent} · vale {scopeText(summary)}
        {summary.revertsRevisionId ? ' · desfaz uma lição anterior' : ''}
      </p>
      <ul className="flex flex-col gap-2" data-testid="lesson-changes">
        {summary.changes.map((change, i) => (
          <li
            key={`${change.path}-${i}`}
            className="flex flex-col gap-1 rounded-(--radius-control) border border-border bg-bg p-2"
          >
            <span className="num text-xs text-dim break-all">{change.path}</span>
            {change.before ? (
              <pre className="whitespace-pre-wrap break-words text-xs text-attention">
                − {change.before}
              </pre>
            ) : null}
            {change.after ? (
              <pre className="whitespace-pre-wrap break-words text-xs text-ok">
                + {change.after}
              </pre>
            ) : null}
          </li>
        ))}
      </ul>
      {summary.testCase ? (
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs" data-testid="lesson-test">
          <dt className="text-dim">Caso de teste</dt>
          <dd className="break-words">{summary.testCase.input}</dd>
          <dt className="text-dim">Não pode</dt>
          <dd className="break-words">{summary.testCase.mustNot}</dd>
          <dt className="text-dim">Certo é</dt>
          <dd className="break-words">{summary.testCase.expected}</dd>
        </dl>
      ) : null}
      {summary.regression ? (
        <p role="alert" data-testid="lesson-regression" className="text-attention break-words">
          Não aplicada: o caso &ldquo;{summary.regression.input}&rdquo; voltaria a falhar (
          {summary.regression.mustNot}).
        </p>
      ) : null}
    </div>
  );
}

/** O que a resposta da lição provocou (fica na tela depois de o cartão fechar). */
export function LessonOutcome({ result }: { result: RevisionDecisionResponse }) {
  const base = 'rounded-(--radius-card) border border-border bg-surface-2 px-4 py-3 text-sm';
  const text: Record<RevisionDecisionResponse['outcome'], string> = {
    applied: result.undoRevisionId
      ? 'Desfeita. A lição deixou de valer a partir da próxima tarefa do agente.'
      : 'Aplicada. Vale a partir da próxima tarefa do agente.',
    rejected: 'Rejeitada. Nada muda no agente.',
    adjusting: 'Ajuste anotado. O Instrutor propõe outra lição; ela chega como cartão novo.',
    regression: 'Não aplicada: um caso antigo voltaria a falhar.',
    voided: `Nada mudou: ${result.reason ?? 'a política não deixou'}.`,
  };
  return (
    <div
      role={result.outcome === 'regression' ? 'alert' : 'status'}
      data-testid="lesson-outcome"
      data-outcome={result.outcome}
      className={base}
    >
      <p>{text[result.outcome]}</p>
      {result.failedCase ? (
        <p className="mt-1 break-words text-attention">
          Caso: &ldquo;{result.failedCase.input}&rdquo; — não pode: {result.failedCase.mustNot}
        </p>
      ) : null}
    </div>
  );
}

/** "1 Sim / 2 Não / 3 Ajustar". Sim pede a passkey; Ajustar pede o que mudar. */
export function LessonAnswer({
  summary,
  disabled,
  onResult,
  onFailure,
}: {
  summary: RevisionSummary;
  disabled: boolean;
  onResult: (result: RevisionDecisionResponse) => void;
  onFailure: (message: string) => void;
}) {
  const approve = useApproveRevision();
  const reject = useRejectRevision();
  const [adjusting, setAdjusting] = useState(false);
  const [text, setText] = useState('');
  const fieldId = useId();
  const headingId = useId();
  const busy = approve.isPending || reject.isPending;
  const handlers = {
    onSuccess: (result: RevisionDecisionResponse) => {
      setAdjusting(false);
      setText('');
      onResult(result);
    },
    onError: (error: unknown) => onFailure(errorMessage(error)),
  };
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-3">
      <h2 id={headingId} data-testid="lesson-question" className="text-base font-medium">
        {REVISION_QUESTION[summary.revisionKind]}
      </h2>
      <p className="flex items-start gap-2 text-sm text-dim">
        <Fingerprint aria-hidden className="mt-0.5 size-4 shrink-0" />
        {summary.revisionKind === 'lesson' || summary.revisionKind === 'edit'
          ? 'Aplicar pede a sua passkey. Antes, os casos de teste do agente rodam com o texto novo.'
          : 'Aplicar pede a sua passkey. Nada se apaga.'}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button
          variant="primary"
          data-testid="lesson-approve"
          disabled={disabled || busy}
          onClick={() => approve.mutate(summary.revisionId, handlers)}
        >
          1 Sim
        </Button>
        <Button
          data-testid="lesson-reject"
          disabled={disabled || busy}
          onClick={() => reject.mutate({ revisionId: summary.revisionId }, handlers)}
        >
          2 Não
        </Button>
        <Button
          data-testid="lesson-adjust"
          aria-expanded={adjusting}
          disabled={disabled || busy}
          onClick={() => setAdjusting((open) => !open)}
        >
          3 Ajustar
        </Button>
      </div>
      {adjusting ? (
        <form
          className="flex flex-col gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            const adjust = text.trim();
            if (adjust.length < 3 || busy) return;
            reject.mutate({ revisionId: summary.revisionId, adjust }, handlers);
          }}
        >
          <label htmlFor={fieldId} className="text-sm">
            {summary.revisionKind === 'lesson' ? 'O que mudar na lição' : 'O que mudar na proposta'}
          </label>
          <textarea
            id={fieldId}
            data-testid="lesson-adjust-text"
            value={text}
            maxLength={2_000}
            rows={3}
            onChange={(event) => setText(event.target.value)}
            className="rounded-(--radius-control) border border-border bg-bg px-3 py-2 text-sm"
          />
          <Button
            type="submit"
            variant="primary"
            size="sm"
            data-testid="lesson-adjust-send"
            disabled={busy || text.trim().length < 3}
            className="w-fit"
          >
            Enviar ajuste
          </Button>
        </form>
      ) : null}
    </section>
  );
}

/** Depois de decidida: o que aconteceu com a lição e, se aplicada, "Desfazer" (passkey; grava a inversa, nada se apaga). */
export function LessonDecided({
  card,
  summary,
  onResult,
  onFailure,
}: {
  card: ApprovalCard;
  summary: RevisionSummary;
  onResult: (result: RevisionDecisionResponse) => void;
  onFailure: (message: string) => void;
}) {
  const undo = useUndoRevision();
  const decision = summary.decision;
  if (!decision) return null;
  const applied = decision.decision === 'applied';
  const noun = summary.revisionKind === 'lesson' ? 'Lição' : 'Mudança';
  const undoable = summary.revisionKind === 'lesson' || summary.revisionKind === 'edit';
  return (
    <section
      aria-labelledby="licao-decidida"
      data-testid="lesson-decided"
      data-decision={decision.decision}
      className="flex flex-col gap-2"
    >
      <h2 id="licao-decidida" className="text-base font-medium">
        {applied ? `${noun} aplicada` : `${noun} não aplicada`}
      </h2>
      <p role="status" className="flex items-start gap-2 text-sm">
        {applied ? (
          <CheckCircle2 aria-hidden className="mt-0.5 size-4 shrink-0 text-ok" />
        ) : (
          <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-attention" />
        )}
        <span>
          {applied
            ? `Vale desde ${formatDateTime(decision.decidedAt)}, a partir da próxima tarefa do ${summary.agent}.`
            : decision.reason === 'regression'
              ? 'Um caso antigo voltaria a falhar: nada mudou no agente.'
              : 'Você disse não: nada mudou no agente.'}
        </span>
      </p>
      {applied && undoable && card.status === 'approved' ? (
        <Button
          size="sm"
          variant="secondary"
          className="w-fit"
          data-testid="lesson-undo"
          disabled={undo.isPending}
          onClick={() =>
            undo.mutate(summary.revisionId, {
              onSuccess: onResult,
              onError: (error) => onFailure(errorMessage(error)),
            })
          }
        >
          <Undo2 aria-hidden className="size-4" />
          Desfazer
        </Button>
      ) : null}
    </section>
  );
}
