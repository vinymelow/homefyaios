/**
 * O ÚNICO caminho de rede do conector da Evolution. A chave viaja num cabeçalho (`apikey`), então o destino não pode ser "qualquer
 * lugar": só a origem configurada e só os quatro caminhos que o Alfred usa, todos da instância configurada. Redirecionamento é
 * erro (o `fetch` repetiria o cabeçalho da chave para o novo destino), e toda chamada tem prazo.
 */
import { EVOLUTION_INSTANCE_PATTERN } from './version';
import { EvolutionError } from './errors';

export interface FetchInit {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  signal?: AbortSignal;
  redirect?: 'error' | 'follow' | 'manual';
}

/** O mesmo formato do `fetch` global, só com o que o conector usa. */
export type FetchApi = (url: string, init?: FetchInit) => Promise<Response>;

/** Os caminhos que o Alfred chama na Evolution (v2.3), por instância. */
export const evolutionPaths = (instance: string) =>
  ({
    sendText: `/message/sendText/${instance}`,
    connectionState: `/instance/connectionState/${instance}`,
    setWebhook: `/webhook/set/${instance}`,
    findWebhook: `/webhook/find/${instance}`,
  }) as const;

export interface GuardedFetchOptions {
  /** A origem da Evolution (`https://evolution.exemplo.com` ou `http://evolution:8080` na rede do Compose). */
  baseUrl: string;
  instance: string;
  /** Prazo de cada chamada, em ms. */
  timeoutMs: number;
  /** O `fetch` de verdade; os testes trocam. */
  base?: FetchApi;
}

export function guardedFetch(options: GuardedFetchOptions): FetchApi {
  if (!EVOLUTION_INSTANCE_PATTERN.test(options.instance)) {
    throw new EvolutionError('bad_destination', 'o nome da instância da Evolution é inválido');
  }
  const origin = new URL(options.baseUrl).origin;
  const allowed = new Set<string>(Object.values(evolutionPaths(options.instance)));
  const base: FetchApi = options.base ?? ((url, init) => fetch(url, init));
  return (url, init = {}) => {
    const target = new URL(url);
    if (
      target.origin !== origin ||
      target.username !== '' ||
      target.password !== '' ||
      !allowed.has(target.pathname) ||
      target.search !== '' ||
      target.hash !== ''
    ) {
      // Não repete a URL recebida: ela pode ser exatamente o endereço que alguém tentou injetar.
      return Promise.reject(
        new EvolutionError(
          'bad_destination',
          'destino fora da Evolution configurada: a chamada foi barrada',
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

/** Rede interna: o nome de um serviço do Compose (sem ponto), `localhost` ou um IP privado. Só nela `http` é aceito. */
export function isInternalHost(hostname: string): boolean {
  const host = hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (host === 'localhost' || host === '::1') return true;
  if (!host.includes('.') && !host.includes(':')) return true;
  if (/^127\./.test(host) || /^10\./.test(host) || /^192\.168\./.test(host)) return true;
  const private172 = /^172\.(\d{1,3})\./.exec(host);
  if (private172 && Number(private172[1]) >= 16 && Number(private172[1]) <= 31) return true;
  return /^f[cd][0-9a-f]{2}:/i.test(host) || /^fe80:/i.test(host);
}

/** Valida `EVOLUTION_URL`: `https` em qualquer lugar; `http` só dentro da rede interna. Devolve a origem, sem barra final. */
export function parseEvolutionUrl(raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.username !== '' || url.password !== '' || url.search !== '' || url.hash !== '')
    return null;
  if (url.pathname !== '/') return null;
  if (url.protocol === 'https:') return url.origin;
  if (url.protocol === 'http:' && isInternalHost(url.hostname)) return url.origin;
  return null;
}
