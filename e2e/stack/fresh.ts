/**
 * Uma pilha NOVA, sem nenhuma credencial de plataforma (T-1118; ADR-053): banco novo (migrações e papéis de verdade), a API, o agendador, os
 * agentes, o executor e o atualizador falso, cada um com o seu papel e o par de chaves do cofre desta pilha, com `CONNECTIONS_REQUIRED=1` (os
 * conectores falsos exigem a credencial como na produção) e `VAULT_ON_CHANGE=reload` (a recarga por dentro, sem reiniciar). Os serviços falsos de
 * rede são os da pilha principal. O Jarvis é o mesmo: a porta do e2e passa a apontar para esta API (`pointJarvisAt`).
 *
 * Só na pilha nativa (a de imagens não tem como subir uma segunda pilha da Alfred no mesmo Compose).
 */
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { migrateAll, provisionRoles, ROLE_NAMES, type RoleName } from '@homefy/db';
import pg from 'pg';
import { allQueueSpecs } from '../../apps/alfred/src/queues';
import { generateVaultKeyPair } from '../../apps/alfred/src/security/vault';
import {
  ADMIN_DB_URL,
  apiEnv,
  FAKE_EVOLUTION_URL,
  FAKE_META_URL,
  FAKE_R2_URL,
  FAKE_SHOPIFY_URL,
  FAKE_VIDEO_URL,
  FAKE_WINNINGHUNTER_URL,
  FRESH_ALFRED_PORT,
  RESOURCES_DIR,
  UPDATER_CONTROL,
  VAULT_READERS,
} from './env';
import { REPO, RUN_DIR, start, stop, waitForUrl, waitUntil, type Proc } from './processes';

const NODE = process.execPath;
const PASSWORD = (role: string): string => `e2e-password-${role}`;
export const FRESH_ALFRED_URL = `http://127.0.0.1:${FRESH_ALFRED_PORT}`;

export interface FreshStack {
  dbName: string;
  roleUrl(role: RoleName): string;
  adminUrl: string;
  /** Os processos da Alfred desta pilha (o teste confere que seguem os mesmos: não reiniciaram). */
  procs: Record<'api' | 'scheduler' | 'agents' | 'executor' | 'updater', Proc>;
  apiEnv: Record<string, string>;
  close(): Promise<void>;
}

/** O que todo processo da pilha nova recebe: conectores falsos, cada integração exigindo a credencial dela, e a recarga por dentro. */
const COMMON = {
  NODE_ENV: 'development',
  ALFRED_ENV: 'local',
  LOG_LEVEL: 'info',
  CONNECTORS_MODE: 'fake',
  CONNECTIONS_REQUIRED: '1',
  VAULT_ON_CHANGE: 'reload',
  VAULT_WATCH_SECONDS: '2',
};

