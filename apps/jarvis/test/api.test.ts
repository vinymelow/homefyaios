import { z } from 'zod';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ApiError,
  apiGet,
  apiPost,
  apiPostVoid,
  apiPut,
  RECENT_PASSKEY_REQUIRED,
  setUnauthorizedHandler,
} from '../lib/api';

const fetchMock = vi.fn<typeof fetch>();
const respond = (status: number, body: unknown): Response =>
  new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
const lastInit = (): RequestInit => fetchMock.mock.calls.at(-1)?.[1] as RequestInit;
const lastHeaders = (): Record<string, string> => lastInit().headers as Record<string, string>;

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  setUnauthorizedHandler(null);
  vi.unstubAllGlobals();
});

const Thing = z.strictObject({ n: z.number() });

describe('GET', () => {
  it('lê e valida a resposta contra o contrato; sem cabeçalhos de escrita', async () => {
    fetchMock.mockResolvedValue(respond(200, { n: 1 }));

    await expect(apiGet('/api/thing', Thing)).resolves.toEqual({ n: 1 });

    expect(fetchMock.mock.calls[0]?.[0]).toBe('/api/thing');
    expect(lastInit()).toMatchObject({
      method: 'GET',
      credentials: 'same-origin',
      cache: 'no-store',
    });
    expect(lastHeaders()).not.toHaveProperty('x-jarvis');
    expect(lastHeaders()).not.toHaveProperty('idempotency-key');
    expect(lastInit()).not.toHaveProperty('body');
  });

  it('resposta fora do contrato é recusada em vez de usada', async () => {
    fetchMock.mockResolvedValue(respond(200, { n: 'um' }));
    await expect(apiGet('/api/thing', Thing)).rejects.toThrow();
  });
});

describe('PUT (os tetos que o dono define)', () => {
  it('envia X-Jarvis, JSON e Idempotency-Key como o POST, com o método PUT', async () => {
    fetchMock.mockResolvedValue(respond(200, { n: 3 }));
    await expect(
      apiPut('/api/limits/voice.daily_minutes_cap', { value: 30 }, Thing, {
        idempotencyKey: 'chave-do-teto',
      }),
    ).resolves.toEqual({ n: 3 });
    expect(lastInit()).toMatchObject({ method: 'PUT', body: '{"value":30}' });
    expect(lastHeaders()).toMatchObject({
      'x-jarvis': '1',
      'content-type': 'application/json',
      'idempotency-key': 'chave-do-teto',
    });
  });
});

describe('keepalive (encerrar a conversa por voz ao fechar a aba)', () => {
  it('só vai no pedido quando pedido; sem ele o pedido é um fetch comum', async () => {
    fetchMock.mockImplementation(async () => respond(200, { n: 2 }));
    await apiPost('/api/voice/session/c-1/end', {}, Thing, { keepalive: true });
    expect(lastInit()).toMatchObject({ keepalive: true });
    await apiPost('/api/voice/session/c-1/end', {}, Thing);
    expect(lastInit()).not.toHaveProperty('keepalive');
  });
});

describe('POST', () => {
  it('envia X-Jarvis, JSON e uma Idempotency-Key nova a cada ação (rotas /api)', async () => {
    fetchMock.mockImplementation(async () => respond(200, { n: 2 }));

    await apiPost('/api/killswitch', { level: 1 }, Thing);
    await apiPost('/api/killswitch', { level: 1 }, Thing);

    expect(lastInit()).toMatchObject({ method: 'POST', body: '{"level":1}' });
    expect(lastHeaders()).toMatchObject({ 'x-jarvis': '1', 'content-type': 'application/json' });
    const keys = fetchMock.mock.calls.map(
      (c) => ((c[1] as RequestInit).headers as Record<string, string>)['idempotency-key'],
    );
    expect(keys[0]).toMatch(/^[0-9a-f-]{36}$/);
    expect(keys[1]).not.toBe(keys[0]);
  });

  it('repetir a MESMA ação reusa a chave (ex.: depois da confirmação por passkey)', async () => {
    fetchMock.mockImplementation(async () => respond(200, { n: 2 }));
    await apiPost('/api/killswitch', {}, Thing, { idempotencyKey: 'minha-chave-123' });
    expect(lastHeaders()['idempotency-key']).toBe('minha-chave-123');
  });

  it('rotas /auth não levam Idempotency-Key (a API não a usa lá)', async () => {
    fetchMock.mockResolvedValue(respond(200, { n: 2 }));
    await apiPost('/auth/login/options', {}, Thing);
    expect(lastHeaders()).toMatchObject({ 'x-jarvis': '1' });
    expect(lastHeaders()).not.toHaveProperty('idempotency-key');
  });

  it('204 sem corpo', async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 204 }));
    await expect(apiPostVoid('/auth/logout')).resolves.toBeUndefined();
  });
});

describe('erros', () => {
  it('problem+json vira ApiError com status, code estável, mensagem e id da requisição', async () => {
    fetchMock.mockResolvedValue(
      respond(403, {
        code: RECENT_PASSKEY_REQUIRED,
        detail: 'Confirme com a sua passkey.',
        instance: 'req-1',
      }),
    );
    const error = await apiPost('/api/killswitch', {}, Thing).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({
      status: 403,
      code: RECENT_PASSKEY_REQUIRED,
      message: 'Confirme com a sua passkey.',
      instance: 'req-1',
    });
  });

  it('resposta de erro que não é JSON ainda vira ApiError legível', async () => {
    fetchMock.mockResolvedValue(new Response('<html>Bad Gateway</html>', { status: 502 }));
    const error = (await apiGet('/api/thing', Thing).catch((e: unknown) => e)) as ApiError;
    expect(error).toMatchObject({ status: 502, code: 'http.502', message: 'Erro 502' });
  });

  it('sem rede: ApiError de rede (status 0), distinguível de erro da Alfred', async () => {
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));
    const error = (await apiGet('/api/thing', Thing).catch((e: unknown) => e)) as ApiError;
    expect(error).toBeInstanceOf(ApiError);
    expect(error.isNetwork).toBe(true);
    expect(error.message).toBe('Sem conexão com a Alfred.');
  });

  it('cancelamento (AbortError) não vira erro de rede', async () => {
    fetchMock.mockRejectedValue(new DOMException('abortado', 'AbortError'));
    await expect(apiGet('/api/thing', Thing)).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('sessão que some no meio do uso volta ao login uma vez por erro', async () => {
    const toLogin = vi.fn();
    setUnauthorizedHandler(toLogin);
    fetchMock.mockResolvedValue(respond(401, { code: 'auth.session_required', detail: 'Entre.' }));

    await apiGet('/api/thing', Thing).catch(() => undefined);

    expect(toLogin).toHaveBeenCalledTimes(1);
  });

  it('outros 401/403 não mandam ao login', async () => {
    const toLogin = vi.fn();
    setUnauthorizedHandler(toLogin);
    fetchMock.mockResolvedValue(respond(403, { code: RECENT_PASSKEY_REQUIRED, detail: 'x' }));
    await apiGet('/api/thing', Thing).catch(() => undefined);
    expect(toLogin).not.toHaveBeenCalled();
  });
});
