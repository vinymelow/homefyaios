/**
 * `alfred bootstrap`, como processo: o código impresso no terminal precisa funcionar no registro real da API, e
 * nunca pode aparecer em log nenhum.
 */
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestApp, type TestApp } from './http/app';
import { SoftwareAuthenticator } from './auth/authenticator';
import { post, registerFirstPasskey } from './auth/flows';
import { runCli } from './helpers';

const CLI = fileURLToPath(new URL('../src/cli.ts', import.meta.url));

describe('alfred bootstrap', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(async () => {
    await t.close();
  });
  const env = () => ({ DATABASE_URL: t.db.url('api_rw'), NODE_ENV: 'test' });
  const codeIn = (out: string): string => {
    const code = /([0-9A-Z]{5}(?:-[0-9A-Z]{5}){3})/.exec(out)?.[1];
    if (!code) throw new Error(`a saída do CLI não trouxe um código:\n${out}`);
    return code;
  };

  it('imprime um código que registra a primeira passkey de verdade', async () => {
    const run = await runCli(CLI, ['bootstrap'], env());

    expect(run.code).toBe(0);
    const code = codeIn(run.out);
    expect(code).toMatch(/^[0-9A-Z]{5}(-[0-9A-Z]{5}){3}$/);
    expect(run.out).toContain('uso único');
    expect(run.out).not.toContain('ATENÇÃO'); // primeira vez: sem aviso de recuperação

    const phone = new SoftwareAuthenticator({
      rpId: t.config.webauthn.rpId,
      origin: t.config.jarvisOrigin,
    });
    const { cookie } = await registerFirstPasskey(t, phone, { code });
    expect(cookie.length).toBeGreaterThan(30);
  });

  it('com passkey já registrada, avisa que é recuperação de acesso e invalida o código anterior', async () => {
    const previous = codeIn((await runCli(CLI, ['bootstrap'], env())).out);

    const run = await runCli(CLI, ['bootstrap'], env());

    expect(run.code).toBe(0);
    expect(run.out).toContain('ATENÇÃO');
    expect(run.out).toContain('recuperação de acesso');
    const res = await post(t, '/auth/register/options', { bootstrapCode: previous });
    expect(res.statusCode).toBe(401); // o anterior morreu
    expect(
      (await post(t, '/auth/register/options', { bootstrapCode: codeIn(run.out) })).statusCode,
    ).toBe(200);
  });

  it('o código não vai para o log do servidor', async () => {
    const code = codeIn((await runCli(CLI, ['bootstrap'], env())).out);
    await post(t, '/auth/register/options', { bootstrapCode: code });
    expect(t.log.text()).not.toContain(code);
  });

  it('comando desconhecido: uso e código 2; sem comando: só o uso', async () => {
    const unknown = await runCli(CLI, ['voar'], env());
    expect(unknown.code).toBe(2);
    expect(unknown.err).toContain('uso: alfred');
    expect((await runCli(CLI, [], env())).code).toBe(0);
  });

  it('configuração inválida: não imprime código nenhum', async () => {
    const run = await runCli(CLI, ['bootstrap'], { NODE_ENV: 'test' });
    expect(run.code).toBe(1);
    expect(run.out).toBe('');
    expect(run.err).toContain('DATABASE_URL é obrigatória');
  });
});

describe('alfred invite (M11, T-1115)', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(async () => {
    await t.close();
  });
  const env = () => ({ DATABASE_URL: t.db.url('api_rw'), NODE_ENV: 'test' });
  const linkIn = (out: string): URL => {
    const raw = /(https?:\/\/\S+\/convite#\S+)/.exec(out)?.[1];
    if (!raw) throw new Error(`a saída do CLI não trouxe um link:\n${out}`);
    return new URL(raw);
  };

  it('imprime o link de uso único que registra a passkey; com --if-none e passkey já registrada, não emite nada', async () => {
    const run = await runCli(CLI, ['invite', '--if-none'], env());
    expect(run.code).toBe(0);
    const link = linkIn(run.out);
    expect(link.origin).toBe(t.config.jarvisOrigin);
    expect(link.pathname).toBe('/convite');
    const token = link.hash.slice(1);

    const phone = new SoftwareAuthenticator({
      rpId: t.config.webauthn.rpId,
      origin: t.config.jarvisOrigin,
    });
    await registerFirstPasskey(t, phone, { code: token });
    expect(t.log.text()).not.toContain(token);

    const again = await runCli(CLI, ['invite', '--if-none'], env());
    expect(again.code).toBe(0);
    expect(again.out).toContain('Acesso já configurado');
    expect(again.out).not.toContain('/convite#');

    const forced = await runCli(CLI, ['invite'], env());
    expect(forced.out).toContain('ATENÇÃO');
    expect(linkIn(forced.out).hash.length).toBeGreaterThan(30);
  });
});
