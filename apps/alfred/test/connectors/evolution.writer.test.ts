/**
 * O conector de escrita da Evolution (T-402; ADR-039; INV-001, INV-004, INV-008): o que envia, o que recusa, como separa o erro que
 * se repete do que não se repete, e que a chave nunca aparece num erro. A Evolution é a falsa em processo.
 */
import { describe, expect, it } from 'vitest';
import { FAKE_EVOLUTION_API_KEY, FakeEvolutionServer } from '../../src/connectors/evolution/fake';
import { isEvolutionError, type EvolutionError } from '../../src/connectors/evolution/errors';
import {
  guardedFetch,
  isInternalHost,
  parseEvolutionUrl,
  type FetchApi,
  type FetchInit,
} from '../../src/connectors/evolution/transport';
import { createEvolutionWriter } from '../../src/connectors/evolution/writer';

const BASE = 'http://fake-evolution.internal';
const NUMBER = '351912345678';

interface Rig {
  fake: FakeEvolutionServer;
  calls: Array<{ url: string; init: FetchInit }>;
  writer: ReturnType<typeof createEvolutionWriter>;
}

function rig(over: { apiKey?: string; fetch?: FetchApi; timeoutMs?: number } = {}): Rig {
  const fake = new FakeEvolutionServer();
  const calls: Rig['calls'] = [];
  const writer = createEvolutionWriter({
    baseUrl: BASE,
    instance: fake.instance,
    apiKey: over.apiKey ?? fake.apiKey,
    mode: 'fake',
    ...(over.timeoutMs === undefined ? {} : { timeoutMs: over.timeoutMs }),
    fetch:
      over.fetch ??
      ((url, init = {}) => {
        calls.push({ url, init });
        return fake.fetch(url, init);
      }),
  });
  return { fake, calls, writer };
}

const failure = async (operation: Promise<unknown>): Promise<EvolutionError> => {
  try {
    await operation;
  } catch (error) {
    expect(isEvolutionError(error)).toBe(true);
    return error as EvolutionError;
  }
  throw new Error('esperava uma falha');
};

describe('enviar um texto', () => {
  it('envia ao número, devolve o id da plataforma e leva a chave num cabeçalho', async () => {
    const { fake, calls, writer } = rig();
    const result = await writer.sendText({ number: NUMBER, text: 'Aprovado #214', delayMs: 1200 });
    expect(result.externalId).toMatch(/^[0-9A-F]{20}$/);
    expect(fake.sent).toEqual([
      { id: result.externalId, number: NUMBER, text: 'Aprovado #214', at: expect.any(String) },
    ]);
    const [call] = calls;
    expect(new URL(call?.url ?? '').pathname).toBe(`/message/sendText/${fake.instance}`);
    expect(call?.init.method).toBe('POST');
    expect(call?.init.headers).toMatchObject({ apikey: FAKE_EVOLUTION_API_KEY });
    expect(JSON.parse(call?.init.body ?? '{}')).toEqual({
      number: NUMBER,
      text: 'Aprovado #214',
      linkPreview: false,
      delay: 1200,
    });
  });

  it.each([
    ['um número curto', { number: '12345', text: 'oi' }],
    ['um número com "+"', { number: '+351912345678', text: 'oi' }],
    ['um número com letras', { number: '35191234abcd', text: 'oi' }],
    ['um texto vazio', { number: NUMBER, text: '' }],
    ['um texto de mais de 4000 caracteres', { number: NUMBER, text: 'x'.repeat(4001) }],
  ])('recusa %s sem chamar a Evolution', async (_name, input) => {
    const { fake, writer } = rig();
    const error = await failure(writer.sendText(input));
    expect(error.reason).toBe('rejected');
    expect(error.retryable).toBe(false);
    expect(fake.requests).toHaveLength(0);
  });

  it('o corpo de uma resposta 2xx fora do contrato não perde a mensagem: sai sem id, sem erro', async () => {
    const { fake, writer } = rig();
    fake.fault({ kind: 'bad_body' });
    const result = await writer.sendText({ number: NUMBER, text: 'oi' });
    expect(result).toEqual({ externalId: null, status: null });
    expect(fake.sent).toHaveLength(1); // a Evolution aceitou; repetir daria duas mensagens
  });
});

