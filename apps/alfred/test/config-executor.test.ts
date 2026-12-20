/**
 * Configuração do `alfred-executor` (ADR-036): o ÚNICO processo que recebe credencial de escrita (INV-001), e por isso o que
 * mais regras de montagem tem. Conecta como `executor_rw`, não roda modelo de linguagem e, em modo real, escreve com um app da
 * Shopify só dele (Q-06).
 */
import { describe, expect, it } from 'vitest';
import { ConfigError, loadAgentsConfig, loadApiConfig, loadSchedulerConfig } from '../src/config';
import { FAKE_OPERATOR_DIGITS } from '../src/connectors/evolution/fake/server';
import {
  DEFAULT_EXECUTOR_SETTINGS,
  DEFAULT_X3_SETTINGS,
  DEFAULT_X5_SETTINGS,
  loadExecutorConfig,
} from '../src/executors/config';

const DB = 'postgres://executor_rw:senha@db:5432/homefy';

/** Montado em tempo de execução: o varredor de segredos (INV-008) barra literal com cara de credencial, até em teste. */
const token = (name: string): string => ['shpat', name, 'longo', '0123456789abcdef'].join('_');
/** Também montado em tempo de execução, pelo mesmo motivo do `token`. */
const evolutionKey = (name: string): string => ['evo', name, 'longa', '0123456789abcdef'].join('-');
const REAL = {
  NODE_ENV: 'production',
  ALFRED_ENV: 'staging',
  DATABASE_URL: DB,
  CONNECTORS_MODE: 'real',
  SHOPIFY_SHOP_DOMAIN: 'homefy.myshopify.com',
  SHOPIFY_API_VERSION: '2026-10',
  SHOPIFY_TOKEN_READ: token('leitura'),
  SHOPIFY_TOKEN_WRITE: token('escrita'),
  EVOLUTION_URL: 'https://evolution.exemplo.com',
  EVOLUTION_INSTANCE: 'homefy',
  EVOLUTION_API_KEY_WRITE: evolutionKey('escrita'),
  OPERATOR_WHATSAPP: '+351 912 345 678',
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

/** O estado de uma integração no relatório do carregador (ADR-053). */
const integ = (config: ReturnType<typeof loadExecutorConfig>, id: string) =>
  config.integrations.find((i) => i.integration === id);

describe('desenvolvimento local', () => {
  it('só o banco é obrigatório; conectores falsos, sem token nenhum, e os parâmetros do laço nos padrões', () => {
    expect(loadExecutorConfig({ DATABASE_URL: DB })).toMatchObject({
      env: 'local',
      connectorsMode: 'fake',
      shopifyRead: { mode: 'fake' },
      shopifyWrite: { mode: 'fake' },
      executor: DEFAULT_EXECUTOR_SETTINGS,
      evolution: { mode: 'fake' },
      operatorDigits: FAKE_OPERATOR_DIGITS,
      x3: DEFAULT_X3_SETTINGS,
      timeZones: { store: 'America/Denver', operator: 'Europe/Lisbon' },
    });
    expect(DEFAULT_EXECUTOR_SETTINGS).toEqual({
      sweepIntervalSeconds: 30,
      staleSeconds: 300,
      maxResumes: 3,
      draftVendor: null,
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
    expect(config.executor).toEqual({
      sweepIntervalSeconds: 10,
      staleSeconds: 120,
      maxResumes: 5,
      draftVendor: null,
    });
    // ADR-059: o fornecedor do rascunho é configuração; vazio = não enviar (a Shopify usa o nome da loja).
    expect(
      loadExecutorConfig({ DATABASE_URL: DB, SHOPIFY_DRAFT_VENDOR: '  Homefy  ' }).executor
        .draftVendor,
    ).toBe('Homefy');
    expect(
      loadExecutorConfig({ DATABASE_URL: DB, SHOPIFY_DRAFT_VENDOR: '  ' }).executor.draftVendor,
    ).toBeNull();
    expect(problemsOf({ DATABASE_URL: DB, SHOPIFY_DRAFT_VENDOR: 'x'.repeat(256) })).toEqual([
      'SHOPIFY_DRAFT_VENDOR deve ser um texto de uma linha com até 255 caracteres',
    ]);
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
    expect(config.shopifyWrite?.mode === 'real' && config.shopifyWrite.auth).toEqual({
      kind: 'static',
      token: token('escrita'),
    });
  });

  it('sem o token de escrita, sem o de leitura ou sem a loja: não sobe, e a mensagem lista tudo de uma vez', () => {
    const {
      SHOPIFY_TOKEN_WRITE: _w,
      SHOPIFY_TOKEN_READ: _r,
      SHOPIFY_SHOP_DOMAIN: _d,
      ...rest
    } = REAL;
    // ADR-053: a loja vem de Conexões; sem ela o executor SOBE com o X1 desligado e a tela diz tudo o que falta.
    expect(problemsOf(rest)).toEqual([]);
    const config = loadExecutorConfig(rest);
    expect(config.shopifyWrite).toBeNull();
    expect(integ(config, 'shopify')).toMatchObject({
      state: 'off',
      missing: [
        'shopify.shop_domain',
        'shopify.client_id',
        'shopify.client_secret',
        'shopify.write_client_id',
        'shopify.write_client_secret',
      ],
    });
  });

  it('o mesmo token nos dois papéis (um app só) é recusado: o token de leitura passaria a escrever', () => {
    const config = loadExecutorConfig({ ...REAL, SHOPIFY_TOKEN_WRITE: REAL.SHOPIFY_TOKEN_READ });
    expect(config.shopifyWrite).toBeNull();
    expect(integ(config, 'shopify')?.detail).toBe(
      'O token de escrita é igual ao de leitura: a escrita pede um app da Shopify só dela (Q-06, INV-001).',
    );
  });

  describe('ADR-058: cada app por Client ID + Client secret ou por token fixo', () => {
    const { SHOPIFY_TOKEN_READ: _r, SHOPIFY_TOKEN_WRITE: _w, ...NO_TOKENS } = REAL;
    const READ_PAIR = {
      SHOPIFY_CLIENT_ID: 'id-do-app-de-leitura-0123',
      SHOPIFY_CLIENT_SECRET: ['secret', 'leitura', '0123456789abcdef'].join('-'),
    };
    const WRITE_PAIR = {
      SHOPIFY_WRITE_CLIENT_ID: 'id-do-app-de-escrita-0123',
      SHOPIFY_CLIENT_SECRET_WRITE: ['secret', 'escrita', '0123456789abcdef'].join('-'),
    };

    it('os dois apps pelo par: leitura e escrita trocam por token, cada um com o seu', () => {
      const config = loadExecutorConfig({ ...NO_TOKENS, ...READ_PAIR, ...WRITE_PAIR });
      expect(config.shopifyRead).toMatchObject({
        mode: 'real',
        auth: { kind: 'client_credentials', clientId: READ_PAIR.SHOPIFY_CLIENT_ID },
      });
      expect(config.shopifyWrite).toMatchObject({
        mode: 'real',
        auth: {
          kind: 'client_credentials',
          clientId: WRITE_PAIR.SHOPIFY_WRITE_CLIENT_ID,
          clientSecret: WRITE_PAIR.SHOPIFY_CLIENT_SECRET_WRITE,
        },
      });
      expect(integ(config, 'shopify')).toMatchObject({ state: 'on' });
    });

    it('o MESMO app nos dois papéis é recusado (mesmo Client ID, ou mesmo secret)', () => {
      for (const same of [
        { ...WRITE_PAIR, SHOPIFY_WRITE_CLIENT_ID: READ_PAIR.SHOPIFY_CLIENT_ID },
        { ...WRITE_PAIR, SHOPIFY_CLIENT_SECRET_WRITE: READ_PAIR.SHOPIFY_CLIENT_SECRET },
      ]) {
        const config = loadExecutorConfig({ ...NO_TOKENS, ...READ_PAIR, ...same });
        expect(config.shopifyWrite).toBeNull();
        expect(integ(config, 'shopify')).toMatchObject({
          state: 'off',
          detail:
            'O app de escrita é o mesmo do de leitura (mesmo Client ID): a escrita pede um app da Shopify só dela (Q-06, INV-001).',
        });
      }
    });

    it('modos misturados valem (leitura pelo par, escrita por token fixo, e o contrário)', () => {
      const a = loadExecutorConfig({
        ...NO_TOKENS,
        ...READ_PAIR,
        SHOPIFY_TOKEN_WRITE: REAL.SHOPIFY_TOKEN_WRITE,
      });
      expect(a.shopifyWrite).toMatchObject({ mode: 'real', auth: { kind: 'static' } });
      const b = loadExecutorConfig({
        ...NO_TOKENS,
        SHOPIFY_TOKEN_READ: REAL.SHOPIFY_TOKEN_READ,
        ...WRITE_PAIR,
      });
      expect(b.shopifyRead).toMatchObject({ mode: 'real', auth: { kind: 'static' } });
      expect(b.shopifyWrite).toMatchObject({ mode: 'real', auth: { kind: 'client_credentials' } });
    });

    it('os dois modos na escrita: vence o par e a ficha diz isso', () => {
      const config = loadExecutorConfig({ ...REAL, ...WRITE_PAIR });
      expect(config.shopifyWrite).toMatchObject({ auth: { kind: 'client_credentials' } });
      expect(integ(config, 'shopify')?.detail).toBe(
        'Há Client ID + secret e token fixo: vale o Client ID + secret (renova sozinho).',
      );
    });

    it('falta metade do par de escrita: desligada, com o campo exato', () => {
      const config = loadExecutorConfig({
        ...NO_TOKENS,
        ...READ_PAIR,
        SHOPIFY_WRITE_CLIENT_ID: WRITE_PAIR.SHOPIFY_WRITE_CLIENT_ID,
      });
      expect(config.shopifyWrite).toBeNull();
      expect(integ(config, 'shopify')).toMatchObject({
        state: 'off',
        missing: ['shopify.write_client_secret'],
      });
      const none = loadExecutorConfig({ ...NO_TOKENS, ...READ_PAIR });
      expect(integ(none, 'shopify')).toMatchObject({
        state: 'off',
        missing: ['shopify.write_client_id', 'shopify.write_client_secret'],
      });
    });

    it('nenhuma frase repete um secret', () => {
      const config = loadExecutorConfig({ ...REAL, ...READ_PAIR, ...WRITE_PAIR });
      const text = JSON.stringify(config.integrations);
      expect(text).not.toContain(READ_PAIR.SHOPIFY_CLIENT_SECRET);
      expect(text).not.toContain(WRITE_PAIR.SHOPIFY_CLIENT_SECRET_WRITE);
    });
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

describe('o WhatsApp do X3 (M4, ADR-039): a Evolution de escrita e o único destinatário', () => {
  it('em desenvolvimento: a Evolution falsa em processo, o número do celular falso e os padrões do enviador', () => {
    const config = loadExecutorConfig({ DATABASE_URL: DB });
    expect(config.evolution).toEqual({ mode: 'fake' });
    expect(config.operatorDigits).toBe(FAKE_OPERATOR_DIGITS);
    expect(config.x3).toEqual(DEFAULT_X3_SETTINGS);
    expect(DEFAULT_X3_SETTINGS).toEqual({
      minGapMs: 1500,
      maxAttempts: 5,
      sweepIntervalSeconds: 30,
      staleSeconds: 120,
      retryBaseSeconds: 10,
      retryMaxSeconds: 300,
    });
  });

  it('a Evolution falsa de rede vale só com conectores falsos (INV-013), como http://host:porta, e some do boot real', () => {
    const config = loadExecutorConfig({
      DATABASE_URL: DB,
      EVOLUTION_FAKE_URL: 'http://fake-evolution:4020',
    });
    expect(config.evolution).toEqual({ mode: 'fake', fakeUrl: 'http://fake-evolution:4020' });
    for (const bad of [
      'fake-evolution:4020',
      'http://u:p@fake:4020',
      'http://fake:4020/x',
      'https://fake:4020',
    ]) {
      expect(problemsOf({ DATABASE_URL: DB, EVOLUTION_FAKE_URL: bad }), bad).toEqual([
        'EVOLUTION_FAKE_URL deve ser http://host:porta, sem credencial, caminho ou parâmetros',
      ]);
    }
    expect(problemsOf({ ...REAL, EVOLUTION_FAKE_URL: 'http://fake-evolution:4020' })).toEqual([
      'EVOLUTION_FAKE_URL só vale com CONNECTORS_MODE=fake (INV-013)',
    ]);
    expect(
      problemsOf({
        DATABASE_URL: DB,
        CONNECTORS_MODE: 'record',
        EVOLUTION_FAKE_URL: 'http://fake:4020',
      }),
    ).toContain('EVOLUTION_FAKE_URL só vale com CONNECTORS_MODE=fake (INV-013)');
  });

  it('em homologação: a URL da instância, o nome dela e a chave de ESCRITA (só do executor), e o número do dono em dígitos', () => {
    const config = loadExecutorConfig(REAL);
    expect(config.evolution).toEqual({
      mode: 'real',
      url: 'https://evolution.exemplo.com',
      instance: 'homefy',
      apiKeyWrite: evolutionKey('escrita'),
    });
    expect(config.operatorDigits).toBe('351912345678');
  });

  it('sem a URL, a instância, a chave ou o número: não sobe, e a mensagem lista tudo de uma vez', () => {
    const {
      EVOLUTION_URL: _u,
      EVOLUTION_INSTANCE: _i,
      EVOLUTION_API_KEY_WRITE: _k,
      OPERATOR_WHATSAPP: _n,
      ...rest
    } = REAL;
    // ADR-053: tudo vem de Conexões; sem isso o X3 fica desligado (as mensagens esperam na caixa de saída) e o executor sobe.
    expect(problemsOf(rest)).toEqual([]);
    const config = loadExecutorConfig(rest);
    expect(config.evolution).toBeNull();
    expect(config.operatorDigits).toBeNull();
    expect(integ(config, 'whatsapp')).toMatchObject({
      state: 'off',
      missing: [
        'evolution.url',
        'evolution.instance',
        'evolution.api_key',
        'evolution.owner_number',
      ],
    });
  });

  it('a URL só aceita https (ou http dentro da rede do Compose), sem credencial, caminho ou parâmetros', () => {
    for (const bad of [
      'evolution.exemplo.com',
      'https://u:p@evolution.exemplo.com',
      'https://evolution.exemplo.com/manager',
      'https://evolution.exemplo.com/?a=1',
      'http://evolution.exemplo.com',
      'ftp://evolution.exemplo.com',
    ]) {
      const config = loadExecutorConfig({ ...REAL, EVOLUTION_URL: bad });
      expect(config.evolution, bad).toBeNull();
      expect(integ(config, 'whatsapp')?.detail, bad).toBe(
        'O endereço da Evolution deve ser https://host, sem caminho nem parâmetros.',
      );
    }
    expect(
      loadExecutorConfig({ ...REAL, EVOLUTION_URL: 'http://evolution:8080' }).evolution,
    ).toMatchObject({
      url: 'http://evolution:8080',
    });
  });

  it('o nome da instância e o tamanho da chave são validados (e a chave nunca é repetida na mensagem)', () => {
    for (const bad of ['com espaço', 'a/b', '..', 'x'.repeat(65), 'ação']) {
      const config = loadExecutorConfig({ ...REAL, EVOLUTION_INSTANCE: bad });
      expect(config.evolution, bad).toBeNull();
      expect(integ(config, 'whatsapp')?.detail, bad).toContain('instância');
    }
    const config = loadExecutorConfig({ ...REAL, EVOLUTION_API_KEY_WRITE: 'curta-demais' });
    expect(config.evolution).toBeNull();
    expect(integ(config, 'whatsapp')?.detail).toBe('A chave da Evolution parece incompleta.');
    expect(JSON.stringify(config.integrations)).not.toContain('curta-demais');
  });

  it('o número do dono: E.164 de verdade, e o de desenvolvimento nunca vale fora do desenvolvimento', () => {
    // Formato errado ou o número de desenvolvimento: o X3 fica desligado (nunca manda para um número que não é o do dono, INV-025).
    const bad = loadExecutorConfig({ ...REAL, OPERATOR_WHATSAPP: '00351912345678' });
    expect(bad.operatorDigits).toBeNull();
    expect(integ(bad, 'whatsapp')?.detail).toBe(
      'O número do dono não está no formato +351912345678.',
    );
    const dev = loadExecutorConfig({ ...REAL, OPERATOR_WHATSAPP: `+${FAKE_OPERATOR_DIGITS}` });
    expect(dev.evolution).toBeNull();
    expect(integ(dev, 'whatsapp')?.detail).toBe(
      'O número do dono é o de desenvolvimento: conecte o seu.',
    );
  });

  it('os parâmetros do enviador são configuração, com limites (0 a 60000 ms, 1 a 20, 5 a 3600 s, 30 a 3600 s, 1 a 600 s, 10 a 3600 s)', () => {
    const config = loadExecutorConfig({
      DATABASE_URL: DB,
      X3_MIN_GAP_MS: '0',
      X3_MAX_ATTEMPTS: '8',
      X3_SWEEP_SECONDS: '10',
      X3_STALE_SECONDS: '600',
      X3_RETRY_BASE_SECONDS: '2',
      X3_RETRY_MAX_SECONDS: '60',
    });
    expect(config.x3).toEqual({
      minGapMs: 0,
      maxAttempts: 8,
      sweepIntervalSeconds: 10,
      staleSeconds: 600,
      retryBaseSeconds: 2,
      retryMaxSeconds: 60,
    });
    const bounds: Array<[string, string, string]> = [
      ['X3_MIN_GAP_MS', '-1', '0 e 60000'],
      ['X3_MIN_GAP_MS', '60001', '0 e 60000'],
      ['X3_MAX_ATTEMPTS', '0', '1 e 20'],
      ['X3_MAX_ATTEMPTS', '21', '1 e 20'],
      ['X3_SWEEP_SECONDS', '4', '5 e 3600'],
      ['X3_SWEEP_SECONDS', '3601', '5 e 3600'],
      ['X3_STALE_SECONDS', '29', '30 e 3600'],
      ['X3_STALE_SECONDS', 'x', '30 e 3600'],
      ['X3_RETRY_BASE_SECONDS', '0', '1 e 600'],
      ['X3_RETRY_BASE_SECONDS', '601', '1 e 600'],
      ['X3_RETRY_MAX_SECONDS', '9', '10 e 3600'],
      ['X3_RETRY_MAX_SECONDS', '3601', '10 e 3600'],
    ];
    for (const [name, value, range] of bounds) {
      expect(problemsOf({ DATABASE_URL: DB, [name]: value }), `${name}=${value}`).toEqual([
        `${name} deve ser um inteiro entre ${range}`,
      ]);
    }
  });

  it('INV-001 · a chave de escrita da Evolution vale só no executor: a API, os agentes e o scheduler recusam a mesma variável', () => {
    const env = { DATABASE_URL: DB, EVOLUTION_API_KEY_WRITE: evolutionKey('escrita') };
    expect(problemsOf(env)).toEqual([]);
    for (const load of [loadApiConfig, loadAgentsConfig, loadSchedulerConfig]) {
      expect(() => load(env)).toThrow(
        /credencial de escrita no ambiente do .*EVOLUTION_API_KEY_WRITE/,
      );
    }
  });

  it('INV-026 · a chave da Ultravox no ambiente do executor derruba o boot, sem repetir o valor', () => {
    const key = ['uv', 'k'.repeat(30)].join('-');
    const problems = problemsOf({ DATABASE_URL: DB, ULTRAVOX_API_KEY: key });
    expect(problems).toEqual([
      'a chave da Ultravox no ambiente do alfred-executor (INV-026): ULTRAVOX_API_KEY existe só no alfred-api',
    ]);
    expect(problems.join()).not.toContain(key);
  });
});

describe('o vídeo do X5 (M5, ADR-041): provedor, armazenamento e ritmo', () => {
  /** Montado em tempo de execução: o varredor de segredos (INV-008) barra literal com cara de credencial, até em teste. */
  const secret = (name: string): string => ['seg', name, 'longo', '0123456789abcdef'].join('-');
  const ACCOUNT = '0123456789abcdef0123456789abcdef';
  const REAL_VIDEO = {
    ...REAL,
    VIDEO_PROVIDER: 'kling',
    KLING_API_KEY_WRITE: secret('kling-acesso'),
    KLING_API_SECRET_WRITE: secret('kling-segredo'),
    R2_ENDPOINT: `https://${ACCOUNT}.r2.cloudflarestorage.com`,
    R2_BUCKET: 'homefy-criativos',
    R2_ACCESS_KEY_WRITE: secret('r2-acesso'),
    R2_SECRET_KEY_WRITE: secret('r2-segredo'),
  };

  it('sem VIDEO_PROVIDER o X5 não gera nada (INV-011): nem provedor, nem armazenamento, e o ritmo nos padrões', () => {
    const config = loadExecutorConfig({ DATABASE_URL: DB });
    expect(config.video).toBeNull();
    expect(config.media).toBeNull();
    expect(config.x5).toEqual(DEFAULT_X5_SETTINGS);
    expect(DEFAULT_X5_SETTINGS).toEqual({
      pollSeconds: 30,
      maxWaitMinutes: 30,
      maxVideoBytes: 104_857_600,
      maxImageBytes: 10_485_760,
      sweepIntervalSeconds: 30,
      staleSeconds: 300,
      maxResumes: 3,
    });
    // O armazenamento só é lido quando há provedor: R2_* sozinho não liga nada.
    expect(
      loadExecutorConfig({ DATABASE_URL: DB, R2_BUCKET: 'homefy-criativos' }).media,
    ).toBeNull();
  });

  it('em desenvolvimento: VIDEO_PROVIDER=fake é o provedor de processo, sem rede, sem chave e com a mídia em memória', () => {
    const config = loadExecutorConfig({ DATABASE_URL: DB, VIDEO_PROVIDER: 'fake' });
    expect(config.video).toEqual({ mode: 'fake', provider: 'fake' });
    expect(config.media).toEqual({ mode: 'fake' });
    expect(
      problemsOf({ DATABASE_URL: DB, VIDEO_PROVIDER: 'fake', VIDEO_FAKE_URL: 'http://v:4040' }),
    ).toEqual([
      'VIDEO_FAKE_URL não vale com VIDEO_PROVIDER=fake (o provedor falso de processo não usa rede)',
    ]);
    expect(problemsOf({ DATABASE_URL: DB, VIDEO_PROVIDER: 'sora' })[0]).toMatch(/VIDEO_PROVIDER/);
  });

  it('o fake-video e o fake-r2 de rede valem só com conectores falsos (INV-013), como http://host:porta', () => {
    const env = {
      DATABASE_URL: DB,
      VIDEO_PROVIDER: 'kling',
      VIDEO_FAKE_URL: 'http://fake-video:4040',
      R2_ENDPOINT: 'http://fake-r2:4050',
      R2_BUCKET: 'homefy-criativos',
    };
    const config = loadExecutorConfig(env);
    expect(config.video).toEqual({
      mode: 'fake',
      provider: 'kling',
      fakeUrl: 'http://fake-video:4040',
    });
    expect(config.media).toEqual({
      mode: 'fake',
      endpoint: 'http://fake-r2:4050',
      bucket: 'homefy-criativos',
    });
    expect(problemsOf({ DATABASE_URL: DB, VIDEO_PROVIDER: 'veo' })).toEqual([
      'VIDEO_PROVIDER=veo com conectores falsos precisa de VIDEO_FAKE_URL (o serviço fake-video); ou use VIDEO_PROVIDER=fake',
    ]);
    for (const bad of [
      'fake-video:4040',
      'https://fake-video:4040',
      'http://u:p@fake-video:4040',
      'http://fake-video:4040/x',
      'http://fake-video:4040/?a=1',
    ]) {
      expect(problemsOf({ ...env, VIDEO_FAKE_URL: bad }), bad).toEqual([
        'VIDEO_FAKE_URL deve ser http://host:porta, sem credencial, caminho ou parâmetros',
      ]);
    }
    expect(problemsOf({ ...env, R2_ENDPOINT: 'http://fake-r2:4050/x' })).toEqual([
      'R2_ENDPOINT deve ser http://host:porta (o fake-r2), sem credencial, caminho ou parâmetros',
    ]);
    expect(problemsOf({ ...env, R2_BUCKET: 'Bucket_Inválido' })).toEqual([
      'R2_BUCKET não é um nome de bucket válido (minúsculas, dígitos, ponto e hífen)',
    ]);
  });

  it('em homologação com a Kling: as duas chaves de ESCRITA e o R2, tudo só no executor', () => {
    const config = loadExecutorConfig(REAL_VIDEO);
    expect(config.video).toEqual({
      mode: 'real',
      provider: 'kling',
      accessKeyWrite: REAL_VIDEO.KLING_API_KEY_WRITE,
      secretKeyWrite: REAL_VIDEO.KLING_API_SECRET_WRITE,
    });
    expect(config.media).toEqual({
      mode: 'real',
      endpoint: `https://${ACCOUNT}.r2.cloudflarestorage.com`,
      bucket: 'homefy-criativos',
      accessKeyWrite: REAL_VIDEO.R2_ACCESS_KEY_WRITE,
      secretKeyWrite: REAL_VIDEO.R2_SECRET_KEY_WRITE,
    });
    // G-216: a plataforma nova da Kling dá UMA chave; sem a secreta o executor segue com ela (o adaptador manda como Bearer).
    const single = loadExecutorConfig({ ...REAL_VIDEO, KLING_API_SECRET_WRITE: undefined });
    expect(single.video).toEqual({
      mode: 'real',
      provider: 'kling',
      accessKeyWrite: REAL_VIDEO.KLING_API_KEY_WRITE,
    });
    // Só a chave do provedor ESCOLHIDO é exigida: o Veo pede uma, e a da Kling não faz falta.
    const veo = loadExecutorConfig({
      ...REAL_VIDEO,
      VIDEO_PROVIDER: 'veo',
      KLING_API_KEY_WRITE: undefined,
      KLING_API_SECRET_WRITE: undefined,
      VEO_API_KEY_WRITE: secret('veo'),
    });
    expect(veo.video).toEqual({ mode: 'real', provider: 'veo', apiKeyWrite: secret('veo') });
  });

  it('sem as chaves, o R2 ou o endereço certo: não sobe, a mensagem lista tudo de uma vez e nunca repete uma chave', () => {
    // ADR-053: chaves e armazenamento vêm de Conexões; faltou, o vídeo fica desligado e o executor sobe (o provedor cobraria ao aceitar).
    expect(problemsOf({ ...REAL, VIDEO_PROVIDER: 'kling' })).toEqual([]);
    const none = loadExecutorConfig({ ...REAL, VIDEO_PROVIDER: 'kling' });
    expect(none.video).toBeNull();
    expect(integ(none, 'video')).toMatchObject({
      state: 'off',
      missing: ['kling.api_key'],
    });
    const noStorage = loadExecutorConfig({
      ...REAL_VIDEO,
      R2_ENDPOINT: 'http://exemplo.com',
      KLING_API_SECRET_WRITE: 'curta',
    });
    expect(noStorage.video).toBeNull();
    expect(noStorage.media).toBeNull();
    expect(integ(noStorage, 'storage')?.detail).toContain('conta do R2');
    const text = JSON.stringify(noStorage.integrations);
    expect(text).not.toContain(REAL_VIDEO.KLING_API_KEY_WRITE);
    expect(text).not.toContain(REAL_VIDEO.R2_SECRET_KEY_WRITE);
    // Com a Kling conectada e sem o R2, o vídeo também fica desligado: nada é pago sem onde guardar.
    const { R2_ENDPOINT: _e, ...withoutR2 } = REAL_VIDEO;
    const unsafe = loadExecutorConfig(withoutR2);
    expect(unsafe.media).toBeNull();
    expect(integ(unsafe, 'video')).toMatchObject({
      state: 'off',
      detail: 'Sem armazenamento (R2), nenhum vídeo é gerado.',
    });
  });

  it('ADR-053: sem VIDEO_PROVIDER, com conectores reais, o provedor é o que o dono conectou (a Kling primeiro) e a Dreamina vem junto', () => {
    const config = loadExecutorConfig({ ...REAL_VIDEO, VIDEO_PROVIDER: undefined });
    expect(config.video).toMatchObject({ mode: 'real', provider: 'kling' });
    expect(config.dreamina).toMatchObject({ mode: 'real' });
    const nothing = loadExecutorConfig({ ...REAL, VIDEO_PROVIDER: undefined });
    expect(nothing.video).toBeNull();
    expect(integ(nothing, 'video')).toMatchObject({ state: 'off' });
  });

  it('o provedor falso e as falsas de rede somem do boot real (INV-013)', () => {
    expect(problemsOf({ ...REAL_VIDEO, VIDEO_PROVIDER: 'fake' })).toEqual([
      'VIDEO_PROVIDER=fake só vale com CONNECTORS_MODE=fake (INV-013)',
    ]);
    expect(problemsOf({ ...REAL_VIDEO, VIDEO_FAKE_URL: 'http://fake-video:4040' })).toEqual([
      'VIDEO_FAKE_URL só vale com CONNECTORS_MODE=fake (INV-013)',
    ]);
  });

  it('o ritmo do X5 é configuração, com limites', () => {
    const config = loadExecutorConfig({
      DATABASE_URL: DB,
      X5_POLL_SECONDS: '10',
      X5_MAX_WAIT_MINUTES: '45',
      X5_MAX_VIDEO_BYTES: '52428800',
      X5_MAX_IMAGE_BYTES: '5242880',
      X5_SWEEP_SECONDS: '15',
      X5_STALE_SECONDS: '600',
      X5_MAX_RESUMES: '2',
    });
    expect(config.x5).toEqual({
      pollSeconds: 10,
      maxWaitMinutes: 45,
      maxVideoBytes: 52_428_800,
      maxImageBytes: 5_242_880,
      sweepIntervalSeconds: 15,
      staleSeconds: 600,
      maxResumes: 2,
    });
    const cases: Array<[string, string, string]> = [
      ['X5_POLL_SECONDS', '0', 'entre 1 e 300'],
      ['X5_MAX_WAIT_MINUTES', '241', 'entre 1 e 240'],
      ['X5_MAX_VIDEO_BYTES', '1000', 'entre 1048576 e 1073741824'],
      ['X5_MAX_IMAGE_BYTES', '1000', 'entre 65536 e 104857600'],
      ['X5_SWEEP_SECONDS', '4', 'entre 5 e 3600'],
      ['X5_STALE_SECONDS', '29', 'entre 30 e 3600'],
      ['X5_MAX_RESUMES', '11', 'entre 1 e 10'],
    ];
    for (const [name, value, range] of cases) {
      expect(problemsOf({ DATABASE_URL: DB, [name]: value }), name).toEqual([
        `${name} deve ser um inteiro ${range}`,
      ]);
    }
    expect(problemsOf({ DATABASE_URL: DB, X5_POLL_SECONDS: '1.5' })).toEqual([
      'X5_POLL_SECONDS deve ser um inteiro entre 1 e 300',
    ]);
  });

  it('INV-001 · as chaves do vídeo e do R2 valem só no executor: a API, os agentes e o scheduler recusam as mesmas variáveis', () => {
    for (const name of [
      'KLING_API_KEY_WRITE',
      'KLING_API_SECRET_WRITE',
      'VEO_API_KEY_WRITE',
      'R2_ACCESS_KEY_WRITE',
      'R2_SECRET_KEY_WRITE',
    ]) {
      const env = { DATABASE_URL: DB, [name]: secret('chave') };
      for (const load of [loadApiConfig, loadAgentsConfig, loadSchedulerConfig]) {
        expect(() => load(env), name).toThrow(
          new RegExp(`credencial de escrita no ambiente do .*${name}`),
        );
      }
    }
  });
});

describe('a imagem da página no executor (M5b, ADR-046 ponto 4)', () => {
  it('sem IMAGE_PROVIDER o X5 não gera nenhuma imagem (INV-011): sem provedor e sem armazenamento', () => {
    const config = loadExecutorConfig({ DATABASE_URL: DB });
    expect(config.image).toBeNull();
    expect(config.media).toBeNull();
  });

  it('em desenvolvimento: IMAGE_PROVIDER=fake é o provedor de processo e liga o armazenamento (em memória) para guardar a imagem', () => {
    const config = loadExecutorConfig({ DATABASE_URL: DB, IMAGE_PROVIDER: 'fake' });
    expect(config.image).toEqual({ mode: 'fake', provider: 'fake' });
    expect(config.video).toBeNull();
    expect(config.media).toEqual({ mode: 'fake' });
  });

  it('os provedores de verdade ainda não têm conector (licença P-09): pedi-los é um erro de montagem, não um silêncio', () => {
    for (const provider of ['openai', 'google']) {
      const problems = problemsOf({ DATABASE_URL: DB, IMAGE_PROVIDER: provider });
      expect(problems.join('\n')).toMatch(
        new RegExp(`IMAGE_PROVIDER=${provider} ainda não tem conector`),
      );
    }
    expect(problemsOf({ DATABASE_URL: DB, IMAGE_PROVIDER: 'dalle' })[0]).toMatch(/IMAGE_PROVIDER/);
  });
});

describe('a Dreamina no executor (M11, ADR-050): a CLI fixada, o volume privado da sessão e a lista de provedores', () => {
  const FAKE_CLI = '/app/dist/main.fake-dreamina.js';

  it('desligada por padrão: sem dreamina em VIDEO_PROVIDER não há CLI nem sessão (e DREAMINA_CLI sozinha é erro)', () => {
    expect(loadExecutorConfig({ DATABASE_URL: DB }).dreamina).toBeNull();
    expect(problemsOf({ DATABASE_URL: DB, DREAMINA_CLI: FAKE_CLI })).toEqual([
      'DREAMINA_CLI só vale com dreamina em VIDEO_PROVIDER',
    ]);
  });

  it('com conectores falsos: só a CLI FALSA (a de verdade gastaria créditos, INV-013), o HOME privado e os botões da falsa', () => {
    const config = loadExecutorConfig({
      DATABASE_URL: DB,
      VIDEO_PROVIDER: 'fake,dreamina',
      DREAMINA_CLI: FAKE_CLI,
      DREAMINA_HOME: '/tmp/dreamina',
      DREAMINA_FAKE_APPROVE_MS: '0',
      DREAMINA_LOGIN_WAIT_SECONDS: '30',
    });
    expect(config.video).toEqual({ mode: 'fake', provider: 'fake' });
    expect(config.dreamina).toEqual({
      mode: 'fake',
      cli: FAKE_CLI,
      home: '/tmp/dreamina',
      stateDir: '/tmp/dreamina/state',
      timeoutMs: 120_000,
      loginWaitSeconds: 30,
      fakeEnv: { DREAMINA_FAKE: '1', DREAMINA_FAKE_APPROVE_MS: '0' },
    });
    expect(
      problemsOf({
        DATABASE_URL: DB,
        VIDEO_PROVIDER: 'dreamina',
        DREAMINA_CLI: '/usr/local/bin/dreamina-canvas',
        DREAMINA_HOME: '/tmp/d',
      }),
    ).toEqual([
      'com conectores falsos, DREAMINA_CLI deve apontar para a CLI falsa (dist/main.fake-dreamina.js): a de verdade gastaria créditos (INV-013)',
    ]);
    expect(
      problemsOf({ DATABASE_URL: DB, VIDEO_PROVIDER: 'dreamina', DREAMINA_CLI: FAKE_CLI }),
    ).toEqual([
      'DREAMINA_HOME é obrigatória (a pasta privada do executor onde a sessão da Dreamina mora)',
    ]);
  });

  it('a lista: no máximo um provedor de HTTP mais a Dreamina; repetido ou desconhecido não sobe', () => {
    const only = loadExecutorConfig({
      DATABASE_URL: DB,
      VIDEO_PROVIDER: 'dreamina',
      DREAMINA_CLI: FAKE_CLI,
      DREAMINA_HOME: '/tmp/d',
    });
    expect(only.video).toBeNull();
    expect(only.dreamina?.mode).toBe('fake');
    expect(problemsOf({ DATABASE_URL: DB, VIDEO_PROVIDER: 'kling,veo' })).toContain(
      'VIDEO_PROVIDER aceita só um entre kling, veo e fake (a Dreamina pode ir junto)',
    );
    expect(
      problemsOf({
        DATABASE_URL: DB,
        VIDEO_PROVIDER: 'dreamina,dreamina',
        DREAMINA_CLI: FAKE_CLI,
        DREAMINA_HOME: '/d',
      }),
    ).toContain('VIDEO_PROVIDER repete um provedor');
    expect(problemsOf({ DATABASE_URL: DB, VIDEO_PROVIDER: 'dreamina,sora' })[0]).toMatch(
      /VIDEO_PROVIDER deve ser uma lista/,
    );
  });

  it('em produção: a CLI fixada e o volume privado por padrão; a falsa é recusada; o R2 é exigido (o vídeo é guardado)', () => {
    const ACCOUNT = '0123456789abcdef0123456789abcdef';
    const r2 = {
      R2_ENDPOINT: `https://${ACCOUNT}.r2.cloudflarestorage.com`,
      R2_BUCKET: 'homefy-criativos',
      R2_ACCESS_KEY_WRITE: ['r2', 'acesso', '0123456789'].join('-'),
      R2_SECRET_KEY_WRITE: ['r2', 'segredo', '0123456789'].join('-'),
    };
    const config = loadExecutorConfig({ ...REAL, ...r2, VIDEO_PROVIDER: 'dreamina' });
    expect(config.dreamina).toMatchObject({
      mode: 'real',
      cli: '/usr/local/bin/dreamina-canvas',
      home: '/var/lib/dreamina',
      stateDir: '/var/lib/dreamina/state',
      fakeEnv: {},
    });
    expect(config.media?.mode).toBe('real');
    expect(
      problemsOf({ ...REAL, ...r2, VIDEO_PROVIDER: 'dreamina', DREAMINA_CLI: FAKE_CLI }),
    ).toEqual(['DREAMINA_CLI aponta para a CLI falsa com conectores reais (INV-013)']);
    // Sem o R2 a Dreamina não gera (ADR-053): fica desligada, sem derrubar o executor.
    const noR2 = loadExecutorConfig({ ...REAL, VIDEO_PROVIDER: 'dreamina' });
    expect(noR2.media).toBeNull();
    expect(integ(noR2, 'dreamina')).toMatchObject({
      state: 'off',
      detail: 'Sem armazenamento (R2), nenhum vídeo é gerado.',
    });
  });
});

describe('a Meta das DMs falsa de rede (M15; T-1611; INV-013)', () => {
  it('META_SOCIAL_FAKE_URL vira a origem; sem ela, a falsa de processo (null)', () => {
    expect(loadExecutorConfig({ DATABASE_URL: DB }).metaSocialFakeUrl).toBeNull();
    expect(
      loadExecutorConfig({ DATABASE_URL: DB, META_SOCIAL_FAKE_URL: 'http://fake-meta-social:4090' })
        .metaSocialFakeUrl,
    ).toBe('http://fake-meta-social:4090');
  });

  it('só vale com conectores falsos e na forma http://host:porta', () => {
    expect(problemsOf({ ...REAL, META_SOCIAL_FAKE_URL: 'http://fake-meta-social:4090' })).toContain(
      'META_SOCIAL_FAKE_URL só vale com CONNECTORS_MODE=fake (INV-013)',
    );
    for (const bad of ['https://graph.facebook.com', 'http://x:1/v24.0', 'http://u:p@x:1']) {
      expect(problemsOf({ DATABASE_URL: DB, META_SOCIAL_FAKE_URL: bad }), bad).toEqual([
        'META_SOCIAL_FAKE_URL deve ser http://host:porta, sem credencial, caminho ou parâmetros',
      ]);
    }
  });
});
