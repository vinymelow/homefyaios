'use client';

import type { ProductActionView } from '@homefy/contracts';
import { CheckCircle2, CircleAlert, Fingerprint, Loader2, Undo2 } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useId, useRef, useState } from 'react';
import { errorMessage } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import {
  ACTION_KIND_LABEL,
  ACTION_STATUS_LABEL,
  failureText,
  REVERT_REFUSAL_TEXT,
  stoppedByDrift,
} from '@/lib/publications';
import { selectIsStale, useJarvisStore } from '@/lib/store';
import { Button } from '../ui/button';
import { EmptyState, ErrorState, Skeleton } from '../ui/states';
import { PagePreview } from './PagePreview';
import { useProductActions, useRevertAction, useStorePage } from './queries';

/**
 * A aba Publicações (§13.2, M3): o que o executor fez nas páginas deste produto, da mais nova para a mais antiga. Cada ação mostra
 * o estado, o cartão que a aprovou, o motivo se falhou e o snapshot de ANTES (o estado exato que a loja tinha um instante antes
 * de a escrita acontecer), e a última publicação bem-sucedida tem o botão Reverter. Reverter pede a passkey, diz o que será
 * reposto e, se a loja foi editada depois da publicação, mostra o aviso e exige uma segunda confirmação (INV-006).
 */
