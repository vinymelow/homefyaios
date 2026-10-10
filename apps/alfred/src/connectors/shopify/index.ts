/**
 * Escolhe o leitor da Shopify pelo modo dos conectores (INV-013): `fake` é a Shopify em memória (68 produtos sintéticos,
 * nenhuma rede); `real` é a loja de verdade, com o token de LEITURA. O resto da Alfred só conhece `ShopifyReader`.
 */
import type { ShopifyReadConfig } from '../../config';
import type { Logger } from '../../lib/logger';
import { createShopifyReader } from './client';
import { createFakeShopify } from './fake';
import type { ShopifyReader } from './reader';

export type { ShopifyReader } from './reader';

export interface ReaderFactoryOptions {
  /** Produtos por página (configuração do catálogo). */
  pageSize: number;
  logger: Logger;
}

/** O balde da loja falsa em execução: folgado (plano Plus), para o arranque e os testes ponta a ponta não esperarem. */
const FAKE_RUNTIME_BUCKET = { maximumAvailable: 20_000, restoreRate: 1_000 } as const;

export function createShopifyReaderFor(
  shopify: ShopifyReadConfig,
  options: ReaderFactoryOptions,
): ShopifyReader {
  if (shopify.mode === 'fake') {
    return createFakeShopify({
      server: { bucket: FAKE_RUNTIME_BUCKET },
      reader: { pageSize: options.pageSize, logger: options.logger },
    }).reader;
  }
  return createShopifyReader({
    shopDomain: shopify.shopDomain,
    accessToken: shopify.tokenRead,
    apiVersion: shopify.apiVersion,
    mode: 'real',
    pageSize: options.pageSize,
    logger: options.logger,
  });
}
