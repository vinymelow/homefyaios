/**
 * Erros HTTP em `application/problem+json` (RFC 9457) com `code` estável (IMPLEMENTATION.md §11.1).
 * A garantia que mais importa: 5xx nunca vaza o motivo real para o cliente; ele vai só para o log, com o
 * identificador da requisição para cruzar as duas pontas.
 */
import {
  ConflictError,
  ExternalServiceError,
  ForbiddenError,
  InvariantError,
  KillSwitchEngagedError,
  NotFoundError,
  PolicyDeniedError,
  UnauthorizedError,
  ValidationError,
} from '@homefy/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { toProblem } from '../../src/http/problem';
import { createTestApp, type TestApp } from './app';

const PROBLEM_JSON = /^application\/problem\+json/;

describe('toProblem', () => {
  it.each([
    [new ValidationError('x.invalid', 'campo inválido'), 400, 'x.invalid', 'campo inválido'],
    [new NotFoundError('x.missing', 'não achei'), 404, 'x.missing', 'não achei'],
    [new ConflictError('x.dup', 'duplicado'), 409, 'x.dup', 'duplicado'],
    [
      new UnauthorizedError('auth.session_required', 'entre'),
      401,
      'auth.session_required',
      'entre',
    ],
    [new ForbiddenError('auth.csrf', 'origem recusada'), 403, 'auth.csrf', 'origem recusada'],
    [new PolicyDeniedError(['POL-BUDGET-001'], 'negado'), 422, 'policy.denied', 'negado'],
    [new KillSwitchEngagedError(3), 423, 'killswitch.engaged', 'kill switch no nível 3'],
  ])('%o vira %i', (error, status, code, detail) => {
    expect(toProblem(error)).toMatchObject({
      status,
      code,
      detail,
      type: `urn:homefy:problem:${code}`,
    });
  });

  it('erros de serviço externo e invariantes (5xx) nunca expõem a mensagem real', () => {
    const external = toProblem(
      new ExternalServiceError('shopify', 'token ABC expirado em loja.myshopify.com'),
    );
    const invariant = toProblem(new InvariantError('estado impossível: id=42'));
    for (const problem of [external, invariant]) {
      expect(problem.status).toBeGreaterThanOrEqual(500);
      expect(problem.detail).toBe(
        'Ocorreu um erro. Informe o identificador desta requisição ao operador.',
      );
    }
    expect(external.status).toBe(502);
    expect(invariant.status).toBe(500);
  });

  it('só os campos públicos de `details` saem; um detalhe novo não vaza sozinho', () => {
    const problem = toProblem(
      new KillSwitchEngagedError(2, 'parado', { details: { segredo: 'interno', outro: 1 } }),
    );
    expect(problem.level).toBe(2);
    expect(problem).not.toHaveProperty('segredo');
    expect(problem).not.toHaveProperty('outro');
    expect(toProblem(new PolicyDeniedError(['A', 'B'], 'x')).ruleIds).toEqual(['A', 'B']);
  });

  it('erro do zod vira 400 com os caminhos, sem repetir os valores enviados', () => {
    const result = z
      .object({ nome: z.string(), idade: z.number() })
      .safeParse({ nome: 123, idade: 'SEGREDO' });
    expect(result.success).toBe(false);
    const problem = toProblem(result.error);

    expect(problem).toMatchObject({ status: 400, code: 'validation.failed' });
    expect(problem.errors?.map((e) => e.path).sort()).toEqual(['idade', 'nome']);
    expect(JSON.stringify(problem)).not.toContain('SEGREDO');
  });

  it('qualquer outro erro vira 500 genérico', () => {
    expect(toProblem(new Error('boom'))).toMatchObject({ status: 500, code: 'internal' });
    expect(toProblem('texto solto')).toMatchObject({ status: 500, code: 'internal' });
    expect(toProblem(null)).toMatchObject({ status: 500, code: 'internal' });
  });
});

