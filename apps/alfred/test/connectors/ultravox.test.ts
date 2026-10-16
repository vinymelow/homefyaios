/**
 * O conector da Ultravox sem rede (T-408; ADR-040; INV-007, INV-013, INV-026): a escolha do cliente pelo modo da configuração, o
 * destino guardado (a chave só vai para a origem configurada e só para `POST /api/calls`) e a Ultravox falsa de dentro do processo.
 */
import { describe, expect, it } from 'vitest';
import { loadApiConfig } from '../../src/config';
import {
  buildCallRequest,
  type UltravoxCallRequest,
} from '../../src/connectors/ultravox/call-request';
import { createUltravoxClient } from '../../src/connectors/ultravox/client';
import { FakeUltravox } from '../../src/connectors/ultravox/fake';
import { createUltravoxFor, getInProcessFakeUltravox } from '../../src/connectors/ultravox';
import { guardedFetch } from '../../src/connectors/ultravox/transport';
import { FAKE_ULTRAVOX_API_KEY } from '../../src/connectors/ultravox/version';

const DB = 'postgres://api_rw:senha-do-banco@db:5432/homefy';
const TOKEN = 'tokenExampleQueNaoValeNada0123456789abcdef';
const request = (): UltravoxCallRequest =>
  buildCallRequest({
    systemPrompt: 'p',
    token: TOKEN,
    maxDurationSeconds: 120,
    tools: [
      {
        name: 'get_status',
        description: 'Lê o status.',
        parameters: [],
        url: 'http://localhost:3001/voice/tools/get_status',
      },
      { name: 'show_card', description: 'Mostra.', parameters: [], url: null },
    ],
  });

describe('qual cliente cada modo usa (INV-013)', () => {
  it('desenvolvimento: a Ultravox falsa de dentro do processo, a mesma em todo o processo', () => {
    const { voice } = loadApiConfig({ DATABASE_URL: DB });
    const client = createUltravoxFor(voice);
    expect(client).toBe(getInProcessFakeUltravox());
    expect(client?.mode).toBe('fake');
  });

  it('com ULTRAVOX_FAKE_URL: o cliente HTTP apontado para o serviço falso, ainda no modo `fake`', () => {
    const { voice } = loadApiConfig({
      DATABASE_URL: DB,
      ULTRAVOX_FAKE_URL: 'http://fake-ultravox:4030',
    });
    const client = createUltravoxFor(voice);
    expect(client).not.toBe(getInProcessFakeUltravox());
    expect(client?.mode).toBe('fake');
  });

  it('voz desligada (ambiente real sem chave): nenhum cliente', () => {
    const { voice } = loadApiConfig({
      NODE_ENV: 'production',
      ALFRED_ENV: 'staging',
      DATABASE_URL: DB,
      ALFRED_PUBLIC_URL: 'https://alfred-staging.example.com',
      JARVIS_ORIGIN: 'https://hq-staging.example.ts.net',
      WEBAUTHN_RP_ID: 'hq-staging.example.ts.net',
      SESSION_SECRET: 'x'.repeat(48),
      CONNECTORS_MODE: 'real',
      SHOPIFY_SHOP_DOMAIN: 'homefy.myshopify.com',
      SHOPIFY_API_VERSION: '2026-10',
      SHOPIFY_CLIENT_SECRET: `shpss_${'k'.repeat(32)}`,
      OPERATOR_WHATSAPP: '+351912345678',
      EVOLUTION_WEBHOOK_SECRET: 'w'.repeat(32),
    });
    expect(voice.mode).toBe('off');
    expect(createUltravoxFor(voice)).toBeNull();
  });
});

