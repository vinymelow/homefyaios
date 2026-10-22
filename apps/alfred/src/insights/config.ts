/**
 * Os parâmetros da retro semanal do A8 (M7; G-177): dia e hora, no fuso da loja, vindos de `knowledge/ops/insights.yaml`. Parâmetro vive em
 * arquivo, nunca fixo no código; arquivo inválido impede o boot (INV-011).
 */
import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import { z } from 'zod';
import { WEEKDAYS } from '../discovery/config';
import { knowledgePath } from '../lib/resources';

const InsightsFile = z.strictObject({
  retro: z.strictObject({
    day: z.enum(WEEKDAYS),
    at: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  }),
});

export interface InsightsConfig {
  retroDay: (typeof WEEKDAYS)[number];
  /** `HH:MM` no fuso da loja. */
  retroAt: string;
}

export class InsightsConfigError extends Error {}

export function parseInsightsConfig(text: string): InsightsConfig {
  let document: unknown;
  try {
    document = parse(text);
  } catch (error) {
    throw new InsightsConfigError(
      `insights.yaml: YAML inválido (${error instanceof Error ? error.message.split('\n')[0] : 'erro'})`,
    );
  }
  const parsed = InsightsFile.safeParse(document);
  if (!parsed.success) {
    throw new InsightsConfigError(
      `insights.yaml: ${parsed.error.issues.map((i) => `${i.path.join('.') || '(raiz)'}: ${i.message}`).join('; ')}`,
    );
  }
  return Object.freeze({ retroDay: parsed.data.retro.day, retroAt: parsed.data.retro.at });
}

export function loadInsightsConfig(file = knowledgePath('ops', 'insights.yaml')): InsightsConfig {
  return parseInsightsConfig(readFileSync(file, 'utf8'));
}
