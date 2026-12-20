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
  // ADR-074: a lista dos posts publicados.
  posts: z.strictObject({
    sync_every_minutes: z
      .number()
      .int()
      .min(15)
      .max(1440)
      .refine((n) => 1440 % n === 0, 'precisa dividir 1440 (o dia em minutos)'),
    sync_minute_offset: z.number().int().min(0).max(59),
    per_platform: z.number().int().min(1).max(50),
    list_days: z.number().int().min(1).max(365),
  }),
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

/** Os horários `HH:MM` da leitura dos posts no dia (ADR-074), a partir de `posts.sync_every_minutes` e do deslocamento. */
export function postsSyncTimes(config: SocialConfig): string[] {
  const { sync_every_minutes: every, sync_minute_offset: offset } = config.posts;
  const out: string[] = [];
  for (let m = offset % every; m < 1440; m += every) {
    out.push(`${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`);
  }
  return out;
}

export function loadSocialConfig(file = knowledgePath('ops', 'social.yaml')): SocialConfig {
  return parseSocialConfig(readFileSync(file, 'utf8'));
}
