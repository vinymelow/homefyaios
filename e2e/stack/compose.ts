/**
 * A pilha de imagens (infra/compose.yml + compose.fake.yml + compose.e2e.yml): sobe, derruba e mexe nos serviços como um
 * operador. O `alfred-executor` sobe com a pilha (o `--wait` prova que a imagem dele inicia) e é PARADO em seguida: o spec do M3
 * o liga, e os marcos anteriores provam o que o sistema faz sem ele.
 */
import { execFile, execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import {
  ALFRED_PORT,
  ALFRED_URL,
  COMPOSE_PROJECT,
  FAKE_EVOLUTION_PORT,
  FAKE_META_SOCIAL_PORT,
  FAKE_R2_PORT,
  FAKE_META_PORT,
  FAKE_WINNINGHUNTER_PORT,
  FAKE_SHOPIFY_PORT,
  FAKE_ULTRAVOX_PORT,
  FAKE_VIDEO_PORT,
  JARVIS_PORT,
  POSTGRES_PORT,
  UPDATER_CONTROL,
  UPDATER_DIR,
} from './env';
import { REPO, RUN_DIR, waitUntil } from './processes';
import { prepareLicensedResources } from './resources';

const run = promisify(execFile);
const INFRA = join(REPO, 'infra');
const SECRETS_DIR = join(RUN_DIR, 'secrets');
const FILES = [
  '-f',
  join(INFRA, 'compose.yml'),
  '-f',
  join(INFRA, 'compose.fake.yml'),
  '-f',
  join(INFRA, 'compose.e2e.yml'),
];

/** Ambiente do `docker compose`: o do processo, mais a pasta de segredos e as portas de teste. */
const composeEnv = (): NodeJS.ProcessEnv => ({
  ...process.env,
  SECRETS_DIR,
  E2E_POSTGRES_PORT: String(POSTGRES_PORT),
  E2E_ALFRED_PORT: String(ALFRED_PORT),
  E2E_JARVIS_PORT: String(JARVIS_PORT),
  E2E_FAKE_SHOPIFY_PORT: String(FAKE_SHOPIFY_PORT),
  E2E_FAKE_EVOLUTION_PORT: String(FAKE_EVOLUTION_PORT),
  E2E_FAKE_ULTRAVOX_PORT: String(FAKE_ULTRAVOX_PORT),
  E2E_FAKE_VIDEO_PORT: String(FAKE_VIDEO_PORT),
  E2E_FAKE_R2_PORT: String(FAKE_R2_PORT),
  E2E_FAKE_WINNINGHUNTER_PORT: String(FAKE_WINNINGHUNTER_PORT),
  E2E_FAKE_META_PORT: String(FAKE_META_PORT),
  E2E_FAKE_META_SOCIAL_PORT: String(FAKE_META_SOCIAL_PORT),
  // O arquivo de controle do atualizador FALSO (M11), montado só de leitura no contêiner dele (compose.e2e.yml).
  E2E_UPDATER_DIR: UPDATER_DIR,
});

const args = (rest: string[]): string[] => ['compose', '-p', COMPOSE_PROJECT, ...FILES, ...rest];

export function composeSync(rest: string[], timeoutMs = 600_000): string {
  return execFileSync('docker', args(rest), {
    env: composeEnv(),
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: timeoutMs,
  });
}

export async function composeAsync(rest: string[], timeoutMs = 120_000): Promise<string> {
  const { stdout } = await run('docker', args(rest), { env: composeEnv(), timeout: timeoutMs });
  return stdout;
}

/** Sobe tudo do zero: segredos novos, volume novo, e espera todos os serviços ficarem saudáveis. */
export function composeUp(): {
  adminUrl: string;
  dbName: string;
  shopifyClientSecret: string;
  evolutionWebhookSecret: string;
  metaSocial: { appSecret: string; verifyToken: string };
  vault: Record<string, string>;
} {
  rmSync(SECRETS_DIR, { recursive: true, force: true });
  execFileSync(
    process.execPath,
    [join(INFRA, 'scripts', 'init-secrets.mjs'), '--dir', SECRETS_DIR],
    {
      stdio: 'ignore',
    },
  );
  // Os recursos da Alfred com a licença da Kling confirmada (P3), montados em /resources nos quatro processos que os leem: sem ela o X5
  // recusa gerar (infra/scripts/licensed-resources.mjs). Define E2E_RESOURCES_DIR, que o `composeEnv` repassa ao Compose.
  prepareLicensedResources();
  mkdirSync(UPDATER_DIR, { recursive: true });
  writeFileSync(UPDATER_CONTROL, '{}\n');
  // Um projeto anterior que sobrou (execução interrompida) tem segredos e volume que não combinam com os novos.
  composeSync(['down', '--volumes', '--remove-orphans']);
  // E2E_NO_BUILD=1 usa as imagens que já existem (o CI as constrói antes, uma vez, com a tag do commit).
  composeSync([
    'up',
    '--detach',
    '--wait',
    '--wait-timeout',
    '180',
    ...(process.env.E2E_NO_BUILD === '1' ? ['--no-build'] : ['--build']),
  ]);

  // O executor subiu (a imagem inicia e conecta com o papel dele), e agora fica parado até o spec do M3 ligá-lo.
  composeSync(['stop', 'alfred-executor']);

  const postgresEnv = readFileSync(join(SECRETS_DIR, 'postgres.env'), 'utf8');
  const password = /^POSTGRES_PASSWORD=(.+)$/m.exec(postgresEnv)?.[1];
  const dbName = /^POSTGRES_DB=(.+)$/m.exec(postgresEnv)?.[1];
  if (!password || !dbName) throw new Error('postgres.env sem senha ou banco');
  // O client secret que o contêiner da API usa para conferir os webhooks da Shopify: os testes assinam com ele.
  const apiEnv = readFileSync(join(SECRETS_DIR, 'api.env'), 'utf8');
  const shopifyClientSecret = /^SHOPIFY_CLIENT_SECRET=(.+)$/m.exec(apiEnv)?.[1];
  if (!shopifyClientSecret) throw new Error('api.env sem SHOPIFY_CLIENT_SECRET');
  // O segredo do webhook do WhatsApp: a Evolution falsa assina com ele (o mesmo valor, no fake-evolution.env) e o teste prova a recusa de outro.
  const evolutionWebhookSecret = /^EVOLUTION_WEBHOOK_SECRET=(.+)$/m.exec(apiEnv)?.[1];
  if (!evolutionWebhookSecret) throw new Error('api.env sem EVOLUTION_WEBHOOK_SECRET');
  // As DMs (M15): o teste assina o comentário com o segredo do app, como a Meta, e faz o aperto de mão com o token de verificação.
  const metaSocial = {
    appSecret: /^META_SOCIAL_APP_SECRET=(.+)$/m.exec(apiEnv)?.[1] ?? '',
    verifyToken: /^META_SOCIAL_VERIFY_TOKEN=(.+)$/m.exec(apiEnv)?.[1] ?? '',
  };
  if (!metaSocial.appSecret || !metaSocial.verifyToken)
    throw new Error('api.env sem META_SOCIAL_APP_SECRET ou META_SOCIAL_VERIFY_TOKEN');
  // As chaves do cofre (M7): as PÚBLICAS estão no api.env; a privada de cada leitor, no .env do processo dele. O teste usa a privada para abrir o que o api cifrou.
  const vault: Record<string, string> = {};
  for (const reader of ['executor', 'agents', 'scheduler', 'api'] as const) {
    const name = reader.toUpperCase();
    const readerEnv = readFileSync(join(SECRETS_DIR, `${reader}.env`), 'utf8');
    const privateKey = new RegExp(`^VAULT_PRIVATE_KEY_${name}=(.+)$`, 'm').exec(readerEnv)?.[1];
    const publicKey = new RegExp(`^VAULT_PUBLIC_KEY_${name}=(.+)$`, 'm').exec(apiEnv)?.[1];
    if (!privateKey || !publicKey)
      throw new Error(`as chaves do cofre de ${reader} não foram geradas (pnpm infra:init)`);
    vault[`E2E_VAULT_PRIVATE_KEY_${name}`] = privateKey;
    vault[`E2E_VAULT_PUBLIC_KEY_${name}`] = publicKey;
  }
  return {
    adminUrl: `postgres://postgres:${password}@127.0.0.1:${POSTGRES_PORT}/${dbName}`,
    dbName,
    shopifyClientSecret,
    evolutionWebhookSecret,
    metaSocial,
    vault,
  };
}

export function composeDown(): void {
  try {
    // O log de um e2e inteiro passa de 1 MB (o limite padrão do `execFileSync` derrubava a gravação e o rastro sumia sem aviso): sem teto.
    writeFileSync(
      join(RUN_DIR, 'compose.log'),
      execFileSync('docker', args(['logs', '--no-color', '--timestamps']), {
        env: composeEnv(),
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
        timeout: 120_000,
        maxBuffer: 1024 * 1024 * 1024,
      }),
    );
  } catch {
    /* sem logs: o teste já falhou por outro motivo */
  }
  composeSync(['down', '--volumes', '--remove-orphans']);
}

/** `alfred invite` dentro do contêiner da API (M11, T-1115), como o install.sh faz no fim. */
export async function inviteInContainer(extra: string[] = []): Promise<string> {
  return composeAsync(['exec', '-T', 'alfred-api', 'node', 'dist/cli.js', 'invite', ...extra]);
}

/** `alfred bootstrap` dentro do contêiner da API, como o operador faria no servidor. */
export async function bootstrapInContainer(): Promise<string> {
  return composeAsync(['exec', '-T', 'alfred-api', 'node', 'dist/cli.js', 'bootstrap']);
}

/** A Alfred cai de verdade: o contêiner é parado (SIGTERM, como num deploy) e o Jarvis perde a API. */
export async function stopApi(): Promise<void> {
  await composeAsync(['stop', 'alfred-api']);
}

/** A Alfred volta; só devolve quando ela responde `/readyz`. */
export async function startApi(): Promise<void> {
  await composeAsync(['start', 'alfred-api']);
  await waitUntil('alfred-api', async () => (await fetch(`${ALFRED_URL}/readyz`)).ok, 60_000);
}

/** O executor liga (o `docker start` do contêiner que a pilha parou). */
export async function startExecutorContainer(): Promise<void> {
  await composeAsync(['start', 'alfred-executor']);
}

/** O executor para (SIGTERM, como num deploy): as propostas liberadas ficam esperando, nada se perde (INV-011). */
export async function stopExecutorContainer(): Promise<void> {
  await composeAsync(['stop', 'alfred-executor']);
}
