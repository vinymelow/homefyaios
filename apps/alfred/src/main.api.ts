/**
 * Ponto de entrada do processo `alfred-api` (rotas HTTP, SSE, autenticação; IMPLEMENTATION.md §4.1).
 *
 * Falha rápida e alto: configuração inválida, banco inacessível ou conexão com o papel errado derrubam o processo
 * antes de ele aceitar a primeira requisição. Um processo que sobe "meio configurado" é pior do que um que não sobe.
 *
 * Desde o M2 (ADR-033) a API também é o motor de políticas (E3): consome a fila `policy.evaluate` (cada proposta nova é
 * avaliada, e o cartão do dono abre) e varre os prazos (a proposta sem resposta vence e nada acontece, INV-011). A política
 * (`knowledge/policies`) é carregada AQUI, no boot: um arquivo inválido impede o processo de subir.
 */
import { createPool } from '@homefy/db';
import { handleBriefing, registerBriefingWorker, type BriefingKind } from './channels/briefing';
import { ChannelHealthSweeper } from './channels/health';
import { registerInboundWorker } from './channels/inbound';
import { loadChannelLimits } from './channels/limits';
import { registerPlannerWorker } from './channels/planner';
import { CHANNEL_QUEUES, X3_QUEUE } from './channels/queues';
import { VoiceSweeper } from './channels/voice/session';
import { ConfigError, describeConfig, loadApiConfig } from './config';
import { CredentialVault } from './credentials/vault-store';
import { API_PROBES } from './credentials/probes-api';
import { credentialTestQueue } from './credentials/queues';
import { CredentialTester } from './credentials/tester';
import { mergeVaultEnv, vaultOnChange, watchVault } from './credentials/vault-reader';
import { registerCredentialTestWorker } from './credentials/worker';
import { buildServer, loadStudioDeps } from './http/server';
import { createLogger } from './lib/log';
import { PgBossQueue } from './lib/queue';
import { queuePollSeconds } from './lib/queue-poll';
import { createScrubber } from './lib/redact';
import { installShutdown } from './lib/shutdown';
import { loadVaultPublicKeys } from './security/vault-config';
import { DISCOVERY_QUEUES } from './discovery/queues';
import { ORCHESTRATOR_QUEUES } from './orchestrator/queues';
import { PolicyEngine } from './policy/engine';
import { assembleAll } from './agents/prompts';
import { RevisionApplier } from './learning/apply';
import { loadCreativesConfig } from './creatives/config';
import { loadImageProviders } from './page-assets/image-providers';
import { loadVideoProviders } from './creatives/video-providers';
import { loadPolicyConfig } from './policy/loader';
import { PolicySweeper } from './policy/sweeper';
import { registerPolicyWorker } from './policy/workers';

const SHUTDOWN_GRACE_MS = 15_000;

