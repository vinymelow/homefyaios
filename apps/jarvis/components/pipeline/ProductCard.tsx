import type { ProductSummary } from '@homefy/contracts';
import Link from 'next/link';
import { formatCents } from '@/lib/format';
import { CARD_FLAGS, FLAG_LABEL, SHOPIFY_STATUS_LABEL } from '@/lib/pipeline';
import { StageBadge } from './StageBadge';

/**
 * O cartão do produto no quadro (§13.2). No M1 mostra o que o espelho da Shopify tem: título, estágio, situação na loja,
 * preço, variantes e estoque, e as pendências da página. Miniatura, custo de IA e "próxima ação" entram com os marcos que
 * produzem esses dados.
 */
export function ProductCard({ product }: { product: ProductSummary }) {
  const flags = CARD_FLAGS.filter((flag) => product.flags.includes(flag));
  const stock =
    product.inventoryTotal === null
      ? 'estoque não controlado'
      : `${product.inventoryTotal} em estoque`;
  return (
    <article
      data-testid="product-card"
      data-product-id={product.id}
      className="flex flex-col gap-1.5 rounded-(--radius-card) border border-border bg-surface shadow-card p-3"
    >
      <Link
        href={`/pipeline/${product.id}`}
        className="inline-flex items-center text-sm font-medium hover:underline pointer-coarse:min-h-11"
      >
        {product.title}
      </Link>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-dim">
        <StageBadge stage={product.stage} macro={product.macroStage} />
        {product.shopifyStatus ? <span>{SHOPIFY_STATUS_LABEL[product.shopifyStatus]}</span> : null}
      </div>
      <p className="num text-xs text-dim">
        {product.priceCents === null
          ? 'sem preço'
          : `a partir de ${formatCents(product.priceCents)}`}
        {' · '}
        {product.variantCount} {product.variantCount === 1 ? 'variante' : 'variantes'}
        {' · '}
        {stock}
      </p>
      {flags.length > 0 ? (
        <ul aria-label="Pendências" className="flex flex-wrap gap-1">
          {flags.map((flag) => (
            <li
              key={flag}
              data-testid="card-flag"
              data-flag={flag}
              className="rounded-(--radius-control) border border-border bg-surface-2 px-1.5 py-0.5 text-xs"
            >
              {FLAG_LABEL[flag]}
            </li>
          ))}
        </ul>
      ) : null}
    </article>
  );
}
