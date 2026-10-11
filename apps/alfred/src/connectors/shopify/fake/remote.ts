/**
 * O lado cliente da Shopify falsa DE REDE (ADR-037): um `fetch` que leva as chamadas do leitor e do escritor, que sempre
 * falam com `https://<loja>.myshopify.com/admin/api/<versão>/graphql.json`, ao serviço `fake-shopify`. Só o destino muda; o
 * caminho, o corpo e o cabeçalho com o token seguem iguais, então o conector que roda contra a falsa é o mesmo que roda
 * contra a loja.
 *
 * Existe só em desenvolvimento e teste (a configuração recusa `SHOPIFY_FAKE_URL` com `CONNECTORS_MODE=real`, INV-013).
 */
import { ValidationError } from '@homefy/core';
import type { FetchApi } from '../transport';

/** `http://localhost:4010` ou `http://fake-shopify:4010`: sem credencial, sem caminho, sem parâmetros. */
export function parseFakeShopifyUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new ValidationError(
      'shopify.bad_fake_url',
      'SHOPIFY_FAKE_URL deve ser uma URL http://host:porta',
    );
  }
  if (
    url.protocol !== 'http:' ||
    url.username !== '' ||
    url.password !== '' ||
    url.pathname !== '/' ||
    url.search !== '' ||
    url.hash !== ''
  ) {
    throw new ValidationError(
      'shopify.bad_fake_url',
      'SHOPIFY_FAKE_URL deve ser http://host:porta, sem credencial, caminho ou parâmetros',
    );
  }
  return url;
}

export interface RemoteFetchOptions {
  /** Prazo de cada chamada, em ms. Padrão: 30.000. */
  timeoutMs?: number;
  /** O `fetch` de verdade; os testes trocam. */
  base?: typeof fetch;
}

export function createRemoteFetch(baseUrl: string, options: RemoteFetchOptions = {}): FetchApi {
  const target = parseFakeShopifyUrl(baseUrl);
  const base = options.base ?? fetch;
  const timeoutMs = options.timeoutMs ?? 30_000;
  return (url, init = {}) => {
    const source = new URL(url);
    const destination = new URL(`${source.pathname}${source.search}`, target);
    const timeout = AbortSignal.timeout(timeoutMs);
    return base(destination, {
      ...init,
      redirect: 'error',
      signal: init.signal ? AbortSignal.any([timeout, init.signal]) : timeout,
    });
  };
}