async function main(): Promise<void> {
  const shutdown = installShutdown({ graceMs: SHUTDOWN_GRACE_MS }); // antes de tudo: um sinal no boot não mata sem limpeza
  // O cofre (M11; ADR-052): a API abre só a chave da Ultravox, que o dono conecta pela tela Conexões; o resto do cofre ela só cifra.
  const vaultEnv = await mergeVaultEnv({ reader: 'api', env: process.env });
  const config = loadApiConfig(vaultEnv.env); // lança ConfigError com TODOS os problemas

  const logger = createLogger({
    level: config.logLevel,
    service: 'api',
    secrets: [
      config.sessionSecret,
      config.shopify.clientSecret,
      config.whatsapp.webhookSecret,
      // A chave da Ultravox (só existe aqui, INV-026): vazia fora do modo real, e o filtro ignora o que é vazio.
      config.voice.apiKey,
      ...secretsOf(config.databaseUrl),
    ],
  });
  shutdown.useLogger(logger);
  const pool = createPool(config.databaseUrl, { max: 10, applicationName: 'alfred-api' });
  logger.info(
    { cofre: vaultEnv.report, ativo: vaultEnv.enabled },
    'credenciais do cofre (só os nomes)',
  );
  // Conectar, girar ou revogar a chave da Ultravox vale no próximo boot: a API encerra com graça e o supervisor a sobe de novo.
  const onVaultChange = vaultOnChange(process.env);
  const vaultWatch = vaultEnv.enabled
    ? watchVault({
        pool,
        reader: 'api',
        baseline: vaultEnv.fingerprint,
        onChange: () => {
          if (onVaultChange === 'log') {
            logger.warn({}, 'o cofre mudou: reinicie a API para carregar a chave nova');
            return;
          }
          logger.warn({}, 'o cofre mudou: encerrando para carregar a chave nova');
          process.kill(process.pid, 'SIGTERM');
        },
        onError: (error) => logger.warn({ err: error }, 'o vigia do cofre falhou ao consultar'),
      })
    : null;

  const { rows } = await pool.query<{ role: string }>('SELECT session_user::text AS role');
  if (rows[0]?.role !== 'api_rw') {
    throw new Error(
      `o alfred-api precisa conectar como "api_rw" (privilégio mínimo), mas conectou como "${rows[0]?.role ?? '?'}"`,
    );
  }

  // --- Motor de políticas (E3; M2): decide cada proposta e vence o que ninguém respondeu --------------------
  // A política vem primeiro: é o arquivo que o dono mais edita, então é o erro que ele precisa ler antes dos outros (INV-011).
  const policyConfig = loadPolicyConfig(); // política inválida impede o boot, com a lista dos problemas
  const videoProviders = loadVideoProviders(); // idem, com a lista dos problemas
  const creatives = loadCreativesConfig(); // idem (M5): o provedor padrão do pedido de criativos
  // M11 (ADR-049 §3, §5): aplicar uma lição é ato do dono, gravado aqui, depois da regressão (os prompts base, montados dos arquivos do pacote).
  // T-1108/T-1109: a tela Agentes lê as fichas e os playbooks no boot; desativar um agente de que um playbook depende é recusado.
  const studio = loadStudioDeps();
  const applier = new RevisionApplier({ prompts: assembleAll(), dependents: studio.dependents });
  const engine = new PolicyEngine({
    effects: { 'agent.apply_revision': applier },
    pool,
    config: policyConfig,
    logger,
    deferHours: config.policy.deferHours,
    strongAboveCents: config.policy.strongAboveCents,
    videoProviders,
    imageProviders: loadImageProviders(),
    ownerTimeZone: config.timeZones.operator,
  });
  const queue = new PgBossQueue({
    pool,
    logger,
    pollingIntervalSeconds: queuePollSeconds(process.env),
  });
  await queue.start();
  queue.watchWorkers(logger);
  // A fila é criada pelo migrador: melhor recusar subir do que perder proposta.
  await queue.assertQueues([
    ORCHESTRATOR_QUEUES.policy,
    CHANNEL_QUEUES.inbound,
    CHANNEL_QUEUES.outbound,
    CHANNEL_QUEUES.briefing,
    X3_QUEUE,
    DISCOVERY_QUEUES.batch,
    credentialTestQueue('api'),
  ]);
  await registerPolicyWorker({ jobs: queue, db: pool, engine, logger });
  // M11 (T-1116; ADR-052): o "testar conexão" da chave da Ultravox, o único campo do cofre que a API abre (chamada só de leitura).
  await registerCredentialTestWorker({
    reader: 'api',
    jobs: queue,
    db: pool,
    tester: new CredentialTester({
      reader: 'api',
      pool,
      env: process.env,
      probes: API_PROBES,
      logger,
    }),
    logger,
  });

  // --- Canais com o dono (M4; ADR-039): a mensagem que o webhook gravou vira comando aqui -----------------
  const limits = loadChannelLimits(config.timeZones.operator); // cota, silêncio e horários: arquivo inválido impede o boot
  await registerInboundWorker({
    pool,
    jobs: queue,
    engine,
    limits,
    deferHours: config.policy.deferHours,
    logger,
    // M11 (ADR-049 §1): `FALHA <cartão> …` pede a versão seguinte pelo mesmo caminho da rota `POST /api/feedback`.
    redo: {
      creatives,
      videoProviders,
      fakeConnectors: config.connectorsMode === 'fake',
      storeTimeZone: config.timeZones.store,
    },
  });
  // O planejador decide SE, QUANDO e O QUÊ avisar (cota, silêncio, crítico); quem envia é o X3, no executor.
  await registerPlannerWorker({
    pool,
    jobs: queue,
    engine,
    limits,
    channels: config.channels,
    deferHours: config.policy.deferHours,
    logger,
  });
  // O briefing das 08:30 e das 20:00: o scheduler só marca a hora; compor e gravar na caixa de saída é daqui.
  const briefingDeps = {
    pool,
    jobs: queue,
    limits,
    channels: config.channels,
    logger,
  };
  await registerBriefingWorker(briefingDeps);
  const channelHealth = new ChannelHealthSweeper({
    pool,
    intervalMs: config.channels.sweepIntervalSeconds * 1000,
    logger,
  });
  channelHealth.start();
  // A conversa por voz que o navegador esqueceu de encerrar vence pelo prazo, contando o prazo inteiro (ADR-040 ponto 5).
  const voiceSweeper = new VoiceSweeper({ deps: { pool, voice: config.voice, logger } });
  voiceSweeper.start();
  const sweeper = new PolicySweeper({
    engine,
    intervalMs: config.policy.sweepIntervalSeconds * 1000,
    logger,
  });
  sweeper.start();

  const app = await buildServer({
    config,
    pool,
    logger,
    jobs: queue,
    engine,
    applier,
    studio,
    creatives,
    videoProviders,
    channelLimits: limits,
    // O cofre (M7; ADR-045): a API só tem as chaves PÚBLICAS dos processos leitores (cifra selada); sem elas, os campos ficam não graváveis.
    vault: new CredentialVault({ pool, publicKeys: loadVaultPublicKeys(process.env) }),
    // A rota de teste do briefing (G-90) existe só com ALLOW_TEST_INJECTION=1 (INV-017); o servidor a registra ou não.
    briefing: (kind: BriefingKind, day?: string) =>
      handleBriefing(
        briefingDeps,
        { kind, dueAt: new Date().toISOString() },
        { force: true, ...(day === undefined ? {} : { day }) },
      ),
  });
  await app.listen({ host: config.host, port: config.port });
  logger.info(describeConfig(config), 'alfred-api no ar');

  shutdown.arm(async () => {
    vaultWatch?.stop();
    await app.close(); // primeiro a porta: ninguém novo entra
    await sweeper.stop();
    await voiceSweeper.stop();
    await channelHealth.stop();
    await queue.stop(); // espera a avaliação em andamento terminar
    await pool.end();
  });
}

/** A senha da URL de conexão, para o logger removê-la de qualquer mensagem de erro. */
function secretsOf(databaseUrl: string): string[] {
  const { password } = new URL(databaseUrl);
  return password ? [decodeURIComponent(password)] : [];
}

main().catch((error: unknown) => {
  // A mensagem de ConfigError nunca contém valores; as de bibliotecas passam pelo filtro de padrões sensíveis.
  const text = error instanceof Error ? error.message : String(error);
  process.stderr.write(
    `alfred-api não subiu: ${error instanceof ConfigError ? text : createScrubber().text(text)}\n`,
  );
  process.exit(1);
});