describe('o destino guardado (a chave só sai para onde deve)', () => {
  const never = () => {
    throw new Error('a rede não devia ser tocada');
  };

  it.each([
    ['outra origem', 'https://evil.example.com/api/calls', 'POST'],
    ['outro caminho', 'https://api.ultravox.ai/api/agents', 'POST'],
    ['caminho com parâmetros', 'https://api.ultravox.ai/api/calls?x=1', 'POST'],
    ['credencial na URL', 'https://u:p@api.ultravox.ai/api/calls', 'POST'],
    ['outro esquema (http)', 'http://api.ultravox.ai/api/calls', 'POST'],
    ['outro método', 'https://api.ultravox.ai/api/calls', 'GET'],
  ])('barra %s sem tocar a rede', async (_why, url, method) => {
    const guarded = guardedFetch({
      baseUrl: 'https://api.ultravox.ai',
      timeoutMs: 1_000,
      base: never as never,
    });
    await expect(guarded(url, { method })).rejects.toMatchObject({
      code: 'ultravox.bad_destination',
    });
  });

  it('o destino certo passa, sem redirecionamento e com prazo', async () => {
    const seen: Array<RequestInit | undefined> = [];
    const guarded = guardedFetch({
      baseUrl: 'https://api.ultravox.ai',
      timeoutMs: 1_000,
      base: async (_url, init) => {
        seen.push(init as RequestInit);
        return new Response('{}');
      },
    });
    await guarded('https://api.ultravox.ai/api/calls', { method: 'POST' });
    expect(seen[0]?.redirect).toBe('error');
    expect(seen[0]?.signal).toBeInstanceOf(AbortSignal);
  });

  it('a falha de rede e o prazo estourado viram erros do conector, repetíveis, sem repetir a chave', async () => {
    for (const [name, code] of [
      ['TimeoutError', 'ultravox.timeout'],
      ['TypeError', 'ultravox.network'],
    ] as const) {
      const client = createUltravoxClient({
        baseUrl: 'https://api.ultravox.ai',
        apiKey: 'chave-de-teste-que-nao-vale-nada-example',
        mode: 'real',
        fetch: async () => {
          throw Object.assign(new Error('chave-de-teste-que-nao-vale-nada-example caiu'), { name });
        },
      });
      const error = await client.createCall(request()).catch((e: unknown) => e);
      expect(error).toMatchObject({ code, retryable: true });
      expect(String((error as Error).message)).not.toContain('chave-de-teste');
    }
  });

  it('um corpo que foge do schema nem sai (bug nosso nunca chega à rede)', async () => {
    const client = createUltravoxClient({
      baseUrl: 'https://api.ultravox.ai',
      apiKey: 'chave-de-teste-que-nao-vale-nada-example',
      mode: 'real',
      fetch: never as never,
    });
    const broken = { ...request(), maxDuration: 'dez minutos' } as UltravoxCallRequest;
    await expect(client.createCall(broken)).rejects.toMatchObject({ code: 'ultravox.bad_request' });
  });

  it('a chave falsa é uma constante claramente falsa', () => {
    expect(FAKE_ULTRAVOX_API_KEY).toMatch(/fake|example|not-real/);
  });
});

describe('a Ultravox falsa de dentro do processo', () => {
  it('cria a chamada, guarda o corpo e devolve um endereço `fake:` que só o transporte falso entende', async () => {
    const fake = new FakeUltravox();
    const created = await fake.createCall(request());
    expect(created.joinUrl).toBe(`fake:${created.callId}`);
    expect(fake.calls.get(created.callId)?.request.selectedTools).toHaveLength(2);
  });

  it('recusa um corpo fora do schema como a Ultravox recusaria (400)', async () => {
    const fake = new FakeUltravox();
    const broken = { ...request(), extra: true } as unknown as UltravoxCallRequest;
    await expect(fake.createCall(broken)).rejects.toMatchObject({
      code: 'ultravox.rejected',
      status: 400,
    });
  });

  it('as falhas programadas: rede, HTTP e corpo fora do contrato, `times` vezes cada', async () => {
    const fake = new FakeUltravox();
    fake.injectFault({ kind: 'network' });
    fake.injectFault({ kind: 'http', status: 429, times: 2 });
    fake.injectFault({ kind: 'bad_body' });
    await expect(fake.createCall(request())).rejects.toMatchObject({
      code: 'ultravox.network',
      retryable: true,
    });
    await expect(fake.createCall(request())).rejects.toMatchObject({
      code: 'ultravox.unavailable',
    });
    await expect(fake.createCall(request())).rejects.toMatchObject({
      code: 'ultravox.unavailable',
    });
    await expect(fake.createCall(request())).rejects.toMatchObject({
      code: 'ultravox.bad_response',
    });
    await expect(fake.createCall(request())).resolves.toBeDefined();
  });

  it('invokeTool: chamada ou ferramenta desconhecida, e a de cliente (que o navegador executa) não é chamável pelo servidor', async () => {
    const fake = new FakeUltravox();
    const { callId } = await fake.createCall(request());
    const fetch = async () => new Response('{}');
    await expect(fake.invokeTool('nao-existe', 'get_status', {}, { fetch })).rejects.toMatchObject({
      status: 404,
    });
    await expect(fake.invokeTool(callId, 'nao_existe', {}, { fetch })).rejects.toMatchObject({
      status: 404,
    });
    await expect(fake.invokeTool(callId, 'show_card', {}, { fetch })).rejects.toMatchObject({
      status: 404,
    });
  });

  it('invokeTool faz o POST no endereço da definição, com o cabeçalho e o token que a chamada entregou', async () => {
    const fake = new FakeUltravox();
    const { callId } = await fake.createCall(request());
    let seen: { url: string; headers: Record<string, string>; body: string } | undefined;
    const out = await fake.invokeTool(
      callId,
      'get_status',
      { a: 1 },
      {
        fetch: async (url, init) => {
          seen = { url, headers: init?.headers ?? {}, body: init?.body ?? '' };
          return new Response(JSON.stringify({ result: 'ok' }), { status: 200 });
        },
      },
    );
    expect(seen).toEqual({
      url: 'http://localhost:3001/voice/tools/get_status',
      headers: { 'content-type': 'application/json', 'X-Voice-Token': TOKEN },
      body: '{"a":1}',
    });
    expect(out).toMatchObject({
      status: 200,
      body: { result: 'ok' },
      authHeader: { name: 'X-Voice-Token', sent: true },
    });
  });
});
