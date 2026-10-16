/**
 * A Ultravox falsa de rede (ADR-040 ponto 8; INV-013, INV-026): o serviço `fake-ultravox` atrás de HTTP, falando com o MESMO cliente
 * que roda em produção. Aqui sem o Alfred: a ferramenta chamada é um servidor de mentira que anota o que a Ultravox falsa mandou
 * (endereço, método, cabeçalho e token da definição).
 */
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadFakeUltravoxConfig, ConfigError } from '../../src/config';
import {
  buildCallRequest,
  type UltravoxCallRequest,
} from '../../src/connectors/ultravox/call-request';
import { createUltravoxClient, type UltravoxClient } from '../../src/connectors/ultravox/client';
import {
  startFakeUltravoxService,
  type FakeUltravoxService,
} from '../../src/connectors/ultravox/fake';
import { FAKE_ULTRAVOX_API_KEY } from '../../src/connectors/ultravox/version';

const TOKEN = 'tokenExampleQueNaoValeNada0123456789abcdef';
let service: FakeUltravoxService;
let client: UltravoxClient;
let tool: Server;
let toolUrl: string;
const toolSeen: Array<{
  method: string;
  url: string;
  headers: Record<string, string | string[] | undefined>;
  body: string;
}> = [];

beforeEach(async () => {
  toolSeen.length = 0;
  tool = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', () => {
      toolSeen.push({
        method: request.method ?? '',
        url: request.url ?? '',
        headers: request.headers,
        body: Buffer.concat(chunks).toString('utf8'),
      });
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ result: 'ferramenta de mentira' }));
    });
  });
  await new Promise<void>((resolve) => tool.listen(0, '127.0.0.1', resolve));
  toolUrl = `http://127.0.0.1:${(tool.address() as AddressInfo).port}`;
  service = await startFakeUltravoxService({ port: 0 });
  client = createUltravoxClient({
    baseUrl: service.url,
    apiKey: FAKE_ULTRAVOX_API_KEY,
    mode: 'fake',
  });
});
afterEach(async () => {
  await service.close();
  await new Promise<void>((resolve) => tool.close(() => resolve()));
});

const request = (
  url = 'http://alfred.example.invalid/voice/tools/get_status',
): UltravoxCallRequest =>
  buildCallRequest({
    systemPrompt: 'p',
    token: TOKEN,
    maxDurationSeconds: 120,
    tools: [
      { name: 'get_status', description: 'Lê o status.', parameters: [], url },
      { name: 'show_card', description: 'Mostra.', parameters: [], url: null },
    ],
  });
