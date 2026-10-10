import { describe, expect, it } from 'vitest';
import type { AppError } from '../src';
import {
  andThen,
  assertNever,
  attempt,
  attemptAsync,
  ConflictError,
  err,
  errorMessage,
  ExternalServiceError,
  ForbiddenError,
  InvariantError,
  isAppError,
  KillSwitchEngagedError,
  map,
  mapErr,
  match,
  NotFoundError,
  ok,
  PolicyDeniedError,
  UnauthorizedError,
  unwrap,
  unwrapOr,
  ValidationError,
  type Result,
} from '../src';

describe('Result', () => {
  // `as` evita que o TypeScript estreite a variável para Ok/Err e perca a união.
  const good = ok(2) as Result<number, string>;
  const bad = err('falhou') as Result<number, string>;

  it('ok e err carregam o valor e o erro', () => {
    expect(good).toEqual({ ok: true, value: 2 });
    expect(bad).toEqual({ ok: false, error: 'falhou' });
  });

  it('map transforma só o sucesso; mapErr só o erro', () => {
    expect(map(good, (n) => n * 10)).toEqual(ok(20));
    expect(map(bad, (n) => n * 10)).toEqual(bad);
    expect(mapErr(bad, (e) => e.toUpperCase())).toEqual(err('FALHOU'));
    expect(mapErr(good, (e: string) => e.toUpperCase())).toEqual(good);
  });

  it('andThen encadeia e curto-circuita no primeiro erro', () => {
    const half = (n: number): Result<number, string> => (n % 2 === 0 ? ok(n / 2) : err('ímpar'));
    expect(andThen(ok(8), half)).toEqual(ok(4));
    expect(andThen(ok(7), half)).toEqual(err('ímpar'));
    expect(andThen(bad, half)).toEqual(bad);
  });

  it('unwrapOr devolve o valor ou o padrão', () => {
    expect(unwrapOr(good, 0)).toBe(2);
    expect(unwrapOr(bad, 0)).toBe(0);
  });

  it('unwrap devolve o valor, relança Error e embrulha o que não é Error', () => {
    expect(unwrap(good)).toBe(2);
    const boom = new Error('boom');
    expect(() => unwrap(err(boom))).toThrow(boom);
    expect(() => unwrap(bad)).toThrow('falhou');
    expect(() => unwrap(err(42))).toThrow('erro desconhecido');
  });

  it('match escolhe o ramo', () => {
    const show = (r: Result<number, string>): string =>
      match(r, { ok: (n) => `ok:${n}`, err: (e) => `erro:${e}` });
    expect(show(good)).toBe('ok:2');
    expect(show(bad)).toBe('erro:falhou');
  });

  it('attempt e attemptAsync convertem exceções em Err', async () => {
    expect(attempt(() => 7)).toEqual(ok(7));
    const failed = attempt(() => {
      throw new Error('x');
    });
    expect(failed.ok).toBe(false);
    expect(await attemptAsync(Promise.resolve(1))).toEqual(ok(1));
    const rejected = await attemptAsync(Promise.reject(new Error('y')));
    expect(rejected.ok).toBe(false);
  });
});

describe('erros tipados', () => {
  it('cada classe tem kind, code estável e nome da classe', () => {
    const cases: [AppError, string, string][] = [
      [new ValidationError('x.bad', 'm'), 'validation', 'ValidationError'],
      [new NotFoundError('x.nf', 'm'), 'not_found', 'NotFoundError'],
      [new ConflictError('x.conflict', 'm'), 'conflict', 'ConflictError'],
      [new UnauthorizedError('x.unauth', 'm'), 'unauthorized', 'UnauthorizedError'],
      [new ForbiddenError('x.forbidden', 'm'), 'forbidden', 'ForbiddenError'],
      [new InvariantError('m'), 'invariant', 'InvariantError'],
    ];
    for (const [e, kind, name] of cases) {
      expect(e.kind).toBe(kind);
      expect(e.name).toBe(name);
      expect(e).toBeInstanceOf(Error);
      expect(isAppError(e)).toBe(true);
    }
    expect(new InvariantError('m').code).toBe('invariant.violated');
  });

  it('guarda a causa e os detalhes', () => {
    const cause = new Error('raiz');
    const e = new ValidationError('x.bad', 'm', { cause, details: { campo: 'preço' } });
    expect(e.cause).toBe(cause);
    expect(e.details).toEqual({ campo: 'preço' });
    expect(new ValidationError('x.bad', 'm').details).toEqual({});
    expect(new ValidationError('x.bad', 'm').cause).toBeUndefined();
  });

  it('PolicyDeniedError carrega as regras que decidiram', () => {
    const e = new PolicyDeniedError(['POL-BUDGET-001', 'KILL-1'], 'negado');
    expect(e.kind).toBe('policy_denied');
    expect(e.ruleIds).toEqual(['POL-BUDGET-001', 'KILL-1']);
    expect(e.details).toEqual({ ruleIds: ['POL-BUDGET-001', 'KILL-1'] });
    expect(new PolicyDeniedError([], 'm', { details: { a: 1 } }).details).toEqual({
      ruleIds: [],
      a: 1,
    });
  });

  it('KillSwitchEngagedError diz o nível', () => {
    const e = new KillSwitchEngagedError(3);
    expect(e.level).toBe(3);
    expect(e.message).toBe('kill switch no nível 3');
    expect(e.code).toBe('killswitch.engaged');
    expect(e.details).toEqual({ level: 3 });
    expect(new KillSwitchEngagedError(1, 'sem escala', { details: { x: 1 } }).details).toEqual({
      x: 1,
      level: 1,
    });
  });

  it('ExternalServiceError sabe se vale retentar', () => {
    const e = new ExternalServiceError('shopify', 'throttled');
    expect(e.retryable).toBe(false);
    expect(e.code).toBe('external.shopify');
    expect(e.details).toEqual({ service: 'shopify' });
    const retry = new ExternalServiceError('meta', '429', {
      retryable: true,
      code: 'meta.rate_limit',
    });
    expect(retry.retryable).toBe(true);
    expect(retry.code).toBe('meta.rate_limit');
    expect(retry.service).toBe('meta');
  });

  it('isAppError distingue erros comuns', () => {
    expect(isAppError(new Error('x'))).toBe(false);
    expect(isAppError('x')).toBe(false);
  });

  it('errorMessage extrai uma mensagem segura de qualquer valor', () => {
    expect(errorMessage(new Error('a'))).toBe('a');
    expect(errorMessage('b')).toBe('b');
    expect(errorMessage({ c: 1 })).toBe('erro desconhecido');
    expect(errorMessage(undefined)).toBe('erro desconhecido');
  });

  it('assertNever falha alto', () => {
    expect(() => assertNever('surpresa' as never)).toThrow(InvariantError);
    expect(() => assertNever('surpresa' as never, 'estágio')).toThrow(/estágio inesperado/);
  });
});
