/**
 * Contratos de saída dos agentes (IMPLEMENTATION.md §8.3). Fora do índice principal de propósito: o Jarvis importa
 * `@homefy/contracts` e cada schema a mais entra no JavaScript da primeira carga (INV-023); os agentes só existem na Alfred.
 * Uso: `import { IntelBrief } from '@homefy/contracts/agents'`.
 */
import type { z } from 'zod';
import type { AgentId } from '../primitives';
import type { ArtifactKind } from './common';
import { AuditVerdict } from './audit-verdict';
import { CopyDoc } from './copy-doc';
import { EvidencePack } from './evidence-pack';
import { HtmlFragment } from './html-fragment';
import { IntelBrief, PRODUCT_DECISIONS } from './intel-brief';

export * from './audit-verdict';
export * from './common';
export * from './copy-doc';
export * from './creative-brief';
export * from './evidence-pack';
export * from './html-fragment';
export * from './intel-brief';
export * from './jobs';

/** Os rótulos de saída do A3: a copy sai pronta (`OK`) ou faltam fatos para escrever sem inventar (`THIN_FACTS`). */
export const COPY_STATUSES = ['OK', 'THIN_FACTS'] as const;

/**
 * O que cada agente do M2 devolve, e em que tipo de artefato isso é guardado (`null`: o veredicto não vira artefato).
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
