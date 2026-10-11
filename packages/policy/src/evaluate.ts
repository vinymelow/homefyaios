/**
 * `evaluate()` — a função pura que diz se uma proposta pode acontecer (IMPLEMENTATION.md §9.1 e §9.3). Recebe a proposta, um
 * retrato dos fatos do instante e as regras; devolve ALLOW, REQUIRE_APPROVAL ou DENY com os ids das regras que decidiram e os
 * números exatos usados. Não faz I/O, não lê relógio, não sorteia: o mesmo retrato dá sempre a mesma decisão, e é por isso que
 * se testa cada ramificação.
 *
 * Ordem (a primeira que decide encerra):
 *  1. kill switch: 3 nega tudo; 2 nega anúncio (menos pausar); 1 nega escalada;
 *  2. proibições absolutas;
 *  3. tetos (`limits`): estourou, nega; sem teto definido, o que gasta é negado (P-08);
 *  4. nível de autonomia abaixo do que a regra pede: exige aprovação;
 *  5. condições da regra: todas verdadeiras liberam, qualquer falsa exige aprovação;
 *  6. nenhuma regra casou: exige aprovação. Uma ação nunca é liberada por omissão.
 */
import { compare, isLimitRef, matches } from './match';
import type {
  Condition,
  Decision,
  FactSnapshot,
  FactValue,
  FailedCondition,
  Operator,
  PolicyConfig,
  PolicyProposal,
} from './types';

const AD_PREFIX = 'ads.';
/** Única ação de anúncio que continua valendo com o kill switch no nível 2: reduzir a exposição. */
const PAUSE_ACTION = 'ads.pause';

export function evaluate(p: PolicyProposal, f: FactSnapshot, cfg: PolicyConfig): Decision {
  const used: Record<string, FactValue> = {
    'killswitch.level': f.killswitch.level,
    'proposal.action_type': p.actionType,
    'proposal.risk': p.risk,
    'proposal.money_at_risk_cents': p.moneyAtRiskCents,
  };
  const deny = (id: string, reason: string, extra: Partial<Decision> = {}): Decision => ({
    decision: 'DENY',
    ruleIds: [id],
    reason,
    facts: used,
    ...extra,
  });

  // 1. Kill switch
  const level = f.killswitch.level;
  if (level >= 3)
    return deny('KILL-3', 'O kill switch está no nível 3 (congelado): nada acontece.');
  const isAd = p.actionType.startsWith(AD_PREFIX);
  if (level === 2 && isAd && p.actionType !== PAUSE_ACTION) {
    return deny('KILL-2', 'O kill switch está no nível 2: anúncios só podem ser pausados.');
  }
  if (level === 1 && isEscalation(p, f, cfg)) {
    return deny(
      'KILL-1',
      'O kill switch está no nível 1: sem escalada (aumento de verba, ativação, novos conjuntos).',
    );
  }

  // 2. Proibições absolutas
  const hard = cfg.denyRules.find((r) => matches(r.action, p.actionType));
  if (hard) return deny(hard.id, hard.reason);

  // 3. Tetos
  for (const limit of cfg.limits) {
    if (!limit.appliesTo.some((pattern) => matches(pattern, p.actionType))) continue;
    const cap = f.limits[limit.key];
    if (cap === undefined) {
      if (limit.whenUndefined === 'deny') {
        return deny(
          limit.id,
          `O teto ${limit.key} ainda não foi definido: sem teto, uma ação que gasta é negada.`,
          { limitBreached: limit.key },
        );
      }
      continue;
    }
    const observed = f.facts[limit.observed];
    if (typeof observed !== 'number') {
      // Sem o número observado não dá para provar que o teto vale: não libera (INV-011).
      return deny(
        limit.id,
        `Sem o dado ${limit.observed} não dá para conferir o teto ${limit.key}.`,
        {
          limitBreached: limit.key,
        },
      );
    }
    used[`limit:${limit.key}`] = cap;
    used[limit.observed] = observed;
    if (observed > cap) {
      return deny(limit.id, `O teto ${limit.key} (${cap}) seria ultrapassado (${observed}).`, {
        limitBreached: limit.key,
      });
    }
  }

  // 4. Regra e nível de autonomia
  const rule = cfg.rules.find((r) => matches(r.action, p.actionType));
  if (!rule) {
    return {
      decision: 'REQUIRE_APPROVAL',
      ruleIds: ['DEFAULT'],
      reason: 'Nenhuma regra cobre esta ação: ela precisa da sua aprovação.',
      facts: used,
    };
  }
  const autonomy = f.autonomy[p.actionType] ?? 0;
  used['autonomy.level'] = autonomy;

  // 5. Condições. Avaliadas SEMPRE, também quando o nível já exige aprovação: o cartão do dono precisa mostrar o que
  // valia e o que não valia (§13.3), e a reavaliação na aprovação (`judgeApproval`) compara essas listas.
  const failed = rule.allowIf.flatMap((c) => failure(c, f, used));
  if (autonomy < rule.minLevelForAuto) {
    const level = `Esta ação está no nível ${autonomy} de autonomia e só é liberada sozinha a partir do nível ${rule.minLevelForAuto}.`;
    return {
      decision: 'REQUIRE_APPROVAL',
      ruleIds: [rule.id],
      reason: failed.length === 0 ? level : `${level} ${summarize(rule.id, failed)}`,
      facts: used,
      ...(failed.length > 0 ? { failed } : {}),
      approval: rule.approval,
    };
  }

  if (failed.length === 0) {
    return {
      decision: 'ALLOW',
      ruleIds: [rule.id],
      reason: `Liberada pela regra ${rule.id}.`,
      facts: used,
    };
  }
  return {
    decision: 'REQUIRE_APPROVAL',
    ruleIds: [rule.id],
    reason: summarize(rule.id, failed),
    facts: used,
    failed,
    approval: rule.approval,
  };
}

