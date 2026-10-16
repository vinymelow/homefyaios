/**
 * Ponto de entrada do processo `alfred-executor` (IMPLEMENTATION.md §4.1 e §10; ADR-036). É o ÚNICO processo com credencial de
 * escrita de plataforma (INV-001) e o único que muda uma proposta de `allowed`/`approved` para `executing`:
 *  - conecta como `executor_rw`: lê propostas, decisões, aprovações, o kill switch e o catálogo; escreve `actions`,
 *    `shopify_snapshots` (`pre_write`) e eventos como `executor:X1`. O status da proposta só muda por `mark_proposal()`, que
 *    confere de novo no banco que ela está liberada (INV-002);
 *  - não roda modelo de linguagem: o boot recusa a chave da Anthropic no ambiente;
 *  - recusa subir se o token de escrita puder mais do que `write_products` (INV-001) ou se a loja não for em dólar (INV-010);
 *  - o X1 cumpre `shopify.publish_page`, `shopify.update_description` e `shopify.revert_page` pelo laço de sete etapas, sob o
 *    kill switch (`defineWorker`, INV-014), e uma varredura reenfileira o que o aviso do Ledger não entregou;
 *  - o X3 (M4, ADR-039) envia ao WhatsApp do dono o que o `alfred-api` deixou na caixa de saída: o ÚNICO processo com a chave de
 *    escrita da Evolution, só para o número do dono (INV-001, INV-025), e que o kill switch no nível 3 não para (G-82).
 */
import { createPool } from '@homefy/db';
import { ConfigError, maskNumber } from './config';
import { createExecutorEvolution } from './connectors/evolution/writer-access';
import { createExecutorShopify } from './connectors/shopify/writer-access';
import { loadExecutorConfig } from './executors/config';
import { EXECUTOR_QUEUES } from './executors/queues';
import { ExecutorSweeper } from './executors/sweeper';
import { registerExecutorWorker } from './executors/worker';
import { X1Executor } from './executors/x1';
import { registerX3Worker, X3Sender, X3Sweeper } from './executors/x3';
import { createLogger } from './lib/log';
import { PgBossQueue } from './lib/queue';
import { createScrubber } from './lib/redact';
import { installShutdown } from './lib/shutdown';
import { loadPolicyConfig } from './policy/loader';

/** Uma ação em andamento termina (a escrita na loja e a conferência) antes de o processo sair. */
const SHUTDOWN_GRACE_MS = 30_000;

async function main(): Promise<void> {
  const shutdown = installShutdown({ graceMs: SHUTDOWN_GRACE_MS });
  const config = loadExecutorConfig(); // lança ConfigError com TODOS os problemas

  const { password } = new URL(config.databaseUrl);
  // Tudo o que é segredo neste processo e não pode aparecer em nenhuma linha de log (INV-008).
  const secrets = [
    ...(password ? [decodeURIComponent(password)] : []),
    ...(config.shopifyRead.mode === 'real' ? [config.shopifyRead.tokenRead] : []),
    ...(config.shopifyWrite.mode === 'real' ? [config.shopifyWrite.tokenWrite] : []),
    ...(config.evolution.mode === 'real' ? [config.evolution.apiKeyWrite] : []),
  ];
  const logger = createLogger({ level: config.logLevel, service: 'executor', secrets });
  shutdown.useLogger(logger);
  const pool = createPool(config.databaseUrl, { max: 6, applicationName: 'alfred-executor' });

  const { rows } = await pool.query<{ role: string }>('SELECT session_user::text AS role');
  if (rows[0]?.role !== 'executor_rw') {
    throw new Error(
      `o alfred-executor precisa conectar como "executor_rw" (privilégio mínimo), mas conectou como "${rows[0]?.role ?? '?'}"`,
    );
  }

  // As regras que decidem: as mesmas do motor de políticas do API (o executor as reaplica no instante da execução, INV-002).
  const policy = loadPolicyConfig(); // regra inválida impede o boot, com a lista dos problemas

  // A loja: o leitor recusa um token que escreve; o escritor recusa um token com qualquer escopo de escrita além de write_products.
  const shopify = createExecutorShopify(config.shopifyRead, config.shopifyWrite, { logger });
  await shopify.reader.shop();
  const store = await shopify.writer.shop();

  const queue = new PgBossQueue({ pool, logger });
  await queue.start();
  await queue.assertQueues([EXECUTOR_QUEUES.run, EXECUTOR_QUEUES.x3]);

  const executor = new X1Executor({
    pool,
    reader: shopify.reader,
    writer: shopify.writer,
    policy,
    logger,
    staleSeconds: config.executor.staleSeconds,
    maxResumes: config.executor.maxResumes,
  });
  await registerExecutorWorker({ jobs: queue, db: pool, executor, logger });
  const sweeper = new ExecutorSweeper({
    executor,
    jobs: queue,
    intervalMs: config.executor.sweepIntervalSeconds * 1000,
    logger,
  });
  sweeper.start();

  // O X3 (M4): a Evolution de escrita e o ÚNICO destinatário, o número do dono, vêm da configuração deste processo (INV-025).
  const evolution = createExecutorEvolution(config.evolution, { logger });
  const sender = new X3Sender({
    pool,
    writer: evolution.writer,
    operatorDigits: config.operatorDigits,
    settings: config.x3,
    logger,
  });
  await registerX3Worker({ jobs: queue, db: pool, sender, logger });
  const x3Sweeper = new X3Sweeper({
    sender,
    jobs: queue,
    intervalMs: config.x3.sweepIntervalSeconds * 1000,
    logger,
  });
  x3Sweeper.start();
  // A Evolution fora do ar NÃO impede o boot: a mensagem espera na caixa de saída e é enviada quando ela voltar.
  const connection = await evolution.writer.connectionState().catch((error: unknown) => {
    logger.warn(
      { err: error },
      'não consegui ver a conexão da Evolution; as mensagens esperam na caixa de saída',
    );
    return 'desconhecida';
  });

  logger.info(
    {
      env: config.env,
      nodeEnv: config.nodeEnv,
      conectores: config.connectorsMode,
      loja: shopify.writer.mode === 'real' ? store.domain : 'falsa (sem loja de verdade)',
      escopos: store.scopes,
      politica: policy.version.slice(0, 12),
      varredura: `${config.executor.sweepIntervalSeconds} s`,
      acaoParada: `${config.executor.staleSeconds} s`,
      whatsapp: {
        dono: maskNumber(config.operatorDigits),
        evolution: evolution.writer.mode === 'real' ? connection : `falsa (${connection})`,
        ritmoMinimo: `${config.x3.minGapMs} ms`,
        tentativas: config.x3.maxAttempts,
      },
    },
    'alfred-executor no ar',
  );

  shutdown.arm(async () => {
    await sweeper.stop();
    await x3Sweeper.stop();
    await queue.stop();
    await pool.end();
  });
}

main().catch((error: unknown) => {
  const text = error instanceof Error ? error.message : String(error);
  process.stderr.write(
    `alfred-executor não subiu: ${error instanceof ConfigError ? text : createScrubber().text(text)}\n`,
  );
  process.exit(1);
});
