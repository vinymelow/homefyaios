/**
 * A credencial de pesquisa do WinningHunter (M5a, ADR-044 §4) vive SÓ no processo dos agentes (INV-001): o `alfred-api`, o
 * `alfred-scheduler` e o `alfred-executor` não a leem nem têm o campo. O falso DE REDE só vale com conectores falsos (INV-013). E,
 * enquanto a conta não está conectada (P-05), o modo real sem a chave fica `off` — a descoberta não roda, mas o boot não cai
 * (INV-011).
 */
import { describe, expect, it } from 'vitest';
import {
  ConfigError,
  loadAgentsConfig,
  loadApiConfig,
  loadSchedulerConfig,
} from '../../src/config';
import { loadExecutorConfig } from '../../src/executors/config';

const AGENTS_DB = 'postgres://agents_rw:senha-longa-o-bastante@postgres:5432/homefy';
const API_DB = 'postgres://api_rw:senha-do-banco@db:5432/homefy';
const SCHED_DB = 'postgres://scheduler_rw:senha@db:5432/homefy';
const EXEC_DB = 'postgres://executor_rw:senha@db:5432/homefy';

// Montado em tempo de execução: o varredor de segredos (INV-008) barra literal com cara de credencial, até em teste.
const whKey = (): string =>
  ['winninghunter', 'fake', 'key', 'para', 'testes', '0123456789'].join('-');

const agentsProblems = (env: Record<string, string | undefined>): readonly string[] => {
  try {
    loadAgentsConfig(env);
  } catch (error) {
    if (error instanceof ConfigError) return error.problems;
    throw error;
  }
  return [];
};

const REAL_AGENTS = {
  DATABASE_URL: AGENTS_DB,
  ALFRED_ENV: 'staging',
  NODE_ENV: 'production',
  CONNECTORS_MODE: 'real',
  ANTHROPIC_API_KEY: 'k'.repeat(30),
};

describe('INV-013 · WINNINGHUNTER_FAKE_URL só com CONNECTORS_MODE=fake', () => {
  it('local (fake): aceita o endereço do falso de rede', () => {
    const config = loadAgentsConfig({
      DATABASE_URL: AGENTS_DB,
      WINNINGHUNTER_FAKE_URL: 'http://fake-winninghunter:4040',
    });
    expect(config.winningHunter).toEqual({
      mode: 'fake',
      fakeUrl: 'http://fake-winninghunter:4040',
    });
  });

  it('sem o endereço: o falso em memória', () => {
    expect(loadAgentsConfig({ DATABASE_URL: AGENTS_DB }).winningHunter).toEqual({ mode: 'fake' });
  });

  it('modo real recusa o endereço do falso (INV-013)', () => {
    expect(
      agentsProblems({ ...REAL_AGENTS, WINNINGHUNTER_FAKE_URL: 'http://fake-winninghunter:4040' }),
    ).toContain('WINNINGHUNTER_FAKE_URL só vale com CONNECTORS_MODE=fake (INV-013)');
  });

  it('um endereço com credencial, caminho ou parâmetro é recusado', () => {
    expect(
      agentsProblems({
        DATABASE_URL: AGENTS_DB,
        WINNINGHUNTER_FAKE_URL: 'http://u:p@fake:4040/x?y=1',
      }),
    ).toContain(
      'WINNINGHUNTER_FAKE_URL deve ser http://host:porta, sem credencial, caminho ou parâmetros',
    );
  });
});

describe('a conta do WinningHunter em modo real (P-05)', () => {
  it('com a chave: modo real', () => {
    const config = loadAgentsConfig({ ...REAL_AGENTS, WINNINGHUNTER_API_KEY: whKey() });
    expect(config.winningHunter).toEqual({ mode: 'real', apiKey: whKey() });
  });

  it('sem a chave: a descoberta fica off (conta não conectada), e o boot não cai (INV-011)', () => {
    expect(loadAgentsConfig(REAL_AGENTS).winningHunter).toEqual({ mode: 'off' });
  });

  it('uma chave curta demais deixa a descoberta desligada (ADR-053: não derruba o processo)', () => {
    const config = loadAgentsConfig({ ...REAL_AGENTS, WINNINGHUNTER_API_KEY: 'curta' });
    expect(config.winningHunter).toEqual({ mode: 'off' });
    expect(config.integrations.find((i) => i.integration === 'winninghunter')).toMatchObject({
      state: 'off',
      detail: 'A chave do WinningHunter parece incompleta.',
    });
  });
});

describe('INV-001 · a chave de pesquisa vive SÓ no processo dos agentes', () => {
  it('o api, o scheduler e o executor não leem WINNINGHUNTER_API_KEY nem têm o campo', () => {
    const api = loadApiConfig({ DATABASE_URL: API_DB, WINNINGHUNTER_API_KEY: whKey() });
    const scheduler = loadSchedulerConfig({
      DATABASE_URL: SCHED_DB,
      WINNINGHUNTER_API_KEY: whKey(),
    });
    const executor = loadExecutorConfig({ DATABASE_URL: EXEC_DB, WINNINGHUNTER_API_KEY: whKey() });
    for (const config of [api, scheduler, executor] as const) {
      expect('winningHunter' in config).toBe(false);
      expect(JSON.stringify(config)).not.toContain(whKey());
    }
  });
});
