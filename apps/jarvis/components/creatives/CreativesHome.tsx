'use client';

import type { CreativeProductSummary } from '@homefy/contracts';
import { Eye } from 'lucide-react';
import { useState } from 'react';
import { selectIsStale, useJarvisStore } from '@/lib/store';
import { Button } from '../ui/button';
import { EmptyState, ErrorState, Skeleton, StaleBanner } from '../ui/states';
import { CapsPanel } from './CapsPanel';
import { ProductCreativesCard } from './ProductCreativesCard';
import { useCreativesSummary } from './queries';
import { RequestCreativesDialog } from './RequestCreativesDialog';
import { ReviewQueue } from './ReviewQueue';

/**
 * A tela Criativos (§13.5): os tetos de IA e vídeo (o que autoriza o gasto), a fila de vídeos que esperam o dono e um cartão por
 * produto. Cada produto abre a sua matriz.
 */
export function CreativesHome() {
  const summary = useCreativesSummary();
  const stale = useJarvisStore(selectIsStale);
  const [reviewing, setReviewing] = useState<{ product: string | undefined } | null>(null);
  const [requesting, setRequesting] = useState<CreativeProductSummary | null>(null);

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-5 p-4">
      <header className="flex flex-col gap-1">
        <h1 className="text-xl font-semibold">Criativos</h1>
        <p className="text-sm text-dim">
          Os vídeos de anúncio de cada produto. O Alfred planeja, gera e confere; você revisa uma
          amostra e aprova o que pode ir para o teste de anúncios.
        </p>
      </header>
      {stale ? <StaleBanner /> : null}

      {summary.isPending ? (
        <div className="flex flex-col gap-3" data-testid="creatives-loading">
          <Skeleton className="h-16 w-full" />
          <Skeleton className="h-40 w-full" />
        </div>
      ) : summary.isError ? (
        <ErrorState error={summary.error} onRetry={() => void summary.refetch()} />
      ) : (
        <>
          <section
            aria-labelledby="fila-titulo"
            data-testid="review-callout"
            className="flex flex-wrap items-center justify-between gap-3 rounded-(--radius-card) border border-border bg-surface p-4"
          >
            <div className="flex flex-col gap-0.5">
              <h2 id="fila-titulo" className="text-base font-medium">
                {summary.data.inReview === 0
                  ? 'Nenhum vídeo espera a sua revisão'
                  : summary.data.inReview === 1
                    ? '1 vídeo espera a sua revisão'
                    : `${summary.data.inReview} vídeos esperam a sua revisão`}
              </h2>
              <p className="text-sm text-dim">
                Um vídeo por vez, só com o teclado ou no celular: A aprova, R rejeita com motivos.
              </p>
            </div>
            <Button
              variant="primary"
              data-testid="review-all"
              disabled={summary.data.inReview === 0 || stale}
              onClick={() => setReviewing({ product: undefined })}
            >
              <Eye aria-hidden className="size-4" />
              Revisar agora
            </Button>
          </section>

          <CapsPanel />

          <section aria-labelledby="produtos-titulo" className="flex flex-col gap-3">
            <h2 id="produtos-titulo" className="text-base font-medium">
              Produtos
            </h2>
            {summary.data.products.length === 0 ? (
              <EmptyState title="Nenhum produto com criativos ainda">
                Quando uma página for ao ar, o produto aparece aqui e você pode pedir a primeira
                rodada de vídeos.
              </EmptyState>
            ) : (
              <ul data-testid="creatives-products" className="flex flex-col gap-3">
                {summary.data.products.map((product) => (
                  <ProductCreativesCard
                    key={product.productId}
                    product={product}
                    onReview={(productId) => setReviewing({ product: productId })}
                    onRequest={setRequesting}
                  />
                ))}
              </ul>
            )}
          </section>
        </>
      )}

      {reviewing ? (
        <ReviewQueue product={reviewing.product} onClose={() => setReviewing(null)} />
      ) : null}
      {requesting ? (
        <RequestCreativesDialog
          productId={requesting.productId}
          title={requesting.title}
          onClose={() => setRequesting(null)}
        />
      ) : null}
    </div>
  );
}
