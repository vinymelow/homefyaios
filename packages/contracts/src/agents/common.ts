/**
 * Peças comuns dos contratos de saída dos agentes (IMPLEMENTATION.md §8.3, RECONCILIATION.md C-15).
 *
 * As chaves seguem os arquivos dos agentes (`.claude/agents/*.md`, bloco `<output>`): é isso que o prompt instrui e,
 * portanto, o que o modelo devolve. Tudo é obrigatório (o que pode faltar é `null`), porque um JSON Schema sem campo
 * opcional é o que o modelo cumpre com mais confiabilidade.
 */
import { z } from 'zod';

export const FACT_CLASSES = ['FACT', 'INFERENCE', 'CLAIM', 'UNVERIFIED'] as const;
export const FactClass = z.enum(FACT_CLASSES);
export type FactClass = z.infer<typeof FactClass>;

/** Só estas classes sustentam uma frase de copy (`check_claims`, INV-020). CLAIM e UNVERIFIED nunca viram texto de venda. */
export const SUPPORTING_FACT_CLASSES: readonly FactClass[] = ['FACT', 'INFERENCE'];

export const ARTIFACT_KINDS = [
  'intel_brief',
  'evidence_pack',
  'strategy',
  'copy',
  'html',
  'creative_brief',
  'ad_plan',
] as const;
export const ArtifactKind = z.enum(ARTIFACT_KINDS);
export type ArtifactKind = z.infer<typeof ArtifactKind>;

/** Chave de fato: `dimensions.height`, `power.watts`, `material`. */
export const FACT_KEY = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)*$/;
export const FactKey = z
  .string()
  .regex(FACT_KEY, 'chave de fato inválida (use letras minúsculas, números, _ e .)');

/** Número de palavras de um texto (separadas por espaço em branco). */
export const wordCount = (text: string): number => text.trim().split(/\s+/).filter(Boolean).length;

/** Texto curto de concorrente ou cliente: o A2 extrai padrões e nunca copia (nenhuma frase passa de 15 palavras). */
export const MAX_EXTRACTED_WORDS = 15;
export const ShortExtract = z
  .string()
  .max(240)
  .refine((text) => wordCount(text) <= MAX_EXTRACTED_WORDS, {
    message: `uma frase de concorrente ou cliente tem no máximo ${MAX_EXTRACTED_WORDS} palavras`,
  });

/** O que o agente escreve para o dono em português vem fora do JSON, mas o runtime guarda o texto como `owner_note`. */
export const OwnerNote = z.string().max(600);
