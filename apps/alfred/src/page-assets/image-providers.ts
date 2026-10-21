/**
 * A configuração dos provedores de imagem (`knowledge/ops/image-providers.yaml`; ADR-046 ponto 4). Mora em `page-assets/` e não em
 * `connectors/` porque é só leitura de arquivo, sem credencial nem rede: o orquestrador a usa para ESTIMAR (sem credencial) e o X5 a usa
 * para conferir de novo ao executar. Preço, limite e licença vivem em arquivo, nunca fixos no código. Arquivo inválido derruba o boot
 * com a lista completa dos problemas. `commercial_use_ok` dos provedores de verdade nasce FALSO e só o dono o muda (P-09).
 */
import { readFileSync } from 'node:fs';
import { IMAGE_PROVIDER_IDS, type ImageProviderId } from '@homefy/contracts';
import { parse } from 'yaml';
import { z } from 'zod';
import { knowledgePath } from '../lib/resources';

export class ImageProvidersError extends Error {
  readonly problems: string[];
  constructor(problems: string[]) {
    super(`provedores de imagem inválidos:\n  - ${problems.join('\n  - ')}`);
    this.name = 'ImageProvidersError';
    this.problems = problems;
  }
}

export const ImageProviderConfig = z.strictObject({
  /** A licença de uso comercial foi lida e confirmada pelo dono (P-09). O X5 recusa o provedor com `false`. */
  commercial_use_ok: z.boolean(),
  /** Preço e formato foram conferidos numa chamada de verdade. */
  verified: z.boolean(),
  price_per_image_usd_micros: z.number().int().min(1).max(10_000_000),
  /** O maior `largura × altura` que o provedor aceita numa chamada. */
  max_pixels: z.number().int().min(65_536).max(67_108_864),
  options: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).default({}),
});
export type ImageProviderConfig = z.infer<typeof ImageProviderConfig>;

const File = z.strictObject({
  version: z.literal(1),
  providers: z.record(z.string(), ImageProviderConfig),
});

/** Os provedores do arquivo, por id. */
export class ImageProviderCatalog {
  readonly #byId: ReadonlyMap<ImageProviderId, ImageProviderConfig>;
  constructor(byId: ReadonlyMap<ImageProviderId, ImageProviderConfig>) {
    this.#byId = byId;
  }
  has(id: string): id is ImageProviderId {
    return this.#byId.has(id as ImageProviderId);
  }
  get(id: ImageProviderId): ImageProviderConfig {
    const found = this.#byId.get(id);
    if (!found) throw new ImageProvidersError([`o provedor "${id}" não está no arquivo`]);
    return found;
  }
  ids(): ImageProviderId[] {
    return [...this.#byId.keys()];
  }
}

export function parseImageProviders(text: string): ImageProviderCatalog {
  let doc: unknown;
  try {
    doc = parse(text);
  } catch (error) {
    throw new ImageProvidersError([
      `YAML inválido (${error instanceof Error ? error.message.split('\n')[0] : 'erro'})`,
    ]);
  }
  const parsed = File.safeParse(doc);
  if (!parsed.success) {
    throw new ImageProvidersError(
      parsed.error.issues.map((i) => `${i.path.join('.') || '(raiz)'}: ${i.message}`),
    );
  }
  const problems: string[] = [];
  const byId = new Map<ImageProviderId, ImageProviderConfig>();
  for (const [id, config] of Object.entries(parsed.data.providers)) {
    if (!(IMAGE_PROVIDER_IDS as readonly string[]).includes(id)) {
      problems.push(`provedor desconhecido: "${id}"`);
      continue;
    }
    byId.set(id as ImageProviderId, config);
  }
  if (problems.length > 0) throw new ImageProvidersError(problems);
  return new ImageProviderCatalog(byId);
}

export function loadImageProviders(
  path = knowledgePath('ops/image-providers.yaml'),
): ImageProviderCatalog {
  return parseImageProviders(readFileSync(path, 'utf8'));
}

/** O preço de UMA imagem, em micro-dólares inteiros (INV-010). Função pura sobre a configuração. */
export const estimateImageMicros = (config: ImageProviderConfig): number =>
  config.price_per_image_usd_micros;

/** O tamanho pedido cabe no que o provedor aceita? */
export const sizeFits = (config: ImageProviderConfig, width: number, height: number): boolean =>
  width * height <= config.max_pixels;
