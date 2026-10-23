/**
 * Os parâmetros do A9, Redator de Retenção (M7; G-179): mercados, rodapé obrigatório, variáveis do Klaviyo que um rascunho pode usar e a forma dos quatro
 * fluxos, vindos de `knowledge/ops/retention.yaml`. Parâmetro vive em arquivo, nunca fixo no código; arquivo inválido impede o boot (INV-011).
 */
import { readFileSync } from 'node:fs';
import { RETENTION_FLOWS, RETENTION_MARKETS } from '@homefy/contracts/agents';
import { parse } from 'yaml';
import { z } from 'zod';
import { knowledgePath } from '../lib/resources';

const Phrase = z.string().min(1).max(300);

const FlowSpec = z
  .strictObject({
    name_prefix: Phrase,
    trigger: Phrase,
    emails: z.number().int().min(1).max(6),
    wait_hours: z.array(z.number().int().min(0).max(2_880)).min(1).max(6),
    exclusions: z.array(Phrase).max(10),
    purpose: Phrase,
  })
  .refine((f) => f.wait_hours.length === f.emails, {
    message: 'wait_hours precisa ter um valor por e-mail',
    path: ['wait_hours'],
  });

const RetentionFile = z.strictObject({
  channel: z.literal('email'),
  language: z.literal('en'),
  markets: z.array(z.enum(RETENTION_MARKETS)).min(1).max(5),
  footer_required: z.array(Phrase).min(1).max(5),
  plain_text_required: z.array(Phrase).min(1).max(5),
  allowed_variables: z.array(Phrase).min(1).max(40),
  allowed_tags: z.array(z.string().min(1).max(40)).min(1).max(20),
  limits: z.strictObject({
    subject_max_chars: z.number().int().min(10).max(120),
    preview_max_chars: z.number().int().min(10).max(200),
    exclamation_max_per_email: z.number().int().min(0).max(5),
  }),
  flows: z.strictObject(
    Object.fromEntries(RETENTION_FLOWS.map((f) => [f, FlowSpec])) as Record<
      (typeof RETENTION_FLOWS)[number],
      typeof FlowSpec
    >,
  ),
});

export type RetentionConfig = z.infer<typeof RetentionFile>;
export type RetentionFlowSpec = z.infer<typeof FlowSpec>;

export class RetentionConfigError extends Error {}

export function parseRetentionConfig(text: string): RetentionConfig {
  let document: unknown;
  try {
    document = parse(text);
  } catch (error) {
    throw new RetentionConfigError(
      `retention.yaml: YAML inválido (${error instanceof Error ? error.message.split('\n')[0] : 'erro'})`,
    );
  }
  const parsed = RetentionFile.safeParse(document);
  if (!parsed.success) {
    throw new RetentionConfigError(
      `retention.yaml: ${parsed.error.issues.map((i) => `${i.path.join('.') || '(raiz)'}: ${i.message}`).join('; ')}`,
    );
  }
  return parsed.data;
}

export function loadRetentionConfig(
  file = knowledgePath('ops', 'retention.yaml'),
): RetentionConfig {
  return parseRetentionConfig(readFileSync(file, 'utf8'));
}
