import type { ApprovalCard } from '@homefy/contracts';
import Link from 'next/link';
import { AUDIT_VERDICT_LABEL, HOOK_TYPE_LABEL, PRODUCTION_MODE_LABEL } from '@/lib/decisions';
import { providerLabel } from '@/lib/creatives';
import { formatCents, formatMicroUsd } from '@/lib/format';
import { labelOf } from '@/lib/lookup';

type RoundSummaryData = Extract<ApprovalCard['summary'], { kind: 'creative_round' }>;

/** `95` → `1 min 35 s`; `45` → `45 s`. */
function spoken(seconds: number): string {
  if (seconds < 60) return `${seconds} s`;
  const rest = seconds % 60;
  return `${Math.floor(seconds / 60)} min${rest > 0 ? ` ${rest} s` : ''}`;
}

/**
 * O que o dono lê para aprovar a rodada ANTES de qualquer vídeo (§13.3, ADR-043): os conceitos com as cinco dimensões, os três ganchos
 * de cada um, quantos vídeos e quanto custam no pior caso, os três tetos e quanto resta hoje, e o veredicto do Auditor. O texto do
 * brief é o que o A6 escreveu: entra como TEXTO, nunca como instrução nem como marcação (INV-004).
 */
export function RoundSummary({
  summary,
  productId,
}: {
  summary: RoundSummaryData;
  productId: string | null;
}) {
  const { caps } = summary;
  const dailyLeft =
    caps.dailyCents === null ? null : Math.max(0, caps.dailyCents - caps.spentTodayCents);
  return (
    <div className="flex flex-col gap-3" data-testid="round-summary">
      <ul data-testid="decision-summary" className="flex flex-col gap-1 text-sm">
        <li>
          <span className="text-dim">Vídeos: </span>
          <span className="num">{summary.videos}</span>
          {summary.concepts !== null ? (
            <span className="text-dim"> ({summary.concepts.length} conceitos, 3 ganchos cada)</span>
          ) : null}
          <span className="text-dim"> · </span>
          <span className="num">{spoken(summary.totalSeconds)}</span>
          <span className="text-dim">
            {' '}
            de vídeo · {summary.providers.map(providerLabel).join(' e ')}
          </span>
        </li>
        <li data-testid="round-worst-case">
          <span className="text-dim">Custo no pior caso: </span>
          <span className="num">{formatCents(summary.worstCaseCents)}</span>
          <span className="text-dim">
            {' '}
            (todos os vídeos saem e custam a estimativa do provedor)
          </span>
        </li>
        <li data-testid="round-caps">
          <span className="text-dim">Seus tetos: </span>
          {caps.perVideoCents === null ||
          caps.dailyCents === null ||
          caps.perProductMicros === null ? (
            <span>
              faltam tetos: sem os três nenhum vídeo é gerado (defina no painel de tetos, em
              Criativos)
            </span>
          ) : (
            <>
              <span className="num">{formatCents(caps.perVideoCents)}</span> por vídeo ·{' '}
              <span className="num">{formatCents(caps.dailyCents)}</span> por dia (hoje já foram{' '}
              <span className="num">{formatCents(caps.spentTodayCents)}</span>, restam{' '}
              <span className="num">{formatCents(dailyLeft ?? 0)}</span>) ·{' '}
              <span className="num">{formatMicroUsd(caps.perProductMicros)}</span> por produto
            </>
          )}
        </li>
        <li>
          <span className="text-dim">Auditor: </span>
          {AUDIT_VERDICT_LABEL[summary.verdict]}
          {summary.verdict === 'NONE' ? null : (
            <span className="num">
              {' '}
              · {summary.issueCount} {summary.issueCount === 1 ? 'problema' : 'problemas'}
            </span>
          )}
        </li>
      </ul>

      {summary.concepts === null ? (
        <p role="alert" data-testid="round-unreadable" className="text-sm text-attention">
          Não foi possível ler o briefing desta rodada: não aprove sem ler os roteiros. Você pode
          rejeitar ou adiar.
        </p>
      ) : (
        <ol aria-label="Conceitos da rodada" className="flex flex-col gap-3">
          {summary.concepts.map((concept) => (
            <li
              key={concept.id}
              data-testid="round-concept"
              className="rounded-(--radius-control) border border-border bg-surface-2 p-3"
            >
              <h3 className="text-sm font-semibold break-words">
                <span className="num text-dim">{concept.id}</span> · {concept.angle}
              </h3>
              <dl className="mt-1.5 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-sm">
                <dt className="text-dim">Formato</dt>
                <dd className="break-words">{concept.format}</dd>
                <dt className="text-dim">Quem fala</dt>
                <dd className="break-words">{concept.persona}</dd>
                <dt className="text-dim">Cenário</dt>
                <dd className="break-words">{concept.setting}</dd>
                <dt className="text-dim">Prova</dt>
                <dd className="break-words">{concept.proofType}</dd>
                <dt className="text-dim">Vídeo</dt>
                <dd>
                  {labelOf(PRODUCTION_MODE_LABEL, concept.productionMode)} ·{' '}
                  <span className="num">{spoken(concept.lengthSeconds)}</span>
                  {concept.type === 'iteration' ? ' · melhora um conceito que já existe' : ''}
                </dd>
              </dl>
              <p className="mt-2 text-xs font-medium text-dim">
                Os três ganchos (os primeiros segundos)
              </p>
              <ul className="mt-0.5 flex flex-col gap-0.5 text-sm">
                {concept.hooks.map((hook) => (
                  <li key={hook.id} data-testid="round-hook" className="break-words">
                    <span className="text-dim">
                      {hook.id} · {labelOf(HOOK_TYPE_LABEL, hook.type)}:{' '}
                    </span>
                    {hook.line !== '' ? `“${hook.line}”` : hook.visual}
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ol>
      )}

      {productId ? (
        <Link
          href={`/pipeline/${productId}?aba=artefatos`}
          data-testid="round-brief-link"
          className="inline-flex w-fit items-center text-sm underline-offset-2 hover:underline pointer-coarse:min-h-11"
        >
          Ler o briefing inteiro, com os cinco momentos de cada roteiro (aba Artefatos)
        </Link>
      ) : null}
    </div>
  );
}
