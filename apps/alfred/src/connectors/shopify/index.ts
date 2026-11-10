/**
 * Escolhe o leitor da Shopify pelo modo dos conectores (INV-013): `fake` é a Shopify em memória (68 produtos sintéticos,
 * nenhuma rede); `real` é a loja de verdade, com o token de LEITURA. O resto da Alfred só conhece `ShopifyReader`.
 */
import type { ShopifyReadConfig } from '../../config';
import type { Logger } from '../../lib/logger';
import { createShopifyReader } from './client';
import { createFakeShopify, FAKE_ACCESS_TOKEN, FAKE_SHOP_DOMAIN } from './fake';
import { createRemoteFetch } from './fake/remote';
import { FAKE_RUNTIME_BUCKET } from './fake/server';
import type { ShopifyReader } from './reader';
import { createShopifyTokenProvider } from './token';

export type { ShopifyReader } from './reader';

export interface ReaderFactoryOptions {
  /** Produtos por página (configuração do catálogo). */
  pageSize: number;
  logger: Logger;
}

export function createShopifyReaderFor(
  shopify: ShopifyReadConfig,
  options: ReaderFactoryOptions,
): ShopifyReader {
  if (shopify.mode === 'fake') {
    // A falsa de rede (ADR-037): a mesma loja para todos os processos. O leitor é o de sempre; só o destino muda.
    if (shopify.fakeUrl !== undefined) {
      const fetch = createRemoteFetch(shopify.fakeUrl);
      return createShopifyReader({
        shopDomain: FAKE_SHOP_DOMAIN,
        ...(shopify.grant === undefined
          ? { accessToken: FAKE_ACCESS_TOKEN }
          : {
              // ADR-058: a mesma troca por token do modo real, contra a Shopify falsa.
              tokens: createShopifyTokenProvider({
                shopDomain: FAKE_SHOP_DOMAIN,
                auth: shopify.grant,
                fetch,
                logger: options.logger,
              }),
            }),
        mode: 'fake',
        fetch,
        initialBucket: {
          ...FAKE_RUNTIME_BUCKET,
          currentlyAvailable: FAKE_RUNTIME_BUCKET.maximumAvailable,
        },
        pageSize: options.pageSize,
        logger: options.logger,
      });
    }
    return createFakeShopify({
      server: { bucket: FAKE_RUNTIME_BUCKET },
      reader: { pageSize: options.pageSize, logger: options.logger },
    }).reader;
  }
  if (shopify.mode === 'off') {
    // Quem chama confere antes (ADR-053): loja não conectada não tem leitor, e nada é lido (INV-011).
    throw new Error(
      'a loja não está conectada (falta o domínio ou a credencial do app de leitura em Conexões)',
    );
  }
  return createShopifyReader({
    shopDomain: shopify.shopDomain,
    // ADR-058: token fixo, ou Client ID + secret trocados por um token que se renova (só em memória).
    tokens: createShopifyTokenProvider({
      shopDomain: shopify.shopDomain,
      auth: shopify.auth,
      logger: options.logger,
    }),
    apiVersion: shopify.apiVersion,
    mode: 'real',
    pageSize: options.pageSize,
    logger: options.logger,
  });
}
