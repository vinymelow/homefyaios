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
import { IntelBrief } from './intel-brief';

export * from './audit-verdict';
export * from './common';
export * from './copy-doc';
export * from './evidence-pack';
export * from './html-fragment';
export * from './intel-brief';
export * from './jobs';

/** O que cada agente do M2 devolve, e em que tipo de artefato isso é guardado (`null`: o veredicto não vira artefato). */
export const AGENT_OUTPUTS = {
  A1: { schema: IntelBrief, artifact: 'intel_brief' },
  A2: { schema: EvidencePack, artifact: 'evidence_pack' },
  A3: { schema: CopyDoc, artifact: 'copy' },
  A4: { schema: HtmlFragment, artifact: 'html' },
  A5: { schema: AuditVerdict, artifact: null },
} as const satisfies Partial<
  Record<
    z.infer<typeof AgentId>,
    { schema: z.ZodType; artifact: z.infer<typeof ArtifactKind> | null }
  >
>;
export type OutputAgentId = keyof typeof AGENT_OUTPUTS;
