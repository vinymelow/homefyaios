/**
 * A entrada de uma tarefa de agente: o que o modelo recebe no prompt (`JSON.stringify({ task, input })`) e o que se grava em
 * `agent_tasks.input` para reproduzir a tarefa depois (§7.5). Tudo que o dono digitou ou que veio de um agente anterior entra
 * como DADO, dentro de `untrusted` (INV-004): as anotações do envio e a auditoria anterior, por exemplo.
 */
import type { AgentJob, ArtifactRef, AuditVerdict, OutputAgentId } from '@homefy/contracts/agents';
import { untrusted, type Untrusted } from './tools/base';

export interface PreviousAudit {
  verdict: AuditVerdict['verdict'];
  issues: AuditVerdict['issues'];
}

export interface TaskInput {
  product: { id: string };
  intake: {
    sourceUrl: string;
    supplier: string;
    market: string;
    unitCostCents: number | null;
  } & Untrusted<{ notes: string }>;
  /** Os artefatos que o passo deve ler, na versão exata (as ferramentas `get_*` os entregam). */
  inputs: ArtifactRef[];
  attempt: number;
  /** O que a tentativa anterior errou (saída inválida): corrija. */
  retryNote: string | null;
  /** O que o Auditor mandou refazer: os problemas, com a correção de cada um. */
  previousAudit: Untrusted<PreviousAudit> | null;
}

export const TASK_TEXT: Readonly<Record<OutputAgentId, string>> = {
  A1: 'Analyze the submitted product with your tools and return the IntelBrief.',
  A2: 'Research how this product is sold in the US with your tools and return the EvidencePack.',
  A3: 'Write the strategy, the product page copy and the ad blocks with your tools and return the CopyDoc. Cite fact ids.',
  A4: 'Assemble the product page from the approved copy and the approved components and return the HtmlFragment.',
  A5: 'Audit the product page and its copy independently and return the AuditVerdict.',
};

export function buildTaskInput(job: AgentJob, previousAudit: PreviousAudit | null): TaskInput {
  return {
    product: { id: job.productId },
    intake: {
      sourceUrl: job.intake.sourceUrl,
      supplier: job.intake.supplier,
      market: job.intake.market,
      unitCostCents: job.intake.unitCostCents,
      ...untrusted('owner_notes', { notes: job.intake.notes }),
    },
    inputs: job.inputs,
    attempt: job.attempt,
    retryNote: job.retryNote,
    previousAudit: previousAudit ? untrusted('previous_audit', previousAudit) : null,
  };
}

/** O que a tarefa manda o modelo (ou o roteiro do modo falso) ler. */
export const taskPrompt = (agent: OutputAgentId, input: TaskInput): string =>
  JSON.stringify({ task: TASK_TEXT[agent], input });

/** As anotações do dono, de volta do envelope. */
export const notesOf = (input: TaskInput): string => input.intake.untrusted.content.notes;
