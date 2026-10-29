'use client';

import type { ApprovalSummary } from '@homefy/contracts';
import type { StudioBuildRequest, StudioRevision } from '@homefy/contracts/studio';
import { Hammer } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { formatDateTime } from '@/lib/format';
import type { RevisionDecisionResponse } from '@/lib/learning';
import { BUILD_NEED_LABEL } from '@/lib/studio';
import { LessonAnswer, LessonOutcome, LessonSummary } from '../learning/LessonCard';

type RevisionSummary = Extract<ApprovalSummary, { kind: 'agent_revision' }>;

/** A revisão da ficha no formato do cartão da decisão: a tela Agentes usa o MESMO cartão "Aprender isto?" (T-1106). */
export const summaryOf = (r: StudioRevision): RevisionSummary => ({
  kind: 'agent_revision',
  revisionId: r.id,
  agent: r.agent,
  revisionKind: r.kind,
  scope: r.scope,
  scopeRef: r.scopeRef,
  rule: r.rule,
  ownerSummary: r.ownerSummary,
  changes: r.changes,
  testCase: r.testCase,
  revertsRevisionId: r.revertsRevisionId,
  decision: null,
  regression: null,
});

/**
 * Uma revisão esperando você (T-1108): o resumo em português, o diff e "1 Sim / 2 Não / 3 Ajustar" (Sim pede a passkey). É o mesmo cartão da tela
 * Decisões, com a pergunta do tipo ("Aplicar esta mudança?", "Criar este agente?"). Sem o cartão aberto pela política ainda, só o resumo.
 */
export function PendingRevision({
  revision,
  disabled,
  result = null,
  onResult,
}: {
  revision: StudioRevision;
  disabled: boolean;
  /** A resposta já dada (a lista guarda: depois de decidida, a revisão sai das pendentes no próximo SSE e o resultado continua à vista). */
  result?: RevisionDecisionResponse | null;
  onResult: (result: RevisionDecisionResponse) => void;
}) {
  const [failure, setFailure] = useState<string | null>(null);
  const summary = summaryOf(revision);
  return (
    <article
      data-testid="pending-revision"
      data-revision={revision.id}
      data-kind={revision.kind}
      className="flex flex-col gap-4 rounded-(--radius-card) border border-accent-border bg-surface p-4 shadow-card"
    >
      <LessonSummary summary={summary} />
      {result ? (
        <LessonOutcome result={result} />
      ) : revision.cardCode === null ? (
        <p role="status" className="text-sm text-dim">
          Abrindo o cartão…
        </p>
      ) : (
        <>
          <LessonAnswer
            summary={summary}
            disabled={disabled}
            onResult={(r) => {
              setFailure(null);
              onResult(r);
            }}
            onFailure={setFailure}
          />
          <Link
            href={`/decisions/${revision.cardCode}`}
            className="w-fit text-xs text-dim underline-offset-2 hover:underline"
          >
            Cartão #{revision.cardCode} em Decisões
          </Link>
        </>
      )}
      {failure ? (
        <p role="alert" className="text-sm text-attention">
          {failure}
        </p>
      ) : null}
    </article>
  );
}

/**
 * As revisões esperando você, e as que você acabou de responder (com o resultado), até sair da tela: o SSE relê a ficha e a revisão decidida some
 * das pendentes, mas o que aconteceu com ela fica à vista.
 */
export function PendingRevisions({
  revisions,
  disabled,
  label,
}: {
  revisions: readonly StudioRevision[];
  disabled: boolean;
  label: string;
}) {
  const [answered, setAnswered] = useState<
    ReadonlyMap<string, { revision: StudioRevision; result: RevisionDecisionResponse }>
  >(new Map());
  const shown = [
    ...revisions.filter((r) => !answered.has(r.id)),
    ...[...answered.values()].map((a) => a.revision),
  ];
  if (shown.length === 0) return null;
  return (
    <section aria-label={label} className="flex flex-col gap-3">
      {shown.map((r) => (
        <PendingRevision
          key={r.id}
          revision={r}
          disabled={disabled}
          result={answered.get(r.id)?.result ?? null}
          onResult={(result) =>
            setAnswered((prev) => new Map(prev).set(r.id, { revision: r, result }))
          }
        />
      ))}
    </section>
  );
}

/** "Precisa de construção" (ADR-049 §7 e §8): o que o pedido precisa em código, para o agente de código. Nada mudou no agente. */
export function BuildRequestCard({ request }: { request: StudioBuildRequest }) {
  return (
    <article
      data-testid="build-request"
      className="flex flex-col gap-2 rounded-(--radius-card) border border-border bg-surface p-4 text-sm shadow-card"
    >
      <p className="flex items-center gap-2 font-semibold">
        <Hammer aria-hidden className="size-4 text-working" />
        Precisa de construção
      </p>
      <p className="break-words">{request.ownerSummary}</p>
      <ul className="flex flex-col gap-1">
        {request.missing.map((m, i) => (
          <li key={i} className="break-words">
            <span className="font-medium">{BUILD_NEED_LABEL[m.kind] ?? m.kind}:</span>{' '}
            <span className="text-dim">{m.description}</span>
          </li>
        ))}
      </ul>
      <p className="text-xs text-dim">
        Pedido em <time dateTime={request.createdAt}>{formatDateTime(request.createdAt)}</time>. Vai
        para o agente de código.
      </p>
    </article>
  );
}
