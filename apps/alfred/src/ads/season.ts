/**
 * O multiplicador sazonal do CPM (Blueprint §9; skill `q4-pacing`): vem de `knowledge/ops/limits.yaml` (`season.cpm_multiplier`, faixas de datas
 * do calendário do Q4), em milésimos inteiros (1,3 → 1300). Fora de qualquer faixa vale 1000 (sem alta). Lido do arquivo, nunca fixo no código.
 */
import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import { z } from 'zod';
import { knowledgePath } from '../lib/resources';

const Band = z.object({
  from: z.coerce.string().regex(/^\d{4}-\d{2}-\d{2}/),
  to: z.coerce.string().regex(/^\d{4}-\d{2}-\d{2}/),
  value: z.number().min(1).max(10),
});
const File = z
  .object({ season: z.object({ cpm_multiplier: z.array(Band).default([]) }) })
  .passthrough();

export interface CpmBand {
  from: string;
  to: string;
  valueMilli: number;
}

export function loadCpmBands(path: string = knowledgePath('ops', 'limits.yaml')): CpmBand[] {
  const parsed = File.safeParse(parse(readFileSync(path, 'utf8')));
  if (!parsed.success) return [];
  return parsed.data.season.cpm_multiplier.map((b) => ({
    from: b.from.slice(0, 10),
    to: b.to.slice(0, 10),
    // 1,3 → 1300 sem passar por ponto flutuante visível: arredonda ao milésimo.
    valueMilli: Math.round(b.value * 1000),
  }));
}

/** O multiplicador no dia `YYYY-MM-DD` (início incluído, fim excluído); 1000 fora das faixas. */
export function cpmMultiplierMilli(day: string, bands: readonly CpmBand[]): number {
  return bands.find((b) => day >= b.from && day < b.to)?.valueMilli ?? 1000;
}
