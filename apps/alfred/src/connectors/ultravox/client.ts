/**
 * O cliente da Ultravox (ADR-040; INV-007; INV-026): cria a chamada com a chave `X-API-Key` e devolve o que o navegador precisa para
 * entrar (`joinUrl`) e o id da chamada. A chave existe só no `alfred-api` e nunca vai ao navegador. Esta camada NÃO tenta de novo:
 * criar a chamada duas vezes custaria duas vezes, então repetir é decisão de quem chama (a rota usa `Idempotency-Key`).
 */
import { z } from 'zod';
import { reasonForStatus, UltravoxError } from './errors';
import { UltravoxCallRequest } from './call-request';
import { guardedFetch, type FetchApi } from './transport';
import { ULTRAVOX_CALLS_PATH } from './version';

export interface CreatedCall {
  /** O id da chamada na Ultravox. */
  callId: string;
  /** Por onde o navegador entra: `wss://…` (ou `https://…`) na Ultravox de verdade; `fake:<id>` na falsa. */
  joinUrl: string;
}

export interface CallOptions {
  signal?: AbortSignal;
}

export interface UltravoxClient {
  readonly mode: 'real' | 'fake';
  createCall(request: UltravoxCallRequest, options?: CallOptions): Promise<CreatedCall>;
}

export interface HttpUltravoxClientOptions {
  /** A origem da Ultravox (ou da falsa de rede). */
  baseUrl: string;
  /** Contém segredo: nunca registrar. */
  apiKey: string;
  mode: 'real' | 'fake';
  timeoutMs?: number;
  /** O `fetch` de verdade; os testes trocam. */
  fetch?: FetchApi;
}

const DEFAULT_TIMEOUT_MS = 15_000;

/** O que o Alfred lê da resposta (as outras chaves, e são muitas, são ignoradas). */
const CreateCallResponse = z.looseObject({
  callId: z.string().min(1).max(200),
  joinUrl: z.string().min(1).max(2000),
});

/** O endereço de entrada vai para o navegador: só os esquemas esperados passam (nada de `javascript:` ou `data:`). */
export function joinUrlAllowed(joinUrl: string, mode: 'real' | 'fake'): boolean {
  let url: URL;
  try {
    url = new URL(joinUrl);
  } catch {
    return false;
  }
  if (url.protocol === 'wss:' || url.protocol === 'https:') return url.username === '';
  // `fake:` só vale na Ultravox falsa; o transporte falso do navegador é o único que o entende.
  return mode === 'fake' && url.protocol === 'fake:';
}

export function createUltravoxClient(options: HttpUltravoxClientOptions): UltravoxClient {
  return new HttpUltravoxClient(options);
}

class HttpUltravoxClient implements UltravoxClient {
  readonly mode: 'real' | 'fake';
  readonly #fetch: FetchApi;
  readonly #url: string;
  readonly #apiKey: string;

  constructor(options: HttpUltravoxClientOptions) {
    this.mode = options.mode;
    this.#url = new URL(ULTRAVOX_CALLS_PATH, options.baseUrl).toString();
    this.#apiKey = options.apiKey;
    this.#fetch = guardedFetch({
      baseUrl: options.baseUrl,
      timeoutMs: options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
      ...(options.fetch === undefined ? {} : { base: options.fetch }),
    });
  }

  async createCall(request: UltravoxCallRequest, options: CallOptions = {}): Promise<CreatedCall> {
    // O corpo é conferido contra o schema fixado ANTES de sair: uma divergência é bug nosso e nunca chega à rede.
    const body = UltravoxCallRequest.safeParse(request);
    if (!body.success) {
      throw new UltravoxError('bad_request', 'o corpo da chamada foge do schema fixado');
    }
    let response: Response;
    try {
      response = await this.#fetch(this.#url, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json',
          'x-api-key': this.#apiKey,
        },
        body: JSON.stringify(body.data),
        ...(options.signal === undefined ? {} : { signal: options.signal }),
      });
    } catch (error) {
      if (error instanceof UltravoxError) throw error;
      const name = error instanceof Error ? error.name : '';
      if (name === 'TimeoutError' || name === 'AbortError') {
        throw new UltravoxError('timeout', 'a Ultravox não respondeu no prazo', {
          retryable: true,
          cause: error,
        });
      }
      throw new UltravoxError('network', 'não foi possível falar com a Ultravox', {
        retryable: true,
        cause: error,
      });
    }

    const status = response.status;
    if (status < 200 || status >= 300) {
      const reason = reasonForStatus(status);
      throw new UltravoxError(
        reason,
        reason === 'unauthorized'
          ? 'a Ultravox recusou a chave de API'
          : reason === 'unavailable'
            ? 'a Ultravox está indisponível agora'
            : 'a Ultravox recusou o pedido de chamada',
        { status, retryable: reason === 'unavailable' },
      );
    }

    let json: unknown;
    try {
      json = await response.json();
    } catch {
      throw new UltravoxError('bad_response', 'a Ultravox respondeu algo que não é JSON', {
        status,
      });
    }
    const parsed = CreateCallResponse.safeParse(json);
    if (!parsed.success || !joinUrlAllowed(parsed.data.joinUrl, this.mode)) {
      throw new UltravoxError('bad_response', 'a resposta da Ultravox foge do contrato', {
        status,
      });
    }
    return { callId: parsed.data.callId, joinUrl: parsed.data.joinUrl };
  }
}
