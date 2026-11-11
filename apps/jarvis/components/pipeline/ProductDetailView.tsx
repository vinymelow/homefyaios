'use client';

import type { ProductDetail } from '@homefy/contracts';
import { ArrowLeft, CheckCircle2, CircleAlert, PenLine } from 'lucide-react';
import Link from 'next/link';
import { lazy, Suspense, useState, type ReactNode } from 'react';
import { formatCents, formatDateTime } from '@/lib/format';
import { FLAG_EXPLANATION, FLAG_LABEL, MACRO_LABEL, SHOPIFY_STATUS_LABEL } from '@/lib/pipeline';
import { PRODUCT_TABS, type ProductTab } from '@/lib/product-tabs';
import { selectIsStale, useJarvisStore } from '@/lib/store';
import { canRewrite } from '@/lib/submit-form';
import { ApiError } from '@/lib/api';
import { Button } from '../ui/button';
import { EmptyState, ErrorState, Skeleton, StaleBanner } from '../ui/states';
import { Tabs } from '../ui/tabs';
import { useProductDetail } from './queries';
import { RewriteDialog } from './RewriteDialog';
import { StageBadge } from './StageBadge';

// A aba Criativos (o resumo, o modo revisão e o pedido da rodada) só é baixada quando o dono a abre: fora do orçamento de
// JavaScript da primeira carga do detalhe (§12.5). Foi o que passou dos 250 KB quando ela entrou, junto com o item do trilho.
const ProductCreativesTab = lazy(() =>
  import('../creatives/ProductCreativesTab').then((module) => ({
    default: module.ProductCreativesTab,
  })),
);

// As abas que o dono abre sob demanda (Fatos, Artefatos, Publicações e Execuções) só são baixadas quando ele as abre: a primeira carga do detalhe
// fica nas abas Geral e Página, dentro dos 250 KB (INV-023, §12.5). A cada marco o detalhe ganhou texto, e foi isto que o devolveu ao orçamento.
const lazyTab = <T extends Record<string, React.ComponentType<{ productId: string }>>>(
  load: () => Promise<T>,
  name: keyof T,
) => lazy(() => load().then((module) => ({ default: module[name] })));
const FactsTab = lazyTab(() => import('./FactsTab'), 'FactsTab');
const ArtifactsTab = lazyTab(() => import('./ArtifactsTab'), 'ArtifactsTab');
const PublicationsTab = lazyTab(() => import('./PublicationsTab'), 'PublicationsTab');
const RunsTab = lazyTab(() => import('./RunsTab'), 'RunsTab');
// A aba Página também (M11, T-1118): a Visão geral é a primeira carga do detalhe e voltou a encostar nos 250 KB quando o catálogo de eventos
// ganhou um tipo; a aba Página (prévia, texto e fatos) só é baixada quando o dono a abre (INV-023).
const PageTab = lazy(() => import('./PageTab').then((module) => ({ default: module.PageTab })));
// A linha do tempo descreve cada evento do Ledger (`describe-event`, que confere o payload contra o catálogo de eventos): o catálogo só vai ao
// navegador quando a Visão geral abre, e não com as outras abas (a de Publicações passou dos 250 KB no M11 por isso; G-175, INV-023).
const ProductTimeline = lazy(() =>
  import('./ProductTimeline').then((module) => ({ default: module.ProductTimeline })),
);

/** Mantém `?aba=` (e a versão da página) na URL sem navegar: o link da aba aberta pode ser copiado e recarregado. */
function syncUrl(tab: ProductTab, versionId: string | null): void {
  const params = new URLSearchParams();
  if (tab !== 'geral') params.set('aba', tab);
  if (tab === 'pagina' && versionId) params.set('versao', versionId);
  const query = params.toString();
  window.history.replaceState(null, '', `${window.location.pathname}${query ? `?${query}` : ''}`);
}

const dash = (value: ReactNode | null | undefined): ReactNode =>
  value === null || value === undefined || value === '' ? '—' : value;

/**
 * O detalhe do produto (§13.2), em abas: Visão geral (o espelho da Shopify, as pendências, as variantes e a linha do tempo do
 * Ledger), Página, Fatos, Artefatos e Execuções. Cada aba busca os seus dados só quando abre.
 */
