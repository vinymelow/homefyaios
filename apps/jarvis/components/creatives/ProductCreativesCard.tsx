'use client';

import { MACRO_STAGE_OF, type CreativeProductSummary } from '@homefy/contracts';
import { Clapperboard, Eye } from 'lucide-react';
import Link from 'next/link';
import { countGroups, describeCounts } from '@/lib/creatives';
import { formatDateTime } from '@/lib/format';
import { StageBadge } from '../pipeline/StageBadge';
import { Button } from '../ui/button';
import { RunLine } from './RunLine';

/**
 * Um produto na tela Criativos: em que pé estão os vídeos, a rodada que anda, e o que o dono pode fazer agora (abrir a matriz, rever
 * o que espera por ele, pedir uma rodada).
 */
export function ProductCreativesCard({
  product,
  onReview,
  onRequest,
}: {
  product: CreativeProductSummary;
  onReview: (productId: string) => void;
  onRequest: (product: CreativeProductSummary) => void;
}) {
  const groups = countGroups(product.counts);
  return (
    <li
      data-testid={`creatives-product-${product.productId}`}
      className="flex flex-col gap-2 rounded-(--radius-card) border border-border bg-surface shadow-card p-4"
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h3 className="text-base font-medium">
          <Link
            href={`/creatives/${product.productId}`}
            className="underline-offset-2 hover:underline"
          >
            {product.title ?? 'Produto sem título'}
          </Link>
        </h3>
        <StageBadge stage={product.stage} macro={MACRO_STAGE_OF[product.stage]} />
        {product.lastActivityAt ? (
          <time dateTime={product.lastActivityAt} className="num text-xs text-dim">
            última atividade {formatDateTime(product.lastActivityAt)}
          </time>
        ) : null}
      </div>
      <p data-testid="creatives-counts" className="text-sm">
        {product.total > 0 ? (
          <>
            <span className="num">{product.total}</span> vídeo{product.total === 1 ? '' : 's'}:{' '}
            {describeCounts(groups)}
          </>
        ) : (
          <span className="text-dim">
            {product.canRequest
              ? 'Nenhum vídeo ainda. A página está no ar: dá para pedir a primeira rodada.'
              : 'Nenhum vídeo ainda.'}
          </span>
        )}
      </p>
      <RunLine productId={product.productId} run={product.run} />
      <div className="flex flex-wrap gap-2">
        {product.total > 0 ? (
          <Link
            href={`/creatives/${product.productId}`}
            className="inline-flex h-10 items-center justify-center rounded-(--radius-control) border border-border bg-surface-2 px-4 text-sm font-medium hover:bg-border pointer-coarse:h-11"
          >
            Abrir a matriz
          </Link>
        ) : null}
        {groups.inReview > 0 ? (
          <Button
            variant="primary"
            data-testid={`review-product-${product.productId}`}
            onClick={() => onReview(product.productId)}
          >
            <Eye aria-hidden className="size-4" />
            Revisar ({groups.inReview})
          </Button>
        ) : null}
        {product.canRequest ? (
          <Button
            data-testid={`request-product-${product.productId}`}
            onClick={() => onRequest(product)}
          >
            <Clapperboard aria-hidden className="size-4" />
            {product.total > 0 ? 'Pedir outra rodada' : 'Pedir criativos'}
          </Button>
        ) : null}
      </div>
    </li>
  );
}
