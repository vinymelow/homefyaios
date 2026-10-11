/**
 * O conector de ESCRITA da Shopify (T-302; ADR-036) contra a Shopify FALSA, que executa a mutação de verdade.
 *
 *   INV-001  só `write_products` e nenhum outro escopo de escrita; o app de leitura não escreve;
 *   INV-004  resposta fora do contrato é rejeitada (zod); mensagem de `userErrors` entra truncada e só como texto;
 *   INV-007  versão e destino fixos (o mesmo guarda do leitor);
 *   INV-008  o token nunca aparece no log;
 *   INV-003  repetir a gravação é idempotente (as tentativas do conector não duplicam efeito).
 * O tempo é virtual: esperar custa zero.
 */
import { ValidationError } from '@homefy/core';
import { describe, expect, it } from 'vitest';
import { ShopifyError } from '../../src/connectors/shopify/errors';
import {
  FAKE_ACCESS_TOKEN,
  FAKE_SHOP_DOMAIN,
  FAKE_WRITE_TOKEN,
  productGid,
} from '../../src/connectors/shopify/fake';
import { createShopifyWriter } from '../../src/connectors/shopify/writer';
import { makeFake, type FakeRig } from './support';

const pending = (rig: FakeRig) => {
  const found = rig.server.store.list().find((p) => p.descriptionHtml === '');
  if (!found) throw new Error('a fixture não tem produto sem HTML');
  return { numericId: found.numericId, gid: productGid(found.numericId) };
};

async function failure(promise: Promise<unknown>): Promise<ShopifyError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof ShopifyError) return error;
    throw error;
  }
  throw new Error('era esperado um ShopifyError');
}

describe('shop(): a conferência do token de escrita', () => {
  it('aceita o app de escrita certo: loja, dólar e write_products', async () => {
    const rig = makeFake();
    const info = await rig.writer.shop();
    expect(info.domain).toBe(FAKE_SHOP_DOMAIN);
    expect(info.currencyCode).toBe('USD');
    expect(info.scopes).toContain('write_products');
  });

  it('recusa um token que escreve ALÉM de produtos (tema, arquivo, pedido): INV-001', async () => {
    const rig = makeFake();
    rig.server.store.writeScopes.push('write_themes');
    const error = await failure(rig.writer.shop());
    expect(error.code).toBe('shopify.token_too_powerful');
    expect(error.message).toContain('write_themes');
  });

  it('recusa o token sem write_products', async () => {
    const rig = makeFake();
    rig.server.store.writeScopes = ['read_products'];
    expect((await failure(rig.writer.shop())).code).toBe('shopify.scope_missing');
  });

  it('recusa loja em outra moeda (INV-010) e loja que não é a configurada', async () => {
    const rig = makeFake();
    rig.server.store.shop.currencyCode = 'BRL';
    expect((await failure(rig.writer.shop())).code).toBe('shopify.currency_mismatch');

    const other = makeFake();
    other.server.store.shop.myshopifyDomain = 'outra-loja.myshopify.com';
    expect((await failure(other.writer.shop())).code).toBe('shopify.shop_mismatch');
  });
});

