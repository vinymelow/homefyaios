/**
 * Os números do Research (A11; M14; ADR-057 §4; G-197): `knowledge/ops/research.yaml`. Parâmetro vive em arquivo, nunca fixo no código; o dono
 * edita. O carregador valida com zod e recusa arquivo torto com o motivo. Quem não consegue carregar NÃO derruba o lote: o Research fica de fora
 * e o lote segue como antes (INV-011), dizendo por quê.
 */
import { readFileSync } from 'node:fs';
import type { ResearchThresholds } from '@homefy/core';
import { parse } from 'yaml';
import { z } from 'zod';
import { knowledgePath } from '../lib/resources';

const strict = z.strictObject;
const cents = z.number().int().min(0).max(10_000_000);
const bps = z.number().int().min(0).max(10_000);
const range = strict({
  min: z.number().int().min(1).max(500),
  max: z.number().int().min(1).max(500),
}).refine((r) => r.min <= r.max, 'o mínimo não pode passar do máximo');

const ResearchFile = strict({
  enabled: z.boolean(),
  market: z.string().regex(/^[A-Za-z]{2}$/),
  niches: z
    .array(
      z
        .string()
        .trim()
        .regex(/^[a-z][a-z0-9_-]{1,39}$/),
    )
    .min(1)
    .max(8),
  price_band_cents: strict({ min: cents, max: cents }).refine(
    (band) => band.min > 0 && band.min <= band.max,
    'a faixa de preço precisa de mínimo positivo e não maior que o máximo',
  ),
  economics: strict({
    cpa_ratio_bps: bps.min(1),
    cpa_floor_cents: cents,
    payment_fee_bps: bps,
    returns_reserve_bps: bps,
    test_stop_multiple: z.number().int().min(1).max(10),
  }),
  scoring: strict({
    proceed_min_score: z.number().int().min(20).max(100),
    saturation_leader_active_ads: z.number().int().min(1).max(100_000),
  }),
  shortlist: strict({
    raw_list_target: range,
    shortlist_size: range,
    proceed_list_goal: z.number().int().min(1).max(100),
  }),
  credits: strict({
    session_ceiling: z.number().int().min(1).max(100_000),
    hunting_budget: z.number().int().min(0).max(100_000),
    per_candidate_validation: z.number().int().min(0).max(100_000),
    reduced_mode_below: z.number().int().min(0).max(1_000_000),
  }).refine(
    (c) => c.hunting_budget <= c.session_ceiling && c.per_candidate_validation <= c.session_ceiling,
    'os orçamentos de caça e de validação não podem passar do teto da sessão',
  ),
});

export interface ResearchConfig {
  enabled: boolean;
  market: string;
  niches: readonly string[];
  /** O que o código usa para a conta (`@homefy/core`, `decideResearch`). */
  thresholds: ResearchThresholds;
  shortlist: {
    rawListTarget: { min: number; max: number };
    shortlistSize: { min: number; max: number };
    proceedListGoal: number;
  };
  credits: {
    sessionCeiling: number;
    huntingBudget: number;
    perCandidateValidation: number;
    reducedModeBelow: number;
  };
}

export class ResearchConfigError extends Error {}

export function parseResearchConfig(text: string): ResearchConfig {
  let document: unknown;
  try {
    document = parse(text);
  } catch (error) {
    throw new ResearchConfigError(
      `research.yaml: YAML inválido (${error instanceof Error ? error.message.split('\n')[0] : 'erro'})`,
    );
  }
  const parsed = ResearchFile.safeParse(document);
  if (!parsed.success) {
    throw new ResearchConfigError(
      `research.yaml: ${parsed.error.issues
        .map((i) => `${i.path.join('.') || '(raiz)'}: ${i.message}`)
        .join('; ')}`,
    );
  }
  const file = parsed.data;
  return Object.freeze({
    enabled: file.enabled,
    market: file.market.toUpperCase(),
    niches: file.niches,
    thresholds: Object.freeze({
      priceBandMinCents: file.price_band_cents.min,
      priceBandMaxCents: file.price_band_cents.max,
      cpaRatioBps: file.economics.cpa_ratio_bps,
      cpaFloorCents: file.economics.cpa_floor_cents,
      paymentFeeBps: file.economics.payment_fee_bps,
      returnsReserveBps: file.economics.returns_reserve_bps,
      testStopMultiple: file.economics.test_stop_multiple,
      proceedMinScore: file.scoring.proceed_min_score,
      saturationLeaderActiveAds: file.scoring.saturation_leader_active_ads,
    }),
    shortlist: {
      rawListTarget: file.shortlist.raw_list_target,
      shortlistSize: file.shortlist.shortlist_size,
      proceedListGoal: file.shortlist.proceed_list_goal,
    },
    credits: {
      sessionCeiling: file.credits.session_ceiling,
      huntingBudget: file.credits.hunting_budget,
      perCandidateValidation: file.credits.per_candidate_validation,
      reducedModeBelow: file.credits.reduced_mode_below,
    },
  });
}

export function loadResearchConfig(file = knowledgePath('ops', 'research.yaml')): ResearchConfig {
  let text: string;
  try {
    text = readFileSync(file, 'utf8');
  } catch (error) {
    throw new ResearchConfigError(
      `${file}: não consegui ler (${error instanceof Error ? error.message.split('\n')[0] : 'erro'})`,
    );
  }
  return parseResearchConfig(text);
}
