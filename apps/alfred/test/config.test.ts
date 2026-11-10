/**
 * Configuração do alfred-api. Protege duas regras do registro de invariantes:
 *  - INV-013: desenvolvimento e testes nunca tocam plataformas reais (`CONNECTORS_MODE` padrão é `fake`; produção
 *    exige `real` e configuração completa);
 *  - INV-017: a injeção de eventos de teste jamais existe em produção (o boot recusa).
 */
import { describe, expect, it } from 'vitest';
import {
  ConfigError,
  DEFAULT_CHANNELS,
  DEFAULT_MAX_COMMAND_AGE_SECONDS,
  DEFAULT_VOICE,
  describeConfig,
  LOCAL_EVOLUTION_WEBHOOK_SECRET,
  LOCAL_SESSION_SECRET,
  LOCAL_SHOPIFY_CLIENT_SECRET,
  loadApiConfig,
  loadFakeEvolutionConfig,
  loadMigrateConfig,
  loadSchedulerConfig,
  maskNumber,
  normalizeOperatorNumber,
  rolePasswordVariable,
} from '../src/config';
import { FAKE_OPERATOR_DIGITS } from '../src/connectors/evolution/fake/server';

const DB = 'postgres://api_rw:senha-do-banco@db:5432/homefy';
const SECRET = 'x'.repeat(48);

/** O que a API precisa para verificar os webhooks da Shopify com conectores reais. */
const SHOPIFY_REAL = {
  SHOPIFY_SHOP_DOMAIN: 'homefy.myshopify.com',
  SHOPIFY_API_VERSION: '2026-10',
  SHOPIFY_CLIENT_SECRET: `shpss_${'k'.repeat(32)}`,
};

/** O que a API precisa para receber o WhatsApp do dono fora do desenvolvimento (M4, ADR-039). */
const WHATSAPP_REAL = {
  OPERATOR_WHATSAPP: '+351 912 345 678',
  EVOLUTION_WEBHOOK_SECRET: 'w'.repeat(32),
};

/** Ambiente mínimo de produção: tudo explícito. */
const production = {
  NODE_ENV: 'production',
  ALFRED_ENV: 'production',
  DATABASE_URL: DB,
  ALFRED_PUBLIC_URL: 'https://alfred.homefyshop.online',
  JARVIS_ORIGIN: 'https://hq.example.ts.net',
  WEBAUTHN_RP_ID: 'hq.example.ts.net',
  SESSION_SECRET: SECRET,
  CONNECTORS_MODE: 'real',
  ...SHOPIFY_REAL,
  ...WHATSAPP_REAL,
};

const stagingBits = {
  ALFRED_PUBLIC_URL: 'https://alfred-staging.example.com',
  JARVIS_ORIGIN: 'https://hq-staging.example.ts.net',
  WEBAUTHN_RP_ID: 'hq-staging.example.ts.net',
  SESSION_SECRET: SECRET,
  ...SHOPIFY_REAL,
  ...WHATSAPP_REAL,
};

const problemsOf = (env: Record<string, string | undefined>): readonly string[] => {
  try {
    loadApiConfig(env);
  } catch (error) {
    if (error instanceof ConfigError) return error.problems;
    throw error;
  }
  return [];
};

describe('desenvolvimento local', () => {
  it('só o banco é obrigatório; o resto tem padrão seguro (conectores falsos, sem injeção de teste)', () => {
    const config = loadApiConfig({ DATABASE_URL: DB });

    expect(config).toMatchObject({
      env: 'local',
      host: '127.0.0.1',
      port: 3001,
      jarvisOrigin: 'http://localhost:3000',
      publicUrl: 'http://localhost:3001',
      webauthn: { rpId: 'localhost', rpName: 'Homefy HQ' },
      timeZones: { store: 'America/Denver', operator: 'Europe/Lisbon' },
      connectorsMode: 'fake',
      allowTestInjection: false,
      logLevel: 'info',
      sessionSecret: LOCAL_SESSION_SECRET,
    });
  });

  it('INV-013 · conectores reais nunca em ambiente local', () => {
    expect(problemsOf({ DATABASE_URL: DB, CONNECTORS_MODE: 'real' })).toEqual([
      'CONNECTORS_MODE=real não é permitido em ambiente local nem em testes (INV-013)',
    ]);
    expect(loadApiConfig({ DATABASE_URL: DB, CONNECTORS_MODE: 'record' }).connectorsMode).toBe(
      'record',
    );
  });

  it('INV-013 · testes (NODE_ENV=test) também não aceitam conectores reais', () => {
    expect(
      problemsOf({
        DATABASE_URL: DB,
        NODE_ENV: 'test',
        ALFRED_ENV: 'staging',
        ...stagingBits,
        CONNECTORS_MODE: 'real',
      }),
    ).toEqual(['CONNECTORS_MODE=real não é permitido em ambiente local nem em testes (INV-013)']);
  });

  it('em testes o log fica em silêncio por padrão', () => {
    expect(loadApiConfig({ DATABASE_URL: DB, NODE_ENV: 'test' }).logLevel).toBe('silent');
  });

  it('INV-017 · a injeção de eventos de teste só liga com ALLOW_TEST_INJECTION=1', () => {
    expect(loadApiConfig({ DATABASE_URL: DB }).allowTestInjection).toBe(false);
    expect(loadApiConfig({ DATABASE_URL: DB, ALLOW_TEST_INJECTION: '0' }).allowTestInjection).toBe(
      false,
    );
    expect(loadApiConfig({ DATABASE_URL: DB, ALLOW_TEST_INJECTION: '1' }).allowTestInjection).toBe(
      true,
    );
    expect(problemsOf({ DATABASE_URL: DB, ALLOW_TEST_INJECTION: 'true' })).toEqual([
      'ALLOW_TEST_INJECTION deve ser 1 ou 0',
    ]);
  });
});

describe('homologação', () => {
  it('aceita conectores reais (dev store) e a injeção de teste, mas exige tudo explícito', () => {
    const config = loadApiConfig({
      NODE_ENV: 'production',
      ALFRED_ENV: 'staging',
      DATABASE_URL: DB,
      ...stagingBits,
      CONNECTORS_MODE: 'real',
      ALLOW_TEST_INJECTION: '1',
    });
    expect(config).toMatchObject({
      env: 'staging',
      host: '0.0.0.0',
      connectorsMode: 'real',
      allowTestInjection: true,
    });
  });

  it('sem as variáveis explícitas não sobe, e a mensagem lista todas de uma vez', () => {
    const problems = problemsOf({
      NODE_ENV: 'production',
      ALFRED_ENV: 'staging',
      DATABASE_URL: DB,
    });
    expect(problems).toEqual(
      expect.arrayContaining([
        'JARVIS_ORIGIN é obrigatória em ALFRED_ENV=staging',
        'ALFRED_PUBLIC_URL é obrigatória em ALFRED_ENV=staging',
        'WEBAUTHN_RP_ID é obrigatória em ALFRED_ENV=staging',
        'SESSION_SECRET é obrigatória em ALFRED_ENV=staging',
        'SHOPIFY_CLIENT_SECRET é obrigatória em ALFRED_ENV=staging',
      ]),
    );
  });
});

describe('webhooks da Shopify na API (T-103)', () => {
  it('em desenvolvimento: segredo local e a loja falsa, sem configurar nada', () => {
    const config = loadApiConfig({ DATABASE_URL: DB });
    expect(config.shopify).toEqual({
      enabled: true,
      clientSecret: LOCAL_SHOPIFY_CLIENT_SECRET,
      shopDomain: 'homefy-fixture.myshopify.com',
    });
  });

  it('com conectores reais exige a loja, a versão FIXADA e o client secret (e nunca o de desenvolvimento)', () => {
    const staging = { NODE_ENV: 'production', ALFRED_ENV: 'staging', DATABASE_URL: DB };
    const {
      SHOPIFY_SHOP_DOMAIN: _d,
      SHOPIFY_API_VERSION: _v,
      SHOPIFY_CLIENT_SECRET: _s,
      ...bits
    } = { ...stagingBits, ...SHOPIFY_REAL };
    // ADR-053: sem a loja e o client secret (de Conexões) a API SOBE com os webhooks desligados: todo webhook é recusado.
    const off = loadApiConfig({ ...staging, ...bits, CONNECTORS_MODE: 'real' });
    expect(off.shopify).toEqual({ enabled: false, clientSecret: '', shopDomain: '' });
    expect(off.integrations.find((i) => i.integration === 'shopify_webhooks')).toMatchObject({
      state: 'off',
      missing: ['shopify.shop_domain', 'shopify.client_secret'],
    });
    // O valor provisório do instalador antigo vale como ausente.
    expect(
      loadApiConfig({
        ...staging,
        ...stagingBits,
        CONNECTORS_MODE: 'real',
        SHOPIFY_CLIENT_SECRET: 'pendente-0123456789abcdef',
      }).shopify.enabled,
    ).toBe(false);
    expect(
      problemsOf({
        ...staging,
        ...stagingBits,
        CONNECTORS_MODE: 'real',
        SHOPIFY_API_VERSION: '2025-07',
      }),
    ).toEqual(['SHOPIFY_API_VERSION deve ser 2026-10 (versão fixada, ADR-010)']);
    expect(
      loadApiConfig({
        ...staging,
        ...stagingBits,
        CONNECTORS_MODE: 'real',
        SHOPIFY_CLIENT_SECRET: LOCAL_SHOPIFY_CLIENT_SECRET,
      }).integrations.find((i) => i.integration === 'shopify_webhooks')?.detail,
    ).toContain('de desenvolvimento');
    expect(
      loadApiConfig({
        ...staging,
        ...stagingBits,
        CONNECTORS_MODE: 'real',
        SHOPIFY_CLIENT_SECRET: 'curto',
      }).integrations.find((i) => i.integration === 'shopify_webhooks')?.detail,
    ).toContain('incompleto');
    expect(
      loadApiConfig({
        ...staging,
        ...stagingBits,
        CONNECTORS_MODE: 'real',
        SHOPIFY_SHOP_DOMAIN: 'x.evil.com',
      }).integrations.find((i) => i.integration === 'shopify_webhooks')?.detail,
    ).toContain('.myshopify.com');
  });

  it('o client secret nunca aparece no resumo de partida', () => {
    const summary = JSON.stringify(describeConfig(loadApiConfig(production)));
    expect(summary).not.toContain(SHOPIFY_REAL.SHOPIFY_CLIENT_SECRET);
    expect(summary).toContain('homefy.myshopify.com');
  });
});