export function PublicationsTab({ productId }: { productId: string }) {
  const actions = useProductActions(productId);
  const [reverting, setReverting] = useState<{ action: ProductActionView; force: boolean } | null>(
    null,
  );

  if (actions.isPending) return <Skeleton className="h-48 w-full" />;
  if (actions.isError)
    return <ErrorState error={actions.error} onRetry={() => void actions.refetch()} />;

  const items = actions.data.items;
  if (items.length === 0) {
    return (
      <EmptyState title="Nenhuma publicação ainda">
        Quando uma página for escrita na loja, ela aparece aqui, com o estado de antes guardado e o
        botão Reverter.
      </EmptyState>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <ol data-testid="publications" className="flex flex-col gap-3">
        {items.map((action) => (
          <Publication
            key={action.id}
            productId={productId}
            action={action}
            all={items}
            onRevert={(force) => setReverting({ action, force })}
          />
        ))}
      </ol>
      {reverting ? (
        <RevertDialog
          productId={productId}
          action={reverting.action}
          force={reverting.force}
          onClose={() => setReverting(null)}
        />
      ) : null}
    </div>
  );
}

function StatusBadge({ action }: { action: ProductActionView }) {
  const Icon =
    action.status === 'started'
      ? Loader2
      : action.status === 'succeeded'
        ? CheckCircle2
        : action.status === 'rolled_back'
          ? Undo2
          : CircleAlert;
  const tone =
    action.status === 'succeeded'
      ? 'text-ok'
      : action.status === 'failed'
        ? 'text-attention'
        : 'text-working';
  return (
    <span
      data-testid="publication-status"
      data-status={action.status}
      className="inline-flex items-center gap-1 rounded-(--radius-control) border border-border bg-surface-2 px-1.5 py-0.5 text-xs"
    >
      <Icon
        aria-hidden
        className={`size-3.5 ${tone} ${action.status === 'started' ? 'animate-spin motion-reduce:animate-none' : ''}`}
      />
      {ACTION_STATUS_LABEL[action.status]}
    </span>
  );
}

function Publication({
  productId,
  action,
  all,
  onRevert,
}: {
  productId: string;
  action: ProductActionView;
  all: readonly ProductActionView[];
  onRevert: (force: boolean) => void;
}) {
  const stale = useJarvisStore(selectIsStale);
  const [showBefore, setShowBefore] = useState(false);
  const drift = action.canRevert && stoppedByDrift(action, all);
  const reverted = action.revertsActionId
    ? all.find((other) => other.id === action.revertsActionId)
    : undefined;

  return (
    <li
      data-testid={`publication-${action.id}`}
      className="flex flex-col gap-2 rounded-(--radius-card) border border-border bg-surface shadow-card p-4"
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h2 className="text-base font-medium">{ACTION_KIND_LABEL[action.kind]}</h2>
        <StatusBadge action={action} />
        <time dateTime={action.startedAt} className="num text-sm text-dim">
          {formatDateTime(action.startedAt)}
        </time>
        {action.approvalCode !== null ? (
          <Link
            href={`/decisions/${action.approvalCode}`}
            className="text-sm underline-offset-2 hover:underline"
          >
            Aprovada no cartão <span className="num">#{action.approvalCode}</span>
          </Link>
        ) : null}
      </div>

      {action.kind === 'revert_page' ? (
        <p className="text-sm text-dim">
          {reverted
            ? `Desfaz a publicação de ${formatDateTime(reverted.startedAt)}.`
            : 'Desfaz uma publicação anterior.'}
        </p>
      ) : null}
      {action.status === 'started' ? (
        <p role="status" className="text-sm">
          O executor está escrevendo na loja e conferindo o resultado. Você pode deixar esta tela: o
          resultado aparece aqui.
        </p>
      ) : null}
      {action.status === 'succeeded' && action.kind === 'create_draft_product' ? (
        <p className="text-sm">
          O produto existe na loja como rascunho. Clientes ainda não veem; ativar é com você, no
          admin da Shopify.
        </p>
      ) : null}
      {action.status === 'succeeded' &&
      action.kind !== 'revert_page' &&
      action.kind !== 'create_draft_product' ? (
        <p className="text-sm">A loja ficou como a página aprovada, conferida depois da escrita.</p>
      ) : null}
      {action.status === 'rolled_back' ? (
        <p className="text-sm">A página de antes foi reposta na loja.</p>
      ) : null}
      {action.status === 'failed' ? (
        <div role="alert" data-testid="publication-error" className="flex flex-col gap-1 text-sm">
          {action.failureCode ? (
            <p className="font-medium text-attention">{failureText(action.failureCode)}</p>
          ) : null}
          {action.error ? <p>{action.error}</p> : null}
        </div>
      ) : null}

      {action.snapshot ? (
        <div className="flex flex-col gap-2 text-sm">
          <p className="text-dim">
            Estado de antes guardado em{' '}
            <time dateTime={action.snapshot.takenAt} className="num text-text">
              {formatDateTime(action.snapshot.takenAt)}
            </time>
            , impressão <span className="num text-text">{action.snapshot.hash.slice(0, 12)}</span>.
          </p>
          <button
            type="button"
            data-testid={`before-toggle-${action.id}`}
            aria-expanded={showBefore}
            onClick={() => setShowBefore((open) => !open)}
            className="w-fit text-sm underline-offset-2 hover:underline pointer-coarse:min-h-11"
          >
            {showBefore ? 'Esconder a página de antes' : 'Ver a página de antes'}
          </button>
          {showBefore ? <BeforePage productId={productId} snapshotId={action.snapshot.id} /> : null}
        </div>
      ) : null}

      {drift ? (
        <p
          role="alert"
          data-testid={`drift-${action.id}`}
          className="rounded-(--radius-control) border border-border bg-surface-2 px-3 py-2 text-sm"
        >
          A página foi editada na loja depois desta publicação. Para não apagar o seu trabalho, a
          reversão parou. Se quiser repor a página de antes mesmo assim, o que está na loja agora
          fica guardado no snapshot da reversão.
        </p>
      ) : null}

      {action.canRevert ? (
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant={drift ? 'danger' : 'secondary'}
            data-testid={`revert-${action.id}`}
            disabled={stale}
            onClick={() => onRevert(drift)}
          >
            <Undo2 aria-hidden className="size-4" />
            {drift ? 'Reverter mesmo assim' : 'Reverter'}
          </Button>
          {stale ? (
            <span className="text-xs text-dim">
              Sem a conexão em tempo real, reverter fica desativado.
            </span>
          ) : null}
        </div>
      ) : action.cannotRevertReason && action.status === 'succeeded' ? (
        <p data-testid={`cannot-revert-${action.id}`} className="text-xs text-dim">
          {REVERT_REFUSAL_TEXT[action.cannotRevertReason]}
        </p>
      ) : null}
    </li>
  );
}

function BeforePage({ productId, snapshotId }: { productId: string; snapshotId: string }) {
  const page = useStorePage(productId, snapshotId);
  if (page.isPending) return <Skeleton className="h-40 w-full" />;
  if (page.isError) return <ErrorState error={page.error} onRetry={() => void page.refetch()} />;
  const stored = page.data.page;
  if (!stored) return <p className="text-sm text-dim">Esta foto não está mais disponível.</p>;
  return stored.html.trim() === '' ? (
    <p data-testid="before-empty" className="text-sm text-dim">
      A loja não tinha descrição neste produto antes da escrita.
    </p>
  ) : (
    <PagePreview html={stored.html} title="A página como a loja a tinha antes da escrita" />
  );
}

/** A confirmação de reverter: diz o que será reposto, pede a biometria (uma vez) e, com `force`, avisa que sobrescreve. */
function RevertDialog({
  productId,
  action,
  force,
  onClose,
}: {
  productId: string;
  action: ProductActionView;
  force: boolean;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const revert = useRevertAction(productId);

  useEffect(() => {
    const element = dialog.current;
    if (element && !element.open) element.showModal();
  }, []);

  return (
    <dialog
      ref={dialog}
      data-testid="revert-dialog"
      aria-labelledby={titleId}
      onClose={onClose}
      className="m-auto max-h-[92dvh] w-[min(94vw,32rem)] overflow-y-auto rounded-(--radius-card) border border-border bg-surface shadow-card p-5 text-text backdrop:bg-black/60"
    >
      <h2 id={titleId} className="mb-3 text-lg font-semibold">
        {force ? 'Reverter mesmo assim?' : 'Reverter esta publicação?'}
      </h2>
      {revert.isSuccess ? (
        <div className="flex flex-col gap-3" data-testid="revert-done">
          <p role="status" className="flex items-start gap-2 text-sm">
            <CheckCircle2 aria-hidden className="mt-0.5 size-4 shrink-0 text-ok" />
            <span>
              Pedido de reversão enviado. O executor repõe a página e confere; o andamento aparece
              na lista.
            </span>
          </p>
          <Button
            variant="primary"
            data-testid="revert-close"
            onClick={() => dialog.current?.close()}
          >
            Fechar
          </Button>
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          <p className="text-sm">
            A loja volta à página que tinha antes desta ação
            {action.snapshot ? (
              <>
                {' '}
                (foto de <span className="num">{formatDateTime(action.snapshot.takenAt)}</span>)
              </>
            ) : null}
            : a descrição e o título e a descrição para busca. Nada mais é tocado: preço, estoque,
            fotos, tags e tema ficam como estão.
          </p>
          {force ? (
            <p
              role="alert"
              data-testid="revert-force-warning"
              className="rounded-(--radius-control) border border-border bg-surface-2 px-3 py-2 text-sm"
            >
              A página foi editada na loja depois da publicação. Reverter agora sobrescreve essa
              edição. Ela não se perde: fica guardada no snapshot da reversão.
            </p>
          ) : null}
          <p className="flex items-start gap-2 text-sm text-dim">
            <Fingerprint aria-hidden className="mt-0.5 size-4 shrink-0" />
            Vai pedir a sua biometria: reverter muda a loja.
          </p>
          {revert.isError ? (
            <p role="alert" data-testid="revert-error" className="text-sm text-attention">
              {errorMessage(revert.error)}
            </p>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <Button
              variant={force ? 'danger' : 'primary'}
              data-testid="revert-confirm"
              disabled={revert.isPending}
              onClick={() => revert.mutate({ actionId: action.id, force })}
            >
              {revert.isPending ? 'Pedindo…' : force ? 'Reverter mesmo assim' : 'Reverter'}
            </Button>
            <Button
              variant="ghost"
              disabled={revert.isPending}
              onClick={() => dialog.current?.close()}
            >
              Cancelar
            </Button>
          </div>
        </div>
      )}
    </dialog>
  );
}
