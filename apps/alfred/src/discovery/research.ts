/**
 * O Research (A11) dentro do lote de descoberta (M14; ADR-057 §3 e §8; G-197). O agente roda UMA vez por lote, antes do A1, e devolve um
 * `ResearchReport`. Este arquivo é a parte que DECIDE, e é só código:
 *
 *   relatório do agente (fatos, portões de 1 a 5, insumos de economia, hipóteses) → `@homefy/core` calcula nota, eliminatórios, saturação,
 *   economia e decisão → o resumo de cada candidato, em português, para a tela e para a linha do candidato.
 *
 * O que o modelo escreveu em `score`, `decision` e `knockouts` NÃO entra na conta: serve só para medir a divergência (o código vence).
 * Tudo o que veio de fora (título, anúncio, página) é dado não confiável (INV-004): o resumo guarda texto cortado, nunca instrução.
 */
import type {
  ResearchDecision,
  ResearchDossier,
  ResearchReport,
  ResearchTriageRule,
} from '@homefy/contracts/agents';
import type { DiscoveryResearch } from '@homefy/contracts';
import {
  decideResearch,
  effectiveGates,
  researchDivergence,
  type ResearchKnockout,
  type ResearchThresholds,
  type ResearchVerdict,
} from '@homefy/core';
import { z } from 'zod';
import { formatUsd } from '../channels/format';
import type { ResearchConfig } from './research-config';

/** Um candidato do lote como o Research o recebe: só o que a busca e a leitura da página já observaram. DADO não confiável (INV-004). */
export interface ResearchPoolCandidate {
  /** A referência dentro do lote (`C01`…): é por ela que o dossiê volta ao candidato. */
  ref: string;
  title: string;
  url: string;
  platform: string;
  daysRunning: number | null;
  /** O preço visto na página do concorrente, em centavos; `null` = não observado. */
  priceCents: number | null;
  offerText: string;
  triggers: readonly string[];
  hasReviews: boolean;
}

export interface ResearchRequest {
  correlationId: string;
  batchId: string;
  candidates: readonly ResearchPoolCandidate[];
  config: ResearchConfig;
}

export interface ResearchRun {
  taskId: string;
  report: ResearchReport;
}

/** A porta que o lote conhece: a de verdade é o runtime dos agentes (`runResearch`); nos testes, um roteiro. */
export interface Researcher {
  research(request: ResearchRequest, options?: { signal?: AbortSignal }): Promise<ResearchRun>;
}

/** Por que o Research não entregou. O lote traduz para o motivo curto, em português. */
export const RESEARCH_FAILURES = [
  'disabled',
  'budget_exceeded',
  'invalid_output',
  'error',
  'busy',
] as const;
export type ResearchFailure = (typeof RESEARCH_FAILURES)[number];

export class ResearchNotRunError extends Error {
  constructor(public readonly failure: ResearchFailure) {
    super(`o Research não rodou (${failure})`);
    this.name = 'ResearchNotRunError';
  }
}

const FAILURE_TEXT: Readonly<Record<ResearchFailure, string>> = {
  disabled: 'o agente está desativado',
  budget_exceeded: 'passou do teto de custo da tarefa',
  invalid_output: 'a resposta dele não bateu com o contrato',
  error: 'a tarefa falhou',
  busy: 'já havia uma tarefa dele em andamento',
};

/** O motivo curto, em português, de o Research não ter rodado. Nunca leva texto de fora nem segredo (INV-004, INV-008). */
export function researchSkipReason(
  cause: 'off' | 'config' | 'not_wired' | ResearchFailure | 'unknown',
): string {
  const why =
    cause === 'off'
      ? 'está desligado em research.yaml'
      : cause === 'config'
        ? 'research.yaml está inválido'
        : cause === 'not_wired'
          ? 'não está disponível neste processo'
          : cause === 'unknown'
            ? 'a tarefa falhou'
            : FAILURE_TEXT[cause];
  return `O Research não rodou (${why}); o lote seguiu sem a triagem dele`;
}

export const causeOf = (error: unknown): ResearchFailure | 'unknown' =>
  error instanceof ResearchNotRunError ? error.failure : 'unknown';

const TRIAGE_TEXT: Readonly<Record<ResearchTriageRule, string>> = {
  price_outside_band: 'Triagem: preço dos concorrentes fora da faixa',
  no_concrete_problem: 'Triagem: não resolve um problema concreto',
  off_niche_or_in_catalog: 'Triagem: fora do nicho ou já está no catálogo',
  compliance_red_flag:
    'Triagem: risco de conformidade (promessa de saúde, marca de terceiros ou item proibido)',
  single_advertiser: 'Triagem: só um anunciante ativo',
};

