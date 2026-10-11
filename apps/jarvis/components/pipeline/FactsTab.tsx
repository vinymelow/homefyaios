'use client';

import type { FactView } from '@homefy/contracts';
import { Check } from 'lucide-react';
import { useState } from 'react';
import { errorMessage } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { selectIsStale, useJarvisStore } from '@/lib/store';
import { FactClassBadge } from '../ui/badges';
import { Button } from '../ui/button';
import { EmptyState, ErrorState, Skeleton } from '../ui/states';
import { useProductFacts, useVerifyFact } from './queries';

/** O endereço de onde o fato veio, só se for http(s): o link é dado de fora (INV-004) e nunca vira outro esquema. */
function sourceLink(url: string | null): { href: string; host: string } | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:'
      ? { href: parsed.href, host: parsed.hostname }
      : null;
  } catch {
    return null;
  }
}

/**
 * A aba Fatos (§13.2): chave, valor, classe, fonte e o botão "confirmar". Um fato não se edita, ele é substituído: confirmar é
 * você dizer "isto é verdade" (a Alfred grava um fato novo, do mesmo valor, confirmado por você, e guarda o antigo no
 * histórico). É a única forma de uma inferência virar fato que sustenta uma frase da página.
 */
export function FactsTab({ productId }: { productId: string }) {
  const [history, setHistory] = useState(false);
  const facts = useProductFacts(productId, history);
  const verify = useVerifyFact(productId);
  const stale = useJarvisStore(selectIsStale);
  const [confirmed, setConfirmed] = useState('');

  if (facts.isPending) {
    return (
      <div className="flex flex-col gap-2" data-testid="facts-loading" aria-busy>
        <Skeleton className="h-8 w-full" />
        <Skeleton className="h-8 w-full" />
        <Skeleton className="h-8 w-full" />
      </div>
    );
  }
  if (facts.isError) return <ErrorState error={facts.error} onRetry={() => void facts.refetch()} />;

  const items = facts.data.items;
  const active = items.filter((f) => f.supersededBy === null);
  const mine = active.filter((f) => f.verifiedBy !== null).length;

  function confirm(fact: FactView) {
    verify.mutate(fact.id, { onSuccess: () => setConfirmed(`Fato ${fact.key} confirmado.`) });
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-dim" data-testid="facts-count">
          <span className="num">{active.length}</span> {active.length === 1 ? 'fato' : 'fatos'} ·{' '}
          <span className="num">{mine}</span> confirmado{mine === 1 ? '' : 's'} por você
        </p>
        <label className="flex items-center gap-2 text-sm pointer-coarse:min-h-11">
          <input
            type="checkbox"
            data-testid="facts-history"
            checked={history}
            onChange={(event) => setHistory(event.target.checked)}
            className="size-4"
          />
          Mostrar o histórico (fatos substituídos)
        </label>
      </div>
      {stale ? (
        <p data-testid="facts-disabled" className="text-sm text-attention">
          Sem a conexão em tempo real, "Confirmar" fica desativado: a lista pode estar atrasada.
        </p>
      ) : null}

      {items.length === 0 ? (
        <EmptyState title="Nenhum fato ainda">
          Os fatos nascem do Analista de Produto, a partir da página do fornecedor. Quando ele
          rodar, cada medida, material e promessa aparece aqui para você conferir.
        </EmptyState>
      ) : (
        <div className="overflow-x-auto">
          <table data-testid="facts-table" className="w-full text-left text-sm">
            <thead className="text-dim">
              <tr>
                <th scope="col" className="py-1.5 pr-3 font-medium">
                  Chave
                </th>
                <th scope="col" className="py-1.5 pr-3 font-medium">
                  Valor
                </th>
                <th scope="col" className="py-1.5 pr-3 font-medium">
                  Classe
                </th>
                <th scope="col" className="py-1.5 pr-3 font-medium">
                  Fonte
                </th>
                <th scope="col" className="py-1.5 pr-3 text-right font-medium">
                  Frases
                </th>
                <th scope="col" className="py-1.5 font-medium">
                  <span className="sr-only">Ação</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {items.map((fact) => (
                <FactRow
                  key={fact.id}
                  fact={fact}
                  busy={verify.isPending}
                  stale={stale}
                  onConfirm={confirm}
                />
              ))}
            </tbody>
          </table>
        </div>
      )}

      <p role="status" aria-live="polite" className="text-sm" data-testid="facts-status">
        {confirmed}
      </p>
      {verify.isError ? (
        <p role="alert" data-testid="facts-error" className="text-sm text-attention">
          {errorMessage(verify.error)}
        </p>
      ) : null}
    </div>
  );
}

function FactRow({
  fact,
  busy,
  stale,
  onConfirm,
}: {
  fact: FactView;
  busy: boolean;
  stale: boolean;
  onConfirm: (fact: FactView) => void;
}) {
  const link = sourceLink(fact.evidence?.url ?? null);
  const replaced = fact.supersededBy !== null;
  return (
    <tr
      data-testid="fact-row"
      data-fact-key={fact.key}
      data-class={fact.class}
      data-replaced={replaced}
      className={`border-t border-border ${replaced ? 'text-dim' : ''}`}
    >
      <td className="py-1.5 pr-3">
        <code className="num text-xs">{fact.key}</code>
      </td>
      <td className="num py-1.5 pr-3">
        {fact.value}
        {fact.unit ? ` ${fact.unit}` : ''}
      </td>
      <td className="py-1.5 pr-3">
        <FactClassBadge value={fact.class} />
      </td>
      <td className="py-1.5 pr-3 text-xs">
        {fact.evidence ? (
          <span title={`${fact.evidence.kind}, lido em ${formatDateTime(fact.evidence.fetchedAt)}`}>
            {link ? (
              <a
                href={link.href}
                target="_blank"
                rel="noopener noreferrer"
                className="underline-offset-2 hover:underline"
              >
                {link.host}
              </a>
            ) : (
              fact.evidence.kind
            )}
          </span>
        ) : (
          <span className="text-dim">sem fonte registrada</span>
        )}
      </td>
      <td className="num py-1.5 pr-3 text-right">{fact.citedBy}</td>
      <td className="py-1.5 text-right">
        {replaced ? (
          <span className="text-xs">substituído</span>
        ) : fact.verifiedBy ? (
          <span data-testid="fact-confirmed" className="inline-flex items-center gap-1 text-xs">
            <Check aria-hidden className="size-3.5 text-ok" />
            confirmado por você
            {fact.verifiedAt ? ` · ${formatDateTime(fact.verifiedAt)}` : ''}
          </span>
        ) : (
          <Button
            size="sm"
            data-testid="fact-confirm"
            aria-label={`Confirmar o fato ${fact.key}`}
            disabled={busy || stale}
            onClick={() => onConfirm(fact)}
          >
            Confirmar
          </Button>
        )}
      </td>
    </tr>
  );
}
