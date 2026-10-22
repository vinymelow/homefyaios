'use client';

import type { ShadowRecord } from '@homefy/contracts/ads';
import Link from 'next/link';
import { cn } from '@/lib/cn';
import {
  ANSWER_LABEL,
  E1_STATE_LABEL,
  RULE_LABEL,
  SHADOW_ACTION_LABEL,
  factEntries,
} from '@/lib/ads';
import { formatDateTime } from '@/lib/format';
import { selectIsStale, useJarvisStore } from '@/lib/store';
import { pillClass } from '../ui/badges';
import { Button } from '../ui/button';
import { useAnswerShadow } from './queries';

/**
 * Um registro de sombra (ADR-047 ponto 1): o que o E1 TERIA feito, com os números em que se apoiou. O dono diz se concorda; a resposta
 * alimenta o relatório de concordância e NADA é executado (o texto repete isso para ninguém achar que apertar "concordo" pausa o anúncio).
 */
export function ShadowCard({
  record,
  productTitle,
}: {
  record: ShadowRecord;
  productTitle?: string;
}) {
  const answer = useAnswerShadow();
  const stale = useJarvisStore(selectIsStale);
  const final = record.answer === 'agree' || record.answer === 'disagree';
  const busy = answer.isPending;

  return (
    <li
      data-testid={`shadow-${record.id}`}
      data-answer={record.answer ?? 'none'}
      className="flex flex-col gap-3 rounded-(--radius-card) border border-border bg-surface p-4 shadow-card"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <p
          className="min-w-0 flex-1 basis-60 text-sm font-semibold break-words"
          data-testid="shadow-summary"
        >
          {record.summary}
        </p>
        <span className={pillClass('warn')}>
          {E1_STATE_LABEL[record.fromState]} → {E1_STATE_LABEL[record.toState]}
        </span>
      </div>
      <p className="text-xs text-dim">
        {SHADOW_ACTION_LABEL[record.action]} · {RULE_LABEL[record.rule]} ·{' '}
        {formatDateTime(record.firedAt)}
        {record.productId && productTitle ? (
          <>
            {' · '}
            <Link className="underline" href={`/anuncios/${record.productId}`}>
              {productTitle}
            </Link>
          </>
        ) : null}
      </p>
      <dl className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
        {factEntries(record.facts).map((fact) => (
          <div key={fact.key} className="flex gap-1.5">
            <dt className="text-dim">{fact.label}</dt>
            <dd className="num font-medium">{fact.value}</dd>
          </div>
        ))}
      </dl>
      {final ? (
        <p
          data-testid="shadow-final"
          className={cn(pillClass(record.answer === 'agree' ? 'ok' : 'neutral'), 'self-start')}
        >
          Você respondeu: {ANSWER_LABEL[record.answer as 'agree' | 'disagree'].toLowerCase()}
        </p>
      ) : (
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="primary"
              data-testid="shadow-agree"
              disabled={busy || stale}
              onClick={() => answer.mutate({ id: record.id, answer: 'agree' })}
            >
              Concordo
            </Button>
            <Button
              size="sm"
              data-testid="shadow-disagree"
              disabled={busy || stale}
              onClick={() => answer.mutate({ id: record.id, answer: 'disagree' })}
            >
              Não concordo
            </Button>
            <Button
              size="sm"
              variant="ghost"
              data-testid="shadow-defer"
              disabled={busy || stale || record.answer === 'defer'}
              onClick={() => answer.mutate({ id: record.id, answer: 'defer' })}
            >
              {record.answer === 'defer' ? 'Adiado' : 'Adiar'}
            </Button>
          </div>
          <p className="text-xs text-dim">
            Só registra o que você pensa: nada é executado. Em sombra, o Alfred nunca age sozinho.
          </p>
          {answer.isError ? (
            <p role="alert" className="text-sm text-attention">
              Não consegui registrar. Tente de novo.
            </p>
          ) : null}
        </div>
      )}
    </li>
  );
}
