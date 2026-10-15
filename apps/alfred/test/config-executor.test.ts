/**
 * Configuração do `alfred-executor` (ADR-036): o ÚNICO processo que recebe credencial de escrita (INV-001), e por isso o que
 * mais regras de montagem tem. Conecta como `executor_rw`, não roda modelo de linguagem e, em modo real, escreve com um app da
 * Shopify só dele (Q-06).
 */
import { describe, expect, it } from 'vitest';
import { ConfigError, loadAgentsConfig, loadApiConfig, loadSchedulerConfig } from '../src/config';
import { DEFAULT_EXECUTOR_SETTINGS, loadExecutorConfig } from '../src/executors/config';

const DB = 'postgres://executor_rw:senha@db:5432/homefy';

/** Montado em tempo de execução: o varredor de segredos (INV-008) barra literal com cara de credencial, até em teste. */
const token = (name: string): string => ['shpat', name, 'longo', '0123456789abcdef'].join('_');
const REAL = {
  NODE_ENV: 'production',
  ALFRED_ENV: 'staging',
  DATABASE_URL: DB,
  CONNECTORS_MODE: 'real',
  SHOPIFY_SHOP_DOMAIN: 'homefy.myshopify.com',
  SHOPIFY_API_VERSION: '2026-10',
  SHOPIFY_TOKEN_READ: token('leitura'),
  SHOPIFY_TOKEN_WRITE: token('escrita'),
};

const problemsOf = (env: Record<string, string | undefined>): readonly string[] => {
  try {
    loadExecutorConfig(env);
  } catch (error) {
    if (error instanceof ConfigError) return error.problems;
    throw error;
  }
  return [];
};

describe('desenvolvimento local', () => {
  it('só o banco é obrigatório; conectores falsos, sem token nenhum, e os parâmetros do laço nos padrões', () => {
    expect(loadExecutorConfig({ DATABASE_URL: DB })).toMatchObject({
      env: 'local',
      connectorsMode: 'fake',
      shopifyRead: { mode: 'fake' },
      shopifyWrite: { mode: 'fake' },
      executor: DEFAULT_EXECUTOR_SETTINGS,
      timeZones: { store: 'America/Denver', operator: 'Europe/Lisbon' },
    });
    expect(DEFAULT_EXECUTOR_SETTINGS).toEqual({
      sweepIntervalSeconds: 30,
      staleSeconds: 300,
      maxResumes: 3,
    });
    expect(problemsOf({})).toEqual(['DATABASE_URL é obrigatória']);
  });

  it('a Shopify falsa de rede vale para a leitura e para a escrita (ADR-037)', () => {
    const config = loadExecutorConfig({
      DATABASE_URL: DB,
      SHOPIFY_FAKE_URL: 'http://fake-shopify:4010',
    });
    expect(config.shopifyRead).toEqual({ mode: 'fake', fakeUrl: 'http://fake-shopify:4010' });
    expect(config.shopifyWrite).toEqual({ mode: 'fake', fakeUrl: 'http://fake-shopify:4010' });
    for (const bad of [
      'fake-shopify:4010',
      'http://u:p@fake:4010',
      'http://fake:4010/x',
      'https://fake:4010',
    ]) {
      expect(problemsOf({ DATABASE_URL: DB, SHOPIFY_FAKE_URL: bad }), bad).toEqual([
        'SHOPIFY_FAKE_URL deve ser http://host:porta, sem credencial, caminho ou parâmetros',
      ]);
    }
  });

  it('os parâmetros do laço são configuração, com limites (5 a 3600 s, 60 a 3600 s, 1 a 10)', () => {
    const config = loadExecutorConfig({
      DATABASE_URL: DB,
      EXECUTOR_SWEEP_SECONDS: '10',
      EXECUTOR_STALE_SECONDS: '120',
      EXECUTOR_MAX_RESUMES: '5',
    });
    expect(config.executor).toEqual({ sweepIntervalSeconds: 10, staleSeconds: 120, maxResumes: 5 });
    expect(problemsOf({ DATABASE_URL: DB, EXECUTOR_SWEEP_SECONDS: '4' })).toEqual([
      'EXECUTOR_SWEEP_SECONDS deve ser um inteiro entre 5 e 3600',
    ]);
    expect(problemsOf({ DATABASE_URL: DB, EXECUTOR_STALE_SECONDS: '59' })).toEqual([
      'EXECUTOR_STALE_SECONDS deve ser um inteiro entre 60 e 3600',
    ]);
    expect(problemsOf({ DATABASE_URL: DB, EXECUTOR_MAX_RESUMES: '0' })).toEqual([
      'EXECUTOR_MAX_RESUMES deve ser um inteiro entre 1 e 10',
    ]);
  });
});

