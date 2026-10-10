/**
 * `alfred bootstrap`, como processo: o código impresso no terminal precisa funcionar no registro real da API, e
 * nunca pode aparecer em log nenhum.
 */
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestApp, type TestApp } from './http/app';
import { SoftwareAuthenticator } from './auth/authenticator';
import { post, registerFirstPasskey } from './auth/flows';

const CLI = fileURLToPath(new URL('../src/cli.ts', import.meta.url));

function runCli(
  args: string[],
  env: Record<string, string>,
): Promise<{ code: number | null; out: string; err: string }> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ['--import', 'tsx', CLI, ...args], {
      env: { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '', ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    let err = '';
    child.stdout.on('data', (c: Buffer) => (out += c.toString()));
    child.stderr.on('data', (c: Buffer) => (err += c.toString()));
    child.once('exit', (code) => resolve({ code, out, err }));
  });
}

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
    const run = await runCli(['bootstrap'], env());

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
    const previous = codeIn((await runCli(['bootstrap'], env())).out);

    const run = await runCli(['bootstrap'], env());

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
    const code = codeIn((await runCli(['bootstrap'], env())).out);
    await post(t, '/auth/register/options', { bootstrapCode: code });
    expect(t.log.text()).not.toContain(code);
  });

  it('comando desconhecido: uso e código 2; sem comando: só o uso', async () => {
    const unknown = await runCli(['voar'], env());
    expect(unknown.code).toBe(2);
    expect(unknown.err).toContain('uso: alfred');
    expect((await runCli([], env())).code).toBe(0);
  });

  it('configuração inválida: não imprime código nenhum', async () => {
    const run = await runCli(['bootstrap'], { NODE_ENV: 'test' });
    expect(run.code).toBe(1);
    expect(run.out).toBe('');
    expect(run.err).toContain('DATABASE_URL é obrigatória');
  });
});