describe('o WhatsApp do dono na API (M4, ADR-039; INV-025)', () => {
  const staging = { NODE_ENV: 'production', ALFRED_ENV: 'staging', DATABASE_URL: DB };
  const stagingReal = { ...staging, ...stagingBits, CONNECTORS_MODE: 'real' };

  it('em desenvolvimento: o número do celular falso e o segredo local, sem configurar nada; a idade máxima é 10 minutos', () => {
    expect(loadApiConfig({ DATABASE_URL: DB }).whatsapp).toEqual({
      operatorDigits: FAKE_OPERATOR_DIGITS,
      webhookSecret: LOCAL_EVOLUTION_WEBHOOK_SECRET,
      maxCommandAgeSeconds: DEFAULT_MAX_COMMAND_AGE_SECONDS,
    });
    expect(DEFAULT_MAX_COMMAND_AGE_SECONDS).toBe(600);
  });

  it('o número aceita +, espaços, parênteses e hífens, e vira só dígitos (como a Evolution o entrega)', () => {
    for (const written of [
      '+351 912 345 678',
      '351912345678',
      '(351) 912-345-678',
      '+351.912.345.678',
    ]) {
      expect(normalizeOperatorNumber(written), written).toBe('351912345678');
    }
    expect(
      loadApiConfig({ ...stagingReal, OPERATOR_WHATSAPP: '+1 (415) 555-0132' }).whatsapp,
    ).toMatchObject({
      operatorDigits: '14155550132',
    });
  });

  it('E.164 de verdade: curto, longo, com letra, vazio ou começando em 0 (inclusive o 00 da discagem) são recusados', () => {
    for (const bad of [
      'abc',
      '+35',
      '1234567',
      '1234567890123456',
      '+351 912 345 67a',
      '00351912345678',
      '0912345678',
    ]) {
      expect(normalizeOperatorNumber(bad), bad).toBeNull();
      // ADR-053: o número vem de Conexões; um formato errado deixa as ordens desligadas (ninguém manda), sem derrubar a API.
      const config = loadApiConfig({ ...stagingReal, OPERATOR_WHATSAPP: bad });
      expect(config.whatsapp.operatorDigits, bad).toBeNull();
      expect(config.integrations.find((i) => i.integration === 'whatsapp_inbound')).toMatchObject({
        state: 'off',
        detail: 'O número do dono não está no formato +351912345678.',
      });
    }
    // variável vazia = variável ausente (nunca se cai num número por esquecimento)
    expect(normalizeOperatorNumber('')).toBeNull();
    expect(
      loadApiConfig({ ...stagingReal, OPERATOR_WHATSAPP: '   ' }).integrations.find(
        (i) => i.integration === 'whatsapp_inbound',
      ),
    ).toMatchObject({ state: 'off', missing: ['evolution.owner_number'] });
  });

  it('fora do desenvolvimento exige o número e o segredo do webhook, e a mensagem lista os dois de uma vez', () => {
    const { OPERATOR_WHATSAPP: _n, EVOLUTION_WEBHOOK_SECRET: _s, ...without } = stagingReal;
    // O segredo do webhook é de instalação (fatal sem ele); o número vem de Conexões (ADR-053: sem ele, as ordens ficam desligadas).
    expect(problemsOf(without)).toEqual([
      'EVOLUTION_WEBHOOK_SECRET é obrigatória em ALFRED_ENV=staging',
    ]);
  });

  it('o número e o segredo de desenvolvimento nunca valem em homologação nem em produção', () => {
    expect(
      loadApiConfig({ ...stagingReal, OPERATOR_WHATSAPP: `+${FAKE_OPERATOR_DIGITS}` }).whatsapp
        .operatorDigits,
    ).toBeNull();
    expect(
      problemsOf({ ...stagingReal, EVOLUTION_WEBHOOK_SECRET: LOCAL_EVOLUTION_WEBHOOK_SECRET }),
    ).toEqual(['EVOLUTION_WEBHOOK_SECRET de desenvolvimento não vale em ALFRED_ENV=staging']);
    expect(
      loadApiConfig({
        ...production,
        OPERATOR_WHATSAPP: `+${FAKE_OPERATOR_DIGITS}`,
      }).integrations.find((i) => i.integration === 'whatsapp_inbound'),
    ).toMatchObject({
      state: 'off',
      detail: 'O número do dono é o de desenvolvimento: conecte o seu.',
    });
  });

  it('o segredo do webhook precisa de ao menos 16 caracteres', () => {
    expect(problemsOf({ ...stagingReal, EVOLUTION_WEBHOOK_SECRET: 'curto' })).toEqual([
      'EVOLUTION_WEBHOOK_SECRET deve ter ao menos 16 caracteres',
    ]);
    expect(
      loadApiConfig({ ...stagingReal, EVOLUTION_WEBHOOK_SECRET: 'x'.repeat(16) }).whatsapp
        .webhookSecret,
    ).toBe('x'.repeat(16));
  });

  it('a idade máxima da ordem é configuração, de 60 a 3600 s', () => {
    expect(
      loadApiConfig({ DATABASE_URL: DB, WHATSAPP_MAX_COMMAND_AGE_SECONDS: '900' }).whatsapp
        .maxCommandAgeSeconds,
    ).toBe(900);
    for (const bad of ['59', '3601', '0', '-1', '1.5', 'dez']) {
      expect(problemsOf({ DATABASE_URL: DB, WHATSAPP_MAX_COMMAND_AGE_SECONDS: bad }), bad).toEqual([
        'WHATSAPP_MAX_COMMAND_AGE_SECONDS deve ser um inteiro entre 60 e 3600',
      ]);
    }
    expect(
      loadApiConfig({ DATABASE_URL: DB, WHATSAPP_MAX_COMMAND_AGE_SECONDS: '60' }).whatsapp
        .maxCommandAgeSeconds,
    ).toBe(60);
    expect(
      loadApiConfig({ DATABASE_URL: DB, WHATSAPP_MAX_COMMAND_AGE_SECONDS: '3600' }).whatsapp
        .maxCommandAgeSeconds,
    ).toBe(3600);
  });

  it('INV-008 · as mensagens de erro nunca repetem o número nem o segredo', () => {
    const text = problemsOf({
      ...stagingReal,
      OPERATOR_WHATSAPP: '+35 voce-sabe',
      EVOLUTION_WEBHOOK_SECRET: 'segredo-curto',
    }).join('\n');
    expect(text).not.toContain('voce-sabe');
    expect(text).not.toContain('segredo-curto');
  });

  it('o resumo de partida mascara o número e não traz o segredo', () => {
    const summary = JSON.stringify(describeConfig(loadApiConfig(production)));
    expect(summary).toContain(maskNumber('351912345678'));
    expect(summary).not.toContain('351912345678');
    expect(summary).not.toContain(WHATSAPP_REAL.EVOLUTION_WEBHOOK_SECRET);
    expect(maskNumber('351912345678')).toBe('+•••••••••678');
    expect(maskNumber('12')).toBe('•••');
  });
});

