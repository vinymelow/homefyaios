/**
 * Criar um produto como RASCUNHO (ADR-059, RECONCILIATION G-202): a Shopify FALSA (`productCreate` e a busca por etiqueta), o
 * conector de escrita (`createDraftProduct`) e o de leitura (`productGidsByTag`).
 *
 *   INV-001  só o app de ESCRITA cria, e só com `write_products` (nenhum escopo novo);
 *   INV-006  o estado `DRAFT` é fixo no escritor: não existe parâmetro para criar ativo;
 *   INV-003  criar NÃO é idempotente: o escritor não repete (uma tentativa) e quem chama procura pela etiqueta antes;
 *   INV-004  `userErrors` entra truncado e só como texto; resposta fora do contrato é rejeitada.
 */
import { ValidationError } from '@homefy/core';
import { describe, expect, it } from 'vitest';
import { ShopifyError } from '../../src/connectors/shopify/errors';
import {
  FAKE_ACCESS_TOKEN,
  FAKE_SHOP_DOMAIN,
  FAKE_WRITE_TOKEN,
} from '../../src/connectors/shopify/fake';
import { PRODUCT_DRAFT_CREATE } from '../../src/connectors/shopify/mutations';
import { SHOPIFY_API_VERSION } from '../../src/connectors/shopify/version';
import { makeFake, type FakeRig } from './support';

const URL_ = `https://${FAKE_SHOP_DOMAIN}/admin/api/${SHOPIFY_API_VERSION}/graphql.json`;
const TAG = 'alfred-proposal-0197a5c0-0000-7000-8000-0000000000a1';

interface CreateBody {
  data?: {
    productCreate?: {
      product: { id: string; handle: string; status: string; updatedAt: string } | null;
      userErrors: { field: string[] | null; message: string }[];
    } | null;
  } | null;
  errors?: { message: string; extensions?: Record<string, unknown> }[];
}

async function post(
  rig: FakeRig,
  token: string,
  variables: Record<string, unknown>,
): Promise<CreateBody> {
  const response = await rig.server.fetch(URL_, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-shopify-access-token': token },
    body: JSON.stringify({ query: PRODUCT_DRAFT_CREATE, variables }),
  });
  return (await response.json()) as never;
}

async function failure(promise: Promise<unknown>): Promise<ShopifyError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof ShopifyError) return error;
    throw error;
  }
  throw new Error('era esperado um ShopifyError');
}

const draft = (over: Record<string, unknown> = {}) => ({
  title: 'Fridge Storage Rack',
  descriptionHtml: '<p>Organiza a geladeira.</p>',
  tags: [TAG],
  ...over,
});

