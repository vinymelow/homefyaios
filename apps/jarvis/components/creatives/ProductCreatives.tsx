'use client';

import { MACRO_STAGE_OF } from '@homefy/contracts';
import type { CreativeView } from '@homefy/contracts';
import { ArrowLeft, Clapperboard, Eye } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { countGroups, describeCounts } from '@/lib/creatives';
import { selectIsStale, useJarvisStore } from '@/lib/store';
import { StageBadge } from '../pipeline/StageBadge';
import { Button } from '../ui/button';
import { EmptyState, ErrorState, Skeleton, StaleBanner } from '../ui/states';
import { Matrix } from './Matrix';
import { useAllCreatives, useCreativesSummary } from './queries';
import { ReportPanel } from './ReportPanel';
import { RequestCreativesDialog } from './RequestCreativesDialog';
import { ReviewQueue } from './ReviewQueue';
import { RunLine } from './RunLine';
import { VideoDetail } from './VideoDetail';

/**
 * Os criativos de um produto (§13.5): a matriz (conceitos nas linhas, ganchos nas colunas), o custo e a qualidade, a rodada que
 * anda e o que o dono pode fazer (rever o que espera por ele, pedir outra rodada). Tocar numa célula abre o vídeo por inteiro.
 */
export function ProductCreatives({ productId }: { productId: string }) {
  const summary = useCreativesSummary();
  const list = useAllCreatives({ product: productId });
  const stale = useJarvisStore(selectIsStale);
  const [opened, setOpened] = useState<CreativeView | null>(null);
  const [reviewing, setReviewing] = useState(false);
  const [requesting, setRequesting] = useState(false);

  const product = summary.data?.products.find((candidate) => candidate.productId === productId);
  const loading = summary.isPending || list.isPending || list.loadingMore;
  const error = summary.error ?? list.error;
  const groups = product ? countGroups(product.counts) : null;
  const title = product?.title ?? list.items[0]?.productTitle ?? null;

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-5 p-4">
      <Link
        href="/creatives"
        className="inline-flex w-fit items-center gap-1.5 text-sm text-dim hover:text-text pointer-coarse:min-h-11 pointer-coarse:items-center"
      >
        <ArrowLeft aria-hidden className="size-4" />
        Criativos
      </Link>
      {stale ? <StaleBanner /> : null}

      {loading ? (
        <div className="flex flex-col gap-3" data-testid="product-creatives-loading">
          <Skeleton className="h-8 w-2/3" />
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-48 w-full" />
        </div>
      ) : error ? (
        <ErrorState
          error={error}
          onRetry={() => {
            void summary.refetch();
            void list.refetch();
          }}
        />
      ) : !product && list.items.length === 0 ? (
        <EmptyState title="Este produto não tem criativos">
          Ele ainda não está pronto para pedir uma rodada (a página precisa estar no ar), ou o
          endereço está errado.
        </EmptyState>
      ) : (
        <>
          <header className="flex flex-col gap-2">
            <h1 data-testid="product-creatives-title" className="text-xl font-semibold">
              {title ?? 'Produto'}
            </h1>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-dim">
              {product ? (
                <StageBadge stage={product.stage} macro={MACRO_STAGE_OF[product.stage]} />
              ) : null}
              <Link
                href={`/pipeline/${productId}`}
                className="text-text underline underline-offset-2"
              >
                Ver o produto
              </Link>
            </div>
            <p data-testid="product-creatives-counts" className="text-sm">
              {groups ? describeCounts(groups) : 'Nenhum vídeo ainda'}
            </p>
            {product ? <RunLine productId={productId} run={product.run} /> : null}
            <div className="flex flex-wrap gap-2">
              {groups && groups.inReview > 0 ? (
                <Button
                  variant="primary"
                  data-testid="review-product"
                  disabled={stale}
                  onClick={() => setReviewing(true)}
                >
                  <Eye aria-hidden className="size-4" />
                  Revisar ({groups.inReview})
                </Button>
              ) : null}
              {product?.canRequest ? (
                <Button data-testid="request-open" onClick={() => setRequesting(true)}>
                  <Clapperboard aria-hidden className="size-4" />
                  {list.items.length > 0 ? 'Pedir outra rodada' : 'Pedir criativos'}
                </Button>
              ) : null}
            </div>
          </header>

          <ReportPanel productId={productId} />
          {list.items.length > 0 ? (
            <Matrix items={list.items} onOpen={setOpened} />
          ) : (
            <EmptyState title="Nenhum vídeo ainda">
              Quando o Alfred planejar a rodada, cada vídeo aparece aqui com o estado, as checagens
              e o custo.
            </EmptyState>
          )}
        </>
      )}

      {opened ? <VideoDetail creative={opened} onClose={() => setOpened(null)} /> : null}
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