describe('o planejador de avisos ao dono (M4, ADR-039 ponto 6; G-79)', () => {
  const staging = { NODE_ENV: 'production', ALFRED_ENV: 'staging', DATABASE_URL: DB };
  const stagingReal = { ...staging, ...stagingBits, CONNECTORS_MODE: 'real' };

  it('os padrões: avisar prazo curto 60 min antes, olhar a saúde a cada 60 s, o silêncio valendo e o briefing aguentando 2 h de atraso', () => {
    expect(loadApiConfig({ DATABASE_URL: DB }).channels).toEqual({
      expiryLeadMinutes: 60,
      sweepIntervalSeconds: 60,
      quietHoursOff: false,
      briefingMaxLateMinutes: 120,
    });
    expect(DEFAULT_CHANNELS).toEqual({
      expiryLeadMinutes: 60,
      sweepIntervalSeconds: 60,
      quietHoursOff: false,
      briefingMaxLateMinutes: 120,
    });
  });

  it('são configuração, com limites: antecedência de 0 a 720 min e varredura de 5 a 3600 s', () => {
    expect(
      loadApiConfig({
        DATABASE_URL: DB,
        CHANNELS_EXPIRY_LEAD_MINUTES: '0',
        CHANNELS_SWEEP_SECONDS: '5',
      }).channels,
    ).toMatchObject({ expiryLeadMinutes: 0, sweepIntervalSeconds: 5 });
    expect(
      loadApiConfig({
        DATABASE_URL: DB,
        CHANNELS_EXPIRY_LEAD_MINUTES: '720',
        CHANNELS_SWEEP_SECONDS: '3600',
      }).channels,
    ).toMatchObject({ expiryLeadMinutes: 720, sweepIntervalSeconds: 3600 });
    for (const bad of ['-1', '721', '1.5', 'x']) {
      expect(problemsOf({ DATABASE_URL: DB, CHANNELS_EXPIRY_LEAD_MINUTES: bad }), bad).toEqual([
        'CHANNELS_EXPIRY_LEAD_MINUTES deve ser um inteiro entre 0 e 720',
      ]);
    }
    for (const bad of ['4', '3601', 'x']) {
      expect(problemsOf({ DATABASE_URL: DB, CHANNELS_SWEEP_SECONDS: bad }), bad).toEqual([
        'CHANNELS_SWEEP_SECONDS deve ser um inteiro entre 5 e 3600',
      ]);
    }
  });

  it('o atraso que o briefing aguenta (T-407) é configuração, de 5 a 720 min; passado isso ele é descartado, não enviado tarde', () => {
    for (const [raw, minutes] of [
      ['5', 5],
      ['30', 30],
      ['720', 720],
    ] as const) {
      expect(
        loadApiConfig({ DATABASE_URL: DB, CHANNELS_BRIEFING_MAX_LATE_MINUTES: raw }).channels
          .briefingMaxLateMinutes,
        raw,
      ).toBe(minutes);
    }
    for (const bad of ['0', '4', '721', '1.5', 'x']) {
      expect(
        problemsOf({ DATABASE_URL: DB, CHANNELS_BRIEFING_MAX_LATE_MINUTES: bad }),
        bad,
      ).toEqual(['CHANNELS_BRIEFING_MAX_LATE_MINUTES deve ser um inteiro entre 5 e 720']);
    }
  });

  it('o silêncio só se desliga em ALFRED_ENV=local (é o que deixa o e2e independer da hora); fora dele o boot recusa', () => {
    expect(
      loadApiConfig({ DATABASE_URL: DB, CHANNELS_QUIET_HOURS_OVERRIDE: 'off' }).channels
        .quietHoursOff,
    ).toBe(true);
    for (const env of [stagingReal, { ...production }]) {
      expect(problemsOf({ ...env, CHANNELS_QUIET_HOURS_OVERRIDE: 'off' })).toEqual([
        expect.stringMatching(/^CHANNELS_QUIET_HOURS_OVERRIDE só vale com ALFRED_ENV=local/),
      ]);
    }
    expect(problemsOf({ DATABASE_URL: DB, CHANNELS_QUIET_HOURS_OVERRIDE: 'on' })).toEqual([
      'CHANNELS_QUIET_HOURS_OVERRIDE só aceita o valor "off"',
    ]);
  });

  it('o resumo de partida mostra os parâmetros e nenhum segredo', () => {
    const summary = describeConfig(loadApiConfig(production));
    expect(summary).toMatchObject({
      canais: {
        antecedenciaDoPrazoCurto: '60 min',
        varreduraDeSaude: '60 s',
        silencioDesligado: false,
        atrasoMaximoDoBriefing: '120 min',
      },
    });
  });
});

describe('a voz do Jarvis (M4, ADR-040; INV-013, INV-026)', () => {
  const KEY = ['ultravox', 'k'.repeat(30)].join('-');
  const staging = { NODE_ENV: 'production', ALFRED_ENV: 'staging', DATABASE_URL: DB };
  const stagingReal = { ...staging, ...stagingBits, CONNECTORS_MODE: 'real' };

  it('os padrões: chamada de até 10 min, 60 s para a fala do dono e US$ 0,05 por minuto estimado', () => {
    const { voice } = loadApiConfig({ DATABASE_URL: DB });
    expect(voice).toEqual({
      mode: 'fake',
      apiKey: '',
      apiUrl: 'https://api.ultravox.ai',
      model: null,
      voice: null,
      fakeUrl: null,
      maxCallSeconds: 600,
      confirmSeconds: 60,
      costPerMinuteMicros: 50_000,
    });
    expect(DEFAULT_VOICE).toEqual({
      maxCallSeconds: 600,
      confirmSeconds: 60,
      costPerMinuteMicros: 50_000,
    });
  });

  it('INV-013 · em desenvolvimento a Ultravox é sempre a falsa, mesmo com uma chave no ambiente (que nunca é usada)', () => {
    const { voice } = loadApiConfig({ DATABASE_URL: DB, ULTRAVOX_API_KEY: KEY });
    expect(voice.mode).toBe('fake');
    expect(voice.apiKey).toBe('');
  });

  it('com conectores reais e sem chave a voz fica DESLIGADA (o resto do Jarvis funciona), sem erro de boot', () => {
    const { voice } = loadApiConfig(stagingReal);
    expect(voice).toMatchObject({ mode: 'off', apiKey: '', fakeUrl: null });
    expect(loadApiConfig(production).voice.mode).toBe('off');
  });

  it('com conectores reais e a chave, a voz é real, só em https://api.ultravox.ai', () => {
    const { voice } = loadApiConfig({ ...stagingReal, ULTRAVOX_API_KEY: KEY });
    expect(voice).toMatchObject({
      mode: 'real',
      apiKey: KEY,
      apiUrl: 'https://api.ultravox.ai',
    });
    expect(
      loadApiConfig({
        ...stagingReal,
        ULTRAVOX_API_KEY: KEY,
        ULTRAVOX_API_URL: 'https://api.ultravox.ai/',
      }).voice.mode,
    ).toBe('real');
  });

  it('a chave viaja no cabeçalho: outro destino (ou http) com conectores reais derruba o boot', () => {
    for (const url of [
      'https://evil.example.com',
      'http://api.ultravox.ai',
      'https://api.ultravox.ai/outro',
      'https://user:pw@api.ultravox.ai',
      'nao-e-url',
    ]) {
      expect(
        problemsOf({ ...stagingReal, ULTRAVOX_API_KEY: KEY, ULTRAVOX_API_URL: url }),
        url,
      ).toEqual([
        'ULTRAVOX_API_URL só aceita https://api.ultravox.ai com CONNECTORS_MODE=real (a chave de API viaja nesse destino)',
      ]);
    }
  });

  it('uma chave que parece incompleta deixa a voz desligada (ADR-053: não derruba a API)', () => {
    const config = loadApiConfig({ ...stagingReal, ULTRAVOX_API_KEY: 'curta' });
    expect(config.voice.mode).toBe('off');
    expect(config.integrations.find((i) => i.integration === 'voice')).toMatchObject({
      state: 'off',
      detail: 'A chave da Ultravox parece incompleta.',
    });
  });

  it('INV-013 · ULTRAVOX_FAKE_URL só vale com conectores falsos, e só como http://host:porta', () => {
    expect(
      loadApiConfig({ DATABASE_URL: DB, ULTRAVOX_FAKE_URL: 'http://fake-ultravox:4030' }).voice,
    ).toMatchObject({ mode: 'fake', fakeUrl: 'http://fake-ultravox:4030' });
    expect(problemsOf({ ...stagingReal, ULTRAVOX_FAKE_URL: 'http://fake-ultravox:4030' })).toEqual([
      'ULTRAVOX_FAKE_URL só vale com CONNECTORS_MODE=fake (INV-013)',
    ]);
    expect(
      problemsOf({
        DATABASE_URL: DB,
        CONNECTORS_MODE: 'record',
        ULTRAVOX_FAKE_URL: 'http://fake-ultravox:4030',
      }),
    ).toEqual(['ULTRAVOX_FAKE_URL só vale com CONNECTORS_MODE=fake (INV-013)']);
    for (const bad of ['https://fake-ultravox:4030', 'http://u:p@fake:1', 'http://fake:1/x', 'x']) {
      expect(problemsOf({ DATABASE_URL: DB, ULTRAVOX_FAKE_URL: bad }), bad).toEqual([
        'ULTRAVOX_FAKE_URL deve ser http://host:porta, sem credencial, caminho ou parâmetros',
      ]);
    }
  });

  it('duração, janela da confirmação e custo estimado são configuração, com limites', () => {
    expect(
      loadApiConfig({
        DATABASE_URL: DB,
        VOICE_MAX_CALL_SECONDS: '60',
        VOICE_CONFIRM_SECONDS: '15',
        VOICE_COST_PER_MINUTE_MICROS: '1',
      }).voice,
    ).toMatchObject({ maxCallSeconds: 60, confirmSeconds: 15, costPerMinuteMicros: 1 });
    expect(
      loadApiConfig({
        DATABASE_URL: DB,
        VOICE_MAX_CALL_SECONDS: '3600',
        VOICE_CONFIRM_SECONDS: '300',
        VOICE_COST_PER_MINUTE_MICROS: '5000000',
      }).voice,
    ).toMatchObject({ maxCallSeconds: 3600, confirmSeconds: 300, costPerMinuteMicros: 5_000_000 });
    for (const bad of ['59', '3601', '1.5', 'x']) {
      expect(problemsOf({ DATABASE_URL: DB, VOICE_MAX_CALL_SECONDS: bad }), bad).toEqual([
        'VOICE_MAX_CALL_SECONDS deve ser um inteiro entre 60 e 3600',
      ]);
    }
    for (const bad of ['14', '301', 'x']) {
      expect(problemsOf({ DATABASE_URL: DB, VOICE_CONFIRM_SECONDS: bad }), bad).toEqual([
        'VOICE_CONFIRM_SECONDS deve ser um inteiro entre 15 e 300',
      ]);
    }
    for (const bad of ['0', '5000001', 'x']) {
      expect(problemsOf({ DATABASE_URL: DB, VOICE_COST_PER_MINUTE_MICROS: bad }), bad).toEqual([
        'VOICE_COST_PER_MINUTE_MICROS deve ser um inteiro entre 1 e 5000000',
      ]);
    }
  });

  it('modelo e voz são opcionais e só aceitam um nome seguro', () => {
    expect(
      loadApiConfig({
        DATABASE_URL: DB,
        ULTRAVOX_MODEL: 'fixie-ai/ultravox',
        ULTRAVOX_VOICE: 'Tanya-Portuguese',
      }).voice,
    ).toMatchObject({ model: 'fixie-ai/ultravox', voice: 'Tanya-Portuguese' });
    expect(problemsOf({ DATABASE_URL: DB, ULTRAVOX_MODEL: 'a b; rm -rf' })).toEqual([
      'ULTRAVOX_MODEL deve ter só letras, números e . _ / : - (até 100 caracteres)',
    ]);
  });

  it('INV-008 · o resumo de partida mostra os parâmetros da voz e nunca a chave', () => {
    const summary = JSON.stringify(
      describeConfig(loadApiConfig({ ...stagingReal, ULTRAVOX_API_KEY: KEY })),
    );
    expect(summary).toContain('"modo":"real"');
    expect(summary).toContain('duracaoMaxima');
    expect(summary).not.toContain(KEY);
  });
});

