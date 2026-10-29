'use client';

import type { ApprovalCard, DepartmentView } from '@homefy/contracts';
import { ArrowUpRight } from 'lucide-react';
import Link from 'next/link';
import type { Department } from '@/lib/departments';
import { actionLabel, formatRisk, isApprovalOnly } from '@/lib/decisions';
import { formatCents } from '@/lib/format';
import { RiskBadge } from '../ui/badges';
import { Countdown } from '../decisions/Countdown';
import { CardActions } from './CardActions';

/** Um cartão com escolha (concorrentes, imagens) ou com resposta própria ("Aprender isto?") se responde na tela do cartão. */
const needsFullCard = (card: ApprovalCard): boolean =>
  card.summary.kind === 'competitor_set' ||
  card.summary.kind === 'asset_set' ||
  card.summary.kind === 'agent_revision';

/**
 * Um bloco do System Control (M12; ADR-054 ponto 1): o departamento, 3 a 4 números com comparação (já formatados pela Alfred; `null` é
 * "sem dados", INV-011) e os cartões que esperam o dono, cada um com Aprovar, Rejeitar e Adiar. O botão "Abrir" leva à vista de hoje.
 */
export function DepartmentPanel({
  department,
  view,
  disabled,
}: {
  department: Department;
  view: DepartmentView;
  disabled: boolean;
}) {
  const Icon = department.icon;
  const headingId = `sc-${department.id}`;
  return (
    <section
      aria-labelledby={headingId}
      data-testid="sc-department"
      data-department={department.id}
      className="flex flex-col gap-3 rounded-(--radius-card) border border-border bg-surface shadow-card p-4"
    >
      <header className="flex items-start gap-3">
        <span
          aria-hidden
          className="grid size-9 shrink-0 place-items-center rounded-[10px] bg-accent-bg text-accent"
        >
          <Icon className="size-[18px]" strokeWidth={1.7} />
        </span>
        <div className="min-w-0 flex-1">
          <h2 id={headingId} className="text-base font-bold tracking-[-0.02em]">
            {view.name}
          </h2>
          <p className="text-[12.5px] text-dim">{view.short}</p>
        </div>
        <Link
          href={department.href}
          data-testid="sc-open-view"
          className="inline-flex min-h-9 items-center gap-1 rounded-full bg-surface-2 px-3 text-[13px] font-semibold text-text ring-1 ring-border hover:bg-border pointer-coarse:min-h-11"
        >
          {department.view}
          <ArrowUpRight aria-hidden className="size-3.5" />
        </Link>
      </header>

      <dl data-testid="sc-numbers" className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {view.numbers.map((n) => (
          <div
            key={n.key}
            data-testid="sc-number"
            data-key={n.key}
            data-empty={n.value === null ? 'true' : undefined}
            className="rounded-(--radius-control) bg-surface-2 px-3 py-2"
          >
            <dt className="text-[12px] text-dim">{n.label}</dt>
            <dd className="num text-base font-semibold">{n.value ?? 'sem dados'}</dd>
            {n.compare ? (
              <dd className="num text-[11.5px] text-dim">
                {n.compare.delta} <span className="sr-only">{n.compare.label}</span>
                <span aria-hidden>· {n.compare.label}</span>
              </dd>
            ) : null}
          </div>
        ))}
      </dl>

      {view.cards.length === 0 ? (
        <p data-testid="sc-no-cards" className="text-sm text-dim">
          Nenhum cartão esperando você.
        </p>
      ) : (
        <ul aria-label={`Cartões de ${view.name}`} className="flex flex-col gap-2">
          {view.cards.map((card) => (
            <li
              key={card.approvalId}
              data-testid="sc-card"
              data-code={card.shortCode}
              className="flex flex-col gap-2 rounded-(--radius-control) border border-border p-3"
            >
              <div className="flex flex-wrap items-baseline gap-x-2 text-sm">
                <Link
                  href={`/decisions/${card.shortCode}`}
                  className="mono text-dim underline-offset-2 hover:underline"
                >
                  #{card.shortCode}
                </Link>
                <span className="font-semibold">{actionLabel(card.actionType)}</span>
                <span className="text-dim">{card.product?.title ?? 'Sem produto'}</span>
              </div>
              {card.summary.kind === 'outcome' ? (
                <p data-testid="sc-outcome" className="text-sm">
                  {card.summary.message}
                </p>
              ) : null}
              {card.summary.kind === 'retention_reply' ? (
                <p data-testid="sc-reply" className="text-sm text-dim">
                  Dúvida: {card.summary.question.slice(0, 120)} · Aprovar envia (modo falso).
                </p>
              ) : null}
              {card.summary.kind === 'test_cutoff' ? (
                <p data-testid="sc-test-cutoff" className="text-sm text-dim">
                  Gasto {formatCents(card.summary.spendCents)} · {card.summary.purchases} compras ·
                  CPA{' '}
                  {card.summary.cpaCents === null
                    ? 'sem compras'
                    : formatCents(card.summary.cpaCents)}{' '}
                  · {card.summary.daysInTest} dias em teste. Defina o corte em Ajustes.
                </p>
              ) : null}
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                <RiskBadge risk={card.risk} />
                {card.moneyAtRiskCents > 0 || !isApprovalOnly(card.actionType) ? (
                  <span className="num text-dim">em risco {formatRisk(card)}</span>
                ) : null}
                <Countdown expiresAt={card.expiresAt} />
              </div>
              {needsFullCard(card) ? (
                <Link
                  href={`/decisions/${card.shortCode}`}
                  data-testid="sc-open-card"
                  className="w-fit text-sm underline-offset-2 hover:underline pointer-coarse:min-h-11 pointer-coarse:inline-flex pointer-coarse:items-center"
                >
                  Abrir o cartão para escolher e responder
                </Link>
              ) : (
                <CardActions card={card} disabled={disabled} />
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
