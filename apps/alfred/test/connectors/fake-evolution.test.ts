/**
 * A Evolution FALSA (ADR-039 ponto 10; INV-013): em processo e como serviço de rede. Ela tem de se comportar como a de verdade para
 * quem fala com ela (o conector de escrita) E entregar ao webhook do Alfred exatamente o que o analisador da entrada espera.
 */
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import {
  FAKE_EVOLUTION_API_KEY,
  FAKE_EVOLUTION_INSTANCE,
  FAKE_OPERATOR_DIGITS,
  FakeEvolutionServer,
  parseFakeEvolutionUrl,
} from '../../src/connectors/evolution/fake';
import {
  startFakeEvolutionService,
  type FakeEvolutionService,
} from '../../src/connectors/evolution/fake/service';
import { parseEvolutionWebhook } from '../../src/connectors/evolution/webhook';
import { createEvolutionWriter } from '../../src/connectors/evolution/writer';
import { createExecutorEvolution } from '../../src/connectors/evolution/writer-access';
import { noopLogger } from '../../src/lib/logger';

interface Received {
  url: string;
  headers: Record<string, string | string[] | undefined>;
  body: unknown;
}

/** Um "alfred-api" de mentira que só guarda o que o celular entregou. */
async function listen(
  status = 200,
): Promise<{ url: string; received: Received[]; close: () => Promise<void> }> {
  const received: Received[] = [];
  const server: Server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on('data', (c: Buffer) => chunks.push(c));
    request.on('end', () => {
      received.push({
        url: request.url ?? '',
        headers: request.headers,
        body: JSON.parse(Buffer.concat(chunks).toString('utf8')),
      });
      response.writeHead(status);
      response.end('{}');
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    received,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((e) => (e ? reject(e) : resolve()));
        server.closeAllConnections();
      }),
  };
}

const closers: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const close of closers.splice(0)) await close();
});

const rules = () => ({ operatorDigits: FAKE_OPERATOR_DIGITS, now: new Date(), maxAgeSeconds: 600 });

describe('o celular do dono, em processo', () => {
  it('entrega ao webhook registrado, com o segredo e no caminho por evento, e o analisador aceita', async () => {
    const target = await listen();
    closers.push(target.close);
    const fake = new FakeEvolutionServer();
    const writer = createEvolutionWriter({
      baseUrl: 'http://fake-evolution.internal',
      instance: fake.instance,
      apiKey: fake.apiKey,
      fetch: (url, init) => fake.fetch(url, init),
    });
    await writer.setWebhook({
      url: 'https://alfred.exemplo.com/webhooks/evolution',
      secret: 'segredo-do-webhook-123',
    });
    // A Evolution de verdade chama o endereço registrado; a falsa chama o que o teste apontar.
    fake.webhook = {
      ...(fake.webhook as NonNullable<typeof fake.webhook>),
      url: `${target.url}/webhooks/evolution`,
    };

    const { id, status } = await fake.phoneSends({ text: '1 214' });
    expect(status).toBe(200);
    expect(fake.deliveries).toEqual([{ at: expect.any(String), messageId: id, status: 200 }]);
    const [delivery] = target.received;
    expect(delivery?.url).toBe('/webhooks/evolution/messages-upsert');
    expect(delivery?.headers['x-evolution-secret']).toBe('segredo-do-webhook-123');
    const outcome = parseEvolutionWebhook(delivery?.body, rules());
    expect(outcome).toMatchObject({
      kind: 'messages',
      decisions: [{ accepted: true, externalId: id, text: '1 214' }],
    });
  });

  it.each([
    [
      'uma resposta citando um cartão',
      { text: '1', quotedId: 'BAE5F4CA4B4D3B9B' },
      { accepted: true, quotedExternalId: 'BAE5F4CA4B4D3B9B' },
    ],
    [
      'uma mensagem encaminhada',
      { text: 'PARAR', forwarded: true },
      { accepted: false, reason: 'forwarded' },
    ],
    ['uma mensagem de grupo', { text: 'PARAR', group: true }, { accepted: false, reason: 'group' }],
    [
      'outro número',
      { text: 'PARAR', from: '351933333333' },
      { accepted: false, reason: 'not_operator' },
    ],
    ['uma nota de voz', { kind: 'audio' }, { accepted: false, reason: 'not_text' }],
    [
      'uma mensagem antiga',
      { text: '1', ageSeconds: 3600 },
      { accepted: false, reason: 'too_old' },
    ],
    [
      'um endereço @lid',
      { text: 'PARAR', lid: true },
      { accepted: false, reason: 'unverified_sender' },
    ],
    [
      'uma mensagem do próprio número',
      { text: '1', fromMe: true },
      { accepted: false, reason: 'from_me' },
    ],
  ] as const)('o analisador entende %s', async (_name, phone, expected) => {
    const target = await listen();
    closers.push(target.close);
    const fake = new FakeEvolutionServer();
    fake.webhook = {
      enabled: true,
      url: `${target.url}/webhooks/evolution`,
      headers: {},
      byEvents: true,
      events: ['MESSAGES_UPSERT'],
    };
    await fake.phoneSends(phone);
    const outcome = parseEvolutionWebhook(target.received[0]?.body, rules());
    expect(outcome).toMatchObject({ kind: 'messages', decisions: [expected] });
  });

  it('sem webhook registrado nada é entregue; sem `byEvents` vai para o endereço como está', async () => {
    const fake = new FakeEvolutionServer();
    expect((await fake.phoneSends({ text: '1' })).status).toBeNull();
    const target = await listen();
    closers.push(target.close);
    fake.webhook = {
      enabled: true,
      url: `${target.url}/webhooks/evolution`,
      headers: {},
      byEvents: false,
      events: [],
    };
    await fake.phoneSends({ text: '1' });
    expect(target.received[0]?.url).toBe('/webhooks/evolution');
  });

  it('o Alfred que recusa ou cai vira status no registro das entregas', async () => {
    const refused = await listen(401);
    closers.push(refused.close);
    const fake = new FakeEvolutionServer();
    fake.webhook = {
      enabled: true,
      url: `${refused.url}/webhooks/evolution`,
      headers: {},
      byEvents: true,
      events: [],
    };
    expect((await fake.phoneSends({ text: '1' })).status).toBe(401);
    fake.webhook = {
      enabled: true,
      url: 'http://127.0.0.1:9/webhooks/evolution',
      headers: {},
      byEvents: true,
      events: [],
    };
    expect((await fake.phoneSends({ text: '1' })).status).toBeNull();
  });

  it('reset limpa o enviado, as entregas e as faltas', async () => {
    const fake = new FakeEvolutionServer();
    const writer = createEvolutionWriter({
      baseUrl: 'http://fake-evolution.internal',
      instance: fake.instance,
      apiKey: fake.apiKey,
      fetch: (url, init) => fake.fetch(url, init),
    });
    fake.fault({ kind: 'http', status: 500 });
    fake.reset();
    await writer.sendText({ number: '351912345678', text: 'oi' }); // a falta foi limpa
    expect(fake.sent).toHaveLength(1);
    fake.reset();
    expect(fake.sent).toHaveLength(0);
    expect(fake.requests).toHaveLength(0);
  });
});