const post = (path: string, body: unknown) =>
  fetch(`${service.url}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

describe('POST /api/calls, o mesmo protocolo da Ultravox', () => {
  it('cria a chamada e devolve o id e o endereço de entrada `fake:`', async () => {
    const created = await client.createCall(request());
    expect(created.joinUrl).toBe(`fake:${created.callId}`);
    expect(service.server.calls.has(created.callId)).toBe(true);
  });

  it('a chave errada é 401 (e o cliente a trata como `unauthorized`)', async () => {
    const wrong = createUltravoxClient({
      baseUrl: service.url,
      apiKey: 'outra-chave-qualquer-example',
      mode: 'fake',
    });
    await expect(wrong.createCall(request())).rejects.toMatchObject({
      code: 'ultravox.unauthorized',
      status: 401,
    });
    expect(service.server.calls.size).toBe(0);
  });

  it('um corpo fora do schema é recusado (400) e nada é guardado', async () => {
    const response = await fetch(`${service.url}/api/calls`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': FAKE_ULTRAVOX_API_KEY },
      body: JSON.stringify({ systemPrompt: 'p' }),
    });
    expect(response.status).toBe(400);
    expect(service.server.calls.size).toBe(0);
  });

  it('as falhas programadas chegam ao cliente como a Ultravox as mandaria: HTTP, rede e corpo fora do contrato', async () => {
    await post('/__fake/faults', { kind: 'http', status: 503 });
    await post('/__fake/faults', { kind: 'network' });
    await post('/__fake/faults', { kind: 'bad_body' });
    await expect(client.createCall(request())).rejects.toMatchObject({
      code: 'ultravox.unavailable',
      retryable: true,
    });
    await expect(client.createCall(request())).rejects.toMatchObject({ code: 'ultravox.network' });
    await expect(client.createCall(request())).rejects.toMatchObject({
      code: 'ultravox.bad_response',
    });
    await expect(client.createCall(request())).resolves.toBeDefined();
  });

  it('GET /__fake/calls lista as chamadas SEM os tokens, e reset esquece tudo', async () => {
    const { callId } = await client.createCall(request());
    const list = (await (await fetch(`${service.url}/__fake/calls`)).json()) as Array<
      Record<string, unknown>
    >;
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({
      callId,
      maxDuration: '120s',
      tools: [
        { name: 'get_status', kind: 'servidor' },
        { name: 'show_card', kind: 'cliente' },
      ],
    });
    expect(JSON.stringify(list)).not.toContain(TOKEN);
    await post('/__fake/reset', {});
    expect(await (await fetch(`${service.url}/__fake/calls`)).json()).toEqual([]);
  });

  it('rotas que não existem: 404', async () => {
    expect((await fetch(`${service.url}/api/agents`)).status).toBe(404);
    expect((await fetch(`${service.url}/healthz`)).status).toBe(200);
  });
});

describe('POST /__fake/calls/:id/invoke, o papel do modelo', () => {
  it('chama a ferramenta pelo caminho e pelo cabeçalho da DEFINIÇÃO, com o token da chamada, na origem trocada para a interna', async () => {
    service.setToolsOrigin(toolUrl);
    const { callId } = await client.createCall(request());

    const out = await (
      await post(`/__fake/calls/${callId}/invoke`, { tool: 'get_status', args: { a: 1 } })
    ).json();

    expect(out).toMatchObject({
      status: 200,
      body: { result: 'ferramenta de mentira' },
      url: 'http://alfred.example.invalid/voice/tools/get_status',
      authHeader: { name: 'X-Voice-Token', sent: true },
    });
    expect(toolSeen).toHaveLength(1);
    expect(toolSeen[0]).toMatchObject({
      method: 'POST',
      url: '/voice/tools/get_status',
      body: '{"a":1}',
    });
    expect(toolSeen[0]?.headers['x-voice-token']).toBe(TOKEN);
  });

  it('`omitAuth` tira o cabeçalho e `token` põe outro valor: é assim que o teste prova que sem o token certo nada passa', async () => {
    service.setToolsOrigin(toolUrl);
    const { callId } = await client.createCall(request());
    await post(`/__fake/calls/${callId}/invoke`, { tool: 'get_status', omitAuth: true });
    await post(`/__fake/calls/${callId}/invoke`, {
      tool: 'get_status',
      token: 'outro-valor-example-de-outra-chamada',
    });
    expect(toolSeen[0]?.headers['x-voice-token']).toBeUndefined();
    expect(toolSeen[1]?.headers['x-voice-token']).toBe('outro-valor-example-de-outra-chamada');
  });

  it('chamada ou ferramenta desconhecida, ferramenta de cliente e corpo fora do formato dão o erro certo', async () => {
    const { callId } = await client.createCall(request());
    expect((await post('/__fake/calls/nao-existe/invoke', { tool: 'get_status' })).status).toBe(
      404,
    );
    expect((await post(`/__fake/calls/${callId}/invoke`, { tool: 'nao_existe' })).status).toBe(404);
    expect((await post(`/__fake/calls/${callId}/invoke`, { tool: 'show_card' })).status).toBe(404);
    expect(
      (await post(`/__fake/calls/${callId}/invoke`, { tool: 'get_status', extra: 1 })).status,
    ).toBe(422);
  });
});

describe('INV-013 e INV-026 · o serviço só roda em desenvolvimento, e nunca com a chave da Ultravox', () => {
  const problems = (env: Record<string, string>): readonly string[] => {
    try {
      loadFakeUltravoxConfig(env);
    } catch (error) {
      if (error instanceof ConfigError) return error.problems;
      throw error;
    }
    return [];
  };

  it('sobe com o padrão (porta 4030, origem das ferramentas do alfred-api opcional)', () => {
    expect(loadFakeUltravoxConfig({})).toMatchObject({
      env: 'local',
      host: '127.0.0.1',
      port: 4030,
      toolsOrigin: null,
    });
    expect(
      loadFakeUltravoxConfig({ FAKE_ULTRAVOX_TOOLS_URL: 'http://alfred-api:3001' }).toolsOrigin,
    ).toBe('http://alfred-api:3001');
  });

  it('recusa conectores reais, ambiente que não é local, a chave da Ultravox e credencial de escrita', () => {
    expect(problems({ CONNECTORS_MODE: 'real' })).toContain(
      'a Ultravox falsa só roda com CONNECTORS_MODE=fake (INV-013)',
    );
    expect(problems({ ALFRED_ENV: 'staging', NODE_ENV: 'production' }).join('\n')).toMatch(
      /só roda com ALFRED_ENV=local/,
    );
    expect(problems({ ULTRAVOX_API_KEY: 'k'.repeat(30) }).join('\n')).toMatch(/INV-026/);
    expect(problems({ SHOPIFY_TOKEN_WRITE: 'x'.repeat(20) }).join('\n')).toMatch(/INV-001/);
  });

  it('valida a porta e a origem das ferramentas', () => {
    expect(problems({ PORT: '0' })).toEqual(['PORT deve ser um inteiro entre 1 e 65535']);
    for (const bad of ['alfred-api:3001', 'http://alfred-api:3001/x', 'ftp://alfred-api']) {
      expect(problems({ FAKE_ULTRAVOX_TOOLS_URL: bad }), bad).toEqual([
        'FAKE_ULTRAVOX_TOOLS_URL deve ser a origem do alfred-api (http://host:porta)',
      ]);
    }
  });
});
