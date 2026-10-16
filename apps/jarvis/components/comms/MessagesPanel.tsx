'use client';

import type { MessageView } from '@homefy/contracts';
import { AlertOctagon, Check, Clock, Info, TriangleAlert } from 'lucide-react';
import Link from 'next/link';
import type { Tone } from '@/lib/describe-event';
import { formatDateTime } from '@/lib/format';
import { describeStatus, KIND_LABEL } from '@/lib/messages';
import { Button } from '../ui/button';
import { EmptyState, ErrorState, Skeleton } from '../ui/states';
import { useMessages } from './queries';

/**
 * A cor do estado vai no ÍCONE (3:1 basta para um ícone); o TEXTO pequeno precisa de 4,5:1, e o amarelo do estado de atenção
 * (`text-working`) no tema claro tem 3,93:1. Por isso o texto de atenção usa a cor normal; o de problema passa (5,9:1).
 */
const TONE: Record<
  Tone,
  { icon: typeof Info; label: string; iconClass: string; textClass: string }
> = {
  neutral: { icon: Info, label: '', iconClass: 'text-dim', textClass: 'text-dim' },
  warn: {
    icon: TriangleAlert,
    label: 'Atenção: ',
    iconClass: 'text-working',
    textClass: 'text-text',
  },
  alert: {
    icon: AlertOctagon,
    label: 'Problema: ',
    iconClass: 'text-attention',
    textClass: 'text-attention',
  },
};

/**
 * A conversa do dono com o Alfred no WhatsApp, só leitura: o que entrou e o que saiu, com o estado de cada envio (§12.4). Quem
 * responde é o WhatsApp; aqui nada é enviado, e o corpo é sempre texto puro (INV-004). A mensagem de quem não é o dono vem sem
 * corpo, e a tela diz isso em vez de esconder que ela existiu.
 */
export function MessagesPanel({ onNavigate }: { onNavigate: () => void }) {
  const query = useMessages();

  if (query.isPending) {
    return (
      <div className="space-y-3 p-4" aria-busy data-testid="comms-loading">
        <Skeleton className="h-12" />
        <Skeleton className="h-12" />
        <Skeleton className="h-12" />
      </div>
    );
  }
  // Erro SEM dados: não há o que mostrar. Com dados (uma página mais antiga ou uma atualização falhou), a lista continua e o aviso vai embaixo.
  if (query.isError && query.data === undefined) {
    return (
      <div className="p-4">
        <ErrorState error={query.error} onRetry={() => void query.refetch()} />
      </div>
    );
  }

  const messages = (query.data?.pages ?? []).flatMap((page) => page.items);
  if (messages.length === 0) {
    return (
      <div className="p-4">
        <EmptyState title="Nenhuma mensagem ainda">
          Quando você conversar com o Alfred no WhatsApp, a conversa aparece aqui.
        </EmptyState>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3 p-4">
      <p className="text-xs text-dim">
        Só leitura, da mais nova para a mais antiga. Para responder, use o WhatsApp.
      </p>
      <ol
        aria-label="Conversa com o Alfred"
        aria-live="polite"
        aria-relevant="additions"
        data-testid="comms-list"
        className="flex flex-col gap-3"
      >
        {messages.map((message) => (
          <MessageItem key={message.id} message={message} onNavigate={onNavigate} />
        ))}
      </ol>
      {query.hasNextPage ? (
        <Button
          className="self-center"
          data-testid="comms-more"
          disabled={query.isFetchingNextPage}
          onClick={() => void query.fetchNextPage()}
        >
          {query.isFetchingNextPage ? 'Carregando…' : 'Carregar mensagens mais antigas'}
        </Button>
      ) : (
        <p className="text-center text-xs text-dim" data-testid="comms-end">
          Não há mensagens mais antigas.
        </p>
      )}
      {query.isFetchNextPageError ? (
        <p role="alert" className="text-sm text-attention">
          Não consegui carregar as mais antigas agora. Tente de novo.
        </p>
      ) : query.isError ? (
        <p role="alert" className="text-sm text-attention">
          Não consegui atualizar a conversa agora. O que aparece pode estar desatualizado.
        </p>
      ) : null}
    </div>
  );
}

function MessageItem({ message, onNavigate }: { message: MessageView; onNavigate: () => void }) {
  const status = describeStatus(message);
  const { icon: StatusIcon, label, iconClass, textClass } = TONE[status.tone];
  const mine = message.direction === 'in';
  return (
    <li
      data-testid="comms-item"
      data-direction={message.direction}
      data-kind={message.kind}
      data-status={message.status}
      className="rounded-(--radius-card) border border-border bg-bg p-3"
    >
      <div className="flex flex-wrap items-baseline gap-x-2 text-xs text-dim">
        <span className="font-medium text-text">{mine ? 'Você' : 'Alfred'}</span>
        <span>· {KIND_LABEL[message.kind]}</span>
        {message.severity === 'critical' ? (
          <span className="flex items-center gap-1 font-medium text-attention">
            <AlertOctagon aria-hidden className="size-3.5" />
            Crítico
          </span>
        ) : null}
        <time dateTime={message.createdAt} className="num ml-auto">
          {formatDateTime(message.createdAt)}
        </time>
      </div>

      {message.body === null ? (
        <p className="mt-1 text-sm text-dim italic" data-testid="comms-nobody">
          Sem texto: o conteúdo de quem não é você nem chegou a ser guardado.
        </p>
      ) : (
        <p className="mt-1 text-sm break-words whitespace-pre-wrap" data-testid="comms-body">
          {message.body}
        </p>
      )}

      <p
        className={`mt-2 flex items-start gap-1.5 text-xs ${textClass}`}
        data-testid="comms-status"
      >
        {message.status === 'sent' ? (
          <Check aria-hidden className="mt-0.5 size-3.5 shrink-0" />
        ) : message.status === 'queued' || message.status === 'sending' ? (
          <Clock aria-hidden className="mt-0.5 size-3.5 shrink-0" />
        ) : (
          <StatusIcon aria-hidden className={`mt-0.5 size-3.5 shrink-0 ${iconClass}`} />
        )}
        <span>
          <span className="sr-only">{label}</span>
          {status.text}
        </span>
      </p>

      {message.approvalCode !== null ? (
        <Link
          href={`/decisions/${message.approvalCode}`}
          onClick={onNavigate}
          className="mt-1 inline-block text-xs underline pointer-coarse:py-2"
        >
          Abrir o cartão #{message.approvalCode}
        </Link>
      ) : null}
    </li>
  );
}
