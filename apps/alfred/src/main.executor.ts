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
 *    escrita da Evolution, só para o número do dono (INV-001, INV-025), e que o kill switch no nível 3 não para (G-82);
 *  - (ADR-053) sobe SEM as credenciais: cada integração que falta fica desligada e vai para a tela Saúde; o que o dono conecta em Conexões
 *    vale na recarga, sem reiniciar o processo (`lib/reloadable.ts`).
 */
import { uuidv7 } from '@homefy/core';
import { createPool, raiseKillswitch } from '@homefy/db';
import { ConfigError, maskNumber } from './config';
import { CredentialTester } from './credentials/tester';
import { credentialTestQueue } from './credentials/queues';
import { registerCredentialTestWorker } from './credentials/worker';
import { ensureEvolutionWebhook } from './executors/evolution-webhook';
import { EXECUTOR_PROBES } from './executors/probes';
import { runReloadable, type BootContext, type Running } from './lib/reloadable';
import {
  describeIntegrations,
  reportIntegrations,
  type IntegrationReport,
} from './system/integrations';
import { createExecutorEvolution } from './connectors/evolution/writer-access';
import { createExecutorShopify } from './connectors/shopify/writer-access';
import { shopifyAuthSecrets } from './connectors/shopify/token';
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
import { X6Executor } from './executors/x6-social';
import { registerX6Worker, X6Sweeper } from './executors/x6-worker';
import { META_SOCIAL_CONTRACT_VERIFIED } from './connectors/meta-social/version';
import {
  createFakeMetaSocialMediaLookup,
  createMetaSocialMediaLookup,
} from './connectors/meta-social/media';
import {
  createFakeMetaSocialWriter,
  createMetaSocialWriter,
} from './connectors/meta-social/writer';
import { loadSocialConfig } from './social/config';
import { RetentionReplyExecutor } from './executors/retention-reply';
import { RetentionKlaviyoExecutor } from './executors/retention-klaviyo';
import {
  createFakeKlaviyoDraftWriter,
  createKlaviyoDraftWriter,
} from './connectors/klaviyo/drafts';
import { loadRetentionConfig } from './retention/config';
import { X1Executor } from './executors/x1';
import { X2Executor } from './executors/x2';
import { createMetaWriterFor } from './connectors/meta/writer-access';
import { registerX3Worker, X3Sender, X3Sweeper } from './executors/x3';
import { X5Executor } from './executors/x5';
import { X5ImageExecutor } from './executors/x5-images';
import { registerX5Worker, X5Sweeper } from './executors/x5-worker';
import { FakeImageProvider } from './connectors/image/fake';
import { createLogger } from './lib/log';
import { loadImageProviders } from './page-assets/image-providers';
import { PgBossQueue } from './lib/queue';
import { queuePollSeconds } from './lib/queue-poll';
import { createScrubber } from './lib/redact';
import { loadPolicyConfig } from './policy/loader';

/** Uma ação em andamento termina (a escrita na loja e a conferência) antes de o processo sair. */
const SHUTDOWN_GRACE_MS = 30_000;

