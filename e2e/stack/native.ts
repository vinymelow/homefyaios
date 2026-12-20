/**
 * Pilha NATIVA (padrão; IMPLEMENTATION.md §15.1): Postgres 17 REAL (a imagem de produção, via Testcontainers, ou o
 * servidor de `TEST_DATABASE_URL`), as migrações e os papéis de verdade, a Alfred (API e agendador) como processos
 * separados (API, agendador e agentes), cada um com o seu papel de banco, e o Jarvis em BUILD DE PRODUÇÃO. Conectores
 * falsos (INV-013), com a Shopify falsa de rede (ADR-037) que o agendador lê e que o executor lê e escreve, a Evolution falsa
 * (o WhatsApp, ADR-039), a Ultravox falsa (a voz, ADR-040), o provedor de vídeo falso (os protocolos da Kling e do Veo) e o R2 falso (o
 * armazenamento dos vídeos; ADR-041 ponto 14). Os processos da Alfred leem uma cópia dos recursos com a licença da Kling confirmada.
 * O executor NÃO sobe aqui: os specs do M3 e do M4 o ligam (e2e/stack/executor.ts). Os marcos anteriores provam o que o sistema faz sem ele
 * (aprovar não escreve nada, INV-002).
 * É a pilha do dia a dia: sobe em segundos e não precisa de imagens.
 */
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { migrateAll, provisionRoles, ROLE_NAMES, type RoleName } from '@homefy/db';
import { generateVaultKeyPair } from '../../apps/alfred/src/security/vault';
import { IMAGE } from '../../packages/db/src/testing/constants';
import { allQueueSpecs } from '../../apps/alfred/src/queues';
import { PostgreSqlContainer } from '@testcontainers/postgresql';
import pg from 'pg';
import {
  ALFRED_PORT,
  ALFRED_URL,
  ALFRED_VIA_GATE,
  apiEnv,
  EVOLUTION_WEBHOOK_SECRET,
  FAKE_EVOLUTION_PORT,
  FAKE_EVOLUTION_URL,
  FAKE_R2_PORT,
  FAKE_R2_URL,
  FAKE_GOOGLE_PORT,
  FAKE_GOOGLE_URL,
  FAKE_META_ACCOUNT,
  FAKE_META_PORT,
  FAKE_META_URL,
  FAKE_META_SOCIAL_PORT,
  FAKE_META_SOCIAL_URL,
  FAKE_WINNINGHUNTER_PORT,
  FAKE_WINNINGHUNTER_URL,
  FAKE_SHOPIFY_PORT,
  FAKE_SHOPIFY_URL,
  FAKE_ULTRAVOX_PORT,
  FAKE_ULTRAVOX_URL,
  FAKE_VIDEO_PORT,
  FAKE_VIDEO_URL,
  FAKE_UPDATER_CURRENT,
  GOOGLE_CLIENT_ID,
  GOOGLE_CLIENT_SECRET,
  JARVIS_PORT,
  JARVIS_PUBLIC_ORIGIN,
  RESOURCES_DIR,
  SHOPIFY_CLIENT_SECRET,
  UPDATER_CONTROL,
  UPDATER_DIR,
  VAULT_PRIVATE_KEY,
  VAULT_READERS,
} from './env';
import { startGate } from './gate';
import { REPO, RUN_DIR, start, stop, waitForUrl, type Proc } from './processes';
import { prepareLicensedResources } from './resources';

const NODE = process.execPath;
const PASSWORD = (role: string): string => `e2e-password-${role}`;

