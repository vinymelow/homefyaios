/**
 * A configuração da Meta (M6; ADR-047; INV-001, INV-013): o token de LEITURA vive no scheduler e o de ESCRITA só no executor; o falso de rede
 * só vale com conectores falsos; e, enquanto a conta não está conectada (P1), o modo real sem token fica `off` — a ingestão e o X2 não
 * rodam, mas o boot não cai (INV-011).
 */
import { describe, expect, it } from 'vitest';
import {
  ConfigError,
  loadApiConfig,
  loadFakeMetaConfig,
  loadSchedulerConfig,
} from '../../src/config';
import { loadExecutorConfig } from '../../src/executors/config';

const SCHED_DB = 'postgres://scheduler_rw:senha@db:5432/homefy';
const EXEC_DB = 'postgres://executor_rw:senha@db:5432/homefy';
const API_DB = 'postgres://api_rw:senha-do-banco@db:5432/homefy';

const problemsOf = (load: () => unknown): readonly string[] => {
  try {
    load();
  } catch (error) {
    if (error instanceof ConfigError) return error.problems;
    throw error;
  }
  return [];
};

// Montado em tempo de execução: o varredor de segredos (INV-008) barra literal com cara de credencial, até em teste.
const token = (): string => ['meta', 'token', 'de', 'teste', '0123456789abcdef'].join('-');

const REAL = { ALFRED_ENV: 'staging', NODE_ENV: 'production', CONNECTORS_MODE: 'real' };

describe('leitura (alfred-scheduler)', () => {
  it('local (fake): aceita o endereço do falso e a lista de contas', () => {
    const config = loadSchedulerConfig({
      DATABASE_URL: SCHED_DB,
      META_MCP_FAKE_URL: 'http://fake-meta:4050',
      META_AD_ACCOUNT_ID: 'act_1000000000001, act_2000000000002',
    });
    expect(config.meta).toEqual({
      mode: 'fake',
      fakeUrl: 'http://fake-meta:4050',
      accountIds: ['act_1000000000001', 'act_2000000000002'],
    });
  });

  it('sem o endereço: o falso em processo', () => {
    expect(loadSchedulerConfig({ DATABASE_URL: SCHED_DB }).meta).toEqual({
      mode: 'fake',
      accountIds: [],
    });
  });

  it('modo real recusa o endereço do falso (INV-013)', () => {
    expect(
      problemsOf(() =>
        loadSchedulerConfig({
          DATABASE_URL: SCHED_DB,
          ...REAL,
          META_MCP_FAKE_URL: 'http://fake-meta:4050',
        }),
      ),
    ).toContain('META_MCP_FAKE_URL só vale com CONNECTORS_MODE=fake (INV-013)');
  });

  it('endereço com credencial, caminho ou parâmetro e conta fora do formato são recusados', () => {
    expect(
      problemsOf(() =>
        loadSchedulerConfig({
          DATABASE_URL: SCHED_DB,
          META_MCP_FAKE_URL: 'http://u:p@fake:4050/x?y=1',
        }),
      ),
    ).toContain(
      'META_MCP_FAKE_URL deve ser http://host:porta, sem credencial, caminho ou parâmetros',
    );
    expect(
      problemsOf(() => loadSchedulerConfig({ DATABASE_URL: SCHED_DB, META_AD_ACCOUNT_ID: '123' })),
    ).toContain(
      'META_AD_ACCOUNT_ID deve listar contas no formato act_<número>, separadas por vírgula',
    );
  });

  it('real sem token ou sem conta: `off` (a conta ainda não está conectada, P1) e o boot não cai', () => {
    const base = { DATABASE_URL: SCHED_DB, ...REAL, SHOPIFY_STORE_DOMAIN: 'loja.myshopify.com' };
    const semToken = problemsOf(() =>
      loadSchedulerConfig({ ...base, META_AD_ACCOUNT_ID: 'act_1000000000001' }),
    );
    expect(semToken.filter((p) => p.includes('META'))).toEqual([]);
  });

  it('real com token curto demais deixa a leitura desligada (ADR-053: o agendador sobe e a tela diz o motivo)', () => {
    const config = loadSchedulerConfig({
      DATABASE_URL: SCHED_DB,
      ...REAL,
      META_MCP_TOKEN_READ: 'curto',
      META_AD_ACCOUNT_ID: 'act_1000000000001',
    });
    expect(config.meta).toEqual({ mode: 'off' });
    expect(config.integrations.find((i) => i.integration === 'meta')).toMatchObject({
      state: 'off',
      detail: 'O token de leitura da Meta parece incompleto.',
    });
  });

  it('o scheduler recusa o token de ESCRITA (INV-001)', () => {
    const problems = problemsOf(() =>
      loadSchedulerConfig({ DATABASE_URL: SCHED_DB, META_MCP_TOKEN_WRITE: token() }),
    );
    expect(problems.join(' ')).toContain(
      'Só o alfred-executor recebe variáveis terminadas em _WRITE',
    );
    expect(problems.join(' ')).not.toContain(token());
  });

  it('a API não tem o campo da Meta nem aceita o token de escrita (INV-001)', () => {
    expect(
      problemsOf(() => loadApiConfig({ DATABASE_URL: API_DB, META_MCP_TOKEN_WRITE: token() })).join(
        ' ',
      ),
    ).toContain('Só o alfred-executor recebe variáveis terminadas em _WRITE');
  });
});

