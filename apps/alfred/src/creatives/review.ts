/**
 * Quem revisa o quê (M5; ADR-041 ponto 9; RECONCILIATION G-109, G-130): uma função PURA do vídeo, do histórico da categoria e dos
 * números de `knowledge/ops/creatives.yaml`. Dados os mesmos insumos, a resposta é sempre a mesma: nada de `Math.random`, nada de
 * relógio, e por isso dá para provar a regra em teste e explicar ao dono por que ESTE vídeo foi para ele.
 *
 * O Blueprint (§8.2) manda revisar "100% dos 20 primeiros criativos de cada categoria nova; depois 20% aleatórios mais todo vídeo
 * rejeitado pelo Auditor com recurso". A regra executável, na ordem em que vale:
 *
 *   1. `visual_unverified`: alguma checagem ficou `unknown` (na prática, as que dependem de olhar o vídeo, que ainda não existem fora do
 *      modo falso). O que ninguém conseguiu conferir NÃO é aprovado sem o dono (INV-011);
 *   2. `first_in_category`: os primeiros `first_per_category` vídeos que passaram nas checagens e no Auditor, na categoria do produto
 *      (a de `products.category`; sem categoria vale `uncategorized`), vão TODOS ao dono;
 *   3. `rejection_rate_high`: se mais de `escalate_if_rejected_pct`% das últimas `escalate_window` revisões da categoria foram
 *      rejeições, a categoria volta a 100% até a taxa cair;
 *   4. `sampled`: depois disso, `sample_pct`% dos vídeos, escolhidos por um hash do id do vídeo (a mesma conta dá a mesma resposta);
 *   5. senão, `auto_approved`.
 *
 * O recurso (`appealed`) não passa por aqui: é uma ação do dono sobre um vídeo que o Auditor rejeitou (a API o cumpre).
 */
import { createHash } from 'node:crypto';
import type { CreativesConfig } from './config';

export type Sampling = CreativesConfig['sampling'];

/** Os motivos que ESTA função devolve (`appealed` é da API). */
export type DecidedReason =
  'visual_unverified' | 'first_in_category' | 'rejection_rate_high' | 'sampled';

export type ReviewVerdict = { kind: 'required'; reason: DecidedReason } | { kind: 'auto_approved' };

export interface ReviewHistory {
  /** Quantos OUTROS vídeos da categoria já passaram nas checagens e no Auditor (PASS). */
  passedBefore: number;
  /** As últimas revisões do dono na categoria, da mais nova para a mais antiga; `true` = rejeição. Só as `escalate_window` primeiras valem. */
  recentRejections: readonly boolean[];
}

export interface ReviewSubject {
  creativeId: string;
  /** Alguma checagem ficou `unknown`. */
  hasUnknownCheck: boolean;
}

/** Um número de 0 a 99 que só depende do id: o "sorteio" reproduzível da amostragem. */
export function samplingBucket(creativeId: string): number {
  const digest = createHash('sha256').update(creativeId).digest();
  return digest.readUInt32BE(0) % 100;
}

export function decideReview(
  subject: ReviewSubject,
  history: ReviewHistory,
  sampling: Sampling,
): ReviewVerdict {
  if (subject.hasUnknownCheck) return { kind: 'required', reason: 'visual_unverified' };
  if (history.passedBefore < sampling.first_per_category) {
    return { kind: 'required', reason: 'first_in_category' };
  }
  const recent = history.recentRejections.slice(0, sampling.escalate_window);
  // "Mais de X%": estritamente maior, em inteiros (sem arredondar a taxa).
  if (
    recent.length > 0 &&
    recent.filter(Boolean).length * 100 > sampling.escalate_if_rejected_pct * recent.length
  ) {
    return { kind: 'required', reason: 'rejection_rate_high' };
  }
  if (samplingBucket(subject.creativeId) < sampling.sample_pct) {
    return { kind: 'required', reason: 'sampled' };
  }
  return { kind: 'auto_approved' };
}