/** "Uma condição da regra X não vale: ..." / "N condições da regra X não valem: ...". */
function summarize(ruleId: string, failed: readonly FailedCondition[]): string {
  const many = failed.length > 1;
  return `${many ? `${failed.length} condições` : 'Uma condição'} da regra ${ruleId} não ${many ? 'valem' : 'vale'}: ${failed.map(describeCondition).join('; ')}.`;
}

function isEscalation(p: PolicyProposal, f: FactSnapshot, cfg: PolicyConfig): boolean {
  if (cfg.escalationActions.some((pattern) => matches(pattern, p.actionType))) return true;
  // Mudar a verba só escala se a mudança for para cima. Sem o dado, trata-se como escalada (padrão seguro).
  if (p.actionType === 'ads.budget_change') {
    const delta = f.facts['proposal.delta_pct'];
    return typeof delta !== 'number' || delta > 0;
  }
  return false;
}

/** Devolve `[]` se a condição vale, ou a condição que falhou com o esperado e o observado. */
function failure(
  c: Condition,
  f: FactSnapshot,
  used: Record<string, FactValue>,
): FailedCondition[] {
  const observed = f.facts[c.fact];
  const expected = isLimitRef(c.value) ? f.limits[c.value.limit] : c.value;
  if (observed !== undefined) used[c.fact] = observed;
  if (isLimitRef(c.value) && expected !== undefined)
    used[`limit:${c.value.limit}`] = expected as number;
  const holds =
    observed !== undefined && expected !== undefined && compare(c.op, observed, expected);
  return holds ? [] : [{ fact: c.fact, op: c.op, expected, observed }];
}

const SYMBOL: Record<Operator, string> = {
  eq: '=',
  neq: '≠',
  lt: '<',
  lte: '≤',
  gt: '>',
  gte: '≥',
  in: 'em',
};

/** Uma condição que falhou, em português: `audit.verdict = PASS (observado: REWORK)`. */
export function describeCondition(c: FailedCondition): string {
  const observed = c.observed === undefined ? 'sem dado' : String(c.observed);
  const expected =
    c.expected === undefined
      ? 'sem valor'
      : Array.isArray(c.expected)
        ? `[${c.expected.join(', ')}]`
        : String(c.expected);
  return `${c.fact} ${SYMBOL[c.op]} ${expected} (observado: ${observed})`;
}
