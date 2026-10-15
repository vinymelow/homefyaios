/**
 * A Shopify do EXECUTOR (ADR-036, ADR-037; INV-001, INV-013): o leitor (token de LEITURA: a releitura que confere cada escrita é
 * independente do token que escreveu) e o escritor (token de ESCRITA), escolhidos pelo modo dos conectores.
 *
 *  - `fake` com `SHOPIFY_FAKE_URL`: a loja falsa de rede, a MESMA que o scheduler lê (o que o executor escreve é o que o
 *    sincronizador vê chegar pelo webhook);
 *  - `fake` sem URL: a falsa em memória, com leitor e escritor sobre a mesma loja (testes de um processo só);
 *  - `real`: a loja de verdade, cada token no seu app (Q-06).
 *
 * Mora ao lado do escritor e leva o nome dele de propósito: a regra de lint `writer*` só deixa o executor importá-lo.
 */
import { InvariantError } from '@homefy/core';
import type { ShopifyReadConfig } from '../../config';
import type { Logger } from '../../lib/logger';
import { createShopifyReader } from './client';
import { createFakeShopify, FAKE_ACCESS_TOKEN, FAKE_SHOP_DOMAIN, FAKE_WRITE_TOKEN } from './fake';
import { createRemoteFetch } from './fake/remote';
import { FAKE_RUNTIME_BUCKET } from './fake/server';
import type { ShopifyReader } from './reader';
import type { SHOPIFY_API_VERSION } from './version';
import { createShopifyWriter, type ShopifyWriter } from './writer';

/**
 * O que o executor X1 usa para ESCREVER na Shopify (ADR-036; Q-06). Só existe neste processo (INV-001). Em modo falso não há
 * token: o escritor da loja falsa usa o dele, sem segredo nenhum.
 */
export type ShopifyWriteConfig =
  | {
      mode: 'fake';
      /** A Shopify falsa de rede (a mesma da leitura, ADR-037); sem ela, a falsa roda dentro do processo. */
      fakeUrl?: string;
    }
  | {
      mode: 'real';
      shopDomain: string;
      apiVersion: typeof SHOPIFY_API_VERSION;
      /** O token do app de ESCRITA (`write_products`). Contém segredo: nunca registrar. */
      tokenWrite: string;
    };

export interface ExecutorShopify {
  reader: ShopifyReader;
  writer: ShopifyWriter;
}

export function createExecutorShopify(
  read: ShopifyReadConfig,
  write: ShopifyWriteConfig,
  options: { logger: Logger },
): ExecutorShopify {
  const { logger } = options;
  if (read.mode === 'fake' && write.mode === 'fake') {
    if (write.fakeUrl !== undefined) {
      const fetch = createRemoteFetch(write.fakeUrl);
      const initialBucket = {
        ...FAKE_RUNTIME_BUCKET,
        currentlyAvailable: FAKE_RUNTIME_BUCKET.maximumAvailable,
      };
      return {
        reader: createShopifyReader({
          shopDomain: FAKE_SHOP_DOMAIN,
          accessToken: FAKE_ACCESS_TOKEN,
          mode: 'fake',
          fetch,
          initialBucket,
          logger,
        }),
        writer: createShopifyWriter({
          shopDomain: FAKE_SHOP_DOMAIN,
          accessToken: FAKE_WRITE_TOKEN,
          mode: 'fake',
          fetch,
          initialBucket,
          logger,
        }),
      };
    }
    const fake = createFakeShopify({
      server: { bucket: FAKE_RUNTIME_BUCKET },
      reader: { logger },
      writer: { logger },
    });
    return { reader: fake.reader, writer: fake.writer };
  }
  if (read.mode === 'real' && write.mode === 'real') {
    return {
      reader: createShopifyReader({
        shopDomain: read.shopDomain,
        accessToken: read.tokenRead,
        apiVersion: read.apiVersion,
        mode: 'real',
        logger,
      }),
      writer: createShopifyWriter({
        shopDomain: write.shopDomain,
        accessToken: write.tokenWrite,
        apiVersion: write.apiVersion,
        mode: 'real',
        logger,
      }),
    };
  }
  throw new InvariantError('a leitura e a escrita da Shopify precisam estar no mesmo modo');
}