export function knockoutText(knockout: ResearchKnockout, t: ResearchThresholds): string {
  switch (knockout) {
    case 'compliance':
      return 'Conformidade: só vende com promessa de saúde, marca de terceiros ou item proibido';
    case 'demand':
      return 'Demanda fraca: um anunciante só, ou anúncios parados';
    case 'price_outside_band':
      return `Preço dos concorrentes fora da faixa (${formatUsd(t.priceBandMinCents)} a ${formatUsd(t.priceBandMaxCents)}) e nenhum kit com nome o traz para dentro`;
    case 'cpa_below_floor':
      return `A conta não fecha: o custo máximo por compra fica abaixo do piso de ${formatUsd(t.cpaFloorCents)}`;
    case 'saturation':
      return `Mercado saturado: líder com mais de ${t.saturationLeaderActiveAds} anúncios ativos, em queda, e nenhuma lacuna viva`;
  }
}

/** O que fica em `discovery_candidates.research`: o que a tela mostra e o que serve à auditoria da conta. */
export const ResearchRecord = z.strictObject({
  source: z.enum(['gates', 'triage']),
  score: z.number().int().min(0).max(100).nullable(),
  decision: z.enum(['PROCEED', 'INVESTIGATE', 'STOP']),
  problem: z.string().max(300).nullable(),
  gapHypotheses: z
    .array(
      z.strictObject({
        person: z.string().max(200),
        moment: z.string().max(200),
        evidence: z.string().max(300),
      }),
    )
    .max(3),
  knockouts: z.array(z.string().min(1).max(200)).max(8),
  openQuestions: z.array(z.string().min(1).max(300)).max(12),
  /** Os portões que contaram (sem evidência, 1) e os números da economia, todos do código. */
  gates: z.record(z.string(), z.number().int().min(1).max(5)).nullable(),
  economics: z
    .strictObject({
      status: z.enum(['ok', 'fail', 'unknown']),
      costStatus: z.enum(['estimated', 'quoted']),
      priceCents: z.number().int().nullable(),
      marginCents: z.number().int().nullable(),
      cpaMaxCents: z.number().int().nullable(),
      testStopSpendCents: z.number().int().nullable(),
    })
    .nullable(),
  /** A conta do modelo, só para a divergência. */
  model: z.strictObject({ score: z.number().int(), decision: z.string().max(20) }).nullable(),
  diverged: z.boolean(),
  candidateId: z.string().max(40).nullable(),
  taskId: z.string().max(60),
  contractVersion: z.string().max(20),
});
export type ResearchRecord = z.infer<typeof ResearchRecord>;

/** Do registro gravado ao que a API entrega à tela (`DiscoveryResearch`); `null` se a linha não tem resultado ou não bate com o formato. */
export function researchView(stored: unknown): DiscoveryResearch | null {
  const parsed = ResearchRecord.safeParse(stored);
  if (!parsed.success) return null;
  const r = parsed.data;
  return {
    score: r.score,
    decision: r.decision,
    problem: r.problem,
    gapHypotheses: r.gapHypotheses,
    knockouts: r.knockouts,
    openQuestions: r.openQuestions,
  };
}

export interface CandidateResearch {
  record: ResearchRecord;
  score: number | null;
  decision: ResearchDecision;
  /** A linha curta do candidato quando ele PARA (o A1 nem é chamado). */
  stopReason: string | null;
}

/** A conta do código sobre UM dossiê. */
export function judgeDossier(
  dossier: ResearchDossier,
  thresholds: ResearchThresholds,
): { verdict: ResearchVerdict; diverged: boolean } {
  const reported = {
    demand: { score: dossier.gates.demand.score, evidenceIds: dossier.gates.demand.evidence_ids },
    market_gap: {
      score: dossier.gates.market_gap.score,
      evidenceIds: dossier.gates.market_gap.evidence_ids,
    },
    supplier: {
      score: dossier.gates.supplier.score,
      evidenceIds: dossier.gates.supplier.evidence_ids,
    },
    compliance: {
      score: dossier.gates.compliance.score,
      evidenceIds: dossier.gates.compliance.evidence_ids,
    },
    creative_proof: {
      score: dossier.gates.creative_proof.score,
      evidenceIds: dossier.gates.creative_proof.evidence_ids,
    },
  };
  const verdict = decideResearch(
    {
      gates: effectiveGates(reported, dossier.evidence),
      economics: {
        competitorPriceCents: dossier.economics.competitor_price_cents,
        bundle: dossier.economics.bundle
          ? {
              name: dossier.economics.bundle.name,
              priceCents: dossier.economics.bundle.price_cents,
            }
          : null,
        productCostCents: dossier.economics.product_cost_cents,
        shippingCents: dossier.economics.shipping_cents,
      },
      costStatus: dossier.economics.cost_status,
      saturation: {
        leaderActiveAds: dossier.saturation.leader_active_ads,
        leaderTrend: dossier.saturation.leader_trend,
        survivingGapHypotheses: dossier.gap_hypotheses.filter((h) => h.survives).length,
      },
    },
    thresholds,
  );
  const diverged = researchDivergence(
    { score: dossier.score, decision: dossier.decision },
    verdict,
  ).any;
  return { verdict, diverged };
}