describe('updateProductContent', () => {
  it('grava a descrição e o SEO, e uma releitura (outro token) vê o que foi gravado', async () => {
    const rig = makeFake();
    const { gid } = pending(rig);
    const before = await rig.reader.product(gid);
    expect(before?.hasHtml).toBe(false);

    const result = await rig.writer.updateProductContent({
      gid,
      descriptionHtml: '<section><p>Cabe na porta da geladeira.</p></section>',
      seo: { title: 'Rack para geladeira', description: 'Organiza a porta.' },
    });

    expect(result.gid).toBe(gid);
    const after = await rig.reader.product(gid);
    expect(after?.hasHtml).toBe(true);
    expect(after?.hasText).toBe(true);
    expect(after?.snapshot.descriptionHtml).toBe(
      '<section><p>Cabe na porta da geladeira.</p></section>',
    );
    expect(after?.snapshot.seo).toEqual({
      title: 'Rack para geladeira',
      description: 'Organiza a porta.',
    });
    expect(after?.contentHash).not.toBe(before?.contentHash);
    expect(Date.parse(after?.updatedAt ?? '')).toBeGreaterThanOrEqual(
      Date.parse(before?.updatedAt ?? ''),
    );
  });

  it('sem `seo` a loja mantém o SEO; com `null` limpa só o campo indicado', async () => {
    const rig = makeFake();
    const { gid, numericId } = pending(rig);
    rig.server.store.update(numericId, { seoTitle: 'Título', seoDescription: 'Descrição' });

    await rig.writer.updateProductContent({ gid, descriptionHtml: '<p>a</p>' });
    expect(rig.server.store.get(numericId)).toMatchObject({
      seoTitle: 'Título',
      seoDescription: 'Descrição',
    });

    await rig.writer.updateProductContent({
      gid,
      descriptionHtml: '<p>a</p>',
      seo: { title: null },
    });
    expect(rig.server.store.get(numericId)).toMatchObject({
      seoTitle: null,
      seoDescription: 'Descrição',
    });
  });

  it('os erros de negócio da loja (userErrors) viram ShopifyError sem nova tentativa, com a mensagem truncada', async () => {
    const rig = makeFake({ server: { maxDescriptionChars: 20 } });
    const { gid } = pending(rig);
    const error = await failure(
      rig.writer.updateProductContent({ gid, descriptionHtml: '<p>' + 'x'.repeat(200) + '</p>' }),
    );
    expect(error.code).toBe('shopify.user_errors');
    expect(error.retryable).toBe(false);
    expect(error.message).toContain('descriptionHtml');
    expect(error.message.length).toBeLessThan(300);
    expect(rig.server.requests.filter((r) => r.kind === 'mutation')).toHaveLength(1);
  });

  it('produto que a loja não conhece também é userErrors', async () => {
    const rig = makeFake();
    const error = await failure(
      rig.writer.updateProductContent({
        gid: 'gid://shopify/Product/999999999',
        descriptionHtml: '<p>x</p>',
      }),
    );
    expect(error.code).toBe('shopify.user_errors');
    expect(error.message).toContain('id');
  });

  it('GID inválido nem sai da máquina', async () => {
    const rig = makeFake();
    await expect(
      rig.writer.updateProductContent({
        gid: 'gid://shopify/Order/1',
        descriptionHtml: '<p>x</p>',
      }),
    ).rejects.toBeInstanceOf(ValidationError);
    expect(rig.server.calls).toBe(0);
  });
});

describe('tentativas (a gravação é idempotente)', () => {
  it('falhas transitórias (5xx, rede, throttled) são repetidas com espera, e o conteúdo final é o mesmo', async () => {
    const rig = makeFake();
    const { gid, numericId } = pending(rig);
    rig.server.faults.push(
      { kind: 'http', status: 503 },
      { kind: 'network' },
      { kind: 'throttled' },
    );

    await rig.writer.updateProductContent({ gid, descriptionHtml: '<p>final</p>' });

    expect(rig.server.store.get(numericId)?.descriptionHtml).toBe('<p>final</p>');
    expect(rig.clock.slept.length).toBe(3);
    expect(rig.log.entries.filter((e) => e.level === 'warn').length).toBeGreaterThanOrEqual(3);
  });

  it('um erro que não passa sozinho (401) não é repetido', async () => {
    const rig = makeFake();
    const { gid } = pending(rig);
    rig.server.faults.push({ kind: 'http', status: 401 });
    const error = await failure(
      rig.writer.updateProductContent({ gid, descriptionHtml: '<p>x</p>' }),
    );
    expect(error.code).toBe('shopify.unauthorized');
    expect(rig.server.calls).toBe(1);
  });

  it('esgotadas as tentativas, o erro sobe (a fila decide)', async () => {
    const rig = makeFake({ writer: { maxAttempts: 2 } });
    const { gid } = pending(rig);
    rig.server.faults.push({ kind: 'http', status: 502 }, { kind: 'http', status: 502 });
    const error = await failure(
      rig.writer.updateProductContent({ gid, descriptionHtml: '<p>x</p>' }),
    );
    expect(error.retryable).toBe(true);
    expect(rig.server.calls).toBe(2);
  });
});