export function ProductDetailView({
  id,
  initialTab = 'geral',
  versionId = null,
}: {
  id: string;
  initialTab?: ProductTab;
  /** A versão do HTML que o link pediu (o cartão da decisão aponta para a que está sendo decidida). */
  versionId?: string | null;
}) {
  const detail = useProductDetail(id);
  const stale = useJarvisStore(selectIsStale);
  const [tab, setTab] = useState<ProductTab>(initialTab);

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-5 p-4">
      <Link
        href="/pipeline"
        className="inline-flex w-fit items-center gap-1.5 text-sm text-dim hover:text-text pointer-coarse:min-h-11 pointer-coarse:items-center"
      >
        <ArrowLeft aria-hidden className="size-4" />
        Pipeline
      </Link>
      {stale ? <StaleBanner /> : null}

      {detail.isPending ? (
        <div className="flex flex-col gap-3" data-testid="detail-loading">
          <Skeleton className="h-8 w-2/3" />
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-40 w-full" />
        </div>
      ) : detail.isError ? (
        detail.error instanceof ApiError && detail.error.status === 404 ? (
          <EmptyState title="Produto não encontrado">
            Este produto não existe (ou o endereço está errado). Volte ao Pipeline e escolha outro.
          </EmptyState>
        ) : (
          <ErrorState error={detail.error} onRetry={() => void detail.refetch()} />
        )
      ) : (
        <Loaded
          product={detail.data}
          tab={tab}
          versionId={versionId}
          onTab={(next) => {
            setTab(next);
            syncUrl(next, versionId);
          }}
        />
      )}
    </div>
  );
}

function Loaded({
  product,
  tab,
  versionId,
  onTab,
}: {
  product: ProductDetail;
  tab: ProductTab;
  versionId: string | null;
  onTab: (tab: ProductTab) => void;
}) {
  const [rewriting, setRewriting] = useState(false);
  return (
    <>
      <header className="flex flex-col gap-2">
        <h1 data-testid="detail-title" className="text-xl font-semibold">
          {product.title}
        </h1>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-dim">
          <StageBadge stage={product.stage} macro={product.macroStage} />
          <span>Coluna: {MACRO_LABEL[product.macroStage]}</span>
          {product.shopifyStatus === 'DRAFT' ? (
            // ADR-059: o produto existe na loja só como rascunho; ativar é do dono, no admin da Shopify.
            <span data-testid="shopify-draft-note">Rascunho na loja. Clientes ainda não veem.</span>
          ) : product.shopifyStatus ? (
            <span>{SHOPIFY_STATUS_LABEL[product.shopifyStatus]} na Shopify</span>
          ) : null}
          <span>
            neste estágio desde <span className="num">{formatDateTime(product.stageSince)}</span>
          </span>
        </div>
        {product.removed ? (
          <p
            role="status"
            data-testid="detail-removed"
            className="rounded-(--radius-control) border border-border bg-surface-2 px-3 py-2 text-sm"
          >
            {FLAG_EXPLANATION.removed}
          </p>
        ) : null}
        {canRewrite(product) ? (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <Button variant="primary" data-testid="rewrite-open" onClick={() => setRewriting(true)}>
              <PenLine aria-hidden className="size-4" />
              Reescrever a página
            </Button>
            <span className="text-xs text-dim">
              Informe o link do fornecedor e o Alfred refaz a página. Você aprova antes de qualquer
              coisa ir para a loja.
            </span>
          </div>
        ) : null}
      </header>
      {rewriting ? <RewriteDialog product={product} onClose={() => setRewriting(false)} /> : null}

      <Tabs label="Seções do produto" tabs={PRODUCT_TABS} active={tab} onChange={onTab}>
        {tab === 'geral' ? (
          <Overview product={product} />
        ) : tab === 'pagina' ? (
          <Suspense fallback={<Skeleton className="h-32 w-full" />}>
            <PageTab
              productId={product.id}
              versionId={versionId}
              hasShopifyHtml={product.hasHtml}
            />
          </Suspense>
        ) : tab === 'fatos' ? (
          <Suspense fallback={<Skeleton className="h-32 w-full" />}>
            <FactsTab productId={product.id} />
          </Suspense>
        ) : tab === 'artefatos' ? (
          <Suspense fallback={<Skeleton className="h-32 w-full" />}>
            <ArtifactsTab productId={product.id} />
          </Suspense>
        ) : tab === 'publicacoes' ? (
          <Suspense fallback={<Skeleton className="h-32 w-full" />}>
            <PublicationsTab productId={product.id} />
          </Suspense>
        ) : tab === 'criativos' ? (
          <Suspense fallback={<Skeleton className="h-32 w-full" />}>
            <ProductCreativesTab productId={product.id} title={product.title} />
          </Suspense>
        ) : (
          <Suspense fallback={<Skeleton className="h-32 w-full" />}>
            <RunsTab productId={product.id} />
          </Suspense>
        )}
      </Tabs>
    </>
  );
}

