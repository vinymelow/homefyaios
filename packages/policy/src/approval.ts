/**
 * `judgeApproval()` — a reavaliação no instante da aprovação (IMPLEMENTATION.md §9.4, RECONCILIATION G-47).
 *
 * "No momento da aprovação, a política roda de novo com fatos frescos. Se o estoque caiu ou o teto de gasto foi atingido desde
 * o pedido, a aprovação é anulada e você recebe o motivo. Isso evita executar uma decisão tomada sobre números velhos."
 *
 * Quem roda `evaluate()` de novo é o adaptador (ele busca os fatos de agora). Esta função só compara as duas decisões, a do
 * pedido (o que o dono viu no cartão) e a de agora, e diz se a aprovação dele ainda vale. Pura: sem I/O, sem relógio.
 *
 *  - negada agora (kill switch, proibição, teto): a aprovação não vale, sem exceção;
 *  - liberada agora (ALLOW): vale;
 *  - ainda exige aprovação (REQUIRE_APPROVAL): a aprovação do dono É a aprovação que faltava, então vale, desde que nenhuma
 *    condição tenha passado a falhar DEPOIS de ele ver o cartão. Condição que já falhava quando ele viu foi aceita por ele
 *    (é para isso que o cartão a mostra); condição nova é número velho que ele não viu.
 */
import { describeCondition } from './evaluate';
import type { Decision, FailedCondition } from './types';

/** O id de regra que acompanha uma aprovação anulada porque os fatos pioraram depois de o dono ver o cartão. */
export const STALE_APPROVAL_RULE = 'APPROVAL-STALE';

export interface ApprovalJudgement {
  /** A aprovação do dono ainda vale. */
  valid: boolean;
  /** Se não vale: as regras que anularam (o `APPROVAL-STALE` primeiro, quando o motivo é "os fatos pioraram"). */
  ruleIds: string[];
  /** Em português, para o dono. Vazio se vale. */
  reason: string;
  /** Condições que falham AGORA e não falhavam quando o cartão foi emitido. */
  newlyFailed: FailedCondition[];
}

const sameCondition = (a: FailedCondition, b: FailedCondition): boolean =>
  a.fact === b.fact && a.op === b.op;

export function judgeApproval(atRequest: Decision, fresh: Decision): ApprovalJudgement {
  if (fresh.decision === 'DENY') {
    return {
      valid: false,
      ruleIds: fresh.ruleIds,
      reason: `Aprovação anulada: no momento da aprovação a política negou. ${fresh.reason}`,
      newlyFailed: [],
    };
  }
  const seen = atRequest.failed ?? [];
  const newlyFailed = (fresh.failed ?? []).filter((c) => !seen.some((s) => sameCondition(s, c)));
  if (newlyFailed.length > 0) {
    const many = newlyFailed.length > 1;
    return {
      valid: false,
      ruleIds: [STALE_APPROVAL_RULE, ...fresh.ruleIds],
      reason: `Aprovação anulada: desde o pedido, ${many ? `${newlyFailed.length} condições deixaram` : 'uma condição deixou'} de valer: ${newlyFailed.map(describeCondition).join('; ')}.`,
      newlyFailed,
    };
  }
  return { valid: true, ruleIds: fresh.ruleIds, reason: '', newlyFailed: [] };
}