export async function setupNative(): Promise<() => Promise<void>> {
  rmSync(RUN_DIR, { recursive: true, force: true });
  // O client secret dos webhooks da Shopify desta execução: a Alfred o confere e os testes assinam com ele.
  process.env.E2E_SHOPIFY_CLIENT_SECRET = randomBytes(24).toString('base64url');
  // O segredo do webhook do WhatsApp desta execução: a Alfred o confere e a Evolution falsa assina com ele.
  process.env.E2E_EVOLUTION_WEBHOOK_SECRET = randomBytes(24).toString('base64url');
  // O segredo do app da Meta e o token de verificação do webhook de comentários (M15): só letras e números, a forma que o api aceita.
  process.env.E2E_META_SOCIAL_APP_SECRET = randomBytes(24).toString('hex');
  process.env.E2E_META_SOCIAL_VERIFY_TOKEN = randomBytes(16).toString('hex');
  // O cofre de credenciais desta execução (M7): um par de chaves por processo leitor; o api recebe só as públicas.
  for (const reader of VAULT_READERS) {
    const pair = generateVaultKeyPair();
    process.env[`E2E_VAULT_PUBLIC_KEY_${reader.toUpperCase()}`] = pair.publicKey;
    process.env[`E2E_VAULT_PRIVATE_KEY_${reader.toUpperCase()}`] = pair.privateKey;
  }
  // Os recursos da Alfred com a licença da Kling confirmada (P3): sem ela o X5 recusa gerar (infra/scripts/licensed-resources.mjs).
  prepareLicensedResources();

  // --- Banco ---------------------------------------------------------------------------------------
  let adminUrl = process.env.TEST_DATABASE_URL;
  let stopContainer: () => Promise<void> = async () => undefined;
  if (!adminUrl) {
    const container = await new PostgreSqlContainer(IMAGE)
      .withUsername('postgres')
      .withPassword('postgres')
      .withDatabase('postgres')
      .start();
    adminUrl = container.getConnectionUri();
    stopContainer = async () => {
      await container.stop();
    };
  }
  const dbName = `e2e_${Date.now().toString(36)}`;
  const server = new pg.Pool({ connectionString: adminUrl, max: 1 });
  await server.query(`CREATE DATABASE ${dbName}`);
  await server.end();
  const url = new URL(adminUrl);
  url.pathname = `/${dbName}`;
  const admin = new pg.Pool({ connectionString: url.toString(), max: 2 });
  // As filas do catálogo (e as de assinatura do Ledger) são DDL: o migrador as cria, como o `alfred migrate` faz.
  await migrateAll(admin, { queues: allQueueSpecs() });
  await provisionRoles(
    admin,
    Object.fromEntries(ROLE_NAMES.map((r) => [r, PASSWORD(r)])) as Record<RoleName, string>,
  );
  await admin.end();

  process.env.E2E_ADMIN_DB_URL = adminUrl;
  process.env.E2E_DB_NAME = dbName;
  const roleUrl = (role: RoleName): string => {
    const u = new URL(adminUrl as string);
    u.pathname = `/${dbName}`;
    u.username = role;
    u.password = PASSWORD(role);
    return u.toString();
  };

  // --- A loja falsa (ADR-037) ---------------------------------------------------------------------------
  // Sobe antes de quem a usa. Entrega os webhooks `products/update` ao api, assinados com o client secret desta execução.
  const fakeShopify = start(
    'fake-shopify',
    NODE,
    ['--import', 'tsx', 'apps/alfred/src/main.fake-shopify.ts'],
    {
      NODE_ENV: 'development',
      ALFRED_ENV: 'local',
      LOG_LEVEL: 'info',
      CONNECTORS_MODE: 'fake',
      HOST: '127.0.0.1',
      PORT: String(FAKE_SHOPIFY_PORT),
      FAKE_SHOPIFY_WEBHOOK_URL: ALFRED_URL,
      FAKE_SHOPIFY_WEBHOOK_SECRET: SHOPIFY_CLIENT_SECRET(),
    },
  );
  // --- O WhatsApp e a voz falsos (ADR-039, ADR-040) ---------------------------------------------------------
  // A Evolution falsa entrega ao api, assinada, o que o "celular do dono" manda; a Ultravox falsa chama as ferramentas de voz do api.
  const fakeEvolution = start(
    'fake-evolution',
    NODE,
    ['--import', 'tsx', 'apps/alfred/src/main.fake-evolution.ts'],
    {
      NODE_ENV: 'development',
      ALFRED_ENV: 'local',
      LOG_LEVEL: 'info',
      CONNECTORS_MODE: 'fake',
      HOST: '127.0.0.1',
      PORT: String(FAKE_EVOLUTION_PORT),
      FAKE_EVOLUTION_WEBHOOK_URL: ALFRED_URL,
      FAKE_EVOLUTION_WEBHOOK_SECRET: EVOLUTION_WEBHOOK_SECRET(),
    },
  );
  const fakeUltravox = start(
    'fake-ultravox',
    NODE,
    ['--import', 'tsx', 'apps/alfred/src/main.fake-ultravox.ts'],
    {
      NODE_ENV: 'development',
      ALFRED_ENV: 'local',
      LOG_LEVEL: 'info',
      CONNECTORS_MODE: 'fake',
      HOST: '127.0.0.1',
      PORT: String(FAKE_ULTRAVOX_PORT),
      FAKE_ULTRAVOX_TOOLS_URL: ALFRED_URL,
    },
  );
  // O vídeo e o armazenamento falsos (ADR-041 ponto 14): o executor (o X5) pede, baixa e guarda; o api lê o arquivo; o teste confere os dois.
  const fakeVideo = start(
    'fake-video',
    NODE,
    ['--import', 'tsx', 'apps/alfred/src/main.fake-video.ts'],
    {
      NODE_ENV: 'development',
      ALFRED_ENV: 'local',
      LOG_LEVEL: 'info',
      CONNECTORS_MODE: 'fake',
      HOST: '127.0.0.1',
      PORT: String(FAKE_VIDEO_PORT),
    },
  );
  const fakeR2 = start('fake-r2', NODE, ['--import', 'tsx', 'apps/alfred/src/main.fake-r2.ts'], {
    NODE_ENV: 'development',
    ALFRED_ENV: 'local',
    LOG_LEVEL: 'info',
    CONNECTORS_MODE: 'fake',
    HOST: '127.0.0.1',
    PORT: String(FAKE_R2_PORT),
  });
  // O WinningHunter falso (ADR-044 §4): o `alfred-agents` busca por ele; o teste troca o catálogo e confere as buscas.
  const fakeWinningHunter = start(
    'fake-winninghunter',
    NODE,
    ['--import', 'tsx', 'apps/alfred/src/main.fake-winninghunter.ts'],
    {
      NODE_ENV: 'development',
      ALFRED_ENV: 'local',
      LOG_LEVEL: 'info',
      CONNECTORS_MODE: 'fake',
      HOST: '127.0.0.1',
      PORT: String(FAKE_WINNINGHUNTER_PORT),
    },
  );
  // A Meta falsa (ADR-047 ponto 3): o scheduler ingere por ela e o executor cria rascunhos pausados; o teste semeia e confere.
  const fakeMeta = start(
    'fake-meta',
    NODE,
    ['--import', 'tsx', 'apps/alfred/src/main.fake-meta.ts'],
    {
      NODE_ENV: 'development',
      ALFRED_ENV: 'local',
      LOG_LEVEL: 'info',
      CONNECTORS_MODE: 'fake',
      HOST: '127.0.0.1',
      PORT: String(FAKE_META_PORT),
    },
  );
  // O Google falso do login do domínio do Jarvis (M13; ADR-056): a API troca o código e busca as chaves nele; o navegador do teste é redirecionado a ele.
  const fakeGoogle = start(
    'fake-google',
    NODE,
    ['--import', 'tsx', 'apps/alfred/src/main.fake-google.ts'],
    {
      NODE_ENV: 'development',
      ALFRED_ENV: 'local',
      LOG_LEVEL: 'info',
      CONNECTORS_MODE: 'fake',
      HOST: '127.0.0.1',
      PORT: String(FAKE_GOOGLE_PORT),
      FAKE_GOOGLE_ORIGIN: FAKE_GOOGLE_URL,
      FAKE_GOOGLE_CLIENT_ID: GOOGLE_CLIENT_ID,
      FAKE_GOOGLE_CLIENT_SECRET: GOOGLE_CLIENT_SECRET,
      // O que está cadastrado no "Google Cloud" falso: SÓ a URI do domínio com credencial (o do 503 nunca chega a pedir o Google).
      FAKE_GOOGLE_REDIRECT_URIS: `${JARVIS_PUBLIC_ORIGIN}/auth/google/callback`,
    },
  );
  // A Meta das DMs falsa (M15; T-1611): o executor (o X6) envia por ela; o teste confere o que chegou.
  const fakeMetaSocial = start(
    'fake-meta-social',
    NODE,
    ['--import', 'tsx', 'apps/alfred/src/main.fake-meta-social.ts'],
    {
      NODE_ENV: 'development',
      ALFRED_ENV: 'local',
      LOG_LEVEL: 'info',
      CONNECTORS_MODE: 'fake',
      HOST: '127.0.0.1',
      PORT: String(FAKE_META_SOCIAL_PORT),
    },
  );
  const fakes = [
    fakeShopify,
    fakeEvolution,
    fakeUltravox,
    fakeVideo,
    fakeR2,
    fakeWinningHunter,
    fakeMeta,
    fakeMetaSocial,
    fakeGoogle,
  ];
  try {
    await waitForUrl('fake-shopify', `${FAKE_SHOPIFY_URL}/healthz`, fakeShopify);
    await waitForUrl('fake-evolution', `${FAKE_EVOLUTION_URL}/healthz`, fakeEvolution);
    await waitForUrl('fake-ultravox', `${FAKE_ULTRAVOX_URL}/healthz`, fakeUltravox);
    await waitForUrl('fake-video', `${FAKE_VIDEO_URL}/healthz`, fakeVideo);
    await waitForUrl('fake-r2', `${FAKE_R2_URL}/healthz`, fakeR2);
    await waitForUrl('fake-winninghunter', `${FAKE_WINNINGHUNTER_URL}/healthz`, fakeWinningHunter);
    await waitForUrl('fake-meta', `${FAKE_META_URL}/healthz`, fakeMeta);
    await waitForUrl('fake-meta-social', `${FAKE_META_SOCIAL_URL}/healthz`, fakeMetaSocial);
    await waitForUrl('fake-google', `${FAKE_GOOGLE_URL}/healthz`, fakeGoogle);
  } catch (error) {
    await Promise.all(fakes.map((p) => stop(p)));
    throw error;
  }

  // --- Alfred ---------------------------------------------------------------------------------------
  const api = start(
    'alfred-api',
    NODE,
    ['--import', 'tsx', 'apps/alfred/src/main.api.ts'],
    apiEnv(roleUrl('api_rw')),
  );
  const scheduler = start(
    'alfred-scheduler',
    NODE,
    ['--import', 'tsx', 'apps/alfred/src/main.scheduler.ts'],
    {
      NODE_ENV: 'development',
      ALFRED_ENV: 'local',
      LOG_LEVEL: 'info',
      CONNECTORS_MODE: 'fake',
      DATABASE_URL: roleUrl('scheduler_rw'),
      SHOPIFY_FAKE_URL: FAKE_SHOPIFY_URL,
      // Os ativos da página (M5b): o motor só planeja imagem se há provedor (o falso, de processo); sem os tetos do dono ele termina na hora.
      IMAGE_PROVIDER: 'fake',
      // Os anúncios (M6): a ingestão lê a Meta FALSA com o token de leitura dela.
      META_MCP_FAKE_URL: FAKE_META_URL,
      META_AD_ACCOUNT_ID: FAKE_META_ACCOUNT,
      RESOURCES_DIR: RESOURCES_DIR(),
      // O cofre (M7): o agendador tem a chave privada dele para o "testar conexão" ler a versão vigente; sem supervisor, só avisa quando o cofre muda.
      VAULT_PRIVATE_KEY_SCHEDULER: VAULT_PRIVATE_KEY('scheduler'),
      VAULT_ON_CHANGE: 'log',
    },
  );

  // O processo que roda os agentes com LLM (ADR-034). Em modo falso (INV-013) os roteiros respondem, sem chave nem custo.
  // Conecta como `agents_rw`: o único processo da pilha que escreve artefatos, fatos e tarefas (sem credencial de escrita).
  const agents = start(
    'alfred-agents',
    NODE,
    ['--import', 'tsx', 'apps/alfred/src/main.agents.ts'],
    {
      NODE_ENV: 'development',
      ALFRED_ENV: 'local',
      LOG_LEVEL: 'info',
      CONNECTORS_MODE: 'fake',
      DATABASE_URL: roleUrl('agents_rw'),
      RESOURCES_DIR: RESOURCES_DIR(),
      WINNINGHUNTER_FAKE_URL: FAKE_WINNINGHUNTER_URL,
      // O cofre (M11, T-1116): os agentes abrem o token de leitura da Apify para o "testar conexão"; sem supervisor, o vigia só avisa.
      VAULT_PRIVATE_KEY_AGENTS: VAULT_PRIVATE_KEY('agents'),
      VAULT_ON_CHANGE: 'log',
    },
  );

  // O atualizador FALSO (M11; ADR-051): sem Docker; o teste diz pelo arquivo de controle qual versão está publicada e quais não ficam
  // saudáveis. Conecta como `updater_rw`, como o de verdade, e lê a máquina a cada 2 s.
  mkdirSync(UPDATER_DIR, { recursive: true });
  writeFileSync(UPDATER_CONTROL, '{}\n');
  const updater = start(
    'alfred-updater',
    NODE,
    ['--import', 'tsx', 'apps/alfred/src/main.updater.ts'],
    {
      NODE_ENV: 'development',
      ALFRED_ENV: 'local',
      LOG_LEVEL: 'info',
      DATABASE_URL: roleUrl('updater_rw'),
      UPDATER_MODE: 'fake',
      FAKE_UPDATER_CONFIG: UPDATER_CONTROL,
      FAKE_UPDATER_CURRENT,
      FAKE_UPDATER_STEP_MS: '400',
      UPDATER_SAMPLE_SECONDS: '2',
      UPDATER_POLL_SECONDS: '1',
      UPDATER_HEALTH_TIMEOUT_SECONDS: '5',
      UPDATER_BACKUP_EVERY_HOURS: '0',
    },
  );

  // --- Jarvis (build de produção) -------------------------------------------------------------------
  const gate = await startGate(ALFRED_PORT);
  // M12 (ADR-054): a pilha sobe com a barra ANTIGA (`JARVIS_LAYOUT=classic`): os specs do M0 ao M11 provam as telas de hoje como vistas; o
  // `mz-m12-system-control` liga o modo voz (o padrão da app) pelo cookie `jarvis.layout` e prova a reserva voltando ao classic.
  const jarvisEnv = {
    NEXT_TELEMETRY_DISABLED: '1',
    ALFRED_INTERNAL_URL: ALFRED_VIA_GATE,
    JARVIS_LAYOUT: 'classic',
  };
  execFileSync('pnpm', ['--filter', '@homefy/jarvis', 'build'], {
    cwd: REPO,
    env: { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '', ...jarvisEnv },
    stdio: 'ignore',
    timeout: 300_000,
  });
  const jarvis = start(
    'jarvis',
    NODE,
    [join('node_modules', 'next', 'dist', 'bin', 'next'), 'start', '-p', String(JARVIS_PORT)],
    jarvisEnv,
    join(REPO, 'apps', 'jarvis'),
  );

  const procs: Proc[] = [...fakes, api, scheduler, agents, updater, jarvis];
  try {
    await waitForUrl('alfred-api', `${ALFRED_URL}/readyz`, api);
    await waitForUrl('jarvis', `http://127.0.0.1:${JARVIS_PORT}/login`, jarvis);
  } catch (error) {
    await Promise.all(procs.map((p) => stop(p)));
    await gate.stop();
    throw error;
  }

  return async () => {
    await Promise.all(procs.map((p) => stop(p)));
    await gate.stop();
    const cleanup = new pg.Pool({ connectionString: adminUrl, max: 1 });
    await cleanup.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`).catch(() => undefined);
    await cleanup.end();
    await stopContainer();
  };
}
