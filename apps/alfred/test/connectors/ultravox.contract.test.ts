/**
 * Contrato do conector da Ultravox (INV-007, T-408): o MESMO construtor de corpo e o MESMO cliente que rodam em produção, contra as
 * fixtures de `test/fixtures/ultravox`. A API da Ultravox não tem versão na URL: o que se fixa é a FORMA do que o Alfred envia e lê.
 * Se a forma real divergir quando o dono entregar a chave, é aqui que o teste diz onde. INV-026: o token da chamada só vai na
 * definição de cada ferramenta (nunca na de cliente), e o endereço de entrada que volta ao navegador só vale se for `wss:`/`https:`.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  buildCallRequest,
  UltravoxCallRequest,
  type VoiceToolSpec,
} from '../../src/connectors/ultravox/call-request';
import { createUltravoxClient, joinUrlAllowed } from '../../src/connectors/ultravox/client';
import { ULTRAVOX_CONTRACT_DATE } from '../../src/connectors/ultravox/version';

const fixture = (name: string): unknown =>
  JSON.parse(readFileSync(join(import.meta.dirname, '../fixtures/ultravox', name), 'utf8'));

const TOKEN = 'tokenExampleQueNaoValeNada0123456789abcdef';

const TOOLS: VoiceToolSpec[] = [
  {
    name: 'decide',
    description: 'Registra a decisão do dono sobre UM cartão.',
    parameters: [
      {
        name: 'code',
        description: 'O código do cartão.',
        required: true,
        schema: { type: 'integer', minimum: 1 },
      },
      {
        name: 'decision',
        description: 'approve, reject ou defer.',
        required: true,
        schema: { type: 'string', enum: ['approve', 'reject', 'defer'] },
      },
    ],
    url: 'https://alfred.example.com/voice/tools/decide',
  },
  {
    name: 'show_card',
    description: 'Mostra o cartão na tela do dono.',
    parameters: [
      {
        name: 'code',
        description: 'O código do cartão.',
        required: true,
        schema: { type: 'integer', minimum: 1 },
      },
    ],
    url: null,
  },
];

describe('o corpo de POST /api/calls (o que o Alfred envia)', () => {
  it('a forma fixada: é exatamente o golden de test/fixtures/ultravox', () => {
    const body = buildCallRequest({
      systemPrompt: 'PROMPT DE TESTE',
      tools: TOOLS,
      token: TOKEN,
      maxDurationSeconds: 600,
      voice: 'Mark',
    });
    expect(body).toEqual(fixture('create-call-request.json'));
  });

  it('o golden passa no schema estrito (e o construtor nunca emite o que o schema recusa)', () => {
    expect(UltravoxCallRequest.safeParse(fixture('create-call-request.json')).success).toBe(true);
  });

  it('a ferramenta de servidor declara o requisito de cabeçalho e o token da chamada vai em authTokens, sob o mesmo nome', () => {
    const body = buildCallRequest({
      systemPrompt: 'p',
      tools: TOOLS,
      token: TOKEN,
      maxDurationSeconds: 120,
    });
    const http = body.selectedTools[0];
    expect(http && 'authTokens' in http ? http.authTokens : null).toEqual({ voiceToken: TOKEN });
    const requirement =
      http && 'http' in http.temporaryTool
        ? http.temporaryTool.requirements.httpSecurityOptions.options[0]?.requirements
        : null;
    expect(requirement).toEqual({ voiceToken: { headerApiKey: { name: 'X-Voice-Token' } } });
  });

  it('a ferramenta de cliente não leva endereço nem token (quem a executa é o navegador)', () => {
    const body = buildCallRequest({
      systemPrompt: 'p',
      tools: TOOLS,
      token: TOKEN,
      maxDurationSeconds: 120,
    });
    const client = body.selectedTools[1];
    expect(client).toBeDefined();
    expect(client && 'authTokens' in client).toBe(false);
    expect(JSON.stringify(client)).not.toContain(TOKEN);
  });

  it('modelo e voz só vão se configurados; a duração é em segundos com o sufixo s', () => {
    const plain = buildCallRequest({
      systemPrompt: 'p',
      tools: [],
      token: TOKEN,
      maxDurationSeconds: 90,
    });
    expect(plain).not.toHaveProperty('model');
    expect(plain).not.toHaveProperty('voice');
    expect(plain.maxDuration).toBe('90s');
    expect(plain.languageHint).toBe('pt-BR');
    const tuned = buildCallRequest({
      systemPrompt: 'p',
      tools: [],
      token: TOKEN,
      maxDurationSeconds: 90,
      model: 'fixie-ai/ultravox',
      voice: 'Tanya',
    });
    expect(tuned).toMatchObject({ model: 'fixie-ai/ultravox', voice: 'Tanya' });
  });

  it.each([29, 3601, 60.5, -1, Number.NaN])('duração %s é recusada antes de sair', (seconds) => {
    expect(() =>
      buildCallRequest({ systemPrompt: 'p', tools: [], token: TOKEN, maxDurationSeconds: seconds }),
    ).toThrowError(/duração/);
  });

  it('um token fora do formato (curto, com espaço, com cabeçalho) nunca vira corpo', () => {
    for (const token of ['curto', `${TOKEN} extra`, `${TOKEN}\nX-Outro: 1`, '']) {
      expect(() =>
        buildCallRequest({ systemPrompt: 'p', tools: TOOLS, token, maxDurationSeconds: 120 }),
      ).toThrowError(/schema/);
    }
  });

  it('o schema recusa campo desconhecido, método que não é POST e ferramenta sem requisito', () => {
    const good = fixture('create-call-request.json') as Record<string, unknown>;
    expect(UltravoxCallRequest.safeParse({ ...good, extra: 1 }).success).toBe(false);
    const asText = JSON.stringify(good);
    expect(
      UltravoxCallRequest.safeParse(JSON.parse(asText.replace('"POST"', '"GET"'))).success,
    ).toBe(false);
    expect(
      UltravoxCallRequest.safeParse(
        JSON.parse(
          asText.replace(
            /"requirements":\{"httpSecurityOptions":\{"options":\[.*?\]\}\}/,
            '"requirements":{}',
          ),
        ),
      ).success,
    ).toBe(false);
  });
});

function clientAnswering(status: number, body: unknown) {
  const seen: Array<{ url: string; init: RequestInit | undefined }> = [];
  const client = createUltravoxClient({
    baseUrl: 'https://api.ultravox.ai',
    apiKey: 'chave-de-teste-que-nao-vale-nada-example',
    mode: 'real',
    fetch: async (url, init) => {
      seen.push({ url, init: init as RequestInit });
      return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
    },
  });
  return { client, seen };
}

const request = buildCallRequest({
  systemPrompt: 'p',
  tools: TOOLS,
  token: TOKEN,
  maxDurationSeconds: 120,
});

describe('a resposta de POST /api/calls (o que o Alfred lê)', () => {
  it('lê o id da chamada e o endereço de entrada, ignorando o resto', async () => {
    const { client, seen } = clientAnswering(201, fixture('create-call-response.json'));
    await expect(client.createCall(request)).resolves.toEqual({
      callId: '6f1c2d34-5a7b-4c8d-9e0f-1a2b3c4d5e6f',
      joinUrl: 'wss://voice.example.invalid/calls/6f1c2d34-5a7b-4c8d-9e0f-1a2b3c4d5e6f/join',
    });
    expect(seen).toHaveLength(1);
    expect(seen[0]?.url).toBe('https://api.ultravox.ai/api/calls');
  });

  it('envia a chave em X-API-Key e o corpo conferido; nada além', async () => {
    const { client, seen } = clientAnswering(201, fixture('create-call-response.json'));
    await client.createCall(request);
    const init = seen[0]?.init;
    const headers = init?.headers as Record<string, string>;
    expect(init?.method).toBe('POST');
    expect(headers['x-api-key']).toBe('chave-de-teste-que-nao-vale-nada-example');
    expect(init?.redirect).toBe('error');
    expect(JSON.parse(init?.body as string)).toEqual(request);
  });

  it('o ano do contrato fica registrado (mudar exige nova fixture)', () => {
    expect(ULTRAVOX_CONTRACT_DATE).toBe('2026-10');
  });

  it.each([
    [401, 'ultravox.unauthorized', false],
    [403, 'ultravox.unauthorized', false],
    [400, 'ultravox.rejected', false],
    [422, 'ultravox.rejected', false],
    [408, 'ultravox.unavailable', true],
    [429, 'ultravox.unavailable', true],
    [500, 'ultravox.unavailable', true],
    [503, 'ultravox.unavailable', true],
  ])('o status %i vira %s (repetir adianta: %s)', async (status, code, retryable) => {
    const { client } = clientAnswering(status, { detail: 'segredo-do-corpo-que-nao-pode-vazar' });
    await expect(client.createCall(request)).rejects.toMatchObject({ code, retryable });
    await expect(client.createCall(request)).rejects.not.toThrowError(/segredo-do-corpo/);
  });

  it.each([
    ['não é JSON', 'isto não é json'],
    ['sem joinUrl', { callId: 'abc' }],
    ['sem callId', { joinUrl: 'wss://voice.example.invalid/join' }],
    ['joinUrl perigoso (javascript:)', { callId: 'abc', joinUrl: 'javascript:alert(1)' }],
    ['joinUrl de outro esquema (data:)', { callId: 'abc', joinUrl: 'data:text/html,x' }],
    ['joinUrl com credencial', { callId: 'abc', joinUrl: 'wss://u:p@voice.example.invalid/join' }],
    ['joinUrl falso na Ultravox de verdade', { callId: 'abc', joinUrl: 'fake:abc' }],
  ])('uma resposta 2xx que %s é bad_response', async (_why, body) => {
    const { client } = clientAnswering(200, body);
    await expect(client.createCall(request)).rejects.toMatchObject({
      code: 'ultravox.bad_response',
    });
  });

  it('o endereço de entrada só aceita wss/https; fake: só na Ultravox falsa', () => {
    expect(joinUrlAllowed('wss://voice.example.invalid/join', 'real')).toBe(true);
    expect(joinUrlAllowed('https://voice.example.invalid/join', 'real')).toBe(true);
    expect(joinUrlAllowed('ws://voice.example.invalid/join', 'real')).toBe(false);
    expect(joinUrlAllowed('fake:abc', 'real')).toBe(false);
    expect(joinUrlAllowed('fake:abc', 'fake')).toBe(true);
    expect(joinUrlAllowed('', 'fake')).toBe(false);
  });
});