describe('a Shopify falsa: productCreate', () => {
  it('o token de LEITURA não cria: ACCESS_DENIED e a loja não muda', async () => {
    const rig = makeFake();
    const before = rig.server.store.counts();
    const body = await post(rig, FAKE_ACCESS_TOKEN, { product: { title: 'x', status: 'DRAFT' } });
    expect(body.errors?.[0]?.extensions?.code).toBe('ACCESS_DENIED');
    expect(rig.server.store.counts()).toEqual(before);
  });

  it('o token de escrita SEM write_products não cria: ACCESS_DENIED e a loja não muda', async () => {
    const rig = makeFake();
    rig.server.store.writeScopes = ['read_products'];
    const before = rig.server.store.counts();
    const body = await post(rig, FAKE_WRITE_TOKEN, { product: { title: 'x', status: 'DRAFT' } });
    expect(body.errors?.[0]?.extensions?.code).toBe('ACCESS_DENIED');
    expect(body.data?.productCreate ?? null).toBeNull();
    expect(rig.server.store.counts()).toEqual(before);
  });

  it('cria em rascunho, com GID novo, handle do título, variante padrão sem preço e avisa quem escuta', async () => {
    const seen: number[] = [];
    const rig = makeFake({ server: { onProductUpdated: (p) => seen.push(p.numericId) } });
    const before = rig.server.store.counts();
    const body = await post(rig, FAKE_WRITE_TOKEN, {
      product: {
        title: 'Fridge Storage Rack',
        descriptionHtml: '<p>Organiza.</p>  ',
        status: 'DRAFT',
        vendor: 'Homefy',
        tags: [TAG],
        seo: { title: 'Rack', description: 'Organize a geladeira' },
      },
    });
    const created = body.data?.productCreate?.product;
    expect(body.data?.productCreate?.userErrors).toEqual([]);
    expect(created).toMatchObject({ status: 'DRAFT', handle: 'fridge-storage-rack' });
    expect(created?.id).toMatch(/^gid:\/\/shopify\/Product\/\d+$/);

    expect(rig.server.store.counts()).toMatchObject({
      total: before.total + 1,
      draft: before.draft + 1,
      active: before.active,
    });
    const stored = rig.server.store.getByGid(created?.id as string);
    expect(stored).toMatchObject({
      title: 'Fridge Storage Rack',
      status: 'DRAFT',
      vendor: 'Homefy',
      tags: [TAG],
      descriptionHtml: '<p>Organiza.</p>',
      description: 'Organiza.',
      seoTitle: 'Rack',
      seoDescription: 'Organize a geladeira',
      mediaCount: 0,
    });
    expect(stored?.variants).toHaveLength(1);
    expect(stored?.variants[0]).toMatchObject({ title: 'Default Title', price: '0.00' });
    expect(seen).toEqual([stored?.numericId]);
  });

  it('dois produtos com o mesmo título ganham handles diferentes', async () => {
    const rig = makeFake();
    const a = await post(rig, FAKE_WRITE_TOKEN, { product: { title: 'Mesmo Nome' } });
    const b = await post(rig, FAKE_WRITE_TOKEN, { product: { title: 'Mesmo Nome' } });
    expect(a.data?.productCreate?.product?.handle).toBe('mesmo-nome');
    expect(b.data?.productCreate?.product?.handle).toBe('mesmo-nome-1');
  });

  it('entrada inválida volta como userErrors e nada é criado', async () => {
    const rig = makeFake({ server: { maxDescriptionChars: 20 } });
    const before = rig.server.store.counts();
    const body = await post(rig, FAKE_WRITE_TOKEN, {
      product: { title: '   ', descriptionHtml: '<p>' + 'x'.repeat(50) + '</p>' },
    });
    expect(body.data?.productCreate?.product).toBeNull();
    expect(body.data?.productCreate?.userErrors.map((e) => e.field?.join('.'))).toEqual([
      'title',
      'descriptionHtml',
    ]);
    expect(rig.server.store.counts()).toEqual(before);
  });
});

