/**
 * Os parâmetros do lote de descoberta (ADR-044 §9; G-157): o TETO vem de `knowledge/ops/limits.yaml` (`research`) e o QUE procurar
 * vem de `knowledge/ops/discovery.yaml`. Parâmetro vive em arquivo, nunca fixo no código. Sem o bloco `research`, o carregador
 * recusa: sem o teto, nada roda (INV-011). O dinheiro de verdade é o crédito do plano do WinningHunter (lido do `check_credits`);
 * nenhum teto em dólar é inventado aqui.
 */
import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import { z } from 'zod';
import { knowledgePath } from '../lib/resources';

export const WEEKDAYS = [
  'sunday',
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
] as const;

const ResearchFile = z.object({
  research: z.strictObject({
    weekly_target: z.number().int().min(1).max(100),
    monthly_cap: z.number().int().min(1).max(1000),
    batch_day: z.enum(WEEKDAYS),
    max_searches_per_batch: z.number().int().min(1).max(500),
    min_credits_to_run: z.number().int().min(0),
  }),
});

const DiscoveryFile = z.strictObject({
  market: z.string().regex(/^[A-Za-z]{2}$/),
  kinds: z.array(z.enum(['product'])).min(1),
  terms: z.array(z.string().trim().min(1).max(200)).min(1).max(50),
  batch_at: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  max_candidates_per_batch: z.number().int().min(1).max(200),
  page_timeout_ms: z.number().int().min(1_000).max(120_000),
  competitors: z.strictObject({
    proposal_ttl_hours: z.number().int().min(1).max(720),
    /** T-1209 (ADR-055 §1): até quantos concorrentes seguir sozinho; acima disso, o dono decide. Até 8 (o teto do `EvidencePack`). */
    max_competitors: z.number().int().min(1).max(8),
    /** Só segue sozinho concorrentes que anunciam há pelo menos tantos dias; algum anunciando há menos → o dono decide. */
    min_ad_days: z.number().int().min(0).max(365),
  }),
});

/** Os limites da escolha automática de concorrentes (T-1209; ADR-055 §1): o motor de políticas os usa para liberar sozinho dentro deles. */
export interface CompetitorPolicyLimits {
  maxCompetitors: number;
  minAdDays: number;
}

export interface DiscoveryConfig {
  weeklyTarget: number;
  monthlyCap: number;
  batchDay: (typeof WEEKDAYS)[number];
  /** `HH:MM` no fuso da loja. */
  batchAt: string;
  maxSearchesPerBatch: number;
  minCreditsToRun: number;
  market: string;
  kinds: readonly 'product'[];
  terms: readonly string[];
  maxCandidatesPerBatch: number;
  pageTimeoutMs: number;
  /** Quanto o cartão dos concorrentes espera o dono (D-20). */
  competitorsTtlHours: number;
  /** Os limites da escolha automática de concorrentes (T-1209; ADR-055 §1). */
  competitorLimits: CompetitorPolicyLimits;
}

export class DiscoveryConfigError extends Error {}

const issues = (error: z.ZodError): string =>
  error.issues.map((i) => `${i.path.join('.') || '(raiz)'}: ${i.message}`).join('; ');

export function parseDiscoveryConfig(limitsText: string, discoveryText: string): DiscoveryConfig {
  const read = <S extends z.ZodType>(text: string, schema: S, label: string): z.output<S> => {
    let document: unknown;
    try {
      document = parse(text);
    } catch (error) {
      throw new DiscoveryConfigError(
        `${label}: YAML inválido (${error instanceof Error ? error.message.split('\n')[0] : 'erro'})`,
      );
    }
    const parsed = schema.safeParse(document);
    if (!parsed.success) {
      throw new DiscoveryConfigError(`${label}: ${issues(parsed.error)}`);
    }
    return parsed.data;
  };
  const { research } = read(limitsText, ResearchFile, 'limits.yaml (research)');
  const where = read(discoveryText, DiscoveryFile, 'discovery.yaml');
  return Object.freeze({
    weeklyTarget: research.weekly_target,
    monthlyCap: research.monthly_cap,
    batchDay: research.batch_day,
    batchAt: where.batch_at,
    maxSearchesPerBatch: research.max_searches_per_batch,
    minCreditsToRun: research.min_credits_to_run,
    market: where.market.toUpperCase(),
    kinds: where.kinds,
    terms: where.terms,
    maxCandidatesPerBatch: where.max_candidates_per_batch,
    pageTimeoutMs: where.page_timeout_ms,
    competitorsTtlHours: where.competitors.proposal_ttl_hours,
    competitorLimits: {
      maxCompetitors: where.competitors.max_competitors,
      minAdDays: where.competitors.min_ad_days,
    },
  });
}

/**
 * Só os limites da escolha automática de concorrentes (T-1209), de `discovery.yaml`. O motor de políticas (que não lê o resto da descoberta)
 * os carrega no boot; arquivo inválido impede o boot, com o motivo.
 */
export function loadCompetitorPolicyLimits(
  discoveryFile = knowledgePath('ops', 'discovery.yaml'),
): CompetitorPolicyLimits {
  let text: string;
  try {
    text = readFileSync(discoveryFile, 'utf8');
  } catch (error) {
    throw new DiscoveryConfigError(
      `${discoveryFile}: não consegui ler (${error instanceof Error ? error.message.split('\n')[0] : 'erro'})`,
    );
  }
  let document: unknown;
  try {
    document = parse(text);
  } catch (error) {
    throw new DiscoveryConfigError(
      `${discoveryFile}: YAML inválido (${error instanceof Error ? error.message.split('\n')[0] : 'erro'})`,
    );
  }
  const parsed = DiscoveryFile.safeParse(document);
  if (!parsed.success) throw new DiscoveryConfigError(`discovery.yaml: ${issues(parsed.error)}`);
  return {
    maxCompetitors: parsed.data.competitors.max_competitors,
    minAdDays: parsed.data.competitors.min_ad_days,
  };
}

export function loadDiscoveryConfig(
  limitsFile = knowledgePath('ops', 'limits.yaml'),
  discoveryFile = knowledgePath('ops', 'discovery.yaml'),
): DiscoveryConfig {
  const text = (file: string): string => {
    try {
      return readFileSync(file, 'utf8');
    } catch (error) {
      throw new DiscoveryConfigError(
        `${file}: não consegui ler (${error instanceof Error ? error.message.split('\n')[0] : 'erro'})`,
      );
    }
  };
  return parseDiscoveryConfig(text(limitsFile), text(discoveryFile));
}
