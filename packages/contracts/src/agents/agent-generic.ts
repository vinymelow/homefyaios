/**
 * Os contratos genéricos de um agente criado pela tela (M11; ADR-049 §7; IMPLEMENTATION.md §8.8; ROADMAP T-1101). Um agente novo não ganha contrato
 * próprio (contrato novo é código, com teste, INV-005): devolve um destes dois.
 *
 *   - `AgentNote`: análise e recomendação. Não vira ação; o dono lê.
 *   - `AgentProposal`: uma proposta que passa pela política e vira cartão. Não traz alvo nem payload de executor: um agente criado pela tela não
 *     executa nada (INV-001), então o que ele propõe é uma decisão do dono, nunca uma escrita.
 *
 * Dinheiro em centavos inteiros (INV-010). As chaves seguem o padrão dos contratos de agente (snake_case; tudo obrigatório).
 */
import { z } from 'zod';
import { NonNegativeCents, Risk } from '../primitives';

const strict = z.strictObject;
const Line = z.string().min(1).max(600);

/** Exatamente três linhas em português para o dono: o que é, por quê e o que fazer (o mesmo formato do `owner_note` do A8 e do A9). */
const OwnerNote = z.array(Line).length(3);

export const AgentNote = strict({
  title: z.string().min(1).max(160),
  findings: z
    .array(
      strict({
        statement: Line,
        /** De onde veio (a ferramenta e o registro lidos); vazio = inferência do agente, e a tela diz isso. */
        evidence: z.array(z.string().min(1).max(300)).max(10),
      }),
    )
    .min(1)
    .max(20),
  recommendation: Line.nullable(),
  /** O que o agente não conseguiu ver: a tela mostra, em vez de esconder (INV-011). */
  data_gaps: z.array(Line).max(20),
  owner_note: OwnerNote,
});
export type AgentNote = z.infer<typeof AgentNote>;

export const AgentProposal = strict({
  title: z.string().min(1).max(160),
  /** O que o dono decidiria, em uma frase. */
  proposal: Line,
  rationale: z.string().min(1).max(1_200),
  risk: Risk,
  /** Quanto dinheiro a decisão põe em jogo, em centavos de USD; 0 se nenhum. */
  money_at_risk_cents: NonNegativeCents,
  evidence: z.array(z.string().min(1).max(300)).max(10),
  assumptions: z.array(Line).max(10),
  owner_note: OwnerNote,
});
export type AgentProposal = z.infer<typeof AgentProposal>;
