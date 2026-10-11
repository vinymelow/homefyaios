/**
 * A Shopify FALSA pronta para uso: o servidor em memória (`FakeShopifyServer`) e o MESMO leitor da Shopify real ligado a
 * ele, então o controle de custo, as tentativas e a validação com zod rodam como rodariam contra a loja.
 */
import { createShopifyReader, type ShopifyReaderOptions } from '../client';
import type { ShopifyReader } from '../reader';
import { FakeShopifyServer, type FakeShopifyServerOptions } from './server';
import { FAKE_ACCESS_TOKEN, FAKE_SHOP_DOMAIN } from './store';

export {
  FAKE_ACCESS_TOKEN,
  FAKE_SHOP_DOMAIN,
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
}

export function createFakeShopify(
  options: {
    server?: FakeShopifyServerOptions;
    reader?: Partial<ShopifyReaderOptions>;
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
  return { server, reader };
}
