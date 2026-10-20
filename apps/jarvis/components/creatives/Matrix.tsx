'use client';

import type { CreativeView } from '@homefy/contracts';
import { useMemo, type CSSProperties } from 'react';
import {
  buildMatrix,
  checksSummary,
  isSimulated,
  providerLabel,
  splitAngle,
} from '@/lib/creatives';
import { formatMicroUsd } from '@/lib/format';
import { AuditBadge, ChecksBadge, CreativeStatusBadge, SimulatedBadge } from './badges';

/**
 * A matriz do produto (§13.5): os conceitos nas linhas e os ganchos nas colunas. Cada célula é o vídeo, com o estado, o resultado
 * das checagens, o veredito do Auditor e o custo; tocar nela abre o vídeo por inteiro. É uma lista de conceitos em que cada um
 * tem os seus ganchos (a grade vem do CSS: uma coluna no celular, uma por gancho na tela larga), então o leitor de tela lê
 * "conceito c1, gancho 2" sem precisar de tabela.
 */
export function Matrix({
  items,
  onOpen,
}: {
  items: readonly CreativeView[];
  onOpen: (creative: CreativeView) => void;
}) {
  const matrix = useMemo(() => buildMatrix(items), [items]);
  // Com mais de um provedor (o bake-off) cada célula diz de quem é o vídeo.
  const providers = useMemo(() => new Set(items.map((item) => item.provider)), [items]);
  const many = providers.size > 1;

  if (matrix.rows.length === 0) return null;
  return (
    <ul data-testid="matrix" className="flex flex-col gap-3">
      {matrix.rows.map((row) => {
        const { name, tests } = splitAngle(row.angle);
        return (
          <li
            key={row.conceptId}
            data-testid={`concept-${row.conceptId}`}
            className="flex flex-col gap-3 rounded-(--radius-card) border border-border bg-surface shadow-card p-3 md:p-4"
          >
            <div className="flex flex-col gap-0.5">
              <h3 className="text-sm font-medium">
                <span className="num text-dim">{row.conceptId}</span> · {name}
              </h3>
              <p className="text-xs text-dim">
                {tests ? `Testa: ${tests}. ` : ''}
                {row.persona} · {row.setting} · {row.format}
              </p>
            </div>
            <div
              className="grid grid-cols-1 gap-2 md:grid-cols-(--hooks)"
              style={
                { '--hooks': `repeat(${matrix.hooks.length}, minmax(0, 1fr))` } as CSSProperties
              }
              data-cols={matrix.hooks.length}
            >
              {matrix.hooks.map((hook) => {
                const cell = row.cells[hook] ?? [];
                return (
                  <div
                    key={hook}
                    data-testid={`cell-${row.conceptId}-${hook}`}
                    className="flex min-w-0 flex-col gap-2"
                  >
                    {cell.length === 0 ? (
                      <p className="rounded-(--radius-control) border border-dashed border-border p-2 text-xs text-dim">
                        Gancho {hook.replace(/\D/g, '')}: sem vídeo
                      </p>
                    ) : (
                      cell.map((creative) => (
                        <VideoCell
                          key={creative.id}
                          creative={creative}
                          label={
                            many
                              ? `${providerLabel(creative.provider)} · v${creative.variant}`
                              : null
                          }
                          onOpen={onOpen}
                        />
                      ))
                    )}
                  </div>
                );
              })}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

function VideoCell({
  creative,
  label,
  onOpen,
}: {
  creative: CreativeView;
  label: string | null;
  onOpen: (creative: CreativeView) => void;
}) {
  const checks = checksSummary(creative.checks);
  return (
    <button
      type="button"
      data-testid={`video-${creative.id}`}
      data-status={creative.status}
      onClick={() => onOpen(creative)}
      className="flex min-h-24 w-full flex-col items-start gap-1.5 rounded-(--radius-control) border border-border bg-bg p-2.5 text-left text-xs hover:bg-surface-2 pointer-coarse:min-h-11"
    >
      <span className="flex w-full flex-wrap items-center gap-1.5">
        <span className="num text-dim">
          Gancho {creative.hookId.replace(/\D/g, '')}
          {label ? ` · ${label}` : ''}
        </span>
        <CreativeStatusBadge status={creative.status} short />
        {isSimulated(creative) ? <SimulatedBadge /> : null}
      </span>
      <span className="line-clamp-2 text-sm">“{creative.hookLine}”</span>
      <span className="flex w-full flex-wrap items-center gap-1.5">
        {checks.total > 0 ? <ChecksBadge checks={creative.checks} /> : null}
        <AuditBadge verdict={creative.auditVerdict} issueCount={creative.auditIssueCount} />
        <span className="num text-dim">
          {creative.costUsdMicros !== null
            ? formatMicroUsd(creative.costUsdMicros)
            : `~${formatMicroUsd(creative.estimateUsdMicros)}`}
        </span>
      </span>
    </button>
  );
}
