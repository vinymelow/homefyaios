/**
 * O cliente do WinningHunter (ADR-044 §4; INV-007): busca produtos/anúncios e lê o crédito, com a chave num cabeçalho. SÓ busca e
 * crédito (D-05). A chave existe só no processo dos agentes (INV-001) e nunca vai ao navegador nem ao log. Esta camada NÃO tenta de
 * novo: a busca custa crédito, então repetir é decisão de quem chama.
 *
 * O corpo que SAI é conferido contra um schema fixado antes de ir à rede; o que VOLTA é dado não confiável (INV-004), lido com um
 * schema tolerante (ignora chaves a mais) e depois saneado item a item (`normalize.ts`). Uma resposta que foge do contrato é
 * `bad_response`, nunca um dado meio cru.
 */
import { z } from 'zod';
import { reasonForStatus, WinningHunterError } from './errors';
import { safeCount, safeId, safeIso, safeKind, safePlatform, safeText, safeUrl } from './normalize';
import type {
  ReaderCallOptions,
  WinningHunterCredits,
  WinningHunterReader,
  WinningHunterResult,
  WinningHunterSearchQuery,
} from './reader';
import { guardedFetch, type FetchApi } from './transport';
import {
  WH_API_KEY_HEADER,
  WH_CREDITS_PATH,
  WH_MAX_RESULTS,
  WH_SEARCH_KINDS,
  WH_SEARCH_PATH,
} from './version';

const DEFAULT_TIMEOUT_MS = 20_000;

/** O corpo que o Alfred ENVIA na busca. Conferido antes de sair: uma divergência é bug nosso e nunca chega à rede. */
const SearchRequestBody = z.strictObject({
  kind: z.enum(WH_SEARCH_KINDS),
  terms: z.string().trim().min(1).max(200),
  market: z
    .string()
    .trim()
    .regex(/^[A-Za-z]{2}$/, 'mercado ISO de 2 letras'),
  limit: z.number().int().min(1).max(WH_MAX_RESULTS),
});

/** O que o Alfred LÊ da busca (tolerante: as outras chaves, e são muitas, são ignoradas; cada item é saneado depois). */
const SearchResponse = z.looseObject({
  results: z.array(z.unknown()).max(500),
});

const CreditsResponse = z.looseObject({
  remaining: z.unknown(),
  resetsAt: z.unknown().optional(),
});

export interface HttpWinningHunterOptions {
  /** A origem do WinningHunter (ou da falsa de rede). */
  baseUrl: string;
  /** Contém segredo: nunca registrar. */
  apiKey: string;
  mode: 'real' | 'fake';
  timeoutMs?: number;
  /** O `fetch` de verdade; os testes trocam. */
  fetch?: FetchApi;
}

export function createWinningHunterReader(options: HttpWinningHunterOptions): WinningHunterReader {
  return new HttpWinningHunterReader(options);
}

class HttpWinningHunterReader implements WinningHunterReader {
  readonly mode: 'real' | 'fake';
  readonly #fetch: FetchApi;
  readonly #base: string;
  readonly #apiKey: string;

  constructor(options: HttpWinningHunterOptions) {
    this.mode = options.mode;
    this.#base = new URL(options.baseUrl).origin;
    this.#apiKey = options.apiKey;
    this.#fetch = guardedFetch({
      baseUrl: options.baseUrl,
      timeoutMs: options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
      ...(options.fetch === undefined ? {} : { base: options.fetch }),
    });
  }

  async search(
    query: WinningHunterSearchQuery,
    options: ReaderCallOptions = {},
  ): Promise<WinningHunterResult[]> {
    const body = SearchRequestBody.safeParse({
      kind: query.kind,
      terms: query.terms,
      market: query.market,
      limit: Math.min(query.limit, WH_MAX_RESULTS),
    });
    if (!body.success) {
      throw new WinningHunterError('bad_request', 'a busca foge do schema fixado');
    }
    const json = await this.#call(WH_SEARCH_PATH, 'POST', JSON.stringify(body.data), options);
    const parsed = SearchResponse.safeParse(json);
    if (!parsed.success) {
      throw new WinningHunterError('bad_response', 'a resposta de busca foge do contrato');
    }
    // Cada item é saneado (INV-004) e o número total é cortado no teto, aconteça o que acontecer na fonte.
    return parsed.data.results.slice(0, WH_MAX_RESULTS).map((raw) => {
      const item = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
      return {
        id: safeId(item.id),
        kind: safeKind(item.kind, query.kind),
        title: safeText(item.title),
        url: safeUrl(item.url),
        platform: safePlatform(item.platform),
        firstSeen: safeIso(item.firstSeen),
        daysRunning: safeCount(item.daysRunning),
      } satisfies WinningHunterResult;
    });
  }

  async checkCredits(options: ReaderCallOptions = {}): Promise<WinningHunterCredits> {
    const json = await this.#call(WH_CREDITS_PATH, 'GET', undefined, options);
    const parsed = CreditsResponse.safeParse(json);
    const remaining = parsed.success ? safeCount(parsed.data.remaining) : null;
    if (remaining === null) {
      throw new WinningHunterError('bad_response', 'o saldo de crédito foge do contrato');
    }
    return { remaining, resetsAt: parsed.success ? safeIso(parsed.data.resetsAt) : null };
  }

  async #call(
    path: string,
    method: 'GET' | 'POST',
    body: string | undefined,
    options: ReaderCallOptions,
  ): Promise<unknown> {
    const url = `${this.#base}${path}`;
    const headers: Record<string, string> = {
      accept: 'application/json',
      [WH_API_KEY_HEADER]: this.#apiKey,
    };
    if (body !== undefined) headers['content-type'] = 'application/json';
    let response: Response;
    try {
      response = await this.#fetch(url, {
        method,
        headers,
        ...(body === undefined ? {} : { body }),
        ...(options.signal === undefined ? {} : { signal: options.signal }),
      });
    } catch (error) {
      if (error instanceof WinningHunterError) throw error;
      const name = error instanceof Error ? error.name : '';
      if (name === 'TimeoutError' || name === 'AbortError') {
        throw new WinningHunterError('timeout', 'o WinningHunter não respondeu no prazo', {
          retryable: true,
          cause: error,
        });
      }
      throw new WinningHunterError('network', 'não foi possível falar com o WinningHunter', {
        retryable: true,
        cause: error,
      });
    }

    const status = response.status;
    if (status < 200 || status >= 300) {
      const reason = reasonForStatus(status);
      // A mensagem é fixa: o corpo do erro vem da fonte e não pode vazar (INV-004/INV-008).
      throw new WinningHunterError(
        reason,
        reason === 'unauthorized'
          ? 'o WinningHunter recusou a chave de pesquisa'
          : reason === 'credits_exhausted'
            ? 'o crédito de pesquisa do WinningHunter acabou'
            : reason === 'unavailable'
              ? 'o WinningHunter está indisponível agora'
              : 'o WinningHunter recusou o pedido',
        { status, retryable: reason === 'unavailable' || reason === 'credits_exhausted' },
      );
    }

    try {
      return await response.json();
    } catch {
      throw new WinningHunterError(
        'bad_response',
        'o WinningHunter respondeu algo que não é JSON',
        {
          status,
        },
      );
    }
  }
}
