/**
 * A parte de ESCRITA da Shopify falsa (ADR-036, ADR-037): a única mutação, `productUpdate`, e o que a loja faz com ela. Estes
 * testes falam com a falsa pelo protocolo (HTTP simulado, GraphQL cru), sem passar pelo conector de escrita: se a falsa
 * mentisse, o conector e o executor testados contra ela mentiriam juntos.
 *
 * O que se prova: o token de LEITURA nunca escreve (ACCESS_DENIED); o de ESCRITA grava, reformata o HTML como a Shopify faz,
 * deriva o texto, avança `updatedAt` e avisa quem escuta; entrada inválida volta como `userErrors` e não muda nada; nenhuma
 * outra mutação existe; e o registro de requisições diz o que foi pedido e por quem (a base de "nenhum arquivo de tema").
 */
import { describe, expect, it } from 'vitest';
import {
  FAKE_ACCESS_TOKEN,
  FAKE_SHOP_DOMAIN,
  FAKE_WRITE_TOKEN,
  READ_ONLY_SCOPES,
  WRITE_APP_SCOPES,
  htmlToText,
  productGid,
  reformatHtml,
} from '../../src/connectors/shopify/fake';
import { SHOPIFY_API_VERSION } from '../../src/connectors/shopify/version';
import { makeFake } from './support';

const URL_ = `https://${FAKE_SHOP_DOMAIN}/admin/api/${SHOPIFY_API_VERSION}/graphql.json`;

/** O corpo de uma resposta GraphQL como o teste a lê (o formato de verdade é validado pelo conector, não aqui). */
interface UpdatePayload {
  product: {
    id: string;
    descriptionHtml: string;
    description: string;
    updatedAt: string;
    seo: { title: string | null; description: string | null };
  } | null;
  userErrors: { field: string[]; message: string }[];
}
interface GraphqlBody {
  data?: {
    productUpdate?: UpdatePayload | null;
    currentAppInstallation?: { accessScopes: { handle: string }[] };
    product?: { id: string; title: string };
    __schema?: { mutationType: { fields: { name: string }[] } };
  } | null;
  errors?: { message: string; extensions?: Record<string, unknown> }[];
  extensions?: unknown;
}

const UPDATE = `mutation($product: ProductUpdateInput!) {
  productUpdate(product: $product) {
    product { id descriptionHtml description updatedAt seo { title description } }
    userErrors { field message }
  }
}`;

async function post(
  fake: ReturnType<typeof makeFake>,
  token: string,
  query: string,
  variables: Record<string, unknown> = {},
): Promise<GraphqlBody> {
  const response = await fake.server.fetch(URL_, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-shopify-access-token': token },
    body: JSON.stringify({ query, variables }),
  });
  return (await response.json()) as never;
}

/** Um produto da fixture sem HTML (os 26 pendentes do M1). */
function pendingProduct(fake: ReturnType<typeof makeFake>) {
  const found = fake.server.store.list().find((p) => p.descriptionHtml === '');
  if (!found) throw new Error('a fixture não tem produto sem HTML');
  return found;
}

describe('o token de leitura nunca escreve', () => {
  it('a mutação com o token de LEITURA é recusada com ACCESS_DENIED e nada muda', async () => {
    const fake = makeFake();
    const product = pendingProduct(fake);
    const before = structuredClone(product);

    const body = await post(fake, FAKE_ACCESS_TOKEN, UPDATE, {
      product: { id: productGid(product.numericId), descriptionHtml: '<p>nova</p>' },
    });

    expect(body.errors?.[0]?.extensions?.code).toBe('ACCESS_DENIED');
    expect(body.errors?.[0]?.extensions?.requiredAccess).toContain('write_products');
    expect(body.data?.productUpdate).toBeNull();
    expect(fake.server.store.get(product.numericId)).toEqual(before);
  });

  it('o registro diz que foi uma mutação, por qual app e quais campos de raiz', async () => {
    const fake = makeFake();
    const product = pendingProduct(fake);
    await post(fake, FAKE_ACCESS_TOKEN, UPDATE, {
      product: { id: productGid(product.numericId), descriptionHtml: '<p>x</p>' },
    });
    await post(fake, FAKE_WRITE_TOKEN, UPDATE, {
      product: { id: productGid(product.numericId), descriptionHtml: '<p>y</p>' },
    });
    expect(fake.server.requests.map((r) => [r.kind, r.tokenKind, r.fields])).toEqual([
      ['mutation', 'read', ['productUpdate']],
      ['mutation', 'write', ['productUpdate']],
    ]);
    // O valor do token nunca é guardado.
    expect(JSON.stringify(fake.server.requests)).not.toContain(FAKE_WRITE_TOKEN);
    expect(JSON.stringify(fake.server.requests)).not.toContain(FAKE_ACCESS_TOKEN);
  });

  it('os escopos de cada app: o de leitura só lê; o de escrita tem write_products e nenhum de tema', async () => {
    const fake = makeFake();
    const scopes = async (token: string): Promise<string[]> => {
      const body = await post(
        fake,
        token,
        '{ currentAppInstallation { accessScopes { handle } } }',
      );
      return body.data!.currentAppInstallation!.accessScopes.map(
        (s: { handle: string }) => s.handle,
      );
    };
    expect(await scopes(FAKE_ACCESS_TOKEN)).toEqual([...READ_ONLY_SCOPES]);
    const written = await scopes(FAKE_WRITE_TOKEN);
    expect(written).toEqual([...WRITE_APP_SCOPES]);
    expect(written).toContain('write_products');
    expect(written.filter((s) => s.startsWith('write_') && s !== 'write_products')).toEqual([]);
  });

  it('um token desconhecido continua recebendo 401', async () => {
    const fake = makeFake();
    const response = await fake.server.fetch(URL_, {
      method: 'POST',
      headers: { 'x-shopify-access-token': 'qualquer-outro' },
      body: JSON.stringify({ query: '{ shop { name } }' }),
    });
    expect(response.status).toBe(401);
    expect(fake.server.stats.unauthorized).toBe(1);
  });
});

