/**
 * Servidor de teste: o MESMO `buildServer` de produção, ligado a um Postgres 17 real como o papel `api_rw`,
 * com o logger real (com redação) escrevendo em memória para os testes poderem inspecionar o que sairia no log.
 */
import { createPool, type Pool } from '@homefy/db';
import { createTestDatabase, type TestDatabase } from '@homefy/db/testing';
import type { FastifyInstance } from 'fastify';
import { loadApiConfig, type ApiConfig } from '../../src/config';
import { createRateLimiter } from '../../src/http/rate-limit';
import { buildServer, type ServerDeps } from '../../src/http/server';
import { createLogger } from '../../src/lib/log';

export interface MemoryLog {
  lines: string[];
  /** Tudo o que foi escrito, como um texto só (para procurar segredos). */
  text(): string;
  /** Cada linha já interpretada. */
  entries(): Record<string, unknown>[];
  write(chunk: string): void;
}

export function memoryLog(): MemoryLog {
  const lines: string[] = [];
  return {
    lines,
    write: (chunk) => {
      lines.push(chunk);
    },
    text: () => lines.join(''),
    entries: () => lines.map((l) => JSON.parse(l) as Record<string, unknown>),
  };
}

export interface TestApp {
  app: FastifyInstance;
  db: TestDatabase;
  /** Pool de `api_rw` usado pela aplicação. */
  pool: Pool;
  config: ApiConfig;
  log: MemoryLog;
  close(): Promise<void>;
}

export interface TestAppOptions {
  /** Variáveis de ambiente a mais (ou a sobrescrever) sobre o ambiente local de teste. */
  env?: Record<string, string>;
  /** Campos da configuração já carregada a trocar (por exemplo, o modo dos conectores, que `env` não troca sem as credenciais reais). */
  config?: Partial<ApiConfig>;
  /** Banco já existente (para compartilhar entre aplicações do mesmo teste). Padrão: cria um novo. */
  db?: TestDatabase;
  extra?: Pick<
    ServerDeps,
    | 'grantsCacheMs'
    | 'configure'
    | 'authLimiter'
    | 'gateLimiter'
    | 'accessGate'
    | 'webhookLimiter'
    | 'evolutionLimiter'
    | 'stream'
    | 'engine'
    | 'clock'
    | 'briefing'
    | 'ultravox'
    | 'channelLimits'
    | 'voiceToolsLimiter'
    | 'creatives'
    | 'ads'
    | 'videoProviders'
    | 'media'
    | 'mediaWindowBytes'
    | 'limitReferences'
    | 'jobs'
    | 'vault'
    | 'departments'
    | 'metaSocialLimiter'
    | 'social'
  >;
}

export const TEST_ORIGIN = 'http://localhost:3000';

export async function createTestApp(options: TestAppOptions = {}): Promise<TestApp> {
  const db = options.db ?? (await createTestDatabase());
  const config: ApiConfig = {
    ...loadApiConfig({
      NODE_ENV: 'test',
      DATABASE_URL: db.url('api_rw'),
      LOG_LEVEL: 'debug',
      ...options.env,
    }),
    ...options.config,
  };
  const log = memoryLog();
  const logger = createLogger({
    level: config.logLevel,
    destination: log,
    secrets: [
      config.sessionSecret,
      config.shopify.clientSecret,
      config.whatsapp.webhookSecret,
      config.voice.apiKey,
      config.accessGate.credentials?.clientSecret ?? '',
      ...passwordsOf(config.databaseUrl),
    ],
    service: 'api-test',
  });
  const pool = createPool(config.databaseUrl, { max: 6, applicationName: 'test-api' });
  const app = await buildServer({
    config,
    pool,
    logger,
    // Limite folgado por padrão: os fluxos de teste fazem muitas chamadas seguidas do mesmo IP.
    authLimiter: createRateLimiter({ windowMs: 60_000, max: 10_000 }),
    webhookLimiter: createRateLimiter({ windowMs: 60_000, max: 10_000 }),
    evolutionLimiter: createRateLimiter({ windowMs: 60_000, max: 10_000 }),
    ...options.extra,
  });
  return {
    app,
    db,
    pool,
    config,
    log,
    async close() {
      await app.close();
      await pool.end();
      if (!options.db) await db.close();
    },
  };
}

function passwordsOf(url: string): string[] {
  const { password } = new URL(url);
  return password ? [decodeURIComponent(password)] : [];
}
