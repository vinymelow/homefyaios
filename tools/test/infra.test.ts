/**
 * A infraestrutura como código (T-009) também obedece às regras do registro de invariantes. Estes testes leem os
 * arquivos REAIS de `infra/` e das imagens e falham se alguém afrouxar uma delas:
 *   INV-001  só o executor recebe variáveis *_WRITE, e só no modelo de segredos dele; o gerador local não cria nenhuma (o vídeo e o R2
 *            do M5 incluídos: o executor sobe sem as chaves e se recusa a gerar);
 *   INV-008  segredos só em modelos com <placeholders>; o gerador local nunca imprime um valor;
 *   INV-013  local usa conectores falsos, e a Shopify falsa de rede (ADR-037) não existe na produção;
 *   INV-017  a injeção de eventos de teste só existe na camada de testes de ponta a ponta;
 *   INV-024  imagens fixadas por digest, contêineres sem root e sem capacidades, banco sem porta publicada.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parse } from 'yaml';
import { afterAll, describe, expect, it } from 'vitest';
import { REPO_ROOT } from './helpers';

const INFRA = join(REPO_ROOT, 'infra');
const read = (path: string): string => readFileSync(join(REPO_ROOT, path), 'utf8');

interface Service {
  image?: string;
  ports?: string[];
  environment?: Record<string, string>;
  env_file?: ({ path: string } | string)[];
  read_only?: boolean;
  cap_drop?: string[];
  security_opt?: string[];
  network_mode?: string;
  [key: string]: unknown;
}
const compose = (file: string): { services: Record<string, Service> } =>
  parse(read(`infra/${file}`), { merge: true }) as { services: Record<string, Service> };

const COMPOSE_FILES = [
  'compose.yml',
  'compose.fake.yml',
  'compose.local.yml',
  'compose.e2e.yml',
  'compose.prod.yml',
];
/** O único arquivo que pode (e deve) ter a credencial de escrita: o modelo do executor (INV-001). */
const EXECUTOR_EXAMPLE = 'infra/secrets/executor.env.example';
const DOCKERFILES = ['apps/alfred/Dockerfile', 'apps/jarvis/Dockerfile'];
const EXAMPLES = readdirSync(join(INFRA, 'secrets')).filter((f) => f.endsWith('.env.example'));

