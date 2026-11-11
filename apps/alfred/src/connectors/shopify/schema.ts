/**
 * O que esperamos de volta da Shopify, validado com zod (INV-004, INV-005). A resposta de uma plataforma externa é
 * dado NÃO confiável: nada daqui entra no banco nem vira instrução antes de passar por estes schemas. Cada schema lê
 * exatamente os campos de `queries.ts`.
 *
 * Duas escolhas de propósito:
 *  - Campo a mais na resposta é ignorado (a Shopify pode acrescentar), mas campo que FALTA ou muda de tipo é erro:
 *    uma sincronização que não entende o produto falha inteira em vez de gravar um espelho torto (INV-011).
 *  - `status` aceita só os três valores que o banco guarda. Um valor novo da Shopify é um sinal para atualizar o
 *    conector (e o teste de contrato), não para adivinhar.
 */
import { z } from 'zod';

const gid = (resource: string) =>
  z.string().regex(new RegExp(`^gid://shopify/${resource}/\\d+$`), `GID de ${resource} inválido`);

/** Dinheiro da Shopify é uma string decimal ("19.99"); a conversão para centavos é do normalizador. */
const MoneyString = z.string().regex(/^-?\d+(\.\d+)?$/, 'valor monetário inválido');

const IsoInstant = z.iso.datetime({ offset: true });

export const PageInfoSchema = z.object({
  hasNextPage: z.boolean(),
  endCursor: z.string().nullable(),
});

export const VariantNodeSchema = z.object({
  id: gid('ProductVariant'),
  sku: z.string().nullable(),
  title: z.string(),
  price: MoneyString,
  inventoryQuantity: z.number().int().nullable(),
  inventoryItem: z.object({ id: gid('InventoryItem') }),
});
export type VariantNode = z.infer<typeof VariantNodeSchema>;

export const VariantConnectionSchema = z.object({
  pageInfo: PageInfoSchema,
  nodes: z.array(VariantNodeSchema),
});

export const PRODUCT_STATUSES = ['ACTIVE', 'DRAFT', 'ARCHIVED'] as const;
export type ShopifyProductStatus = (typeof PRODUCT_STATUSES)[number];

export const ProductNodeSchema = z.object({
  id: gid('Product'),
  handle: z.string().min(1),
  title: z.string().min(1),
  status: z.enum(PRODUCT_STATUSES),
  productType: z.string(),
  vendor: z.string(),
  tags: z.array(z.string()),
  description: z.string(),
  descriptionHtml: z.string(),
  createdAt: IsoInstant,
  updatedAt: IsoInstant,
  seo: z.object({ title: z.string().nullable(), description: z.string().nullable() }),
  mediaCount: z.object({ count: z.number().int().min(0) }).nullable(),
  variants: VariantConnectionSchema,
});
export type ProductNode = z.infer<typeof ProductNodeSchema>;

export const ShopAndScopesSchema = z.object({
  shop: z.object({
    name: z.string(),
    myshopifyDomain: z.string(),
    currencyCode: z.string(),
    ianaTimezone: z.string(),
  }),
  currentAppInstallation: z.object({ accessScopes: z.array(z.object({ handle: z.string() })) }),
});

export const ProductsPageSchema = z.object({
  products: z.object({ pageInfo: PageInfoSchema, nodes: z.array(ProductNodeSchema) }),
});

export const ProductByIdSchema = z.object({ product: ProductNodeSchema.nullable() });

export const ProductVariantsPageSchema = z.object({
  product: z.object({ id: gid('Product'), variants: VariantConnectionSchema }).nullable(),
});

export const ProductOfInventoryItemSchema = z.object({
  inventoryItem: z
    .object({
      id: gid('InventoryItem'),
      variant: z.object({ id: gid('ProductVariant'), product: z.object({ id: gid('Product') }) }),
    })
    .nullable(),
});

export const WebhookSubscriptionsSchema = z.object({
  webhookSubscriptions: z.object({
    nodes: z.array(
      z.object({
        id: z.string(),
        topic: z.string(),
        endpoint: z.object({ __typename: z.string(), callbackUrl: z.string().optional() }),
      }),
    ),
  }),
});

/** A resposta da mutação `productUpdate` (ADR-036): o produto que a loja diz ter gravado e os erros de NEGÓCIO. */
export const ProductUpdateSchema = z.object({
  productUpdate: z.object({
    product: z.object({ id: gid('Product'), updatedAt: IsoInstant }).nullable(),
    userErrors: z.array(z.object({ field: z.array(z.string()).nullable(), message: z.string() })),
  }),
});

/** A resposta da mutação `productCreate` (ADR-059): o rascunho que a loja diz ter criado e os erros de NEGÓCIO. */
export const ProductCreateSchema = z.object({
  productCreate: z.object({
    product: z
      .object({
        id: gid('Product'),
        handle: z.string(),
        status: z.enum(['ACTIVE', 'DRAFT', 'ARCHIVED']),
        updatedAt: IsoInstant,
      })
      .nullable(),
    userErrors: z.array(z.object({ field: z.array(z.string()).nullable(), message: z.string() })),
  }),
});

/** A busca de produtos por etiqueta (ADR-059): só o que a conferência precisa. */
export const ProductIdsByTagSchema = z.object({
  products: z.object({
    nodes: z.array(
      z.object({
        id: gid('Product'),
        status: z.enum(['ACTIVE', 'DRAFT', 'ARCHIVED']),
        tags: z.array(z.string()),
      }),
    ),
  }),
});

/** O envelope `extensions.cost` de toda resposta (para o controle de custo). */
export const CostExtensionsSchema = z.object({
  cost: z.object({
    requestedQueryCost: z.number().optional(),
    actualQueryCost: z.number().nullable().optional(),
    throttleStatus: z.object({
      maximumAvailable: z.number(),
      currentlyAvailable: z.number(),
      restoreRate: z.number(),
    }),
  }),
});
