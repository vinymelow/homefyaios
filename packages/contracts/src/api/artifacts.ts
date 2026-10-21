/**
 * DTOs dos artefatos do produto (`GET /api/products/:id/artifacts`, `GET /api/artifacts/:id`), IMPLEMENTATION.md §11.2 e
 * §13.2 (abas "Artefatos" e "Página": todas as versões, e a página com as frases e os fatos que as sustentam).
 *
 * O conteúdo de um artefato nasce de um agente que leu conteúdo de fora: o HTML sai SEMPRE já passado de novo pelo
 * sanitizador (defesa em profundidade, G-44) e o Jarvis o mostra dentro de um iframe sem scripts (§12).
 */
import { z } from 'zod';
import { AgentId, IsoDateTime, Uuid } from '../primitives';

export const ARTIFACT_KIND_VIEWS = [
  'intel_brief',
  'evidence_pack',
  'strategy',
  'copy',
  'html',
  'creative_brief',
  'ad_plan',
] as const;
export const ArtifactKindView = z.enum(ARTIFACT_KIND_VIEWS);
export type ArtifactKindView = z.infer<typeof ArtifactKindView>;

export const ARTIFACT_STATUSES = ['draft', 'audited', 'rejected', 'published'] as const;
export const ArtifactStatus = z.enum(ARTIFACT_STATUSES);

export const ArtifactSummary = z.strictObject({
  id: Uuid,
  kind: ArtifactKindView,
  version: z.number().int().min(1),
  status: ArtifactStatus,
  createdAt: IsoDateTime,
  /** Quem produziu (`null` se o artefato não veio de uma tarefa de agente). */
  agent: AgentId.nullable(),
  taskId: Uuid.nullable(),
  /** `true`: veio do modo falso. */
  simulated: z.boolean(),
});
export type ArtifactSummary = z.infer<typeof ArtifactSummary>;

/** Todas as versões, da mais nova para a mais antiga. */
export const ProductArtifacts = z.strictObject({ items: z.array(ArtifactSummary) });
export type ProductArtifacts = z.infer<typeof ProductArtifacts>;

/** Uma frase da copy (`copy_claims`) e os fatos que a sustentam. */
export const ClaimView = z.strictObject({
  claimId: z.string(),
  text: z.string(),
  factIds: z.array(Uuid),
});
export type ClaimView = z.infer<typeof ClaimView>;

/** Uma linha de texto da página (parágrafo, item, pergunta...) e, se casa com uma frase da copy, os fatos dela. */
export const PageTextRun = z.strictObject({
  /** Onde está: `benefits/li[2]`. */
  location: z.string(),
  text: z.string(),
  claimId: z.string().nullable(),
  factIds: z.array(Uuid),
});
export type PageTextRun = z.infer<typeof PageTextRun>;

export const ArtifactDetail = ArtifactSummary.extend({
  productId: Uuid,
  /**
   * O conteúdo do artefato, como o contrato do agente o define (`IntelBrief`, `EvidencePack`, `CopyDoc`, `HtmlFragment`).
   * Para o HTML, o campo `html` já passou de novo pelo sanitizador.
   */
  content: z.unknown(),
  /** Só na copy: as frases e os fatos que as sustentam. */
  claims: z.array(ClaimView),
  /** Só no HTML: o texto da página, linha a linha, ligado às frases da copy de onde saiu. */
  page: z
    .strictObject({
      copyArtifactId: Uuid.nullable(),
      textRuns: z.array(PageTextRun),
    })
    .nullable(),
});
export type ArtifactDetail = z.infer<typeof ArtifactDetail>;