describe('o escritor: createDraftProduct', () => {
  it('cria SEMPRE em rascunho e devolve o GID e o handle; a entrada leva só o que o ADR-059 permite', async () => {
    const rig = makeFake();
    const result = await rig.writer.createDraftProduct(
      draft({ vendor: 'Homefy', seo: { title: 'Rack', description: null } }),
    );
    expect(result.gid).toMatch(/^gid:\/\/shopify\/Product\/\d+$/);
    expect(result.handle).toBe('fridge-storage-rack');
    expect(rig.server.store.getByGid(result.gid)).toMatchObject({
      status: 'DRAFT',
      vendor: 'Homefy',
      tags: [TAG],
      seoTitle: 'Rack',
      seoDescription: null,
    });

    const sent = rig.server.requests.at(-1);
    expect(sent).toMatchObject({ kind: 'mutation', fields: ['productCreate'] });
    const product = (sent?.variables as { product: Record<string, unknown> }).product;
    expect(Object.keys(product).sort()).toEqual([
      'descriptionHtml',
      'seo',
      'status',
      'tags',
      'title',
      'vendor',
    ]);
    expect(product.status).toBe('DRAFT');
  });

  it('sem fornecedor configurado, não envia `vendor` (a loja usa o nome dela)', async () => {
    const rig = makeFake();
    const result = await rig.writer.createDraftProduct(draft());
    expect(rig.server.store.getByGid(result.gid)?.vendor).toBe(rig.server.store.shop.name);
    const product = (rig.server.requests.at(-1)?.variables as { product: Record<string, unknown> })
      .product;
    expect(product).not.toHaveProperty('vendor');
    expect(product).not.toHaveProperty('seo');
  });

  it('título vazio é recusado antes de falar com a loja', async () => {
    const rig = makeFake();
    await expect(rig.writer.createDraftProduct(draft({ title: '  ' }))).rejects.toBeInstanceOf(
      ValidationError,
    );
    expect(rig.server.requests).toHaveLength(0);
  });

  it('a recusa de negócio da loja vira user_errors, sem repetir, e nada é criado', async () => {
    const rig = makeFake({ server: { maxDescriptionChars: 10 } });
    const before = rig.server.store.counts();
    const error = await failure(rig.writer.createDraftProduct(draft()));
    expect(error.code).toBe('shopify.user_errors');
    expect(error.retryable).toBe(false);
    expect(rig.server.requests.filter((r) => r.kind === 'mutation')).toHaveLength(1);
    expect(rig.server.store.counts()).toEqual(before);
  });

  it('token sem write_products: a loja nega, o erro não é repetível e nada é criado', async () => {
    const rig = makeFake();
    rig.server.store.writeScopes = ['read_products'];
    const before = rig.server.store.counts();
    const error = await failure(rig.writer.createDraftProduct(draft()));
    expect(error.retryable).toBe(false);
    expect(rig.server.store.counts()).toEqual(before);
  });

  it('uma falha de transporte NÃO é repetida pelo escritor (criar duas vezes criaria dois produtos)', async () => {
    const rig = makeFake();
    rig.server.faults.push({ kind: 'http', status: 503 }, { kind: 'http', status: 503 });
    const before = rig.server.store.counts();
    const error = await failure(rig.writer.createDraftProduct(draft()));
    expect(error.retryable).toBe(true);
    // Uma chamada só chegou à loja (a segunda falha continua na fila); quem decide tentar de novo é o executor, DEPOIS de
    // procurar pela etiqueta.
    expect(rig.server.faults).toHaveLength(1);
    expect(rig.clock.slept).toEqual([]);
    expect(rig.server.store.counts()).toEqual(before);
  });
});

describe('o escritor: o que a loja recusou SEM executar é repetido; o resto, não', () => {
  it('limite de taxa (THROTTLED e HTTP 429): espera e tenta de novo, e o produto nasce UMA vez', async () => {
    const rig = makeFake();
    rig.server.faults.push({ kind: 'throttled' }, { kind: 'http', status: 429 });
    const before = rig.server.store.counts();
    const created = await rig.writer.createDraftProduct(draft());
    expect(rig.server.faults).toHaveLength(0);
    expect(rig.clock.slept.length).toBeGreaterThanOrEqual(2);
    expect(rig.server.store.counts().total).toBe(before.total + 1);
    expect(await rig.reader.productGidsByTag(TAG)).toEqual([created.gid]);
  });

  it('falha de rede: não repete (o pedido pode ter chegado)', async () => {
    const rig = makeFake();
    rig.server.faults.push({ kind: 'network' }, { kind: 'network' });
    const error = await failure(rig.writer.createDraftProduct(draft()));
    expect(error.code).toBe('shopify.network');
    expect(rig.server.faults).toHaveLength(1);
  });
});

describe('o leitor: productGidsByTag', () => {
  it('acha o rascunho pela etiqueta exata, e só ele', async () => {
    const rig = makeFake();
    expect(await rig.reader.productGidsByTag(TAG)).toEqual([]);
    const created = await rig.writer.createDraftProduct(draft());
    // Uma etiqueta parecida (prefixo) em outro produto não conta.
    const other = rig.server.store.list()[0]!;
    rig.server.store.update(other.numericId, { tags: [`${TAG}-x`] });
    expect(await rig.reader.productGidsByTag(TAG)).toEqual([created.gid]);
    expect(rig.server.requests.at(-1)).toMatchObject({ kind: 'query', fields: ['products'] });
  });

  it('recusa uma etiqueta que carregaria sintaxe de busca', async () => {
    const rig = makeFake();
    await expect(rig.reader.productGidsByTag('x OR status:active')).rejects.toBeInstanceOf(
      ValidationError,
    );
    await expect(rig.reader.productGidsByTag('')).rejects.toBeInstanceOf(ValidationError);
  });
});