describe('productUpdate com o token de escrita', () => {
  it('grava a descrição e o SEO, deriva o texto, avança o updatedAt e avisa quem escuta', async () => {
    const fake = makeFake();
    const product = pendingProduct(fake);
    const seen: number[] = [];
    fake.server.onProductUpdated = (p) => seen.push(p.numericId);
    const before = product.updatedAt;
    fake.clock.advance(60_000);

    const body = await post(fake, FAKE_WRITE_TOKEN, UPDATE, {
      product: {
        id: productGid(product.numericId),
        descriptionHtml:
          '<section>\r\n  <p>Cabe na porta da geladeira.</p>   \r\n</section>\r\n\r\n',
        seo: { title: 'Rack para geladeira', description: 'Organiza a porta da geladeira.' },
      },
    });

    expect(body.data!.productUpdate!.userErrors).toEqual([]);
    const stored = fake.server.store.get(product.numericId)!;
    // A Shopify reformata: quebras de linha unificadas, fim de linha aparado, pontas aparadas.
    expect(stored.descriptionHtml).toBe(
      '<section>\n  <p>Cabe na porta da geladeira.</p>\n</section>',
    );
    expect(stored.description).toBe('Cabe na porta da geladeira.');
    expect(stored.seoTitle).toBe('Rack para geladeira');
    expect(stored.seoDescription).toBe('Organiza a porta da geladeira.');
    expect(Date.parse(stored.updatedAt)).toBeGreaterThan(Date.parse(before));
    expect(body.data!.productUpdate!.product!.descriptionHtml).toBe(stored.descriptionHtml);
    expect(seen).toEqual([product.numericId]);
  });

  it('só muda o que veio na entrada (o SEO fica como estava se não for enviado)', async () => {
    const fake = makeFake();
    const product = pendingProduct(fake);
    fake.server.store.update(product.numericId, { seoTitle: 'Título da loja' });
    await post(fake, FAKE_WRITE_TOKEN, UPDATE, {
      product: { id: productGid(product.numericId), descriptionHtml: '<p>a</p>' },
    });
    expect(fake.server.store.get(product.numericId)?.seoTitle).toBe('Título da loja');
  });

  it('produto que não existe volta como userErrors, sem exceção', async () => {
    const fake = makeFake();
    const body = await post(fake, FAKE_WRITE_TOKEN, UPDATE, {
      product: { id: 'gid://shopify/Product/999999999', descriptionHtml: '<p>x</p>' },
    });
    expect(body.errors).toBeUndefined();
    expect(body.data!.productUpdate!.product).toBeNull();
    expect(body.data!.productUpdate!.userErrors).toEqual([
      { field: ['id'], message: 'Product does not exist' },
    ]);
  });

  it('entrada fora do limite volta como userErrors e a loja não muda', async () => {
    const fake = makeFake({ server: { maxDescriptionChars: 50 } });
    const product = pendingProduct(fake);
    const before = structuredClone(product);
    const body = await post(fake, FAKE_WRITE_TOKEN, UPDATE, {
      product: {
        id: productGid(product.numericId),
        descriptionHtml: '<p>' + 'x'.repeat(100) + '</p>',
        seo: { title: 'y'.repeat(300) },
      },
    });
    expect(body.data!.productUpdate!.product).toBeNull();
    const fieldsWithErrors = body.data!.productUpdate!.userErrors.map((e: { field: string[] }) =>
      e.field.join('.'),
    );
    expect(fieldsWithErrors).toEqual(['descriptionHtml', 'seo.title']);
    expect(fake.server.store.get(product.numericId)).toEqual(before);
  });

  it('título em branco é recusado', async () => {
    const fake = makeFake();
    const product = pendingProduct(fake);
    const body = await post(fake, FAKE_WRITE_TOKEN, UPDATE, {
      product: { id: productGid(product.numericId), title: '   ' },
    });
    expect(body.data!.productUpdate!.userErrors[0]?.field).toEqual(['title']);
  });

  it('o app de escrita também lê (tem read_products)', async () => {
    const fake = makeFake();
    const product = pendingProduct(fake);
    const body = await post(
      fake,
      FAKE_WRITE_TOKEN,
      'query($id: ID!) { product(id: $id) { id title } }',
      { id: productGid(product.numericId) },
    );
    expect(body.data!.product!.id).toBe(productGid(product.numericId));
  });

  it('a mutação custa 10 pontos a mais, e o balde baixa', async () => {
    const fake = makeFake();
    const product = pendingProduct(fake);
    await post(fake, FAKE_WRITE_TOKEN, UPDATE, {
      product: { id: productGid(product.numericId), descriptionHtml: '<p>a</p>' },
    });
    expect(fake.server.requests.at(-1)?.requestedCost).toBeGreaterThanOrEqual(10);
  });

  it('mangleNextWrite faz a loja gravar outra coisa, uma vez só', async () => {
    const fake = makeFake();
    const product = pendingProduct(fake);
    fake.server.mangleNextWrite((html) => html.replace('certo', 'torto'));
    const first = await post(fake, FAKE_WRITE_TOKEN, UPDATE, {
      product: { id: productGid(product.numericId), descriptionHtml: '<p>certo</p>' },
    });
    // A resposta diz que deu certo, mas o que está lá é outro texto.
    expect(first.data!.productUpdate!.userErrors).toEqual([]);
    expect(fake.server.store.get(product.numericId)?.descriptionHtml).toBe('<p>torto</p>');
    await post(fake, FAKE_WRITE_TOKEN, UPDATE, {
      product: { id: productGid(product.numericId), descriptionHtml: '<p>certo</p>' },
    });
    expect(fake.server.store.get(product.numericId)?.descriptionHtml).toBe('<p>certo</p>');
  });
});

