'use client';

import type { ArtifactSummary, FactView, PageTextRun } from '@homefy/contracts';
import { Info, TriangleAlert } from 'lucide-react';
import { useId, useMemo, useState, type ReactNode } from 'react';
import { cn } from '@/lib/cn';
import { readHtmlContent, SECTION_LABEL } from '@/lib/artifacts';
import { formatBytes } from '@/lib/decisions';
import { formatDateTime } from '@/lib/format';
import { labelOf } from '@/lib/lookup';
import { ARTIFACT_STATUS_LABEL } from '@/lib/product-engine';
import { FactClassBadge } from '../ui/badges';
import { EmptyState, ErrorState, Skeleton } from '../ui/states';
import { ReportFailure } from '../learning/ReportFailure';
import { PagePreview } from './PagePreview';
import { useArtifact, useProductArtifacts, useProductFacts, useStorePage } from './queries';

/**
 * A aba Página (§13.2): a pré-visualização da versão escolhida do HTML e, ao lado, cada frase da página com os fatos que a
 * sustentam. Passar o mouse (ou o foco) numa frase a destaca e mostra os fatos; clicar a fixa. Frase da copy sem fato é o
 * que o Auditor veta (C1): aqui ela aparece marcada, antes de virar um cartão de decisão.
 */
