/**
 * Os parâmetros do comentário → direct (M15; ADR-073), vindos de `knowledge/ops/social.yaml`: as palavras, a loja, o modelo da mensagem, a UTM, o
 * prazo e o teto do dia. Parâmetro vive em arquivo, nunca fixo no código; arquivo inválido impede o boot (INV-011).
 */
import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import { z } from 'zod';
import { knowledgePath } from '../lib/resources';
import { normalizeComment } from './keyword';

const UtmValue = z.string().regex(/^[a-z0-9_-]{1,40}$/);

const SocialFile = z.strictObject({
  keywords: z
    .array(z.string().min(1).max(40))
    .min(1)
    .max(10)
    .refine((list) => list.every((k) => normalizeComment(k) === k), {
      message: 'cada palavra precisa estar já normalizada (minúsculas, sem acento nem pontuação)',
    }),
  store_url: z
    .url()
    .refine((u) => u.startsWith('https://') && !u.endsWith('/'), 'https, sem barra no fim'),
  message_template: z
    .string()
    .min(10)
    .max(600)
    .refine((t) => t.includes('{url}'), 'o modelo precisa do {url}')
    .refine(
      (t) => (t.match(/\{[^}]*\}/g) ?? []).every((m) => m === '{url}' || m === '{title}'),
      'só {title} e {url} são permitidos',
    ),
  utm: z.strictObject({ medium: UtmValue, campaign: UtmValue }),
  reply_window_hours: z.number().int().min(1).max(167),
  max_replies_per_day: z.number().int().min(1).max(5_000),
});

export type SocialConfig = z.infer<typeof SocialFile>;

export class SocialConfigError extends Error {}

export function parseSocialConfig(text: string): SocialConfig {
  let document: unknown;
  try {
    document = parse(text);
  } catch (error) {
    throw new SocialConfigError(
      `social.yaml: YAML inválido (${error instanceof Error ? (error.message.split('\n')[0] ?? 'erro') : 'erro'})`,
    );
  }
  const parsed = SocialFile.safeParse(document);
  if (!parsed.success) {
    throw new SocialConfigError(
      `social.yaml: ${parsed.error.issues.map((i) => `${i.path.join('.') || '(raiz)'}: ${i.message}`).join('; ')}`,
    );
  }
  return parsed.data;
}

export function loadSocialConfig(file = knowledgePath('ops', 'social.yaml')): SocialConfig {
  return parseSocialConfig(readFileSync(file, 'utf8'));
}
