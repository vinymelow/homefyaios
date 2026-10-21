/**
 * O que o motor de ativos (`page.produce_assets`) decide ANTES de gravar qualquer linha (M5b; ADR-046 pontos 2 e 3): o roteiro visual da cópia do
 * produto, os itens que TÊM referência real, e se dá para gastar. Só lê o banco. Imagem é um reforço da página, não um requisito: o que a política
 * negaria sempre (sem provedor, sem licença, sem os tetos do dono) não bloqueia a página, só faz o passo terminar sem gerar nada e dizer por quê,
 * e nenhum dólar é gasto (INV-011).
 */
import { CopyDoc, splitBlueprint, type VisualItem } from '@homefy/contracts/agents';
import { microsToCentsCeil, type ImageProviderId } from '@homefy/contracts';
import type { Queryable } from '@homefy/db';
import type { EngineContext } from '../orchestrator/engines';
import { estimateImageMicros, sizeFits, type ImageProviderCatalog } from './image-providers';

/** Os tetos em dinheiro que autorizam o gasto com imagem (`limits`, POL-LIMITS-001) e como o dono os conhece. */
export const IMAGE_CAP_KEYS = [
  { key: 'ai.site.image_max_cents', label: 'o teto por imagem da página' },
  { key: 'ai.site.daily_cap_cents', label: 'o teto de imagens da página por dia' },
  { key: 'ai.site.per_product_cap_cents', label: 'o teto de imagens da página por produto' },
  { key: 'ai.daily_cap_cents', label: 'o teto de IA do dia' },
  { key: 'ai.cost_per_product_cap_micros', label: 'o teto de IA por produto' },
] as const;

export async function readImageCaps(db: Queryable): Promise<Map<string, number>> {
  const { rows } = await db.query<{ key: string; value: string }>(
    'SELECT key, value::text AS value FROM limits WHERE key = ANY($1::text[])',
    [IMAGE_CAP_KEYS.map((c) => c.key)],
  );
  return new Map(rows.map((r) => [r.key, Number(r.value)]));
}

export interface PlannedItem {
  item: VisualItem;
  estimateUsdMicros: number;
}

export type AssetPlan =
  | { kind: 'skip'; reason: string }
  | {
      kind: 'go';
      copyArtifactId: string;
      provider: ImageProviderId;
      items: PlannedItem[];
      /** Itens do roteiro sem referência real ou grandes demais para o provedor: não se gera aproximação (HANDOFF §10.4). */
      leftOut: number;
    };

const SKIP_TAIL = 'A página segue só com as fotos do produto.';

export async function planAssets(
  ctx: EngineContext,
  options: { provider: ImageProviderId | null; catalog: ImageProviderCatalog },
): Promise<AssetPlan> {
  const ref = [...ctx.inputs].reverse().find((i) => i.kind === 'copy');
  if (!ref)
    return { kind: 'skip', reason: `Não há cópia para tirar o roteiro visual. ${SKIP_TAIL}` };
  const { rows } = await ctx.tx.query<{ content: unknown; product_id: string | null }>(
    `SELECT content, product_id FROM artifacts WHERE id = $1 AND kind = 'copy'`,
    [ref.artifactId],
  );
  const copy = CopyDoc.safeParse(rows[0]?.content);
  if (!rows[0] || rows[0].product_id !== ctx.run.subjectId || !copy.success) {
    return {
      kind: 'skip',
      reason: `A cópia não está legível para tirar o roteiro visual. ${SKIP_TAIL}`,
    };
  }
  const { generable, needsReference } = splitBlueprint(copy.data.visual_blueprint);
  if (generable.length === 0) {
    return {
      kind: 'skip',
      reason:
        needsReference.length > 0
          ? `O roteiro visual tem ${needsReference.length} ${needsReference.length === 1 ? 'item' : 'itens'}, mas nenhum com foto real do produto de onde partir: não gero aproximação. ${SKIP_TAIL}`
          : `O roteiro visual não pede nenhuma imagem. ${SKIP_TAIL}`,
    };
  }
  const { provider, catalog } = options;
  if (provider === null) {
    return {
      kind: 'skip',
      reason: `Nenhum provedor de imagem está configurado (IMAGE_PROVIDER): nada é gerado nem gasto. ${SKIP_TAIL}`,
    };
  }
  if (!catalog.has(provider)) {
    return {
      kind: 'skip',
      reason: `O provedor de imagem ${provider} não está no arquivo de provedores. ${SKIP_TAIL}`,
    };
  }
  const config = catalog.get(provider);
  if (!config.commercial_use_ok) {
    return {
      kind: 'skip',
      reason: `O provedor de imagem ${provider} ainda não tem o uso comercial confirmado por você (pendência P-09): nada é gerado nem gasto. ${SKIP_TAIL}`,
    };
  }
  const caps = await readImageCaps(ctx.tx);
  const missing = IMAGE_CAP_KEYS.filter((c) => !caps.has(c.key)).map((c) => c.label);
  if (missing.length > 0) {
    return {
      kind: 'skip',
      reason: `Defina ${missing.join(', ')} no painel (com a passkey) para gerar imagens: sem os tetos nada é gerado nem gasto. ${SKIP_TAIL}`,
    };
  }
  const estimate = estimateImageMicros(config);
  const perImageCents = caps.get('ai.site.image_max_cents') as number;
  if (microsToCentsCeil(estimate) > perImageCents) {
    return {
      kind: 'skip',
      reason: `O teto por imagem da página (${perImageCents} centavos) não cobre o preço de ${provider}: nada é gerado nem gasto. ${SKIP_TAIL}`,
    };
  }
  const fits = generable.filter((i) => sizeFits(config, i.width, i.height));
  if (fits.length === 0) {
    return {
      kind: 'skip',
      reason: `Nenhum item cabe no tamanho que ${provider} gera. ${SKIP_TAIL}`,
    };
  }
  return {
    kind: 'go',
    copyArtifactId: ref.artifactId,
    provider,
    items: fits.map((item) => ({ item, estimateUsdMicros: estimate })),
    leftOut: needsReference.length + (generable.length - fits.length),
  };
}
