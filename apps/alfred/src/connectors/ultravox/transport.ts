/**
 * O ÚNICO caminho de rede do conector da Ultravox. A chave viaja num cabeçalho (`X-API-Key`), então o destino não pode ser "qualquer
 * lugar": só a origem configurada e só `POST /api/calls`. Redirecionamento é erro (o `fetch` repetiria o cabeçalho da chave para o
 * novo destino), e toda chamada tem prazo.
 */
import { UltravoxError } from './errors';
import { ULTRAVOX_CALLS_PATH } from './version';

export interface FetchInit {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  signal?: AbortSignal;
  redirect?: 'error' | 'follow' | 'manual';
}

/** O mesmo formato do `fetch` global, só com o que o conector usa. */
export type FetchApi = (url: string, init?: FetchInit) => Promise<Response>;

export interface GuardedFetchOptions {
  /** A origem da Ultravox (`https://api.ultravox.ai`) ou, na falsa de rede, `http://fake-ultravox:4030`. */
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
    if (
      target.origin !== origin ||
      target.username !== '' ||
      target.password !== '' ||
      target.pathname !== ULTRAVOX_CALLS_PATH ||
      target.search !== '' ||
      target.hash !== '' ||
      (init.method ?? 'GET') !== 'POST'
    ) {
      // Não repete a URL recebida: ela pode ser exatamente o endereço que alguém tentou injetar.
      return Promise.reject(
        new UltravoxError(
          'bad_destination',
          'destino fora da Ultravox configurada: a chamada foi barrada',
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
