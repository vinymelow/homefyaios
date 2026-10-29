'use client';

import type { RetentionDraftView, RetentionFlow } from '@homefy/contracts/retention';
import { Check, ClipboardCopy, MailPlus } from 'lucide-react';
import { useRef, useState } from 'react';
import { errorMessage } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { copyText } from '@/lib/library';
import {
  bodyText,
  FLOWS,
  useMarkPasted,
  useRequestDraft,
  useRetentionDrafts,
  waitLabel,
} from '@/lib/retention';
import { selectIsStale, useJarvisStore } from '@/lib/store';
import { ReportFailure } from '../learning/ReportFailure';
import { Button } from '../ui/button';
import { PageHead } from '../ui/page-head';
import { ErrorState, Skeleton, StaleBanner } from '../ui/states';

/**
 * A tela E-mail (M7; AGENTS-MANUAL §14; G-179): o A9 escreve os e-mails dos quatro fluxos do Klaviyo e o dono COLA no Klaviyo à mão. Só e-mail, só
 * inglês, para EUA, Canadá, Reino Unido, Nova Zelândia e Austrália. Nada é enviado nem criado no Klaviyo daqui: a tela mostra o rascunho, deixa copiar
 * cada parte e registra que o dono colou. Quando houver conexão, o executor passa a criar o rascunho no Klaviyo; a aprovação continua sendo do dono.
 */
export function EmailHome() {
  const drafts = useRetentionDrafts();
  const stale = useJarvisStore(selectIsStale);

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-5 p-4">
      <PageHead
        eyebrow="Operação"
        title="E-mail"
        description="O A9 escreve os e-mails em inglês. Você confere, copia para o Klaviyo e marca que colou. Nada é enviado daqui."
      />
      {stale ? <StaleBanner /> : null}
      {drafts.isPending ? (
        <div className="flex flex-col gap-3" data-testid="email-loading">
          <Skeleton className="h-28 w-full" />
          <Skeleton className="h-28 w-full" />
        </div>
      ) : drafts.isError ? (
        <ErrorState error={drafts.error} onRetry={() => void drafts.refetch()} />
      ) : (
        FLOWS.map((f) => (
          <FlowCard
            key={f.flow}
            flow={f.flow}
            label={f.label}
            when={f.when}
            draft={drafts.data.drafts.find((d) => d.flow === f.flow) ?? null}
          />
        ))
      )}
    </div>
  );
}

function FlowCard({
  flow,
  label,
  when,
  draft,
}: {
  flow: RetentionFlow;
  label: string;
  when: string;
  draft: RetentionDraftView | null;
}) {
  const request = useRequestDraft();
  const stale = useJarvisStore(selectIsStale);
  // A versão que existia quando o dono pediu: enquanto ela for a mais recente, o A9 ainda está escrevendo.
  const [asked, setAsked] = useState<number | null>(null);
  const waiting = asked !== null && (draft?.version ?? 0) === asked;

  return (
    <section
      aria-labelledby={`flow-${flow}`}
      data-testid={`flow-${flow}`}
      className="flex flex-col gap-3 rounded-(--radius-card) border border-border bg-surface p-4 shadow-card"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 id={`flow-${flow}`} className="text-base font-medium">
            {label}
          </h2>
          <p className="text-sm text-dim">{when}</p>
        </div>
        <Button
          variant={draft ? 'secondary' : 'primary'}
          size="sm"
          disabled={stale || request.isPending || waiting}
          data-testid={`request-${flow}`}
          onClick={() => request.mutate(flow, { onSuccess: () => setAsked(draft?.version ?? 0) })}
        >
          <MailPlus aria-hidden className="size-4" />
          {draft ? 'Pedir outra versão' : 'Pedir rascunho'}
        </Button>
      </div>
      {request.isError ? (
        <p role="alert" className="text-sm text-attention" data-testid={`request-error-${flow}`}>
          {errorMessage(request.error)}
        </p>
      ) : null}
      {waiting ? (
        <p role="status" className="text-sm text-dim" data-testid={`waiting-${flow}`}>
          Pedido enviado. O A9 está escrevendo; o rascunho aparece aqui em instantes.
        </p>
      ) : null}
      {draft ? <Draft draft={draft} /> : <p className="text-sm text-dim">Ainda sem rascunho.</p>}
    </section>
  );
}

