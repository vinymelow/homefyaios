/**
 * A Evolution FALSA (T-402; ADR-039 ponto 10; INV-013): a mesma superfície HTTP que o conector de escrita usa — enviar texto, ver a
 * conexão, registrar e ler o webhook — sobre um estado em memória, mais o "celular do dono", que entrega ao webhook do Alfred a
 * mensagem que o dono digitaria. Em processo, os testes de unidade e de integração falam com ela por `fetch`; o serviço de rede
 * (`service.ts`) a coloca atrás de HTTP para os processos separados da pilha de ponta a ponta.
 *
 * Nada aqui toca o WhatsApp de ninguém: as mensagens ficam em `sent`, e as faltas (rede, 5xx, chave errada, resposta fora do
 * contrato) são injetadas pelo teste para provar as tentativas e o aviso de saúde.
 */
import { randomBytes, randomUUID } from 'node:crypto';

export const FAKE_EVOLUTION_API_KEY = 'fake-evolution-api-key-not-real';
export const FAKE_EVOLUTION_INSTANCE = 'homefy-fake';
/** O número do dono em desenvolvimento (só vale em `ALFRED_ENV=local`). */
export const FAKE_OPERATOR_DIGITS = '351910000000';

export interface FakeSent {
  id: string;
  number: string;
  text: string;
  at: string;
}

export interface FakeDelivery {
  at: string;
  messageId: string;
  /** O status HTTP que o Alfred respondeu; `null` se a entrega nem chegou. */
  status: number | null;
}

export type FakeFault =
  { kind: 'http'; status: number } | { kind: 'network' } | { kind: 'bad_body' };

export interface FakeWebhook {
  enabled: boolean;
  url: string;
  headers: Record<string, string>;
  byEvents: boolean;
  events: string[];
}

export interface PhoneMessage {
  text?: string;
  /** O id da mensagem que o dono cita (a resposta ao cartão). */
  quotedId?: string;
  /** Quantos segundos atrás o celular carimbou a mensagem (padrão 0). */
  ageSeconds?: number;
  forwarded?: boolean;
  group?: boolean;
  fromMe?: boolean;
  /** De que número vem; padrão: o do dono. */
  from?: string;
  /** `audio` simula uma nota de voz (não é texto). */
  kind?: 'text' | 'audio';
  /** Usa um endereço `@lid` no lugar do número (sem o alternativo), como o WhatsApp faz com alguns contatos. */
  lid?: boolean;
  /** O id da mensagem (para provar a entrega repetida). */
  id?: string;
}

export interface FakeEvolutionOptions {
  apiKey?: string;
  instance?: string;
  operatorDigits?: string;
  /** O `fetch` com que o "celular" entrega o webhook ao Alfred; os testes trocam. */
  deliver?: typeof fetch;
  clock?: () => Date;
}

const json = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const messageId = (): string => randomBytes(10).toString('hex').toUpperCase();

export class FakeEvolutionServer {
  readonly apiKey: string;
  readonly instance: string;
  readonly operatorDigits: string;
  readonly sent: FakeSent[] = [];
  readonly deliveries: FakeDelivery[] = [];
  /** O que a Evolution recebeu (método, caminho e o que respondeu; nunca a chave). */
  readonly requests: Array<{ method: string; path: string; status: number }> = [];
  webhook: FakeWebhook | null = null;
  connection: 'open' | 'connecting' | 'close' = 'open';
  readonly #faults: FakeFault[] = [];
  readonly #deliver: typeof fetch;
  readonly #clock: () => Date;
  readonly #pending = new Set<Promise<unknown>>();

  constructor(options: FakeEvolutionOptions = {}) {
    this.apiKey = options.apiKey ?? FAKE_EVOLUTION_API_KEY;
    this.instance = options.instance ?? FAKE_EVOLUTION_INSTANCE;
    this.operatorDigits = options.operatorDigits ?? FAKE_OPERATOR_DIGITS;
    this.#deliver = options.deliver ?? fetch;
    this.#clock = options.clock ?? (() => new Date());
  }

