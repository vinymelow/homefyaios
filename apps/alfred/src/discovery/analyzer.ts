/**
 * A análise de UM candidato (o A1 em modo descoberta, ADR-044 §1; Q-19 opção B): o lote faz a busca paga, determinística e sob o
 * teto; o A1 só ANALISA e RECOMENDA cada candidato que sobreviveu. O lote conhece apenas esta porta, então a análise de verdade (o
 * runtime dos agentes) e a de teste são intercambiáveis. A saída traduz o `IntelBrief` para a tela:
 *   TEST → recommended · NEEDS_DATA → needs_data · REJECT/KIT_ONLY/ASK_OWNER → dismissed.
 */
import type { DiscoveryCandidateStatus, DiscoveryEvidence } from '@homefy/contracts';

export interface CandidateInput {
  /** O fluxo do lote: a tarefa do A1 entra na mesma correlação (Ledger). */
  correlationId: string;
  title: string;
  /** As URLs de origem (a do anúncio/produto e a da página do concorrente). Dado não confiável (INV-004). */
  sourceUrls: readonly string[];
  retrievedAt: string;
  market: string;
  evidence: DiscoveryEvidence;
}

export interface CandidateAnalysis {
  status: DiscoveryCandidateStatus;
  /** 0-100, ou `null` se parou antes de pontuar. */
  score: number | null;
  /** Em uma linha, pt-BR (G-153). */
  reason: string;
  /** O artefato do `IntelBrief`, quando a análise o gravou. */
  briefArtifactId: string | null;
}

export interface CandidateAnalyzer {
  analyze(input: CandidateInput, options?: { signal?: AbortSignal }): Promise<CandidateAnalysis>;
}
