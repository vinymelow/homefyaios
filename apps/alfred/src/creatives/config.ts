/**
 * Os parâmetros do fluxo de criativos (`knowledge/ops/creatives.yaml`; ADR-041, pontos 1, 7, 9 e 11; RECONCILIATION G-101, G-107,
 * G-108, G-109). Número que o dono pode querer mudar mora em arquivo revisado, nunca fixo no código; arquivo inválido ou incompleto
 * derruba o boot com a lista de TODOS os problemas, como os de canais (G-79) e os dos provedores de vídeo.
 *
 * O que é dinheiro não está aqui: os três tetos (`ai.video_max_cents`, `ai.daily_cap_cents`, `ai.cost_per_product_cap_micros`) vivem
 * na tabela `limits`, definidos pelo dono com a passkey (P8); sem eles nenhum vídeo é gerado (INV-011).
 */
import { readFileSync } from 'node:fs';
import { VideoProviderId } from '@homefy/contracts';
import {
  HOOKS_PER_CONCEPT,
  MAX_CONCEPTS_PER_BRIEF,
  MIN_ROUND_CONCEPTS,
} from '@homefy/contracts/agents';
import { parse } from 'yaml';
import { z } from 'zod';
import { knowledgePath } from '../lib/resources';

export class CreativesConfigError extends Error {
  readonly problems: string[];
  constructor(problems: string[]) {
    super(`parâmetros de criativos inválidos:\n  - ${problems.join('\n  - ')}`);
    this.name = 'CreativesConfigError';
    this.problems = problems;
  }
}

const strict = z.strictObject;
const Percent = z.number().int().min(0).max(100);

export const CreativesConfig = strict({
  version: z.literal(1),
  /** O tamanho da primeira rodada de cada produto (G-101) e quanto o cartão da rodada espera o dono (ADR-043). */
  round: strict({
    concepts: z.number().int().min(MIN_ROUND_CONCEPTS).max(MAX_CONCEPTS_PER_BRIEF),
    /** O contrato do brief exige exatamente este número de ganchos de tipos diferentes por conceito. */
    hooks_per_concept: z.literal(HOOKS_PER_CONCEPT),
    /** Quanto a proposta da rodada espera pela política e pelo cartão do dono antes de vencer; vencida, nenhum vídeo é gerado (INV-011). */
    proposal_ttl_hours: z
      .number()
      .int()
      .min(1)
      .max(24 * 14),
  }),
  /** Começar uma rodada logo depois de `page.published`, sem o dono pedir (G-107). */
  autostart_after_publish: z.boolean(),
  /** O provedor quando o pedido não diz qual (o falso nunca é o padrão do arquivo: ele só existe com conectores falsos). */
  default_provider: VideoProviderId.refine((id) => id !== 'fake', {
    message: 'o provedor falso só existe com conectores falsos: o padrão é kling, veo ou dreamina',
  }),
  /** Menos aprovados do que isto e o produto fica em CREATIVE_REVIEW (G-108). */
  min_approved_for_test: z
    .number()
    .int()
    .min(1)
    .max(MAX_CONCEPTS_PER_BRIEF * HOOKS_PER_CONCEPT),
  video: strict({
    /** Quanto tempo o pedido de um vídeo espera pela política, pelo cartão (se a regra pedir) e pelo executor. */
    proposal_ttl_hours: z
      .number()
      .int()
      .min(1)
      .max(24 * 14),
  }),
  /** Os limiares das checagens automáticas (`creatives/checks.ts`, T-509). */
  checks: strict({
    video_codecs: z.array(z.string().regex(/^[a-z0-9]{4}$/, 'tipo de amostra de 4 letras')).min(1),
    aspect: strict({
      width: z.number().int().min(1).max(100),
      height: z.number().int().min(1).max(100),
      tolerance_pct: z.number().min(0).max(25),
    }),
    duration: strict({ tolerance_seconds: z.number().min(0).max(30) }),
    size: strict({
      min_bytes: z.number().int().min(0),
      max_bytes: z.number().int().min(1),
    }),
    audio: strict({ required_when_voice: z.boolean() }),
  }),
  /** O Auditor de cada vídeo: com que pausas tenta de novo, por quanto tempo as tentativas contam e quando uma tarefa parada conta como morta (G-131). */
  audit: strict({
    /** A pausa antes de cada nova tentativa depois de uma que falhou; as tentativas são a primeira mais uma por pausa. */
    retry_after_seconds: z.array(z.number().int().min(0).max(86_400)).max(9),
    /** Só as tentativas desta janela contam para o limite: passada ela, o Alfred tenta de novo sozinho. */
    window_hours: z.number().int().min(1).max(168),
    stale_after_minutes: z.number().int().min(1).max(240),
  }),
  /** Quem revisa o quê (G-109). */
  sampling: strict({
    first_per_category: z.number().int().min(0).max(1000),
    sample_pct: Percent,
    escalate_if_rejected_pct: Percent,
    escalate_window: z.number().int().min(1).max(1000),
  }),
}).superRefine((config, ctx) => {
  if (config.checks.size.min_bytes >= config.checks.size.max_bytes) {
    ctx.addIssue({
      code: 'custom',
      path: ['checks', 'size'],
      message: 'min_bytes precisa ser menor que max_bytes',
    });
  }
  if (config.min_approved_for_test > config.round.concepts * config.round.hooks_per_concept) {
    ctx.addIssue({
      code: 'custom',
      path: ['min_approved_for_test'],
      message: `a rodada de ${config.round.concepts} conceitos tem ${config.round.concepts * config.round.hooks_per_concept} vídeos: não dá para exigir mais aprovados do que isso`,
    });
  }
});
export type CreativesConfig = z.infer<typeof CreativesConfig>;

export function parseCreativesConfig(text: string, label = 'creatives.yaml'): CreativesConfig {
  let document: unknown;
  try {
    document = parse(text);
  } catch (error) {
    throw new CreativesConfigError([
      `${label}: YAML inválido (${error instanceof Error ? error.message.split('\n')[0] : 'erro'})`,
    ]);
  }
  const parsed = CreativesConfig.safeParse(document);
  if (!parsed.success) {
    throw new CreativesConfigError(
      parsed.error.issues.map((i) => `${label}: ${i.path.join('.') || '(raiz)'}: ${i.message}`),
    );
  }
  return parsed.data;
}

export function loadCreativesConfig(
  file: string = knowledgePath('ops', 'creatives.yaml'),
): CreativesConfig {
  let text: string;
  try {
    text = readFileSync(file, 'utf8');
  } catch (error) {
    throw new CreativesConfigError([
      `${file}: não consegui ler (${error instanceof Error ? error.message.split('\n')[0] : 'erro'})`,
    ]);
  }
  return parseCreativesConfig(text, file);
}
