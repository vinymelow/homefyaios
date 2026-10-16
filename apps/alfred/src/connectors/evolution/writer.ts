/**
 * O conector de ESCRITA da Evolution (T-402; ADR-039; INV-001). É o único código do repositório que fala com a Evolution com a
 * chave de escrita da instância, e só o `alfred-executor` o importa (regra de lint: `executors/**` e `main.executor.ts`).
 *
 * Faz o que o X3 e a operação precisam, e nada além: enviar um texto, ver se a instância está conectada e registrar ou ler o
 * webhook. Não sabe enviar para grupo, mandar mídia nem apagar conversa. Quem decide SE, QUANDO e O QUÊ enviar é o planejador
 * (`alfred-api`) e o enviador; aqui só se envia, com o destino guardado, prazo e zod em toda resposta.
 *
 * Esta camada NÃO tenta de novo: o envio de texto não tem chave de idempotência na Evolution, então repetir é decisão do
 * enviador (que grava o estado antes e depois, ADR-039 ponto 4). Os erros dizem se repetir adianta (`retryable`).
 */
import { z } from 'zod';
import { EvolutionError } from './errors';
import { evolutionPaths, guardedFetch, type FetchApi } from './transport';
import { EVOLUTION_SECRET_HEADER } from './webhook';

export type ConnectionState = 'open' | 'connecting' | 'close';

export interface SendTextInput {
  /** O destinatário, só dígitos (E.164 sem "+"). */
  number: string;
  text: string;
  /** Quanto a Evolution "digita" antes de enviar, em ms (parece gente; o Baileys pune ritmo inumano). */
  delayMs?: number;
}

export interface SendTextResult {
  /** O id da mensagem na plataforma (`key.id`): é o que o dono cita ao responder. `null` se a resposta veio sem ele. */
  externalId: string | null;
  status: string | null;
}

export interface WebhookRegistration {
  /** O endereço público que a Evolution chama (a origem do `alfred-api`, sem o sufixo do evento). */
  url: string;
  /** O segredo que a Evolution devolve no cabeçalho `X-Evolution-Secret` de cada entrega. */
  secret: string;
}

export interface WebhookSettings {
  enabled: boolean;
  url: string | null;
  byEvents: boolean;
  events: string[];
}

export interface CallOptions {
  signal?: AbortSignal;
}

export interface EvolutionWriter {
  readonly mode: 'fake' | 'real';
  sendText(input: SendTextInput, options?: CallOptions): Promise<SendTextResult>;
  connectionState(options?: CallOptions): Promise<ConnectionState>;
  /** Registra o webhook `MESSAGES_UPSERT` com o cabeçalho secreto (IMPLEMENTATION.md §10.4). */
  setWebhook(registration: WebhookRegistration, options?: CallOptions): Promise<void>;
  findWebhook(options?: CallOptions): Promise<WebhookSettings | null>;
}

export interface EvolutionWriterOptions {
  baseUrl: string;
  instance: string;
  /** A chave da instância. Contém segredo: nunca registrar. */
  apiKey: string;
  mode?: 'fake' | 'real';
  timeoutMs?: number;
  /** O `fetch` de verdade; os testes trocam. */
  fetch?: FetchApi;
}

const DEFAULT_TIMEOUT_MS = 15_000;
const MAX_TEXT = 4000;

// --- Contrato das respostas (v2.3). Tolerantes ao que não usamos, estritas no que usamos. -----------------------------

const SendResponse = z.looseObject({
  key: z.looseObject({ id: z.string().min(1).optional() }).optional(),
  status: z.string().optional(),
});

const ConnectionResponse = z.looseObject({
  instance: z.looseObject({ state: z.enum(['open', 'connecting', 'close']) }),
});

const WebhookFound = z.looseObject({
  enabled: z.boolean().optional(),
  url: z.string().nullish(),
  webhookByEvents: z.boolean().optional(),
  byEvents: z.boolean().optional(),
  events: z.array(z.string()).optional(),
});

export function createEvolutionWriter(options: EvolutionWriterOptions): EvolutionWriter {
  return new HttpEvolutionWriter(options);
}

class HttpEvolutionWriter implements EvolutionWriter {
  readonly mode: 'fake' | 'real';
  readonly #fetch: FetchApi;
  readonly #origin: string;
  readonly #apiKey: string;
  readonly #paths: ReturnType<typeof evolutionPaths>;

