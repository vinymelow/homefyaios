/** A pilha de imagens (infra/compose.yml + infra/compose.e2e.yml): sobe, derruba e mexe nos serviços como um operador. */
import { execFile, execFileSync } from 'node:child_process';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { ALFRED_PORT, ALFRED_URL, COMPOSE_PROJECT, JARVIS_PORT, POSTGRES_PORT } from './env';
import { REPO, RUN_DIR, waitUntil } from './processes';

const run = promisify(execFile);
const INFRA = join(REPO, 'infra');
const SECRETS_DIR = join(RUN_DIR, 'secrets');
const FILES = ['-f', join(INFRA, 'compose.yml'), '-f', join(INFRA, 'compose.e2e.yml')];

/** Ambiente do `docker compose`: o do processo, mais a pasta de segredos e as portas de teste. */
const composeEnv = (): NodeJS.ProcessEnv => ({
  ...process.env,
  SECRETS_DIR,
  E2E_POSTGRES_PORT: String(POSTGRES_PORT),
  E2E_ALFRED_PORT: String(ALFRED_PORT),
  E2E_JARVIS_PORT: String(JARVIS_PORT),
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
export function composeUp(): { adminUrl: string; dbName: string; shopifyClientSecret: string } {
  rmSync(SECRETS_DIR, { recursive: true, force: true });
  execFileSync(
    process.execPath,
    [join(INFRA, 'scripts', 'init-secrets.mjs'), '--dir', SECRETS_DIR],
    {
      stdio: 'ignore',
    },
  );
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

  const postgresEnv = readFileSync(join(SECRETS_DIR, 'postgres.env'), 'utf8');
  const password = /^POSTGRES_PASSWORD=(.+)$/m.exec(postgresEnv)?.[1];
  const dbName = /^POSTGRES_DB=(.+)$/m.exec(postgresEnv)?.[1];
  if (!password || !dbName) throw new Error('postgres.env sem senha ou banco');
  // O client secret que o contêiner da API usa para conferir os webhooks da Shopify: os testes assinam com ele.
  const apiEnv = readFileSync(join(SECRETS_DIR, 'api.env'), 'utf8');
  const shopifyClientSecret = /^SHOPIFY_CLIENT_SECRET=(.+)$/m.exec(apiEnv)?.[1];
  if (!shopifyClientSecret) throw new Error('api.env sem SHOPIFY_CLIENT_SECRET');
  return {
    adminUrl: `postgres://postgres:${password}@127.0.0.1:${POSTGRES_PORT}/${dbName}`,
    dbName,
    shopifyClientSecret,
  };
}

export function composeDown(): void {
  try {
    writeFileSync(
      join(RUN_DIR, 'compose.log'),
      composeSync(['logs', '--no-color', '--timestamps']),
    );
  } catch {
    /* sem logs: o teste já falhou por outro motivo */
  }
  composeSync(['down', '--volumes', '--remove-orphans']);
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
