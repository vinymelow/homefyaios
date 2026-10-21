/**
 * O ÚNICO caminho de rede do conector do WinningHunter. A chave viaja num cabeçalho, então o destino não pode ser "qualquer lugar":
 * só a origem configurada e só as rotas conhecidas (`/v1/search`, `/v1/credits`), cada uma com o seu método. Redirecionamento é erro
 * (o `fetch` repetiria o cabeçalho da chave para o novo destino), e toda chamada tem prazo.
 */
import { WinningHunterError } from './errors';
import { WH_CREDITS_PATH, WH_SEARCH_PATH } from './version';

export interface FetchInit {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  signal?: AbortSignal;
  redirect?: 'error' | 'follow' | 'manual';
}

/** O mesmo formato do `fetch` global, só com o que o conector usa. */
export type FetchApi = (url: string, init?: FetchInit) => Promise<Response>;

/** Rota e método permitidos: tudo o mais é barrado antes de sair. */
const ALLOWED: ReadonlyArray<{ path: string; method: string }> = [
  { path: WH_SEARCH_PATH, method: 'POST' },
  { path: WH_CREDITS_PATH, method: 'GET' },
];

export interface GuardedFetchOptions {
  /** A origem do WinningHunter (`https://api.winninghunter.com`) ou, na falsa de rede, `http://fake-winninghunter:4040`. */
  baseUrl: string;
  /** Prazo de cada chamada, em ms. */
  timeoutMs: number;
  /** O `fetch` de verdade; os testes trocam. */
  base?: FetchApi;
}

export function guardedFetch(options: GuardedFetchOptions): FetchApi {
  const origin = new URL(options.baseUrl).origin;
  const base: FetchApi = options.base ?? ((url, init) => fetch(url, init));
  return (url, init = {}) => {
    const target = new URL(url);
    const method = init.method ?? 'GET';
    const allowed = ALLOWED.some((a) => a.path === target.pathname && a.method === method);
    if (
      target.origin !== origin ||
      target.username !== '' ||
      target.password !== '' ||
      target.search !== '' ||
      target.hash !== '' ||
      !allowed
    ) {
      // Não repete a URL recebida: ela pode ser exatamente o endereço que alguém tentou injetar (INV-004).
      return Promise.reject(
        new WinningHunterError(
          'bad_destination',
          'destino fora do WinningHunter configurado: a chamada foi barrada',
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