describe('o armazenamento dos vídeos na API (M5, ADR-041 ponto 6; G-106; INV-001, INV-008, INV-013)', () => {
  /** Montado em tempo de execução: o varredor de segredos (INV-008) barra literal com cara de credencial, até em teste. */
  const secret = (name: string): string => ['seg', name, 'longo', '0123456789abcdef'].join('-');
  const ACCOUNT = '0123456789abcdef0123456789abcdef';
  const staging = { NODE_ENV: 'production', ALFRED_ENV: 'staging', DATABASE_URL: DB };
  const stagingReal = { ...staging, ...stagingBits, CONNECTORS_MODE: 'real' };
  const R2_REAL = {
    R2_ENDPOINT: `https://${ACCOUNT}.r2.cloudflarestorage.com`,
    R2_BUCKET: 'homefy-criativos',
    R2_ACCESS_KEY_READ: secret('r2-leitura-acesso'),
    R2_SECRET_KEY_READ: secret('r2-leitura-segredo'),
  };

  it('sem R2_ENDPOINT o proxy do vídeo fica desligado e a API sobe do mesmo jeito (INV-011)', () => {
    expect(loadApiConfig({ DATABASE_URL: DB }).media).toBeNull();
    expect(loadApiConfig({ ...stagingReal }).media).toBeNull();
    // Só o bucket, sem endereço, em desenvolvimento: nada liga.
    expect(loadApiConfig({ DATABASE_URL: DB, R2_BUCKET: 'homefy-criativos' }).media).toBeNull();
  });

  it('com conectores falsos o endereço é o do fake-r2 (http://host:porta) e as chaves são as constantes da falsa', () => {
    const { media } = loadApiConfig({
      DATABASE_URL: DB,
      R2_ENDPOINT: 'http://fake-r2:4050',
      R2_BUCKET: 'homefy-criativos',
      // Chave de verdade no ambiente de uma falsa: ignorada, nunca usada.
      R2_ACCESS_KEY_READ: secret('ignorada'),
    });
    expect(media).toEqual({
      mode: 'fake',
      endpoint: 'http://fake-r2:4050',
      bucket: 'homefy-criativos',
    });
    expect(JSON.stringify(media)).not.toContain(secret('ignorada'));
    expect(problemsOf({ DATABASE_URL: DB, R2_ENDPOINT: 'http://fake-r2:4050/x' })).toEqual([
      'R2_ENDPOINT deve ser http://host:porta (o fake-r2), sem credencial, caminho ou parâmetros',
    ]);
    expect(
      problemsOf({ DATABASE_URL: DB, R2_ENDPOINT: 'http://fake-r2:4050', R2_BUCKET: 'Ruim_Mesmo' }),
    ).toEqual(['R2_BUCKET não é um nome de bucket válido (minúsculas, dígitos, ponto e hífen)']);
  });

  it('em homologação: o R2 de verdade, com as chaves de LEITURA', () => {
    expect(loadApiConfig({ ...stagingReal, ...R2_REAL }).media).toEqual({
      mode: 'real',
      endpoint: `https://${ACCOUNT}.r2.cloudflarestorage.com`,
      bucket: 'homefy-criativos',
      accessKeyRead: R2_REAL.R2_ACCESS_KEY_READ,
      secretKeyRead: R2_REAL.R2_SECRET_KEY_READ,
    });
  });

  it('é tudo ou nada (ADR-053): faltou algo, o proxy do vídeo fica desligado e a tela diz o que falta; nenhuma chave é repetida', () => {
    const partial = loadApiConfig({ ...stagingReal, R2_ENDPOINT: R2_REAL.R2_ENDPOINT });
    expect(partial.media).toBeNull();
    expect(partial.integrations.find((i) => i.integration === 'media_read')).toMatchObject({
      state: 'off',
      missing: ['r2.bucket', 'r2.access_key_read', 'r2.secret_key_read'],
    });
    const bad = loadApiConfig({
      ...stagingReal,
      ...R2_REAL,
      R2_ENDPOINT: 'http://exemplo.com',
    });
    expect(bad.media).toBeNull();
    expect(JSON.stringify(bad.integrations)).not.toContain(R2_REAL.R2_ACCESS_KEY_READ);
    // A tela Conexões pede o ID da conta: 32 caracteres hexadecimais viram o endereço S3.
    expect(loadApiConfig({ ...stagingReal, ...R2_REAL, R2_ENDPOINT: ACCOUNT }).media).toMatchObject(
      { mode: 'real', endpoint: `https://${ACCOUNT}.r2.cloudflarestorage.com` },
    );
  });

  it('INV-001 · uma chave de ESCRITA do R2 no ambiente da API derruba o boot, sem repetir o valor', () => {
    const problems = problemsOf({
      ...stagingReal,
      ...R2_REAL,
      R2_ACCESS_KEY_WRITE: secret('r2-escrita'),
    });
    expect(problems).toEqual([
      'credencial de escrita no ambiente do alfred-api (INV-001): R2_ACCESS_KEY_WRITE. Só o alfred-executor recebe variáveis terminadas em _WRITE',
    ]);
    expect(problems.join()).not.toContain(secret('r2-escrita'));
  });

  it('INV-008 · o resumo de partida diz o modo e o destino, nunca as chaves', () => {
    const summary = JSON.stringify(describeConfig(loadApiConfig({ ...stagingReal, ...R2_REAL })));
    expect(summary).toContain('armazenamentoDosVideos');
    expect(summary).toContain(`${ACCOUNT}.r2.cloudflarestorage.com`);
    expect(summary).not.toContain(R2_REAL.R2_ACCESS_KEY_READ);
    expect(summary).not.toContain(R2_REAL.R2_SECRET_KEY_READ);
    expect(JSON.stringify(describeConfig(loadApiConfig({ DATABASE_URL: DB })))).toContain(
      'desligado (sem R2_ENDPOINT)',
    );
  });
});

describe('fake-evolution (a Evolution falsa de rede, ADR-037 e ADR-039)', () => {
  const problemsOfFake = (env: Record<string, string | undefined>): readonly string[] => {
    try {
      loadFakeEvolutionConfig(env);
    } catch (error) {
      if (error instanceof ConfigError) return error.problems;
      throw error;
    }
    return [];
  };

  it('sem configurar nada: o celular do dono falso, na porta 4020, sem entregar webhook', () => {
    expect(loadFakeEvolutionConfig({})).toEqual({
      env: 'local',
      nodeEnv: 'development',
      host: '127.0.0.1',
      port: 4020,
      operatorDigits: FAKE_OPERATOR_DIGITS,
      webhook: null,
      logLevel: 'info',
    });
  });

  it('com a origem do alfred-api e o segredo, entrega o webhook em /webhooks/evolution', () => {
    const config = loadFakeEvolutionConfig({
      HOST: '0.0.0.0',
      PORT: '4020',
      FAKE_EVOLUTION_WEBHOOK_URL: 'http://alfred-api:3001',
      FAKE_EVOLUTION_WEBHOOK_SECRET: 'w'.repeat(32),
    });
    expect(config.webhook).toEqual({
      url: 'http://alfred-api:3001/webhooks/evolution',
      secret: 'w'.repeat(32),
    });
    expect(config.host).toBe('0.0.0.0');
  });

  it('a URL e o segredo vêm juntos, e a URL é só a origem (http/https), sem caminho, parâmetros ou credencial', () => {
    expect(problemsOfFake({ FAKE_EVOLUTION_WEBHOOK_URL: 'http://alfred-api:3001' })).toEqual([
      'FAKE_EVOLUTION_WEBHOOK_URL e FAKE_EVOLUTION_WEBHOOK_SECRET vêm juntas (o celular entrega com o segredo)',
    ]);
    expect(problemsOfFake({ FAKE_EVOLUTION_WEBHOOK_SECRET: 'w'.repeat(32) })).toEqual([
      'FAKE_EVOLUTION_WEBHOOK_URL e FAKE_EVOLUTION_WEBHOOK_SECRET vêm juntas (o celular entrega com o segredo)',
    ]);
    for (const bad of [
      'alfred-api:3001',
      'ftp://alfred-api',
      'http://u:p@alfred-api:3001',
      'http://alfred-api:3001/x',
      'http://alfred-api:3001/?a=1',
    ]) {
      expect(
        problemsOfFake({
          FAKE_EVOLUTION_WEBHOOK_URL: bad,
          FAKE_EVOLUTION_WEBHOOK_SECRET: 'w'.repeat(32),
        }),
        bad,
      ).toEqual(['FAKE_EVOLUTION_WEBHOOK_URL deve ser a origem do alfred-api (http://host:porta)']);
    }
    expect(
      problemsOfFake({
        FAKE_EVOLUTION_WEBHOOK_URL: 'http://alfred-api:3001',
        FAKE_EVOLUTION_WEBHOOK_SECRET: 'curto',
      }),
    ).toEqual(['FAKE_EVOLUTION_WEBHOOK_SECRET deve ter ao menos 16 caracteres']);
  });

  it('INV-013 · só roda em ALFRED_ENV=local com conectores falsos (staging e produção usam a Evolution de verdade)', () => {
    expect(problemsOfFake({ CONNECTORS_MODE: 'real' })).toEqual([
      'a Evolution falsa só roda com CONNECTORS_MODE=fake (INV-013)',
    ]);
    for (const alfredEnv of ['staging', 'production']) {
      expect(
        problemsOfFake({
          NODE_ENV: 'production',
          ALFRED_ENV: alfredEnv,
          OPERATOR_WHATSAPP: '+351912345678',
        }),
        alfredEnv,
      ).toEqual([
        'a Evolution falsa só roda com ALFRED_ENV=local (INV-013): staging e produção usam a Evolution de verdade',
      ]);
    }
  });

  it('a porta e o número do dono são validados', () => {
    for (const bad of ['0', '65536', 'x', '1.5']) {
      expect(problemsOfFake({ PORT: bad }), bad).toEqual([
        'PORT deve ser um inteiro entre 1 e 65535',
      ]);
    }
    expect(loadFakeEvolutionConfig({ OPERATOR_WHATSAPP: '+351 911 111 111' }).operatorDigits).toBe(
      '351911111111',
    );
    expect(problemsOfFake({ OPERATOR_WHATSAPP: '00351911111111' })).toEqual([
      'OPERATOR_WHATSAPP deve ser um número E.164 (ex.: +351912345678)',
    ]);
  });

  it('INV-001 e INV-026 · nem credencial de escrita nem a chave da voz no ambiente dela', () => {
    expect(problemsOfFake({ EVOLUTION_API_KEY_WRITE: 'k'.repeat(32) }).join('\n')).toMatch(
      /credencial de escrita no ambiente do fake-evolution \(INV-001\): EVOLUTION_API_KEY_WRITE/,
    );
    expect(problemsOfFake({ ULTRAVOX_API_KEY: 'k'.repeat(32) }).join('\n')).toMatch(
      /chave da Ultravox no ambiente do fake-evolution \(INV-026\)/,
    );
  });
});