export async function startFreshStack(): Promise<FreshStack> {
  // --- Banco novo -----------------------------------------------------------------------------------------------------------
  const server = ADMIN_DB_URL();
  const dbName = `e2e_fresh_${Date.now().toString(36)}`;
  const boot = new pg.Pool({ connectionString: server, max: 1 });
  await boot.query(`CREATE DATABASE ${dbName}`);
  await boot.end();
  const at = (user: string, password: string): string => {
    const u = new URL(server);
    u.pathname = `/${dbName}`;
    u.username = user;
    u.password = password;
    return u.toString();
  };
  const adminUrl = (() => {
    const u = new URL(server);
    u.pathname = `/${dbName}`;
    return u.toString();
  })();
  const admin = new pg.Pool({ connectionString: adminUrl, max: 2 });
  await migrateAll(admin, { queues: allQueueSpecs() });
  await provisionRoles(
    admin,
    Object.fromEntries(ROLE_NAMES.map((r) => [r, PASSWORD(r)])) as Record<RoleName, string>,
  );
  await admin.end();
  const roleUrl = (role: RoleName): string => at(role, PASSWORD(role));

  // --- O cofre desta pilha: um par por leitor; a API recebe as públicas e o par dela ---------------------------------------------
  const keys = Object.fromEntries(VAULT_READERS.map((r) => [r, generateVaultKeyPair()])) as Record<
    (typeof VAULT_READERS)[number],
    { publicKey: string; privateKey: string }
  >;

  // A API: o ambiente da pilha principal, menos o que agora vem de Conexões (o client secret da Shopify e o R2), noutra porta e noutro banco.
  const {
    SHOPIFY_CLIENT_SECRET: _secret,
    R2_ENDPOINT: _r2,
    VAULT_PRIVATE_KEY_API: _priv,
    ...base
  } = apiEnv(roleUrl('api_rw'));
  const api = {
    ...base,
    ...COMMON,
    PORT: String(FRESH_ALFRED_PORT),
    ALFRED_PUBLIC_URL: FRESH_ALFRED_URL,
    R2_FAKE_URL: FAKE_R2_URL,
    ...Object.fromEntries(
      VAULT_READERS.map((r) => [`VAULT_PUBLIC_KEY_${r.toUpperCase()}`, keys[r].publicKey]),
    ),
    VAULT_PRIVATE_KEY_API: keys.api.privateKey,
  };

  const procs: FreshStack['procs'] = {
    api: start('fresh-alfred-api', NODE, ['--import', 'tsx', 'apps/alfred/src/main.api.ts'], api),
    scheduler: start(
      'fresh-alfred-scheduler',
      NODE,
      ['--import', 'tsx', 'apps/alfred/src/main.scheduler.ts'],
      {
        ...COMMON,
        DATABASE_URL: roleUrl('scheduler_rw'),
        SHOPIFY_FAKE_URL: FAKE_SHOPIFY_URL,
        META_MCP_FAKE_URL: FAKE_META_URL,
        IMAGE_PROVIDER: 'fake',
        RESOURCES_DIR: RESOURCES_DIR(),
        VAULT_PRIVATE_KEY_SCHEDULER: keys.scheduler.privateKey,
      },
    ),
    agents: start(
      'fresh-alfred-agents',
      NODE,
      ['--import', 'tsx', 'apps/alfred/src/main.agents.ts'],
      {
        ...COMMON,
        DATABASE_URL: roleUrl('agents_rw'),
        WINNINGHUNTER_FAKE_URL: FAKE_WINNINGHUNTER_URL,
        RESOURCES_DIR: RESOURCES_DIR(),
        VAULT_PRIVATE_KEY_AGENTS: keys.agents.privateKey,
      },
    ),
    executor: start(
      'fresh-alfred-executor',
      NODE,
      ['--import', 'tsx', 'apps/alfred/src/main.executor.ts'],
      {
        ...COMMON,
        DATABASE_URL: roleUrl('executor_rw'),
        SHOPIFY_FAKE_URL: FAKE_SHOPIFY_URL,
        EVOLUTION_FAKE_URL: FAKE_EVOLUTION_URL,
        VIDEO_FAKE_URL: FAKE_VIDEO_URL,
        R2_FAKE_URL: FAKE_R2_URL,
        META_MCP_FAKE_URL: FAKE_META_URL,
        IMAGE_PROVIDER: 'fake',
        EXECUTOR_SWEEP_SECONDS: '5',
        X3_MIN_GAP_MS: '0',
        X3_SWEEP_SECONDS: '5',
        RESOURCES_DIR: RESOURCES_DIR(),
        VAULT_PRIVATE_KEY_EXECUTOR: keys.executor.privateKey,
      },
      REPO,
    ),
    updater: start(
      'fresh-alfred-updater',
      NODE,
      ['--import', 'tsx', 'apps/alfred/src/main.updater.ts'],
      {
        NODE_ENV: 'development',
        ALFRED_ENV: 'local',
        LOG_LEVEL: 'info',
        DATABASE_URL: roleUrl('updater_rw'),
        UPDATER_MODE: 'fake',
        FAKE_UPDATER_CONFIG: UPDATER_CONTROL,
        FAKE_UPDATER_CURRENT: '2026.10.29.9',
        UPDATER_SAMPLE_SECONDS: '2',
        UPDATER_POLL_SECONDS: '1',
        UPDATER_BACKUP_EVERY_HOURS: '0',
      },
    ),
  };
  const all = Object.values(procs);
  const close = async (): Promise<void> => {
    await Promise.all(all.map((p) => stop(p)));
    const cleanup = new pg.Pool({ connectionString: server, max: 1 });
    await cleanup.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`).catch(() => undefined);
    await cleanup.end();
  };
  try {
    await waitForUrl('fresh-alfred-api', `${FRESH_ALFRED_URL}/readyz`, procs.api);
    for (const [name, proc] of [
      ['fresh-alfred-scheduler', procs.scheduler],
      ['fresh-alfred-agents', procs.agents],
      ['fresh-alfred-executor', procs.executor],
    ] as const) {
      const ready = name.replace('fresh-', '');
      await waitUntil(
        name,
        async () => {
          if (proc.child.exitCode !== null) {
            throw new Error(`${name} encerrou (${proc.child.exitCode}); veja e2e/.run/${name}.log`);
          }
          return readFileSync(join(RUN_DIR, `${name}.log`), 'utf8').includes(`${ready} no ar`);
        },
        60_000,
      );
    }
  } catch (error) {
    await close();
    throw error;
  }
  return { dbName, roleUrl, adminUrl, procs, apiEnv: api, close };
}

/** `alfred bootstrap` contra a pilha nova: o código do primeiro acesso (o HMAC do segredo de sessão desta API). */
export function freshBootstrapCode(env: Record<string, string>): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      NODE,
      ['--import', 'tsx', join(REPO, 'apps', 'alfred', 'src', 'cli.ts'), 'bootstrap'],
      {
        cwd: REPO,
        env: { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '', ...env },
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    );
    let out = '';
    let err = '';
    child.stdout.on('data', (c: Buffer) => (out += c.toString()));
    child.stderr.on('data', (c: Buffer) => (err += c.toString()));
    child.once('exit', (code) => {
      const found = /([0-9A-Z]{5}(?:-[0-9A-Z]{5}){3})/.exec(out)?.[1];
      if (code === 0 && found) resolve(found);
      else reject(new Error(`alfred bootstrap (pilha nova) falhou (${code}): ${err || out}`));
    });
  });
}
