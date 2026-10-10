/**
 * Sinal de vida externo (IMPLEMENTATION.md §17.4). O healthchecks.io é de mentira (um servidor HTTP local): o que se
 * prova é QUANDO o aviso sai, o que ele diz, e que nada daqui derruba o processo nem vaza a URL do check.
 *   INV-011  na dúvida, não diz "vivo": checagem ruim vira /fail, e processo travado simplesmente cala.
 *   INV-008  a URL do check é segredo de fato (quem a tem forja o "vivo"): nunca vai ao log.
 */
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Heartbeat } from '../../src/jobs/heartbeat';
import { captureLogger, sleep, waitFor } from '../helpers';

interface Call {
  method: string;
  path: string;
  body: string;
}

let server: http.Server;
let calls: Call[];
let status: number;
let secretPath: string;
let base: string;

beforeEach(async () => {
  calls = [];
  status = 200;
  secretPath = '/ping/3f2b8a1c-9d4e-4c7a-8b21-5e6f7a8b9c0d';
  server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c: Buffer) => (body += c.toString()));
    req.on('end', () => {
      calls.push({ method: req.method ?? '', path: req.url ?? '', body });
      res.writeHead(status).end('OK');
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}${secretPath}`;
});
afterEach(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

const make = (
  check: () => Promise<string | null>,
  extra: Partial<ConstructorParameters<typeof Heartbeat>[0]> = {},
) => {
  const logger = captureLogger();
  const heartbeat = new Heartbeat({ url: base, intervalMs: 60_000, check, logger, ...extra });
  return { heartbeat, logger };
};

describe('Heartbeat', () => {
  it('checagem passou: avisa "vivo" com um GET na URL do check', async () => {
    const { heartbeat } = make(async () => null);
    expect(await heartbeat.beat()).toBe('ok');
    expect(calls).toEqual([{ method: 'GET', path: secretPath, body: '' }]);
  });

  it('checagem com problema: NÃO avisa "vivo"; manda /fail com o motivo', async () => {
    const { heartbeat } = make(async () => 'sem varredura do Ledger há 90 s');
    expect(await heartbeat.beat()).toBe('fail');
    expect(calls).toEqual([
      { method: 'POST', path: `${secretPath}/fail`, body: 'sem varredura do Ledger há 90 s' },
    ]);
  });

  it('checagem que lança vira /fail com a mensagem (nunca derruba o processo)', async () => {
    const { heartbeat } = make(async () => {
      throw new Error('banco inalcançável');
    });
    expect(await heartbeat.beat()).toBe('fail');
    expect(calls[0]).toMatchObject({ method: 'POST', body: 'banco inalcançável' });
  });

  it('checagem que não responde no prazo vira /fail (um banco pendurado não pode parecer saudável)', async () => {
    const { heartbeat } = make(() => new Promise(() => undefined), { timeoutMs: 50 });
    expect(await heartbeat.beat()).toBe('fail');
    expect(calls[0]?.body).toContain('demorou demais');
  });

  it('healthchecks fora do ar ou com erro: devolve "unreachable", registra aviso e tenta de novo depois', async () => {
    status = 502;
    const { heartbeat, logger } = make(async () => null);
    expect(await heartbeat.beat()).toBe('unreachable');
    expect(
      logger.entries.some((e) => e.level === 'warn' && e.msg?.includes('próximo intervalo')),
    ).toBe(true);

    status = 200;
    expect(await heartbeat.beat()).toBe('ok');
  });

  it('porta fechada: não lança', async () => {
    const closed = new Heartbeat({
      url: 'http://127.0.0.1:1/ping/x',
      intervalMs: 60_000,
      check: async () => null,
      logger: captureLogger(),
      timeoutMs: 500,
    });
    expect(await closed.beat()).toBe('unreachable');
  });

  it('INV-008 · a URL do check (segredo) nunca vai ao log; só o host', async () => {
    status = 500;
    const { heartbeat, logger } = make(async () => 'problema');
    await heartbeat.beat();
    status = 200;
    await heartbeat.beat();
    const text = JSON.stringify(logger.entries);
    expect(text).not.toContain('3f2b8a1c');
    expect(text).not.toContain(secretPath);
    expect(text).toContain('127.0.0.1');
  });

  it('start() avisa já e depois a cada intervalo; stop() para de avisar', async () => {
    const { heartbeat } = make(async () => null, { intervalMs: 60 });
    heartbeat.start();
    await waitFor('três avisos', async () => calls.length >= 3, { timeoutMs: 3000, everyMs: 20 });
    await heartbeat.stop();
    const parado = calls.length;
    await sleep(200);
    expect(calls).toHaveLength(parado);
    expect(calls.every((c) => c.method === 'GET' && c.path === secretPath)).toBe(true);
  });

  it('start() duas vezes não duplica o relógio', async () => {
    const { heartbeat } = make(async () => null, { intervalMs: 10_000 });
    heartbeat.start();
    heartbeat.start();
    await waitFor('o primeiro aviso', async () => calls.length >= 1);
    await sleep(100);
    await heartbeat.stop();
    expect(calls).toHaveLength(1);
  });

  it('batidas simultâneas se fundem numa só', async () => {
    let checks = 0;
    const { heartbeat } = make(async () => {
      checks += 1;
      await sleep(50);
      return null;
    });
    const results = await Promise.all([heartbeat.beat(), heartbeat.beat(), heartbeat.beat()]);
    expect(results).toEqual(['ok', 'ok', 'ok']);
    expect(checks).toBe(1);
    expect(calls).toHaveLength(1);
  });

  it('a mensagem de /fail é cortada em 1000 caracteres', async () => {
    const { heartbeat } = make(async () => 'x'.repeat(5000));
    await heartbeat.beat();
    expect(calls[0]?.body).toHaveLength(1000);
  });
});