describe('INV-026 · a chave da Ultravox existe só no alfred-api', () => {
  const key = { ULTRAVOX_API_KEY: ['uv', 'k'.repeat(30)].join('-') };
  const refusal = (name: string): RegExp =>
    new RegExp(
      `chave da Ultravox no ambiente do ${name} \\(INV-026\\): ULTRAVOX_API_KEY existe só no alfred-api`,
    );

  it('o alfred-api aceita a variável (a voz é dele); o scheduler, os agentes e a migração recusam, sem repetir o valor', () => {
    expect(problemsOf({ DATABASE_URL: DB, ...key })).toEqual([]);
    const run = (fn: () => unknown): string => {
      try {
        fn();
      } catch (error) {
        if (error instanceof ConfigError) return error.problems.join('\n');
        throw error;
      }
      return '';
    };
    const scheduler = run(() =>
      loadSchedulerConfig({ DATABASE_URL: 'postgres://scheduler_rw:senha@db/homefy', ...key }),
    );
    expect(scheduler).toMatch(refusal('alfred-scheduler'));
    expect(scheduler).not.toContain(key.ULTRAVOX_API_KEY);
    expect(run(() => loadMigrateConfig({ ...key }))).toMatch(refusal('alfred-migrate'));
  });
});

describe('motor de políticas na API (M2, §9.4 e §11.2)', () => {
  it('os parâmetros têm o padrão da Especificação: adiar 4 h, confirmação forte acima de US$ 100, varredura de 1 minuto', () => {
    expect(loadApiConfig({ DATABASE_URL: DB }).policy).toEqual({
      deferHours: 4,
      sweepIntervalSeconds: 60,
      revertTtlMinutes: 60,
    });
  });

  it('são configuração, com limites; dinheiro em centavos inteiros (INV-010)', () => {
    expect(
      loadApiConfig({
        DATABASE_URL: DB,
        APPROVAL_DEFER_HOURS: '8',
        POLICY_SWEEP_SECONDS: '15',
        REVERT_PROPOSAL_TTL_MINUTES: '120',
      }).policy,
    ).toEqual({
      deferHours: 8,
      sweepIntervalSeconds: 15,
      revertTtlMinutes: 120,
    });
    for (const [name, bad, range] of [
      ['APPROVAL_DEFER_HOURS', '0', '1 e 48'],
      ['APPROVAL_DEFER_HOURS', '49', '1 e 48'],
      ['APPROVAL_DEFER_HOURS', '1.5', '1 e 48'],
      ['POLICY_SWEEP_SECONDS', '4', '5 e 3600'],
      ['POLICY_SWEEP_SECONDS', '3601', '5 e 3600'],
      ['REVERT_PROPOSAL_TTL_MINUTES', '4', '5 e 1440'],
      ['REVERT_PROPOSAL_TTL_MINUTES', '1441', '5 e 1440'],
    ] as const) {
      expect(problemsOf({ DATABASE_URL: DB, [name]: bad }), `${name}=${bad}`).toEqual([
        `${name} deve ser um inteiro entre ${range}`,
      ]);
    }
  });

  it('o resumo de partida mostra os parâmetros', () => {
    expect(describeConfig(loadApiConfig({ DATABASE_URL: DB }))).toMatchObject({
      politica: {
        deferHours: 4,
        sweepIntervalSeconds: 60,
        revertTtlMinutes: 60,
      },
    });
  });
});

describe('produção', () => {
  it('a configuração completa e explícita sobe', () => {
    const config = loadApiConfig(production);
    expect(config).toMatchObject({
      env: 'production',
      connectorsMode: 'real',
      allowTestInjection: false,
      jarvisOrigin: 'https://hq.example.ts.net',
      publicUrl: 'https://alfred.homefyshop.online',
      webauthn: { rpId: 'hq.example.ts.net' },
    });
  });

  it('INV-017 · ALLOW_TEST_INJECTION=1 em produção derruba o boot', () => {
    expect(problemsOf({ ...production, ALLOW_TEST_INJECTION: '1' })).toEqual([
      'ALLOW_TEST_INJECTION=1 é proibido em ALFRED_ENV=production (INV-017)',
    ]);
  });

  it('INV-013 · produção exige CONNECTORS_MODE=real explícito (nunca cai em fake por esquecimento)', () => {
    const { CONNECTORS_MODE: _omitted, ...withoutMode } = production;
    expect(problemsOf(withoutMode)).toEqual([
      'ALFRED_ENV=production exige CONNECTORS_MODE=real explícito (INV-013)',
    ]);
    expect(problemsOf({ ...production, CONNECTORS_MODE: 'fake' })).toEqual([
      'ALFRED_ENV=production exige CONNECTORS_MODE=real explícito (INV-013)',
    ]);
  });

  it('NODE_ENV=production sem ALFRED_ENV é erro: nunca se cai em "local" por esquecimento', () => {
    const { ALFRED_ENV: _omitted, ...withoutEnv } = production;
    expect(problemsOf(withoutEnv)).toContain(
      'ALFRED_ENV é obrigatória quando NODE_ENV=production (local, staging ou production)',
    );
  });

  it('o segredo de sessão de desenvolvimento e os segredos curtos são recusados', () => {
    expect(problemsOf({ ...production, SESSION_SECRET: LOCAL_SESSION_SECRET })).toEqual([
      'SESSION_SECRET de desenvolvimento não vale em ALFRED_ENV=production',
    ]);
    expect(problemsOf({ ...production, SESSION_SECRET: 'curto' })).toEqual([
      'SESSION_SECRET deve ter ao menos 32 caracteres',
    ]);
  });

  it('produção só aceita https', () => {
    expect(problemsOf({ ...production, JARVIS_ORIGIN: 'http://hq.example.ts.net' })).toEqual(
      expect.arrayContaining(['JARVIS_ORIGIN deve usar https:// em ALFRED_ENV=production']),
    );
  });
});

