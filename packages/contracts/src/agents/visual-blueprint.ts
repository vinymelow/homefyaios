/**
 * O roteiro visual da página (M5b, T-531; ADR-046 pontos 1 e 2; HANDOFF §10): a saída do A3 que diz QUE ativos a página precisa (imagem,
 * infográfico, GIF), onde entram, e de que referência REAL do produto partem. Mora dentro do `CopyDoc` (`visual_blueprint`), não é um
 * artefato à parte.
 *
 * Fidelidade (HANDOFF §10.4): um item sem referência suficiente NÃO é gerado: fica `reference: null` e vira um pedido ao dono (o executor
 * só recebe item com referência). Todo item cita os fatos que o sustentam (INV-020), e o texto que vai na imagem (infográfico) só pode ter o
 * que os fatos dizem: medida ou certificação inventada é erro, conferido pelo validador do A3.
 */
import { z } from 'zod';
import { PageSection } from './html-fragment';

const strict = z.strictObject;

/** O que se gera por IA na página. O vídeo de demonstração da página fica para depois (provedor de vídeo, ADR-041). */
export const VISUAL_KINDS = ['image', 'infographic', 'gif'] as const;
export const VisualKind = z.enum(VISUAL_KINDS);
export type VisualKind = z.infer<typeof VisualKind>;

/** O papel da referência real do produto de que o ativo parte (o mesmo vocabulário do `images_used` do A4). */
export const REFERENCE_ROLES = ['packshot', 'in_use', 'detail', 'in_scale'] as const;

/** No máximo de ativos por página: cada um custa dinheiro, e o teto é do dono. */
export const MAX_VISUAL_ITEMS = 8;

export const VisualItem = strict({
  /** `v1`, `v2`…: estável pela ordem do roteiro. */
  slot: z.string().regex(/^v[1-9][0-9]?$/),
  kind: VisualKind,
  /** A seção da página onde o ativo entra. */
  section: PageSection,
  /** Para que serve, em uma frase (o dono lê no cartão). */
  purpose: z.string().min(1).max(200),
  width: z.number().int().min(256).max(4096),
  height: z.number().int().min(256).max(4096),
  /** Texto alternativo (alt-text): o que a imagem mostra, em palavras simples, sem promessa. */
  alt: z.string().min(1).max(125),
  /** A variante do produto que o ativo mostra (`null` = o produto em geral). */
  variant: z.string().min(1).max(120).nullable(),
  /** Os fatos que sustentam o ativo (INV-020). */
  fact_ids: z.array(z.uuid()).min(1, 'sem fato, sem ativo'),
  /** A mídia REAL do produto de que parte; `null` = falta referência: o item vira pedido ao dono e nada é gerado. */
  reference: strict({
    url: z.string().max(2000),
    role: z.enum(REFERENCE_ROLES),
  }).nullable(),
  /** O texto que vai na imagem (só infográfico): tem de sair dos fatos; `null` nos demais. */
  text_on_image: z.string().min(1).max(120).nullable(),
});
export type VisualItem = z.infer<typeof VisualItem>;

export const VisualBlueprint = z
  .array(VisualItem)
  .max(MAX_VISUAL_ITEMS)
  .superRefine((items, ctx) => {
    const slots = new Set<string>();
    items.forEach((item, i) => {
      if (slots.has(item.slot)) {
        ctx.addIssue({ code: 'custom', path: [i, 'slot'], message: `slot repetido: ${item.slot}` });
      }
      slots.add(item.slot);
      if (item.kind !== 'infographic' && item.text_on_image !== null) {
        ctx.addIssue({
          code: 'custom',
          path: [i, 'text_on_image'],
          message: 'só o infográfico leva texto na imagem',
        });
      }
      if (item.kind === 'infographic' && item.text_on_image === null) {
        ctx.addIssue({
          code: 'custom',
          path: [i, 'text_on_image'],
          message: 'o infográfico precisa dizer o texto que leva (tirado dos fatos)',
        });
      }
    });
  });
export type VisualBlueprint = z.infer<typeof VisualBlueprint>;

/** Os itens que o executor pode gerar (têm referência real) e os que viram pedido ao dono (sem referência). */
export function splitBlueprint(items: readonly VisualItem[]): {
  generable: VisualItem[];
  needsReference: VisualItem[];
} {
  return {
    generable: items.filter((i) => i.reference !== null),
    needsReference: items.filter((i) => i.reference === null),
  };
}
