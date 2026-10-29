/**
 * Os parâmetros dos anúncios em modo sombra (`knowledge/ops/ads.yaml`; ADR-047 pontos 7 e 8; RECONCILIATION G-168). Número que o dono pode
 * querer mudar mora em arquivo revisado, nunca fixo no código; arquivo inválido derruba o boot com a lista de TODOS os problemas.
 * O dinheiro e os limiares do E1 não estão aqui: vivem em `limits`, definidos pelo dono, sem valor inicial (D-18, INV-011).
 */
import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import { z } from 'zod';
import { knowledgePath } from '../lib/resources';

export class AdsConfigError extends Error {
  readonly problems: string[];
  constructor(problems: string[]) {
    super(`parâmetros dos anúncios inválidos:\n  - ${problems.join('\n  - ')}`);
    this.name = 'AdsConfigError';
    this.problems = problems;
  }
}

const HM = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'esperado HH:MM (24 h)');

export const AdsConfig = z.strictObject({
  version: z.literal(1),
  ingest: z.strictObject({
    at: z.array(HM).min(1).max(48),
    lookback_days: z.number().int().min(1).max(30),
    stale_after_minutes: z
      .number()
      .int()
      .min(15)
      .max(24 * 60),
  }),
  /** A rodada diária da regra teste→escala (M12; ADR-055 §5; T-1210): a hora, no relógio da loja, em que o agendador a enfileira. */
  test_verdict: z.strictObject({
    at: HM,
  }),
});
export type AdsConfig = z.infer<typeof AdsConfig>;

export function parseAdsConfig(text: string): AdsConfig {
  let doc: unknown;
  try {
    doc = parse(text);
  } catch (error) {
    throw new AdsConfigError([
      `YAML inválido (${error instanceof Error ? error.message.split('\n')[0] : 'erro'})`,
    ]);
  }
  const parsed = AdsConfig.safeParse(doc);
  if (!parsed.success) {
    throw new AdsConfigError(
      parsed.error.issues.map((i) => `${i.path.join('.') || '(raiz)'}: ${i.message}`),
    );
  }
  const problems: string[] = [];
  if (new Set(parsed.data.ingest.at).size !== parsed.data.ingest.at.length) {
    problems.push('ingest.at: horários repetidos');
  }
  if (problems.length > 0) throw new AdsConfigError(problems);
  return parsed.data;
}

export function loadAdsConfig(path: string = knowledgePath('ops', 'ads.yaml')): AdsConfig {
  return parseAdsConfig(readFileSync(path, 'utf8'));
}
