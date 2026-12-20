/**
 * Montagem do servidor HTTP do alfred-api (Fastify 5, ADR-003). Esta função só MONTA; quem escuta a porta é o
 * ponto de entrada (`main.api.ts`) e os testes usam `inject()`/`listen(0)`. Assim o mesmo código roda em produção e
 * no teste, sem versão "de teste" do servidor.
 */
import { InvariantError, uuidv7 } from '@homefy/core';
import type { Pool } from '@homefy/db';
import cookie from '@fastify/cookie';
import Fastify, { type FastifyBaseLogger, type FastifyInstance } from 'fastify';
import { AccessGate } from '../auth/access-gate/gate';
import { WebAuthnDirectory } from '../auth/passkeys';
import { SessionStore } from '../auth/sessions';
import type { CredentialVault } from '../credentials/vault-store';
import { loadChannelLimits, type ChannelLimits } from '../channels/limits';
import type { VoiceSessionDeps } from '../channels/voice/session';
import type { VoiceDepartmentReader } from '../channels/voice/tools';
import { readDepartment } from '../departments/view';
import type { ApiConfig } from '../config';
import { createUltravoxFor, type UltravoxClient } from '../connectors/ultravox';
import { createApiMedia } from '../connectors/storage/reader-access';
import type { MediaReader } from '../connectors/storage/types';
import { loadAdsConfig, type AdsConfig } from '../ads/config';
import { loadCreativesConfig, type CreativesConfig } from '../creatives/config';
import { loadVideoProviders, type VideoProviderCatalog } from '../creatives/video-providers';
import { loadImageProviders, type ImageProviderCatalog } from '../page-assets/image-providers';
import { loadLimitReferences, type LimitReferences } from '../lib/limit-references';
import { loadQualityConfig } from '../lib/quality';
import { loadCompetitorPolicyLimits } from '../discovery/config';
import { PolicyEngine } from '../policy/engine';
import { loadPolicyConfig } from '../policy/loader';
import { EventHub } from '../stream/hub';
import { createAuthHooks } from './auth-hooks';
import { registerCsrfGuard } from './csrf';
import { registerHealthRoutes } from './health';
import { registerProblemHandlers } from './problem';
import { createRateLimiter, type RateLimiter } from './rate-limit';
import { registerActionRoutes } from './routes/actions';
import { registerApprovalRoutes } from './routes/approvals';
import { registerAccessGateRoutes, registerGateHostHook } from './routes/access-gate';
import { registerAccessRoutes } from './routes/access';
import { registerAuthRoutes } from './routes/auth';
import { registerAdsRoutes } from './routes/ads';
import { registerCredentialRoutes } from './routes/credentials';
import { registerDreaminaRoutes } from './routes/dreamina';
import { registerSystemRoutes } from './routes/system';
import { registerInsightRoutes } from './routes/insights';
import { registerDashboardRoutes } from './routes/dashboard';
import { registerRetentionRoutes } from './routes/retention';
import { registerSocialRoutes } from './routes/social';
import { registerAdsPlanRoutes } from './routes/ads-plan';
import { registerCreativeRoutes } from './routes/creatives';
import { registerEvolutionWebhookRoutes } from './routes/evolution-webhooks';
import { registerKillswitchRoutes } from './routes/killswitch';
import { registerLearningRoutes } from './routes/learning';
import { registerAgentRoutes } from './routes/agents';
import { loadAgentDefinitions } from '../agents/definitions';
import { agentsOfPlaybooks, playbookDependents } from '../agents/dependencies';
import { loadPlaybooks } from '../orchestrator/playbook-loader';
import type { StudioDeps } from '../learning/studio';
import { assembleAll } from '../agents/prompts';
import { RevisionApplier } from '../learning/apply';
import { registerLimitRoutes } from './routes/limits';
import { registerMessageRoutes } from './routes/messages';
import { registerOverviewRoutes } from './routes/overview';
import type { JobQueue } from '../lib/queue';
import { registerDiscoveryRoutes } from './routes/discovery';
import { registerLibraryRoutes } from './routes/library';
import { registerProductEngineRoutes } from './routes/product-engine';
import { registerProductRoutes } from './routes/products';
import { registerRunRoutes } from './routes/runs';
import { registerShopifyWebhookRoutes } from './routes/shopify-webhooks';
import { registerStreamRoutes, type StreamRouteDeps } from './routes/stream';
import { registerTestEventRoutes, type BriefingTrigger } from './routes/test-events';
import { registerAttachmentRoutes } from './routes/attachments';
import { registerVoiceRoutes } from './routes/voice';
import { registerVoiceToolRoutes } from './routes/voice-tools';
import { registerMetaWebhookRoutes } from './routes/meta-webhooks';
import { loadSocialConfig, type SocialConfig } from '../social/config';