describe('INV-001 · quem pode ter credencial de escrita', () => {
  it('o executor aceita variáveis *_WRITE; a API, os agentes e o scheduler recusam as mesmas', () => {
    const env = { DATABASE_URL: DB, SHOPIFY_TOKEN_WRITE: token('escrita') };
    expect(problemsOf(env)).toEqual([]);
    for (const load of [loadApiConfig, loadAgentsConfig, loadSchedulerConfig]) {
      expect(() => load(env)).toThrow(/credencial de escrita no ambiente/);
    }
  });

  it('o executor não roda modelo: a chave da Anthropic no ambiente dele derruba o boot, sem repetir o valor', () => {
    const problems = problemsOf({ DATABASE_URL: DB, ANTHROPIC_API_KEY: 'sk-valor-secreto-xyz' });
    expect(problems).toEqual([
      'chave da Anthropic no ambiente do alfred-executor (INV-001): o executor não roda modelo de linguagem',
    ]);
    expect(problems.join()).not.toContain('sk-valor-secreto-xyz');
  });
});

describe('conectores reais (INV-013) e os dois apps da Shopify (Q-06)', () => {
  it('em homologação: loja, versão fixada, o token de leitura e o de ESCRITA, cada um no seu app', () => {
    const config = loadExecutorConfig(REAL);
    expect(config.shopifyRead).toMatchObject({
      mode: 'real',
      shopDomain: 'homefy.myshopify.com',
      apiVersion: '2026-10',
    });
    expect(config.shopifyWrite).toMatchObject({
      mode: 'real',
      shopDomain: 'homefy.myshopify.com',
      apiVersion: '2026-10',
    });
    expect(config.shopifyWrite.mode === 'real' && config.shopifyWrite.tokenWrite).toBe(
      token('escrita'),
    );
  });

  it('sem o token de escrita, sem o de leitura ou sem a loja: não sobe, e a mensagem lista tudo de uma vez', () => {
    const {
      SHOPIFY_TOKEN_WRITE: _w,
      SHOPIFY_TOKEN_READ: _r,
      SHOPIFY_SHOP_DOMAIN: _d,
      ...rest
    } = REAL;
    expect(problemsOf(rest)).toEqual([
      'SHOPIFY_SHOP_DOMAIN é obrigatória com CONNECTORS_MODE=real',
      'SHOPIFY_TOKEN_READ é obrigatória com CONNECTORS_MODE=real',
      'SHOPIFY_TOKEN_WRITE é obrigatória com CONNECTORS_MODE=real (o executor escreve na loja)',
    ]);
  });

  it('o mesmo token nos dois papéis (um app só) é recusado: o token de leitura passaria a escrever', () => {
    expect(problemsOf({ ...REAL, SHOPIFY_TOKEN_WRITE: REAL.SHOPIFY_TOKEN_READ })).toEqual([
      'SHOPIFY_TOKEN_WRITE é igual a SHOPIFY_TOKEN_READ: a escrita pede um app da Shopify só dela (Q-06, INV-001)',
    ]);
  });

  it('modo real fora de staging e produção, e a versão errada da API, não sobem; SHOPIFY_FAKE_URL com modo real, também não', () => {
    expect(problemsOf({ ...REAL, ALFRED_ENV: 'local', NODE_ENV: 'development' })).toContain(
      'CONNECTORS_MODE=real não é permitido em ambiente local nem em testes (INV-013)',
    );
    expect(problemsOf({ ...REAL, SHOPIFY_API_VERSION: '2025-01' })).toEqual([
      'SHOPIFY_API_VERSION deve ser 2026-10 (versão fixada, ADR-010)',
    ]);
    expect(problemsOf({ ...REAL, SHOPIFY_FAKE_URL: 'http://fake-shopify:4010' })).toEqual([
      'SHOPIFY_FAKE_URL só vale com CONNECTORS_MODE=fake (INV-013)',
    ]);
    expect(problemsOf({ ...REAL, ALFRED_ENV: 'production', CONNECTORS_MODE: 'record' })).toContain(
      'CONNECTORS_MODE=record ainda não é suportado pelo alfred-executor',
    );
  });
});
