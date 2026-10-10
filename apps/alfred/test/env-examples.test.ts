/**
 * Os modelos de segredo de `infra/secrets/*.env.example` e os arquivos que `infra/scripts/init-secrets.mjs` gera têm
 * de passar pelos MESMOS validadores que o boot de cada processo usa. Um modelo que o processo recusa só seria
 * descoberto no primeiro deploy; aqui é descoberto no CI.
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { loadApiConfig, loadMigrateConfig, loadSchedulerConfig } from '../src/config';

const INFRA = fileURLToPath(new URL('../../../infra', import.meta.url));

/** `<senha-do-papel-api_rw>` vira um valor de teste válido e longo; o resto do arquivo fica como está. */
function parseExample(text: string): Record<string, string> {
  const filled = text.replace(
    /<([^>]+)>/g,
    (_, name: string) => `${name.replace(/[^a-z0-9_-]/gi, '')}-${'z'.repeat(40)}`,
  );
  return Object.fromEntries(
    filled
      .split('\n')
      .filter((line) => /^[A-Z][A-Z0-9_]*=/.test(line))
      .map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]),
  );
}
const example = (name: string): Record<string, string> =>
  parseExample(readFileSync(join(INFRA, 'secrets', `${name}.env.example`), 'utf8'));

describe('modelos de produção (infra/secrets/*.env.example)', () => {
  it('api.env.example passa pelo validador do alfred-api em produção, com conectores reais e sem injeção de teste', () => {
    const config = loadApiConfig(example('api'));
    expect(config).toMatchObject({
      env: 'production',
      connectorsMode: 'real',
      allowTestInjection: false,
      host: '0.0.0.0',
      port: 3001,
    });
    expect(new URL(config.databaseUrl).username).toBe('api_rw');
    expect(config.jarvisOrigin).toMatch(/^https:\/\/hq\./);
    expect(config.publicUrl).toBe('https://alfred.homefyshop.online');
  });

  it('scheduler.env.example passa pelo validador do alfred-scheduler (com o sinal de vida obrigatório em produção)', () => {
    const config = loadSchedulerConfig(example('scheduler'));
    expect(config.env).toBe('production');
    expect(new URL(config.databaseUrl).username).toBe('scheduler_rw');
    expect(config.healthchecksPingUrl).toMatch(/^https:\/\/hc-ping\.com\//);
    // Em produção o scheduler lê a Shopify DE VERDADE, na versão fixada, com o token de LEITURA (ADR-032).
    expect(config.connectorsMode).toBe('real');
    expect(config.shopify).toMatchObject({ mode: 'real', apiVersion: '2026-10' });
  });

  it('migrate.env.example passa pelo validador do alfred migrate', () => {
    const config = loadMigrateConfig(example('migrate'));
    expect(new URL(config.databaseUrl).username).toBe('postgres');
    expect(Object.keys(config.rolePasswords).sort()).toEqual([
      'agents_rw',
      'api_rw',
      'executor_rw',
      'scheduler_rw',
    ]);
  });

  it('as senhas dos papéis nos modelos são as mesmas que o migrate define (api e scheduler)', () => {
    // Nos modelos os placeholders são idênticos por papel, o que garante que o nome combina entre os arquivos.
    const migrate = example('migrate');
    expect(new URL(example('api').DATABASE_URL as string).password).toBe(
      migrate.DB_PASSWORD_API_RW,
    );
    expect(new URL(example('scheduler').DATABASE_URL as string).password).toBe(
      migrate.DB_PASSWORD_SCHEDULER_RW,
    );
  });
});

describe('segredos locais gerados por init-secrets.mjs', () => {
  const dirs: string[] = [];
  afterAll(() => {
    for (const d of dirs) rmSync(d, { recursive: true, force: true });
  });

  it('passam pelos mesmos validadores (ALFRED_ENV=local, conectores falsos)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'homefy-local-secrets-'));
    dirs.push(dir);
    const run = spawnSync(process.execPath, [
      join(INFRA, 'scripts', 'init-secrets.mjs'),
      '--dir',
      dir,
    ]);
    expect(run.status).toBe(0);
    const load = (name: string): Record<string, string> =>
      parseExample(readFileSync(join(dir, `${name}.env`), 'utf8'));

    const api = loadApiConfig(load('api'));
    expect(api).toMatchObject({ env: 'local', connectorsMode: 'fake', allowTestInjection: false });
    expect(api.host).toBe('0.0.0.0');
    const scheduler = loadSchedulerConfig(load('scheduler'));
    expect(scheduler).toMatchObject({
      env: 'local',
      connectorsMode: 'fake',
      shopify: { mode: 'fake' },
    });
    expect(loadMigrateConfig(load('migrate')).rolePasswords.api_rw.length).toBeGreaterThanOrEqual(
      43,
    );
  });
});
