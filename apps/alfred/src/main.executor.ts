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
 *  - o X5 (M5, ADR-041) gera o vídeo do criativo no provedor e o guarda no R2: assíncrono (cada passada é um job `executor.x5`), grava
 *    o estado antes de cada efeito, não paga duas vezes por dúvida (G-113) e recusa provedor sem licença comercial confirmada;
 *  - o X3 (M4, ADR-039) envia ao WhatsApp do dono o que o `alfred-api` deixou na caixa de saída: o ÚNICO processo com a chave de
 *    escrita da Evolution, só para o número do dono (INV-001, INV-025), e que o kill switch no nível 3 não para (G-82).
 */
import { uuidv7 } from '@homefy/core';
import { createPool, raiseKillswitch } from '@homefy/db';
import { ConfigError, maskNumber } from './config';
import { createExecutorEvolution } from './connectors/evolution/writer-access';
import { createExecutorShopify } from './connectors/shopify/writer-access';
import { createExecutorMedia } from './connectors/storage/writer-access';
import { loadVideoProviders } from './creatives/video-providers';
import {
  createExecutorDreamina,
  createExecutorInspector,
  createExecutorVideo,
} from './connectors/video/writer-access';
import { mkdirSync } from 'node:fs';
import { DREAMINA_CLI_VERSION } from '@homefy/contracts/dreamina';
import { DREAMINA_QUEUE } from './credentials/dreamina-queue';
import { DreaminaSessionWorker, registerDreaminaWorker } from './executors/dreamina-session';
import { loadExecutorConfig } from './executors/config';
import { EXECUTOR_QUEUES } from './executors/queues';
import { ExecutorSweeper } from './executors/sweeper';
import { registerExecutorWorker } from './executors/worker';
import { X1Executor } from './executors/x1';
import { X2Executor } from './executors/x2';
import { createMetaWriterFor } from './connectors/meta/writer-access';
import { registerX3Worker, X3Sender, X3Sweeper } from './executors/x3';
import { X5Executor } from './executors/x5';
import { X5ImageExecutor } from './executors/x5-images';
import { registerX5Worker, X5Sweeper } from './executors/x5-worker';
import { FakeImageProvider } from './connectors/image/fake';
import { mergeVaultEnv, vaultOnChange, watchVault } from './credentials/vault-reader';
import { createLogger } from './lib/log';
import { loadImageProviders } from './page-assets/image-providers';
import { PgBossQueue } from './lib/queue';
import { queuePollSeconds } from './lib/queue-poll';
import { createScrubber } from './lib/redact';
import { installShutdown } from './lib/shutdown';
import { loadPolicyConfig } from './policy/loader';

/** Uma ação em andamento termina (a escrita na loja e a conferência) antes de o processo sair. */
const SHUTDOWN_GRACE_MS = 30_000;

