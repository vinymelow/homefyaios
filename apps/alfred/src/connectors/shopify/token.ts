/**
 * De onde vem o token de acesso da Shopify (ADR-058; G-198; Q-27). Cada app (o de LEITURA e o de ESCRITA, Q-06) se conecta de UM de dois modos:
 *
 *  - `static`: o token fixo de um app personalizado antigo. O provedor só o devolve.
 *  - `client_credentials`: o Client ID e o Client secret de um app do Dev Dashboard. O provedor troca os dois por um token
 *    (`POST https://<loja>.myshopify.com/admin/oauth/access_token`, `grant_type=client_credentials`), que vale ~24 h e NÃO tem
 *    refresh token: renovar é repetir o pedido. O provedor guarda o token SÓ na memória do processo, renova antes de vencer e
 *    refaz a troca quando alguém o invalida (a loja respondeu 401).
 *
 * O que protege o segredo (INV-008): o destino é fixo (a loja configurada, `https`, sem redirecionamento, com prazo); a resposta é
 * validada com zod antes de qualquer uso (INV-004); nenhum erro, log ou campo público leva o secret, o token ou o texto que a
 * Shopify devolveu. O token nunca vai ao banco, ao cofre, ao Ledger nem a uma resposta da API.
 *
 * Os formatos vêm da DOCUMENTAÇÃO da Shopify (nenhuma chamada real foi feita daqui; ver a ADR-058, "O que NÃO está provado").
 */
import { z } from 'zod';
import { ValidationError } from '@homefy/core';
import { noopLogger, type Logger } from '../../lib/logger';
import { ShopifyError } from './errors';
import type { FetchApi } from './transport';
import { SHOP_DOMAIN_PATTERN } from './version';

/** Como um app da Shopify está conectado. Contém segredo: nunca registrar. */
export type ShopifyAuth =
  | { kind: 'static'; token: string }
  | { kind: 'client_credentials'; clientId: string; clientSecret: string };

/** O que, de uma conexão, não pode aparecer em log (INV-008): o token fixo ou o Client secret. */
export const shopifyAuthSecrets = (auth: ShopifyAuth): string[] =>
  auth.kind === 'static' ? [auth.token] : [auth.clientSecret];

export interface ShopifyTokenProvider {
  readonly kind: ShopifyAuth['kind'];
  /** O token vigente; troca ou renova se for preciso. Chamadas simultâneas esperam a MESMA troca. */
  get(signal?: AbortSignal): Promise<string>;
  /**
   * A loja recusou o token: o próximo `get()` faz a troca de novo. Com `stale`, só invalida se o token guardado ainda é esse (duas
   * chamadas que levaram 401 com o mesmo token não provocam duas trocas). Devolve `false` quando não há o que renovar (token fixo).
   */
  invalidate(stale?: string): boolean;
}

/** O caminho da troca. Fixo: é o único destino, além do GraphQL, para onde um segredo da Shopify viaja. */
export const TOKEN_PATH = '/admin/oauth/access_token';
/** Renova quando faltar menos que isto para vencer. */
export const DEFAULT_RENEW_BEFORE_MS = 10 * 60 * 1000;
const DEFAULT_TIMEOUT_MS = 15_000;
const MAX_RESPONSE_BYTES = 64 * 1024;

/** A resposta documentada da concessão: sem refresh token. Campos a mais são ignorados (a Shopify pode acrescentar). */
export const TokenGrantResponse = z.object({
  access_token: z.string().min(8).max(4096),
  scope: z.string().max(4096),
  expires_in: z
    .number()
    .int()
    .min(1)
    .max(366 * 24 * 3600),
});
export type TokenGrantResponse = z.infer<typeof TokenGrantResponse>;

/** O pedido, conferido antes de sair: nunca se manda um pedido pela metade. */
const TokenGrantRequest = z.strictObject({
  grant_type: z.literal('client_credentials'),
  client_id: z.string().min(1).max(256),
  client_secret: z.string().min(1).max(512),
});

