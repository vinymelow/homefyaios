/**
 * A configuração dos provedores de vídeo (`knowledge/ops/video-providers.yaml`; ADR-041, pontos 5 e 11). Mora em `creatives/` e
 * não em `connectors/` porque é só leitura de arquivo, sem credencial nem rede: o runtime dos agentes a usa (G-112) e o código dos
 * agentes não importa nada de `connectors/**` (INV-001, `test/security/agents-env.test.ts`). Preço, limites de duração,
 * licença e endereço vivem em arquivo, nunca fixos no código: o orquestrador lê só a estimativa (sem credencial) e o X5 as usa para
 * conferir de novo ao executar. Arquivo inválido derruba o boot com a lista completa dos problemas, como os de canais (G-79).
 *
 * `commercial_use_ok` dos dois provedores de verdade nasce FALSO e só o dono o muda, depois de ler a licença (P3): o X5 recusa gerar
 * com um provedor que não o tem (Especificação §10.6). `verified: false` diz que preço, duração e formato vêm da documentação
 * pública e ainda não foram conferidos numa chamada de verdade.
 */
import { readFileSync } from 'node:fs';
import { VIDEO_PROVIDER_IDS, type VideoProviderId } from '@homefy/contracts';
import { parse } from 'yaml';
import { z } from 'zod';
import { knowledgePath } from '../lib/resources';

export class VideoProvidersError extends Error {
  readonly problems: string[];
  constructor(problems: string[]) {
    super(`provedores de vídeo inválidos:\n  - ${problems.join('\n  - ')}`);
    this.name = 'VideoProvidersError';
    this.problems = problems;
  }
}

const Host = z
  .string()
  .regex(
    /^\.?[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/,
    'nome de host (um ponto na frente vale para os subdomínios)',
  );

/**
 * O preço de quem cobra em CRÉDITOS (a Dreamina, ADR-050 ponto 5): o dono informa quanto vale um crédito no plano dele (o valor do plano dividido
 * pelos créditos) e quantos créditos o segundo do modelo configurado custa. O preço por segundo em micro-dólares sai da conta, inteira (INV-010).
 */
export const CreditPricing = z.strictObject({
  usd_micros_per_credit: z.number().int().min(1).max(1_000_000),
  credits_per_second: z.number().int().min(1).max(100_000),
});
export type CreditPricing = z.infer<typeof CreditPricing>;

const ProviderFields = {
  /** A licença de uso comercial foi lida e confirmada pelo dono (P3). O X5 recusa o provedor com `false`. */
  commercial_use_ok: z.boolean(),
  /** Preço, duração e formato foram conferidos numa chamada de verdade. */
  verified: z.boolean(),
  min_seconds: z.number().int().min(1).max(600),
  max_seconds: z.number().int().min(1).max(600),
  /**
   * As durações que a API aceita, quando NÃO é qualquer inteiro entre o mínimo e o máximo (a Kling aceita 5 ou 10 s; o Veo, 4, 6 ou 8 s).
   * Em ordem crescente, e o primeiro e o último valem `min_seconds` e `max_seconds`. Sem a lista, vale todo inteiro do intervalo.
   */
  allowed_seconds: z.array(z.number().int().min(1).max(600)).min(1).max(30).optional(),
  /** `https://…` (a origem do provedor), ou `null` no provedor falso de processo e no que fala por CLI (a Dreamina). */
  base_url: z.string().url().nullable(),
  /** De onde o vídeo pode ser baixado (o endereço que o provedor devolve é não confiável, INV-004). `.x.com` vale para os subdomínios. */
  download_hosts: z.array(Host).max(20),
  /** O que é só deste provedor (modelo, modo, `image_to_video`...). */
  options: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).default({}),
};

function durationProblems(
  c: { min_seconds: number; max_seconds: number; allowed_seconds?: number[] | undefined },
  ctx: z.RefinementCtx,
): void {
  if (c.max_seconds < c.min_seconds) {
    ctx.addIssue({ code: 'custom', message: 'max_seconds menor que min_seconds' });
  }
  const list = c.allowed_seconds;
  if (list === undefined) return;
  const sorted = list.every((value, i) => i === 0 || value > (list[i - 1] as number));
  if (!sorted) {
    ctx.addIssue({
      code: 'custom',
      path: ['allowed_seconds'],
      message: 'precisa estar em ordem crescente e sem repetição',
    });
  } else if (list[0] !== c.min_seconds || list[list.length - 1] !== c.max_seconds) {
    ctx.addIssue({
      code: 'custom',
      path: ['allowed_seconds'],
      message: 'o primeiro e o último valor precisam ser min_seconds e max_seconds',
    });
  }
}

/** A configuração de um provedor como o código a usa: sempre com o preço por segundo em micro-dólares (dado ou calculado dos créditos). */
export const ProviderConfig = z
  .strictObject({
    ...ProviderFields,
    price_per_second_usd_micros: z.number().int().min(1).max(10_000_000),
    /** Só de quem cobra em créditos: de onde o preço por segundo saiu. */
    credits: CreditPricing.optional(),
  })
  .superRefine((c, ctx) => {
    durationProblems(c, ctx);
    if (
      c.credits !== undefined &&
      c.credits.usd_micros_per_credit * c.credits.credits_per_second !==
        c.price_per_second_usd_micros
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['price_per_second_usd_micros'],
        message: 'precisa ser credits_per_second × usd_micros_per_credit',
      });
    }
  });
export type ProviderConfig = z.infer<typeof ProviderConfig>;

/**
 * Como o arquivo escreve um provedor: o preço por segundo em micro-dólares OU o preço em créditos (`credits`), nunca os dois. O arquivo vira
 * `ProviderConfig` com o preço por segundo calculado (créditos por segundo × micro-dólares por crédito, inteiro).
 */
