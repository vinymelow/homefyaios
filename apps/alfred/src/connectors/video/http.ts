/**
 * O ÚNICO caminho de rede JSON dos provedores de vídeo (como `ultravox/transport.ts`). A chave viaja num cabeçalho, então o destino não
 * pode ser "qualquer lugar": só a origem configurada. Redirecionamento é erro (o `fetch` repetiria o cabeçalho para o novo destino),
 * toda chamada tem prazo e a resposta tem tamanho máximo. O corpo recebido nunca vai para uma mensagem de erro (INV-004).
 */
import { reasonForStatus, VideoProviderError } from './errors';

export interface FetchInit {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  signal?: AbortSignal;
  redirect?: 'error' | 'follow' | 'manual';
}

/** O mesmo formato do `fetch` global, só com o que o conector usa. */
export type FetchApi = (url: string, init?: FetchInit) => Promise<Response>;

export interface JsonCall {
  method: 'GET' | 'POST';
  /** Sempre começa por `/`. */
  path: string;
  headers?: Record<string, string>;
  body?: unknown;
}

export interface JsonResult {
  status: number;
  /** O corpo, se era JSON; `null` se não era (ou veio vazio). */
  body: unknown;
}

export interface JsonClientOptions {
  provider: string;
  /** A origem do provedor (`https://api.klingai.com`) ou, na falsa de rede, `http://fake-video:4040`. */
  baseUrl: string;
  timeoutMs: number;
  /** Tamanho máximo da resposta. Padrão: 512 KB (são respostas de status, nunca o vídeo). */
  maxBytes?: number;
  /** O `fetch` de verdade; os testes trocam. */
  fetch?: FetchApi;
}

const DEFAULT_MAX_BYTES = 512 * 1024;

async function readLimited(
  response: Response,
  maxBytes: number,
  provider: string,
): Promise<string> {
  const declared = Number(response.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > maxBytes) {
    throw new VideoProviderError(
      provider,
      'bad_response',
      'a resposta do provedor é grande demais para um status',
    );
  }
  if (!response.body) return '';
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      throw new VideoProviderError(
        provider,
        'bad_response',
        'a resposta do provedor passou do tamanho máximo',
      );
    }
    chunks.push(value);
  }
  return new TextDecoder('utf-8').decode(Buffer.concat(chunks));
}

export function createJsonClient(
  options: JsonClientOptions,
): (call: JsonCall) => Promise<JsonResult> {
  const base = new URL(options.baseUrl);
  const doFetch: FetchApi = options.fetch ?? ((url, init) => fetch(url, init));
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;

  return async (call) => {
    const target = new URL(call.path, base);
    if (
      !call.path.startsWith('/') ||
      target.origin !== base.origin ||
      target.username !== '' ||
      target.password !== '' ||
      target.hash !== ''
    ) {
      // Não repete o endereço recebido: pode ser exatamente o que alguém tentou injetar.
      throw new VideoProviderError(
        options.provider,
        'bad_destination',
        'destino fora do provedor configurado: a chamada foi barrada',
      );
    }
    let response: Response;
    try {
      response = await doFetch(target.toString(), {
        method: call.method,
        headers: {
          accept: 'application/json',
          ...(call.body === undefined ? {} : { 'content-type': 'application/json' }),
          ...call.headers,
        },
        ...(call.body === undefined ? {} : { body: JSON.stringify(call.body) }),
        redirect: 'error',
        signal: AbortSignal.timeout(options.timeoutMs),
      });
    } catch (error) {
      const name = error instanceof Error ? error.name : '';
      if (name === 'TimeoutError' || name === 'AbortError') {
        throw new VideoProviderError(
          options.provider,
          'timeout',
          `o provedor não respondeu em ${options.timeoutMs} ms`,
          { cause: error },
        );
      }
      throw new VideoProviderError(
        options.provider,
        'network',
        'não consegui falar com o provedor',
        { cause: error },
      );
    }
    const text = await readLimited(response, maxBytes, options.provider);
    let body: unknown = null;
    if (text.trim() !== '' && /json/i.test(response.headers.get('content-type') ?? '')) {
      try {
        body = JSON.parse(text);
      } catch {
        if (response.ok) {
          throw new VideoProviderError(
            options.provider,
            'bad_response',
            'o provedor respondeu um JSON que não consegui ler',
            { status: response.status },
          );
        }
      }
    }
    return { status: response.status, body };
  };
}

/** Falha HTTP sem contrato próprio: o motivo vem só do status. */
export function failForStatus(provider: string, status: number, what: string): never {
  const reason = reasonForStatus(status);
  throw new VideoProviderError(provider, reason, `${what}: o provedor respondeu ${status}`, {
    status,
  });
}
