/**
 * A precedência dos portões (M5a, ADR-044 §3; D-07; INV-011). Uma função PURA, testada: dado o brief do A1, diz o que governa o
 * destino do produto, NESTA ordem, e a nota alta nunca pula a trava:
 *
 *   1. conformidade `red`  — uma trava de conformidade (ex.: vigilância, marca de terceiro) para o produto de vez;
 *   2. `NEEDS_DATA`        — falta um dado (o custo que só o dono dá, ou algo que a fonte não trouxe): espera, não avança;
 *   3. nota/decisão        — só então a decisão do A1 (`TEST` avança à porta 1; o resto é terminal ou espera).
 *
 * "Avançar" aqui é chegar à porta seguinte (a porta 1, a seleção do dono). Um produto em `NEEDS_DATA` ou com trava `red` nunca
 * chega lá, por mais alta que seja a nota (INV-011: o padrão seguro é parar). A tela Descoberta e o cartão usam este veredito.
 */
import type { IntelBrief } from './intel-brief';

export const GATE_OUTCOMES = [
  'blocked_compliance',
  'needs_data',
  'rejected',
  'kit_only',
  'ask_owner',
  'proceed',
] as const;
export type GateOutcome = (typeof GATE_OUTCOMES)[number];

export interface GateVerdict {
  outcome: GateOutcome;
  /** `true` só quando o produto pode chegar à porta seguinte (a porta 1, a seleção do dono). */
  advances: boolean;
  /** Por que, em uma linha curta e em português do Brasil (G-153), para o cartão e o briefing. */
  reason: string;
}

/** O que o A1 precisa trazer para o veredito de precedência: a decisão, as travas de conformidade e o que falta. */
export type GateInput = Pick<IntelBrief, 'decision' | 'compliance_flags' | 'missing_data'>;

export function gatePrecedence(brief: GateInput): GateVerdict {
  // 1. Conformidade `red` vence tudo.
  const red = brief.compliance_flags.filter((flag) => flag.severity === 'red');
  if (red.length > 0) {
    return {
      outcome: 'blocked_compliance',
      advances: false,
      reason: `Trava de conformidade: ${red.map((f) => f.flag).join(', ')}.`,
    };
  }

  // 2. Falta de dado vem antes da nota. `owner_decision_required` força `NEEDS_DATA` (o validador já garante; aqui é a trava).
  const ownerNeeds = brief.missing_data.some((m) => m.who === 'owner_decision_required');
  if (brief.decision === 'NEEDS_DATA' || ownerNeeds) {
    const fields = brief.missing_data.map((m) => m.field);
    const detail = fields.length > 0 ? fields.join(', ') : 'um dado';
    return {
      outcome: 'needs_data',
      advances: false,
      reason: ownerNeeds ? `Falta você: ${detail}.` : `Falta dado: ${detail}.`,
    };
  }

  // 3. A nota/decisão. Só `TEST` avança.
  switch (brief.decision) {
    case 'TEST':
      return {
        outcome: 'proceed',
        advances: true,
        reason: 'Aprovado para a porta 1 (sua seleção).',
      };
    case 'KIT_ONLY':
      return {
        outcome: 'kit_only',
        advances: false,
        reason: 'Só em kit: não entra em teste de anúncio sozinho.',
      };
    case 'ASK_OWNER':
      return { outcome: 'ask_owner', advances: false, reason: 'Decisão sua: vale testar?' };
    case 'REJECT':
      return { outcome: 'rejected', advances: false, reason: 'Recusado pela nota.' };
  }
  // `NEEDS_DATA` já foi tratado acima (o tipo da decisão aqui já o exclui); nunca chega.
}