const hasDocker = (): boolean => {
  try {
    execFileSync('docker', ['compose', 'version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
};

describe('INV-001 · nenhuma credencial de escrita fora do executor', () => {
  it('nenhum arquivo de infra nem Dockerfile, exceto o modelo do executor, cita variável terminada em _WRITE', () => {
    const files = [
      ...COMPOSE_FILES.map((f) => `infra/${f}`),
      ...EXAMPLES.map((f) => `infra/secrets/${f}`).filter((f) => f !== EXECUTOR_EXAMPLE),
      ...DOCKERFILES,
      'infra/scripts/init-secrets.mjs',
      'infra/Caddyfile',
    ];
    for (const file of files) {
      expect(read(file), file).not.toMatch(/\b[A-Z][A-Z0-9_]*_WRITE\b/);
    }
  });

  it('o modelo do executor liga DUAS credenciais de escrita: o app só de escrita da Shopify (Q-06) e a chave da Evolution (X3)', () => {
    const lines = read(EXECUTOR_EXAMPLE)
      .split('\n')
      .filter((l) => /^[A-Z][A-Z0-9_]*_WRITE=/.test(l));
    expect(lines).toEqual([
      'SHOPIFY_TOKEN_WRITE=<token-de-escrita-da-shopify>',
      'EVOLUTION_API_KEY_WRITE=<chave-da-api-da-evolution>',
    ]);
    // e o token de leitura é OUTRO (um app só carregaria todos os escopos no mesmo token)
    expect(read(EXECUTOR_EXAMPLE)).toMatch(/^SHOPIFY_TOKEN_READ=<token-de-leitura-da-shopify>$/m);
  });

  it('o modelo do executor traz as credenciais de escrita do vídeo (M5) DESLIGADAS: o executor sobe sem elas e se recusa a gerar (INV-011)', () => {
    const text = read(EXECUTOR_EXAMPLE);
    const commented = (names: RegExp): string[] =>
      text
        .split('\n')
        .filter((l) => names.test(l))
        .map((l) => l.slice(2, l.indexOf('=')));
    // a Kling pede as DUAS chaves, o Veo uma, e o R2 um par de escrita: só estas, e só comentadas
    expect(commented(/^# [A-Z][A-Z0-9_]*_WRITE=/)).toEqual([
      'KLING_API_KEY_WRITE',
      'KLING_API_SECRET_WRITE',
      'VEO_API_KEY_WRITE',
      'R2_ACCESS_KEY_WRITE',
      'R2_SECRET_KEY_WRITE',
    ]);
    // sem VIDEO_PROVIDER, nenhuma variável de vídeo nem de armazenamento vale: nada pede o provedor, e o X5 recusa cada pedido liberado
    expect(text).toMatch(/^# VIDEO_PROVIDER=kling/m);
    expect(text).not.toMatch(/^(VIDEO_PROVIDER|KLING_|VEO_|R2_|X5_)[A-Z_]*=/m);
    // e o aviso do que o dono faz antes de ligar: licença (P3) e os três tetos
    expect(text).toContain('commercial_use_ok');
    for (const cap of [
      'ai.video_max_cents',
      'ai.daily_cap_cents',
      'ai.cost_per_product_cap_micros',
    ]) {
      expect(text, cap).toContain(cap);
    }
  });

  it('o R2 tem dois tokens: o de ESCRITA só no executor e o de LEITURA só no api (G-106)', () => {
    const optional = (file: string): string[] =>
      read(`infra/secrets/${file}`)
        .split('\n')
        .filter((l) => /^# [A-Z][A-Z0-9_]*=/.test(l))
        .map((l) => l.slice(2, l.indexOf('=')));
    expect(optional('api.env.example').filter((v) => v.startsWith('R2_'))).toEqual([
      'R2_ENDPOINT',
      'R2_BUCKET',
      'R2_ACCESS_KEY_READ',
      'R2_SECRET_KEY_READ',
    ]);
    expect(optional('executor.env.example').filter((v) => v.startsWith('R2_'))).toEqual([
      'R2_ENDPOINT',
      'R2_BUCKET',
      'R2_ACCESS_KEY_WRITE',
      'R2_SECRET_KEY_WRITE',
    ]);
    // os agentes com LLM e o agendador não sabem que existe provedor de vídeo nem armazenamento (INV-001, INV-004)
    for (const other of ['agents', 'scheduler', 'jarvis']) {
      expect(
        optional(`${other}.env.example`).filter((v) => /^(VIDEO_|KLING_|VEO_|R2_|X5_)/.test(v)),
        `${other}.env.example`,
      ).toEqual([]);
    }
  });

  it('cada processo recebe só o seu arquivo de segredos (o api não vê a senha do administrador)', () => {
    const { services } = compose('compose.yml');
    const envFiles = (name: string): string[] =>
      (services[name]?.env_file ?? []).map((e) => (typeof e === 'string' ? e : e.path));
    expect(envFiles('alfred-api')).toEqual(['${SECRETS_DIR:-secrets}/api.env']);
    expect(envFiles('alfred-scheduler')).toEqual(['${SECRETS_DIR:-secrets}/scheduler.env']);
    expect(envFiles('alfred-agents')).toEqual(['${SECRETS_DIR:-secrets}/agents.env']);
    expect(envFiles('alfred-executor')).toEqual(['${SECRETS_DIR:-secrets}/executor.env']);
    expect(envFiles('jarvis')).toEqual(['${SECRETS_DIR:-secrets}/jarvis.env']);
    expect(envFiles('migrate')).toEqual(['${SECRETS_DIR:-secrets}/migrate.env']);
    expect(envFiles('postgres')).toEqual(['${SECRETS_DIR:-secrets}/postgres.env']);
    expect(envFiles('alfred-updater')).toEqual(['${SECRETS_DIR:-secrets}/updater.env']);
  });

  it('os modelos de segredo não vazam variáveis de um processo para o outro', () => {
    const vars = (name: string): string[] =>
      read(`infra/secrets/${name}.env.example`)
        .split('\n')
        .filter((l) => /^[A-Z][A-Z0-9_]*=/.test(l))
        .map((l) => l.split('=')[0] as string);

    expect(vars('jarvis')).toEqual(['ALFRED_INTERNAL_URL']);
    for (const name of ['api', 'scheduler', 'agents', 'executor']) {
      for (const v of vars(name)) {
        expect(v, `${name}.env.example`).not.toMatch(
          /^(MIGRATE_DATABASE_URL|DB_PASSWORD_|POSTGRES_)/,
        );
      }
    }
    expect(vars('scheduler')).not.toContain('SESSION_SECRET');
    // O executor recebe a senha do papel dele, as DUAS credenciais da loja, a Evolution de escrita e o número do dono, e os
    // parâmetros do laço: nada de modelo de linguagem, de sessão nem de assinatura de webhook (INV-001, §4.2).
    expect(vars('executor')).toEqual([
      'NODE_ENV',
      'ALFRED_ENV',
      'LOG_LEVEL',
      'DATABASE_URL',
      'TZ_STORE',
      'TZ_OPERATOR',
      'CONNECTORS_MODE',
      'SHOPIFY_SHOP_DOMAIN',
      'SHOPIFY_API_VERSION',
      'SHOPIFY_TOKEN_READ',
      'SHOPIFY_TOKEN_WRITE',
      'EVOLUTION_URL',
      'EVOLUTION_INSTANCE',
      'EVOLUTION_API_KEY_WRITE',
      'OPERATOR_WHATSAPP',
    ]);
    for (const other of ['api', 'agents', 'jarvis']) {
      expect(vars(other), `${other}.env.example`).not.toContain('SHOPIFY_TOKEN_WRITE');
      expect(vars(other), `${other}.env.example`).not.toContain('EVOLUTION_API_KEY_WRITE');
    }
    // A API só RECEBE o WhatsApp: o número do dono e o segredo do webhook (INV-001, INV-025). Nenhuma outra variável da Evolution.
    expect(vars('api')).toEqual(
      expect.arrayContaining(['OPERATOR_WHATSAPP', 'EVOLUTION_WEBHOOK_SECRET']),
    );
    expect(vars('api').filter((v) => v.startsWith('EVOLUTION_'))).toEqual([
      'EVOLUTION_WEBHOOK_SECRET',
    ]);
    // Os agentes com LLM e o scheduler não sabem que o WhatsApp existe (INV-001, INV-004).
    for (const other of ['agents', 'scheduler']) {
      expect(
        vars(other).filter((v) => /^(EVOLUTION_|OPERATOR_WHATSAPP|ULTRAVOX_)/.test(v)),
        `${other}.env.example`,
      ).toEqual([]);
    }
    // O alfred-agents recebe a senha do papel dele, a chave da Anthropic e parâmetros: NADA de plataforma (INV-001, §4.2).
    expect(vars('agents')).toEqual([
      'NODE_ENV',
      'ALFRED_ENV',
      'LOG_LEVEL',
      'DATABASE_URL',
      'TZ_STORE',
      'TZ_OPERATOR',
      'CONNECTORS_MODE',
      'ANTHROPIC_API_KEY',
    ]);
    expect(vars('migrate')).toEqual(
      expect.arrayContaining([
        'MIGRATE_DATABASE_URL',
        'DB_PASSWORD_API_RW',
        'DB_PASSWORD_AGENTS_RW',
        'DB_PASSWORD_EXECUTOR_RW',
        'DB_PASSWORD_SCHEDULER_RW',
      ]),
    );
    // o api conecta como api_rw e o scheduler como scheduler_rw, nunca como administrador
    expect(read('infra/secrets/api.env.example')).toMatch(/DATABASE_URL=postgres:\/\/api_rw:/);
    expect(read('infra/secrets/scheduler.env.example')).toMatch(
      /DATABASE_URL=postgres:\/\/scheduler_rw:/,
    );
    expect(read('infra/secrets/agents.env.example')).toMatch(
      /DATABASE_URL=postgres:\/\/agents_rw:/,
    );
    expect(read(EXECUTOR_EXAMPLE)).toMatch(/DATABASE_URL=postgres:\/\/executor_rw:/);
  });
});

describe('INV-013 e INV-017 · ambientes', () => {
  it('a injeção de eventos de teste só existe em compose.e2e.yml', () => {
    for (const file of COMPOSE_FILES) {
      const mentions = /ALLOW_TEST_INJECTION/.test(read(`infra/${file}`));
      expect(mentions, file).toBe(file === 'compose.e2e.yml');
    }
    for (const file of EXAMPLES) {
      expect(read(`infra/secrets/${file}`), file).not.toMatch(/ALLOW_TEST_INJECTION/);
    }
    expect(
      compose('compose.e2e.yml').services['alfred-api']?.environment?.ALLOW_TEST_INJECTION,
    ).toBe('1');
  });

  it('os modelos de produção pedem conectores reais e ambiente de produção (nada de local)', () => {
    const api = read('infra/secrets/api.env.example');
    expect(api).toMatch(/^CONNECTORS_MODE=real$/m);
    expect(api).toMatch(/^ALFRED_ENV=production$/m);
    const agents = read('infra/secrets/agents.env.example');
    expect(agents).toMatch(/^CONNECTORS_MODE=real$/m);
    expect(agents).toMatch(/^ALFRED_ENV=production$/m);
    const executor = read(EXECUTOR_EXAMPLE);
    expect(executor).toMatch(/^CONNECTORS_MODE=real$/m);
    expect(executor).toMatch(/^ALFRED_ENV=production$/m);
    expect(read('infra/secrets/scheduler.env.example')).toMatch(
      /^HEALTHCHECKS_PING_URL=https:\/\//m,
    );
  });
});

describe('INV-013 · a Shopify falsa de rede só em desenvolvimento e testes (ADR-037)', () => {
  it('o serviço mora só em compose.fake.yml (o e2e só publica a porta dele): nunca na base nem na produção', () => {
    expect(compose('compose.yml').services['fake-shopify']).toBeUndefined();
    expect(compose('compose.prod.yml').services['fake-shopify']).toBeUndefined();
    expect(compose('compose.local.yml').services['fake-shopify']).toBeUndefined();
    const fake = compose('compose.fake.yml').services['fake-shopify'] as Service;
    expect(fake.command).toEqual(['node', 'dist/main.fake-shopify.js']);
    expect(fake.env_file).toEqual([{ path: '${SECRETS_DIR:-secrets}/fake-shopify.env' }]);
    // a única coisa do serviço no e2e é a porta, só em 127.0.0.1
    expect(compose('compose.e2e.yml').services['fake-shopify']).toEqual({
      ports: ['127.0.0.1:${E2E_FAKE_SHOPIFY_PORT:-4110}:4010'],
    });
  });

  it('quem usa a loja só sobe depois que ela responde (o scheduler lê, o executor lê e escreve)', () => {
    const { services } = compose('compose.fake.yml');
    expect(services['alfred-scheduler']?.depends_on).toMatchObject({
      'fake-shopify': { condition: 'service_healthy' },
    });
    expect(services['alfred-executor']?.depends_on).toMatchObject({
      'fake-shopify': { condition: 'service_healthy' },
    });
  });

  it('nenhum modelo de segredo (homologação e produção) cita a loja falsa', () => {
    for (const file of EXAMPLES) {
      expect(read(`infra/secrets/${file}`), file).not.toMatch(/SHOPIFY_FAKE_URL|FAKE_SHOPIFY/);
    }
  });

  it('a loja falsa tem o mesmo endurecimento das outras imagens: somente leitura, sem capacidades, sem novos privilégios', () => {
    const base = compose('compose.yml').services['alfred-api'] as Service;
    const fake = compose('compose.fake.yml').services['fake-shopify'] as Service;
    expect(fake.image).toBe(base.image);
    expect(fake.read_only).toBe(true);
    expect(fake.cap_drop).toEqual(['ALL']);
    expect(fake.security_opt).toEqual(['no-new-privileges:true']);
    expect(fake.tmpfs).toEqual(base.tmpfs);
  });
});

describe('INV-013 · as plataformas falsas de rede (Evolution, Ultravox, provedor de vídeo e R2) só em desenvolvimento e testes (ADR-039, ADR-040, ADR-041)', () => {
  const FAKES = [
    {
      name: 'fake-evolution',
      entry: 'main.fake-evolution',
      env: 'fake-evolution.env',
      port: 4020,
      e2e: 4120,
    },
    {
      name: 'fake-ultravox',
      entry: 'main.fake-ultravox',
      env: 'fake-ultravox.env',
      port: 4030,
      e2e: 4130,
    },
    {
      name: 'fake-video',
      entry: 'main.fake-video',
      env: 'fake-video.env',
      port: 4040,
      e2e: 4140,
    },
    {
      name: 'fake-r2',
      entry: 'main.fake-r2',
      env: 'fake-r2.env',
      port: 4050,
      e2e: 4150,
    },
    {
      name: 'fake-winninghunter',
      entry: 'main.fake-winninghunter',
      env: 'fake-winninghunter.env',
      port: 4060,
      e2e: 4160,
    },
    {
      name: 'fake-meta',
      entry: 'main.fake-meta',
      env: 'fake-meta.env',
      port: 4070,
      e2e: 4170,
    },
    // M15 (T-1611): a Meta das DMs; o executor (o X6) envia por ela com o adaptador de verdade.
    {
      name: 'fake-meta-social',
      entry: 'main.fake-meta-social',
      env: 'fake-meta-social.env',
      port: 4090,
      e2e: 4191,
    },
  ] as const;

  it.each(FAKES)(
    '$name mora só em compose.fake.yml (o e2e só publica a porta, em 127.0.0.1)',
    (fake) => {
      for (const file of ['compose.yml', 'compose.prod.yml', 'compose.local.yml']) {
        expect(compose(file).services[fake.name], `${file} → ${fake.name}`).toBeUndefined();
      }
      const service = compose('compose.fake.yml').services[fake.name] as Service;
      expect(service.command).toEqual(['node', `dist/${fake.entry}.js`]);
      expect(service.env_file).toEqual([{ path: `\${SECRETS_DIR:-secrets}/${fake.env}` }]);
      expect(compose('compose.e2e.yml').services[fake.name]).toEqual({
        ports: [
          `127.0.0.1:\${E2E_${fake.name.toUpperCase().replaceAll('-', '_')}_PORT:-${fake.e2e}}:${fake.port}`,
        ],
      });
    },
  );

  it.each(FAKES)(
    '$name tem o mesmo endurecimento das outras imagens: somente leitura, sem capacidades, sem novos privilégios',
    (fake) => {
      const base = compose('compose.yml').services['alfred-api'] as Service;
      const service = compose('compose.fake.yml').services[fake.name] as Service;
      expect(service.image).toBe(base.image);
      expect(service.read_only).toBe(true);
      expect(service.cap_drop).toEqual(['ALL']);
      expect(service.security_opt).toEqual(['no-new-privileges:true']);
      expect(service.tmpfs).toEqual(base.tmpfs);
      expect(JSON.stringify(service.healthcheck)).toContain(`127.0.0.1:${fake.port}/healthz`);
    },
  );

  it('o executor só sobe depois da loja, da Evolution, do provedor de vídeo e do R2; o api só espera a Ultravox (a Evolution só entrega quando o teste manda, e o R2 só é lido quando alguém abre um vídeo)', () => {
    const { services } = compose('compose.fake.yml');
    expect(services['alfred-executor']?.depends_on).toEqual({
      'fake-shopify': { condition: 'service_healthy' },
      'fake-evolution': { condition: 'service_healthy' },
      'fake-video': { condition: 'service_healthy' },
      'fake-r2': { condition: 'service_healthy' },
      'fake-meta': { condition: 'service_healthy' },
      'fake-meta-social': { condition: 'service_healthy' },
    });
    // A ingestão (M6) lê a Meta falsa: o scheduler só sobe depois dela, como depois da loja.
    expect(services['alfred-scheduler']?.depends_on).toEqual({
      'fake-shopify': { condition: 'service_healthy' },
      'fake-meta': { condition: 'service_healthy' },
    });
    expect(services['alfred-api']?.depends_on).toEqual({
      'fake-ultravox': { condition: 'service_healthy' },
    });
    // A descoberta (M5a): quem busca no WinningHunter falso é o `alfred-agents`, o único com a credencial de leitura (G-158).
    expect(services['alfred-agents']?.depends_on).toEqual({
      'fake-winninghunter': { condition: 'service_healthy' },
    });
  });

  it('o e2e liga o ritmo de teste do enviador e desliga o horário silencioso, só no e2e (nunca na base nem na produção)', () => {
    const e2e = compose('compose.e2e.yml').services;
    expect((e2e['alfred-api'] as Service).environment).toMatchObject({
      CHANNELS_QUIET_HOURS_OVERRIDE: 'off',
    });
    expect((e2e['alfred-executor'] as Service).environment).toMatchObject({
      X3_MIN_GAP_MS: '0',
      X5_POLL_SECONDS: '1',
      X5_SWEEP_SECONDS: '5',
    });
    for (const file of [
      'compose.yml',
      'compose.prod.yml',
      'compose.local.yml',
      'compose.fake.yml',
    ]) {
      expect(JSON.stringify(compose(file)), file).not.toMatch(
        /CHANNELS_QUIET_HOURS_OVERRIDE|X3_MIN_GAP_MS|X5_POLL_SECONDS/,
      );
    }
  });

  it('nenhum modelo de segredo (homologação e produção) cita as plataformas falsas', () => {
    for (const file of EXAMPLES) {
      expect(read(`infra/secrets/${file}`), file).not.toMatch(
        /EVOLUTION_FAKE_URL|FAKE_EVOLUTION|ULTRAVOX_FAKE_URL|FAKE_ULTRAVOX|VIDEO_FAKE_URL|FAKE_VIDEO|FAKE_R2/,
      );
    }
  });
});

describe('P3 · a licença da Kling só é confirmada numa CÓPIA dos recursos, e só no e2e (ADR-041, pontos 5 e 14)', () => {
  interface Licensing {
    confirmKlingLicense(text: string): string;
    assertSafeTarget(dir: string): string;
    prepareLicensedResources(dir: string): string;
  }
  const script = async (): Promise<Licensing> =>
    (await import(
      pathToFileURL(join(INFRA, 'scripts', 'licensed-resources.mjs')).href
    )) as Licensing;
  const catalog = (text: string): Record<string, { commercial_use_ok: boolean }> =>
    (parse(text) as { providers: Record<string, { commercial_use_ok: boolean }> }).providers;
  const FILE = 'knowledge/ops/video-providers.yaml';
  const dirs: string[] = [];
  afterAll(() => {
    for (const d of dirs) rmSync(d, { recursive: true, force: true });
  });

  it('confirma só a entrada da Kling: o Veo e a falsa ficam como estão, e o resto do arquivo não muda', async () => {
    const { confirmKlingLicense } = await script();
    const text = [
      'providers:',
      '  kling:',
      '    commercial_use_ok: false # TODO(owner)',
      '    max_seconds: 10',
      '  veo:',
      '    commercial_use_ok: false',
      '  fake:',
      '    commercial_use_ok: true',
      '',
    ].join('\n');
    const licensed = confirmKlingLicense(text);
    expect(catalog(licensed)).toEqual({
      kling: { commercial_use_ok: true, max_seconds: 10 },
      veo: { commercial_use_ok: false },
      fake: { commercial_use_ok: true },
    });
    expect(licensed.split('\n').filter((l, i) => l !== text.split('\n')[i])).toHaveLength(1);
    // se o dono já confirmou no repositório, a cópia sai igual
    expect(confirmKlingLicense(licensed)).toBe(licensed);
    // arquivo de outra forma: recusa, em vez de uma cópia que não diz o que se pensa
    expect(() => confirmKlingLicense('providers:\n  kling:\n    max_seconds: 10\n')).toThrow(
      /commercial_use_ok/,
    );
    expect(() => confirmKlingLicense(text.replace('kling:', 'klang:'))).toThrow(
      /commercial_use_ok/,
    );
  });

  it('a cópia leva os quatro recursos que a Alfred lê, difere do repositório SÓ na licença da Kling e da Dreamina, e o arquivo do repositório não é tocado', async () => {
    const { prepareLicensedResources } = await script();
    const before = read(FILE);
    const dir = mkdtempSync(join(tmpdir(), 'homefy-resources-'));
    dirs.push(dir);
    const target = join(dir, 'resources');
    prepareLicensedResources(target);

    for (const path of [
      'knowledge',
      '.claude/agents',
      '.claude/skills',
      '.claude/prompts.lock.json',
    ]) {
      expect(existsSync(join(target, path)), path).toBe(true);
    }
    const copy = readFileSync(join(target, FILE), 'utf8');
    const original = catalog(before);
    const licensed = catalog(copy);
    // A Kling (o `fake-video`) e a Dreamina (a CLI falsa, M11): as duas que o e2e gera; o resto igual.
    for (const provider of ['kling', 'dreamina'] as const) {
      expect(licensed[provider]?.commercial_use_ok, provider).toBe(true);
      expect({ ...licensed[provider], commercial_use_ok: undefined }).toEqual({
        ...original[provider],
        commercial_use_ok: undefined,
      });
    }
    expect({ ...licensed, kling: undefined, dreamina: undefined }).toEqual({
      ...original,
      kling: undefined,
      dreamina: undefined,
    });
    // o repositório, intacto
    expect(read(FILE)).toBe(before);
    // montar de novo recria a pasta (nada sobra da vez anterior)
    writeFileSync(join(target, 'sobra.txt'), 'x');
    prepareLicensedResources(target);
    expect(existsSync(join(target, 'sobra.txt'))).toBe(false);
  });

  it('a pasta de destino é apagada antes de montar, então o gerador recusa o repositório, o que o contém e os próprios recursos', async () => {
    const { assertSafeTarget } = await script();
    for (const unsafe of [
      REPO_ROOT,
      join(REPO_ROOT, '..'),
      '/',
      join(REPO_ROOT, 'knowledge'),
      join(REPO_ROOT, 'knowledge', 'ops'),
      join(REPO_ROOT, '.claude', 'agents'),
    ]) {
      expect(() => assertSafeTarget(unsafe), unsafe).toThrow(/recuso montar/);
    }
    expect(assertSafeTarget(join(REPO_ROOT, 'e2e', '.run', 'resources'))).toBe(
      join(REPO_ROOT, 'e2e', '.run', 'resources'),
    );
  });

  it('só a camada de e2e monta a cópia (RESOURCES_DIR): a base, o local, as falsas e a produção usam o arquivo do repositório', () => {
    for (const file of COMPOSE_FILES) {
      const mentions = /RESOURCES_DIR/.test(read(`infra/${file}`));
      expect(mentions, file).toBe(file === 'compose.e2e.yml');
    }
    for (const file of EXAMPLES) {
      expect(read(`infra/secrets/${file}`), file).not.toMatch(/RESOURCES_DIR|licensed-resources/);
    }
    // os quatro processos da Alfred que leem o arquivo (e nenhum outro) recebem a MESMA cópia, somente leitura
    const e2e = compose('compose.e2e.yml').services;
    for (const name of ['alfred-api', 'alfred-scheduler', 'alfred-agents', 'alfred-executor']) {
      expect(e2e[name]?.environment, name).toMatchObject({ RESOURCES_DIR: '/resources' });
      expect(e2e[name]?.volumes, name).toEqual([
        expect.stringMatching(/^\$\{E2E_RESOURCES_DIR:\?[^}]+\}:\/resources:ro$/),
      ]);
    }
    for (const name of [
      'jarvis',
      'postgres',
      'fake-video',
      'fake-r2',
      'fake-winninghunter',
      'fake-meta',
    ]) {
      expect(e2e[name]?.volumes, name).toBeUndefined();
    }
  });
});

describe('INV-024 · cadeia de suprimentos e superfície mínima', () => {
  const digest = /@sha256:[0-9a-f]{64}/;

  it('toda imagem de terceiros é fixada por digest (as nossas vêm da tag do commit)', () => {
    for (const file of COMPOSE_FILES) {
      for (const [name, service] of Object.entries(compose(file).services)) {
        if (!service.image) continue;
        const fallback = /\$\{[A-Z_]+:-([^}]+)\}$/.exec(service.image)?.[1] ?? service.image;
        if (fallback.startsWith('homefy/')) continue;
        expect(fallback, `${file} → ${name}`).toMatch(digest);
      }
    }
    for (const file of DOCKERFILES) {
      expect(read(file), file).toMatch(new RegExp(`ARG NODE_IMAGE=node:[^\\s@]+${digest.source}`));
    }
  });

  it('as imagens rodam como o usuário node, nunca como root', () => {
    for (const file of DOCKERFILES) {
      const runtime = read(file).split(/^FROM .* AS runtime$/m)[1] ?? '';
      expect(runtime, file).toMatch(/^USER node$/m);
    }
  });

  it('os contêineres da aplicação: sistema de arquivos só de leitura, sem capacidades, sem novos privilégios', () => {
    const { services } = compose('compose.yml');
    for (const name of [
      'migrate',
      'alfred-api',
      'alfred-scheduler',
      'alfred-agents',
      'alfred-executor',
      'alfred-updater',
      'jarvis',
    ]) {
      const s = services[name] as Service;
      expect(s.read_only, name).toBe(true);
      expect(s.cap_drop, name).toEqual(['ALL']);
      expect(s.security_opt, name).toContain('no-new-privileges:true');
    }
  });

  it('o banco nunca tem porta publicada, exceto a porta de teste em 127.0.0.1', () => {
    for (const file of ['compose.yml', 'compose.local.yml', 'compose.prod.yml']) {
      expect(compose(file).services.postgres?.ports, file).toBeUndefined();
    }
    for (const port of compose('compose.e2e.yml').services.postgres?.ports ?? []) {
      expect(port).toMatch(/^127\.0\.0\.1:/);
    }
  });

  it('toda porta publicada escuta só em 127.0.0.1 (a internet chega pelo Caddy)', () => {
    for (const file of COMPOSE_FILES) {
      for (const [name, service] of Object.entries(compose(file).services)) {
        for (const port of service.ports ?? []) {
          expect(port, `${file} → ${name}`).toMatch(/^127\.0\.0\.1:/);
        }
      }
    }
  });

  it('o Caddy é o único em rede do host e só ele recebe NET_BIND_SERVICE', () => {
    const { services } = compose('compose.prod.yml');
    expect(services.caddy?.network_mode).toBe('host');
    expect(services.caddy?.cap_drop).toEqual(['ALL']);
    expect(services.caddy?.cap_add).toEqual(['NET_BIND_SERVICE']);
    for (const [name, service] of Object.entries(services)) {
      if (name !== 'caddy') expect(service.network_mode, name).toBeUndefined();
    }
  });
});

describe('Caddyfile', () => {
  it('o site público lista exatamente os três prefixos (webhooks Shopify e Evolution, ferramentas de voz) e o caminho exato da Meta social, e responde 404 ao resto', () => {
    const routes = read('infra/caddy/routes.caddy');
    const publicSite = /\(public_site\) \{([\s\S]*?)\n\}\n/.exec(routes)?.[1] ?? '';
    expect(publicSite).toContain(
      '@public path /webhooks/shopify/* /webhooks/evolution/* /voice/tools/* /webhooks/meta/social',
    );
    expect(publicSite).toContain('respond "Not Found" 404');
    expect(publicSite).not.toMatch(/\/api|\/auth/);
  });

  it('o site interno escuta só no IP da Tailscale e só atende origens da faixa da Tailscale', () => {
    expect(read('infra/Caddyfile')).toMatch(/\{\$INTERNAL_HOST\} \{\s+bind \{\$TAILSCALE_IP\}/);
    // G-193: o certificado do nome *.ts.net vem da Tailscale, nunca do Let's Encrypt (que não resolve o nome privado).
    expect(read('infra/Caddyfile')).toMatch(
      /\{\$INTERNAL_HOST\} \{[\s\S]*?tls \{\s+get_certificate tailscale\s+\}/,
    );
    expect(read('infra/caddy/routes.caddy')).toContain(
      '{$TAILNET_RANGES:100.64.0.0/10 fd7a:115c:a1e0::/48}',
    );
  });
});

describe('o Jarvis no domínio (M13; ADR-056)', () => {
  const caddyfile = (): string => read('infra/Caddyfile');
  const routes = (): string => read('infra/caddy/routes.caddy');
  const gateSite = (): string =>
    /\(jarvis_gate_site\) \{([\s\S]*?)\n\}\n/.exec(routes())?.[1] ?? '';

  it('o Caddyfile tem o site do domínio, com valor de reserva: sem a variável a borda NÃO cai (G-193, Q-24)', () => {
    expect(caddyfile()).toMatch(
      /\{\$JARVIS_PUBLIC_HOST:jarvis\.localhost\} \{\s+import jarvis_gate_site\s+\}/,
    );
    // O site do domínio não tem `bind` (escuta em todas as interfaces, como o público) e o certificado é o do Let's Encrypt, sem `tls` especial.
    const block = /\{\$JARVIS_PUBLIC_HOST[^}]*\} \{([\s\S]*?)\n\}/.exec(caddyfile())?.[1] ?? '';
    expect(block).not.toMatch(/\bbind\b|get_certificate|\btls\b/);
  });

  it('o portão: as quatro rotas abertas, a conferência antes de rotear, o limite de corpo e os cabeçalhos', () => {
    const site = gateSite();
    expect(site).toContain(
      '@gate_open path /auth/google/entrar /auth/google/start /auth/google/callback /auth/google/logout',
    );
    expect(site).toMatch(
      /forward_auth \{\$ALFRED_UPSTREAM:127\.0\.0\.1:3001\} \{\s+uri \/auth\/google\/check\s+\}/,
    );
    expect(site).toContain('max_size 2MB');
    expect(site).toContain('import gate_security_headers');
    // O roteamento é o do site interno: /api e /auth para a Alfred, o resto para o Jarvis; os webhooks NÃO são roteados por aqui.
    expect(site).toContain('@alfred path /api/* /auth/*');
    expect(site).not.toMatch(/webhooks|voice/);
    // Sem a restrição da faixa da Tailscale (o domínio é para qualquer computador; o portão é o Google).
    expect(site).not.toContain('remote_ip');
    expect(site).not.toContain('TAILNET_RANGES');
    // O `forward_auth` ordena ANTES de `handle`: por isso vem DENTRO do `handle` geral, nunca solto no nível do site (senão barraria as rotas abertas).
    expect(site.indexOf('forward_auth')).toBeGreaterThan(site.indexOf('handle {'));
  });

  it('o site interno (Tailscale) continua sem portão e o público continua com os três prefixos e a Meta social', () => {
    const internal = /\(internal_site\) \{([\s\S]*?)\n\}\n/.exec(routes())?.[1] ?? '';
    expect(internal).not.toContain('forward_auth');
    expect(internal).not.toContain('/auth/google');
    expect(routes()).toContain(
      '@public path /webhooks/shopify/* /webhooks/evolution/* /voice/tools/* /webhooks/meta/social',
    );
  });

  it('cabeçalhos do domínio: nada de MIME adivinhado, de quadro e de Referer', () => {
    const headers = /\(gate_security_headers\) \{([\s\S]*?)\n\}\n/.exec(routes())?.[1] ?? '';
    for (const line of [
      'X-Content-Type-Options "nosniff"',
      'X-Frame-Options "DENY"',
      'Referrer-Policy "no-referrer"',
    ]) {
      expect(headers).toContain(line);
    }
  });

  it('o exemplo do caddy.env e do api.env documentam as variáveis novas', () => {
    expect(read('infra/secrets/caddy.env.example')).toContain('JARVIS_PUBLIC_HOST=');
    expect(read('infra/secrets/api.env.example')).toContain('JARVIS_PUBLIC_ORIGIN');
  });
});

describe('infra/scripts/init-secrets.mjs', () => {
  const dirs: string[] = [];
  const fresh = (): string => {
    const dir = mkdtempSync(join(tmpdir(), 'homefy-secrets-'));
    dirs.push(dir);
    return dir;
  };
  afterAll(() => {
    for (const d of dirs) rmSync(d, { recursive: true, force: true });
  });
  const run = (dir: string, ...extra: string[]) =>
    spawnSync(
      process.execPath,
      [join(INFRA, 'scripts', 'init-secrets.mjs'), '--dir', dir, ...extra],
      {
        encoding: 'utf8',
      },
    );
  const envOf = (dir: string, file: string): Record<string, string> =>
    Object.fromEntries(
      readFileSync(join(dir, file), 'utf8')
        .split('\n')
        .filter(Boolean)
        .map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]),
    );

  it('o cofre de credenciais (M7): as chaves públicas só no api, cada chave privada só no processo dono, e cada par bate', async () => {
    const { createPublicKey, createPrivateKey } = await import('node:crypto');
    const dir = fresh();
    expect(run(dir).status).toBe(0);
    const api = envOf(dir, 'api.env');
    const owners = {
      EXECUTOR: 'executor.env',
      AGENTS: 'agents.env',
      SCHEDULER: 'scheduler.env',
    } as const;
    const publicOf = (privateKey: string): string =>
      createPublicKey(
        createPrivateKey({
          key: Buffer.concat([
            Buffer.from('302e020100300506032b656e04220420', 'hex'),
            Buffer.from(privateKey, 'base64url'),
          ]),
          format: 'der',
          type: 'pkcs8',
        }),
      )
        .export({ format: 'der', type: 'spki' })
        .subarray(-32)
        .toString('base64url');
    for (const [reader, file] of Object.entries(owners)) {
      const own = envOf(dir, file);
      const privateKey = own[`VAULT_PRIVATE_KEY_${reader}`] ?? '';
      expect(privateKey, file).toHaveLength(43);
      expect(publicOf(privateKey), reader).toBe(api[`VAULT_PUBLIC_KEY_${reader}`]);
      expect(own.VAULT_ON_CHANGE, file).toBe('log');
      // nenhum outro processo (nem a API) recebe a chave privada de outro
      for (const [other, otherFile] of Object.entries({ ...owners, API: 'api.env' })) {
        if (otherFile === file) continue;
        expect(
          envOf(dir, otherFile)[`VAULT_PRIVATE_KEY_${reader}`],
          `${otherFile} não vê a privada de ${reader}`,
        ).toBeUndefined();
        void other;
      }
    }
    // A API só tem a privada DELA (M11; ADR-052: abre só a chave da Ultravox), e ela bate com a pública que cifra para ela.
    expect(Object.keys(api).filter((k) => k.startsWith('VAULT_PRIVATE_KEY'))).toEqual([
      'VAULT_PRIVATE_KEY_API',
    ]);
    expect(publicOf(api.VAULT_PRIVATE_KEY_API ?? '')).toBe(api.VAULT_PUBLIC_KEY_API);
    expect(envOf(dir, 'updater.env')).not.toHaveProperty('VAULT_PRIVATE_KEY_API');
  });

  it('cria um arquivo por processo, em modo 0600, sem imprimir nenhum valor', () => {
    const dir = fresh();
    const r = run(dir);
    expect(r.status).toBe(0);
    expect(readdirSync(dir).sort()).toEqual([
      'agents.env',
      'api.env',
      'executor.env',
      'fake-evolution.env',
      'fake-meta-social.env',
      'fake-meta.env',
      'fake-r2.env',
      'fake-shopify.env',
      'fake-ultravox.env',
      'fake-video.env',
      'fake-winninghunter.env',
      'jarvis.env',
      'migrate.env',
      'postgres.env',
      'scheduler.env',
      'updater.env',
    ]);
    for (const file of readdirSync(dir)) {
      expect(statSync(join(dir, file)).mode & 0o777, file).toBe(0o600);
      for (const value of Object.values(envOf(dir, file))) {
        if (value.length >= 20) expect(r.stdout + r.stderr, file).not.toContain(value);
      }
    }
  });

  it('as senhas combinam entre os arquivos: a do administrador no migrate e no postgres; a de cada papel no migrate e no processo', () => {
    const dir = fresh();
    run(dir);
    const pg = envOf(dir, 'postgres.env');
    const migrate = envOf(dir, 'migrate.env');
    const api = envOf(dir, 'api.env');
    const scheduler = envOf(dir, 'scheduler.env');
    const agents = envOf(dir, 'agents.env');
    const executor = envOf(dir, 'executor.env');

    expect(migrate.MIGRATE_DATABASE_URL).toBe(
      `postgres://postgres:${pg.POSTGRES_PASSWORD}@postgres:5432/${pg.POSTGRES_DB}`,
    );
    expect(api.DATABASE_URL).toBe(
      `postgres://api_rw:${migrate.DB_PASSWORD_API_RW}@postgres:5432/${pg.POSTGRES_DB}`,
    );
    expect(scheduler.DATABASE_URL).toBe(
      `postgres://scheduler_rw:${migrate.DB_PASSWORD_SCHEDULER_RW}@postgres:5432/${pg.POSTGRES_DB}`,
    );
    expect(agents.DATABASE_URL).toBe(
      `postgres://agents_rw:${migrate.DB_PASSWORD_AGENTS_RW}@postgres:5432/${pg.POSTGRES_DB}`,
    );
    expect(executor.DATABASE_URL).toBe(
      `postgres://executor_rw:${migrate.DB_PASSWORD_EXECUTOR_RW}@postgres:5432/${pg.POSTGRES_DB}`,
    );
    // Local o alfred-agents roda com os roteiros falsos: nenhuma chave de modelo é gerada.
    expect(agents).toMatchObject({ CONNECTORS_MODE: 'fake' });
    expect(agents).not.toHaveProperty('ANTHROPIC_API_KEY');
    // senhas diferentes entre si, e fortes
    const passwords = [
      pg.POSTGRES_PASSWORD,
      migrate.DB_PASSWORD_API_RW,
      migrate.DB_PASSWORD_AGENTS_RW,
      migrate.DB_PASSWORD_EXECUTOR_RW,
      migrate.DB_PASSWORD_SCHEDULER_RW,
      api.SESSION_SECRET,
    ];
    expect(new Set(passwords).size).toBe(passwords.length);
    for (const p of passwords) expect(p?.length).toBeGreaterThanOrEqual(43);
    // local = conectores falsos (INV-013), sem injeção de teste (INV-017)
    expect(api).toMatchObject({ ALFRED_ENV: 'local', CONNECTORS_MODE: 'fake' });
    expect(api).not.toHaveProperty('ALLOW_TEST_INJECTION');
  });

  it('a loja falsa: o scheduler e o executor a encontram no mesmo endereço, e ela assina os webhooks com o segredo que o api confere', () => {
    const dir = fresh();
    run(dir);
    const api = envOf(dir, 'api.env');
    const fake = envOf(dir, 'fake-shopify.env');
    const scheduler = envOf(dir, 'scheduler.env');
    const executor = envOf(dir, 'executor.env');

    expect(scheduler.SHOPIFY_FAKE_URL).toBe('http://fake-shopify:4010');
    expect(executor.SHOPIFY_FAKE_URL).toBe(scheduler.SHOPIFY_FAKE_URL);
    // A loja falsa assina o que entrega com o mesmo client secret que o api usa para conferir (como a Shopify faz).
    expect(fake.FAKE_SHOPIFY_WEBHOOK_SECRET).toBe(api.SHOPIFY_CLIENT_SECRET);
    expect(fake.FAKE_SHOPIFY_WEBHOOK_URL).toBe('http://alfred-api:3001');
    // Só em desenvolvimento e testes (INV-013): o serviço recusa subir com qualquer outra coisa.
    expect(fake).toMatchObject({ ALFRED_ENV: 'local', CONNECTORS_MODE: 'fake', PORT: '4010' });
    // O client secret não vai para quem não o usa.
    expect(scheduler).not.toHaveProperty('SHOPIFY_CLIENT_SECRET');
    expect(executor).not.toHaveProperty('SHOPIFY_CLIENT_SECRET');
  });

  it('o WhatsApp falso: o executor o encontra, e ele entrega ao api com o segredo que o api confere; a voz falsa chama as ferramentas do api', () => {
    const dir = fresh();
    run(dir);
    const api = envOf(dir, 'api.env');
    const executor = envOf(dir, 'executor.env');
    const evolution = envOf(dir, 'fake-evolution.env');
    const ultravox = envOf(dir, 'fake-ultravox.env');

    expect(executor.EVOLUTION_FAKE_URL).toBe('http://fake-evolution:4020');
    expect(evolution.FAKE_EVOLUTION_WEBHOOK_SECRET).toBe(api.EVOLUTION_WEBHOOK_SECRET);
    expect(evolution.FAKE_EVOLUTION_WEBHOOK_URL).toBe('http://alfred-api:3001');
    expect(api.EVOLUTION_WEBHOOK_SECRET?.length).toBeGreaterThanOrEqual(43);
    expect(api.ULTRAVOX_FAKE_URL).toBe('http://fake-ultravox:4030');
    expect(ultravox.FAKE_ULTRAVOX_TOOLS_URL).toBe('http://alfred-api:3001');
    // Só em desenvolvimento e testes (INV-013): os serviços recusam subir com qualquer outra coisa.
    expect(evolution).toMatchObject({ ALFRED_ENV: 'local', CONNECTORS_MODE: 'fake', PORT: '4020' });
    expect(ultravox).toMatchObject({ ALFRED_ENV: 'local', CONNECTORS_MODE: 'fake', PORT: '4030' });
    // O segredo do webhook de entrada fica só com quem o usa (o api que confere e a Evolution falsa que assina).
    for (const other of [
      'scheduler.env',
      'agents.env',
      'executor.env',
      'migrate.env',
      'jarvis.env',
    ]) {
      expect(envOf(dir, other), other).not.toHaveProperty('EVOLUTION_WEBHOOK_SECRET');
    }
  });

  it('o vídeo e o R2 falsos: o executor os encontra, o api só lê o R2, e eles não falam com o banco nem guardam chave (ADR-041 ponto 14)', () => {
    const dir = fresh();
    run(dir);
    const api = envOf(dir, 'api.env');
    const executor = envOf(dir, 'executor.env');
    const video = envOf(dir, 'fake-video.env');
    const r2 = envOf(dir, 'fake-r2.env');

    // O executor pede o vídeo pelo adaptador da Kling contra a falsa de rede, e guarda o arquivo no R2 falso.
    expect(executor).toMatchObject({
      VIDEO_PROVIDER: 'kling,dreamina',
      VIDEO_FAKE_URL: 'http://fake-video:4040',
      R2_ENDPOINT: 'http://fake-r2:4050',
      // A Dreamina (M11, ADR-050) pela CLI FALSA, com a sessão no volume privado do executor.
      DREAMINA_CLI: '/app/dist/main.fake-dreamina.js',
      DREAMINA_HOME: '/var/lib/dreamina',
    });
    // O api lê do MESMO R2 (o proxy do vídeo). O bucket é o padrão do código nos três: nenhum o declara.
    expect(api.R2_ENDPOINT).toBe(executor.R2_ENDPOINT);
    for (const env of [api, executor, r2]) expect(env).not.toHaveProperty('R2_BUCKET');
    // Só desenvolvimento e testes (INV-013): os serviços recusam subir com qualquer outra coisa. Escutam na rede do Compose, nas portas fixas.
    expect(video).toMatchObject({ ALFRED_ENV: 'local', CONNECTORS_MODE: 'fake', PORT: '4040' });
    expect(r2).toMatchObject({ ALFRED_ENV: 'local', CONNECTORS_MODE: 'fake', PORT: '4050' });
    // Não falam com o banco, e as chaves que conferem são constantes do código delas: nada de chave, nem de leitura, no ambiente.
    for (const env of [video, r2]) {
      expect(Object.keys(env).filter((k) => /^(DATABASE_URL|R2_|KLING_|VEO_)/.test(k))).toEqual([]);
    }
    // Quem não gera nem lê vídeo não sabe onde ele mora (INV-001, INV-004).
    for (const other of ['scheduler.env', 'agents.env', 'migrate.env', 'jarvis.env']) {
      expect(
        Object.keys(envOf(dir, other)).filter((k) => /^(VIDEO_|R2_|X5_)/.test(k)),
        other,
      ).toEqual([]);
    }
  });

  it('nenhuma chave de plataforma de verdade nasce no gerador local: nem a da Ultravox (INV-026), nem a de escrita da Evolution (INV-001)', () => {
    const dir = fresh();
    run(dir);
    for (const file of readdirSync(dir)) {
      for (const key of Object.keys(envOf(dir, file))) {
        expect(key, file).not.toBe('ULTRAVOX_API_KEY');
        expect(key, file).not.toBe('EVOLUTION_API_KEY_WRITE');
        expect(key, file).not.toBe('OPERATOR_WHATSAPP'); // o número do dono é o de desenvolvimento (a Evolution falsa)
      }
    }
  });

  it('o executor local roda com conectores falsos: nenhuma variável de escrita, nenhuma chave de modelo, e o papel é o dele (INV-001)', () => {
    const dir = fresh();
    run(dir);
    for (const file of readdirSync(dir)) {
      for (const key of Object.keys(envOf(dir, file))) {
        expect(key, file).not.toMatch(/_WRITE$/);
        expect(key, file).not.toBe('ANTHROPIC_API_KEY');
      }
    }
    expect(envOf(dir, 'executor.env')).toMatchObject({
      ALFRED_ENV: 'local',
      CONNECTORS_MODE: 'fake',
    });
  });

  it('não sobrescreve o que já existe; --force recria tudo com senhas novas', () => {
    const dir = fresh();
    run(dir);
    const before = envOf(dir, 'api.env').SESSION_SECRET;

    const again = run(dir);
    expect(again.status).toBe(0);
    expect(again.stdout).toContain('Mantidos');
    expect(envOf(dir, 'api.env').SESSION_SECRET).toBe(before);

    const forced = run(dir, '--force');
    expect(forced.status).toBe(0);
    expect(envOf(dir, 'api.env').SESSION_SECRET).not.toBe(before);
  });

  it('pasta com parte dos arquivos: cria os que faltam mas avisa e sai com 1 (as senhas não combinariam)', () => {
    const dir = fresh();
    run(dir);
    rmSync(join(dir, 'jarvis.env'));
    const r = run(dir);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('não combinam');
  });
});

describe.skipIf(!hasDocker())('docker compose config', () => {
  const dirs: string[] = [];
  afterAll(() => {
    for (const d of dirs) rmSync(d, { recursive: true, force: true });
  });

  /** Gera os segredos locais numa pasta temporária (mais o caddy.env a partir do modelo) e valida a composição. */
  const config = (...files: string[]) => {
    const secrets = mkdtempSync(join(tmpdir(), 'homefy-compose-'));
    dirs.push(secrets);
    execFileSync(process.execPath, [join(INFRA, 'scripts', 'init-secrets.mjs'), '--dir', secrets]);
    execFileSync('cp', [join(INFRA, 'secrets', 'caddy.env.example'), join(secrets, 'caddy.env')]);
    return spawnSync(
      'docker',
      ['compose', ...files.flatMap((f) => ['-f', join(INFRA, f)]), 'config', '--quiet'],
      // A camada de e2e exige a pasta dos recursos com a licença confirmada (o teste a monta em e2e/stack/resources.ts).
      {
        encoding: 'utf8',
        env: {
          ...process.env,
          SECRETS_DIR: secrets,
          E2E_RESOURCES_DIR: secrets,
          E2E_UPDATER_DIR: secrets,
        },
      },
    );
  };

  it.each([
    [['compose.yml']],
    [['compose.yml', 'compose.fake.yml']],
    [['compose.yml', 'compose.fake.yml', 'compose.local.yml']],
    [['compose.yml', 'compose.fake.yml', 'compose.e2e.yml']],
    [['compose.yml', 'compose.prod.yml']],
  ])('%j é uma composição válida', (files) => {
    const r = config(...files);
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
  });

  /** Os serviços que a composição entrega, como o Compose os resolve (não só o que o YAML cita). */
  const services = (...files: string[]): string[] => {
    const secrets = mkdtempSync(join(tmpdir(), 'homefy-compose-'));
    dirs.push(secrets);
    execFileSync(process.execPath, [join(INFRA, 'scripts', 'init-secrets.mjs'), '--dir', secrets]);
    execFileSync('cp', [join(INFRA, 'secrets', 'caddy.env.example'), join(secrets, 'caddy.env')]);
    return execFileSync(
      'docker',
      ['compose', ...files.flatMap((f) => ['-f', join(INFRA, f)]), 'config', '--services'],
      {
        encoding: 'utf8',
        env: {
          ...process.env,
          SECRETS_DIR: secrets,
          E2E_RESOURCES_DIR: secrets,
          E2E_UPDATER_DIR: secrets,
        },
      },
    )
      .split('\n')
      .filter(Boolean)
      .sort();
  };

  it('a produção entrega o executor e NÃO entrega as plataformas falsas; o desenvolvimento entrega todas (ADR-037, ADR-039, ADR-040, ADR-041)', () => {
    const prod = services('compose.yml', 'compose.prod.yml');
    expect(prod).toContain('alfred-executor');
    for (const fake of [
      'fake-shopify',
      'fake-evolution',
      'fake-ultravox',
      'fake-video',
      'fake-r2',
      'fake-winninghunter',
      'fake-meta',
    ]) {
      expect(prod, fake).not.toContain(fake);
    }
    const dev = services('compose.yml', 'compose.fake.yml', 'compose.local.yml');
    expect(dev).toEqual(
      expect.arrayContaining([
        'alfred-executor',
        'fake-shopify',
        'fake-evolution',
        'fake-ultravox',
        'fake-video',
        'fake-r2',
        'fake-winninghunter',
        'fake-meta',
      ]),
    );
  });

  it('existem os arquivos que o Compose referencia', () => {
    expect(existsSync(join(INFRA, 'Caddyfile'))).toBe(true);
    expect(existsSync(join(INFRA, 'caddy', 'routes.caddy'))).toBe(true);
  });
});

describe('INV-001 · INV-007 · a CLI da Dreamina: fixada, conferida e só no executor (M11; ADR-050)', () => {
  const dockerfile = read('apps/alfred/Dockerfile');

  it('o binário vem do diretório de instalação versionado da Dreamina, conferido por sha256 nas duas arquiteturas', () => {
    const adds = dockerfile.match(
      /ADD --checksum=sha256:[0-9a-f]{64} \\\s*\n\s*https:\/\/dreamina\.capcut\.com\/canvas-cli\/install\/2_0_0_22\/dreamina-canvas_linux_(amd64|arm64) /g,
    );
    expect(adds).toHaveLength(2);
    // Nada de instalador nem de "a última versão": só o binário fixado.
    expect(dockerfile).not.toMatch(/install\.sh/);
    expect(dockerfile).not.toMatch(/canvas-cli\/install\/latest/);
  });

  it('só a imagem do executor leva a CLI; o padrão (os outros processos) não', () => {
    const stages = dockerfile.split(/^FROM /m);
    const executor =
      stages.find((s) => /^runtime AS executor$/m.test(s.split('\n')[0] ?? '')) ?? '';
    expect(executor).toMatch(
      /COPY --from=dreamina-cli --chmod=0755 \/out\/dreamina-canvas \/usr\/local\/bin\/dreamina-canvas/,
    );
    expect(executor).toMatch(/^USER node$/m);
    // O último estágio (o padrão do `docker build` sem `--target`) é o runtime puro.
    expect(stages.at(-1)?.split('\n')[0]).toBe('runtime AS app');
    const { services } = compose('compose.yml');
    const executorService = services['alfred-executor'] as Service & {
      build?: { target?: string };
    };
    expect(executorService.build?.target).toBe('executor');
    expect(executorService.image).toMatch(/alfred-executor/);
    // A sessão da conta do dono mora num volume só do executor (INV-008): nenhum outro serviço o monta.
    expect(executorService.volumes).toEqual(['dreamina:/var/lib/dreamina']);
    for (const [name, service] of Object.entries(services)) {
      if (name === 'alfred-executor') continue;
      expect(JSON.stringify(service.volumes ?? []), name).not.toMatch(/dreamina/);
    }
  });
});

describe('M11 · o alfred-updater: Docker sim, credencial de plataforma não, rede para fora não (ADR-051)', () => {
  const prod = compose('compose.prod.yml').services;
  const base = compose('compose.yml').services;

  it('o socket do Docker e a pasta da instalação só em compose.prod.yml, e só no updater', () => {
    for (const file of COMPOSE_FILES) {
      for (const [name, service] of Object.entries(compose(file).services)) {
        const mounts = JSON.stringify(service.volumes ?? []);
        if (file === 'compose.prod.yml' && name === 'alfred-updater') {
          expect(mounts).toContain('/var/run/docker.sock:/var/run/docker.sock');
        } else {
          expect(mounts, `${file} → ${name}`).not.toContain('docker.sock');
        }
      }
    }
    expect(JSON.stringify(prod['alfred-updater']?.volumes)).toContain('${HOMEFY_DIR:-/opt/homefy}');
  });

  it('em produção ele só fala com o banco, numa rede sem saída; o banco fica nas duas', () => {
    expect(prod['alfred-updater']?.networks).toEqual(['updater_db']);
    expect(prod.postgres?.networks).toEqual(['default', 'updater_db']);
    const networks = (
      parse(read('infra/compose.prod.yml')) as {
        networks: Record<string, { internal?: boolean }>;
      }
    ).networks;
    expect(networks.updater_db?.internal).toBe(true);
  });

  it('a imagem do Alfred leva o Claude Agent SDK fixado e falha o build se ele não carregar (G-200)', () => {
    const dockerfile = read('apps/alfred/Dockerfile');
    expect(dockerfile).toMatch(/^FROM build AS agent-sdk$/m);
    expect(dockerfile).toMatch(
      /COPY --from=agent-sdk \/out\/deploy\/node_modules \.\/node_modules/,
    );
    expect(dockerfile).toMatch(/import\('@anthropic-ai\/claude-agent-sdk'\)/);
    const pkg = JSON.parse(read('apps/alfred/package.json')) as {
      dependencies: Record<string, string>;
    };
    // Versão exata (INV-007): nada de ^ ou ~.
    expect(pkg.dependencies['@anthropic-ai/claude-agent-sdk']).toMatch(/^\d+\.\d+\.\d+$/);
  });

  it('a imagem do executor grava o pacote de CAs do sistema para a CLI da Dreamina, antes de voltar ao usuário `node` (G-196)', () => {
    const dockerfile = read('apps/alfred/Dockerfile');
    const stage = dockerfile.slice(dockerfile.indexOf('FROM runtime AS executor'));
    const end = stage.indexOf('\nFROM ', 10);
    const executor = end === -1 ? stage : stage.slice(0, end);
    expect(executor).toMatch(/tls\.rootCertificates/);
    expect(executor).toMatch(/\/etc\/ssl\/certs\/ca-certificates\.crt/);
    // Escreve como root e depois volta ao usuário sem privilégio.
    expect(executor.indexOf('USER root')).toBeGreaterThanOrEqual(0);
    expect(executor.indexOf('USER root')).toBeLessThan(executor.lastIndexOf('USER node'));
    // Sem apt nem rede: o pacote sai do Node fixado pelo digest da base (INV-007).
    expect(executor).not.toMatch(/apt-get|apk add/);
  });

  it('a imagem dele é o estágio `updater` (a CLI do Docker fixada por digest), e o modelo de segredo não tem credencial de plataforma', () => {
    const service = base['alfred-updater'] as Service & { build?: { target?: string } };
    expect(service.build?.target).toBe('updater');
    expect(service.image).toMatch(/alfred-updater/);
    const dockerfile = read('apps/alfred/Dockerfile');
    expect(dockerfile).toMatch(/^FROM docker:[0-9.]+-cli@sha256:[0-9a-f]{64} AS docker-cli$/m);
    expect(dockerfile).toMatch(/^FROM runtime AS updater$/m);
    const vars = read('infra/secrets/updater.env.example')
      .split('\n')
      .filter((l) => /^[A-Z][A-Z0-9_]*=/.test(l))
      .map((l) => l.split('=')[0]);
    expect(vars).toEqual([
      'NODE_ENV',
      'ALFRED_ENV',
      'LOG_LEVEL',
      'DATABASE_URL',
      'UPDATER_MODE',
      'HOMEFY_DIR',
      'UPDATER_IMAGE_REPO',
    ]);
    expect(read('infra/secrets/updater.env.example')).toMatch(
      /DATABASE_URL=postgres:\/\/updater_rw:/,
    );
  });

  it('o gerador local o deixa FALSO (sem socket); o da VPS, de verdade e com o repositório do GHCR', () => {
    const dir = mkdtempSync(join(tmpdir(), 'homefy-updater-'));
    try {
      execFileSync(process.execPath, [join(INFRA, 'scripts', 'init-secrets.mjs'), '--dir', dir]);
      expect(readFileSync(join(dir, 'updater.env'), 'utf8')).toContain('UPDATER_MODE=fake');
      const vps = mkdtempSync(join(tmpdir(), 'homefy-updater-vps-'));
      execFileSync(process.execPath, [
        join(INFRA, 'scripts', 'init-secrets.mjs'),
        '--profile',
        'vps',
        '--dir',
        vps,
        '--public-host',
        'alfred.homefyshop.online',
        '--hq-host',
        'homefy.tail1234.ts.net',
        '--image-repo',
        'ghcr.io/vinymelow',
      ]);
      const updater = readFileSync(join(vps, 'updater.env'), 'utf8');
      expect(updater).toContain('UPDATER_MODE=docker');
      expect(updater).toContain('UPDATER_IMAGE_REPO=ghcr.io/vinymelow');
      expect(updater).not.toMatch(/^(SHOPIFY|META|ANTHROPIC|VAULT_PRIVATE_KEY)/m);
      rmSync(vps, { recursive: true, force: true });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('o pacote de infraestrutura vai dentro da imagem do alfred, sem segredos (.dockerignore)', () => {
    expect(read('apps/alfred/Dockerfile')).toMatch(/^COPY infra\/ \.\/infra\/$/m);
    const ignore = read('.dockerignore');
    expect(ignore).toContain('infra/secrets/*.env');
  });
});