describe('nenhuma outra escrita existe', () => {
  it.each([
    [
      'apagar produto',
      'mutation { productDelete(input: { id: "gid://shopify/Product/1" }) { deletedProductId } }',
    ],
    [
      'duplicar produto',
      'mutation { productDuplicate(productId: "gid://shopify/Product/1", newTitle: "x") { newProduct { id } } }',
    ],
    [
      'publicar num canal de venda',
      'mutation { publishablePublish(id: "gid://shopify/Product/1", input: []) { userErrors { message } } }',
    ],
    [
      'escrever arquivo de tema',
      'mutation { themeFilesUpsert(themeId: "gid://shopify/OnlineStoreTheme/1", files: []) { job { id } } }',
    ],
    ['mudar estoque', 'mutation { inventorySetQuantities(input: {}) { userErrors { message } } }'],
    [
      'criar assinatura de webhook',
      'mutation { webhookSubscriptionCreate(topic: PRODUCTS_UPDATE) { userErrors { message } } }',
    ],
  ])(
    '%s é recusado na validação, com o token de escrita, sem executar nada',
    async (_nome, query) => {
      const fake = makeFake();
      const before = fake.server.store.counts();
      const body = await post(fake, FAKE_WRITE_TOKEN, query);
      expect(body.errors?.length).toBeGreaterThan(0);
      expect(body.data).toBeUndefined();
      expect(fake.server.store.counts()).toEqual(before);
    },
  );

  it('o schema da loja falsa tem exatamente duas mutações: productCreate (ADR-059) e productUpdate', async () => {
    const fake = makeFake();
    const body = await post(
      fake,
      FAKE_WRITE_TOKEN,
      '{ __schema { mutationType { fields { name } } } }',
    );
    expect(body.data!.__schema!.mutationType.fields.map((f: { name: string }) => f.name)).toEqual([
      'productCreate',
      'productUpdate',
    ]);
  });
});

describe('o que a loja faz com o HTML', () => {
  it('reformata: quebras de linha unificadas, fim de linha aparado, pontas aparadas; o resto fica igual', () => {
    expect(reformatHtml('  <p>a</p>  \r\n<p>b</p>\t\r<p>c</p>\n\n')).toBe(
      '<p>a</p>\n<p>b</p>\n<p>c</p>',
    );
    expect(reformatHtml('<p class="x">  dois  espaços  </p>')).toBe(
      '<p class="x">  dois  espaços  </p>',
    );
  });

  it('deriva o texto puro: sem tags, sem script nem estilo, com as entidades comuns e espaços unificados', () => {
    expect(
      htmlToText(
        '<style>p{color:red}</style><p>Tom &amp; Jerry&nbsp;&quot;juntos&quot;</p><script>alert(1)</script><p>&lt;fim&gt; &#39;ok&#39;</p>',
      ),
    ).toBe('Tom & Jerry "juntos" <fim> \'ok\'');
    expect(htmlToText('<img src="x.jpg">')).toBe('');
  });
});
