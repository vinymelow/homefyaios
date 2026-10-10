/**
 * Ponto de entrada do processo `alfred-scheduler` (IMPLEMENTATION.md §4.1, §6.1, §17.4). No M0 ele faz duas coisas:
 *  - DESPACHA o Ledger: lê os eventos novos (LISTEN/NOTIFY + varredura) e cria um job por assinante (INV-022);
 *  - SUPERVISIONA a fila (expira, arquiva e limpa jobs). Só um processo faz isto.
 * Não recebe nenhum token externo (§4.2) e conecta como `scheduler_rw`.
 */
import { createPool } from '@homefy/db';
import { ConfigError, loadSchedulerConfig } from './config';
import { Dispatcher } from './ledger/dispatcher';
import { SUBSCRIPTIONS } from './ledger/subscriptions';
import { createLogger } from './lib/log';
import { PgBossQueue } from './lib/queue';
import { createScrubber } from './lib/redact';
import { installShutdown } from './lib/shutdown';

const SHUTDOWN_GRACE_MS = 20_000;

async function main(): Promise<void> {
  const shutdown = installShutdown({ graceMs: SHUTDOWN_GRACE_MS }); // antes de tudo: um sinal no boot não mata sem limpeza
  const config = loadSchedulerConfig(); // lança ConfigError com TODOS os problemas

  const { password } = new URL(config.databaseUrl);
  const logger = createLogger({
    level: config.logLevel,
    service: 'scheduler',
    secrets: password ? [decodeURIComponent(password)] : [],
  });
  shutdown.useLogger(logger);
  const pool = createPool(config.databaseUrl, { max: 8, applicationName: 'alfred-scheduler' });

  const { rows } = await pool.query<{ role: string }>('SELECT session_user::text AS role');
  if (rows[0]?.role !== 'scheduler_rw') {
    throw new Error(
      `o alfred-scheduler precisa conectar como "scheduler_rw" (privilégio mínimo), mas conectou como "${rows[0]?.role ?? '?'}"`,
    );
  }

  const queue = new PgBossQueue({ pool, supervise: true, logger });
  await queue.start();
  const dispatcher = new Dispatcher({
    pool,
    listenUrl: config.databaseUrl,
    queue,
    subscriptions: SUBSCRIPTIONS,
    logger,
  });
  await dispatcher.start();
  logger.info(
    { env: config.env, nodeEnv: config.nodeEnv, timeZones: config.timeZones },
    'alfred-scheduler no ar',
  );

  shutdown.arm(async () => {
    await dispatcher.stop();
    await queue.stop();
    await pool.end();
  });
}

main().catch((error: unknown) => {
  const text = error instanceof Error ? error.message : String(error);
  process.stderr.write(
    `alfred-scheduler não subiu: ${error instanceof ConfigError ? text : createScrubber().text(text)}\n`,
  );
  process.exit(1);
});