describe('validações de formato', () => {
  it('JARVIS_ORIGIN é só a origem: caminho, usuário e senha são recusados', () => {
    expect(problemsOf({ DATABASE_URL: DB, JARVIS_ORIGIN: 'http://localhost:3000/app' })).toEqual([
      'JARVIS_ORIGIN deve ser só a origem (esquema, host e porta), sem caminho',
    ]);
    expect(problemsOf({ DATABASE_URL: DB, JARVIS_ORIGIN: 'http://op:pw@localhost:3000' })).toEqual([
      'JARVIS_ORIGIN não pode conter usuário nem senha',
    ]);
  });

  it('WEBAUTHN_RP_ID precisa ser o domínio da origem (ou um domínio-pai dela)', () => {
    const base = { DATABASE_URL: DB, JARVIS_ORIGIN: 'https://hq.example.ts.net' };
    expect(loadApiConfig({ ...base, WEBAUTHN_RP_ID: 'example.ts.net' }).webauthn.rpId).toBe(
      'example.ts.net',
    );
    expect(problemsOf({ ...base, WEBAUTHN_RP_ID: 'outro.com' })).toEqual([
      'WEBAUTHN_RP_ID precisa ser o domínio de JARVIS_ORIGIN (ou um domínio-pai dele)',
    ]);
    expect(problemsOf({ ...base, WEBAUTHN_RP_ID: 'https://hq.example.ts.net' })).toEqual([
      'WEBAUTHN_RP_ID deve ser um domínio em minúsculas, sem esquema, porta nem caminho',
    ]);
  });

  it('DATABASE_URL é obrigatória e precisa ser postgres://', () => {
    expect(problemsOf({})).toEqual(['DATABASE_URL é obrigatória']);
    expect(problemsOf({ DATABASE_URL: 'mysql://x' })).toEqual([
      'DATABASE_URL deve ser uma URL postgres://… válida',
    ]);
  });

  it('as mensagens de erro nunca repetem o valor recebido (podem ser segredos)', () => {
    const bad = 'mysql://usuario:SENHA-SECRETA@host/db';
    const text = problemsOf({
      DATABASE_URL: bad,
      SESSION_SECRET: 'segredo-curto',
      PORT: 'abc',
    }).join('\n');
    expect(text).not.toContain('SENHA-SECRETA');
    expect(text).not.toContain('segredo-curto');
  });

  it('PORT e fusos horários são validados', () => {
    expect(problemsOf({ DATABASE_URL: DB, PORT: '70000' })).toEqual([
      'PORT deve ser um inteiro entre 1 e 65535',
    ]);
    expect(problemsOf({ DATABASE_URL: DB, TZ_STORE: 'Marte/Olympus' })).toEqual([
      'TZ_STORE deve ser um fuso IANA válido (ex.: America/Denver)',
    ]);
    expect(
      loadApiConfig({ DATABASE_URL: DB, PORT: '8080', TZ_OPERATOR: 'America/Sao_Paulo' }),
    ).toMatchObject({
      port: 8080,
      timeZones: { operator: 'America/Sao_Paulo' },
    });
  });

  it('ALFRED_ENV inválido encerra logo, sem ruído de outras regras', () => {
    expect(problemsOf({ ALFRED_ENV: 'prod', CONNECTORS_MODE: 'real' })).toEqual([
      'ALFRED_ENV deve ser um de: local, staging, production',
    ]);
  });

  it('a configuração é imutável', () => {
    const config = loadApiConfig({ DATABASE_URL: DB });
    expect(() => {
      (config as { port: number }).port = 1;
    }).toThrow();
  });

  it('o resumo de partida não contém segredos nem a URL do banco', () => {
    const summary = JSON.stringify(describeConfig(loadApiConfig({ ...production })));
    expect(summary).not.toContain('senha-do-banco');
    expect(summary).not.toContain(SECRET);
  });
});