export function PageTab({
  productId,
  versionId,
  hasShopifyHtml,
}: {
  productId: string;
  /** A versão que o link pediu (o cartão da decisão aponta para a versão exata que está sendo decidida). */
  versionId: string | null;
  hasShopifyHtml: boolean;
}) {
  const artifacts = useProductArtifacts(productId);
  const [picked, setPicked] = useState<string | null>(null);
  // A página da loja só é buscada quando o dono abre a comparação.
  const [compare, setCompare] = useState(false);
  const selectId = useId();

  const versions = useMemo<ArtifactSummary[]>(
    () => artifacts.data?.items.filter((item) => item.kind === 'html') ?? [],
    [artifacts.data],
  );
  const chosen =
    versions.find((v) => v.id === picked) ??
    versions.find((v) => v.id === versionId) ??
    versions[0];

  if (artifacts.isPending) return <Skeleton className="h-96 w-full" />;
  if (artifacts.isError)
    return <ErrorState error={artifacts.error} onRetry={() => void artifacts.refetch()} />;
  if (!chosen) {
    return (
      <EmptyState title="Este produto ainda não tem página">
        A página nasce do passo do Construtor de Página, depois que o texto é aprovado. Quando o
        rascunho existir, ele aparece aqui, com os fatos que sustentam cada frase.
      </EmptyState>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <label htmlFor={selectId} className="text-sm text-dim">
          Versão
        </label>
        <select
          id={selectId}
          data-testid="page-version"
          value={chosen.id}
          onChange={(event) => setPicked(event.target.value)}
          className="h-10 rounded-(--radius-control) border border-border bg-bg px-2 text-sm pointer-coarse:h-11"
        >
          {versions.map((v) => (
            <option key={v.id} value={v.id}>
              v{v.version} · {ARTIFACT_STATUS_LABEL[v.status]} · {formatDateTime(v.createdAt)}
              {v.simulated ? ' · simulado' : ''}
            </option>
          ))}
        </select>
        {chosen.simulated ? (
          <span data-testid="page-simulated" className="inline-flex items-center gap-1 text-xs">
            <Info aria-hidden className="size-3.5 text-working" />
            Modo falso: nenhum modelo real escreveu esta página.
          </span>
        ) : null}
      </div>
      {hasShopifyHtml ? (
        <div
          data-testid="page-existing-note"
          className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-(--radius-control) border border-border bg-surface-2 px-3 py-2 text-sm"
        >
          <p className="min-w-0 flex-1">
            Este produto já tem descrição na Shopify. Nada vai para a loja sem a sua aprovação, e a
            página de antes fica guardada para você reverter.
          </p>
          <button
            type="button"
            data-testid="compare-toggle"
            aria-expanded={compare}
            onClick={() => setCompare((open) => !open)}
            className="shrink-0 underline-offset-2 hover:underline pointer-coarse:min-h-11"
          >
            {compare ? 'Esconder a página da loja' : 'Comparar com a página da loja'}
          </button>
        </div>
      ) : null}
      <Version
        productId={productId}
        artifactId={chosen.id}
        store={hasShopifyHtml && compare ? <StorePage productId={productId} /> : null}
      />
    </div>
  );
}

const SNAPSHOT_REASON_TEXT = {
  pre_write: 'tirada um instante antes de uma escrita do executor',
  nightly: 'da conferência noturna',
  initial: 'da primeira leitura da loja',
} as const;

/**
 * A página como a LOJA a tinha na última foto (G-71), ao lado da nova. A foto tem data porque o espelho é conferido uma vez
 * por dia: se alguém editou a página depois, a comparação está atrasada, e o texto diz isso. O HTML da loja é dado externo
 * (INV-004): chega sanitizado e roda no mesmo `iframe` sem scripts da pré-visualização.
 */
function StorePage({ productId }: { productId: string }) {
  const page = useStorePage(productId, null);
  const headingId = useId();
  return (
    <section
      aria-labelledby={headingId}
      data-testid="store-page"
      className="flex min-w-0 flex-col gap-3"
    >
      <h2 id={headingId} className="text-base font-medium">
        Na loja agora
      </h2>
      {page.isPending ? (
        <Skeleton className="h-96 w-full" />
      ) : page.isError ? (
        <ErrorState error={page.error} onRetry={() => void page.refetch()} />
      ) : page.data.page === null ? (
        <p data-testid="store-page-none" className="text-sm text-dim">
          Ainda não há foto da loja para este produto. A próxima conferência da loja guarda uma.
        </p>
      ) : (
        <>
          <p data-testid="store-page-taken" className="text-sm text-dim">
            Foto de{' '}
            <time dateTime={page.data.page.takenAt} className="num text-text">
              {formatDateTime(page.data.page.takenAt)}
            </time>
            , {SNAPSHOT_REASON_TEXT[page.data.page.reason]}. Se a página foi editada na loja depois
            disso, esta foto está atrasada.
          </p>
          {page.data.page.html.trim() === '' ? (
            <p data-testid="store-page-empty" className="text-sm text-dim">
              A loja não tinha descrição neste produto na hora da foto.
            </p>
          ) : (
            <PagePreview
              html={page.data.page.html}
              title="A página como a loja a tinha na última foto"
            />
          )}
        </>
      )}
    </section>
  );
}

function Version({
  productId,
  artifactId,
  store,
}: {
  productId: string;
  artifactId: string;
  /** A página da loja, para ficar ao lado da nova (só quando o dono pede a comparação). */
  store: ReactNode | null;
}) {
  const artifact = useArtifact(productId, artifactId);
  // Com o histórico: o fato citado por uma frase pode já ter sido substituído (por exemplo, ao ser confirmado).
  const facts = useProductFacts(productId, true);

  const byId = useMemo(
    () => new Map<string, FactView>((facts.data?.items ?? []).map((f) => [f.id, f])),
    [facts.data],
  );

  if (artifact.isPending) return <Skeleton className="h-96 w-full" />;
  if (artifact.isError)
    return <ErrorState error={artifact.error} onRetry={() => void artifact.refetch()} />;

  const html = readHtmlContent(artifact.data.content);
  if (!html) {
    return (
      <EmptyState title="Não deu para ler esta página">
        O conteúdo guardado não tem o formato de uma página (HTML). Veja a aba Artefatos.
      </EmptyState>
    );
  }
  const runs = artifact.data.page?.textRuns ?? [];
  const phrases = <PhrasePanel runs={runs} facts={byId} factsLoading={facts.isPending} />;

  // Sem a comparação: a página nova e as frases lado a lado. Com ela: a da loja e a nova lado a lado (as duas precisam de
  // largura para o iframe), e as frases passam para baixo, na largura inteira.
  return (
    <div className="flex flex-col gap-6">
      <div
        className={cn(
          'grid gap-6',
          store ? 'md:grid-cols-2' : 'lg:grid-cols-[minmax(0,1fr)_22rem]',
        )}
      >
        {store}
        <div className="flex min-w-0 flex-col gap-3">
          {store ? (
            <h2 className="text-base font-medium">
              Página nova <span className="num text-dim">(versão {artifact.data.version})</span>
            </h2>
          ) : null}
          <PagePreview
            html={html.html}
            title={`Pré-visualização da página, versão ${artifact.data.version}`}
          />
          <ReportFailure
            kind="artifact"
            id={artifact.data.id}
            label={`A página v${artifact.data.version}`}
            testId="page"
          />
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
            <dt className="text-dim">Tamanho</dt>
            <dd className="num">{html.bytes === null ? '—' : formatBytes(html.bytes)}</dd>
            <dt className="text-dim">Seções</dt>
            <dd data-testid="page-sections">
              {html.sections.length > 0
                ? html.sections.map((s) => labelOf(SECTION_LABEL, s)).join(', ')
                : '—'}
            </dd>
          </dl>
          {html.missingAssets.length > 0 ? (
            <div
              data-testid="page-missing-assets"
              className="rounded-(--radius-control) border border-border bg-surface-2 px-3 py-2 text-sm"
            >
              <p className="flex items-center gap-1.5 font-medium">
                <TriangleAlert aria-hidden className="size-4 text-working" />O que faltou para a
                página ficar completa
              </p>
              <ul className="mt-1 list-disc pl-5">
                {html.missingAssets.map((asset) => (
                  <li key={asset.need}>
                    {asset.need}
                    {asset.why ? <span className="text-dim"> ({asset.why})</span> : null}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {html.themeGaps.length > 0 ? (
            <div
              data-testid="page-theme-gaps"
              className="rounded-(--radius-control) border border-border bg-surface-2 px-3 py-2 text-sm"
            >
              <p className="flex items-center gap-1.5 font-medium">
                <TriangleAlert aria-hidden className="size-4 text-working" />O que falta no tema da
                loja (você ajusta no editor da Shopify)
              </p>
              <ul className="mt-1 list-disc pl-5">
                {html.themeGaps.map((gap) => (
                  <li key={gap.missing}>
                    {gap.missing}
                    {gap.effect ? <span className="text-dim"> ({gap.effect})</span> : null}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
        {store ? null : phrases}
      </div>
      {store ? phrases : null}
    </div>
  );
}

/** Cada frase da página e os fatos que a sustentam. */
function PhrasePanel({
  runs,
  facts,
  factsLoading,
}: {
  runs: readonly PageTextRun[];
  facts: ReadonlyMap<string, FactView>;
  factsLoading: boolean;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const [pinned, setPinned] = useState<number | null>(null);
  const active = hover ?? pinned;
  const run = active === null ? undefined : runs[active];

  return (
    <section aria-labelledby="frases" className="flex min-w-0 flex-col gap-3">
      <h2 id="frases" className="text-base font-medium">
        Frases e os fatos que as sustentam
      </h2>
      {runs.length === 0 ? (
        <p className="text-sm text-dim">Esta versão não tem frases para mostrar.</p>
      ) : (
        <ul data-testid="phrase-list" className="flex max-h-[28rem] flex-col gap-1 overflow-y-auto">
          {runs.map((item, index) => {
            const linked = item.claimId !== null;
            const withoutFact = linked && item.factIds.length === 0;
            return (
              <li key={`${item.location}#${index}`}>
                <button
                  type="button"
                  data-testid="phrase"
                  data-claim={item.claimId ?? ''}
                  data-active={active === index}
                  aria-pressed={pinned === index}
                  onMouseEnter={() => setHover(index)}
                  onMouseLeave={() => setHover(null)}
                  onFocus={() => setHover(index)}
                  onBlur={() => setHover(null)}
                  onClick={() => setPinned(pinned === index ? null : index)}
                  className={cn(
                    'flex w-full flex-col gap-0.5 rounded-(--radius-control) border px-2.5 py-1.5 text-left text-sm pointer-coarse:min-h-11',
                    active === index
                      ? 'border-working bg-working-bg'
                      : 'border-border hover:bg-surface-2',
                  )}
                >
                  <span className="num text-xs text-dim">{item.location}</span>
                  <span>{item.text}</span>
                  <span
                    className={cn('text-xs', withoutFact ? 'text-attention' : 'text-dim')}
                    data-testid="phrase-link"
                  >
                    {!linked
                      ? 'estrutura da página'
                      : withoutFact
                        ? `${item.claimId} · sem fato ligado`
                        : `${item.claimId} · ${item.factIds.length} ${item.factIds.length === 1 ? 'fato' : 'fatos'}`}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}

      <div aria-live="polite" data-testid="phrase-facts" className="flex flex-col gap-2">
        {run ? (
          <>
            <p className="text-sm font-medium">Fatos desta frase</p>
            {run.claimId === null ? (
              <p className="text-sm text-dim">
                Esta linha não vem de uma frase da copy (título, rótulo ou estrutura): não cita
                fato.
              </p>
            ) : run.factIds.length === 0 ? (
              <p className="text-sm text-attention">
                A frase vem da copy, mas nenhum fato a sustenta. O Auditor veta frase sem fato.
              </p>
            ) : factsLoading ? (
              <Skeleton className="h-10 w-full" />
            ) : (
              <ul className="flex flex-col gap-1.5">
                {run.factIds.map((id) => (
                  <FactLine key={id} id={id} fact={facts.get(id)} />
                ))}
              </ul>
            )}
          </>
        ) : (
          <p className="text-sm text-dim">
            Passe o mouse (ou o foco) numa frase para ver os fatos que a sustentam; clique para
            fixar.
          </p>
        )}
      </div>
    </section>
  );
}

function FactLine({ id, fact }: { id: string; fact: FactView | undefined }) {
  if (!fact) {
    return (
      <li data-testid="phrase-fact" className="text-sm text-dim">
        Fato removido ou fora desta lista ({id.slice(0, 8)}).
      </li>
    );
  }
  return (
    <li
      data-testid="phrase-fact"
      data-fact-key={fact.key}
      className="flex flex-col gap-1 rounded-(--radius-control) border border-border bg-surface px-2.5 py-1.5 text-sm"
    >
      <span className="flex flex-wrap items-baseline gap-x-2">
        <code className="num text-xs text-dim">{fact.key}</code>
        <span className="num">
          {fact.value}
          {fact.unit ? ` ${fact.unit}` : ''}
        </span>
      </span>
      <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-dim">
        <FactClassBadge value={fact.class} />
        {fact.verifiedBy ? <span>confirmado por você</span> : null}
        {fact.supersededBy ? <span>substituído por um fato novo</span> : null}
      </span>
    </li>
  );
}