/** A Visão geral: o que o M1 já mostrava (o espelho da Shopify, as pendências, as variantes, a linha do tempo). */
function Overview({ product }: { product: ProductDetail }) {
  const pending = product.flags.filter((flag) => flag !== 'removed');
  return (
    <div className="flex flex-col gap-5">
      <section aria-labelledby="pendencias" className="flex flex-col gap-2">
        <h2 id="pendencias" className="text-base font-medium">
          Pendências
        </h2>
        {pending.length === 0 ? (
          <p className="flex items-center gap-2 text-sm text-dim">
            <CheckCircle2 aria-hidden className="size-4 text-ok" />
            Nenhuma pendência.
          </p>
        ) : (
          <ul data-testid="detail-flags" className="flex flex-col gap-1.5">
            {pending.map((flag) => (
              <li key={flag} data-flag={flag} className="flex items-start gap-2 text-sm">
                <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-working" />
                <span>
                  <strong className="font-medium">{FLAG_LABEL[flag]}.</strong>{' '}
                  <span className="text-dim">{FLAG_EXPLANATION[flag]}</span>
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <div className="grid gap-5 md:grid-cols-2">
        <Facts
          title="Na Shopify"
          rows={[
            [
              'Preço (a partir de)',
              product.priceCents === null ? null : formatCents(product.priceCents),
            ],
            ['Handle', product.handle],
            ['Fornecedor da Shopify', product.vendor],
            ['Tipo', product.productType],
            ['Tags', product.tags.length > 0 ? product.tags.join(', ') : null],
            ['Título para busca (SEO)', product.seoTitle],
            ['Descrição para busca (SEO)', product.seoDescription],
            ['Mídias', String(product.mediaCount)],
            [
              'Criado na Shopify',
              product.shopifyCreatedAt ? formatDateTime(product.shopifyCreatedAt) : null,
            ],
            [
              'Atualizado na Shopify',
              product.shopifyUpdatedAt ? formatDateTime(product.shopifyUpdatedAt) : null,
            ],
            ['Última conferência', product.syncedAt ? formatDateTime(product.syncedAt) : null],
            [
              'Instantâneos guardados',
              `${product.snapshots.count}${product.snapshots.lastAt ? ` (o último em ${formatDateTime(product.snapshots.lastAt)})` : ''}`,
            ],
          ]}
        />
        <Facts
          title="Seus dados do produto"
          rows={[
            [
              'Custo unitário',
              product.unitCostCents === null ? null : formatCents(product.unitCostCents),
            ],
            [
              'Frete',
              product.shippingCostCents === null ? null : formatCents(product.shippingCostCents),
            ],
            ['Fornecedor', product.hasSupplier ? 'cadastrado' : null],
            ['Mercado', product.market],
            ['Categoria', product.category],
            ['Produto regulado', product.regulated ? 'sim' : 'não'],
          ]}
          hint="Estes campos são seus: o Alfred só lê a Shopify e nunca os preenche."
        />
      </div>

      <section aria-labelledby="variantes" className="flex flex-col gap-2">
        <h2 id="variantes" className="text-base font-medium">
          Variantes <span className="num text-dim">({product.variants.length})</span>
        </h2>
        <div className="overflow-x-auto">
          <table data-testid="detail-variants" className="w-full text-left text-sm">
            <thead className="text-dim">
              <tr>
                <th scope="col" className="py-1.5 pr-3 font-medium">
                  SKU
                </th>
                <th scope="col" className="py-1.5 pr-3 font-medium">
                  Variante
                </th>
                <th scope="col" className="py-1.5 pr-3 text-right font-medium">
                  Preço
                </th>
                <th scope="col" className="py-1.5 text-right font-medium">
                  Estoque
                </th>
              </tr>
            </thead>
            <tbody>
              {product.variants.map((variant) => (
                <tr key={variant.gid} className="border-t border-border">
                  <td className="num py-1.5 pr-3">{dash(variant.sku)}</td>
                  <td className="py-1.5 pr-3">{dash(variant.title)}</td>
                  <td className="num py-1.5 pr-3 text-right">
                    {variant.priceCents === null ? '—' : formatCents(variant.priceCents)}
                  </td>
                  <td className="num py-1.5 text-right">{dash(variant.inventoryQty)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <Suspense fallback={<Skeleton className="h-24 w-full" />}>
        <ProductTimeline timeline={product.timeline} />
      </Suspense>
    </div>
  );
}

function Facts({
  title,
  rows,
  hint,
}: {
  title: string;
  rows: [string, ReactNode | null][];
  hint?: string;
}) {
  return (
    <section
      aria-label={title}
      className="flex flex-col gap-2 rounded-(--radius-card) border border-border bg-surface shadow-card p-4"
    >
      <h2 className="text-base font-medium">{title}</h2>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
        {rows.map(([label, value]) => (
          <div key={label} className="col-span-2 grid grid-cols-subgrid">
            <dt className="text-dim">{label}</dt>
            <dd className="num break-words">{dash(value)}</dd>
          </div>
        ))}
      </dl>
      {hint ? <p className="text-xs text-dim">{hint}</p> : null}
    </section>
  );
}