describe('os erros: o que repete e o que não repete', () => {
  it.each([
    [401, 'unauthorized', false],
    [403, 'unauthorized', false],
    [400, 'rejected', false],
    [404, 'rejected', false],
    [422, 'rejected', false],
    [408, 'unavailable', true],
    [429, 'unavailable', true],
    [500, 'unavailable', true],
    [503, 'unavailable', true],
  ] as const)('HTTP %i é %s (repetir adianta: %s)', async (status, reason, retryable) => {
    const { fake, writer } = rig();
    fake.fault({ kind: 'http', status });
    const error = await failure(writer.sendText({ number: NUMBER, text: 'oi' }));
    expect(error.reason).toBe(reason);
    expect(error.retryable).toBe(retryable);
    expect(error.status).toBe(status);
  });

  it('a chave errada é "unauthorized" e nunca vai para a mensagem de erro', async () => {
    const secret = 'example-chave-secreta-que-nao-pode-vazar';
    const { writer } = rig({ apiKey: secret });
    const error = await failure(writer.sendText({ number: NUMBER, text: 'oi' }));
    expect(error.reason).toBe('unauthorized');
    expect(
      `${error.message} ${JSON.stringify(error.details)} ${String(error.cause ?? '')}`,
    ).not.toContain(secret);
  });

  it('a queda da rede é repetível', async () => {
    const { fake, writer } = rig();
    fake.fault({ kind: 'network' });
    const error = await failure(writer.sendText({ number: NUMBER, text: 'oi' }));
    expect(error.reason).toBe('network');
    expect(error.retryable).toBe(true);
  });

  it('a Evolution que não responde estoura o prazo, repetível', async () => {
    const { writer } = rig({
      timeoutMs: 20,
      fetch: (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
        }),
    });
    const error = await failure(writer.sendText({ number: NUMBER, text: 'oi' }));
    expect(error.reason).toBe('timeout');
    expect(error.retryable).toBe(true);
  });

  it('o sinal de cancelamento do chamador também interrompe', async () => {
    const controller = new AbortController();
    const { writer } = rig({
      fetch: (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
        }),
    });
    const pending = failure(
      writer.sendText({ number: NUMBER, text: 'oi' }, { signal: controller.signal }),
    );
    controller.abort();
    expect((await pending).reason).toBe('timeout');
  });
});

describe('o destino é guardado (a chave viaja no cabeçalho)', () => {
  const base: FetchApi = async () => new Response('{}');
  const guarded = guardedFetch({
    baseUrl: 'https://evolution.exemplo.com',
    instance: 'homefy',
    timeoutMs: 1000,
    base,
  });

  it('aceita só os quatro caminhos da instância configurada', async () => {
    for (const path of [
      '/message/sendText/homefy',
      '/instance/connectionState/homefy',
      '/webhook/set/homefy',
      '/webhook/find/homefy',
    ]) {
      await guarded(`https://evolution.exemplo.com${path}`);
    }
  });

  it.each([
    ['outra origem', 'https://atacante.exemplo.com/message/sendText/homefy'],
    ['outra porta', 'https://evolution.exemplo.com:8443/message/sendText/homefy'],
    ['outro esquema', 'http://evolution.exemplo.com/message/sendText/homefy'],
    ['outra instância', 'https://evolution.exemplo.com/message/sendText/outra'],
    ['outro caminho', 'https://evolution.exemplo.com/instance/delete/homefy'],
    ['um caminho de administração', 'https://evolution.exemplo.com/instance/fetchInstances'],
    ['parâmetros na URL', 'https://evolution.exemplo.com/message/sendText/homefy?x=1'],
    ['âncora na URL', 'https://evolution.exemplo.com/message/sendText/homefy#x'],
    ['credencial na URL', 'https://u:p@evolution.exemplo.com/message/sendText/homefy'],
  ])('barra %s', async (_name, url) => {
    const error = await failure(guarded(url));
    expect(error.reason).toBe('bad_destination');
    expect(error.message).not.toContain('atacante'); // não repete a URL recebida
  });

  it('não segue redirecionamento e tem prazo', async () => {
    let seen: FetchInit | undefined;
    const spy = guardedFetch({
      baseUrl: 'https://evolution.exemplo.com',
      instance: 'homefy',
      timeoutMs: 1000,
      base: async (_url, init) => {
        seen = init;
        return new Response('{}');
      },
    });
    await spy('https://evolution.exemplo.com/webhook/find/homefy');
    expect(seen?.redirect).toBe('error');
    expect(seen?.signal).toBeInstanceOf(AbortSignal);
  });

  it.each(['', '../x', 'a/b', 'a b', '-começa-com-hífen', 'x'.repeat(65)])(
    'recusa o nome de instância %j',
    (instance) => {
      expect(() =>
        guardedFetch({ baseUrl: 'https://e.exemplo.com', instance, timeoutMs: 1 }),
      ).toThrow();
    },
  );
});

