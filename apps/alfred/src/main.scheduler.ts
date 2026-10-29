/**
 * Ponto de entrada do processo `alfred-scheduler` (IMPLEMENTATION.md §4.1, §6.1, §17.4; ADR-032). Ele:
 *  - DESPACHA o Ledger: lê os eventos novos (LISTEN/NOTIFY + varredura) e cria um job por assinante (INV-022);
 *  - SUPERVISIONA a fila (expira, arquiva e limpa jobs). Só um processo faz isto;
 *  - (M1) SINCRONIZA o catálogo da Shopify: a carga inicial, os webhooks de produto e de estoque e a reconciliação
 *    noturna, com o token de LEITURA. Nunca recebe uma variável terminada em `_WRITE` (INV-001);
 *  - (M2) ORQUESTRA o Product Engine (ADR-033): anda as execuções dos playbooks, sem LLM e sem token externo; (M5) inclui os motores
 *    determinísticos do fluxo de criativos (ADR-041), que gravam os vídeos e as propostas na transação do passo, e o motor que
 *    checa e manda auditar cada vídeo gerado;
 *  - (M4) MARCA a hora dos briefings do dono (08:30 e 20:00 no fuso dele): só enfileira `channels.briefing`; quem compõe e grava na
 *    caixa de saída é o `alfred-api` (ADR-039, G-76). O scheduler não ganha privilégio nenhum sobre as mensagens.
 * Conecta como `scheduler_rw`, que escreve só as colunas de espelho do catálogo, as execuções e o estágio do produto.
 */
import { createProposeTestEngine } from './ads/engines/propose-test';
import { loadDiscoveryConfig, WEEKDAYS } from './discovery/config';
import { loadInsightsConfig } from './insights/config';
import { INSIGHT_QUEUES } from './insights/queues';
import { registerInsightPrepareWorker } from './insights/workers';
import { DISCOVERY_QUEUES } from './discovery/queues';
import { createPool } from '@homefy/db';
import { loadAdsConfig } from './ads/config';
import { E1Shadow } from './ads/e1-shadow';
import { AdsIngest } from './ads/ingest';
import { adsSchedules, registerAdsWorkers } from './ads/workers';
import { briefingSchedules } from './channels/briefing';
import { loadChannelLimits } from './channels/limits';
import { ConfigError, loadSchedulerConfig } from './config';
import { createMetaReaderFor } from './connectors/meta';
import { createShopifyReaderFor } from './connectors/shopify';
import { loadCreativesConfig } from './creatives/config';
import { createCreativeEngines } from './creatives/engines';
import { createApproveCompetitorsEngine } from './research/approve-competitors';
import { loadPageAssetsConfig, readImageProviderId } from './page-assets/config';
import { createPageAssetEngines } from './page-assets/engines';
import { loadImageProviders } from './page-assets/image-providers';
import { CreativeJudge } from './creatives/judge';
import { CreativeSweeper } from './creatives/sweeper';
import { registerCreativeJudgeWorker } from './creatives/worker';
import { loadVideoProviders } from './creatives/video-providers';
import { ensureInitialSync } from './jobs/catalog/boot';
import { CATALOG_QUEUES } from './jobs/catalog/queues';
import { CatalogSync } from './jobs/catalog/sync';
import { registerCatalogWorkers } from './jobs/catalog/workers';
import { DailyScheduler } from './jobs/daily';
import { Heartbeat } from './jobs/heartbeat';
import { Dispatcher } from './ledger/dispatcher';
import { SUBSCRIPTIONS } from './ledger/subscriptions';
import { SCHEDULER_PROBES } from './credentials/probes';
import { CredentialTester } from './credentials/tester';
import { mergeVaultEnv, vaultOnChange, watchVault } from './credentials/vault-reader';
import { registerCredentialTestWorker } from './credentials/worker';
import { createLogger } from './lib/log';
import { PgBossQueue } from './lib/queue';
import { queuePollSeconds } from './lib/queue-poll';
import { createScrubber } from './lib/redact';
import { installShutdown } from './lib/shutdown';
import { Orchestrator } from './orchestrator/engine';
import { loadPlaybooks } from './orchestrator/playbook-loader';
import { Sweeper } from './orchestrator/sweeper';
import { registerOrchestratorWorkers } from './orchestrator/workers';
import { registerLearningWatcher } from './learning/watcher';
import { allQueueSpecs } from './queues';

