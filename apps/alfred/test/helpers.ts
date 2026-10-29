/**
 * Utilitários dos testes da Alfred. Tudo roda contra o Postgres 17 real do harness do pacote de banco (INV-012).
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { EVENT_EXAMPLES } from '@homefy/contracts/event-examples';
import { type EventType } from '@homefy/contracts';
import { createPool, installQueueSchema, type Pool, type Queryable } from '@homefy/db';
import type { TestDatabase } from '@homefy/db/testing';
import { Dispatcher, type DispatcherOptions } from '../src/ledger/dispatcher';
import { emit, type EmitResult } from '../src/ledger/emit';
import type { Subscriptions } from '../src/ledger/subscriptions';
import type { Logger } from '../src/lib/logger';
import { PgBossQueue, type JobQueue } from '../src/lib/queue';

export interface CapturedLog {
  level: 'debug' | 'info' | 'warn' | 'error';
  obj: object | string;
  msg: string | undefined;
}

export function captureLogger(): Logger & { entries: CapturedLog[] } {
  const entries: CapturedLog[] = [];
  const at =
    (level: CapturedLog['level']) =>
    (obj: object | string, msg?: string): void => {
      entries.push({ level, obj, msg });
    };
  return { entries, debug: at('debug'), info: at('info'), warn: at('warn'), error: at('error') };
}

export interface CliRun {
  code: number | null;
  out: string;
  err: string;
}

/** Roda o CLI (`src/cli.ts` ou o `dist/cli.js` empacotado) como um processo, com ambiente mínimo e explícito. */
export function runCli(
  entry: string,
  args: string[],
  env: Record<string, string>,
): Promise<CliRun> {
  return new Promise((resolve) => {
    const isTypeScript = entry.endsWith('.ts');
    const child = spawn(
      process.execPath,
      [...(isTypeScript ? ['--import', 'tsx'] : []), entry, ...args],
      {
        env: { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '', ...env },
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    );
    let out = '';
    let err = '';
    child.stdout.on('data', (c: Buffer) => (out += c.toString()));
    child.stderr.on('data', (c: Buffer) => (err += c.toString()));
    child.once('exit', (code) => resolve({ code, out, err }));
  });
}

export interface Started {
  child: ChildProcess;
  stdout: () => string;
  stderr: () => string;
  exit: Promise<number | null>;
}

/** Sobe um ponto de entrada (`.ts` via tsx, ou o `.js` empacotado) como processo, com ambiente mínimo e explícito. */
export function startProcess(entry: string, env: Record<string, string>): Started {
  let out = '';
  let err = '';
  const child = spawn(
    process.execPath,
    [...(entry.endsWith('.ts') ? ['--import', 'tsx'] : []), entry],
    {
      env: { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '', ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );
  child.stdout?.on('data', (c: Buffer) => (out += c.toString()));
  child.stderr?.on('data', (c: Buffer) => (err += c.toString()));
  const exit = new Promise<number | null>((resolve) => child.once('exit', (code) => resolve(code)));
  return { child, stdout: () => out, stderr: () => err, exit };
}

export const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

/** Repete `probe` até devolver algo verdadeiro. Falha com a descrição, em vez de travar o teste. */
export async function waitFor<T>(
  what: string,
  probe: () => Promise<T | false | undefined | null>,
  { timeoutMs = 10_000, everyMs = 50 }: { timeoutMs?: number; everyMs?: number } = {},
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await probe();
    if (value) return value;
    if (Date.now() > deadline) throw new Error(`tempo esgotado esperando: ${what}`);
    await sleep(everyMs);
  }
}

/** Três tipos reais do catálogo, emitidos pelo papel `api_rw`; só mudam os consumidores de cada um. */
export const SAMPLE_TYPES = [
  'shopify.product.updated',
  'shopify.order.paid',
  'catalog.synced',
] as const;
export type SampleType = (typeof SAMPLE_TYPES)[number];

export function emitSample(db: Queryable, type: SampleType, n: number): Promise<EmitResult> {
  switch (type) {
    case 'shopify.product.updated':
      return emit(db, {
        type,
        subject: { type: 'product', id: `p-${n}` },
        actor: 'shopify',
        payload: EVENT_EXAMPLES[type],
      });
    case 'shopify.order.paid':
      return emit(db, {
        type,
        subject: { type: 'order', id: `o-${n}` },
        actor: 'shopify',
        payload: EVENT_EXAMPLES[type],
      });
    case 'catalog.synced':
      return emit(db, {
        type,
        subject: { type: 'catalog', id: `c-${n}` },
        actor: 'system',
        payload: EVENT_EXAMPLES[type],
      });
  }
}

/** Emite `count` eventos variados, `concurrency` por vez (a ordem de gravação não importa para os testes). */
export async function emitMany(
  db: Queryable,
  count: number,
  { concurrency = 20, from = 0 }: { concurrency?: number; from?: number } = {},
): Promise<EmitResult[]> {
  const results: EmitResult[] = [];
  for (let i = 0; i < count; i += concurrency) {
    const chunk = Array.from({ length: Math.min(concurrency, count - i) }, (_, k) => {
      const n = from + i + k;
      return emitSample(db, SAMPLE_TYPES[n % SAMPLE_TYPES.length] as SampleType, n);
    });
    results.push(...(await Promise.all(chunk)));
  }
  return results;
}

export const SINK_A = 'test.sink_a';
export const SINK_B = 'test.sink_b';

/** Quem recebe o quê nos testes: `catalog.synced` não tem consumidor de propósito. */
export const SUBSCRIBERS = {
  a: { name: 'sink-a', queue: SINK_A },
  b: { name: 'sink-b', queue: SINK_B },
} as const;

/** As filas pertencem ao migrador (DDL): o teste as cria como administrador, como a produção faz. */
export async function createSinkQueues(db: TestDatabase): Promise<void> {
  await installQueueSchema(db.admin, { queues: [SINK_A, SINK_B] });
}

/** Embrulha uma fila trocando só o que o teste quer interceptar; o resto passa direto. */
export const decorate =
  (override: (inner: JobQueue) => Partial<JobQueue>) =>
  (inner: JobQueue): JobQueue => ({
    start: () => inner.start(),
    stop: () => inner.stop(),
    assertQueues: (names) => inner.assertQueues(names),
    send: (queue, data, options) => inner.send(queue, data, options),
    work: (queue, handler, options) => inner.work(queue, handler, options),
    ...override(inner),
  });

export interface Instance {
  pool: Pool;
  queue: PgBossQueue;
  dispatcher: Dispatcher;
  close(): Promise<void>;
}

/**
 * Uma "instância do alfred-scheduler": pool e fila próprios, conectados COMO `scheduler_rw`.
 * Duas instâncias no mesmo banco se comportam como dois processos.
 */
export async function startInstance(
  db: TestDatabase,
  name: string,
  subscriptions: Subscriptions,
  options: Partial<Omit<DispatcherOptions, 'pool' | 'listenUrl' | 'queue' | 'subscriptions'>> & {
    queue?: (inner: JobQueue) => JobQueue;
  } = {},
): Promise<Instance> {
  const { queue: wrapQueue, ...dispatcherOptions } = options;
  const pool = createPool(db.url('scheduler_rw'), { max: 6, applicationName: name });
  const queue = new PgBossQueue({ pool });
  await queue.start();
  const dispatcher = new Dispatcher({
    pool,
    listenUrl: db.url('scheduler_rw'),
    queue: wrapQueue ? wrapQueue(queue) : queue,
    subscriptions,
    ...dispatcherOptions,
  });
  return {
    pool,
    queue,
    dispatcher,
    async close() {
      await dispatcher.stop();
      await queue.stop();
      await pool.end();
    },
  };
}

/** Quantos jobs existem por (evento, assinante), lido direto da tabela da fila. */
export async function jobCounts(
  db: TestDatabase,
  queues: readonly string[],
): Promise<Map<string, number>> {
  const { rows } = await db.admin.query<{ k: string; n: number }>(
    `SELECT (data->>'eventId') || ':' || (data->>'subscriber') AS k, count(*)::int AS n
       FROM pgboss.job WHERE name = ANY($1::text[]) GROUP BY 1`,
    [queues],
  );
  return new Map(rows.map((r) => [r.k, r.n]));
}

/** Os pares (evento, assinante) que DEVEM existir, calculados a partir do Ledger e das assinaturas. */
export async function expectedJobKeys(
  db: TestDatabase,
  subscriptions: Subscriptions,
): Promise<string[]> {
  const { rows } = await db.admin.query<{ id: string; type: EventType }>(
    'SELECT id, type FROM events',
  );
  return rows.flatMap((e) => subscriptions[e.type].map((s) => `${e.id}:${s.name}`)).sort();
}

export async function countRows(
  db: TestDatabase,
  table: 'events' | 'event_dispatch',
): Promise<number> {
  const { rows } = await db.admin.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${table}`);
  return rows[0]?.n ?? 0;
}