const ProviderEntry = z
  .strictObject({
    ...ProviderFields,
    price_per_second_usd_micros: z.number().int().min(1).max(10_000_000).optional(),
    credits: CreditPricing.optional(),
  })
  .superRefine((c, ctx) => {
    durationProblems(c, ctx);
    if ((c.price_per_second_usd_micros === undefined) === (c.credits === undefined)) {
      ctx.addIssue({
        code: 'custom',
        message:
          'informe price_per_second_usd_micros OU credits (o preço em créditos), um dos dois',
      });
    } else if (
      c.credits !== undefined &&
      c.credits.usd_micros_per_credit * c.credits.credits_per_second > 10_000_000
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['credits'],
        message:
          'o preço por segundo passa de US$ 10 (créditos por segundo × micro-dólares por crédito)',
      });
    }
  })
  .transform(({ price_per_second_usd_micros, credits, ...rest }): ProviderConfig => ({
    ...rest,
    price_per_second_usd_micros:
      price_per_second_usd_micros ??
      (credits as CreditPricing).usd_micros_per_credit *
        (credits as CreditPricing).credits_per_second,
    ...(credits === undefined ? {} : { credits }),
  }));

/** As durações que o provedor aceita, da menor para a maior (a lista, ou todo inteiro do intervalo). */
export function allowedSeconds(config: ProviderConfig): number[] {
  if (config.allowed_seconds !== undefined) return [...config.allowed_seconds];
  return Array.from(
    { length: config.max_seconds - config.min_seconds + 1 },
    (_, i) => config.min_seconds + i,
  );
}

/** O provedor faz vídeo a partir da foto do produto? (Falso até o dono conferir que a proporção do resultado serve, ADR-041.) */
export const supportsImageToVideo = (config: ProviderConfig): boolean =>
  config.options.image_to_video === true;

const FileSchema = z.strictObject({
  version: z.literal(1),
  providers: z.strictObject({
    kling: ProviderEntry,
    veo: ProviderEntry,
    dreamina: ProviderEntry,
    fake: ProviderEntry,
  }),
});

export class VideoProviderCatalog {
  readonly #providers: Readonly<Record<VideoProviderId, ProviderConfig>>;

  constructor(providers: Readonly<Record<VideoProviderId, ProviderConfig>>) {
    this.#providers = providers;
  }

  ids(): readonly VideoProviderId[] {
    return VIDEO_PROVIDER_IDS;
  }

  get(id: VideoProviderId): ProviderConfig {
    return this.#providers[id];
  }

  /** O mesmo catálogo com o endereço de um provedor trocado (a pilha de testes aponta o Kling e o Veo para o `fake-video`). */
  withBaseUrl(id: VideoProviderId, baseUrl: string): VideoProviderCatalog {
    return new VideoProviderCatalog({
      ...this.#providers,
      [id]: { ...this.#providers[id], base_url: baseUrl },
    });
  }
}

export function parseVideoProviders(
  text: string,
  label = 'video-providers.yaml',
): VideoProviderCatalog {
  let document: unknown;
  try {
    document = parse(text);
  } catch (error) {
    throw new VideoProvidersError([
      `${label}: YAML inválido (${error instanceof Error ? error.message.split('\n')[0] : 'erro'})`,
    ]);
  }
  const parsed = FileSchema.safeParse(document);
  const problems: string[] = [];
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      problems.push(`${label}: ${issue.path.join('.') || '(raiz)'}: ${issue.message}`);
    }
    throw new VideoProvidersError(problems);
  }
  for (const id of ['kling', 'veo'] as const) {
    const config = parsed.data.providers[id];
    if (config.base_url === null || !config.base_url.startsWith('https://')) {
      problems.push(
        `${label}: providers.${id}.base_url precisa ser um endereço https (a chave viaja nele)`,
      );
    }
    if (config.download_hosts.length === 0) {
      problems.push(
        `${label}: providers.${id}.download_hosts não pode ser vazio (sem ele nenhum vídeo seria baixado)`,
      );
    }
  }
  const dreamina = parsed.data.providers.dreamina;
  if (dreamina.base_url !== null || dreamina.download_hosts.length > 0) {
    problems.push(
      `${label}: providers.dreamina fala pela CLI do executor: base_url deve ser null e download_hosts, vazio`,
    );
  }
  if (dreamina.credits === undefined) {
    problems.push(
      `${label}: providers.dreamina cobra em créditos: informe credits (usd_micros_per_credit e credits_per_second)`,
    );
  }
  for (const key of ['model', 'resolution'] as const) {
    if (typeof dreamina.options[key] !== 'string') {
      problems.push(
        `${label}: providers.dreamina.options.${key} é obrigatório (lido de \`model list\`)`,
      );
    }
  }
  if (parsed.data.providers.fake.base_url !== null) {
    problems.push(
      `${label}: providers.fake.base_url deve ser null (o provedor falso de rede usa o endereço do ambiente)`,
    );
  }
  if (problems.length > 0) throw new VideoProvidersError(problems);
  return new VideoProviderCatalog(parsed.data.providers);
}

export function loadVideoProviders(
  file: string = knowledgePath('ops', 'video-providers.yaml'),
): VideoProviderCatalog {
  let text: string;
  try {
    text = readFileSync(file, 'utf8');
  } catch (error) {
    throw new VideoProvidersError([
      `${file}: não consegui ler (${error instanceof Error ? error.message.split('\n')[0] : 'erro'})`,
    ]);
  }
  return parseVideoProviders(text, file);
}
