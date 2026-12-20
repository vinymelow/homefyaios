/**
 * Ponto de entrada do processo `alfred-api` (rotas HTTP, SSE, autenticação; IMPLEMENTATION.md §4.1).
 *
 * Falha rápida e alto: configuração inválida, banco inacessível ou conexão com o papel errado derrubam o processo
 * antes de ele aceitar a primeira requisição. Um processo que sobe "meio configurado" é pior do que um que não sobe.
 *
 * Desde o M2 (ADR-033) a API também é o motor de políticas (E3): consome a fila `policy.evaluate` (cada proposta nova é
 * avaliada, e o cartão do dono abre) e varre os prazos (a proposta sem resposta vence e nada acontece, INV-011). A política
 * (`knowledge/policies`) é carregada AQUI, no boot: um arquivo inválido impede o processo de subir.
 *
 * (ADR-053) Falta de credencial NÃO derruba a API: sem o client secret da Shopify os webhooks são recusados, sem o número do dono nenhuma
 * mensagem vira ordem, sem o R2 o vídeo não aparece e sem a Ultravox a voz fica desligada. O que o dono conecta em Conexões vale na recarga,
 * dentro do mesmo processo (`lib/reloadable.ts`).
 */
import { createPool } from '@homefy/db';
import { handleBriefing, registerBriefingWorker, type BriefingKind } from './channels/briefing';
import { backfillPasskeyRpId } from './auth/passkeys';
import { ChannelHealthSweeper } from './channels/health';
import { registerInboundWorker } from './channels/inbound';
import { loadChannelLimits } from './channels/limits';
import { registerPlannerWorker } from './channels/planner';
import { CHANNEL_QUEUES, X3_QUEUE } from './channels/queues';
import { loadSocialConfig } from './social/config';
import { X6_QUEUE } from './social/queues';
import { VoiceSweeper } from './channels/voice/session';
import { ConfigError, describeConfig, loadApiConfig } from './config';
import { CredentialVault } from './credentials/vault-store';
import { API_PROBES } from './credentials/probes-api';
import { credentialTestQueue } from './credentials/queues';
import { CredentialTester } from './credentials/tester';
import { registerCredentialTestWorker } from './credentials/worker';
import { buildServer, loadStudioDeps } from './http/server';
import { createLogger } from './lib/log';
import { PgBossQueue } from './lib/queue';
import { queuePollSeconds } from './lib/queue-poll';
import { createScrubber } from './lib/redact';
import { runReloadable, type BootContext, type Running } from './lib/reloadable';
import { describeIntegrations, reportIntegrations } from './system/integrations';
import { loadVaultPublicKeys } from './security/vault-config';
import { DISCOVERY_QUEUES } from './discovery/queues';
import { ORCHESTRATOR_QUEUES } from './orchestrator/queues';
import { PolicyEngine } from './policy/engine';
import { assembleAll } from './agents/prompts';
import { RevisionApplier } from './learning/apply';
import { loadCreativesConfig } from './creatives/config';
import { loadImageProviders } from './page-assets/image-providers';
import { loadCompetitorPolicyLimits } from './discovery/config';
import { loadVideoProviders } from './creatives/video-providers';
import { loadPolicyConfig } from './policy/loader';
import { PolicySweeper } from './policy/sweeper';
import { registerPolicyWorker } from './policy/workers';

const SHUTDOWN_GRACE_MS = 15_000;

