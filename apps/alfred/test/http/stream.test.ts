/**
 * T-007 — SSE `GET /api/stream` (IMPLEMENTATION.md §11.3, ADR-014). Servidor REAL, escutando numa porta, lido por um
 * cliente HTTP que se comporta como o `EventSource`: mensagens `id/event/data`, `Last-Event-ID` na reconexão,
 * batimento e `resync`. Critério do ticket: derrubar a conexão e reconectar recupera todos os eventos do intervalo.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { StreamEvent } from '@homefy/contracts';
import { SESSION_COOKIE } from '../../src/auth/sessions';
import { SoftwareAuthenticator } from '../auth/authenticator';
import { post, registerFirstPasskey } from '../auth/flows';
import { emitMany, emitSample, sleep, waitFor } from '../helpers';
import { createTestApp, type TestApp } from './app';
import { SseClient } from './sse-client';

let t: TestApp;
let cookie: string;
const clients: SseClient[] = [];

const startApp = async (stream: NonNullable<Parameters<typeof createTestApp>[0]>['extra'] = {}) => {
  t = await createTestApp({ extra: stream });
  await t.app.listen({ port: 0, host: '127.0.0.1' });
  const phone = new SoftwareAuthenticator({
    rpId: t.config.webauthn.rpId,
    origin: t.config.jarvisOrigin,
  });
  cookie = (await registerFirstPasskey(t, phone)).cookie;
};
const connect = async (
  options: Parameters<typeof SseClient.connect>[1] = {},
): Promise<SseClient> => {
  const client = await SseClient.connect(t, { cookie, ...options });
  clients.push(client);
  return client;
};
const emitOne = async (n: number) => (await emitSample(t.pool, 'shopify.product.updated', n)).seq;

afterEach(async () => {
  for (const c of clients.splice(0)) c.drop();
  await t.close();
});

describe('conexão', () => {
  beforeEach(async () => {
    await startApp();
  });

  it('exige sessão: sem cookie, 401 em problem+json (e nada de stream)', async () => {
    const res = await t.app.inject({ method: 'GET', url: '/api/stream' });
    expect(res.statusCode).toBe(401);
    expect(res.json()).toMatchObject({ code: 'auth.session_required' });
  });

  it('cabeçalhos de SSE: sem cache, sem buffer no proxy, e a primeira linha sugere o intervalo de reconexão', async () => {
    const client = await connect();
    await client.waitFor('retry', (c) => c.frames.length > 0);

    expect(client.status).toBe(200);
    expect(client.headers['content-type']).toBe('text/event-stream; charset=utf-8');
    expect(client.headers['cache-control']).toBe('no-cache, no-transform');
    expect(client.headers['x-accel-buffering']).toBe('no');
    expect(client.frames[0]).toEqual({ retry: '3000' });
  });

  it('evento novo chega ao vivo, com id = seq, event = tipo e data no formato do contrato', async () => {
    const client = await connect();
    const seq = await emitOne(1);

    await client.waitFor('o evento', (c) => c.seqs.includes(seq));

    const frame = client.frames.find((f) => f.id === String(seq));
    expect(frame?.event).toBe('shopify.product.updated');
    const event = StreamEvent.parse(JSON.parse(frame?.data as string));
    expect(event).toMatchObject({
      seq,
      type: 'shopify.product.updated',
      subject: { type: 'product', id: 'p-1' },
      actor: 'shopify',
    });
  });

  it('não reenvia o passado a quem acaba de conectar (sem Last-Event-ID)', async () => {
    await emitMany(t.pool, 5);
    const client = await connect();
    await sleep(300);
    expect(client.events).toHaveLength(0);
  });

  it('dois clientes recebem os mesmos eventos', async () => {
    const [a, b] = [await connect(), await connect()];
    const seq = await emitOne(2);
    await a.waitFor('evento em A', (c) => c.seqs.includes(seq));
    await b.waitFor('evento em B', (c) => c.seqs.includes(seq));
  });

  it('batimento: um comentário periódico mantém a conexão aberta através do proxy', async () => {
    await t.close();
    await startApp({ stream: { heartbeatMs: 80 } });
    const client = await connect();
    await client.waitFor(
      '2 batimentos',
      (c) => c.comments.filter((x) => x === 'keepalive').length >= 2,
    );
  });

  it('filtro ?types= entrega só os tipos pedidos; tipo desconhecido é 400', async () => {
    const client = await connect({ query: 'types=shopify.order.paid' });
    await emitSample(t.pool, 'shopify.product.updated', 1);
    const paid = (await emitSample(t.pool, 'shopify.order.paid', 2)).seq;

    await client.waitFor('o pedido pago', (c) => c.seqs.includes(paid));
    expect(client.events.map((e) => e.type)).toEqual(['shopify.order.paid']);

    const bad = await t.app.inject({
      method: 'GET',
      url: '/api/stream?types=nao.existe',
      headers: { cookie: `${SESSION_COOKIE}=${cookie}` },
    });
    expect(bad.statusCode).toBe(400);
    expect(bad.json()).toMatchObject({ code: 'stream.bad_types' });
  });
});

describe('reconexão com Last-Event-ID (critério do T-007)', () => {
  beforeEach(async () => {
    await startApp();
  });

  it('derrubar a conexão e reconectar recupera TODOS os eventos do intervalo, em ordem, sem repetir', async () => {
    const first = await connect();
    const seen = [await emitOne(1), await emitOne(2)];
    await first.waitFor('os dois primeiros', (c) => seen.every((s) => c.seqs.includes(s)));
    const lastSeen = first.frames.at(-1)?.id; // o navegador guarda o último `id` recebido
    first.drop(); // a rede cai

    const missed: number[] = [];
    for (let n = 3; n <= 32; n += 1) missed.push(await emitOne(n)); // 30 eventos enquanto estava fora

    const second = await connect({ lastEventId: lastSeen as string });
    const live = await emitOne(33);
    await second.waitFor('o intervalo inteiro e o novo', (c) => c.seqs.includes(live));

    expect(second.seqs).toEqual([...missed, live]); // exatamente o que faltava, mais o ao vivo, nada duplicado
    expect(second.frames.some((f) => f.event === 'resync')).toBe(false);
  });

  it('o navegador reconectando sem nada novo não recebe nada repetido', async () => {
    const seq = await emitOne(1);
    const client = await connect({ lastEventId: seq });
    await sleep(300);
    expect(client.events).toHaveLength(0);
  });

  it('Last-Event-ID inválido (texto, negativo, absurdo) é tratado como ausente, não como erro', async () => {
    await emitOne(1);
    for (const bad of ['abc', '-5', '1.5', '99999999999999999999999']) {
      const client = await connect({ lastEventId: bad });
      expect(client.status).toBe(200);
      await sleep(100);
      expect(client.events).toHaveLength(0);
      client.drop();
    }
  });

  it('exatamente 500 eventos perdidos: todos reenviados, sem resync', async () => {
    const start = await emitOne(0);
    const ids: number[] = [];
    for (let n = 1; n <= 500; n += 1) ids.push((await emitSample(t.pool, 'catalog.synced', n)).seq);

    const client = await connect({ lastEventId: start });
    await client.waitFor('os 500', (c) => c.seqs.length === 500, 15_000);

    expect(client.seqs).toEqual(ids);
    expect(client.frames.some((f) => f.event === 'resync')).toBe(false);
  });

  it('mais de 500 perdidos: manda resync com o topo e segue ao vivo, sem despejar o histórico', async () => {
    await t.close();
    await startApp({ stream: { replayLimit: 10 } });
    const start = await emitOne(0);
    for (let n = 1; n <= 25; n += 1) await emitSample(t.pool, 'catalog.synced', n);
    const head = (await t.pool.query<{ head: number }>('SELECT max(seq) AS head FROM events'))
      .rows[0]?.head as number;

    const client = await connect({ lastEventId: start });
    await client.waitFor('resync', (c) => c.frames.some((f) => f.event === 'resync'));
    const live = await emitOne(99);
    await client.waitFor('o evento ao vivo', (c) => c.seqs.includes(live));

    const resync = client.frames.find((f) => f.event === 'resync');
    expect(resync).toMatchObject({ id: String(head) });
    expect(JSON.parse(resync?.data as string)).toEqual({ seq: head });
    expect(client.seqs).toEqual([live]); // nenhum dos 25 foi despejado
  });

  it('sob carga: reconectar do zero enquanto 200 eventos são emitidos entrega cada um exatamente uma vez', async () => {
    const baseline = await emitOne(0);
    const producing = emitMany(t.pool, 200, { concurrency: 10, from: 1 });
    const client = await connect({ lastEventId: baseline });
    const produced = await producing;

    await client.waitFor('todos', (c) => produced.every((e) => c.seqs.includes(e.seq)), 15_000);
    await sleep(300); // dá tempo de qualquer duplicata aparecer

    expect([...client.seqs].sort((a, b) => a - b)).toEqual(
      produced.map((e) => e.seq).sort((a, b) => a - b),
    );
    expect(new Set(client.seqs).size).toBe(client.seqs.length);
  });

  it('evento confirmado tarde (seq menor que o já entregue) ainda chega ao vivo', async () => {
    const client = await connect();
    const slow = await t.pool.connect();
    try {
      await slow.query('BEGIN');
      const late = await emitSample(slow, 'shopify.product.updated', 777); // seq baixo, ainda sem commit
      const after = [await emitOne(1), await emitOne(2)]; // confirmam antes do `late`
      await client.waitFor('os que confirmaram primeiro', (c) =>
        after.every((s) => c.seqs.includes(s)),
      );
      expect(client.seqs).not.toContain(late.seq);

      await slow.query('COMMIT');
      await client.waitFor('o confirmado tarde', (c) => c.seqs.includes(late.seq));

      expect(late.seq).toBeLessThan(Math.min(...after));
      expect(client.seqs.filter((s) => s === late.seq)).toHaveLength(1);
    } finally {
      slow.release();
    }
  });
});

describe('ciclo de vida', () => {
  it('sessão revogada com o stream aberto: o servidor encerra a conexão', async () => {
    await startApp({ stream: { sessionCheckMs: 100 } });
    const client = await connect();
    await client.waitFor('abertura', (c) => c.frames.length > 0);

    expect((await post(t, '/auth/logout', {}, { cookie })).statusCode).toBe(204);

    await client.waitFor('conexão encerrada', (c) => c.ended);
  });

  it('desligar o servidor não espera os clientes: fecha os streams abertos', async () => {
    await startApp();
    const client = await connect();
    await client.waitFor('abertura', (c) => c.frames.length > 0);

    const started = Date.now();
    await t.app.close();

    expect(Date.now() - started).toBeLessThan(3_000);
    await client.waitFor('conexão encerrada', (c) => c.ended);
  });

  it('cliente que fecha a aba libera a inscrição (sem vazar ouvintes)', async () => {
    await startApp();
    for (let i = 0; i < 5; i += 1) {
      const client = await connect();
      await client.waitFor('abertura', (c) => c.frames.length > 0);
    }
    expect(t.app.eventHub.listenerCount).toBe(5);

    for (const client of clients.splice(0)) client.drop();

    await waitFor('todos os ouvintes liberados', async () => t.app.eventHub.listenerCount === 0);
  });
});