const SHUTDOWN_GRACE_MS = 20_000;

async function main(): Promise<void> {
  const shutdown = installShutdown({ graceMs: SHUTDOWN_GRACE_MS }); // antes de tudo: um sinal no boot não mata sem limpeza
  // O cofre de credenciais (M7; ADR-045): com a chave privada deste processo no ambiente, o que o dono conectou no Painel vence a variável de ambiente.
  const vaultEnv = await mergeVaultEnv({ reader: 'scheduler', env: process.env });
  const config = loadSchedulerConfig(vaultEnv.env); // lança ConfigError com TODOS os problemas

  const { password } = new URL(config.databaseUrl);
  // Tudo o que é segredo neste processo e não pode aparecer em nenhuma linha de log (INV-008).
  const secrets = [
    ...(password ? [decodeURIComponent(password)] : []),
    ...(config.shopify.mode === 'real' ? [config.shopify.tokenRead] : []),
  ];
  const logger = createLogger({ level: config.logLevel, service: 'scheduler', secrets });
  shutdown.useLogger(logger);
  const pool = createPool(config.databaseUrl, { max: 8, applicationName: 'alfred-scheduler' });
  logger.info(
    { cofre: vaultEnv.report, ativo: vaultEnv.enabled },
    'credenciais do cofre (só os nomes)',
  );
  // Girar, conectar ou revogar vale no próximo boot: o processo encerra com graça e o supervisor o sobe com a configuração nova.
  const onVaultChange = vaultOnChange(process.env); // valida no boot: um valor inválido não pode estourar depois, no vigia
  const vaultWatch = vaultEnv.enabled
    ? watchVault({
        pool,
        reader: 'scheduler',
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
  if (rows[0]?.role !== 'scheduler_rw') {
    throw new Error(
      `o alfred-scheduler precisa conectar como "scheduler_rw" (privilégio mínimo), mas conectou como "${rows[0]?.role ?? '?'}"`,
    );
  }

  const queue = new PgBossQueue({
    pool,
    supervise: true,
    logger,
    pollingIntervalSeconds: queuePollSeconds(process.env),
  });
  await queue.start();
  queue.watchWorkers(logger);
  // Toda fila que este processo usa precisa existir (o migrador as cria): melhor recusar subir do que perder jobs.
  await queue.assertQueues(allQueueSpecs().map((q) => q.name));
  const dispatcher = new Dispatcher({
    pool,
    listenUrl: config.databaseUrl,
    queue,
    subscriptions: SUBSCRIPTIONS,
    logger,
  });
  await dispatcher.start();

  // --- Catálogo (M1): lê a Shopify (a falsa, por padrão; INV-013) e mantém o espelho -----------------
  const reader = createShopifyReaderFor(config.shopify, {
    pageSize: config.catalog.pageSize,
    logger,
  });
  const catalog = new CatalogSync({
    pool,
    reader,
    logger,
    maxRemovedRatio: config.catalog.maxRemovedRatio,
    secrets,
  });
  await registerCatalogWorkers({ jobs: queue, db: pool, sync: catalog, logger });
  // --- Anúncios em modo sombra (M6, ADR-047): a ingestão lê a Meta com o token SÓ de leitura (INV-001). Sem conta conectada (P1) não há leitor
  // e nada é agendado: o resto do sistema segue (INV-011). A cada 3 horas, no relógio de parede do fuso da loja.
  const adsConfig = loadAdsConfig(); // arquivo inválido impede o boot, com a lista dos problemas
  const metaReader = createMetaReaderFor(config.meta);
  if (metaReader !== null) {
    // O E1 em MODO SOMBRA acorda no fim de cada ingestão: só registra o que faria (ADR-047 ponto 1), nunca executa.
    const e1 = new E1Shadow({ pool, config: adsConfig.ingest, logger });
    await registerAdsWorkers({
      jobs: queue,
      db: pool,
      afterIngest: async () => {
        await e1.run();
      },
      ingest: new AdsIngest({
        pool,
        reader: metaReader,
        accountIds: config.meta.mode === 'off' ? [] : config.meta.accountIds,
        config: adsConfig.ingest,
        logger,
      }),
      logger,
    });
  }
  const discovery = loadDiscoveryConfig();
  // A retro semanal do A8 (M7, G-177): dia e hora de arquivo; arquivo inválido impede o boot (INV-011).
  const insights = loadInsightsConfig();
  const daily = new DailyScheduler({
    pool,
    jobs: queue,
    logger,
    schedules: [
      {
        name: 'catalog.reconcile',
        at: config.catalog.reconcileAt,
        timeZone: config.timeZones.store,
        queue: CATALOG_QUEUES.sync,
        data: { kind: 'reconcile', trigger: 'schedule' },
      },
      // Os briefings do dono (M4): uma ocorrência por janela de `knowledge/ops/channels.yaml`, no relógio de parede do fuso dele.
      // Arquivo inválido, ou com fuso diferente do TZ_OPERATOR, impede o boot (como no alfred-api).
      ...briefingSchedules(loadChannelLimits(config.timeZones.operator)),
      ...(metaReader === null ? [] : adsSchedules(adsConfig, config.timeZones.store)),
      // Descoberta (M5a, G-158): o scheduler só ENFILEIRA o lote semanal; quem busca é o alfred-agents (a credencial do WinningHunter
      // só existe lá). Dia e hora vêm de arquivo; sem o bloco `research` o boot recusa (sem o teto, nada roda, INV-011).
      {
        name: 'discovery.weekly',
        at: discovery.batchAt,
        weekday: WEEKDAYS.indexOf(discovery.batchDay),
        timeZone: config.timeZones.store,
        queue: DISCOVERY_QUEUES.batch,
        data: { trigger: 'weekly' },
      },
      // A retro do A8 (M7): o scheduler calcula a semana (ele lê `limits`, o Ledger e as métricas) e entrega ao processo dos agentes.
      {
        name: 'insights.weekly',
        at: insights.retroAt,
        weekday: WEEKDAYS.indexOf(insights.retroDay),
        timeZone: config.timeZones.store,
        queue: INSIGHT_QUEUES.weekly,
        data: {},
      },
    ],
  });
  daily.start();
  await ensureInitialSync(pool, queue, logger);

  // --- Product Engine (M2): o orquestrador anda as execuções dos playbooks (T-201, T-202) ----------
  const playbooks = loadPlaybooks(); // playbook inválido impede o boot, com a lista dos problemas
  // Criativos (M5): os parâmetros e os provedores são lidos no boot (arquivo inválido impede subir, como o playbook); os motores
  // `creatives.approve_round`, `creatives.produce` e `creatives.review` rodam aqui, sem modelo e sem credencial (ADR-041 ponto 2, ADR-043).
  const creativesConfig = loadCreativesConfig();
  const orchestrator = new Orchestrator({
    pool,
    jobs: queue,
    playbooks,
    logger,
    proposalTtlSeconds: config.orchestrator.proposalTtlHours * 3600,
    creatives: creativesConfig,
    storeTimeZone: config.timeZones.store,
    engines: [
      createApproveCompetitorsEngine({ proposalTtlHours: discovery.competitorsTtlHours }),
      // Ativos da página (M5b, ADR-046): o motor só PLANEJA e pergunta; quem gera é o X5, no executor. Sem `IMAGE_PROVIDER` nada é planejado.
      ...createPageAssetEngines({
        provider: readImageProviderId(),
        catalog: loadImageProviders(),
        config: loadPageAssetsConfig(),
      }),
      ...createCreativeEngines({ providers: loadVideoProviders(), config: creativesConfig }),
      // Anúncios (M6, ADR-047): o plano do A7 vira UM cartão `ads.create_paused`; quem cria o rascunho (pausado) é o X2, no executor.
      createProposeTestEngine({
        proposalTtlHours: creativesConfig.round.proposal_ttl_hours,
        storeTimeZone: config.timeZones.store,
      }),
    ],
  });
  await orchestrator.register(); // grava a versão (hash) de cada playbook: execução antiga segue com o dela
  await registerOrchestratorWorkers({ jobs: queue, db: pool, orchestrator, logger });
  // M11 (ADR-049 §2): uma versão aprovada depois de uma queixa do dono pede a lição ao Instrutor (que roda no alfred-agents).
  await registerLearningWatcher({ pool, jobs: queue, logger });
  await registerInsightPrepareWorker({
    jobs: queue,
    db: pool,
    timeZone: config.timeZones.store,
    logger,
    pollingIntervalSeconds: queuePollSeconds(process.env),
  });
  // O "testar conexão" do cofre (T-707): o agendador lê o cofre na hora do teste e faz só uma chamada de leitura (Shopify, Meta).
  await registerCredentialTestWorker({
    reader: 'scheduler',
    jobs: queue,
    db: pool,
    tester: new CredentialTester({
      reader: 'scheduler',
      pool,
      env: process.env,
      probes: SCHEDULER_PROBES,
      logger,
    }),
    logger,
  });
  // O motor de criativos (M5-g): checa o vídeo que o X5 guardou, pede o Auditor e aplica o veredicto e a amostragem. Sem modelo e sem
  // credencial: o Auditor é uma tarefa do `alfred-agents`, que o motor só enfileira e cujo resultado só lê.
  const creativeJudge = new CreativeJudge({
    pool,
    jobs: queue,
    config: creativesConfig,
    providers: loadVideoProviders(),
    logger,
  });
  await registerCreativeJudgeWorker({ jobs: queue, db: pool, judge: creativeJudge, logger });
  const creativeSweeper = new CreativeSweeper({ judge: creativeJudge, logger });
  creativeSweeper.start();
  const sweeper = new Sweeper({
    orchestrator,
    intervalMs: config.orchestrator.sweepIntervalSeconds * 1000,
    logger,
  });
  sweeper.start();

  // Sinal de vida externo: só diz "vivo" se o banco responde e o Ledger está sendo despachado (§17.4).
  const heartbeat =
    config.healthchecksPingUrl === null
      ? null
      : new Heartbeat({
          url: config.healthchecksPingUrl,
          intervalMs: config.heartbeatIntervalSeconds * 1000,
          logger,
          check: async () => {
            await pool.query('SELECT 1');
            return dispatcher.health().reason;
          },
        });
  heartbeat?.start();

  logger.info(
    {
      env: config.env,
      nodeEnv: config.nodeEnv,
      timeZones: config.timeZones,
      conectores: config.connectorsMode,
      meta:
        config.meta.mode === 'off'
          ? 'não conectada'
          : config.meta.mode === 'fake'
            ? 'falsa'
            : 'conectada (leitura)',
      loja:
        config.shopify.mode === 'real'
          ? config.shopify.shopDomain
          : 'falsa (68 produtos sintéticos)',
      reconciliacao: `${config.catalog.reconcileAt} (${config.timeZones.store})`,
      playbooks: playbooks.all().map((p) => `${p.definition.id}@${p.hash.slice(0, 8)}`),
      heartbeat: heartbeat ? `a cada ${config.heartbeatIntervalSeconds} s` : 'desligado',
    },
    'alfred-scheduler no ar',
  );

  shutdown.arm(async () => {
    vaultWatch?.stop();
    await heartbeat?.stop();
    await creativeSweeper.stop();
    await sweeper.stop();
    await daily.stop();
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
