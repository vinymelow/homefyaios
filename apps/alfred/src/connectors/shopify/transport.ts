/**
 * O ÚNICO caminho de rede do conector da Shopify. O token viaja num cabeçalho, então o destino não pode ser
 * "qualquer lugar": só `https://<a loja configurada>.myshopify.com/admin/api/<a versão fixada>/graphql.json`.
 * Redirecionamento é erro (o `fetch` repetiria o cabeçalho do token para o novo destino), e toda chamada tem prazo.
 */
import { ShopifyError } from './errors';

export interface FetchInit {
  method?: string;
  headers?: Record<string, string> | [string, string][] | Headers;
  body?: string;
  signal?: AbortSignal;
  keepalive?: boolean;
}

/** Mesma assinatura que o `@shopify/admin-api-client` espera em `customFetchApi`. */
export type FetchApi = (url: string, init?: FetchInit) => Promise<Response>;

export interface GuardedFetchOptions {
  shopDomain: string;
  apiVersion: string;
  /** Prazo de cada chamada, em ms. */
  timeoutMs: number;
  /** O `fetch` de verdade; os testes trocam. */
  base?: typeof fetch;
}

export function guardedFetch(options: GuardedFetchOptions): FetchApi {
  const base = options.base ?? fetch;
  const path = `/admin/api/${options.apiVersion}/graphql.json`;
  return (url, init = {}) => {
    const target = new URL(url);
    if (
      target.protocol !== 'https:' ||
      target.hostname !== options.shopDomain ||
      target.port !== '' ||
      target.username !== '' ||
      target.password !== '' ||
      target.pathname !== path ||
      target.search !== ''
    ) {
      // Não repete a URL recebida: ela pode ser exatamente o endereço que alguém tentou injetar.
      return Promise.reject(
        new ShopifyError(
          'bad_destination',
          'destino fora da loja configurada: a chamada foi barrada',
        ),
      );
    }
    const timeout = AbortSignal.timeout(options.timeoutMs);
    return base(url, {
      ...init,
      redirect: 'error',
      signal: init.signal ? AbortSignal.any([timeout, init.signal]) : timeout,
    });
  };
}