async function boot(context: BootContext): Promise<Running> {
  const config = loadExecutorConfig(context.env); // lança ConfigError com TODOS os problemas (falta de credencial NÃO é um deles, ADR-053)
  const integrations = new Map<string, IntegrationReport>(
    config.integrations.map((i) => [i.integration, i]),
  );
  const turnOff = (integration: IntegrationReport['integration'], detail: string): void => {
    integrations.set(integration, {
      integration,
      state: 'off',
      simulated: false,
      missing: [],
      detail,
    });
  };

  const { password } = new URL(config.databaseUrl);
  // Tudo o que é segredo neste processo e não pode aparecer em nenhuma linha de log (INV-008).
  const secrets = [
    ...(password ? [decodeURIComponent(password)] : []),
    // Os tokens fixos ou os Client secrets dos dois apps (ADR-058). O token obtido na troca nunca é registrado pelo conector.
    ...(config.shopifyRead.mode === 'real' ? shopifyAuthSecrets(config.shopifyRead.auth) : []),
    ...(config.shopifyWrite?.mode === 'real' ? shopifyAuthSecrets(config.shopifyWrite.auth) : []),
    ...(config.evolution?.mode === 'real' ? [config.evolution.apiKeyWrite] : []),
    ...(config.evolutionWebhook ? [config.evolutionWebhook.secret] : []),
    ...(config.meta.mode === 'real' ? [config.meta.tokenWrite] : []),
    ...(config.video?.mode === 'real'
      ? config.video.provider === 'kling'
        ? [
            config.video.accessKeyWrite,
            ...(config.video.secretKeyWrite === undefined ? [] : [config.video.secretKeyWrite]),
          ]
        : [config.video.apiKeyWrite]
      : []),
    ...(config.media?.mode === 'real'
      ? [config.media.accessKeyWrite, config.media.secretKeyWrite]
      : []),
    ...(config.klaviyoKey ? [config.klaviyoKey] : []),
    ...(config.metaSocial ? [config.metaSocial.pageTokenWrite] : []),
  ];
  const logger = createLogger({ level: config.logLevel, service: 'executor', secrets });
  const pool = createPool(config.databaseUrl, { max: 6, applicationName: 'alfred-executor' });
  const stops: (() => Promise<void>)[] = [];
  const stop = async (): Promise<void> => {
    for (const fn of stops.reverse()) await fn();
    await pool.end();
  };
  try {
    logger.info(
      { cofre: context.vault.report, ativo: context.vault.enabled, recarga: context.reloads },
      'credenciais do cofre (só os nomes)',
    );

    const { rows } = await pool.query<{ role: string }>('SELECT session_user::text AS role');
    if (rows[0]?.role !== 'executor_rw') {
      throw new Error(
        `o alfred-executor precisa conectar como "executor_rw" (privilégio mínimo), mas conectou como "${rows[0]?.role ?? '?'}"`,
      );
    }

    // As regras que decidem: as mesmas do motor de políticas do API (o executor as reaplica no instante da execução, INV-002).
    const policy = loadPolicyConfig(); // regra inválida impede o boot, com a lista dos problemas

    // A loja: o leitor recusa um token que escreve; o escritor recusa um token com qualquer escopo de escrita além de write_products. Sem a loja
    // conectada (ADR-053), ou com a loja recusando os tokens, o X1 fica desligado: a proposta liberada espera (INV-011), o processo segue.
    let shopify: ReturnType<typeof createExecutorShopify> | null = null;
    let store: Awaited<
      ReturnType<ReturnType<typeof createExecutorShopify>['writer']['shop']>
    > | null = null;
    if (config.shopifyWrite !== null && config.shopifyRead.mode !== 'off') {
      const candidate = createExecutorShopify(config.shopifyRead, config.shopifyWrite, { logger });
      try {
        await candidate.reader.shop();
        store = await candidate.writer.shop();
        shopify = candidate;
      } catch (error) {
        logger.error(
          { errorType: error instanceof Error ? error.name : typeof error },
          'a loja recusou os tokens no boot: X1 desligado',
        );
        turnOff('shopify', 'A loja recusou os tokens. Confira em Conexões e use Testar conexão.');
      }
    }

    const queue = new PgBossQueue({
      pool,
      logger,
      pollingIntervalSeconds: queuePollSeconds(process.env),
    });
    await queue.start();
    stops.push(() => queue.stop());
    queue.watchWorkers(logger);
    await queue.assertQueues([
      EXECUTOR_QUEUES.run,
      EXECUTOR_QUEUES.x3,
      EXECUTOR_QUEUES.x5,
      EXECUTOR_QUEUES.x6,
      credentialTestQueue('executor'),
      ...(config.dreamina ? [DREAMINA_QUEUE] : []),
    ]);

    const executor = shopify
      ? new X1Executor({
          pool,
          reader: shopify.reader,
          writer: shopify.writer,
          policy,
          logger,
          staleSeconds: config.executor.staleSeconds,
          maxResumes: config.executor.maxResumes,
          draftVendor: config.executor.draftVendor,
        })
      : null;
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
    // A resposta pré-venda (M12; ADR-055 §6): SÓ em modo falso. Em modo real nem é ligada, então a proposta aprovada espera e nunca sai de verdade.
    const retention =
      config.connectorsMode === 'fake' ? new RetentionReplyExecutor({ pool, logger }) : undefined;
    // O rascunho no Klaviyo (T-730; ADR-071): com a chave em Conexões, o Klaviyo de verdade em modo real e o falso nos demais. Só cria template e
    // campanha em RASCUNHO; agendar e enviar continuam do dono. Sem chave, a proposta aprovada espera (INV-011).
    const klaviyo =
      config.klaviyoKey === null
        ? undefined
        : new RetentionKlaviyoExecutor({
            pool,
            writer:
              config.connectorsMode === 'real'
                ? createKlaviyoDraftWriter({ key: config.klaviyoKey })
                : createFakeKlaviyoDraftWriter(),
            config: loadRetentionConfig(), // arquivo inválido impede o boot
            storeTimeZone: config.timeZones.store,
            logger,
          });
    // O X6 (M15; ADR-073): o comentário que vira DM. Em modo falso, a Meta falsa; em modo real, SÓ com o token da Página e o contrato da Graph
    // conferido numa conta de teste (T-1612): até lá toda DM é pulada com `credential_missing` (INV-007, INV-011). Ligar e desligar post não
    // precisam da Meta, então o X6 está sempre de pé.
    const social = new X6Executor({
      pool,
      writer:
        config.connectorsMode === 'fake'
          ? // A falsa de rede (T-1611) exige o token como a de verdade; sem ela, a falsa de processo, sem rede.
            config.metaSocialFakeUrl === null
            ? createFakeMetaSocialWriter()
            : config.metaSocial === null
              ? null
              : createMetaSocialWriter({
                  pageId: config.metaSocial.pageId,
                  pageToken: config.metaSocial.pageTokenWrite,
                  fakeOrigin: config.metaSocialFakeUrl,
                })
          : config.metaSocial !== null && META_SOCIAL_CONTRACT_VERIFIED
            ? createMetaSocialWriter({
                pageId: config.metaSocial.pageId,
                pageToken: config.metaSocial.pageTokenWrite,
              })
            : null,
      // Achar o id de um Reel colado só pelo link (G-243): as mesmas travas do envio, e a conta do Instagram.
      lookup:
        config.connectorsMode === 'fake'
          ? config.metaSocialFakeUrl === null
            ? createFakeMetaSocialMediaLookup()
            : config.metaSocial?.igUserId
              ? createMetaSocialMediaLookup({
                  igUserId: config.metaSocial.igUserId,
                  pageToken: config.metaSocial.pageTokenWrite,
                  fakeOrigin: config.metaSocialFakeUrl,
                })
              : null
          : config.metaSocial?.igUserId && META_SOCIAL_CONTRACT_VERIFIED
            ? createMetaSocialMediaLookup({
                igUserId: config.metaSocial.igUserId,
                pageToken: config.metaSocial.pageTokenWrite,
              })
            : null,
      policy,
      social: loadSocialConfig(), // arquivo inválido impede o boot
      ownerTimeZone: config.timeZones.operator,
      staleSeconds: config.executor.staleSeconds,
      logger,
    });
    await registerExecutorWorker({
      jobs: queue,
      db: pool,
      executor,
      social,
      videoEnabled: true,
      ...(x2 ? { ads: x2 } : {}),
      ...(retention ? { retention } : {}),
      ...(klaviyo ? { klaviyo } : {}),
      logger,
    });
    await registerX6Worker({ jobs: queue, db: pool, executor: social, logger });
    const x6Sweeper = new X6Sweeper({ executor: social, jobs: queue, logger });
    x6Sweeper.start();
    stops.push(() => x6Sweeper.stop());
    const sweeper = new ExecutorSweeper({
      executor,
      also: [...(x2 ? [x2] : []), social],
      jobs: queue,
      intervalMs: config.executor.sweepIntervalSeconds * 1000,
      logger,
    });
    sweeper.start();
    stops.push(() => sweeper.stop());

    // O X5 (M5; ADR-041): o vídeo. Sem provedor (ou sem armazenamento, ADR-053) ele não gera nada (INV-011): cada proposta de vídeo liberada
    // termina `failed` com a frase "sem provedor configurado", em vez de esperar para sempre. A licença e os preços vêm do arquivo.
    const videoProviders = loadVideoProviders(); // arquivo inválido impede o boot, com a lista dos problemas
    const media = config.media ? createExecutorMedia(config.media, { logger }) : null;
    const video =
      config.video && media ? createExecutorVideo(config.video, { catalog: videoProviders }) : null;
    // A Dreamina (M11; ADR-050): a CLI fixada e a sessão do dono, só neste processo, no volume privado (INV-001). Outra versão da CLI deixa a
    // Dreamina DESLIGADA (INV-007): os testes de contrato valem para a fixada; o resto do executor segue.
    let dreamina: ReturnType<typeof createExecutorDreamina> | null = null;
    if (config.dreamina) {
      let ready = true;
      try {
        mkdirSync(config.dreamina.home, { recursive: true, mode: 0o700 });
        mkdirSync(config.dreamina.stateDir, { recursive: true, mode: 0o700 });
      } catch {
        ready = false; // sem o volume privado não há sessão: a Dreamina fica desligada, o resto segue (INV-011)
      }
      const candidate = createExecutorDreamina(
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
      const installed = ready ? await candidate.session.version().catch(() => null) : null;
      if (!ready) {
        turnOff('dreamina', 'Sem a pasta privada da sessão da Dreamina (DREAMINA_HOME).');
      } else if (installed !== DREAMINA_CLI_VERSION) {
        logger.error(
          { instalada: installed ?? '(não responde)', fixada: DREAMINA_CLI_VERSION },
          'a CLI da Dreamina não é a fixada (INV-007): Dreamina desligada',
        );
        turnOff('dreamina', `A CLI da Dreamina não é a ${DREAMINA_CLI_VERSION} (INV-007).`);
      } else dreamina = candidate;
    }
    const x5 = new X5Executor({
      pool,
      provider: video,
      ...(dreamina && media ? { providers: [dreamina.provider] } : {}),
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
    const image =
      config.image && media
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
    stops.push(() => x5Sweeper.stop());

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

    // O X3 (M4): a Evolution de escrita e o ÚNICO destinatário, o número do dono, vêm da configuração deste processo (INV-025). Sem o WhatsApp
    // conectado (ADR-053) o X3 fica desligado: o que o planejador gravar espera na caixa de saída e sai quando ele for conectado.
    let connection = 'não conectado';
    if (config.evolution !== null && config.operatorDigits !== null) {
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
      stops.push(() => x3Sweeper.stop());
      // A Evolution fora do ar NÃO impede o boot: a mensagem espera na caixa de saída e é enviada quando ela voltar.
      const state = await evolution.writer.connectionState().catch((error: unknown) => {
        logger.warn(
          { err: error },
          'não consegui ver a conexão da Evolution; as mensagens esperam na caixa de saída',
        );
        return 'desconhecida';
      });
      connection = evolution.writer.mode === 'real' ? state : `falsa (${state})`;
      // O webhook da instância (ADR-053 ponto 5): só com a Evolution de verdade (a falsa já entrega ao api pela configuração dela).
      if (config.evolution.mode === 'real' && config.evolutionWebhook !== null) {
        const outcome = await ensureEvolutionWebhook({
          pool,
          writer: evolution.writer,
          instance: config.evolution.instance,
          registration: config.evolutionWebhook,
          logger,
        });
        if (outcome.kind === 'other_destination') {
          integrations.set('whatsapp', {
            integration: 'whatsapp',
            state: 'on',
            simulated: false,
            missing: [],
            detail: `O webhook da instância aponta para outro endereço; para receber ordens, aponte para ${config.evolutionWebhook.url}.`,
          });
        }
      }
    }

    // O "testar conexão" do que só o executor abre (T-1118): uma chamada SÓ de leitura por campo.
    await registerCredentialTestWorker({
      reader: 'executor',
      jobs: queue,
      db: pool,
      tester: new CredentialTester({
        reader: 'executor',
        pool,
        env: process.env,
        probes: EXECUTOR_PROBES,
        logger,
        actor: 'executor:X1',
      }),
      logger,
    });

    const report = [...integrations.values()];
    await reportIntegrations(pool, {
      startedAt: context.startedAt,
      reloads: context.reloads,
      items: report,
    });

    logger.info(
      {
        env: config.env,
        nodeEnv: config.nodeEnv,
        conectores: config.connectorsMode,
        integracoes: describeIntegrations(report),
        loja:
          store === null
            ? 'não conectada (X1 desligado)'
            : shopify?.writer.mode === 'real'
              ? store.domain
              : 'falsa (sem loja de verdade)',
        escopos: store?.scopes ?? [],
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
          : 'sem provedor configurado (VIDEO_PROVIDER) ou sem armazenamento: o X5 não gera nada',
        dreamina: dreamina
          ? {
              cli: config.dreamina?.mode === 'fake' ? 'falsa' : DREAMINA_CLI_VERSION,
              licencaComercialConfirmada: videoProviders.get('dreamina').commercial_use_ok,
              precoPorCredito:
                videoProviders.get('dreamina').credits?.usd_micros_per_credit ?? null,
            }
          : 'desligada',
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
          dono:
            config.operatorDigits === null ? 'não conectado' : maskNumber(config.operatorDigits),
          evolution: connection,
          ritmoMinimo: `${config.x3.minGapMs} ms`,
          tentativas: config.x3.maxAttempts,
        },
      },
      'alfred-executor no ar',
    );
    return { stop, logger };
  } catch (error) {
    await stop().catch(() => undefined);
    throw error;
  }
}

runReloadable({
  name: 'alfred-executor',
  reader: 'executor',
  graceMs: SHUTDOWN_GRACE_MS,
  boot,
}).catch((error: unknown) => {
  const text = error instanceof Error ? error.message : String(error);
  process.stderr.write(
    `alfred-executor não subiu: ${error instanceof ConfigError ? text : createScrubber().text(text)}\n`,
  );
  process.exit(1);
});
