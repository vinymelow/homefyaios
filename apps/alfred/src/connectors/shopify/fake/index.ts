/**
 * A Shopify FALSA pronta para uso: o servidor em memória (`FakeShopifyServer`) e o MESMO leitor e o MESMO escritor da
 * Shopify real ligados a ele (cada um com o seu token), então o controle de custo, as tentativas e a validação com zod
 * rodam como rodariam contra a loja.
 */
import { createShopifyReader, type ShopifyReaderOptions } from '../client';
import type { ShopifyReader } from '../reader';
import { createShopifyWriter, type ShopifyWriter, type ShopifyWriterOptions } from '../writer';
import { FakeShopifyServer, type FakeShopifyServerOptions } from './server';
import { FAKE_ACCESS_TOKEN, FAKE_SHOP_DOMAIN, FAKE_WRITE_TOKEN } from './store';

export {
  FAKE_ACCESS_TOKEN,
  FAKE_READ_CLIENT_ID,
  FAKE_READ_CLIENT_SECRET,
  FAKE_SHOP_DOMAIN,
  FAKE_TOKEN_TTL_SECONDS,
  FAKE_WRITE_CLIENT_ID,
  FAKE_WRITE_CLIENT_SECRET,
  FAKE_WRITE_TOKEN,
  FakeShopifyStore,
  READ_ONLY_SCOPES,
  WRITE_APP_SCOPES,
  inventoryItemGid,
  productGid,
  variantGid,
} from './store';
export { htmlToText, reformatHtml } from './html';
export { FakeShopifyServer, type Fault, type RecordedRequest } from './server';
export * from './fixture';

export interface FakeShopify {
  server: FakeShopifyServer;
  reader: ShopifyReader;
  /** O escritor (token de ESCRITA). Só o executor o usa em produção; nos testes, quem for provar o X1. */
  writer: ShopifyWriter;
}

export function createFakeShopify(
  options: {
    server?: FakeShopifyServerOptions;
    reader?: Partial<ShopifyReaderOptions>;
    writer?: Partial<ShopifyWriterOptions>;
  } = {},
): FakeShopify {
  const server = new FakeShopifyServer(options.server);
  const reader = createShopifyReader({
    shopDomain: FAKE_SHOP_DOMAIN,
    accessToken: FAKE_ACCESS_TOKEN,
    mode: 'fake',
    fetch: server.fetch,
    initialBucket: server.bucket,
    ...options.reader,
  });
  const writer = createShopifyWriter({
    shopDomain: FAKE_SHOP_DOMAIN,
    accessToken: FAKE_WRITE_TOKEN,
    mode: 'fake',
    fetch: server.fetch,
    initialBucket: server.bucket,
    ...options.writer,
  });
  return { server, reader, writer };
}
