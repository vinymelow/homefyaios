/**
 * A meta de "certo de primeira" (M12; ADR-055 §3): `quality.target_adjust_rounds` de `knowledge/ops/quality.yaml`. Parâmetro, nunca fixo no
 * código: o System Control compara a média de "Ajustar" dos últimos 30 dias com esta meta (padrão 0), e a retro do A8 lista os agentes acima
 * dela. Arquivo inválido impede o boot, com o motivo.
 */
import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import { z } from 'zod';
import { knowledgePath } from './resources';

export interface QualityConfig {
  /** Meta da média de "Ajustar" por entrega, por departamento (0 = certo de primeira). */
  targetAdjustRounds: number;
}

const File = z.object({
  target_adjust_rounds: z.number().min(0).max(20),
});

export function parseQualityConfig(text: string, label = 'quality.yaml'): QualityConfig {
  let document: unknown;
  try {
    document = parse(text);
  } catch (error) {
    throw new Error(
      `${label}: YAML inválido (${error instanceof Error ? error.message.split('\n')[0] : 'erro'})`,
      { cause: error },
    );
  }
  const parsed = File.safeParse(document);
  if (!parsed.success) {
    throw new Error(
      `${label}: configuração de qualidade inválida:\n  - ${parsed.error.issues
        .map((issue) => `${issue.path.join('.') || '(raiz)'}: ${issue.message}`)
        .join('\n  - ')}`,
    );
  }
  return Object.freeze({ targetAdjustRounds: parsed.data.target_adjust_rounds });
}

export function loadQualityConfig(file = knowledgePath('ops', 'quality.yaml')): QualityConfig {
  let text: string;
  try {
    text = readFileSync(file, 'utf8');
  } catch (error) {
    throw new Error(
      `${file}: não consegui ler (${error instanceof Error ? error.message.split('\n')[0] : 'erro'})`,
      { cause: error },
    );
  }
  return parseQualityConfig(text, file);
}
