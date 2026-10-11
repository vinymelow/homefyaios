/**
 * `judgeExecution()` — a reavaliação no instante da EXECUÇÃO (IMPLEMENTATION.md §10.1, ADR-036 ponto 4, RECONCILIATION G-64;
 * INV-002). O executor roda `evaluate()` de novo, com os fatos de agora (os do banco e os lidos ao vivo da plataforma), e esta
 * função compara com o que valia quando a proposta foi liberada. Pura: sem I/O, sem relógio.
 *
 * Entre a decisão (ou a aprovação) e a escrita podem passar minutos ou horas, e o mundo anda: o estoque cai, o preço muda na
 * loja, o dono sobe o kill switch. A regra é a mesma da aprovação, com um acréscimo:
 *  - negada agora (kill switch, proibição, teto): não executa, sem exceção;
 *  - proposta liberada pela POLÍTICA (`allowed`): precisa continuar ALLOW. Quem liberou foi a regra, então se a regra deixou
 *    de liberar, ninguém mais a liberou;
 *  - proposta APROVADA pelo dono (`approved`): a aprovação dele é a que faltava, então vale a regra de `judgeApproval`
 *    (nenhuma condição nova pode ter passado a falhar depois de ele ver o cartão).
 */
import { judgeApproval } from './approval';
import { describeCondition } from './evaluate';
import type { Decision, FailedCondition } from './types';

/** O id de regra que acompanha uma execução recusada porque a política que liberou a proposta deixou de liberar. */
export const STALE_RELEASE_RULE = 'EXECUTION-STALE';

/** Como a proposta foi liberada: pela política (`allowed`) ou pelo dono (`approved`). */
export type ReleasedBy = 'allowed' | 'approved';

export interface ExecutionJudgement {
  /** Pode executar. */
  valid: boolean;
  /** Se não pode: as regras que impedem (o `EXECUTION-STALE` primeiro, quando a política que liberou deixou de liberar). */
  ruleIds: string[];
  /** Em português, para o dono. Vazio se pode. */
  reason: string;
  /** Condições que falham AGORA e não falhavam quando a proposta foi liberada. */
  newlyFailed: FailedCondition[];
}

export function judgeExecution(
  releasedBy: ReleasedBy,
  atRequest: Decision,
  fresh: Decision,
): ExecutionJudgement {
  if (releasedBy === 'approved') return judgeApproval(atRequest, fresh);

  if (fresh.decision === 'ALLOW') {
    return { valid: true, ruleIds: fresh.ruleIds, reason: '', newlyFailed: [] };
  }
  if (fresh.decision === 'DENY') {
    return {
      valid: false,
      ruleIds: fresh.ruleIds,
      reason: `Execução recusada: no instante da execução a política negou. ${fresh.reason}`,
      newlyFailed: [],
    };
  }
  const failed = fresh.failed ?? [];
  const detail =
    failed.length > 0
      ? `Condições que deixaram de valer: ${failed.map(describeCondition).join('; ')}.`
      : fresh.reason;
  return {
    valid: false,
    ruleIds: [STALE_RELEASE_RULE, ...fresh.ruleIds],
    reason: `Execução recusada: a política liberou esta proposta, mas no instante da execução ela passou a exigir aprovação. ${detail}`,
    newlyFailed: failed,
  };
}