describe('alfred-scheduler', () => {
  const SCHED_DB = 'postgres://scheduler_rw:senha@db:5432/homefy';
  /** O que a produção precisa para o scheduler ler a Shopify de verdade (token de LEITURA). */
  const REAL_SHOPIFY = {
    CONNECTORS_MODE: 'real',
    SHOPIFY_SHOP_DOMAIN: 'homefy.myshopify.com',
    SHOPIFY_API_VERSION: '2026-10',
    SHOPIFY_TOKEN_READ: 'shpat_token_de_leitura_longo_0123456789',
  };
  const schedulerProblems = (env: Record<string, string | undefined>): readonly string[] => {
    try {
      loadSchedulerConfig(env);
    } catch (error) {
      if (error instanceof ConfigError) return error.problems;
      throw error;
    }
    return [];
  };

  it('só o banco é obrigatório fora de produção', () => {
    expect(loadSchedulerConfig({ DATABASE_URL: SCHED_DB })).toMatchObject({
      env: 'local',
      timeZones: { store: 'America/Denver', operator: 'Europe/Lisbon' },
      healthchecksPingUrl: null,
      connectorsMode: 'fake',
      shopify: { mode: 'fake' },
      catalog: { pageSize: 25, reconcileAt: '03:00', maxRemovedRatio: 0.5 },
      logLevel: 'info',
    });
    expect(schedulerProblems({})).toEqual(['DATABASE_URL é obrigatória']);
  });

  it('produção exige o sinal de vida externo (https) e ALFRED_ENV explícito', () => {
    const base = { NODE_ENV: 'production', DATABASE_URL: SCHED_DB, ...REAL_SHOPIFY };
    expect(schedulerProblems(base)).toContain(
      'ALFRED_ENV é obrigatória quando NODE_ENV=production (local, staging ou production)',
    );
    // ADR-053: o endereço vem de Conexões; sem ele o agendador sobe e a tela diz que o alerta está desligado.
    expect(schedulerProblems({ ...base, ALFRED_ENV: 'production' })).toEqual([]);
    expect(
      loadSchedulerConfig({ ...base, ALFRED_ENV: 'production' }).integrations.find(
        (i) => i.integration === 'healthchecks',
      ),
    ).toMatchObject({ state: 'off', missing: ['healthchecks.ping_url'] });
    expect(
      schedulerProblems({
        ...base,
        ALFRED_ENV: 'production',
        HEALTHCHECKS_PING_URL: 'http://hc.example/abc',
      }),
    ).toEqual([]);
    expect(
      loadSchedulerConfig({
        ...base,
        ALFRED_ENV: 'production',
        HEALTHCHECKS_PING_URL: 'https://hc-ping.com/abc',
      }).healthchecksPingUrl,
    ).toBe('https://hc-ping.com/abc');
  });

  it('o sinal de vida sai a cada 300 s por padrão e o intervalo é configuração (10 a 3600 s)', () => {
    expect(loadSchedulerConfig({ DATABASE_URL: SCHED_DB }).heartbeatIntervalSeconds).toBe(300);
    expect(
      loadSchedulerConfig({ DATABASE_URL: SCHED_DB, HEARTBEAT_INTERVAL_SECONDS: '60' })
        .heartbeatIntervalSeconds,
    ).toBe(60);
    for (const bad of ['5', '3601', 'abc', '1.5', '-1']) {
      expect(
        schedulerProblems({ DATABASE_URL: SCHED_DB, HEARTBEAT_INTERVAL_SECONDS: bad }),
        bad,
      ).toEqual(['HEARTBEAT_INTERVAL_SECONDS deve ser um inteiro entre 10 e 3600']);
    }
  });

  it('INV-013 · padrão fake; real só em staging e produção; produção exige real explícito', () => {
    expect(schedulerProblems({ DATABASE_URL: SCHED_DB, ...REAL_SHOPIFY })).toEqual([
      'CONNECTORS_MODE=real não é permitido em ambiente local nem em testes (INV-013)',
    ]);
    expect(
      schedulerProblems({
        NODE_ENV: 'production',
        ALFRED_ENV: 'production',
        DATABASE_URL: SCHED_DB,
        HEALTHCHECKS_PING_URL: 'https://hc-ping.com/abc',
      }),
    ).toEqual(['ALFRED_ENV=production exige CONNECTORS_MODE=real explícito (INV-013)']);
    const staging = loadSchedulerConfig({
      NODE_ENV: 'production',
      ALFRED_ENV: 'staging',
      DATABASE_URL: SCHED_DB,
      ...REAL_SHOPIFY,
    });
    expect(staging.shopify).toEqual({
      mode: 'real',
      shopDomain: 'homefy.myshopify.com',
      apiVersion: '2026-10',
      auth: { kind: 'static', token: REAL_SHOPIFY.SHOPIFY_TOKEN_READ },
    });
  });

  describe('ADR-058: o app de leitura por Client ID + Client secret ou por token fixo', () => {
    const staging = { NODE_ENV: 'production', ALFRED_ENV: 'staging', DATABASE_URL: SCHED_DB };
    const { SHOPIFY_TOKEN_READ: FIXED, ...NO_TOKEN } = REAL_SHOPIFY;
    const PAIR = {
      SHOPIFY_CLIENT_ID: 'id-do-app-de-leitura-0123',
      SHOPIFY_CLIENT_SECRET: 'secret-do-app-de-leitura-0123456789',
    };
    const shopifyOf = (env: Record<string, string>) => {
      const config = loadSchedulerConfig({ ...staging, ...env });
      return {
        shopify: config.shopify,
        integration: config.integrations.find((i) => i.integration === 'shopify'),
      };
    };

    it('só o par: troca por token (client_credentials)', () => {
      const { shopify, integration } = shopifyOf({ ...NO_TOKEN, ...PAIR });
      expect(shopify).toEqual({
        mode: 'real',
        shopDomain: 'homefy.myshopify.com',
        apiVersion: '2026-10',
        auth: {
          kind: 'client_credentials',
          clientId: PAIR.SHOPIFY_CLIENT_ID,
          clientSecret: PAIR.SHOPIFY_CLIENT_SECRET,
        },
      });
      expect(integration).toMatchObject({ state: 'on', simulated: false, detail: null });
    });

    it('os dois modos no cofre: vence o par (renova sozinho) e a ficha diz isso', () => {
      const { shopify, integration } = shopifyOf({ ...REAL_SHOPIFY, ...PAIR });
      expect(shopify).toMatchObject({ mode: 'real', auth: { kind: 'client_credentials' } });
      expect(integration).toMatchObject({
        state: 'on',
        detail: 'Há Client ID + secret e token fixo: vale o Client ID + secret (renova sozinho).',
      });
    });

    it('só o Client secret (o que a API já usava para os webhooks) não liga nada: falta o Client ID', () => {
      const { shopify, integration } = shopifyOf({
        ...NO_TOKEN,
        SHOPIFY_CLIENT_SECRET: PAIR.SHOPIFY_CLIENT_SECRET,
      });
      expect(shopify).toEqual({ mode: 'off', missing: ['shopify.client_id'] });
      expect(integration).toMatchObject({ state: 'off', missing: ['shopify.client_id'] });
    });

    it('só o Client ID: falta o secret, e a frase lembra de salvar de novo o que já estava salvo', () => {
      const { shopify, integration } = shopifyOf({
        ...NO_TOKEN,
        SHOPIFY_CLIENT_ID: PAIR.SHOPIFY_CLIENT_ID,
      });
      expect(shopify).toEqual({ mode: 'off', missing: ['shopify.client_secret'] });
      expect(integration?.detail).toMatch(/salve de novo/);
      // Com o token fixo presente, o par incompleto não atrapalha: vale o token.
      expect(
        shopifyOf({ ...REAL_SHOPIFY, SHOPIFY_CLIENT_ID: PAIR.SHOPIFY_CLIENT_ID }).shopify,
      ).toMatchObject({ mode: 'real', auth: { kind: 'static', token: FIXED } });
    });

    it('o valor provisório do instalador antigo (pendente-…) vale como ausente', () => {
      expect(
        shopifyOf({ ...NO_TOKEN, ...PAIR, SHOPIFY_CLIENT_SECRET: 'pendente-client-secret' })
          .shopify,
      ).toEqual({ mode: 'off', missing: ['shopify.client_secret'] });
    });

    it('nada do app: lista o par (o caminho dos apps novos) e a frase cita os dois modos', () => {
      const { shopify, integration } = shopifyOf(NO_TOKEN);
      expect(shopify).toEqual({
        mode: 'off',
        missing: ['shopify.client_id', 'shopify.client_secret'],
      });
      expect(integration?.detail).toBe(
        'Falta o app de leitura: cole o Client ID + Client secret (app novo) ou o token fixo (app antigo).',
      );
    });

    it('nenhuma frase nem problema repete o secret', () => {
      const { integration } = shopifyOf({ ...REAL_SHOPIFY, ...PAIR });
      expect(JSON.stringify(integration)).not.toContain(PAIR.SHOPIFY_CLIENT_SECRET);
    });

    it('com conectores falsos e CONNECTIONS_REQUIRED=1, o par conecta e a troca roda contra a Shopify falsa de rede', () => {
      const gated = {
        DATABASE_URL: SCHED_DB,
        CONNECTIONS_REQUIRED: '1',
        SHOPIFY_SHOP_DOMAIN: 'homefy.myshopify.com',
      };
      expect(loadSchedulerConfig({ ...gated, ...PAIR }).shopify).toEqual({ mode: 'fake' });
      expect(
        loadSchedulerConfig({ ...gated, ...PAIR, SHOPIFY_FAKE_URL: 'http://127.0.0.1:4010' })
          .shopify,
      ).toEqual({
        mode: 'fake',
        fakeUrl: 'http://127.0.0.1:4010',
        grant: {
          kind: 'client_credentials',
          clientId: PAIR.SHOPIFY_CLIENT_ID,
          clientSecret: PAIR.SHOPIFY_CLIENT_SECRET,
        },
      });
      expect(loadSchedulerConfig(gated).shopify).toEqual({
        mode: 'off',
        missing: ['shopify.client_id', 'shopify.client_secret'],
      });
    });
  });

  it('modo real exige a loja, a versão FIXADA e o token de leitura (ADR-010, INV-007)', () => {
    const staging = { NODE_ENV: 'production', ALFRED_ENV: 'staging', DATABASE_URL: SCHED_DB };
    // ADR-053: sem a loja em Conexões o agendador sobe e não sincroniza (a loja fica desligada).
    expect(schedulerProblems({ ...staging, CONNECTORS_MODE: 'real' })).toEqual([]);
    expect(loadSchedulerConfig({ ...staging, CONNECTORS_MODE: 'real' }).shopify).toEqual({
      mode: 'off',
      missing: ['shopify.shop_domain', 'shopify.client_id', 'shopify.client_secret'],
    });
    expect(
      schedulerProblems({ ...staging, ...REAL_SHOPIFY, SHOPIFY_API_VERSION: '2026-07' }),
    ).toEqual(['SHOPIFY_API_VERSION deve ser 2026-10 (versão fixada, ADR-010)']);
    for (const bad of [
      'evil.example.com',
      'homefy.myshopify.com.evil.com',
      'https://homefy.myshopify.com',
    ]) {
      expect(
        loadSchedulerConfig({ ...staging, ...REAL_SHOPIFY, SHOPIFY_SHOP_DOMAIN: bad }).shopify,
        bad,
      ).toEqual({ mode: 'off', missing: [] });
    }
  });

  it('em modo fake as variáveis da Shopify são ignoradas (nada real é tocado)', () => {
    const config = loadSchedulerConfig({
      DATABASE_URL: SCHED_DB,
      SHOPIFY_SHOP_DOMAIN: 'homefy.myshopify.com',
      SHOPIFY_TOKEN_READ: 'shpat_token_de_leitura_longo_0123456789',
    });
    expect(config.shopify).toEqual({ mode: 'fake' });
    expect(JSON.stringify(config)).not.toContain('shpat_');
  });

  it('o gravador de fixtures (record) ainda não existe no scheduler', () => {
    expect(schedulerProblems({ DATABASE_URL: SCHED_DB, CONNECTORS_MODE: 'record' })).toEqual([
      'CONNECTORS_MODE=record ainda não é suportado pelo alfred-scheduler: o gravador de fixtures só existe a partir do M6',
    ]);
  });

  it('parâmetros do catálogo são configuração, com limites', () => {
    expect(
      loadSchedulerConfig({
        DATABASE_URL: SCHED_DB,
        CATALOG_PAGE_SIZE: '10',
        CATALOG_RECONCILE_AT: '04:30',
        CATALOG_MAX_REMOVED_RATIO: '0.2',
      }).catalog,
    ).toEqual({ pageSize: 10, reconcileAt: '04:30', maxRemovedRatio: 0.2 });
    for (const [name, bad] of [
      ['CATALOG_PAGE_SIZE', '0'],
      ['CATALOG_PAGE_SIZE', '251'],
      ['CATALOG_PAGE_SIZE', 'x'],
      ['CATALOG_RECONCILE_AT', '3am'],
      ['CATALOG_RECONCILE_AT', '24:00'],
      ['CATALOG_MAX_REMOVED_RATIO', '0'],
      ['CATALOG_MAX_REMOVED_RATIO', '1.5'],
    ] as const) {
      expect(
        schedulerProblems({ DATABASE_URL: SCHED_DB, [name]: bad }),
        `${name}=${bad}`,
      ).toHaveLength(1);
    }
  });

  it('parâmetros do orquestrador são configuração, com limites (e padrões do §7.3: varredura de 1 minuto, proposta por 24 h)', () => {
    expect(loadSchedulerConfig({ DATABASE_URL: SCHED_DB }).orchestrator).toEqual({
      sweepIntervalSeconds: 60,
      proposalTtlHours: 24,
    });
    expect(
      loadSchedulerConfig({
        DATABASE_URL: SCHED_DB,
        ORCHESTRATOR_SWEEP_SECONDS: '30',
        PROPOSAL_TTL_HOURS: '48',
      }).orchestrator,
    ).toEqual({ sweepIntervalSeconds: 30, proposalTtlHours: 48 });
    for (const [name, bad] of [
      ['ORCHESTRATOR_SWEEP_SECONDS', '4'],
      ['ORCHESTRATOR_SWEEP_SECONDS', '3601'],
      ['ORCHESTRATOR_SWEEP_SECONDS', 'x'],
      ['PROPOSAL_TTL_HOURS', '0'],
      ['PROPOSAL_TTL_HOURS', '169'],
      ['PROPOSAL_TTL_HOURS', '1.5'],
    ] as const) {
      expect(schedulerProblems({ DATABASE_URL: SCHED_DB, [name]: bad }), `${name}=${bad}`).toEqual([
        `${name} deve ser um inteiro entre ${name === 'PROPOSAL_TTL_HOURS' ? '1 e 168' : '5 e 3600'}`,
      ]);
    }
  });

  it('INV-001 · credencial de escrita no ambiente derruba o boot', () => {
    expect(schedulerProblems({ DATABASE_URL: SCHED_DB, SHOPIFY_TOKEN_WRITE: 'x' })).toEqual([
      'credencial de escrita no ambiente do alfred-scheduler (INV-001): SHOPIFY_TOKEN_WRITE. Só o alfred-executor recebe variáveis terminadas em _WRITE',
    ]);
  });

  it('fuso inválido e senha do banco: a mensagem nunca repete o valor', () => {
    const problems = schedulerProblems({
      DATABASE_URL: 'mysql://u:SENHA-SECRETA@h/d',
      TZ_STORE: 'Marte/Olimpo',
    });
    expect(problems.join('\n')).not.toContain('SENHA-SECRETA');
    expect(problems).toContain('TZ_STORE deve ser um fuso IANA válido (ex.: America/Denver)');
  });
});

