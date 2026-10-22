'use client';

import type { AdsEntityView } from '@homefy/contracts/ads';
import { ArrowLeft } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { errorMessage } from '@/lib/api';
import {
  E1_STATE_LABEL,
  ENTITY_STATUS_LABEL,
  LEVEL_LABEL,
  bpsLabel,
  cpaLabel,
  cpaVersusBreakeven,
  missingText,
  roasLabel,
} from '@/lib/ads';
import { cn } from '@/lib/cn';
import { formatCents } from '@/lib/format';
import { selectIsStale, useJarvisStore } from '@/lib/store';
import { pillClass } from '../ui/badges';
import { Button } from '../ui/button';
import { PageHead } from '../ui/page-head';
import { ErrorState, Skeleton, StaleBanner } from '../ui/states';
import { useAdsProduct, useRequestAdsPlan } from './queries';
import { ShadowCard } from './ShadowCard';

const INDENT: Record<AdsEntityView['level'], string> = { campaign: '', adset: 'ml-4', ad: 'ml-8' };

/** O detalhe de um produto nos anúncios: a árvore campanha → conjunto → anúncio, os números e o pedido do plano de teste. */
export function AdsProduct({ productId }: { productId: string }) {
  const detail = useAdsProduct(productId);
  const stale = useJarvisStore(selectIsStale);

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-5 p-4">
      <Link
        href="/anuncios"
        className="inline-flex items-center gap-1.5 text-sm text-dim underline"
      >
        <ArrowLeft aria-hidden className="size-4" /> Anúncios
      </Link>
      {stale ? <StaleBanner /> : null}
      {detail.isPending ? (
        <Skeleton className="h-40 w-full" />
      ) : detail.isError ? (
        <ErrorState error={detail.error} onRetry={() => void detail.refetch()} />
      ) : (
        <>
          <PageHead
            eyebrow="Mídia paga"
            title={detail.data.title}
            description={
              detail.data.breakevenCpaCents === null
                ? missingText(detail.data.missing) || 'O equilíbrio ainda não fecha.'
                : `Equilíbrio por compra: ${formatCents(detail.data.breakevenCpaCents)}. Números dos últimos ${detail.data.windowDays} dias.`
            }
          />
          {detail.data.stage === 'AD_TEST_READY' ? <RequestPlan productId={productId} /> : null}
          <Tree entities={detail.data.entities} breakeven={detail.data.breakevenCpaCents} />
          <section aria-labelledby="sombra-produto" className="flex flex-col gap-3">
            <h2 id="sombra-produto" className="text-base font-medium">
              O que o Alfred faria{' '}
              <span className="num text-dim">({detail.data.shadow.length})</span>
            </h2>
            {detail.data.shadow.length === 0 ? (
              <p className="text-sm text-dim">Nenhuma regra dispararia até agora.</p>
            ) : (
              <ul className="flex flex-col gap-3">
                {detail.data.shadow.map((record) => (
                  <ShadowCard key={record.id} record={record} />
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </div>
  );
}

function Tree({
  entities,
  breakeven,
}: {
  entities: readonly AdsEntityView[];
  breakeven: number | null;
}) {
  if (entities.length === 0) {
    return (
      <p className="text-sm text-dim" data-testid="ads-tree-empty">
        Este produto ainda não tem campanha, conjunto nem anúncio.
      </p>
    );
  }
  return (
    <section aria-labelledby="arvore" className="flex flex-col gap-2">
      <h2 id="arvore" className="text-base font-medium">
        Campanhas, conjuntos e anúncios
      </h2>
      <ul className="flex flex-col gap-2" data-testid="ads-tree">
        {entities.map((entity) => {
          const verdict = cpaVersusBreakeven(entity.metrics, breakeven);
          return (
            <li
              key={entity.id}
              data-testid={`entity-${entity.externalId}`}
              data-level={entity.level}
              data-status={entity.status}
              className={cn(
                'flex flex-col gap-1 rounded-(--radius-control) border border-border bg-surface px-3 py-2',
                INDENT[entity.level],
              )}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="min-w-0 flex-1 basis-48 text-sm font-medium break-words">
                  <span className="text-dim">{LEVEL_LABEL[entity.level]} · </span>
                  {entity.name}
                </p>
                <div className="flex flex-wrap items-center gap-1.5">
                  <span
                    className={pillClass(entity.status === 'active' ? 'ok' : 'neutral')}
                    data-testid="entity-status"
                  >
                    {ENTITY_STATUS_LABEL[entity.status]}
                  </span>
                  {entity.e1State ? (
                    <span className={pillClass('info')}>{E1_STATE_LABEL[entity.e1State]}</span>
                  ) : null}
                </div>
              </div>
              <p className="num text-xs text-dim">
                {entity.dailyBudgetCents === null
                  ? ''
                  : `${formatCents(entity.dailyBudgetCents)} por dia · `}
                gasto {formatCents(entity.metrics.spendCents)} · {entity.metrics.purchases} compras
                · CPA {cpaLabel(entity.metrics.cpaCents)} · ROAS{' '}
                {roasLabel(entity.metrics.roasMilli)} · CTR {bpsLabel(entity.metrics.ctrBps)}
                {entity.level === 'adset' ? ` · ${verdict.text}` : ''}
              </p>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** Pede o plano de teste: a Alfred confere (margem, tetos, criativos aprovados) e responde em português o que falta. */
function RequestPlan({ productId }: { productId: string }) {
  const request = useRequestAdsPlan(productId);
  const stale = useJarvisStore(selectIsStale);
  const [note, setNote] = useState('');
  return (
    <section
      aria-labelledby="plano"
      data-testid="ads-plan-request"
      className="flex flex-col gap-3 rounded-(--radius-card) border border-border bg-surface p-4 shadow-card"
    >
      <h2 id="plano" className="text-base font-semibold">
        Pedir o plano de teste
      </h2>
      <p className="text-sm text-dim">
        O Estrategista de Anúncios monta o plano dentro do orçamento que a margem permite. Você
        aprova um cartão e o rascunho nasce PAUSADO: nada vai ao ar.
      </p>
      <label className="flex flex-col gap-1 text-sm">
        <span className="text-dim">Observação (opcional)</span>
        <input
          data-testid="ads-plan-note"
          value={note}
          maxLength={500}
          onChange={(event) => setNote(event.target.value)}
          className="h-10 rounded-(--radius-control) border border-border bg-bg px-3"
        />
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <Button
          variant="primary"
          data-testid="ads-plan-submit"
          disabled={request.isPending || stale || request.isSuccess}
          onClick={() => request.mutate(note)}
        >
          Pedir o plano
        </Button>
        {request.isSuccess ? (
          <p role="status" data-testid="ads-plan-sent" className="text-sm">
            Pedido enviado. O cartão do rascunho aparece em Decisões quando o plano ficar pronto.
          </p>
        ) : null}
        {request.isError ? (
          <p role="alert" data-testid="ads-plan-error" className="text-sm text-attention">
            {errorMessage(request.error)}
          </p>
        ) : null}
      </div>
    </section>
  );
}