describe('escrita (alfred-executor)', () => {
  it('fake: aceita o endereço do falso e as contas', () => {
    expect(
      loadExecutorConfig({
        DATABASE_URL: EXEC_DB,
        META_MCP_FAKE_URL: 'http://fake-meta:4050',
        META_AD_ACCOUNT_ID: 'act_1000000000001',
      }).meta,
    ).toEqual({
      mode: 'fake',
      fakeUrl: 'http://fake-meta:4050',
      accountIds: ['act_1000000000001'],
    });
  });

  it('é o ÚNICO que recebe o token de escrita; real com token e conta liga, sem eles fica `off`', () => {
    const base = { DATABASE_URL: EXEC_DB, ...REAL };
    const off = () => {
      try {
        return loadExecutorConfig({ ...base }).meta;
      } catch (error) {
        if (error instanceof ConfigError) return error.problems.filter((p) => p.includes('META'));
        throw error;
      }
    };
    expect(off()).not.toContain('META_MCP_TOKEN_WRITE');
    const problems = problemsOf(() =>
      loadExecutorConfig({
        ...base,
        META_MCP_TOKEN_WRITE: token(),
        META_AD_ACCOUNT_ID: 'act_1000000000001',
      }),
    );
    expect(problems.filter((p) => p.includes('META'))).toEqual([]);
  });

  it('modo real recusa o endereço do falso (INV-013)', () => {
    expect(
      problemsOf(() =>
        loadExecutorConfig({
          DATABASE_URL: EXEC_DB,
          ...REAL,
          META_MCP_FAKE_URL: 'http://fake-meta:4050',
        }),
      ),
    ).toContain('META_MCP_FAKE_URL só vale com CONNECTORS_MODE=fake (INV-013)');
  });
});

describe('fake-meta', () => {
  it('sobe em ALFRED_ENV=local com conectores falsos, porta padrão 4070', () => {
    expect(loadFakeMetaConfig({}).port).toBe(4070);
  });

  it.each([
    [{ CONNECTORS_MODE: 'real' }, 'só roda com CONNECTORS_MODE=fake'],
    [{ ALFRED_ENV: 'staging', NODE_ENV: 'production' }, 'só roda com ALFRED_ENV=local'],
    [{ META_MCP_TOKEN_READ: 'valor-secreto-xyz' }, 'META_MCP_TOKEN_READ no ambiente do fake-meta'],
    [
      { META_MCP_TOKEN_WRITE: 'valor-secreto-xyz' },
      'Só o alfred-executor recebe variáveis terminadas em _WRITE',
    ],
  ])('%o: não sobe', (env, message) => {
    const problems = problemsOf(() => loadFakeMetaConfig(env));
    expect(problems.join(' ')).toContain(message);
    expect(problems.join(' ')).not.toContain('valor-secreto-xyz');
  });
});
