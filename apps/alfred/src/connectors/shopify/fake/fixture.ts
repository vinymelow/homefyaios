/**
 * O catálogo da Shopify FALSA: 68 produtos SINTÉTICOS (IMPLEMENTATION.md §15.2: "uma 'Shopify' com os 68 produtos
 * anonimizados"). Nenhum deles é da loja real; nomes, preços, estoques e datas saem de uma sequência determinística, então
 * o mesmo código gera sempre o mesmo catálogo e os testes podem contar com ele.
 *
 * A composição imita o retrato da loja que o Blueprint e a Especificação descrevem, e cada número abaixo é uma PROPRIEDADE
 * DESTA FIXTURE, não um dado da loja real (RECONCILIATION.md C-13: o M1 mede a loja real e reporta o que achar):
 *   68 produtos = 66 ativos + 2 rascunhos;
 *   26 sem `descriptionHtml` (os 2 rascunhos e 24 ativos): a pendência "sem HTML" do Pipeline;
 *   29 sem `description` em texto: aqueles 26 mais 3 páginas que só têm uma imagem (têm HTML, não têm texto);
 *   um produto com 12 variantes, para exercitar a paginação de variantes (a consulta traz 10 por vez).
 */

export interface FixtureVariant {
  numericId: number;
  inventoryItemNumericId: number;
  sku: string | null;
  title: string;
  /** Dólares com até duas casas, como a Shopify devolve (`"19.99"`). */
  price: string;
  inventoryQuantity: number | null;
}

export interface FixtureProduct {
  numericId: number;
  handle: string;
  title: string;
  status: 'ACTIVE' | 'DRAFT' | 'ARCHIVED';
  productType: string;
  vendor: string;
  tags: string[];
  description: string;
  descriptionHtml: string;
  createdAt: string;
  updatedAt: string;
  seoTitle: string | null;
  seoDescription: string | null;
  mediaCount: number;
  variants: FixtureVariant[];
}

export const FIXTURE_TITLES: readonly string[] = [
  'Collapsible Silicone Colander',
  'Magnetic Knife Strip',
  'Stackable Drawer Organizer Set',
  'Under-Shelf Storage Basket',
  'Over-the-Door Hook Rack',
  'Bamboo Cutlery Tray',
  'Expandable Spice Rack',
  'Rotating Cosmetic Organizer',
  'Vacuum Storage Bags 8-Pack',
  'Foldable Laundry Basket',
  'Silicone Stretch Lids 6-Pack',
  'Adjustable Shelf Dividers',
  'Clear Pantry Canisters',
  'Wall-Mounted Mail Organizer',
  'No-Drill Shower Caddy',
  'Pull-Out Cabinet Organizer',
  'Hanging Closet Shelves',
  'Stackable Shoe Rack',
  'Cord Management Box',
  'Self-Adhesive Hooks 30-Pack',
  'Foldable Dish Drying Rack',
  'Sink Caddy with Drain Tray',
  'Reusable Food Storage Bags',
  'Compact Salad Spinner',
  'Fresh Herb Keeper',
  'Oil Dispenser Bottle Set',
  'Magnetic Measuring Cups',
  'Heavy Duty Garlic Press',
  'Smooth Edge Can Opener',
  'Cutting Board with Juice Groove',
  'Over-Sink Cutting Board',
  'Tiered Fruit Basket',
  'Bamboo Bread Box',
  'Tea Infuser Set',
  'Airtight Coffee Canister',
  'Cold Brew Pitcher',
  'Insulated Lunch Bag',
  'Bento Lunch Box',
  'Glass Meal Prep Containers',
  'Stainless Steel Straws Kit',
  'Under-Cabinet Wine Glass Rack',
  'Compact Bar Cart',
  'Silicone Ice Cube Trays',
  'Cocktail Shaker Set',
  'Linen Table Runner',
  'Woven Placemats Set',
  'Brass Napkin Rings',
  'Candle Holder Set',
  'Flameless LED Candles',
  'Picture Ledge Shelf',
  'Floating Shelf Duo',
  'Woven Storage Basket',
  'Knit Throw Blanket',
  'Velvet Cushion Cover',
  'Blackout Curtain Clips',
  'Door Draft Stopper',
  'Non-Slip Rug Pad',
  'Coir Welcome Mat',
  'Tiered Plant Stand',
  'Self-Watering Planter',
  'Macrame Hanging Planter',
  'Garden Tool Caddy',
  'Outdoor String Lights',
  'Memory Foam Bath Mat',
  'Touchless Soap Dispenser',
  'Wall Toothbrush Holder',
  'Matte Black Towel Ring',
  'Free-Standing Toilet Paper Stand',
];