declare module 'fastify' {
  interface FastifyInstance {
    /** Hub do SSE: um LISTEN por processo, repartido entre as conexões abertas. */
    eventHub: EventHub;
  }
}

export interface ServerDeps {
  config: ApiConfig;
  /** Pool do papel `api_rw`. */
  pool: Pool;
  /** O logger com redação (`createLogger`). */
  logger: FastifyBaseLogger;
  /** A fila (pg-boss sobre `api_rw`): a rota do lote de descoberta só enfileira. Ausente = rota responde 503. */
  jobs?: JobQueue;
  /** Quem aplica as revisões de agente (M11). Quem passa `engine` passa este, o mesmo registrado como efeito dele. */
  applier?: RevisionApplier;
  /** A tela Agentes (M11; T-1108): os agentes do pacote e quem depende de quem. Padrão: os arquivos de `.claude/agents` e os playbooks. */
  studio?: StudioDeps;
  /** Por quanto tempo o `/readyz` reaproveita a conferência da matriz de privilégios (ms). */
  grantsCacheMs?: number;
  /** Limitador das rotas de autenticação sem sessão (padrão: 20 por minuto por IP). Os testes injetam o seu. */
  authLimiter?: RateLimiter;
  /** O portão Google do domínio (M13; ADR-056). Padrão: o que a configuração manda (`config.accessGate`); os testes injetam o deles. */
  accessGate?: AccessGate;
  /** Limitador das rotas abertas do portão (`/auth/google/*`; padrão: 20 por minuto por IP). Os testes injetam o seu. */
  gateLimiter?: RateLimiter;
  /** Ajustes do SSE (os testes encurtam os tempos; em produção valem os padrões da Especificação). */
  stream?: Pick<
    StreamRouteDeps,
    'heartbeatMs' | 'sessionCheckMs' | 'replayLimit' | 'maxBufferedBytes'
  > & {
    hubSweepMs?: number;
    hubOverlapSeqs?: number;
  };
  /** Limitador por IP do webhook da Shopify (padrão: 300 por minuto por IP). Os testes injetam o seu. */
  webhookLimiter?: RateLimiter;
  /** Limitador por IP do webhook da Meta (padrão: 300 por minuto por IP). Os testes injetam o seu. */
  metaWebhookLimiter?: RateLimiter;
  /** `knowledge/ops/social.yaml` (M15; ADR-073): as palavras do comentário → direct. Padrão: o arquivo, lido no boot. */
  social?: SocialConfig;
  /** Limitador por IP do webhook da Evolution (padrão: 300 por minuto por IP: ao reconectar ela entrega o atraso de uma vez). */
  evolutionLimiter?: RateLimiter;
  /** Limitador por IP das ferramentas de voz (padrão: 120 por minuto por IP). Os testes injetam o seu. */
  voiceToolsLimiter?: RateLimiter;
  /** A Ultravox da voz. Padrão: a que a configuração manda (`createUltravoxFor`); `null` = voz desligada. Os testes injetam a deles. */
  ultravox?: UltravoxClient | null;
  /** Os parâmetros dos canais (fuso do dono, teto de custo de IA). O processo (`main.api.ts`) passa os que carregou no boot. */
  channelLimits?: ChannelLimits;
  /** O "agora" da conferência de idade das mensagens do WhatsApp e das contas da voz. Os testes o fixam. */
  clock?: () => Date;
  /** `knowledge/ops/creatives.yaml` (M5): o provedor padrão do pedido de criativos. O processo passa o que carregou no boot. */
  creatives?: CreativesConfig;
  /** `knowledge/ops/ads.yaml` (M6): a janela das somas e o prazo do dado velho da tela Anúncios. */
  ads?: AdsConfig;
  /** O cofre de credenciais (M7; ADR-045). Sem ele, as rotas `/api/credentials` não existem. */
  vault?: CredentialVault;
  /** `knowledge/ops/video-providers.yaml` (M5): a licença e as durações de cada provedor. O processo passa o que carregou no boot. */
  videoProviders?: VideoProviderCatalog;
  /** `knowledge/ops/image-providers.yaml` (M5b): a licença, o preço e o tamanho de cada provedor de imagem. */
  imageProviders?: ImageProviderCatalog;
  /**
   * O leitor do armazenamento dos vídeos (M5, proxy `GET /api/creatives/:id/media`, só leitura). Padrão: o que a configuração manda
   * (`config.media`); `null` = proxy desligado (503). Os testes injetam o deles.
   */
  media?: MediaReader | null;
  /** O tamanho da janela de leitura do proxy do vídeo (os testes o encurtam). */
  mediaWindowBytes?: number;
  /** Os números de referência dos tetos (`knowledge/ops/limits.yaml`, G-115). Padrão: o arquivo; os testes injetam os deles. */
  limitReferences?: LimitReferences;
  /** A meta de "certo de primeira" (`quality.target_adjust_rounds`, ADR-055 §3). Padrão: o arquivo; os testes injetam a deles. */
  qualityTargetAdjustRounds?: number;
  /**
   * Monta e enfileira o briefing AGORA (`POST /api/test/briefing`, G-90). O processo (`main.api.ts`) o liga; a rota só é registrada
   * com `ALLOW_TEST_INJECTION=1` (INV-017).
   */
  briefing?: BriefingTrigger;
  /**
   * O motor de políticas que responde aos cartões. O processo (`main.api.ts`) o monta uma vez e o compartilha com o worker e a
   * varredura; sem ele, o servidor monta o seu a partir das regras de `knowledge/policies` (os testes).
   */
  engine?: PolicyEngine;
  /**
   * Quem lê um departamento para a voz (`department_metrics`, M12). Padrão: a MESMA leitura de `GET /api/departments/:id` (T-1202,
   * `departments/view.ts`). Os testes injetam a deles.
   */
  departments?: VoiceDepartmentReader;
  /** Gancho para registrar rotas a mais antes de a aplicação ficar pronta (usado pelos testes). */
  configure?: (app: FastifyInstance) => void | Promise<void>;
}

