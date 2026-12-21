/**
 * Os parâmetros do comentário que vira DM (M15; ADR-073 ponto 7), de `knowledge/ops/social.yaml`: as variantes da palavra, o texto da DM, a
 * resposta pública, o teto diário, a janela e o molde do link. Parâmetro vive em arquivo, nunca fixo no código; arquivo inválido impede o boot
 * (INV-011). A janela nunca passa de 7 dias, o limite da Meta para responder a um comentário com mensagem privada.
 */
import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import { z } from 'zod';
import { knowledgePath } from '../lib/resources';
import { normalizeComment } from './keyword';

/** O limite da Meta: uma resposta privada a um comentário só até 7 dias depois dele (ADR-073, Contexto). */
export const META_PRIVATE_REPLY_MAX_DAYS = 7;

const Keyword = z
  .string()
  .min(1)
  .max(40)
  .refine((k) => normalizeComment(k) === k, {
    message: 'a variante precisa estar normalizada (minúsculas, sem acento nem pontuação)',
  });

const SocialFile = z.strictObject({
  keywords: z.array(Keyword).min(1).max(20),
  dm_text: z
    .string()
    .min(8)
    .max(500)
    .refine((t) => t.includes('{link}'), { message: 'o texto da DM precisa de {link}' })
    .refine((t) => !/\{(?!link\})[^}]*\}/.test(t), {
      message: 'o único marcador aceito é {link}',
    }),
  public_reply: z.strictObject({
    enabled: z.boolean(),
    text: z.string().min(1).max(200),
  }),
  daily_dm_cap: z.number().int().min(1).max(5_000),
  window_days: z.number().int().min(1).max(META_PRIVATE_REPLY_MAX_DAYS),
  /** Quantas publicações recentes da conta o X6 olha para achar o id de um Reel colado só pelo link (G-243). */
  resolve_scan_limit: z.number().int().min(10).max(1_000),
  /** O briefing avisa quando a mesma falha se repete este número de dias seguidos (T-1610). */
  briefing_repeat_days: z.number().int().min(2).max(14),
  link_template: z
    .string()
    .min(20)
    .max(400)
    .refine((t) => t.startsWith('https://'), { message: 'o link precisa ser https' })
    .refine((t) => t.includes('{handle}'), { message: 'o molde do link precisa de {handle}' })
    .refine((t) => !/\{(?!(handle|source|content)\})[^}]*\}/.test(t), {
      message: 'os marcadores aceitos são {handle}, {source} e {content}',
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
      `social.yaml: YAML inválido (${error instanceof Error ? error.message.split('\n')[0] : 'erro'})`,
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

/** A UTM `utm_source` de cada plataforma (o calendário usa `instagram`; a Página, `facebook`). */
const SOURCE = { instagram: 'instagram', facebook: 'facebook' } as const;

/** O link do produto do post: o molde do arquivo com o handle do catálogo. Nunca vem do comentário (INV-004). */
export function productLinkOf(
  config: SocialConfig,
  input: {
    handle: string;
    platform: 'instagram' | 'facebook';
    postId: string;
    utmContent: string | null;
  },
): string {
  if (!/^[a-z0-9][a-z0-9-]{0,254}$/.test(input.handle)) {
    throw new SocialConfigError('handle do produto fora do formato');
  }
  return config.link_template
    .replaceAll('{handle}', input.handle)
    .replaceAll('{source}', SOURCE[input.platform])
    .replaceAll('{content}', input.utmContent ?? `${input.platform}_${input.postId}`);
}

/** O texto da DM com o link. */
export const dmTextOf = (config: SocialConfig, link: string): string =>
  config.dm_text.replaceAll('{link}', link);