function Draft({ draft }: { draft: RetentionDraftView }) {
  const mark = useMarkPasted();
  return (
    <div className="flex flex-col gap-3" data-testid={`draft-${draft.flow}`}>
      <ol className="flex flex-col gap-1 text-sm" data-testid={`note-${draft.flow}`}>
        {draft.ownerNote.map((line, i) => (
          <li key={i} className="break-words">
            {line}
          </li>
        ))}
      </ol>
      <p className="text-xs text-dim">
        Versão {draft.version} · {formatDateTime(draft.createdAt)} · {draft.markets.join(', ')} ·{' '}
        {draft.emails.length} e-mails · {draft.offerId ? `oferta ${draft.offerId}` : 'sem oferta'}
      </p>
      <p className="text-xs text-dim break-words">
        <span className="font-medium text-text">{draft.flowName}</span> · Gatilho: {draft.trigger}
        {draft.exclusions.length > 0 ? ` · Fora: ${draft.exclusions.join('; ')}` : ''}
      </p>
      <div className="flex flex-col gap-2">
        {draft.emails.map((email) => (
          <EmailPiece key={email.position} email={email} />
        ))}
      </div>
      {draft.assumptions.length > 0 ? (
        <ul className="list-disc pl-5 text-xs text-dim">
          {draft.assumptions.map((a, i) => (
            <li key={i} className="break-words">
              {a}
            </li>
          ))}
        </ul>
      ) : null}
      <div className="flex flex-wrap items-center gap-3">
        {draft.pastedAt ? (
          <p className="flex items-center gap-1 text-sm" data-testid={`pasted-${draft.flow}`}>
            <Check aria-hidden className="size-4 text-ok" />
            Colado no Klaviyo em {formatDateTime(draft.pastedAt)}
          </p>
        ) : (
          <Button
            variant="primary"
            size="sm"
            disabled={mark.isPending}
            data-testid={`mark-pasted-${draft.flow}`}
            onClick={() => mark.mutate(draft.id)}
          >
            <Check aria-hidden className="size-4" />
            Colei no Klaviyo
          </Button>
        )}
        {mark.isError ? (
          <span role="alert" className="text-sm text-attention">
            {errorMessage(mark.error)}
          </span>
        ) : null}
        <ReportFailure
          kind="retention_draft"
          id={draft.id}
          label={`O rascunho v${draft.version}`}
          testId={`draft-${draft.flow}`}
        />
      </div>
    </div>
  );
}

function EmailPiece({ email }: { email: RetentionDraftView['emails'][number] }) {
  return (
    <details
      className="rounded-(--radius-control) border border-border bg-bg"
      data-testid={`email-${email.position}`}
    >
      <summary className="cursor-pointer px-3 py-2 text-sm">
        <span className="font-medium">
          {email.position}. {email.name}
        </span>
        <span className="ml-2 text-xs text-dim">
          {waitLabel(email.wait_hours, email.position === 1)}
        </span>
      </summary>
      <div className="flex flex-col gap-3 border-t border-border p-3 text-sm">
        <p className="text-xs text-dim">Não recebe: {email.send_condition}</p>
        <Part label="Assunto" text={email.subject} />
        <Part label="Prévia" text={email.preview} />
        <Part label="Corpo" text={bodyText(email)} block />
        <Part label={`Botão: ${email.cta.label}`} text={email.cta.url_placeholder} />
        <Part label="Texto simples" text={email.plain_text} block />
      </div>
    </details>
  );
}

/** Uma parte do e-mail com o botão de copiar. Sem a área de transferência, o texto é selecionado para copiar com Ctrl+C. */
function Part({ label, text, block = false }: { label: string; text: string; block?: boolean }) {
  const ref = useRef<HTMLElement>(null);
  const [state, setState] = useState<'idle' | 'copied' | 'selected'>('idle');
  const select = (): void => {
    const node = ref.current;
    if (!node) return;
    const range = document.createRange();
    range.selectNodeContents(node);
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
  };
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium">{label}</span>
        <Button
          variant="ghost"
          size="sm"
          aria-label={`Copiar ${label}`}
          onClick={() => void copyText(text, select).then(setState)}
        >
          <ClipboardCopy aria-hidden className="size-4" />
          {state === 'copied' ? 'Copiado' : state === 'selected' ? 'Selecionado: Ctrl+C' : 'Copiar'}
        </Button>
      </div>
      {block ? (
        <pre
          ref={ref as React.RefObject<HTMLPreElement>}
          className="max-h-60 overflow-auto rounded-(--radius-control) bg-surface-2 p-2 text-xs break-words whitespace-pre-wrap"
        >
          {text}
        </pre>
      ) : (
        <code ref={ref} className="rounded-(--radius-control) bg-surface-2 p-2 text-xs break-words">
          {text}
        </code>
      )}
    </div>
  );
}