describe('EVOLUTION_URL: https em qualquer lugar, http só na rede interna', () => {
  it.each([
    ['https://evolution.exemplo.com', 'https://evolution.exemplo.com'],
    ['https://evolution.exemplo.com/', 'https://evolution.exemplo.com'],
    ['http://evolution:8080', 'http://evolution:8080'],
    ['http://localhost:8080', 'http://localhost:8080'],
    ['http://10.0.0.5:8080', 'http://10.0.0.5:8080'],
    ['http://172.20.1.2:8080', 'http://172.20.1.2:8080'],
    ['http://192.168.1.2:8080', 'http://192.168.1.2:8080'],
  ])('%s vale', (raw, origin) => {
    expect(parseEvolutionUrl(raw)).toBe(origin);
  });

  it.each([
    'http://evolution.exemplo.com',
    'http://8.8.8.8',
    'http://172.40.0.1',
    'ftp://evolution',
    'https://u:p@evolution.exemplo.com',
    'https://evolution.exemplo.com/api',
    'https://evolution.exemplo.com/?x=1',
    'não é url',
    '',
  ])('%j não vale', (raw) => {
    expect(parseEvolutionUrl(raw)).toBeNull();
  });

  it('isInternalHost reconhece o nome de serviço, o loopback e as redes privadas', () => {
    for (const host of [
      'evolution',
      'localhost',
      '127.0.0.1',
      '::1',
      '[::1]',
      '10.1.2.3',
      'fd12:3456::1',
      'fe80::1',
    ]) {
      expect(isInternalHost(host)).toBe(true);
    }
    for (const host of ['evolution.exemplo.com', '8.8.8.8', '172.15.0.1', '2001:db8::1']) {
      expect(isInternalHost(host)).toBe(false);
    }
  });
});

describe('a conexão e o webhook', () => {
  it('lê o estado da conexão da instância', async () => {
    const { fake, writer } = rig();
    expect(await writer.connectionState()).toBe('open');
    fake.connection = 'close';
    expect(await writer.connectionState()).toBe('close');
  });

  it('com a instância desconectada, o envio falha e dá para repetir', async () => {
    const { fake, writer } = rig();
    fake.connection = 'close';
    const error = await failure(writer.sendText({ number: NUMBER, text: 'oi' }));
    expect(error.retryable).toBe(true);
    expect(fake.sent).toHaveLength(0);
  });

  it('registra o webhook MESSAGES_UPSERT com o segredo no cabeçalho e a entrega por evento', async () => {
    const { fake, writer } = rig();
    await writer.setWebhook({
      url: 'https://alfred.exemplo.com/webhooks/evolution/',
      secret: 'segredo-do-webhook-123',
    });
    expect(fake.webhook).toEqual({
      enabled: true,
      url: 'https://alfred.exemplo.com/webhooks/evolution',
      headers: { 'X-Evolution-Secret': 'segredo-do-webhook-123' },
      byEvents: true,
      events: ['MESSAGES_UPSERT'],
    });
    expect(await writer.findWebhook()).toEqual({
      enabled: true,
      url: 'https://alfred.exemplo.com/webhooks/evolution',
      byEvents: true,
      events: ['MESSAGES_UPSERT'],
    });
  });

  it('sem webhook registrado, `findWebhook` devolve nulo', async () => {
    expect(await rig().writer.findWebhook()).toBeNull();
  });

  it('o webhook público precisa de https', async () => {
    const error = await failure(
      rig().writer.setWebhook({
        url: 'http://alfred.exemplo.com/webhooks/evolution',
        secret: 'x'.repeat(20),
      }),
    );
    expect(error.reason).toBe('rejected');
  });

  it('respostas fora do contrato nas leituras viram bad_response', async () => {
    const answer = (body: string) =>
      createEvolutionWriter({
        baseUrl: BASE,
        instance: 'homefy',
        apiKey: 'k'.repeat(20),
        fetch: async () => new Response(body, { status: 200 }),
      });
    expect(
      (await failure(answer('{"instance":{"state":"explodiu"}}').connectionState())).reason,
    ).toBe('bad_response');
    expect((await failure(answer('não é json').connectionState())).reason).toBe('bad_response');
    expect((await failure(answer('{"enabled":"talvez"}').findWebhook())).reason).toBe(
      'bad_response',
    );
  });
});
