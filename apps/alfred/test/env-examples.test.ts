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
import {
  ConfigError,
  loadAgentsConfig,
  loadApiConfig,
  loadMigrateConfig,
  loadSchedulerConfig,
  loadUpdaterConfig,
} from '../src/config';
import {
  DEFAULT_EXECUTOR_SETTINGS,
  DEFAULT_X3_SETTINGS,
  loadExecutorConfig,
} from '../src/executors/config';

const INFRA = fileURLToPath(new URL('../../../infra', import.meta.url));

/** Os marcadores que não aceitam texto qualquer: o número do dono é E.164 (M4). O resto vira texto longo. */
const FILLS: Record<string, string> = { 'seu-numero-e164': '+351912345678' };

/** `<senha-do-papel-api_rw>` vira um valor de teste válido e longo; o resto do arquivo fica como está. */
function parseExample(text: string): Record<string, string> {
  const filled = text.replace(
    /<([^>]+)>/g,
    (_, name: string) => FILLS[name] ?? `${name.replace(/[^a-z0-9_-]/gi, '')}-${'z'.repeat(40)}`,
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
    // O WhatsApp (M4): o número do dono e o segredo do webhook; nunca a chave de escrita da Evolution.
    expect(config.whatsapp).toMatchObject({
      operatorDigits: '351912345678',
      maxCommandAgeSeconds: 600,
    });
    expect(config.whatsapp.webhookSecret).toMatch(/^segredo-do-webhook-da-evolution-z+$/);
  });

  it('executor.env.example passa pelo validador do alfred-executor: papel executor_rw, os dois apps da Shopify e a Evolution de escrita', () => {
    const config = loadExecutorConfig(example('executor'));
    expect(config).toMatchObject({ env: 'production', connectorsMode: 'real' });
    expect(new URL(config.databaseUrl).username).toBe('executor_rw');
    expect(config.shopifyWrite).toMatchObject({ mode: 'real', apiVersion: '2026-10' });
    expect(config.evolution).toMatchObject({ mode: 'real', instance: 'homefy' });
    expect(config.evolution.mode === 'real' && config.evolution.url).toMatch(
      /^https:\/\/evolution\.seu-dominio-z+$/,
    );
    expect(config.operatorDigits).toBe('351912345678');
    // Os padrões do laço e do enviador valem quando o modelo não os troca.
    expect(config.executor).toEqual(DEFAULT_EXECUTOR_SETTINGS);
    expect(config.x3).toEqual(DEFAULT_X3_SETTINGS);
  });

  it('o número do dono é o mesmo no api e no executor: quem recebe a ordem e quem envia o aviso falam do mesmo celular', () => {
    expect(loadApiConfig(example('api')).whatsapp.operatorDigits).toBe(
      loadExecutorConfig(example('executor')).operatorDigits,
    );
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

  it('agents.env.example passa pelo validador do alfred-agents: papel agents_rw, modelo real, a chave e nada de escrita', () => {
    const config = loadAgentsConfig(example('agents'));
    expect(config).toMatchObject({ env: 'production', connectorsMode: 'real' });
    expect(new URL(config.databaseUrl).username).toBe('agents_rw');
    expect(config.anthropicApiKey).toMatch(/^chave-da-anthropic-z+$/);
    // Os valores iniciais da §8.2 valem quando o modelo não os troca.
    expect(config.agents.A3).toMatchObject({
      model: 'opus',
      maxTurns: 8,
      maxBudgetMicros: 600_000,
    });
    expect(config.agents.A1).toMatchObject({
      model: 'sonnet',
      maxTurns: 12,
      maxBudgetMicros: 400_000,
    });
  });

  it('migrate.env.example passa pelo validador do alfred migrate', () => {
    const config = loadMigrateConfig(example('migrate'));
    expect(new URL(config.databaseUrl).username).toBe('postgres');
    expect(Object.keys(config.rolePasswords).sort()).toEqual([
      'agents_rw',
      'api_rw',
      'executor_rw',
      'scheduler_rw',
      'updater_rw',
    ]);
  });

  it('updater.env.example passa pelo validador do alfred-updater: papel updater_rw, Docker de verdade, só o GHCR', () => {
    const config = loadUpdaterConfig(example('updater'));
    expect(config).toMatchObject({ env: 'production', mode: 'docker', homefyDir: '/opt/homefy' });
    expect(new URL(config.databaseUrl).username).toBe('updater_rw');
    expect(config.imageRepo).toMatch(/^ghcr\.io\//);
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
    expect(new URL(example('agents').DATABASE_URL as string).password).toBe(
      migrate.DB_PASSWORD_AGENTS_RW,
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
    // O alfred-agents local roda em modo falso: sem chave da Anthropic, com os roteiros determinísticos.
    const agents = loadAgentsConfig(load('agents'));
    expect(agents).toMatchObject({ env: 'local', connectorsMode: 'fake', anthropicApiKey: null });
    expect(new URL(agents.databaseUrl).username).toBe('agents_rw');
    // O executor local escreve na loja e fala com o WhatsApp FALSOS: nenhuma credencial de escrita nasce aqui (INV-001).
    const executor = loadExecutorConfig(load('executor'));
    expect(executor).toMatchObject({
      env: 'local',
      connectorsMode: 'fake',
      shopifyWrite: { mode: 'fake' },
    });
    expect(executor.evolution.mode).toBe('fake');
    expect(new URL(executor.databaseUrl).username).toBe('executor_rw');
    // O atualizador local é o FALSO (M11): sem socket do Docker.
    expect(loadUpdaterConfig(load('updater'))).toMatchObject({ env: 'local', mode: 'fake' });
  });

  it('o perfil vps (M11; ADR-051): API, migração e atualizador sobem; o resto diz SÓ o que o dono conecta pela tela Conexões', () => {
    const dir = mkdtempSync(join(tmpdir(), 'homefy-vps-secrets-'));
    dirs.push(dir);
    const run = spawnSync(process.execPath, [
      join(INFRA, 'scripts', 'init-secrets.mjs'),
      '--profile',
      'vps',
      '--dir',
      dir,
      '--public-host',
      'alfred.homefyshop.online',
      '--hq-host',
      'homefy.tail1234.ts.net',
      '--operator-whatsapp',
      '+351912345678',
      '--shop-domain',
      'homefy.myshopify.com',
      '--image-repo',
      'ghcr.io/vinymelow',
      '--healthchecks-url',
      'https://hc-ping.com/00000000-0000-4000-8000-000000000000',
    ]);
    expect(run.status, String(run.stderr)).toBe(0);
    const load = (name: string): Record<string, string> =>
      parseExample(readFileSync(join(dir, `${name}.env`), 'utf8'));
    const problems = (fn: () => unknown): readonly string[] => {
      try {
        fn();
        return [];
      } catch (error) {
        if (error instanceof ConfigError) return error.problems;
        throw error;
      }
    };
    const api = loadApiConfig(load('api'));
    expect(api).toMatchObject({ env: 'production', connectorsMode: 'real' });
    expect(api.jarvisOrigin).toBe('https://homefy.tail1234.ts.net');
    expect(api.webauthn.rpId).toBe('homefy.tail1234.ts.net');
    expect(Object.keys(loadMigrateConfig(load('migrate')).rolePasswords)).toHaveLength(5);
    expect(loadUpdaterConfig(load('updater'))).toMatchObject({
      mode: 'docker',
      imageRepo: 'ghcr.io/vinymelow',
    });
    // Sem credencial ainda: cada processo diz o que falta, e é só o que o dono conecta em Conexões (ou a Evolution e o R2, G-187).
    expect(problems(() => loadAgentsConfig(load('agents')))).toEqual([
      'ANTHROPIC_API_KEY é obrigatória com CONNECTORS_MODE=real',
    ]);
    expect(problems(() => loadSchedulerConfig(load('scheduler')))).toEqual([
      'SHOPIFY_TOKEN_READ é obrigatória com CONNECTORS_MODE=real',
    ]);
  });
});

describe('loadAgentsConfig: o que o alfred-agents recusa', () => {
  const base = { DATABASE_URL: 'postgres://agents_rw:senha-longa-o-bastante@postgres:5432/homefy' };

  it('padrão de desenvolvimento: conectores falsos, sem chave, com os valores iniciais da Especificação', () => {
    const config = loadAgentsConfig(base);
    expect(config).toMatchObject({ env: 'local', connectorsMode: 'fake', anthropicApiKey: null });
    expect(config.agents.A2).toEqual({
      model: 'sonnet',
      maxTurns: 25,
      maxBudgetMicros: 800_000,
      timeoutMs: 480_000,
      maxFetches: 12,
    });
    expect(config.agents.A5.model).toBe('opus');
  });

  it('credencial de escrita no ambiente do processo derruba o boot (INV-001)', () => {
    expect(() => loadAgentsConfig({ ...base, SHOPIFY_TOKEN_WRITE: 'x'.repeat(30) })).toThrow(
      /credencial de escrita no ambiente do alfred-agents \(INV-001\): SHOPIFY_TOKEN_WRITE/,
    );
  });

  it('modo real exige a chave da Anthropic, e produção exige o modo real', () => {
    const real = {
      ...base,
      ALFRED_ENV: 'staging',
      NODE_ENV: 'production',
      CONNECTORS_MODE: 'real',
    };
    expect(() => loadAgentsConfig(real)).toThrow(/ANTHROPIC_API_KEY é obrigatória/);
    expect(() => loadAgentsConfig({ ...real, ANTHROPIC_API_KEY: 'curta' })).toThrow(/incompleta/);
    expect(loadAgentsConfig({ ...real, ANTHROPIC_API_KEY: 'k'.repeat(30) }).anthropicApiKey).toBe(
      'k'.repeat(30),
    );
    expect(() =>
      loadAgentsConfig({ ...base, ALFRED_ENV: 'production', NODE_ENV: 'production' }),
    ).toThrow(/exige CONNECTORS_MODE=real/);
    expect(() => loadAgentsConfig({ ...base, CONNECTORS_MODE: 'real' })).toThrow(/INV-013/);
    expect(() => loadAgentsConfig({ ...base, CONNECTORS_MODE: 'record' })).toThrow(
      /ainda não é suportado/,
    );
  });

  it('os parâmetros de cada agente são configuração: modelo, turnos, dólares sem float, prazo e páginas', () => {
    const config = loadAgentsConfig({
      ...base,
      AGENT_MODEL_A1: 'haiku',
      AGENT_MAX_TURNS_A1: '6',
      AGENT_BUDGET_USD_A1: '0.125',
      AGENT_TIMEOUT_SECONDS_A1: '60',
      AGENT_MAX_FETCHES_A1: '2',
    });
    expect(config.agents.A1).toEqual({
      model: 'haiku',
      maxTurns: 6,
      maxBudgetMicros: 125_000,
      timeoutMs: 60_000,
      maxFetches: 2,
    });
  });

  it('valor inválido lista TODOS os problemas de uma vez, sem repetir o valor recebido', () => {
    try {
      loadAgentsConfig({
        ...base,
        AGENT_MODEL_A1: 'gpt-9',
        AGENT_MAX_TURNS_A2: '0',
        AGENT_BUDGET_USD_A3: '1e3',
        AGENT_BUDGET_USD_A4: '99',
        AGENT_TIMEOUT_SECONDS_A5: '5',
        AGENT_MAX_FETCHES_A1: '-1',
        TZ_STORE: 'Marte/Olympus',
      });
      expect.unreachable('deveria recusar');
    } catch (error) {
      expect(error).toBeInstanceOf(ConfigError);
      const problems = (error as ConfigError).problems.join('\n');
      expect(problems).toContain('AGENT_MODEL_A1 deve ser um de: haiku, sonnet, opus');
      expect(problems).toContain('AGENT_MAX_TURNS_A2 deve ser um inteiro entre 1 e 60');
      expect(problems).toContain('AGENT_BUDGET_USD_A3 deve ser um valor em dólares');
      expect(problems).toContain('AGENT_BUDGET_USD_A4 deve ser um valor em dólares');
      expect(problems).toContain('AGENT_TIMEOUT_SECONDS_A5 deve ser um inteiro entre 10 e 900');
      expect(problems).toContain('AGENT_MAX_FETCHES_A1 deve ser um inteiro entre 0 e 30');
      expect(problems).toContain('TZ_STORE deve ser um fuso IANA válido');
      expect(problems).not.toContain('gpt-9');
    }
  });
});