describe('o app de leitura não escreve (INV-001)', () => {
  it('o escritor com o token de LEITURA recebe access_denied, sem nova tentativa, e a loja não muda', async () => {
    const rig = makeFake();
    const { gid, numericId } = pending(rig);
    const reading = createShopifyWriter({
      shopDomain: FAKE_SHOP_DOMAIN,
      accessToken: FAKE_ACCESS_TOKEN,
      mode: 'fake',
      fetch: rig.server.fetch,
      sleep: rig.clock.sleep,
      now: rig.clock.now,
    });
    const error = await failure(reading.updateProductContent({ gid, descriptionHtml: '<p>x</p>' }));
    expect(error.code).toBe('shopify.access_denied');
    expect(rig.server.calls).toBe(1);
    expect(rig.server.store.get(numericId)?.descriptionHtml).toBe('');
  });
});

describe('respostas fora do contrato são rejeitadas (INV-004)', () => {
  it('a loja diz que gravou outro produto', async () => {
    const rig = makeFake();
    const { gid } = pending(rig);
    rig.server.faults.push({
      kind: 'tamper',
      patch: (data) => {
        (data.productUpdate as { product: { id: string } }).product.id = 'gid://shopify/Product/42';
      },
    });
    const error = await failure(
      rig.writer.updateProductContent({ gid, descriptionHtml: '<p>x</p>' }),
    );
    expect(error.code).toBe('shopify.bad_response');
  });

  it('a loja responde sem erro e sem produto', async () => {
    const rig = makeFake();
    const { gid } = pending(rig);
    rig.server.faults.push({
      kind: 'tamper',
      patch: (data) => {
        (data.productUpdate as { product: unknown }).product = null;
      },
    });
    const error = await failure(
      rig.writer.updateProductContent({ gid, descriptionHtml: '<p>x</p>' }),
    );
    expect(error.code).toBe('shopify.bad_response');
  });

  it('a resposta não tem a forma do contrato', async () => {
    const rig = makeFake();
    const { gid } = pending(rig);
    rig.server.faults.push({
      kind: 'tamper',
      patch: (data) => {
        data.productUpdate = { userErrors: 'nenhum' };
      },
    });
    const error = await failure(
      rig.writer.updateProductContent({ gid, descriptionHtml: '<p>x</p>' }),
    );
    expect(error.code).toBe('shopify.bad_response');
  });
});

describe('destino e segredo', () => {
  it('só aceita <loja>.myshopify.com e a versão fixada (o token só pode ir para a loja)', () => {
    expect(() =>
      createShopifyWriter({ shopDomain: 'evil.example.com', accessToken: FAKE_WRITE_TOKEN }),
    ).toThrow(ValidationError);
    expect(() =>
      createShopifyWriter({
        shopDomain: FAKE_SHOP_DOMAIN,
        accessToken: FAKE_WRITE_TOKEN,
        apiVersion: '2025-01',
      }),
    ).toThrow(ValidationError);
  });

  it('só `productUpdate` sai do escritor, e o token nunca aparece no log', async () => {
    const rig = makeFake();
    const { gid } = pending(rig);
    rig.server.faults.push({ kind: 'http', status: 500 });
    await rig.writer.shop();
    await rig.writer.updateProductContent({ gid, descriptionHtml: '<p>x</p>' });

    const mutations = rig.server.requests.filter((r) => r.kind === 'mutation');
    expect(mutations.every((r) => r.fields.join() === 'productUpdate')).toBe(true);
    expect(JSON.stringify(rig.log.entries)).not.toContain(FAKE_WRITE_TOKEN);
    expect(JSON.stringify(rig.server.requests)).not.toContain(FAKE_WRITE_TOKEN);
  });
});