/** O corpo de erro do OAuth: só o CÓDIGO interessa (a descrição é texto da Shopify e não é repetida, INV-004). */
const TokenGrantError = z.object({ error: z.string().max(100) });

export interface TokenProviderOptions {
  /** `<loja>.myshopify.com`: o único destino da troca. */
  shopDomain: string;
  auth: ShopifyAuth;
  /** Troca o transporte (a Shopify falsa e os testes). Sem isto, só o `https` da loja configurada é alcançável. */
  fetch?: FetchApi;
  /** O `fetch` de verdade por baixo do transporte guardado; os testes trocam. */
  base?: typeof fetch;
  timeoutMs?: number;
  renewBeforeMs?: number;
  now?: () => number;
  logger?: Logger;
}

export function createShopifyTokenProvider(options: TokenProviderOptions): ShopifyTokenProvider {
  if (options.auth.kind === 'static') return new StaticToken(options.auth.token);
  return new ClientCredentialsToken(options, options.auth);
}

/** O token fixo como provedor (testes e apps antigos). */
export const staticShopifyToken = (token: string): ShopifyTokenProvider => new StaticToken(token);

class StaticToken implements ShopifyTokenProvider {
  readonly kind = 'static' as const;
  readonly #token: string;
  constructor(token: string) {
    this.#token = token;
  }
  get(): Promise<string> {
    return Promise.resolve(this.#token);
  }
  invalidate(): boolean {
    return false;
  }
}

/** Só `https://<a loja>/admin/oauth/access_token`, sem redirecionamento (o `fetch` repetiria o corpo com o secret) e com prazo. */
function guardedTokenFetch(shopDomain: string, timeoutMs: number, base: typeof fetch): FetchApi {
  return (url, init = {}) => {
    const target = new URL(url);
    if (
      target.protocol !== 'https:' ||
      target.hostname !== shopDomain ||
      target.port !== '' ||
      target.username !== '' ||
      target.password !== '' ||
      target.pathname !== TOKEN_PATH ||
      target.search !== ''
    ) {
      return Promise.reject(
        new ShopifyError(
          'bad_destination',
          'destino fora da loja configurada: a troca foi barrada',
        ),
      );
    }
    const timeout = AbortSignal.timeout(timeoutMs);
    return base(url, {
      ...init,
      redirect: 'error',
      signal: init.signal ? AbortSignal.any([timeout, init.signal]) : timeout,
    });
  };
}

class ClientCredentialsToken implements ShopifyTokenProvider {
  readonly kind = 'client_credentials' as const;
  readonly #url: string;
  readonly #body: string;
  readonly #fetch: FetchApi;
  readonly #renewBeforeMs: number;
  readonly #now: () => number;
  readonly #log: Logger;
  #current: { token: string; expiresAt: number } | null = null;
  #pending: Promise<string> | null = null;

  constructor(
    options: TokenProviderOptions,
    auth: Extract<ShopifyAuth, { kind: 'client_credentials' }>,
  ) {
    if (!SHOP_DOMAIN_PATTERN.test(options.shopDomain)) {
      throw new ValidationError(
        'shopify.bad_shop_domain',
        'SHOPIFY_SHOP_DOMAIN deve ser <loja>.myshopify.com (o secret só pode ir para o domínio da loja)',
      );
    }
    const request = TokenGrantRequest.safeParse({
      grant_type: 'client_credentials',
      client_id: auth.clientId,
      client_secret: auth.clientSecret,
    });
    if (!request.success) {
      // Sem os valores e sem a mensagem do zod (ela poderia citar o que recebeu).
      throw new ValidationError(
        'shopify.oauth_bad_request',
        'o Client ID ou o Client secret está vazio ou grande demais',
      );
    }
    this.#url = `https://${options.shopDomain}${TOKEN_PATH}`;
    this.#body = new URLSearchParams(request.data).toString();
    this.#fetch =
      options.fetch ??
      guardedTokenFetch(
        options.shopDomain,
        options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
        options.base ?? fetch,
      );
    this.#renewBeforeMs = options.renewBeforeMs ?? DEFAULT_RENEW_BEFORE_MS;
    this.#now = options.now ?? Date.now;
    this.#log = options.logger ?? noopLogger;
  }

