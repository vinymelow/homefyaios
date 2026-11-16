/**
 * Contratos de saída dos agentes (IMPLEMENTATION.md §8.3). Fora do índice principal de propósito: o Jarvis importa
 * `@homefy/contracts` e cada schema a mais entra no JavaScript da primeira carga (INV-023); os agentes só existem na Alfred.
 * Uso: `import { IntelBrief } from '@homefy/contracts/agents'`.
 */
import type { z } from 'zod';
import type { AgentId } from '../primitives';
import type { ArtifactKind } from './common';
import { AdTestPlan } from './ad-test-plan';
import { AuditVerdict } from './audit-verdict';
import { CopyDoc } from './copy-doc';
import { CreativeBrief } from './creative-brief';
import { EvidencePack } from './evidence-pack';
import { HtmlFragment } from './html-fragment';
import { InstructorOutput } from './instructor';
import { InsightReport } from './insight-report';
import { IntelBrief, PRODUCT_DECISIONS } from './intel-brief';
import { ResearchReport } from './research';
import { RetentionDraft } from './retention-draft';

export * from './ad-test-plan';
export * from './agent-generic';
export * from './agent-revision';
export * from './audit-verdict';
export * from './common';
export * from './copy-doc';
export * from './creative-brief';
export * from './design-brief';
export * from './evidence-pack';
export * from './gates';
export * from './html-fragment';
export * from './insight-report';
export * from './instructor';
export * from './intel-brief';
export * from './jobs';
export * from './research';
export * from './retention-draft';
export * from './retention-reply';
export * from './visual-blueprint';

/** Os rótulos de saída do A3: a copy sai pronta (`OK`) ou faltam fatos para escrever sem inventar (`THIN_FACTS`). */
export const COPY_STATUSES = ['OK', 'THIN_FACTS'] as const;

/**
 * O que cada agente devolve (A1 a A5 no M2, A6 no M5, A7 no M6, A8 e A9 no M7, A10 no M11, A11 no M14), e em que tipo de artefato isso é guardado (`null`: o veredicto não vira artefato).
 *
 * `labels` e `labelField` dizem qual campo da saída nomeia o DESFECHO do passo, e é por ele que o playbook ramifica
 * (`branches`): a decisão do A1, o status do A3 e o veredicto do A5. O A2 e o A4 não ramificam (`labels` vazio): sempre seguem
 * em frente. Um playbook que usa um agente com rótulos é obrigado a dizer o que fazer em TODOS eles (o padrão seguro é parar,
 * INV-011).
 */
export const AGENT_OUTPUTS = {
  A1: {
    schema: IntelBrief,
    artifact: 'intel_brief',
    labels: PRODUCT_DECISIONS,
    labelField: 'decision',
  },
  A2: { schema: EvidencePack, artifact: 'evidence_pack', labels: [], labelField: null },
  A3: {
    schema: CopyDoc,
    artifact: 'copy',
    labels: COPY_STATUSES,
    labelField: 'status',
  },
  A4: { schema: HtmlFragment, artifact: 'html', labels: [], labelField: null },
  A5: {
    schema: AuditVerdict,
    artifact: null,
    labels: ['PASS', 'REWORK', 'BLOCK'],
    labelField: 'verdict',
  },
  /** O Diretor de Criativos (M5; ADR-041): o brief da rodada. Não ramifica: o Auditor (A5) é quem diz se segue. */
  A6: { schema: CreativeBrief, artifact: 'creative_brief', labels: [], labelField: null },
  /** O Estrategista de Anúncios (M6; ADR-047 ponto 9): o plano de teste, sempre PAUSADO. Não ramifica: quem decide é a política e o dono. */
  A7: { schema: AdTestPlan, artifact: 'ad_plan', labels: [], labelField: null },
  /**
   * O Analista de Insights (M7; AGENTS-MANUAL §13): a retro semanal. Não vira artefato: artefato é de UM produto (`artifacts.product_id`) e a
   * retro é da loja; o runtime a grava em `insight_reports` (G-176). Não ramifica: as lições passam pela política e pelo dono.
   */
  A8: { schema: InsightReport, artifact: null, labels: [], labelField: null },
  /**
   * O Redator de Retenção (M7; AGENTS-MANUAL §14; G-179): UM fluxo de e-mail do Klaviyo por tarefa. Também é da loja (sem produto, sem artefato):
   * o runtime o grava em `retention_drafts`. Não ramifica: o dono confere e cola no Klaviyo; nada é enviado por este agente.
   */
  A9: { schema: RetentionDraft, artifact: null, labels: [], labelField: null },
  /**
   * O Instrutor (M11; ADR-049; AGENTS-MANUAL §14A; T-1104): UMA revisão de texto de agente ou UM pedido de construção. Não vira artefato (é sobre
   * um agente, não sobre um produto): o runtime grava em `agent_revisions` ou `build_requests`. Não ramifica: quem decide é o dono no cartão.
   */
  A10: { schema: InstructorOutput, artifact: null, labels: [], labelField: null },
  /**
   * O Research (M14; ADR-057; AGENTS-MANUAL §14B): o relatório de UM garimpo (resumo, um dossiê por candidato da lista curta, os cortes). Do lote,
   * não de um produto: não vira artefato; fica na tarefa e o lote grava o resumo em `discovery_candidates.research`. Não ramifica: a nota e a
   * decisão são do CÓDIGO (`@homefy/core`), nunca do campo que o modelo escreveu.
   */
  A11: { schema: ResearchReport, artifact: null, labels: [], labelField: null },
} as const satisfies Partial<
  Record<
    z.infer<typeof AgentId>,
    {
      schema: z.ZodType;
      artifact: z.infer<typeof ArtifactKind> | null;
      labels: readonly string[];
      labelField: string | null;
    }
  >
>;
export type OutputAgentId = keyof typeof AGENT_OUTPUTS;

/**
 * O desfecho que a saída de um agente declara (`TEST`, `THIN_FACTS`, `PASS`...), ou `null` se o agente não ramifica ou o campo
 * não traz um rótulo válido. Lê só o campo: não exige que o resto da saída bata com o contrato.
 */
export function outputLabel(agent: OutputAgentId, output: unknown): string | null {
  const { labelField, labels } = AGENT_OUTPUTS[agent];
  if (labelField === null || typeof output !== 'object' || output === null) return null;
  const value = (output as Record<string, unknown>)[labelField];
  return typeof value === 'string' && (labels as readonly string[]).includes(value) ? value : null;
}
