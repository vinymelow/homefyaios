import type { PolicyDecisionView } from '@homefy/contracts';
import { CircleCheck, CircleX, Hand } from 'lucide-react';
import { describeCondition, factLabel, formatFactValue } from '@/lib/decisions';
import { formatDateTime } from '@/lib/format';

const DECISION = {
  ALLOW: { label: 'Liberada pela política', icon: CircleCheck, className: 'text-ok' },
  REQUIRE_APPROVAL: { label: 'Pede a sua aprovação', icon: Hand, className: 'text-working' },
  DENY: { label: 'Negada pela política', icon: CircleX, className: 'text-attention' },
} as const;

const MOMENT = {
  request: 'Quando a proposta chegou',
  approval: 'Na hora em que você aprovou (a política rodou de novo, com os números de agora)',
} as const;

/**
 * O resultado da política (§9.4 e §13.3): o que ela decidiu, por quê, quais condições NÃO valeram (o que a regra pedia e o que
 * ela viu) e os números exatos que usou. Cada avaliação é imutável no banco; a segunda aparece quando você aprovou e a política
 * conferiu tudo de novo antes de deixar a proposta andar.
 */
export function PolicyPanel({ decisions }: { decisions: readonly PolicyDecisionView[] }) {
  return (
    <section aria-labelledby="politica" className="flex flex-col gap-3">
      <h2 id="politica" className="text-base font-medium">
        Resultado da política
      </h2>
      {decisions.length === 0 ? (
        <p className="text-sm text-dim">A política ainda não avaliou esta proposta.</p>
      ) : (
        decisions.map((decision) => <Evaluation key={decision.id} decision={decision} />)
      )}
    </section>
  );
}

function Evaluation({ decision }: { decision: PolicyDecisionView }) {
  const { label, icon: Icon, className } = DECISION[decision.decision];
  const facts = Object.entries(decision.facts);
  return (
    <div
      data-testid="policy-decision"
      data-moment={decision.moment}
      data-decision={decision.decision}
      className="flex flex-col gap-2 rounded-(--radius-card) border border-border bg-surface shadow-card p-4"
    >
      <p className="text-xs text-dim">
        {MOMENT[decision.moment]} ·{' '}
        <time dateTime={decision.evaluatedAt} className="num">
          {formatDateTime(decision.evaluatedAt)}
        </time>
      </p>
      <p className="flex items-center gap-2 font-medium">
        <Icon aria-hidden className={`size-4 ${className}`} />
        {label}
      </p>
      <p className="text-sm">{decision.reason}</p>
      <p className="flex flex-wrap items-center gap-1.5 text-xs text-dim">
        Regras:
        {decision.ruleIds.map((id) => (
          <code
            key={id}
            data-testid="rule-id"
            className="num rounded-(--radius-control) border border-border bg-surface-2 px-1.5 py-0.5"
          >
            {id}
          </code>
        ))}
      </p>

      {decision.failed.length > 0 ? (
        <div className="flex flex-col gap-1">
          <p className="text-sm font-medium">O que não valeu</p>
          <ul data-testid="failed-conditions" className="flex flex-col gap-1.5 text-sm">
            {decision.failed.map((condition) => {
              const text = describeCondition(condition);
              return (
                <li key={`${condition.fact}:${condition.op}`} data-fact={condition.fact}>
                  <strong className="font-medium">{text.label}</strong>
                  <span className="text-dim"> {text.expected}; a política viu </span>
                  <strong className="font-medium">{text.observed}</strong>.
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}

      {facts.length > 0 ? (
        <div className="flex flex-col gap-1">
          <p className="text-sm font-medium">Fatos que a política usou</p>
          <dl
            data-testid="policy-facts"
            className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 text-sm"
          >
            {facts.map(([key, value]) => (
              <div key={key} data-fact={key} className="col-span-2 grid grid-cols-subgrid">
                <dt className="text-dim" title={key}>
                  {factLabel(key)}
                </dt>
                <dd className="num text-right">{formatFactValue(key, value)}</dd>
              </div>
            ))}
          </dl>
        </div>
      ) : null}
    </div>
  );
}