  get(signal?: AbortSignal): Promise<string> {
    const current = this.#current;
    if (current !== null && current.expiresAt - this.#now() > this.#renewBeforeMs) {
      return Promise.resolve(current.token);
    }
    // Uma troca só, por mais chamadas que cheguem juntas. O sinal de quem chegou primeiro não cancela a troca dos outros.
    this.#pending ??= this.#mint().finally(() => {
      this.#pending = null;
    });
    const pending = this.#pending;
    if (signal === undefined) return pending;
    signal.throwIfAborted();
    return new Promise<string>((resolve, reject) => {
      const onAbort = (): void => reject(signal.reason as Error);
      signal.addEventListener('abort', onAbort, { once: true });
      pending.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort));
    });
  }

  invalidate(stale?: string): boolean {
    if (stale === undefined || this.#current?.token === stale) this.#current = null;
    return true;
  }

  async #mint(): Promise<string> {
    let response: Response;
    try {
      response = await this.#fetch(this.#url, {
        method: 'POST',
        headers: {
          'content-type': 'application/x-www-form-urlencoded',
          accept: 'application/json',
        },
        body: this.#body,
      });
    } catch (error) {
      if (error instanceof ShopifyError) throw error;
      // A causa não é encadeada: a mensagem de um erro de rede pode citar a URL ou o corpo.
      throw new ShopifyError(
        'oauth_network',
        'falha de rede ao pedir o token à Shopify (a loja não respondeu ou o prazo venceu)',
        { retryable: true },
      );
    }

    const body = await readJson(response);
    if (!response.ok) throw classifyRefusal(response.status, body);

    const parsed = TokenGrantResponse.safeParse(body);
    if (!parsed.success) {
      // Só os CAMINHOS dos campos: a mensagem do zod não entra (poderia repetir um valor recebido).
      const fields = parsed.error.issues.slice(0, 3).map((i) => i.path.join('.') || '(raiz)');
      throw new ShopifyError(
        'oauth_bad_response',
        'a Shopify respondeu à troca de token num formato inesperado',
        { details: { fields } },
      );
    }
    const { access_token: token, expires_in: expiresIn } = parsed.data;
    this.#current = { token, expiresAt: this.#now() + expiresIn * 1000 };
    this.#log.info(
      { validadeSegundos: expiresIn, escopos: parsed.data.scope.split(',').filter(Boolean).length },
      'token da Shopify obtido por client credentials (guardado só em memória)',
    );
    return token;
  }
}

async function readJson(response: Response): Promise<unknown> {
  try {
    const text = await response.text();
    if (text.length > MAX_RESPONSE_BYTES) return null;
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

/** A recusa da troca, pelo CÓDIGO do OAuth e pelo status. Nunca o texto da Shopify, nunca o que foi enviado. */
function classifyRefusal(status: number, body: unknown): ShopifyError {
  const parsed = TokenGrantError.safeParse(body);
  const code = parsed.success ? parsed.data.error.toLowerCase() : '';
  if (code === 'shop_not_permitted') {
    return new ShopifyError(
      'oauth_shop_not_permitted',
      'este app não pode gerar token para esta loja (o app e a loja precisam estar na mesma organização)',
      { status },
    );
  }
  if (code === 'invalid_client' || code === 'application_cannot_be_found' || status === 401) {
    return new ShopifyError(
      'oauth_invalid_client',
      'a Shopify recusou o Client ID ou o Client secret',
      { status },
    );
  }
  if (status === 429 || status >= 500) {
    return new ShopifyError(
      'oauth_unavailable',
      `a Shopify não atendeu a troca de token (HTTP ${status})`,
      { retryable: true, status },
    );
  }
  if (status === 404) {
    return new ShopifyError(
      'oauth_shop_not_found',
      'a Shopify não achou a loja na troca de token',
      {
        status,
      },
    );
  }
  return new ShopifyError('oauth_refused', `a Shopify recusou a troca de token (HTTP ${status})`, {
    status,
  });
}