export async function buildServer(deps: ServerDeps): Promise<FastifyInstance> {
  // INV-017, também aqui: uma configuração montada à mão nunca liga a injeção de testes em produção.
  if (deps.config.allowTestInjection && deps.config.env === 'production') {
    throw new InvariantError(
      'a injeção de eventos de teste não pode existir em produção (INV-017)',
    );
  }

  const app = Fastify({
    loggerInstance: deps.logger,
    // Id gerado aqui, nunca aceito do cliente (evita injeção de linhas de log) e devolvido em X-Request-Id.
    genReqId: () => uuidv7(),
    requestIdHeader: false,
    // Atrás do Caddy (rede privada do Compose): o IP real vem de X-Forwarded-For só desses endereços.
    trustProxy: ['loopback', 'linklocal', 'uniquelocal'],
    bodyLimit: 1_048_576,
    forceCloseConnections: 'idle',
  });

  app.addHook('onSend', async (request, reply) => {
    void reply.header('X-Request-Id', request.id);
    void reply.header('X-Content-Type-Options', 'nosniff');
    void reply.header('Referrer-Policy', 'no-referrer');
    if (!reply.hasHeader('Cache-Control')) void reply.header('Cache-Control', 'no-store');
  });

  // A API só fala JSON. `text/plain` é um dos tipos que um formulário de outro site consegue enviar sem
  // pré-verificação (CSRF); sem parser, ele cai em 415. Rotas que precisam de corpo bruto (webhooks, T-103)
  // registram o parser delas dentro do próprio escopo.
  app.removeContentTypeParser('text/plain');

  registerProblemHandlers(app);
  await app.register(cookie);
  app.decorateRequest('auth', null);
  const directory = new WebAuthnDirectory(deps.config.webauthn);
  // As origens do Jarvis são uma lista fechada (ADR-056): a Tailscale e, se existir, o domínio.
  registerCsrfGuard(
    app,
    directory.origins.map((o) => o.origin),
  );
  // O portão Google (M13): o que chega com o Host do domínio exige o cookie do portão, em qualquer rota (defesa em profundidade da borda).
  const gate =
    deps.accessGate ??
    new AccessGate({
      config: deps.config.accessGate,
      pool: deps.pool,
      sessionSecret: deps.config.sessionSecret,
      logger: deps.logger,
      ...(deps.clock === undefined ? {} : { clock: deps.clock }),
    });
  registerGateHostHook(app, gate);

  const videoProviders = deps.videoProviders ?? loadVideoProviders();
  const creatives = deps.creatives ?? loadCreativesConfig();
  const ads = deps.ads ?? loadAdsConfig();
  const media =
    deps.media !== undefined
      ? deps.media
      : deps.config.media === null
        ? null
        : createApiMedia(deps.config.media);
  const limitReferences = deps.limitReferences ?? loadLimitReferences();
  const qualityTargetAdjustRounds =
    deps.qualityTargetAdjustRounds ?? loadQualityConfig().targetAdjustRounds;
  // M11 (ADR-049 §3): quem aplica uma revisão de agente aprovada (a regressão e a decisão). O mesmo objeto é o efeito do motor e o "desfazer".
  const studio = deps.studio ?? loadStudioDeps();
  const applier =
    deps.applier ?? new RevisionApplier({ prompts: assembleAll(), dependents: studio.dependents });
  // M12 (ADR-054 ponto 5): a regra única de aprovação (`approval.passkey_above_usd`) e os números da voz vêm do arquivo dos canais.
  const channelLimits = deps.channelLimits ?? loadChannelLimits(deps.config.timeZones.operator);
  const engine =
    deps.engine ??
    new PolicyEngine({
      effects: { 'agent.apply_revision': applier },
      pool: deps.pool,
      config: loadPolicyConfig(),
      logger: deps.logger,
      deferHours: deps.config.policy.deferHours,
      strongAboveCents: channelLimits.passkeyAboveCents,
      videoProviders,
      imageProviders: deps.imageProviders ?? loadImageProviders(),
      ownerTimeZone: deps.config.timeZones.operator,
      storeTimeZone: deps.config.timeZones.store,
      competitorLimits: loadCompetitorPolicyLimits(),
    });

  const sessions = new SessionStore(deps.pool, deps.config.sessionSecret);
  const hooks = createAuthHooks(sessions);
  registerAuthRoutes(app, {
    pool: deps.pool,
    sessions,
    hooks,
    sessionSecret: deps.config.sessionSecret,
    inviteTtlMinutes: deps.config.system.inviteTtlMinutes,
    webauthn: directory,
    gateHost: gate.host,
    limiter: deps.authLimiter ?? createRateLimiter({ windowMs: 60_000, max: 20 }),
  });
  registerAccessGateRoutes(app, {
    gate,
    limiter: deps.gateLimiter ?? createRateLimiter({ windowMs: 60_000, max: 20 }),
  });

  // Webhooks da Shopify (T-103): públicos pela borda, autenticados pela assinatura, FORA de /api (sem sessão nem CSRF).
  registerShopifyWebhookRoutes(app, {
    pool: deps.pool,
    clientSecret: deps.config.shopify.enabled ? deps.config.shopify.clientSecret : null,
    shopDomain: deps.config.shopify.shopDomain,
    limiter: deps.webhookLimiter ?? createRateLimiter({ windowMs: 60_000, max: 300 }),
  });

  // Webhook dos comentários do Instagram e do Facebook (M15; ADR-073): público pela borda, autenticado pela assinatura, FORA de /api.
  const social = deps.social ?? loadSocialConfig();
  registerMetaWebhookRoutes(app, {
    pool: deps.pool,
    appSecret: deps.config.metaSocial.appSecret,
    verifyToken: deps.config.metaSocial.verifyToken,
    keywords: () => social.keywords,
    limiter: deps.metaWebhookLimiter ?? createRateLimiter({ windowMs: 60_000, max: 300 }),
    ...(deps.clock === undefined ? {} : { clock: deps.clock }),
  });

  // Webhook do WhatsApp (T-403): público pela borda, autenticado pelo segredo do cabeçalho, FORA de /api (sem sessão nem CSRF).
  registerEvolutionWebhookRoutes(app, {
    pool: deps.pool,
    whatsapp: deps.config.whatsapp,
    limiter: deps.evolutionLimiter ?? createRateLimiter({ windowMs: 60_000, max: 300 }),
    ...(deps.clock === undefined ? {} : { clock: deps.clock }),
  });

  // A voz (M4; ADR-040): a sessão nasce no servidor, e as ferramentas do modelo entram por uma porta pública protegida pelo token da
  // chamada, FORA de /api (sem sessão nem CSRF).
  const voiceSession: VoiceSessionDeps = {
    pool: deps.pool,
    ultravox: deps.ultravox !== undefined ? deps.ultravox : createUltravoxFor(deps.config.voice),
    voice: deps.config.voice,
    limits: channelLimits,
    sessionSecret: deps.config.sessionSecret,
    publicUrl: deps.config.publicUrl,
    logger: deps.logger,
    ...(deps.clock === undefined ? {} : { clock: deps.clock }),
  };
  registerVoiceToolRoutes(app, {
    pool: deps.pool,
    sessionSecret: deps.config.sessionSecret,
    limiter: deps.voiceToolsLimiter ?? createRateLimiter({ windowMs: 60_000, max: 120 }),
    tools: {
      pool: deps.pool,
      engine,
      limits: channelLimits,
      confirmSeconds: deps.config.voice.confirmSeconds,
      deferHours: deps.config.policy.deferHours,
      // M12 (ADR-054 ponto 4): os mesmos deps da rota `POST /api/feedback`; nenhum executor.
      redo: {
        jobs: deps.jobs ?? null,
        creatives,
        videoProviders,
        fakeConnectors: deps.config.connectorsMode === 'fake',
        storeTimeZone: deps.config.timeZones.store,
        clock: deps.clock ?? (() => new Date()),
      },
      applier,
      revertTtlMinutes: deps.config.policy.revertTtlMinutes,
      // `department_metrics`: a MESMA leitura de `GET /api/departments/:id` (T-1202); os testes de rota podem injetar a deles.
      departments:
        deps.departments ??
        ((id) =>
          readDepartment(
            deps.pool,
            engine,
            id,
            (deps.clock ?? (() => new Date()))(),
            undefined,
            qualityTargetAdjustRounds,
          )),
      // ADR-072: `store_numbers` lê o MESMO Painel de `GET /api/dashboard`, com o fuso da loja e a mesma idade de "atrasado".
      store: {
        timeZone: deps.config.timeZones.store,
        adsStaleAfterMinutes: ads.ingest.stale_after_minutes,
      },
      ...(deps.clock === undefined ? {} : { clock: deps.clock }),
    },
  });

  // Tudo em /api exige sessão. O CSRF (global, acima) já rodou antes deste gancho.
  const hub = new EventHub({
    pool: deps.pool,
    listenUrl: deps.config.databaseUrl,
    logger: deps.logger,
    ...(deps.stream?.hubSweepMs === undefined ? {} : { sweepMs: deps.stream.hubSweepMs }),
    ...(deps.stream?.hubOverlapSeqs === undefined
      ? {}
      : { overlapSeqs: deps.stream.hubOverlapSeqs }),
  });
  app.decorate('eventHub', hub);
  let streams: ReturnType<typeof registerStreamRoutes> | undefined;
  await app.register(
    (api, _options, done) => {
      api.addHook('onRequest', hooks.requireSession);
      registerKillswitchRoutes(api, { pool: deps.pool, hooks });
      registerLimitRoutes(api, { pool: deps.pool, hooks, references: limitReferences });
      registerAccessRoutes(api, { pool: deps.pool, hooks, gate, directory });
      if (deps.vault)
        registerCredentialRoutes(api, {
          hooks,
          vault: deps.vault,
          ...(deps.jobs === undefined ? {} : { jobs: deps.jobs }),
        });
      registerSystemRoutes(api, {
        pool: deps.pool,
        hooks,
        settings: deps.config.system,
        ...(deps.clock === undefined ? {} : { clock: deps.clock }),
      });
      registerDreaminaRoutes(api, {
        pool: deps.pool,
        hooks,
        ...(deps.jobs === undefined ? {} : { jobs: deps.jobs }),
        ...(deps.clock === undefined ? {} : { clock: deps.clock }),
      });
      registerOverviewRoutes(api, {
        pool: deps.pool,
        config: deps.config,
        limits: channelLimits,
        ...(deps.clock === undefined ? {} : { clock: deps.clock }),
      });
      registerMessageRoutes(api, { pool: deps.pool });
      registerProductRoutes(api, { pool: deps.pool });
      registerProductEngineRoutes(api, { pool: deps.pool });
      registerDiscoveryRoutes(api, { pool: deps.pool, jobs: deps.jobs });
      registerLibraryRoutes(api, { pool: deps.pool, media });
      registerActionRoutes(api, {
        pool: deps.pool,
        hooks,
        revertTtlMinutes: deps.config.policy.revertTtlMinutes,
      });
      registerApprovalRoutes(api, {
        pool: deps.pool,
        engine,
        targetAdjustRounds: qualityTargetAdjustRounds,
      });
      registerVoiceRoutes(api, { pool: deps.pool, session: voiceSession });
      registerAttachmentRoutes(api, { pool: deps.pool, limits: deps.config.attachments });
      registerRunRoutes(api, { pool: deps.pool });
      registerCreativeRoutes(api, {
        pool: deps.pool,
        creatives,
        videoProviders,
        fakeConnectors: deps.config.connectorsMode === 'fake',
        media,
        ...(deps.mediaWindowBytes === undefined ? {} : { mediaWindowBytes: deps.mediaWindowBytes }),
      });
      registerInsightRoutes(api, { pool: deps.pool });
      registerRetentionRoutes(api, { pool: deps.pool, jobs: deps.jobs });
      // M15 (ADR-073): ligar cada post ao produto dele (a aprovação do direct automático).
      registerSocialRoutes(api, {
        pool: deps.pool,
        social,
        ...(deps.clock === undefined ? {} : { clock: deps.clock }),
      });
      // M11 (ADR-049): "Reportar falha" e o cartão da lição.
      registerLearningRoutes(api, {
        pool: deps.pool,
        hooks,
        engine,
        applier,
        jobs: deps.jobs,
        creatives,
        videoProviders,
        fakeConnectors: deps.config.connectorsMode === 'fake',
        storeTimeZone: deps.config.timeZones.store,
        ...(deps.clock === undefined ? {} : { clock: deps.clock }),
      });
      // M11 (ADR-049 §6 e §7; T-1108, T-1109): a tela Agentes (a ficha, pedir mudança, criar, rodar, desativar e reativar).
      registerAgentRoutes(api, { pool: deps.pool, hooks, applier, studio, jobs: deps.jobs });
      registerAdsRoutes(api, {
        pool: deps.pool,
        windowDays: ads.ingest.lookback_days,
        staleAfterMinutes: ads.ingest.stale_after_minutes,
        ...(deps.clock === undefined ? {} : { clock: deps.clock }),
      });
      // ADR-069 (T-1532): o Painel — vendas, margem de contribuição, anúncios, custo do sistema e produtos num período.
      registerDashboardRoutes(api, {
        pool: deps.pool,
        storeTimeZone: deps.config.timeZones.store,
        staleAfterMinutes: ads.ingest.stale_after_minutes,
        ...(deps.clock === undefined ? {} : { clock: deps.clock }),
      });
      registerAdsPlanRoutes(api, {
        pool: deps.pool,
        storeTimeZone: deps.config.timeZones.store,
        ...(deps.clock === undefined ? {} : { clock: deps.clock }),
      });
      streams = registerStreamRoutes(api, {
        pool: deps.pool,
        hub,
        sessions,
        ...(deps.stream?.heartbeatMs === undefined ? {} : { heartbeatMs: deps.stream.heartbeatMs }),
        ...(deps.stream?.sessionCheckMs === undefined
          ? {}
          : { sessionCheckMs: deps.stream.sessionCheckMs }),
        ...(deps.stream?.replayLimit === undefined ? {} : { replayLimit: deps.stream.replayLimit }),
        ...(deps.stream?.maxBufferedBytes === undefined
          ? {}
          : { maxBufferedBytes: deps.stream.maxBufferedBytes }),
      });
      // INV-017: sem ALLOW_TEST_INJECTION=1 a rota nem é registrada (404).
      if (deps.config.allowTestInjection) {
        registerTestEventRoutes(api, {
          pool: deps.pool,
          ...(deps.briefing === undefined ? {} : { briefing: deps.briefing }),
        });
      }
      done();
    },
    { prefix: '/api' },
  );
  // Streams abertos seguram o desligamento: encerra-os antes de fechar o servidor, e depois o hub.
  app.addHook('preClose', async () => {
    streams?.closeAll();
  });
  app.addHook('onClose', async () => {
    await hub.stop();
  });

  registerHealthRoutes(app, {
    pool: deps.pool,
    expectedRole: 'api_rw',
    ...(deps.grantsCacheMs === undefined ? {} : { grantsCacheMs: deps.grantsCacheMs }),
  });
  await deps.configure?.(app);

  return app;
}

/** A tela Agentes lida dos arquivos: as fichas do pacote e os playbooks que dependem de cada agente (o boot falha se um arquivo for inválido). */
export function loadStudioDeps(): StudioDeps {
  return {
    definitions: loadAgentDefinitions(),
    dependents: playbookDependents(agentsOfPlaybooks(loadPlaybooks().all())),
  };
}
