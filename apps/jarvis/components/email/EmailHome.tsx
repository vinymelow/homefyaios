'use client';

import type { RetentionDraftView, RetentionFlow } from '@homefy/contracts/retention';
import { Check, ClipboardCopy, MailPlus, Send } from 'lucide-react';
import Link from 'next/link';
import { useRef, useState } from 'react';
import { errorMessage } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { copyText } from '@/lib/library';
import {
  bodyText,
  FLOWS,
  useMarkPasted,
  useRequestDraft,
  useRequestKlaviyo,
  useRetentionDrafts,
  waitLabel,
} from '@/lib/retention';
import { selectIsStale, useJarvisStore } from '@/lib/store';
import { ReportFailure } from '../learning/ReportFailure';
import { Button } from '../ui/button';
import { PageHead } from '../ui/page-head';
import { ErrorState, Skeleton, StaleBanner } from '../ui/states';

/**
 * A tela E-mail (M7; AGENTS-MANUAL §14; G-179; T-730): o A9 escreve a campanha (com o tema do dono) e os quatro fluxos do Klaviyo. Só e-mail, só
 * inglês, para EUA, Canadá, Reino Unido, Nova Zelândia e Austrália. "Criar rascunho no Klaviyo" abre um cartão; aprovado, o executor cria o template
 * (e a campanha) em RASCUNHO. Nada é enviado daqui: conferir o público e enviar é do dono, no Klaviyo. Copiar e "Colei no Klaviyo" continuam valendo.
 */
export function EmailHome() {
  const drafts = useRetentionDrafts();
  const stale = useJarvisStore(selectIsStale);

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-5 p-4">
      <PageHead
        eyebrow="Operação"
        title="E-mail"
        description="O A9 escreve os e-mails em inglês. Você aprova e o rascunho aparece no Klaviyo. Enviar é sempre com você."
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
  // A campanha precisa do tema (o contrato recusa sem ele); os fluxos não levam.
  const isCampaign = flow === 'campaign';
  const [brief, setBrief] = useState('');
  const briefOk = !isCampaign || brief.trim().length >= 3;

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
          disabled={stale || request.isPending || waiting || !briefOk}
          data-testid={`request-${flow}`}
          onClick={() =>
            request.mutate(isCampaign ? { flow, brief: brief.trim() } : { flow }, {
              onSuccess: () => setAsked(draft?.version ?? 0),
            })
          }
        >
          <MailPlus aria-hidden className="size-4" />
          {isCampaign
            ? draft
              ? 'Pedir outra campanha'
              : 'Pedir campanha'
            : draft
              ? 'Pedir outra versão'
              : 'Pedir rascunho'}
        </Button>
      </div>
      {isCampaign ? (
        <label className="flex flex-col gap-1 text-sm">
          <span className="text-xs font-medium">Tema da campanha</span>
          <textarea
            value={brief}
            maxLength={500}
            rows={2}
            onChange={(e) => setBrief(e.target.value)}
            placeholder="Ex.: organizadores de cozinha para o fim de ano"
            data-testid="campaign-brief"
            className="rounded-(--radius-control) border border-border bg-bg p-2 text-sm"
          />
        </label>
      ) : null}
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
      {draft ? (
        <>
          {draft.brief ? <p className="text-xs break-words text-dim">Tema: {draft.brief}</p> : null}
          <Draft draft={draft} />
        </>
      ) : (
        <p className="text-sm text-dim">Ainda sem rascunho.</p>
      )}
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
        {draft.emails.length} {draft.emails.length === 1 ? 'e-mail' : 'e-mails'} ·{' '}
        {draft.offerId ? `oferta ${draft.offerId}` : 'sem oferta'}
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
      <KlaviyoState draft={draft} />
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

/** O rascunho no Klaviyo: pedir o cartão, esperar a aprovação, criado (nada enviado) ou falhou (pode pedir de novo). */
function KlaviyoState({ draft }: { draft: RetentionDraftView }) {
  const ask = useRequestKlaviyo();
  const stale = useJarvisStore(selectIsStale);
  const k = draft.klaviyo;
  const testId = `klaviyo-${draft.flow}`;
  if (k?.state === 'created') {
    return (
      <p className="flex items-center gap-1 text-sm" data-testid={testId}>
        <Check aria-hidden className="size-4 text-ok" />
        {k.mode === 'fake'
          ? 'Criado no Klaviyo de teste (modo falso).'
          : k.campaignId
            ? 'Campanha criada no Klaviyo em rascunho. Confira o público e envie por lá.'
            : `${k.templateIds.length} templates criados no Klaviyo em rascunho.`}
      </p>
    );
  }
  if (k?.state === 'awaiting_approval' || k?.state === 'creating') {
    return (
      <p role="status" className="text-sm text-dim" data-testid={testId}>
        {k.state === 'creating' ? (
          'Aprovado: criando o rascunho no Klaviyo…'
        ) : (
          <>
            Cartão aberto.{' '}
            <Link href="/decisions" className="underline">
              Aprove em Decisões
            </Link>{' '}
            para criar o rascunho no Klaviyo.
          </>
        )}
      </p>
    );
  }
  return (
    <div className="flex flex-col gap-1" data-testid={testId}>
      {k?.state === 'failed' ? (
        <p role="alert" className="text-sm text-attention">
          {k.error}
        </p>
      ) : null}
      <div>
        <Button
          variant="secondary"
          size="sm"
          disabled={stale || ask.isPending}
          data-testid={`klaviyo-request-${draft.flow}`}
          onClick={() => ask.mutate(draft.id)}
        >
          <Send aria-hidden className="size-4" />
          {k?.state === 'failed' ? 'Tentar de novo no Klaviyo' : 'Criar rascunho no Klaviyo'}
        </Button>
      </div>
      {ask.isError ? (
        <p role="alert" className="text-sm text-attention">
          {errorMessage(ask.error)}
        </p>
      ) : null}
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