  /** As próximas `times` chamadas de ENVIO falham assim (uma de cada vez, na ordem). */
  fault(fault: FakeFault, times = 1): void {
    for (let i = 0; i < times; i += 1) this.#faults.push(fault);
  }

  reset(): void {
    this.sent.length = 0;
    this.deliveries.length = 0;
    this.requests.length = 0;
    this.#faults.length = 0;
    this.webhook = null;
    this.connection = 'open';
  }

  /** Resolve quando as entregas do "celular" que ainda estavam a caminho terminaram. */
  async idle(): Promise<void> {
    while (this.#pending.size > 0) await Promise.allSettled([...this.#pending]);
  }

  /** A superfície HTTP da Evolution: o mesmo contrato que o conector de escrita usa. */
  async fetch(
    url: string,
    init: { method?: string; headers?: Record<string, string>; body?: string } = {},
  ): Promise<Response> {
    const target = new URL(url);
    const method = init.method ?? 'GET';
    const answer = await this.#route(target.pathname, method, init);
    this.requests.push({ method, path: target.pathname, status: answer.status });
    return answer;
  }

  async #route(
    path: string,
    method: string,
    init: { headers?: Record<string, string>; body?: string },
  ): Promise<Response> {
    const apikey = Object.entries(init.headers ?? {}).find(
      ([name]) => name.toLowerCase() === 'apikey',
    )?.[1];
    if (apikey !== this.apiKey)
      return json(401, {
        status: 401,
        error: 'Unauthorized',
        response: { message: 'Unauthorized' },
      });

    const prefix = (name: string): boolean => path === `/${name}/${this.instance}`;

    if (method === 'POST' && prefix('message/sendText')) {
      const fault = this.#faults.shift();
      if (fault?.kind === 'network') throw new TypeError('fetch failed');
      if (fault?.kind === 'http')
        return json(fault.status, { status: fault.status, error: 'falha injetada' });
      let body: { number?: unknown; text?: unknown };
      try {
        body = JSON.parse(init.body ?? '{}') as typeof body;
      } catch {
        return json(400, { status: 400, error: 'Bad Request' });
      }
      if (
        typeof body.number !== 'string' ||
        !/^\d{8,15}$/.test(body.number) ||
        typeof body.text !== 'string' ||
        body.text === ''
      ) {
        return json(400, {
          status: 400,
          error: 'Bad Request',
          response: { message: ['número ou texto inválido'] },
        });
      }
      if (this.connection !== 'open')
        return json(500, {
          status: 500,
          error: 'Internal Server Error',
          response: { message: 'instância desconectada' },
        });
      if (fault?.kind === 'bad_body') {
        this.sent.push({
          id: messageId(),
          number: body.number,
          text: body.text,
          at: this.#clock().toISOString(),
        });
        return new Response('<html>ok</html>', {
          status: 201,
          headers: { 'content-type': 'text/html' },
        });
      }
      const id = messageId();
      this.sent.push({ id, number: body.number, text: body.text, at: this.#clock().toISOString() });
      return json(201, {
        key: { remoteJid: `${body.number}@s.whatsapp.net`, fromMe: true, id },
        pushName: '',
        status: 'PENDING',
        message: { conversation: body.text },
        messageType: 'conversation',
        messageTimestamp: Math.floor(this.#clock().getTime() / 1000),
        instanceId: this.instance,
        source: 'unknown',
      });
    }

    if (method === 'GET' && prefix('instance/connectionState')) {
      return json(200, { instance: { instanceName: this.instance, state: this.connection } });
    }

    if (method === 'POST' && prefix('webhook/set')) {
      let parsed: { webhook?: Partial<FakeWebhook> & { events?: unknown } };
      try {
        parsed = JSON.parse(init.body ?? '{}') as typeof parsed;
      } catch {
        return json(400, { status: 400, error: 'Bad Request' });
      }
      const w = parsed.webhook;
      if (!w || typeof w.url !== 'string') return json(400, { status: 400, error: 'Bad Request' });
      this.webhook = {
        enabled: w.enabled !== false,
        url: w.url,
        headers: w.headers ?? {},
        byEvents: w.byEvents === true,
        events: Array.isArray(w.events) ? w.events.map(String) : [],
      };
      return json(201, { webhook: { instanceName: this.instance, ...this.webhook } });
    }

    if (method === 'GET' && prefix('webhook/find')) {
      return json(
        200,
        this.webhook ? { ...this.webhook, webhookByEvents: this.webhook.byEvents } : {},
      );
    }

    return json(404, { status: 404, error: 'Not Found' });
  }

  /**
   * O celular do dono manda uma mensagem: monta a entrega `MESSAGES_UPSERT` como a Evolution v2.3 monta e a entrega ao webhook
   * registrado, com o cabeçalho secreto. Devolve o id da mensagem e o que o Alfred respondeu.
   */
  async phoneSends(message: PhoneMessage = {}): Promise<{ id: string; status: number | null }> {
    const hook = this.webhook;
    const id = message.id ?? messageId();
    if (!hook || !hook.enabled) return { id, status: null };
    const now = this.#clock();
    const from = message.from ?? this.operatorDigits;
    const remoteJid = message.group
      ? `${randomUUID().replace(/-/g, '').slice(0, 18)}@g.us`
      : message.lid
        ? `${randomUUID().replace(/\D/g, '').slice(0, 15)}@lid`
        : `${from}@s.whatsapp.net`;
    const text = message.text ?? '';
    let content: Record<string, unknown>;
    if (message.kind === 'audio') {
      content = {
        audioMessage: {
          url: 'https://mmg.whatsapp.net/fake.enc',
          mimetype: 'audio/ogg; codecs=opus',
          seconds: 4,
          ptt: true,
        },
      };
    } else if (message.quotedId !== undefined || message.forwarded === true) {
      content = {
        extendedTextMessage: {
          text,
          contextInfo: {
            ...(message.quotedId === undefined
              ? {}
              : {
                  stanzaId: message.quotedId,
                  participant: `${this.operatorDigits}@s.whatsapp.net`,
                  quotedMessage: { conversation: 'cartão' },
                }),
            ...(message.forwarded === true ? { isForwarded: true, forwardingScore: 1 } : {}),
          },
        },
      };
    } else {
      content = { conversation: text };
    }
    const body = {
      event: 'messages.upsert',
      instance: this.instance,
      data: {
        key: { remoteJid, fromMe: message.fromMe === true, id },
        pushName: 'Dono',
        status: 'DELIVERY_ACK',
        message: content,
        messageType: message.kind === 'audio' ? 'audioMessage' : 'conversation',
        messageTimestamp: Math.floor(now.getTime() / 1000) - (message.ageSeconds ?? 0),
        instanceId: this.instance,
        source: 'ios',
      },
      destination: hook.url,
      date_time: now.toISOString(),
      sender: `${this.operatorDigits}@s.whatsapp.net`,
      server_url: 'http://fake-evolution.internal',
      apikey: this.apiKey,
    };
    const target = hook.byEvents ? `${hook.url.replace(/\/+$/, '')}/messages-upsert` : hook.url;
    let status: number | null = null;
    const job = (async () => {
      try {
        const response = await this.#deliver(target, {
          method: 'POST',
          headers: { 'content-type': 'application/json', ...hook.headers },
          body: JSON.stringify(body),
          redirect: 'error',
          signal: AbortSignal.timeout(10_000),
        });
        status = response.status;
        await response.body?.cancel().catch(() => undefined);
      } catch {
        status = null;
      }
    })();
    this.#pending.add(job);
    await job.finally(() => this.#pending.delete(job));
    this.deliveries.push({ at: now.toISOString(), messageId: id, status });
    return { id, status };
  }
}
