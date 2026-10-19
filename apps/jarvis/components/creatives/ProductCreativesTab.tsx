'use client';

import { Clapperboard, Eye } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { countGroups, describeCounts } from '@/lib/creatives';
import { selectIsStale, useJarvisStore } from '@/lib/store';
import { Button } from '../ui/button';
import { EmptyState, ErrorState, Skeleton } from '../ui/states';
import { useCreativesSummary } from './queries';
import { RequestCreativesDialog } from './RequestCreativesDialog';
import { ReviewQueue } from './ReviewQueue';
import { RunLine } from './RunLine';

/**
 * A aba Criativos do produto (§13.5): o resumo dos vídeos, a rodada que anda e o botão "Pedir criativos". A matriz inteira, o
 * custo e o modo revisão estão na tela Criativos do produto; aqui o dono pede e acompanha sem sair do produto.
 */
export function ProductCreativesTab({ productId, title }: { productId: string; title: string }) {
  const summary = useCreativesSummary();
  const stale = useJarvisStore(selectIsStale);
  const [requesting, setRequesting] = useState(false);
  const [reviewing, setReviewing] = useState(false);

  if (summary.isPending) return <Skeleton className="h-32 w-full" />;
  if (summary.isError)
    return <ErrorState error={summary.error} onRetry={() => void summary.refetch()} />;

  const product = summary.data.products.find((candidate) => candidate.productId === productId);
  if (!product) {
    return (
      <EmptyState title="Ainda não há criativos para este produto">
        Os criativos começam depois que a página está no ar. Quando ela for publicada, o botão para
        pedir a primeira rodada aparece aqui.
      </EmptyState>
    );
  }
  const groups = countGroups(product.counts);

  return (
    <div data-testid="product-creatives-tab" className="flex flex-col gap-3">
      <p className="text-sm">
        {product.total > 0 ? (
          <>
            <span className="num">{product.total}</span> vídeo{product.total === 1 ? '' : 's'}:{' '}
            {describeCounts(groups)}
          </>
        ) : (
          <span className="text-dim">Nenhum vídeo ainda.</span>
        )}
      </p>
      <RunLine productId={productId} run={product.run} />
      <div className="flex flex-wrap gap-2">
        {product.total > 0 ? (
          <Link
            href={`/creatives/${productId}`}
            data-testid="open-matrix"
            className="inline-flex h-10 items-center justify-center rounded-(--radius-control) border border-border bg-surface-2 px-4 text-sm font-medium hover:bg-border pointer-coarse:h-11"
          >
            Abrir a matriz
          </Link>
        ) : null}
        {groups.inReview > 0 ? (
          <Button
            variant="primary"
            data-testid="tab-review"
            disabled={stale}
            onClick={() => setReviewing(true)}
          >
            <Eye aria-hidden className="size-4" />
            Revisar ({groups.inReview})
          </Button>
        ) : null}
        {product.canRequest ? (
          <Button
            variant={product.total > 0 ? 'secondary' : 'primary'}
            data-testid="tab-request"
            onClick={() => setRequesting(true)}
          >
            <Clapperboard aria-hidden className="size-4" />
            {product.total > 0 ? 'Pedir outra rodada' : 'Pedir criativos'}
          </Button>
        ) : null}
      </div>
      {reviewing ? <ReviewQueue product={productId} onClose={() => setReviewing(false)} /> : null}
      {requesting ? (
        <RequestCreativesDialog
          productId={productId}
          title={title}
          onClose={() => setRequesting(false)}
        />
      ) : null}
    </div>
  );
}
