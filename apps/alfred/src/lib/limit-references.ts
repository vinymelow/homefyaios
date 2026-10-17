/**
 * Os números de REFERÊNCIA dos tetos (RECONCILIATION G-115): o pacote de planejamento sugeria `ai_costs.daily_cap_cents` e
 * `ai_costs.per_video_max_cents` em `knowledge/ops/limits.yaml`. Quem decide é a tabela `limits`, definida pelo dono, sem semente
 * (P-08): a tela dos tetos mostra o número do arquivo como dica "a confirmar", nunca como valor preenchido, e nenhuma ação que gasta o
 * usa no lugar do que o dono definiu (INV-011). Parâmetro vive em arquivo, nunca fixo no código.
 */
import { readFileSync } from 'node:fs';
import type { LimitKey } from '@homefy/contracts';
import { parse } from 'yaml';
import { z } from 'zod';
import { knowledgePath } from './resources';

export type LimitReferences = Readonly<Partial<Record<LimitKey, number>>>;

const File = z.object({
  ai_costs: z
    .object({
      daily_cap_cents: z.number().int().min(0).optional(),
      per_video_max_cents: z.number().int().min(0).optional(),
    })
    .optional(),
});

/** Em que lugar do arquivo cada teto tem a sua referência (na mesma unidade do teto: centavos). */
export function parseLimitReferences(text: string, label = 'limits.yaml'): LimitReferences {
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
      `${label}: referências dos tetos inválidas:\n  - ${parsed.error.issues
        .map((issue) => `${issue.path.join('.') || '(raiz)'}: ${issue.message}`)
        .join('\n  - ')}`,
    );
  }
  const costs = parsed.data.ai_costs;
  return Object.freeze({
    ...(costs?.daily_cap_cents === undefined
      ? {}
      : { 'ai.daily_cap_cents': costs.daily_cap_cents }),
    ...(costs?.per_video_max_cents === undefined
      ? {}
      : { 'ai.video_max_cents': costs.per_video_max_cents }),
  });
}

export function loadLimitReferences(file = knowledgePath('ops', 'limits.yaml')): LimitReferences {
  let text: string;
  try {
    text = readFileSync(file, 'utf8');
  } catch (error) {
    throw new Error(
      `${file}: não consegui ler (${error instanceof Error ? error.message.split('\n')[0] : 'erro'})`,
      { cause: error },
    );
  }
  return parseLimitReferences(text, file);
}