describe('no servidor', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await createTestApp({
      extra: {
        configure: (app) => {
          app.post('/t/echo', (request) => request.body);
          app.get('/t/validation', () => {
            throw new ValidationError('demo.bad', 'valor inválido');
          });
          app.get('/t/killswitch', () => {
            throw new KillSwitchEngagedError(3);
          });
          app.get('/t/zod', () => {
            z.object({ a: z.string() }).parse({ a: 1 });
          });
          app.get('/t/boom', () => {
            throw new Error('falha com detalhe interno senha=hunter2');
          });
          app.get('/t/external', () => {
            throw new ExternalServiceError('shopify', 'HTTP 401 da Shopify');
          });
        },
      },
    });
  });
  afterAll(async () => {
    await t.close();
  });

  it('rota inexistente: 404 em problem+json com o id da requisição', async () => {
    const res = await t.app.inject({ method: 'GET', url: '/nao/existe' });

    expect(res.statusCode).toBe(404);
    expect(res.headers['content-type']).toMatch(PROBLEM_JSON);
    const body = res.json<Record<string, unknown>>();
    expect(body).toMatchObject({ status: 404, code: 'route.not_found', title: 'Não encontrado' });
    expect(body.instance).toBe(res.headers['x-request-id']);
  });

  it('o id da requisição é gerado pelo servidor e nunca aceito do cliente', async () => {
    const res = await t.app.inject({
      method: 'GET',
      url: '/healthz',
      headers: { 'x-request-id': 'forjado' },
    });
    expect(res.headers['x-request-id']).not.toBe('forjado');
    expect(res.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('erro de domínio chega com o status e o code da sua `kind`', async () => {
    const res = await t.app.inject({ method: 'GET', url: '/t/validation' });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ code: 'demo.bad', detail: 'valor inválido' });

    const locked = await t.app.inject({ method: 'GET', url: '/t/killswitch' });
    expect(locked.statusCode).toBe(423);
    expect(locked.json()).toMatchObject({ code: 'killswitch.engaged', level: 3 });
  });

  it('validação do zod devolve a lista de caminhos', async () => {
    const res = await t.app.inject({ method: 'GET', url: '/t/zod' });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ code: 'validation.failed', errors: [{ path: 'a' }] });
  });

  it('JSON malformado: 400 sem eco do corpo', async () => {
    const res = await t.app.inject({
      method: 'POST',
      url: '/t/echo',
      headers: { 'content-type': 'application/json' },
      payload: '{"senha": "SEGREDO-NO-CORPO", ',
    });
    expect(res.statusCode).toBe(400);
    expect(res.headers['content-type']).toMatch(PROBLEM_JSON);
    expect(res.json()).toMatchObject({ code: 'request.malformed' });
    expect(res.body).not.toContain('SEGREDO-NO-CORPO');
  });

  it('tipo de conteúdo não suportado: 415', async () => {
    const res = await t.app.inject({
      method: 'POST',
      url: '/t/echo',
      headers: { 'content-type': 'text/plain' },
      payload: 'oi',
    });
    expect(res.statusCode).toBe(415);
    expect(res.json()).toMatchObject({ code: 'request.unsupported_media_type' });
  });

  it('corpo acima do limite: 413', async () => {
    const res = await t.app.inject({
      method: 'POST',
      url: '/t/echo',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({ lixo: 'x'.repeat(1_200_000) }),
    });
    expect(res.statusCode).toBe(413);
    expect(res.json()).toMatchObject({ code: 'request.too_large' });
  });

  it('500: a resposta é genérica e o motivo real fica no log, ligado ao mesmo id', async () => {
    const res = await t.app.inject({ method: 'GET', url: '/t/boom' });

    expect(res.statusCode).toBe(500);
    expect(res.headers['content-type']).toMatch(PROBLEM_JSON);
    expect(res.body).not.toContain('hunter2');
    expect(res.body).not.toContain('detalhe interno');
    const { instance } = res.json<{ instance: string }>();
    const logged = t.log.entries().find((e) => e.reqId === instance && e.level === 50);
    expect(logged).toBeDefined();
    expect(JSON.stringify(logged)).toContain('detalhe interno');
  });

  it('erro de serviço externo: 502, também genérico', async () => {
    const res = await t.app.inject({ method: 'GET', url: '/t/external' });
    expect(res.statusCode).toBe(502);
    expect(res.json()).toMatchObject({ code: 'external.shopify' });
    expect(res.body).not.toContain('HTTP 401');
  });

  it('toda resposta leva cabeçalhos de segurança e Cache-Control: no-store', async () => {
    const res = await t.app.inject({ method: 'GET', url: '/healthz' });
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['referrer-policy']).toBe('no-referrer');
    expect(res.headers['cache-control']).toBe('no-store');
  });
});
