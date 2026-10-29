'use client';

import type { ArtifactSummary } from '@homefy/contracts';
import { useState } from 'react';
import { readHtmlContent } from '@/lib/artifacts';
import { formatDateTime } from '@/lib/format';
import { ARTIFACT_KIND_LABEL, ARTIFACT_STATUS_LABEL, AGENT_LABEL } from '@/lib/product-engine';
import { cn } from '@/lib/cn';
import { ReportFailure } from '../learning/ReportFailure';
import { EmptyState, ErrorState, Skeleton } from '../ui/states';
import { PagePreview } from './PagePreview';
import { useArtifact, useProductArtifacts } from './queries';

/**
 * A aba Artefatos (§13.2): todas as versões do que os agentes produziram (relatório, evidências, estratégia, texto, página),
 * da mais nova para a mais antiga. Cada versão abre no visualizador: JSON formatado, ou a página num `iframe` sem scripts.
 */
export function ArtifactsTab({ productId }: { productId: string }) {
  const artifacts = useProductArtifacts(productId);
  const [selected, setSelected] = useState<string | null>(null);

  if (artifacts.isPending) return <Skeleton className="h-40 w-full" />;
  if (artifacts.isError)
    return <ErrorState error={artifacts.error} onRetry={() => void artifacts.refetch()} />;
  const items = artifacts.data.items;
  if (items.length === 0) {
    return (
      <EmptyState title="Nenhum artefato ainda">
        Cada passo dos agentes deixa aqui o que produziu, com a versão. Nada some: uma versão nova
        não apaga a anterior.
      </EmptyState>
    );
  }

  return (
    <div className="grid gap-5 lg:grid-cols-[20rem_minmax(0,1fr)]">
      <ul data-testid="artifact-list" className="flex flex-col gap-1.5">
        {items.map((item) => (
          <ArtifactRow
            key={item.id}
            item={item}
            selected={selected === item.id}
            onSelect={() => setSelected(item.id)}
          />
        ))}
      </ul>
      <div className="min-w-0" data-testid="artifact-viewer">
        {selected ? (
          <Viewer productId={productId} artifactId={selected} />
        ) : (
          <p className="text-sm text-dim">Escolha uma versão para ver o conteúdo.</p>
        )}
      </div>
    </div>
  );
}

function ArtifactRow({
  item,
  selected,
  onSelect,
}: {
  item: ArtifactSummary;
  selected: boolean;
  onSelect: () => void;
}) {
  return (
    <li>
      <button
        type="button"
        data-testid="artifact-row"
        data-kind={item.kind}
        data-version={item.version}
        aria-pressed={selected}
        onClick={onSelect}
        className={cn(
          'flex w-full flex-col gap-0.5 rounded-(--radius-control) border px-3 py-2 text-left text-sm pointer-coarse:min-h-11',
          selected ? 'border-text bg-surface-2' : 'border-border hover:bg-surface-2',
        )}
      >
        <span className="font-medium">
          {ARTIFACT_KIND_LABEL[item.kind]} <span className="num text-dim">v{item.version}</span>
        </span>
        <span className="flex flex-wrap gap-x-2 text-xs text-dim">
          <span>{ARTIFACT_STATUS_LABEL[item.status]}</span>
          {item.agent ? <span>{AGENT_LABEL[item.agent]}</span> : null}
          <span className="num">{formatDateTime(item.createdAt)}</span>
          {item.simulated ? <span className="font-medium text-text">simulado</span> : null}
        </span>
      </button>
    </li>
  );
}

function Viewer({ productId, artifactId }: { productId: string; artifactId: string }) {
  const artifact = useArtifact(productId, artifactId);
  if (artifact.isPending) return <Skeleton className="h-64 w-full" />;
  if (artifact.isError)
    return <ErrorState error={artifact.error} onRetry={() => void artifact.refetch()} />;

  const data = artifact.data;
  const html = data.kind === 'html' ? readHtmlContent(data.content) : null;
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h3 className="text-base font-medium">
          {ARTIFACT_KIND_LABEL[data.kind]} <span className="num text-dim">v{data.version}</span>
        </h3>
        <ReportFailure
          kind="artifact"
          id={data.id}
          label={`${ARTIFACT_KIND_LABEL[data.kind]} v${data.version}`}
          testId={`artifact-${data.kind}`}
        />
      </div>
      {html ? <PagePreview html={html.html} title={`Página, versão ${data.version}`} /> : null}
      {data.claims.length > 0 ? (
        <section aria-labelledby="frases-da-copy" className="flex flex-col gap-1.5">
          <h4 id="frases-da-copy" className="text-sm font-medium">
            Frases do texto e quantos fatos sustentam cada uma
          </h4>
          <ul data-testid="artifact-claims" className="flex flex-col gap-1 text-sm">
            {data.claims.map((claim) => (
              <li key={claim.claimId} className="flex gap-2">
                <span className="num shrink-0 text-xs text-dim">{claim.claimId}</span>
                <span>{claim.text}</span>
                <span
                  className={cn(
                    'num ml-auto shrink-0 text-xs',
                    claim.factIds.length === 0 ? 'text-attention' : 'text-dim',
                  )}
                >
                  {claim.factIds.length === 0 ? 'sem fato' : `${claim.factIds.length} fato(s)`}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      <details className="rounded-(--radius-control) border border-border">
        <summary className="cursor-pointer px-3 py-2 text-sm pointer-coarse:min-h-11">
          Conteúdo completo (JSON)
        </summary>
        <pre
          data-testid="artifact-json"
          className="num max-h-96 overflow-auto border-t border-border p-3 text-xs"
        >
          {JSON.stringify(data.content, null, 2)}
        </pre>
      </details>
    </div>
  );
}