  constructor(options: EvolutionWriterOptions) {
    this.mode = options.mode ?? 'real';
    this.#origin = new URL(options.baseUrl).origin;
    this.#apiKey = options.apiKey;
    this.#paths = evolutionPaths(options.instance);
    this.#fetch = guardedFetch({
      baseUrl: options.baseUrl,
      instance: options.instance,
      timeoutMs: options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
      ...(options.fetch === undefined ? {} : { base: options.fetch }),
    });
  }

  async sendText(input: SendTextInput, options: CallOptions = {}): Promise<SendTextResult> {
    if (!/^\d{8,15}$/.test(input.number)) {
      throw new EvolutionError('rejected', 'o número do destinatário deve ter de 8 a 15 dígitos');
    }
    if (input.text.length === 0 || input.text.length > MAX_TEXT) {
      throw new EvolutionError('rejected', `o texto deve ter de 1 a ${MAX_TEXT} caracteres`);
    }
    const body = {
      number: input.number,
      text: input.text,
      linkPreview: false,
      ...(input.delayMs === undefined ? {} : { delay: input.delayMs }),
    };
    // Um 2xx quer dizer que a Evolution ACEITOU o envio. Se o corpo vier fora do contrato, a mensagem provavelmente saiu: não
    // se repete (o dono receberia duas) e não se perde; o X3 grava o envio sem o id e levanta o aviso de contrato.
    const json = await this.#call('POST', this.#paths.sendText, body, options, {
      lenientBody: true,
    });
    const parsed = SendResponse.safeParse(json);
    return {
      externalId: parsed.success ? (parsed.data.key?.id ?? null) : null,
      status: parsed.success ? (parsed.data.status ?? null) : null,
    };
  }

  async connectionState(options: CallOptions = {}): Promise<ConnectionState> {
    const json = await this.#call('GET', this.#paths.connectionState, undefined, options);
    const parsed = ConnectionResponse.safeParse(json);
    if (!parsed.success) {
      throw new EvolutionError(
        'bad_response',
        'a Evolution respondeu o estado da conexão fora do contrato',
      );
    }
    return parsed.data.instance.state;
  }

  async setWebhook(registration: WebhookRegistration, options: CallOptions = {}): Promise<void> {
    const url = new URL(registration.url);
    if (url.protocol !== 'https:') {
      throw new EvolutionError('rejected', 'o webhook precisa de um endereço https público');
    }
    // `byEvents: true` faz a Evolution entregar em `<url>/messages-upsert`, que é o caminho que o Caddy publica (G-81).
    await this.#call(
      'POST',
      this.#paths.setWebhook,
      {
        webhook: {
          enabled: true,
          url: registration.url.replace(/\/+$/, ''),
          headers: { [EVOLUTION_SECRET_HEADER]: registration.secret },
          byEvents: true,
          base64: false,
          events: ['MESSAGES_UPSERT'],
        },
      },
      options,
    );
  }

  async findWebhook(options: CallOptions = {}): Promise<WebhookSettings | null> {
    const json = await this.#call('GET', this.#paths.findWebhook, undefined, options);
    if (json === null || typeof json !== 'object' || Object.keys(json).length === 0) return null;
    const parsed = WebhookFound.safeParse(json);
    if (!parsed.success) {
      throw new EvolutionError(
        'bad_response',
        'a Evolution respondeu a configuração do webhook fora do contrato',
      );
    }
    return {
      enabled: parsed.data.enabled ?? false,
      url: parsed.data.url ?? null,
      byEvents: parsed.data.byEvents ?? parsed.data.webhookByEvents ?? false,
      events: parsed.data.events ?? [],
    };
  }

  async #call(
    method: 'GET' | 'POST',
    path: string,
    body: unknown,
    options: CallOptions,
    flags: { lenientBody?: boolean } = {},
  ): Promise<unknown> {
    let response: Response;
    try {
      response = await this.#fetch(`${this.#origin}${path}`, {
        method,
        headers: {
          apikey: this.#apiKey,
          accept: 'application/json',
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        ...(options.signal === undefined ? {} : { signal: options.signal }),
      });
    } catch (error) {
      if (error instanceof EvolutionError) throw error;
      const name = (error as { name?: string }).name;
      if (name === 'TimeoutError' || name === 'AbortError') {
        throw new EvolutionError('timeout', 'a Evolution não respondeu a tempo', {
          retryable: true,
          cause: error,
        });
      }
      throw new EvolutionError('network', 'não foi possível falar com a Evolution', {
        retryable: true,
        cause: error,
      });
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined); // o corpo da recusa é dado externo: não é lido nem registrado
      const status = response.status;
      if (status === 401 || status === 403) {
        throw new EvolutionError('unauthorized', 'a Evolution recusou a chave configurada', {
          status,
        });
      }
      if (status === 408 || status === 429 || status >= 500) {
        throw new EvolutionError(
          'unavailable',
          `a Evolution não conseguiu atender agora (HTTP ${status})`,
          {
            status,
            retryable: true,
          },
        );
      }
      throw new EvolutionError('rejected', `a Evolution recusou o pedido (HTTP ${status})`, {
        status,
      });
    }
    try {
      return (await response.json()) as unknown;
    } catch (error) {
      if (flags.lenientBody) return null;
      throw new EvolutionError('bad_response', 'a Evolution respondeu sem um JSON válido', {
        cause: error,
      });
    }
  }
}