function recordOf(
  dossier: ResearchDossier,
  verdict: ResearchVerdict,
  diverged: boolean,
  taskId: string,
  version: string,
  t: ResearchThresholds,
): CandidateResearch {
  const knockouts = verdict.knockouts.map((k) => knockoutText(k, t));
  if (verdict.decision === 'STOP' && knockouts.length === 0) {
    knockouts.push(`Nota ${verdict.score}, abaixo do mínimo de ${t.proceedMinScore}`);
  }
  const unit = verdict.economics.status === 'unknown' ? null : verdict.economics.unit;
  const record: ResearchRecord = {
    source: 'gates',
    score: verdict.score,
    decision: verdict.decision,
    problem: dossier.problem.statement.slice(0, 300),
    gapHypotheses: dossier.gap_hypotheses.map((h) => ({
      person: h.person,
      moment: h.moment,
      evidence: h.evidence,
    })),
    knockouts,
    openQuestions: dossier.open_questions,
    gates: { ...verdict.gates },
    economics: {
      status: verdict.economics.status,
      costStatus: dossier.economics.cost_status,
      priceCents: unit?.priceCents ?? null,
      marginCents: unit?.marginCents ?? null,
      cpaMaxCents: unit?.cpaMaxCents ?? null,
      testStopSpendCents: unit?.testStopSpendCents ?? null,
    },
    model: { score: dossier.score, decision: dossier.decision },
    diverged,
    candidateId: dossier.candidate_id,
    taskId,
    contractVersion: version,
  };
  return {
    record,
    score: verdict.score,
    decision: verdict.decision,
    stopReason:
      verdict.decision === 'STOP'
        ? `Descartado pelo Research: ${knockouts[0] as string}`.slice(0, 300)
        : null,
  };
}

export interface ResearchEvaluation {
  /** Por referência do lote (`C01`…): só os candidatos que o Research avaliou. */
  byRef: Map<string, CandidateResearch>;
  counts: {
    scored: number;
    proceed: number;
    investigate: number;
    stopped: number;
    diverged: number;
  };
}

/**
 * A conta do lote. Um candidato com dossiê recebe nota e decisão do código; um corte da triagem para com a regra citada; quem o Research não
 * citou fica SEM resultado e segue para o A1 como antes (falha segura). Dossiê sem referência do lote, com referência desconhecida ou de nicho
 * fora de `research.yaml` é ignorado (o candidato fica sem resultado).
 */
export function evaluateResearch(
  run: ResearchRun,
  poolRefs: ReadonlySet<string>,
  config: ResearchConfig,
): ResearchEvaluation {
  const byRef = new Map<string, CandidateResearch>();
  const counts = { scored: 0, proceed: 0, investigate: 0, stopped: 0, diverged: 0 };
  const { report, taskId } = run;

  for (const dossier of report.dossiers) {
    const ref = dossier.pool_ref;
    if (ref === null || !poolRefs.has(ref) || byRef.has(ref)) continue;
    if (!config.niches.includes(dossier.niche)) continue;
    const { verdict, diverged } = judgeDossier(dossier, config.thresholds);
    byRef.set(
      ref,
      recordOf(dossier, verdict, diverged, taskId, report.contract_version, config.thresholds),
    );
    counts.scored += 1;
    if (diverged) counts.diverged += 1;
    if (verdict.decision === 'PROCEED') counts.proceed += 1;
    else if (verdict.decision === 'INVESTIGATE') counts.investigate += 1;
    else counts.stopped += 1;
  }

  for (const cut of report.discarded) {
    const ref = cut.pool_ref;
    if (ref === null || !poolRefs.has(ref) || byRef.has(ref)) continue;
    const text = TRIAGE_TEXT[cut.rule];
    byRef.set(ref, {
      record: {
        source: 'triage',
        score: null,
        decision: 'STOP',
        problem: null,
        gapHypotheses: [],
        knockouts: [text],
        openQuestions: [],
        gates: null,
        economics: null,
        model: null,
        diverged: false,
        candidateId: null,
        taskId,
        contractVersion: report.contract_version,
      },
      score: null,
      decision: 'STOP',
      stopReason: `Descartado pelo Research: ${text}`.slice(0, 300),
    });
    counts.stopped += 1;
  }
  return { byRef, counts };
}