async function boot(context: BootContext): Promise<Running> {
  // O cofre (ADR-052, ADR-053): a API abre só a lista fechada (Ultravox, conferência dos webhooks, leitura do R2); o resto ela só cifra.
  const config = loadApiConfig(context.env); // lança ConfigError com TODOS os problemas (falta de credencial NÃO é um deles)

  const logger = createLogger({
    level: config.logLevel,
    service: 'api',
    secrets: [
      config.sessionSecret,
      config.shopify.clientSecret,
      config.whatsapp.webhookSecret,
      // A chave da Ultravox (só existe aqui, INV-026): vazia fora do modo real, e o filtro ignora o que é vazio.
      config.voice.apiKey,
      // O client secret do login Google do domínio (M13; ADR-056): só existe aqui e nunca vai a log nem ao navegador (INV-008).
      config.accessGate.credentials?.clientSecret ?? '',
      ...(config.media?.mode === 'real'
        ? [config.media.accessKeyRead, config.media.secretKeyRead]
        : []),
      ...secretsOf(config.databaseUrl),
    ],
  });
  const pool = createPool(config.databaseUrl, { max: 10, applicationName: 'alfred-api' });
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
    if (rows[0]?.role !== 'api_rw') {
      throw new Error(
        `o alfred-api precisa conectar como "api_rw" (privilégio mínimo), mas conectou como "${rows[0]?.role ?? '?'}"`,
      );
    }

    // M13 (ADR-056 ponto 6): as passkeys de antes da migração 0040 nasceram na origem primária; passam a dizer isso na própria linha.
    const filled = await backfillPasskeyRpId(pool, config.webauthn.rpId);
    if (filled > 0)
      logger.info({ passkeys: filled }, 'passkeys antigas ganharam o RP ID da origem primária');

    // --- Motor de políticas (E3; M2): decide cada proposta e vence o que ninguém respondeu --------------------
    // A política vem primeiro: é o arquivo que o dono mais edita, então é o erro que ele precisa ler antes dos outros (INV-011).
    const policyConfig = loadPolicyConfig(); // política inválida impede o boot, com a lista dos problemas
    const videoProviders = loadVideoProviders(); // idem, com a lista dos problemas
    const creatives = loadCreativesConfig(); // idem (M5): o provedor padrão do pedido de criativos
    // M11 (ADR-049 §3, §5): aplicar uma lição é ato do dono, gravado aqui, depois da regressão (os prompts base, montados dos arquivos do pacote).
    // T-1108/T-1109: a tela Agentes lê as fichas e os playbooks no boot; desativar um agente de que um playbook depende é recusado.
    const studio = loadStudioDeps();
    const applier = new RevisionApplier({ prompts: assembleAll(), dependents: studio.dependents });
    // M12 (ADR-054 ponto 5): a regra única de aprovação (`approval.passkey_above_usd`) vem do mesmo arquivo dos canais; inválido impede o boot.
    const limits = loadChannelLimits(config.timeZones.operator); // cota, silêncio, horários e a passkey: arquivo inválido impede o boot
    // M15 (ADR-073): `social.yaml` lido uma vez, para o webhook, a tela Social e o briefing; inválido impede o boot (INV-011).
    const social = loadSocialConfig();
    const engine = new PolicyEngine({
      effects: { 'agent.apply_revision': applier },
      pool,
      config: policyConfig,
      logger,
      deferHours: config.policy.deferHours,
      strongAboveCents: limits.passkeyAboveCents,
      videoProviders,
      imageProviders: loadImageProviders(),
      ownerTimeZone: config.timeZones.operator,
      // T-1209 (ADR-055 §1): até quantos concorrentes seguir sozinho e há quantos dias anunciando.
      competitorLimits: loadCompetitorPolicyLimits(),
    });
    const queue = new PgBossQueue({
      pool,
      logger,
      pollingIntervalSeconds: queuePollSeconds(process.env),
    });
    await queue.start();
    stops.push(() => queue.stop()); // espera a avaliação em andamento terminar
    queue.watchWorkers(logger);
    // A fila é criada pelo migrador: melhor recusar subir do que perder proposta.
    await queue.assertQueues([
      ORCHESTRATOR_QUEUES.policy,
      CHANNEL_QUEUES.inbound,
      CHANNEL_QUEUES.outbound,
      CHANNEL_QUEUES.briefing,
      X3_QUEUE,
      X6_QUEUE, // M15: o webhook de comentários enfileira a DM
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
      social, // as DMs de ontem e a falha que se repete (M15, T-1610)
      logger,
    };
    await registerBriefingWorker(briefingDeps);
    const channelHealth = new ChannelHealthSweeper({
      pool,
      intervalMs: config.channels.sweepIntervalSeconds * 1000,
      logger,
    });
    channelHealth.start();
    stops.push(() => channelHealth.stop());
    // A conversa por voz que o navegador esqueceu de encerrar vence pelo prazo, contando o prazo inteiro (ADR-040 ponto 5).
    const voiceSweeper = new VoiceSweeper({ deps: { pool, voice: config.voice, logger } });
    voiceSweeper.start();
    stops.push(() => voiceSweeper.stop());
    const sweeper = new PolicySweeper({
      engine,
      intervalMs: config.policy.sweepIntervalSeconds * 1000,
      logger,
    });
    sweeper.start();
    stops.push(() => sweeper.stop());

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
      social,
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
    stops.push(() => app.close()); // primeiro a porta: ninguém novo entra
    await reportIntegrations(pool, {
      startedAt: context.startedAt,
      reloads: context.reloads,
      items: config.integrations,
    });
    logger.info(
      { ...describeConfig(config), integracoes: describeIntegrations(config.integrations) },
      'alfred-api no ar',
    );

    return { stop, logger };
  } catch (error) {
    await stop().catch(() => undefined);
    throw error;
  }
}

/** A senha da URL de conexão, para o logger removê-la de qualquer mensagem de erro. */
function secretsOf(databaseUrl: string): string[] {
  const { password } = new URL(databaseUrl);
  return password ? [decodeURIComponent(password)] : [];
}

runReloadable({
  name: 'alfred-api',
  reader: 'api',
  graceMs: SHUTDOWN_GRACE_MS,
  boot,
}).catch((error: unknown) => {
  // A mensagem de ConfigError nunca contém valores; as de bibliotecas passam pelo filtro de padrões sensíveis.
  const text = error instanceof Error ? error.message : String(error);
  process.stderr.write(
    `alfred-api não subiu: ${error instanceof ConfigError ? text : createScrubber().text(text)}\n`,
  );
  process.exit(1);
});