describe('o serviço de rede fake-evolution', () => {
  async function start(webhook?: { url: string; secret: string }): Promise<FakeEvolutionService> {
    const service = await startFakeEvolutionService({
      logger: noopLogger,
      ...(webhook ? { webhook } : {}),
    });
    closers.push(() => service.close());
    return service;
  }
  const post = (url: string, body: unknown) =>
    fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });

  it('o escritor fala com ela pela rede como falaria com a Evolution', async () => {
    const service = await start();
    const writer = createEvolutionWriter({
      baseUrl: service.url,
      instance: FAKE_EVOLUTION_INSTANCE,
      apiKey: FAKE_EVOLUTION_API_KEY,
      mode: 'fake',
    });
    const { externalId } = await writer.sendText({ number: '351912345678', text: 'Aprovado #214' });
    const sent = (await (await fetch(`${service.url}/__fake/sent`)).json()) as Array<{
      id: string;
      text: string;
    }>;
    expect(sent).toEqual([expect.objectContaining({ id: externalId, text: 'Aprovado #214' })]);
    expect(await writer.connectionState()).toBe('open');
  });

  it('a fábrica do executor monta o escritor certo para cada modo', async () => {
    const service = await start();
    const networked = createExecutorEvolution(
      { mode: 'fake', fakeUrl: service.url },
      { logger: noopLogger },
    );
    expect(networked.fake).toBeUndefined();
    await networked.writer.sendText({ number: '351912345678', text: 'pela rede' });
    expect(service.server.sent.map((m) => m.text)).toEqual(['pela rede']);

    const inProcess = createExecutorEvolution({ mode: 'fake' }, { logger: noopLogger });
    await inProcess.writer.sendText({ number: '351912345678', text: 'em memória' });
    expect(inProcess.fake?.sent.map((m) => m.text)).toEqual(['em memória']);

    const real = createExecutorEvolution(
      {
        mode: 'real',
        url: 'https://evolution.exemplo.com',
        instance: 'homefy',
        apiKeyWrite: 'k'.repeat(20),
      },
      { logger: noopLogger },
    );
    expect(real.writer.mode).toBe('real');
  });

  it('chave errada: 401; caminho desconhecido: 404; corpo inválido: 400', async () => {
    const service = await start();
    const url = `${service.url}/message/sendText/${FAKE_EVOLUTION_INSTANCE}`;
    const body = { number: '351912345678', text: 'oi' };
    expect(
      (
        await fetch(url, {
          method: 'POST',
          headers: { apikey: 'errada' },
          body: JSON.stringify(body),
        })
      ).status,
    ).toBe(401);
    expect(
      (
        await fetch(`${service.url}/message/outra/${FAKE_EVOLUTION_INSTANCE}`, {
          method: 'POST',
          headers: { apikey: FAKE_EVOLUTION_API_KEY },
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await fetch(url, {
          method: 'POST',
          headers: { apikey: FAKE_EVOLUTION_API_KEY },
          body: '{"number":"1"}',
        })
      ).status,
    ).toBe(400);
    expect((await fetch(`${service.url}/nao-existe`)).status).toBe(404);
    expect((await fetch(`${service.url}/healthz`)).status).toBe(200);
  });

  it('faltas injetadas: a próxima tentativa falha por HTTP, por queda de rede ou com corpo ilegível', async () => {
    const service = await start();
    const writer = createEvolutionWriter({
      baseUrl: service.url,
      instance: FAKE_EVOLUTION_INSTANCE,
      apiKey: FAKE_EVOLUTION_API_KEY,
    });
    const send = () => writer.sendText({ number: '351912345678', text: 'oi' });
    await post(`${service.url}/__fake/faults`, { kind: 'http', status: 503 });
    await expect(send()).rejects.toMatchObject({ reason: 'unavailable', retryable: true });
    await post(`${service.url}/__fake/faults`, { kind: 'network' });
    await expect(send()).rejects.toMatchObject({ reason: 'network', retryable: true });
    await post(`${service.url}/__fake/faults`, { kind: 'bad_body' });
    await expect(send()).resolves.toEqual({ externalId: null, status: null });
    await post(`${service.url}/__fake/faults`, { kind: 'http', times: 2 });
    await expect(send()).rejects.toMatchObject({ status: 500 });
    await expect(send()).rejects.toMatchObject({ status: 500 });
    await expect(send()).resolves.toMatchObject({ status: 'PENDING' });
    expect((await post(`${service.url}/__fake/faults`, { kind: 'nada' })).status).toBe(422);
  });

  it('desconectar a instância faz o envio falhar; reconectar volta ao normal', async () => {
    const service = await start();
    const writer = createEvolutionWriter({
      baseUrl: service.url,
      instance: FAKE_EVOLUTION_INSTANCE,
      apiKey: FAKE_EVOLUTION_API_KEY,
    });
    await post(`${service.url}/__fake/connection`, { state: 'close' });
    expect(await writer.connectionState()).toBe('close');
    await expect(writer.sendText({ number: '351912345678', text: 'oi' })).rejects.toMatchObject({
      retryable: true,
    });
    await post(`${service.url}/__fake/connection`, { state: 'open' });
    await writer.sendText({ number: '351912345678', text: 'oi' });
    expect((await post(`${service.url}/__fake/connection`, { state: 'explodiu' })).status).toBe(
      422,
    );
  });

  it('o celular entrega ao Alfred com o segredo e o `reset` não desfaz o registro do webhook', async () => {
    const target = await listen();
    closers.push(target.close);
    const service = await start({
      url: `${target.url}/webhooks/evolution`,
      secret: 'segredo-do-webhook-123',
    });
    const reply = (await (
      await post(`${service.url}/__fake/phone`, { text: 'STATUS' })
    ).json()) as { id: string; status: number };
    expect(reply.status).toBe(200);
    expect(target.received[0]?.headers['x-evolution-secret']).toBe('segredo-do-webhook-123');
    expect(await (await fetch(`${service.url}/__fake/deliveries`)).json()).toHaveLength(1);

    await post(`${service.url}/__fake/reset`, {});
    expect(await (await fetch(`${service.url}/__fake/deliveries`)).json()).toHaveLength(0);
    expect(
      (await (await post(`${service.url}/__fake/phone`, { text: 'STATUS' })).json()) as {
        status: number;
      },
    ).toMatchObject({ status: 200 });
    expect((await post(`${service.url}/__fake/phone`, { text: 7 })).status).toBe(422);
    expect(await (await fetch(`${service.url}/__fake/requests`)).json()).toEqual([]);
  });
});

describe('EVOLUTION_FAKE_URL', () => {
  it('é só http://host:porta', () => {
    expect(parseFakeEvolutionUrl('http://fake-evolution:4020').origin).toBe(
      'http://fake-evolution:4020',
    );
    for (const raw of [
      'https://x:1',
      'http://u:p@x:1',
      'http://x:1/caminho',
      'http://x:1/?a=1',
      'http://x:1/#a',
      'nada',
    ]) {
      expect(() => parseFakeEvolutionUrl(raw)).toThrow(/EVOLUTION_FAKE_URL/);
    }
  });
});