const TYPES = ['Kitchen', 'Storage', 'Decor', 'Bath', 'Garden'] as const;
const VENDORS = ['Sample Supplier A', 'Sample Supplier B', 'Sample Supplier C'] as const;

/** Índices (base 0) dos produtos que são rascunho, dos ativos sem HTML e dos que só têm uma imagem. */
export const FIXTURE_DRAFT_INDEXES: readonly number[] = [66, 67];
export const FIXTURE_NO_HTML_ACTIVE_INDEXES: readonly number[] = [
  2, 5, 8, 11, 14, 17, 20, 23, 26, 29, 32, 35, 38, 41, 44, 47, 50, 53, 56, 59, 62, 63, 64, 65,
];
export const FIXTURE_IMAGE_ONLY_INDEXES: readonly number[] = [3, 30, 60];
/** O produto com mais variantes do que a primeira fatia da consulta. */
export const FIXTURE_MANY_VARIANTS_INDEX = 7;
export const FIXTURE_MANY_VARIANTS = 12;

/** Gerador congruencial: o mesmo `seed` produz sempre a mesma sequência. */
function lcg(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x1_0000_0000;
  };
}

const money = (cents: number): string =>
  `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, '0')}`;

const ISO_BASE = Date.UTC(2025, 10, 1, 15, 0, 0); // 2025-11-01T15:00:00Z
const DAY = 86_400_000;

export function buildFixtureProducts(): FixtureProduct[] {
  const rand = lcg(20261008);
  const products: FixtureProduct[] = [];
  const draft = new Set(FIXTURE_DRAFT_INDEXES);
  const noHtml = new Set([...FIXTURE_DRAFT_INDEXES, ...FIXTURE_NO_HTML_ACTIVE_INDEXES]);
  const imageOnly = new Set(FIXTURE_IMAGE_ONLY_INDEXES);

  FIXTURE_TITLES.forEach((title, index) => {
    const numericId = 8_100_000_000_001 + index;
    const handle = title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '');
    const type = TYPES[index % TYPES.length] as string;
    const vendor = VENDORS[index % VENDORS.length] as string;

    const variantCount =
      index === FIXTURE_MANY_VARIANTS_INDEX
        ? FIXTURE_MANY_VARIANTS
        : index % 5 === 0
          ? 3
          : index % 3 === 0
            ? 2
            : 1;
    const basePriceCents = 1_299 + Math.floor(rand() * 6_700);
    const variants: FixtureVariant[] = Array.from({ length: variantCount }, (_, v) => {
      const numeric = 41_000_000_000_001 + index * 100 + v;
      return {
        numericId: numeric,
        inventoryItemNumericId: 43_000_000_000_001 + index * 100 + v,
        sku:
          variantCount === 1 && index % 11 === 0
            ? null
            : `SMP-${String(index + 1).padStart(3, '0')}-${v + 1}`,
        title: variantCount === 1 ? 'Default Title' : `Option ${v + 1}`,
        price: money(basePriceCents + v * 200),
        inventoryQuantity: index % 17 === 0 ? 0 : Math.floor(rand() * 250),
      };
    });

    const text = `${title}. A practical addition to everyday routines at home.`;
    let description = text;
    let descriptionHtml = `<p>${text}</p><ul><li>Easy to use</li><li>Easy to clean</li></ul>`;
    if (noHtml.has(index)) {
      description = '';
      descriptionHtml = '';
    } else if (imageOnly.has(index)) {
      description = '';
      descriptionHtml = `<p><img src="https://cdn.shopify.com/s/files/1/0000/0000/files/sample-${index + 1}.jpg" alt=""></p>`;
    }

    const created = ISO_BASE + index * DAY;
    products.push({
      numericId,
      handle,
      title,
      status: draft.has(index) ? 'DRAFT' : 'ACTIVE',
      productType: type,
      vendor,
      tags: [type.toLowerCase(), index % 2 === 0 ? 'bestseller' : 'new'],
      description,
      descriptionHtml,
      createdAt: new Date(created).toISOString(),
      updatedAt: new Date(created + 3 * DAY).toISOString(),
      seoTitle: noHtml.has(index) ? null : title,
      seoDescription: noHtml.has(index) ? null : text,
      mediaCount: 1 + (index % 6),
      variants,
    });
  });
  return products;
}