async function main(): Promise<void> {
  const shutdown = installShutdown({ graceMs: SHUTDOWN_GRACE_MS });
  // O cofre de credenciais (M7; ADR-045): com a chave privada deste processo no ambiente, o que o dono conectou no Painel vence a variável de ambiente.
  const vaultEnv = await mergeVaultEnv({ reader: 'executor', env: process.env });
  const config = loadExecutorConfig(vaultEnv.env); // lança ConfigError com TODOS os problemas

  const { password } = new URL(config.databaseUrl);
  // Tudo o que é segredo neste processo e não pode aparecer em nenhuma linha de log (INV-008).
  const secrets = [
    ...(password ? [decodeURIComponent(password)] : []),
    ...(config.shopifyRead.mode === 'real' ? [config.shopifyRead.tokenRead] : []),
    ...(config.shopifyWrite.mode === 'real' ? [config.shopifyWrite.tokenWrite] : []),
    ...(config.evolution.mode === 'real' ? [config.evolution.apiKeyWrite] : []),
    ...(config.meta.mode === 'real' ? [config.meta.tokenWrite] : []),
    ...(config.video?.mode === 'real'
      ? config.video.provider === 'kling'
        ? [config.video.accessKeyWrite, config.video.secretKeyWrite]
        : [config.video.apiKeyWrite]
      : []),
    ...(config.media?.mode === 'real'
      ? [config.media.accessKeyWrite, config.media.secretKeyWrite]
      : []),
  ];
  const logger = createLogger({ level: config.logLevel, service: 'executor', secrets });
  shutdown.useLogger(logger);
  const pool = createPool(config.databaseUrl, { max: 6, applicationName: 'alfred-executor' });
  logger.info(
    { cofre: vaultEnv.report, ativo: vaultEnv.enabled },
    'credenciais do cofre (só os nomes)',
  );
  // Girar, conectar ou revogar vale no próximo boot: o processo encerra com graça e o supervisor o sobe com a configuração nova.
  const onVaultChange = vaultOnChange(process.env); // valida no boot: um valor inválido não pode estourar depois, no vigia
  const vaultWatch = vaultEnv.enabled
    ? watchVault({
        pool,
        reader: 'executor',
        baseline: vaultEnv.fingerprint,
        onChange: () => {
          if (onVaultChange === 'log') {
            logger.warn(
              {},
              'o cofre de credenciais mudou: reinicie o processo para carregar as credenciais novas',
            );
            return;
          }
          logger.warn(
            {},
            'o cofre de credenciais mudou: encerrando para carregar as credenciais novas',
          );
          process.kill(process.pid, 'SIGTERM');
        },
        onError: (error) => logger.warn({ err: error }, 'o vigia do cofre falhou ao consultar'),
      })
    : null;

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

  const queue = new PgBossQueue({
    pool,
    logger,
    pollingIntervalSeconds: queuePollSeconds(process.env),
  });
  await queue.start();
  queue.watchWorkers(logger);
  await queue.assertQueues([
    EXECUTOR_QUEUES.run,
    EXECUTOR_QUEUES.x3,
    EXECUTOR_QUEUES.x5,
    ...(config.dreamina ? [DREAMINA_QUEUE] : []),
  ]);

  const executor = new X1Executor({
    pool,
    reader: shopify.reader,
    writer: shopify.writer,
    policy,
    logger,
    staleSeconds: config.executor.staleSeconds,
    maxResumes: config.executor.maxResumes,
  });
  // O X2 (M6; ADR-047): a Meta de escrita. Sem conta conectada (P1) ele fica desligado e nada de anúncio é escrito (INV-011). Ferramenta da
  // Meta que mudou (INV-007) desliga as escritas e sobe o kill switch ao nível 1 ("sem escala").
  const meta = createMetaWriterFor(config.meta);
  if (meta) {
    meta.gate.onDrift = (problems) => {
      logger.error(
        { problemas: problems },
        'a Meta mudou uma ferramenta de escrita: escritas desligadas',
      );
      raiseKillswitch(pool, {
        level: 1,
        reason: 'X2: ferramenta da Meta mudou (tools.lock.json); escritas de anúncio desligadas',
        actor: 'executor:X2',
        correlationId: uuidv7(),
      }).catch((error: unknown) =>
        logger.error({ err: error }, 'o kill switch não subiu após o drift da Meta'),
      );
    };
  }
  const x2 = meta
    ? new X2Executor({
        pool,
        writer: meta.writer,
        policy,
        logger,
        storeTimeZone: config.timeZones.store,
        staleSeconds: config.executor.staleSeconds,
        maxResumes: config.executor.maxResumes,
      })
    : null;
  await registerExecutorWorker({
    jobs: queue,
    db: pool,
    executor,
    videoEnabled: true,
    ...(x2 ? { ads: x2 } : {}),
    logger,
  });
  const sweeper = new ExecutorSweeper({
    executor,
    ...(x2 ? { also: [x2] } : {}),
    jobs: queue,
    intervalMs: config.executor.sweepIntervalSeconds * 1000,
    logger,
  });
  sweeper.start();

  // O X5 (M5; ADR-041): o vídeo. Sem `VIDEO_PROVIDER` ele não gera nada (INV-011): cada proposta de vídeo liberada termina `failed`
  // com a frase "sem provedor configurado", em vez de esperar para sempre. A licença (`commercial_use_ok`) e os preços vêm do arquivo.
  const videoProviders = loadVideoProviders(); // arquivo inválido impede o boot, com a lista dos problemas
  const video = config.video
    ? createExecutorVideo(config.video, { catalog: videoProviders })
    : null;
  const media = config.media ? createExecutorMedia(config.media, { logger }) : null;
  // A Dreamina (M11; ADR-050): a CLI fixada e a sessão do dono, só neste processo, no volume privado (INV-001). Outra versão da CLI não sobe
  // (INV-007): os testes de contrato valem para a fixada.
  let dreamina: ReturnType<typeof createExecutorDreamina> | null = null;
  if (config.dreamina) {
    mkdirSync(config.dreamina.home, { recursive: true, mode: 0o700 });
    mkdirSync(config.dreamina.stateDir, { recursive: true, mode: 0o700 });
    dreamina = createExecutorDreamina(
      {
        mode: config.dreamina.mode,
        command: config.dreamina.cli,
        home: config.dreamina.home,
        stateDir: config.dreamina.stateDir,
        timeoutMs: config.dreamina.timeoutMs,
        fakeEnv: config.dreamina.fakeEnv,
      },
      { catalog: videoProviders, logger },
    );
    const installed = await dreamina.session.version().catch(() => null);
    if (installed !== DREAMINA_CLI_VERSION) {
      throw new Error(
        `a CLI da Dreamina no executor é a ${installed ?? '(não responde)'}, mas a fixada é a ${DREAMINA_CLI_VERSION} (INV-007): instale a fixada ou tire dreamina de VIDEO_PROVIDER`,
      );
    }
  }
  const x5 = new X5Executor({
    pool,
    provider: video,
    ...(dreamina ? { providers: [dreamina.provider] } : {}),
    catalog: videoProviders,
    media,
    inspector: createExecutorInspector(config.video, {
      fakeDreamina: config.dreamina?.mode === 'fake',
    }),
    policy,
    settings: config.x5,
    ownerTimeZone: config.timeZones.operator,
    logger,
  });
  // O X5 de imagens (M5b; ADR-046): o mesmo armazenamento e a mesma trava de gasto. Sem `IMAGE_PROVIDER` ele não gera nenhuma imagem
  // (INV-011): a proposta liberada termina `failed` com a frase "sem provedor configurado". A licença e o preço vêm do arquivo.
  const imageProviders = loadImageProviders(); // arquivo inválido impede o boot, com a lista dos problemas
  const image = config.image
    ? new FakeImageProvider({
        priceUsdMicros: imageProviders.get('fake').price_per_image_usd_micros,
      })
    : null;
  const x5Images = new X5ImageExecutor({
    pool,
    provider: image,
    catalog: imageProviders,
    media,
    policy,
    settings: config.x5,
    ownerTimeZone: config.timeZones.operator,
    logger,
  });
  await registerX5Worker({ jobs: queue, db: pool, executor: x5, images: x5Images, logger });
  const x5Sweeper = new X5Sweeper({
    executor: x5,
    images: x5Images,
    jobs: queue,
    intervalMs: config.x5.sweepIntervalSeconds * 1000,
    logger,
  });
  x5Sweeper.start();

  // O login da Dreamina pela tela Conexões (T-1111): a API grava o pedido; só este processo fala com a CLI. Conectar não gera nada.
  if (dreamina && config.dreamina) {
    const sessions = new DreaminaSessionWorker({
      pool,
      session: dreamina.session,
      loginWaitSeconds: config.dreamina.loginWaitSeconds,
      logger,
    });
    const orphans = await sessions.recoverOrphans();
    if (orphans > 0)
      logger.warn({ pedidos: orphans }, 'login da Dreamina interrompido pelo reinício');
    await registerDreaminaWorker({ jobs: queue, db: pool, worker: sessions, logger });
  }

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
      video: video
        ? {
            provedor: video.id,
            licencaComercialConfirmada: videoProviders.get(video.id).commercial_use_ok,
            precoVerificado: videoProviders.get(video.id).verified,
            consulta: `${config.x5.pollSeconds} s`,
            armazenamento: config.media?.mode === 'real' ? 'R2' : 'falso',
          }
        : 'sem provedor configurado (VIDEO_PROVIDER): o X5 não gera nada',
      dreamina: config.dreamina
        ? {
            cli: config.dreamina.mode === 'fake' ? 'falsa' : DREAMINA_CLI_VERSION,
            licencaComercialConfirmada: videoProviders.get('dreamina').commercial_use_ok,
            precoPorCredito: videoProviders.get('dreamina').credits?.usd_micros_per_credit ?? null,
          }
        : 'desligada (dreamina fora de VIDEO_PROVIDER)',
      imagem: image
        ? {
            provedor: image.id,
            licencaComercialConfirmada: imageProviders.get(image.id).commercial_use_ok,
            armazenamento: config.media?.mode === 'real' ? 'R2' : 'falso',
          }
        : 'sem provedor configurado (IMAGE_PROVIDER): o X5 não gera imagens',
      anuncios: x2
        ? { x2: `escreve na Meta (${config.meta.mode}), tudo nasce pausado` }
        : 'sem conta Meta conectada: o X2 não escreve nada',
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
    vaultWatch?.stop();
    await sweeper.stop();
    await x3Sweeper.stop();
    await x5Sweeper.stop();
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