describe('alfred migrate', () => {
  const ADMIN = 'postgres://postgres:senha-do-admin@db:5432/homefy';
  const passwords = {
    DB_PASSWORD_API_RW: 'api-rw-senha-longa',
    DB_PASSWORD_AGENTS_RW: 'agents-rw-senha-longa',
    DB_PASSWORD_EXECUTOR_RW: 'executor-rw-senha-longa',
    DB_PASSWORD_SCHEDULER_RW: 'scheduler-rw-senha-longa',
    DB_PASSWORD_UPDATER_RW: 'updater-rw-senha-longa',
  };
  const migrateProblems = (env: Record<string, string | undefined>): readonly string[] => {
    try {
      loadMigrateConfig(env);
    } catch (error) {
      if (error instanceof ConfigError) return error.problems;
      throw error;
    }
    return [];
  };

  it('a variável de cada papel é DB_PASSWORD_<PAPEL>', () => {
    expect(rolePasswordVariable('api_rw')).toBe('DB_PASSWORD_API_RW');
    expect(rolePasswordVariable('scheduler_rw')).toBe('DB_PASSWORD_SCHEDULER_RW');
  });

  it('com a conexão do administrador e as cinco senhas (M11: updater_rw), carrega', () => {
    const config = loadMigrateConfig({ MIGRATE_DATABASE_URL: ADMIN, ...passwords });
    expect(config.databaseUrl).toBe(ADMIN);
    expect(config.rolePasswords).toEqual({
      api_rw: 'api-rw-senha-longa',
      agents_rw: 'agents-rw-senha-longa',
      executor_rw: 'executor-rw-senha-longa',
      scheduler_rw: 'scheduler-rw-senha-longa',
      updater_rw: 'updater-rw-senha-longa',
    });
  });

  it('lista TUDO o que falta, sem repetir valor algum', () => {
    const problems = migrateProblems({
      MIGRATE_DATABASE_URL: 'mysql://root:SENHA-SECRETA@h/d',
      DB_PASSWORD_API_RW: 'curta',
    });
    expect(problems).toEqual([
      'MIGRATE_DATABASE_URL deve ser uma URL postgres://… válida',
      'DB_PASSWORD_API_RW deve ter ao menos 12 caracteres',
      'DB_PASSWORD_AGENTS_RW é obrigatória (senha do papel agents_rw)',
      'DB_PASSWORD_EXECUTOR_RW é obrigatória (senha do papel executor_rw)',
      'DB_PASSWORD_SCHEDULER_RW é obrigatória (senha do papel scheduler_rw)',
      'DB_PASSWORD_UPDATER_RW é obrigatória (senha do papel updater_rw)',
    ]);
    expect(problems.join('\n')).not.toContain('SENHA-SECRETA');
    expect(problems.join('\n')).not.toContain('curta');
  });

  it('a conexão do administrador é obrigatória (e não se confunde com DATABASE_URL, que é de um papel)', () => {
    expect(migrateProblems({ ...passwords, DATABASE_URL: ADMIN })).toEqual([
      'MIGRATE_DATABASE_URL é obrigatória (conexão do administrador do banco)',
    ]);
  });

  it('INV-001 · credencial de escrita no ambiente da migração derruba o boot', () => {
    expect(
      migrateProblems({ MIGRATE_DATABASE_URL: ADMIN, ...passwords, SHOPIFY_TOKEN_WRITE: 'x' }),
    ).toEqual([
      'credencial de escrita no ambiente do alfred-migrate (INV-001): SHOPIFY_TOKEN_WRITE. Só o alfred-executor recebe variáveis terminadas em _WRITE',
    ]);
  });

  it('NODE_ENV=production exige ALFRED_ENV declarado, como nos outros processos', () => {
    expect(
      migrateProblems({ NODE_ENV: 'production', MIGRATE_DATABASE_URL: ADMIN, ...passwords }),
    ).toEqual([
      'ALFRED_ENV é obrigatória quando NODE_ENV=production (local, staging ou production)',
    ]);
  });
});

describe('o portão Google do domínio do Jarvis (M13, ADR-056; INV-007, INV-011, INV-013)', () => {
  const staging = { NODE_ENV: 'production', ALFRED_ENV: 'staging', DATABASE_URL: DB };
  const stagingReal = { ...staging, ...stagingBits, CONNECTORS_MODE: 'real' };
  const PUBLIC = 'https://jarvis-staging.example.com';
  const ID = '1234567890-abcdefghij.apps.googleusercontent.com';
  const SECRET_VALUE = ['GOCSPX', 'x'.repeat(28)].join('-');
  const withGate = { ...stagingReal, JARVIS_PUBLIC_ORIGIN: PUBLIC };

  it('sem JARVIS_PUBLIC_ORIGIN o domínio não existe: nada de portão, nenhuma integração no relatório', () => {
    const { accessGate, integrations } = loadApiConfig(stagingReal);
    expect(accessGate).toMatchObject({
      publicOrigin: null,
      host: null,
      credentials: null,
      idp: null,
    });
    expect(integrations.some((i) => i.integration === 'access_gate')).toBe(false);
  });

  it('com o domínio e sem credencial a integração fica DESLIGADA e a API sobe (boot degradado)', () => {
    const { accessGate, integrations } = loadApiConfig(withGate);
    expect(accessGate).toMatchObject({
      publicOrigin: PUBLIC,
      host: 'jarvis-staging.example.com',
      redirectUri: `${PUBLIC}/auth/google/callback`,
      credentials: null,
    });
    expect(integrations.find((i) => i.integration === 'access_gate')).toMatchObject({
      state: 'off',
      missing: ['google_login.client_id', 'google_login.client_secret'],
    });
  });

  it('com o ID e a chave e conectores reais, os endereços são os FIXADOS do Google (nunca os do ambiente)', () => {
    const { accessGate, integrations } = loadApiConfig({
      ...withGate,
      GOOGLE_LOGIN_CLIENT_ID: ID,
      GOOGLE_LOGIN_CLIENT_SECRET: SECRET_VALUE,
    });
    expect(accessGate.credentials).toEqual({ clientId: ID, clientSecret: SECRET_VALUE });
    expect(accessGate.idp).toEqual({
      issuers: ['https://accounts.google.com', 'accounts.google.com'],
      discovery: 'https://accounts.google.com/.well-known/openid-configuration',
      authorization: 'https://accounts.google.com/o/oauth2/v2/auth',
      token: 'https://oauth2.googleapis.com/token',
      jwks: 'https://www.googleapis.com/oauth2/v3/certs',
      simulated: false,
    });
    expect(integrations.find((i) => i.integration === 'access_gate')).toMatchObject({
      state: 'on',
      simulated: false,
    });
  });

  it('INV-013 · o Google falso só existe com conectores falsos: com `real` o boot recusa a variável', () => {
    expect(
      problemsOf({
        ...withGate,
        GOOGLE_LOGIN_CLIENT_ID: ID,
        GOOGLE_LOGIN_CLIENT_SECRET: SECRET_VALUE,
        GOOGLE_LOGIN_FAKE_URL: 'http://127.0.0.1:4180',
      }),
    ).toEqual(['GOOGLE_LOGIN_FAKE_URL só vale com CONNECTORS_MODE=fake (INV-013)']);
  });

  it('em desenvolvimento, sem o Google falso o login fica desligado (nunca fala com o Google de verdade)', () => {
    const { accessGate, integrations } = loadApiConfig({
      DATABASE_URL: DB,
      JARVIS_PUBLIC_ORIGIN: 'https://jarvis.exemplo.test',
      GOOGLE_LOGIN_CLIENT_ID: ID,
      GOOGLE_LOGIN_CLIENT_SECRET: SECRET_VALUE,
    });
    expect(accessGate.idp).toBeNull();
    expect(accessGate.credentials).toBeNull();
    expect(integrations.find((i) => i.integration === 'access_gate')?.detail).toContain(
      'GOOGLE_LOGIN_FAKE_URL',
    );
  });

  it('o Google falso recusa endereço com caminho ou credencial', () => {
    for (const bad of ['http://127.0.0.1:4180/x', 'http://u:p@127.0.0.1:4180', 'ftp://x']) {
      expect(
        problemsOf({
          DATABASE_URL: DB,
          JARVIS_PUBLIC_ORIGIN: 'https://jarvis.exemplo.test',
          GOOGLE_LOGIN_CLIENT_ID: ID,
          GOOGLE_LOGIN_CLIENT_SECRET: SECRET_VALUE,
          GOOGLE_LOGIN_FAKE_URL: bad,
        }),
        bad,
      ).toHaveLength(1);
    }
  });

  it('um ID fora do formato ou uma chave curta desligam a integração, com a frase certa', () => {
    const base = {
      ...withGate,
      GOOGLE_LOGIN_CLIENT_ID: ID,
      GOOGLE_LOGIN_CLIENT_SECRET: SECRET_VALUE,
    };
    const badId = loadApiConfig({ ...base, GOOGLE_LOGIN_CLIENT_ID: 'https://evil.example/x' });
    expect(badId.accessGate.credentials).toBeNull();
    expect(badId.integrations.find((i) => i.integration === 'access_gate')?.detail).toContain(
      'apps.googleusercontent.com',
    );
    const shortSecret = loadApiConfig({ ...base, GOOGLE_LOGIN_CLIENT_SECRET: 'curta' });
    expect(shortSecret.accessGate.credentials).toBeNull();
  });

  it('a validade padrão do cookie é 480 min e aceita de 15 a 1440', () => {
    expect(loadApiConfig(stagingReal).accessGate.sessionMinutesDefault).toBe(480);
    expect(
      loadApiConfig({ ...stagingReal, ACCESS_GATE_SESSION_MINUTES: '60' }).accessGate
        .sessionMinutesDefault,
    ).toBe(60);
    for (const bad of ['14', '1441', 'x', '1.5']) {
      expect(problemsOf({ ...stagingReal, ACCESS_GATE_SESSION_MINUTES: bad }), bad).toEqual([
        'ACCESS_GATE_SESSION_MINUTES deve ser um inteiro entre 15 e 1440',
      ]);
    }
  });

  it('o resumo do boot nunca traz o ID nem a chave (INV-008)', () => {
    const config = loadApiConfig({
      ...withGate,
      GOOGLE_LOGIN_CLIENT_ID: ID,
      GOOGLE_LOGIN_CLIENT_SECRET: SECRET_VALUE,
    });
    const text = JSON.stringify(describeConfig(config));
    expect(text).not.toContain(SECRET_VALUE);
    expect(text).not.toContain(ID);
    expect(text).toContain('conectado');
  });
});
