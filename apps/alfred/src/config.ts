/**
 * Configuração do processo alfred-api, lida do ambiente UMA vez no boot e validada INTEIRA: se algo estiver
 * errado, o processo não sobe e a mensagem lista todos os problemas de uma vez.
 *
 * Regras que protegem o dinheiro (IMPLEMENTATION.md §4.3, §15.2, §17.1):
 *  - INV-013: `CONNECTORS_MODE` padrão é `fake`. `real` só em staging e produção; produção EXIGE `real` e todas as
 *    variáveis explícitas (nada de padrão de desenvolvimento em produção).
 *  - INV-017: `ALLOW_TEST_INJECTION=1` jamais vale em produção; o boot recusa a combinação.
 *  - O ambiente é declarado em `ALFRED_ENV`. `NODE_ENV=production` sem `ALFRED_ENV` é erro: é impossível "cair" em
 *    desenvolvimento por esquecimento, e staging usa imagens de produção (`NODE_ENV=production`).
 * Mensagens de erro nunca repetem o valor recebido (podem ser segredos).
 */
import {
  assertTimeZone,
  DEFAULT_OPERATOR_TZ,
  DEFAULT_STORE_TZ,
  ValidationError,
} from '@homefy/core';
import { ATTACHMENT_DEFAULT_LIMITS } from '@homefy/contracts';
import { GOOGLE_OIDC, accessRedirectUri } from '@homefy/contracts/access';
import type { OutputAgentId } from '@homefy/contracts/agents';
import { ROLE_NAMES, type RoleName } from '@homefy/db';
import {
  AGENT_OVERLAY_MODES,
  DEFAULT_AGENT_SETTINGS,
  DEFAULT_CUSTOM_AGENT_SETTINGS,
  MODEL_ALIASES,
  OUTPUT_AGENT_IDS,
  dollarsToMicros,
  type AgentOverlayMode,
  type AgentSettings,
} from './agents/settings';
import { FAKE_OPERATOR_DIGITS } from './connectors/evolution/fake/server';
import { parseFakeShopifyUrl } from './connectors/shopify/fake/remote';
import type { ShopifyAuth } from './connectors/shopify/token';
import { SHOP_DOMAIN_PATTERN, SHOPIFY_API_VERSION } from './connectors/shopify/version';
import { assertBucketName, parseMediaEndpoint } from './connectors/storage/endpoint';
import { FAKE_R2_BUCKET } from './connectors/storage/fake/keys';
import type { MediaReadConfig } from './connectors/storage/reader-access';
import { parseFakeUltravoxUrl } from './connectors/ultravox/fake/remote';
import { ULTRAVOX_API_ORIGIN } from './connectors/ultravox/version';
import { DEFECT_KINDS, type DefectKind } from './connectors/video/fake/defects';
import { parseFakeMetaUrl } from './connectors/meta/fake/remote';
import type { MetaReadConfig } from './connectors/meta';
import type { MetaPostsReadConfig } from './connectors/meta-social/reader-access';
import { parseFakeWinningHunterUrl } from './connectors/winninghunter/fake/remote';
import type { LogLevel } from './lib/log';
import { findWriteCredentials } from './security/write-credentials';
import {
  Integrations,
  missingSlots,
  slotOfEnv,
  type IntegrationReport,
} from './system/integrations';

export const ALFRED_ENVS = ['local', 'staging', 'production'] as const;
export type AlfredEnv = (typeof ALFRED_ENVS)[number];

export const CONNECTORS_MODES = ['fake', 'record', 'real'] as const;
export type ConnectorsMode = (typeof CONNECTORS_MODES)[number];

const NODE_ENVS = ['development', 'test', 'production'] as const;
type NodeEnv = (typeof NODE_ENVS)[number];

const LOG_LEVELS: readonly LogLevel[] = [
  'fatal',
  'error',
  'warn',
  'info',
  'debug',
  'trace',
  'silent',
];

/** Segredo de sessão de desenvolvimento: só vale em `ALFRED_ENV=local`. Nunca em staging ou produção. */
export const LOCAL_SESSION_SECRET = 'local-development-only-session-secret-do-not-use-elsewhere';

/** O client secret da Shopify de desenvolvimento (assina os webhooks de teste): só vale em `ALFRED_ENV=local`. */
export const LOCAL_SHOPIFY_CLIENT_SECRET = 'local-development-only-shopify-client-secret-not-real';

/** O segredo do webhook da Evolution de desenvolvimento (a falsa assina com ele): só vale em `ALFRED_ENV=local`. */
export const LOCAL_EVOLUTION_WEBHOOK_SECRET =
  'local-development-only-evolution-webhook-secret-not-real';

/** A loja da Shopify FALSA (68 produtos sintéticos): de quem os webhooks locais dizem vir. */
export const FAKE_SHOP_DOMAIN_DEFAULT = 'homefy-fixture.myshopify.com';

/** Um par (origem, RP ID) em que o Jarvis abre e a passkey vale (ADR-056 ponto 6). */
export interface WebauthnOrigin {
  /** `https://host[:porta]`, sem caminho. */
  origin: string;
  /** O host da origem (o RP ID mais estreito possível: uma passkey nunca vale em mais de um site). */
  rpId: string;
  /** `primary`: a Tailscale (reserva e administração, sem portão). `public`: o domínio, atrás do login Google. */
  kind: 'primary' | 'public';
}

/**
 * O portão Google (M13; ADR-056). `publicOrigin` nulo = o domínio não existe (só a Tailscale). `credentials` nulo = falta o client id ou o client
 * secret em Conexões: o domínio responde 503 e nada entra (INV-011). `idp` diz a que endereços o fluxo fala: o Google real (constantes
 * fixadas, `GOOGLE_OIDC`) ou, só com conectores falsos, o Google FALSO de teste (`GOOGLE_LOGIN_FAKE_URL`).
 */
export interface AccessGateConfig {
  publicOrigin: string | null;
  /**
   * O NOME do host do domínio, sem porta: a defesa em profundidade da API recusa o que chega com este Host sem o cookie do portão. Sem porta de
   * propósito: o Caddy repassa o host sem ela (`X-Forwarded-Host`), e o mesmo nome em outra porta é o mesmo site.
   */
  host: string | null;
  /** A URI de redirecionamento FIXA (`<origem pública>/auth/google/callback`). */
  redirectUri: string | null;
  credentials: { clientId: string; clientSecret: string } | null;
  idp: GoogleIdpEndpoints | null;
  /** A validade do cookie do portão quando o dono não definiu `access.gate_session_minutes`, em minutos. Padrão: 480 (15 a 1440). */
  sessionMinutesDefault: number;
}

export interface GoogleIdpEndpoints {
  /** O `iss` esperado (o Google aceita também `issuerAlt`). */
  issuers: readonly string[];
  discovery: string;
  authorization: string;
  token: string;
  jwks: string;
  /** `true`: o Google falso de teste (INV-013). */
  simulated: boolean;
}

export interface ApiConfig {
  env: AlfredEnv;
  nodeEnv: NodeEnv;
  host: string;
  port: number;
  /** Conexão do papel `api_rw`. Contém senha: nunca registrar. */
  databaseUrl: string;
  /** `ALFRED_PUBLIC_URL`, sem barra final. */
  publicUrl: string;
  /** A origem PRIMÁRIA do Jarvis (a Tailscale: reserva e administração): `JARVIS_ORIGIN`. Aceita pelo CSRF e pelo WebAuthn. */
  jarvisOrigin: string;
  /**
   * WebAuthn (ADR-056 ponto 6): `rpId` é o da origem primária; `origins` é a lista FECHADA de pares (origem, RP ID) em que a cerimônia pode
   * acontecer (a primária primeiro e, se `JARVIS_PUBLIC_ORIGIN` existir, o domínio). Uma passkey só vale no RP ID em que nasceu.
   */
  webauthn: { rpId: string; rpName: string; origins: readonly WebauthnOrigin[] };
  /** O portão Google do domínio do Jarvis (M13; ADR-056): credenciais, endereços do provedor e validade padrão. */
  accessGate: AccessGateConfig;
  sessionSecret: string;
  timeZones: { store: string; operator: string };
  connectorsMode: ConnectorsMode;
  /** Como a API confere os webhooks da Shopify (T-103). */
  shopify: ShopifyWebhookConfig;
  /** Como a API confere o webhook dos comentários do Instagram e do Facebook (M15; ADR-073). */
  metaSocial: MetaSocialWebhookConfig;
  allowTestInjection: boolean;
  /** O motor de políticas (E3) que roda dentro da API (M2; ADR-033). */
  policy: PolicySettings;
  /** O WhatsApp do dono, no lado da API (M4; ADR-039): quem manda, com que segredo e quão recente. */
  whatsapp: WhatsappInboundConfig;
  /** O planejador dos avisos ao dono (M4; ADR-039): prazo curto, varredura de saúde, e o desligamento do silêncio em teste. */
  channels: ChannelsConfig;
  /** A voz do Jarvis (M4; ADR-040): a Ultravox, a duração da chamada, a janela da confirmação e o custo estimado. */
  voice: VoiceConfig;
  /** Os limites dos anexos do dono (ADR-067): configuração, nunca fixos no código. */
  attachments: AttachmentsConfig;
  /**
   * O armazenamento dos vídeos visto da API (M5; ADR-041 ponto 6): só LEITURA, para o proxy `GET /api/creatives/:id/media`. `null` =
   * `R2_ENDPOINT` não definido: o proxy responde 503 e o resto da API funciona (INV-011: sem armazenamento, sem vídeo na tela).
   */
  media: MediaReadConfig | null;
  /** O convite de primeiro acesso e a tela Ajustes (M11; ADR-051): prazo do convite e quando a saúde da VPS avisa. */
  system: SystemOpsConfig;
  /** O que ligou e o que ficou desligado por falta de credencial (ADR-053): a tela Saúde e o `/readyz` mostram. */
  integrations: readonly IntegrationReport[];
  logLevel: LogLevel;
}

/** Parâmetros da operação pela interface (M11; ADR-051 ponto 3; IMPLEMENTATION.md §17.6). */
export interface SystemOpsConfig {
  /** Validade do link de convite de primeiro acesso, em minutos. Padrão: 1440 (24 h; 10 a 10080). */
  inviteTtlMinutes: number;
  /** CPU acima disto (%) por `warnMinutes` vira aviso na tela. Padrão: 80 (50 a 100). */
  cpuWarnPct: number;
  /** Disco acima disto (%) por `warnMinutes` vira aviso na tela. Padrão: 80 (50 a 100). */
  diskWarnPct: number;
  /** Por quanto tempo seguido acima do limite, em minutos. Padrão: 60 (5 a 1440). */
  warnMinutes: number;
  /** Sem leitura do updater há mais que isto (segundos), ele está fora e o "Atualizar" desliga (INV-011). Padrão: 180 (30 a 3600). */
  updaterStaleSeconds: number;
}

export const DEFAULT_SYSTEM_OPS: Readonly<SystemOpsConfig> = Object.freeze({
  inviteTtlMinutes: 1440,
  cpuWarnPct: 80,
  diskWarnPct: 80,
  warnMinutes: 60,
  updaterStaleSeconds: 180,
});

/**
 * O login Google do domínio do Jarvis (M13; ADR-056). `JARVIS_PUBLIC_ORIGIN` ausente = o domínio não existe e nada disto roda. Com ele, o client
 * id e o client secret vêm de Conexões (o cofre os funde ao ambiente, ADR-052/053; `GOOGLE_LOGIN_CLIENT_ID`/`_SECRET` são a reserva): sem eles a
 * integração fica DESLIGADA e o domínio responde 503, mas a API sobe (INV-011; ADR-053 ponto 3). Os endereços do Google são fixos (`GOOGLE_OIDC`,
 * INV-007); só com conectores falsos o fluxo fala com o Google FALSO (`GOOGLE_LOGIN_FAKE_URL`, INV-013) e, sem ele, fica desligado.
 */
const GOOGLE_CLIENT_ID_PATTERN = /^[0-9]{6,}-[a-z0-9_]{6,}\.apps\.googleusercontent\.com$/;

function readAccessGate(
  base: EnvironmentBase,
  wiring: Wiring,
  publicOrigin: string | undefined,
  problems: string[],
): AccessGateConfig {
  const sessionMinutesDefault = ((): number => {
    const raw = base.get('ACCESS_GATE_SESSION_MINUTES');
    if (raw === undefined) return 480;
    const n = Number(raw);
    if (!Number.isInteger(n) || n < 15 || n > 1440) {
      problems.push('ACCESS_GATE_SESSION_MINUTES deve ser um inteiro entre 15 e 1440');
      return 480;
    }
    return n;
  })();
  const off: AccessGateConfig = {
    publicOrigin: null,
    host: null,
    redirectUri: null,
    credentials: null,
    idp: null,
    sessionMinutesDefault,
  };
  const fakeRaw = base.get('GOOGLE_LOGIN_FAKE_URL');
  if (
    (fakeRaw !== undefined || base.get('GOOGLE_LOGIN_FAKE_BROWSER_URL') !== undefined) &&
    wiring.real
  ) {
    problems.push('GOOGLE_LOGIN_FAKE_URL só vale com CONNECTORS_MODE=fake (INV-013)');
  }
  if (publicOrigin === undefined) return off;

  const clientId = base.get('GOOGLE_LOGIN_CLIENT_ID');
  const clientSecret = base.get('GOOGLE_LOGIN_CLIENT_SECRET');
  const common = {
    publicOrigin,
    host: new URL(publicOrigin).hostname,
    redirectUri: accessRedirectUri(publicOrigin),
    sessionMinutesDefault,
  };
  const missing = missingSlots(base.get, ['GOOGLE_LOGIN_CLIENT_ID', 'GOOGLE_LOGIN_CLIENT_SECRET']);
  const disabled = (detail?: string): AccessGateConfig => {
    wiring.integrations.off('access_gate', {
      missing,
      ...(detail === undefined ? {} : { detail }),
    });
    return { ...common, credentials: null, idp: null };
  };
  if (clientId === undefined || clientSecret === undefined) {
    return disabled(
      'Sem o ID e a chave do cliente Google, o domínio do Jarvis responde 503 e ninguém entra.',
    );
  }
  if (!GOOGLE_CLIENT_ID_PATTERN.test(clientId)) {
    return disabled(
      'O ID do cliente Google não está no formato (termina em .apps.googleusercontent.com).',
    );
  }
  if (clientSecret.length < 16) {
    return disabled('A chave secreta do cliente Google parece incompleta.');
  }

  let idp: GoogleIdpEndpoints;
  if (wiring.real) {
    idp = {
      issuers: [GOOGLE_OIDC.issuer, GOOGLE_OIDC.issuerAlt],
      discovery: GOOGLE_OIDC.discovery,
      authorization: GOOGLE_OIDC.authorization,
      token: GOOGLE_OIDC.token,
      jwks: GOOGLE_OIDC.jwks,
      simulated: false,
    };
  } else {
    if (fakeRaw === undefined) return disabled('Falta o Google falso (GOOGLE_LOGIN_FAKE_URL).');
    let fake: URL;
    try {
      fake = new URL(fakeRaw);
      if (
        (fake.protocol !== 'http:' && fake.protocol !== 'https:') ||
        fake.username ||
        fake.password ||
        fake.pathname !== '/' ||
        fake.search ||
        fake.hash
      ) {
        throw new Error('forma');
      }
    } catch {
      problems.push(
        'GOOGLE_LOGIN_FAKE_URL deve ser http://host:porta, sem caminho, parâmetros ou credencial',
      );
      return disabled();
    }
    // O navegador pode enxergar o provedor falso em outro endereço (a pilha de imagens: ele está fora da rede do Compose).
    const browserRaw = base.get('GOOGLE_LOGIN_FAKE_BROWSER_URL');
    let browser = fake.origin;
    if (browserRaw !== undefined) {
      try {
        const parsed = new URL(browserRaw);
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') throw new Error('esquema');
        browser = parsed.origin;
      } catch {
        problems.push('GOOGLE_LOGIN_FAKE_BROWSER_URL deve ser http://host:porta');
      }
    }
    idp = {
      issuers: [fake.origin],
      discovery: `${fake.origin}/.well-known/openid-configuration`,
      authorization: `${browser}/authorize`,
      token: `${fake.origin}/token`,
      jwks: `${fake.origin}/jwks`,
      simulated: true,
    };
  }
  wiring.integrations.on('access_gate', { simulated: idp.simulated });
  return { ...common, credentials: { clientId, clientSecret }, idp };
}

function readSystemOps(base: EnvironmentBase, problems: string[]): SystemOpsConfig {
  const integer = (name: string, fallback: number, min: number, max: number): number => {
    const raw = base.get(name);
    if (raw === undefined) return fallback;
    const n = Number(raw);
    if (!Number.isInteger(n) || n < min || n > max) {
      problems.push(`${name} deve ser um inteiro entre ${min} e ${max}`);
      return fallback;
    }
    return n;
  };
  const d = DEFAULT_SYSTEM_OPS;
  return {
    inviteTtlMinutes: integer('AUTH_INVITE_TTL_MINUTES', d.inviteTtlMinutes, 10, 10_080),
    cpuWarnPct: integer('SYSTEM_CPU_WARN_PCT', d.cpuWarnPct, 50, 100),
    diskWarnPct: integer('SYSTEM_DISK_WARN_PCT', d.diskWarnPct, 50, 100),
    warnMinutes: integer('SYSTEM_WARN_MINUTES', d.warnMinutes, 5, 1440),
    updaterStaleSeconds: integer('SYSTEM_UPDATER_STALE_SECONDS', d.updaterStaleSeconds, 30, 3600),
  };
}

/**
 * Parâmetros do planejador de avisos (ADR-039 ponto 6; G-79). A cota, o horário silencioso, os briefings e as janelas dos cartões são de
 * `knowledge/ops/*.yaml` (`channels/limits.ts`); aqui ficam os que mudam por ambiente.
 */
export interface ChannelsConfig {
  /** Quanto antes do prazo um cartão de prazo curto sai fora da janela dos cartões, em minutos. Padrão: 60 (0 a 720). */
  expiryLeadMinutes: number;
  /** De quanto em quanto tempo a varredura de saúde dos canais olha, em segundos. Padrão: 60 (5 a 3600). */
  sweepIntervalSeconds: number;
  /** `true` desliga o horário silencioso. SÓ em `ALFRED_ENV=local`: é o que deixa o e2e independer da hora em que roda. */
  quietHoursOff: boolean;
  /**
   * Quanto um briefing pode atrasar (o scheduler caiu na hora marcada) e ainda sair, em minutos. Passado isso ele é descartado:
   * um briefing da manhã às 14:00, ou às 03:00, é pior que nenhum (INV-011). Padrão: 120 (5 a 720).
   */
  briefingMaxLateMinutes: number;
}

export const DEFAULT_CHANNELS: Readonly<ChannelsConfig> = Object.freeze({
  expiryLeadMinutes: 60,
  sweepIntervalSeconds: 60,
  quietHoursOff: false,
  briefingMaxLateMinutes: 120,
});

function readChannels(base: EnvironmentBase, problems: string[]): ChannelsConfig {
  const integer = (name: string, fallback: number, min: number, max: number): number => {
    const raw = base.get(name);
    if (raw === undefined) return fallback;
    const n = Number(raw);
    if (!Number.isInteger(n) || n < min || n > max) {
      problems.push(`${name} deve ser um inteiro entre ${min} e ${max}`);
      return fallback;
    }
    return n;
  };
  const override = base.get('CHANNELS_QUIET_HOURS_OVERRIDE');
  let quietHoursOff = false;
  if (override !== undefined) {
    if (override !== 'off') problems.push('CHANNELS_QUIET_HOURS_OVERRIDE só aceita o valor "off"');
    else if (!base.isLocal) {
      problems.push(
        `CHANNELS_QUIET_HOURS_OVERRIDE só vale com ALFRED_ENV=local (o horário silencioso protege o dono em ${base.env})`,
      );
    } else quietHoursOff = true;
  }
  return {
    expiryLeadMinutes: integer(
      'CHANNELS_EXPIRY_LEAD_MINUTES',
      DEFAULT_CHANNELS.expiryLeadMinutes,
      0,
      720,
    ),
    sweepIntervalSeconds: integer(
      'CHANNELS_SWEEP_SECONDS',
      DEFAULT_CHANNELS.sweepIntervalSeconds,
      5,
      3600,
    ),
    quietHoursOff,
    briefingMaxLateMinutes: integer(
      'CHANNELS_BRIEFING_MAX_LATE_MINUTES',
      DEFAULT_CHANNELS.briefingMaxLateMinutes,
      5,
      720,
    ),
  };
}

/**
 * A voz do Jarvis no lado da API (ADR-040; INV-026). A chave da Ultravox existe só neste processo. `off`: o ambiente é de verdade
 * mas não tem chave, então a voz simplesmente não está ligada (o Jarvis continua com tudo menos o botão); `fake`: a Ultravox
 * falsa, dentro do processo ou no serviço `fake-ultravox` (INV-013); `real`: a Ultravox de verdade, só em `https://api.ultravox.ai`.
 */
export type VoiceBackend = 'off' | 'fake' | 'real';

export interface AttachmentsConfig {
  /** O maior arquivo de imagem (`ATTACHMENT_MAX_IMAGE_BYTES`). */
  maxImageBytes: number;
  /** O maior arquivo de vídeo (`ATTACHMENT_MAX_VIDEO_BYTES`). */
  maxVideoBytes: number;
  /** O total que os anexos podem ocupar no banco (`ATTACHMENT_MAX_TOTAL_BYTES`); cheio, a API recusa (INV-011). */
  maxTotalBytes: number;
}

export interface VoiceConfig {
  mode: VoiceBackend;
  /** A chave da Ultravox (`X-API-Key`). Contém segredo: nunca registrar. Vazia fora do modo `real`. */
  apiKey: string;
  /** Para onde vai a chamada real. Só `https://api.ultravox.ai` vale (a chave viaja nesse destino). */
  apiUrl: string;
  /** Modelo e voz da Ultravox; `null`: valem os padrões dela. */
  model: string | null;
  voice: string | null;
  /** Só no modo `fake`: o serviço `fake-ultravox` de rede. `null`: a Ultravox falsa roda dentro do processo. */
  fakeUrl: string | null;
  /** Duração máxima da chamada e validade do token de voz, em segundos. Padrão: 600 (60 a 3600). */
  maxCallSeconds: number;
  /** Quanto tempo a segunda fase do `decide` por voz espera a fala do dono, em segundos. Padrão: 60 (15 a 300). */
  confirmSeconds: number;
  /** Custo ESTIMADO por minuto, em micro-dólares (a fatura real da Ultravox manda). Padrão: 50000 = US$ 0,05 (1 a 5000000). */
  costPerMinuteMicros: number;
}

export const DEFAULT_VOICE: Readonly<
  Pick<VoiceConfig, 'maxCallSeconds' | 'confirmSeconds' | 'costPerMinuteMicros'>
> = Object.freeze({ maxCallSeconds: 600, confirmSeconds: 60, costPerMinuteMicros: 50_000 });

const MIN_ULTRAVOX_KEY_LENGTH = 20;
const ULTRAVOX_NAME = /^[A-Za-z0-9][A-Za-z0-9._/:-]{0,99}$/;

function readAttachments(base: EnvironmentBase, problems: string[]): AttachmentsConfig {
  const integer = (name: string, fallback: number, min: number, max: number): number => {
    const raw = base.get(name);
    if (raw === undefined) return fallback;
    const n = Number(raw);
    if (!Number.isInteger(n) || n < min || n > max) {
      problems.push(`${name} deve ser um inteiro entre ${min} e ${max}`);
      return fallback;
    }
    return n;
  };
  const MIB = 1024 * 1024;
  const d = ATTACHMENT_DEFAULT_LIMITS;
  return {
    maxImageBytes: integer('ATTACHMENT_MAX_IMAGE_BYTES', d.imageBytes, 1024, 25 * MIB),
    maxVideoBytes: integer('ATTACHMENT_MAX_VIDEO_BYTES', d.videoBytes, 1024, 100 * MIB),
    maxTotalBytes: integer('ATTACHMENT_MAX_TOTAL_BYTES', d.totalBytes, MIB, 8 * 1024 * MIB),
  };
}

function readVoice(
  base: EnvironmentBase,
  mode: ConnectorsMode,
  wiring: Wiring,
  problems: string[],
): VoiceConfig {
  const integer = (name: string, fallback: number, min: number, max: number): number => {
    const raw = base.get(name);
    if (raw === undefined) return fallback;
    const n = Number(raw);
    if (!Number.isInteger(n) || n < min || n > max) {
      problems.push(`${name} deve ser um inteiro entre ${min} e ${max}`);
      return fallback;
    }
    return n;
  };
  const name = (variable: string): string | null => {
    const raw = base.get(variable);
    if (raw === undefined) return null;
    if (!ULTRAVOX_NAME.test(raw)) {
      problems.push(`${variable} deve ter só letras, números e . _ / : - (até 100 caracteres)`);
      return null;
    }
    return raw;
  };
  const settings = {
    maxCallSeconds: integer('VOICE_MAX_CALL_SECONDS', DEFAULT_VOICE.maxCallSeconds, 60, 3600),
    confirmSeconds: integer('VOICE_CONFIRM_SECONDS', DEFAULT_VOICE.confirmSeconds, 15, 300),
    costPerMinuteMicros: integer(
      'VOICE_COST_PER_MINUTE_MICROS',
      DEFAULT_VOICE.costPerMinuteMicros,
      1,
      5_000_000,
    ),
  };
  const model = name('ULTRAVOX_MODEL');
  const voice = name('ULTRAVOX_VOICE');
  const fakeRaw = base.get('ULTRAVOX_FAKE_URL');
  const apiKey = base.get('ULTRAVOX_API_KEY');
  const apiUrlRaw = base.get('ULTRAVOX_API_URL');

  // Modo real num ambiente que não o admite já foi recusado por `readConnectorsMode`: não empilha problemas por cima.
  const real = mode === 'real' && !base.isLocal && base.nodeEnv !== 'test';
  if (!real) {
    let fakeUrl: string | null = null;
    if (fakeRaw !== undefined) {
      if (mode !== 'fake') {
        problems.push('ULTRAVOX_FAKE_URL só vale com CONNECTORS_MODE=fake (INV-013)');
      } else {
        try {
          fakeUrl = parseFakeUltravoxUrl(fakeRaw).origin;
        } catch {
          problems.push(
            'ULTRAVOX_FAKE_URL deve ser http://host:porta, sem credencial, caminho ou parâmetros',
          );
        }
      }
    }
    // `CONNECTIONS_REQUIRED=1` (ADR-053): a voz falsa só liga com a chave em Conexões, como a de verdade.
    if (wiring.gated && apiKey === undefined) {
      wiring.integrations.off('voice', { missing: ['ultravox.api_key'] });
      return {
        mode: 'off',
        apiKey: '',
        apiUrl: ULTRAVOX_API_ORIGIN,
        model,
        voice,
        fakeUrl: null,
        ...settings,
      };
    }
    wiring.integrations.on('voice', { simulated: true });
    return {
      mode: 'fake',
      apiKey: '',
      apiUrl: ULTRAVOX_API_ORIGIN,
      model,
      voice,
      fakeUrl,
      ...settings,
    };
  }

  if (fakeRaw !== undefined)
    problems.push('ULTRAVOX_FAKE_URL só vale com CONNECTORS_MODE=fake (INV-013)');
  if (apiUrlRaw !== undefined) {
    let accepted = false;
    try {
      const url = new URL(apiUrlRaw);
      accepted =
        url.origin === ULTRAVOX_API_ORIGIN &&
        url.pathname === '/' &&
        url.search === '' &&
        url.hash === '' &&
        url.username === '';
    } catch {
      /* URL inválida: recusada abaixo */
    }
    if (!accepted) {
      problems.push(
        `ULTRAVOX_API_URL só aceita ${ULTRAVOX_API_ORIGIN} com CONNECTORS_MODE=real (a chave de API viaja nesse destino)`,
      );
    }
  }
  if (apiKey === undefined || apiKey.length < MIN_ULTRAVOX_KEY_LENGTH) {
    // Sem chave a voz não está ligada: o resto do Jarvis funciona, e a rota de sessão responde isso ao dono.
    wiring.integrations.off(
      'voice',
      apiKey === undefined
        ? { missing: ['ultravox.api_key'] }
        : { detail: 'A chave da Ultravox parece incompleta.' },
    );
    return {
      mode: 'off',
      apiKey: '',
      apiUrl: ULTRAVOX_API_ORIGIN,
      model,
      voice,
      fakeUrl: null,
      ...settings,
    };
  }
  wiring.integrations.on('voice', { simulated: false });
  return {
    mode: 'real',
    apiKey,
    apiUrl: ULTRAVOX_API_ORIGIN,
    model,
    voice,
    fakeUrl: null,
    ...settings,
  };
}

/**
 * Entrada do WhatsApp na API (ADR-039; G-81). Só o número do dono dá ordens; o segredo é o do cabeçalho `X-Evolution-Secret`;
 * mensagem mais velha que `maxCommandAgeSeconds` é ignorada (a Evolution reentrega o atraso quando reconecta).
 */
export interface WhatsappInboundConfig {
  /** O número do dono, só dígitos (E.164 sem "+"). `null`: ainda não conectado (ADR-053): nenhuma mensagem vira ordem (INV-011). */
  operatorDigits: string | null;
  /** Contém segredo: nunca registrar. */
  webhookSecret: string;
  maxCommandAgeSeconds: number;
}

export const DEFAULT_MAX_COMMAND_AGE_SECONDS = 600;

/**
 * `+351 912 345 678`, `351912345678` ou `(351) 912-345-678` → `351912345678`; qualquer outra coisa é erro. E.164 nunca começa
 * em 0 (nem `00` de discagem internacional): um número assim jamais casaria com o do remetente que a Evolution entrega.
 */
export function normalizeOperatorNumber(raw: string): string | null {
  const match = /^\+?([1-9]\d{7,14})$/.exec(raw.replace(/[\s().-]/g, ''));
  return match ? (match[1] as string) : null;
}

/**
 * `OPERATOR_WHATSAPP`: único remetente que dá ordens e único destinatário do X3. Em desenvolvimento vale o número da Evolution falsa. Desde a
 * ADR-053 o número vem de Conexões: sem ele (`null`) nada derruba o boot; a integração fica desligada e o motivo vai em `problem`.
 */
export function readOperatorWhatsapp(
  base: EnvironmentBase,
  problems: string[],
  gated = false,
): { digits: string | null; problem: string | null } {
  const raw = base.get('OPERATOR_WHATSAPP');
  if (raw === undefined) {
    if (base.isLocal && !gated) return { digits: FAKE_OPERATOR_DIGITS, problem: null };
    return { digits: null, problem: null };
  }
  const digits = normalizeOperatorNumber(raw);
  if (digits === null) {
    if (gated)
      return { digits: null, problem: 'O número do dono não está no formato +351912345678.' };
    problems.push('OPERATOR_WHATSAPP deve ser um número E.164 (ex.: +351912345678)');
    return { digits: null, problem: null };
  }
  if (!base.isLocal && digits === FAKE_OPERATOR_DIGITS) {
    return { digits: null, problem: 'O número do dono é o de desenvolvimento: conecte o seu.' };
  }
  return { digits, problem: null };
}

function readWhatsappInbound(
  base: EnvironmentBase,
  wiring: Wiring,
  problems: string[],
): WhatsappInboundConfig {
  const operator = readOperatorWhatsapp(base, problems, wiring.gated);
  const operatorDigits = operator.digits;
  if (operatorDigits === null) {
    wiring.integrations.off('whatsapp_inbound', {
      missing: missingSlots(base.get, ['OPERATOR_WHATSAPP']),
      ...(operator.problem === null ? {} : { detail: operator.problem }),
    });
  } else {
    wiring.integrations.on('whatsapp_inbound', { simulated: !wiring.real });
  }
  const secret =
    base.get('EVOLUTION_WEBHOOK_SECRET') ??
    (base.isLocal ? LOCAL_EVOLUTION_WEBHOOK_SECRET : undefined);
  let webhookSecret = secret ?? '';
  if (secret === undefined) {
    problems.push(`EVOLUTION_WEBHOOK_SECRET é obrigatória em ALFRED_ENV=${base.env}`);
  } else if (secret.length < 16) {
    problems.push('EVOLUTION_WEBHOOK_SECRET deve ter ao menos 16 caracteres');
    webhookSecret = '';
  } else if (!base.isLocal && secret === LOCAL_EVOLUTION_WEBHOOK_SECRET) {
    problems.push(`EVOLUTION_WEBHOOK_SECRET de desenvolvimento não vale em ALFRED_ENV=${base.env}`);
    webhookSecret = '';
  }
  const age = ((): number => {
    const raw = base.get('WHATSAPP_MAX_COMMAND_AGE_SECONDS');
    if (raw === undefined) return DEFAULT_MAX_COMMAND_AGE_SECONDS;
    const n = Number(raw);
    if (!Number.isInteger(n) || n < 60 || n > 3600) {
      problems.push('WHATSAPP_MAX_COMMAND_AGE_SECONDS deve ser um inteiro entre 60 e 3600');
      return DEFAULT_MAX_COMMAND_AGE_SECONDS;
    }
    return n;
  })();
  return { operatorDigits, webhookSecret, maxCommandAgeSeconds: age };
}

/** O número sem expor tudo: `+•••••••••678`. Para o log de partida. */
export const maskNumber = (digits: string): string =>
  digits.length <= 3 ? '•••' : `+${'•'.repeat(digits.length - 3)}${digits.slice(-3)}`;

/** Quem recebe as variáveis dos canais: o `alfred-api` recebe a chave da Ultravox; nenhum outro processo (INV-026). */
const ULTRAVOX_KEY = 'ULTRAVOX_API_KEY';

/**
 * Parâmetros do §9.4 e do §11.2: vivem em configuração, nunca fixos no código. O valor em risco acima do qual aprovar exige a passkey
 * NÃO está aqui: é parâmetro do dono em `knowledge/ops/channels.yaml` (`approval.passkey_above_usd`; M12, ADR-054 ponto 5), lido por
 * `channels/limits.ts`, uma regra só para a voz, o Jarvis e o WhatsApp.
 */
export interface PolicySettings {
  /** Quanto "adiar" um cartão empurra o prazo, em horas (§9.4: 4). */
  deferHours: number;
  /** De quanto em quanto tempo a varredura vence as propostas sem resposta, em segundos. */
  sweepIntervalSeconds: number;
  /** Quanto a proposta de reversão criada por "Reverter" espera pelo executor, em minutos (M3, G-65). */
  revertTtlMinutes: number;
}

export const DEFAULT_POLICY_SETTINGS: PolicySettings = Object.freeze({
  deferHours: 4,
  sweepIntervalSeconds: 60,
  revertTtlMinutes: 60,
});

function readPolicySettings(base: EnvironmentBase, problems: string[]): PolicySettings {
  const integer = (name: string, fallback: number, min: number, max: number): number => {
    const raw = base.get(name);
    if (raw === undefined) return fallback;
    const n = Number(raw);
    if (!Number.isInteger(n) || n < min || n > max) {
      problems.push(`${name} deve ser um inteiro entre ${min} e ${max}`);
      return fallback;
    }
    return n;
  };
  return {
    deferHours: integer('APPROVAL_DEFER_HOURS', DEFAULT_POLICY_SETTINGS.deferHours, 1, 48),
    sweepIntervalSeconds: integer(
      'POLICY_SWEEP_SECONDS',
      DEFAULT_POLICY_SETTINGS.sweepIntervalSeconds,
      5,
      3600,
    ),
    revertTtlMinutes: integer(
      'REVERT_PROPOSAL_TTL_MINUTES',
      DEFAULT_POLICY_SETTINGS.revertTtlMinutes,
      5,
      1440,
    ),
  };
}

export interface ShopifyWebhookConfig {
  /** `false`: sem o client secret ou a loja (ADR-053): todo webhook é recusado. */
  enabled: boolean;
  /** O client secret do app: com ele a Shopify assina cada webhook (HMAC-SHA256). Contém segredo: nunca registrar. Vazio com `enabled: false`. */
  clientSecret: string;
  /** Só webhooks desta loja (`X-Shopify-Shop-Domain`) são aceitos. */
  shopDomain: string;
}

export class ConfigError extends ValidationError {
  readonly problems: readonly string[];

  constructor(problems: readonly string[]) {
    super(
      'config.invalid',
      `Configuração inválida:\n${problems.map((p) => `  - ${p}`).join('\n')}`,
      {
        details: { problems: [...problems] },
      },
    );
    this.problems = problems;
  }
}

type Env = Readonly<Record<string, string | undefined>>;

/** Leitura tipada do ambiente, acumulando os problemas em vez de parar no primeiro. */
function createReader(env: Env, problems: string[]) {
  const get = (name: string): string | undefined => {
    const value = env[name]?.trim();
    return value ? value : undefined;
  };
  const oneOf = <T extends string>(name: string, allowed: readonly T[]): T | undefined => {
    const value = get(name);
    if (value === undefined) return undefined;
    if ((allowed as readonly string[]).includes(value)) return value as T;
    problems.push(`${name} deve ser um de: ${allowed.join(', ')}`);
    return undefined;
  };
  return { get, oneOf };
}

/**
 * Ambiente declarado (`ALFRED_ENV`/`NODE_ENV`) e a regra do INV-001, iguais em todos os processos. Só o `alfred-executor`
 * pode ter credencial de escrita (`allowWriteCredentials`); para todos os outros uma variável `*_WRITE` derruba o boot.
 */
export function readEnvironment(
  env: Env,
  processName: string,
  problems: string[],
  options: { allowWriteCredentials?: boolean; allowUltravoxKey?: boolean } = {},
) {
  const { get, oneOf } = createReader(env, problems);
  if (!options.allowUltravoxKey && get(ULTRAVOX_KEY) !== undefined) {
    problems.push(
      `a chave da Ultravox no ambiente do ${processName} (INV-026): ${ULTRAVOX_KEY} existe só no alfred-api`,
    );
  }
  const writeCredentials = options.allowWriteCredentials ? [] : findWriteCredentials(env);
  if (writeCredentials.length > 0) {
    problems.push(
      `credencial de escrita no ambiente do ${processName} (INV-001): ${writeCredentials.join(', ')}. ` +
        'Só o alfred-executor recebe variáveis terminadas em _WRITE',
    );
  }
  const nodeEnv = oneOf('NODE_ENV', NODE_ENVS) ?? 'development';
  const declaredEnv = oneOf('ALFRED_ENV', ALFRED_ENVS);
  // Um valor inválido encerra aqui: o resto da validação depende do ambiente e só geraria ruído.
  if (declaredEnv === undefined && get('ALFRED_ENV') !== undefined) throw new ConfigError(problems);
  if (declaredEnv === undefined && nodeEnv === 'production') {
    problems.push(
      'ALFRED_ENV é obrigatória quando NODE_ENV=production (local, staging ou production)',
    );
  }
  const alfredEnv: AlfredEnv = declaredEnv ?? 'local';
  const logLevel = oneOf('LOG_LEVEL', LOG_LEVELS) ?? (nodeEnv === 'test' ? 'silent' : 'info');
  return { get, oneOf, nodeEnv, env: alfredEnv, isLocal: alfredEnv === 'local', logLevel };
}

export const databaseUrlOf = (env: Env, problems: string[]): string | undefined => {
  const value = env.DATABASE_URL?.trim();
  if (!value) {
    problems.push('DATABASE_URL é obrigatória');
    return undefined;
  }
  try {
    const protocol = new URL(value).protocol;
    if (protocol !== 'postgres:' && protocol !== 'postgresql:') throw new Error();
  } catch {
    problems.push('DATABASE_URL deve ser uma URL postgres://… válida');
    return undefined;
  }
  return value;
};

export type EnvironmentBase = ReturnType<typeof readEnvironment>;

/** INV-013, igual em todos os processos: padrão `fake`; `real` só em staging e produção; produção EXIGE `real`. */
export function readConnectorsMode(base: EnvironmentBase, problems: string[]): ConnectorsMode {
  const mode = base.oneOf('CONNECTORS_MODE', CONNECTORS_MODES) ?? 'fake';
  if (mode === 'real' && (base.isLocal || base.nodeEnv === 'test')) {
    problems.push('CONNECTORS_MODE=real não é permitido em ambiente local nem em testes (INV-013)');
  }
  if (base.env === 'production' && mode !== 'real') {
    problems.push('ALFRED_ENV=production exige CONNECTORS_MODE=real explícito (INV-013)');
  }
  return mode;
}

/**
 * Como cada processo liga as integrações (ADR-053): `real` = conectores reais (staging e produção); `gated` = cada integração exige a credencial
 * dela, e sem ela fica DESLIGADA em vez de derrubar o boot. Com conectores reais é sempre assim; com os falsos, só com `CONNECTIONS_REQUIRED=1`
 * (ambiente local: o e2e prova a pilha nova sem credencial falando com os serviços falsos). `integrations` coleta o que ligou e o que falta.
 */
export interface Wiring {
  real: boolean;
  gated: boolean;
  integrations: Integrations;
}

export function readWiring(
  base: EnvironmentBase,
  mode: ConnectorsMode,
  problems: string[],
): Wiring {
  const real = mode === 'real' && !base.isLocal && base.nodeEnv !== 'test';
  const raw = base.get('CONNECTIONS_REQUIRED');
  let gated = real;
  if (raw !== undefined && raw !== '0') {
    if (raw !== '1') problems.push('CONNECTIONS_REQUIRED deve ser 1 ou 0');
    else if (mode !== 'fake' || !base.isLocal) {
      problems.push(
        'CONNECTIONS_REQUIRED=1 só vale com CONNECTORS_MODE=fake e ALFRED_ENV=local (com conectores reais já é assim)',
      );
    } else gated = true;
  }
  return { real, gated, integrations: new Integrations() };
}

/** Um valor provisório que o instalador antigo gravava (`pendente-…`): vale como ausente (ADR-053). */
const isPlaceholder = (value: string | undefined): boolean =>
  value !== undefined && value.startsWith('pendente-');

/**
 * Webhooks da Shopify na API (T-103). Com conectores reais (ou `CONNECTIONS_REQUIRED=1`), o client secret e a loja vêm de Conexões (ADR-053):
 * sem eles a integração fica DESLIGADA e todo webhook é recusado (um webhook sem verificação é uma porta aberta na internet), mas a API sobe.
 * Em desenvolvimento valem o segredo local e a loja falsa.
 */
function readShopifyWebhooks(
  base: EnvironmentBase,
  wiring: Wiring,
  problems: string[],
): ShopifyWebhookConfig {
  const configuredDomain = base.get('SHOPIFY_SHOP_DOMAIN');
  const rawSecret = base.get('SHOPIFY_CLIENT_SECRET');
  const configuredSecret = isPlaceholder(rawSecret) ? undefined : rawSecret;

  if (wiring.real) {
    const version = base.get('SHOPIFY_API_VERSION');
    if (version !== undefined && version !== SHOPIFY_API_VERSION) {
      problems.push(`SHOPIFY_API_VERSION deve ser ${SHOPIFY_API_VERSION} (versão fixada, ADR-010)`);
    }
  }

  if (wiring.gated) {
    const missing = [
      ...(configuredDomain === undefined ? ['shopify.shop_domain'] : []),
      ...(configuredSecret === undefined ? ['shopify.client_secret'] : []),
    ];
    let detail: string | null = null;
    if (configuredDomain !== undefined && !SHOP_DOMAIN_PATTERN.test(configuredDomain)) {
      detail = 'O endereço da loja não termina em .myshopify.com.';
    } else if (configuredSecret !== undefined && configuredSecret.length < 16) {
      detail = 'O client secret parece incompleto (menos de 16 caracteres).';
    } else if (!base.isLocal && configuredSecret === LOCAL_SHOPIFY_CLIENT_SECRET) {
      detail = 'O client secret é o de desenvolvimento.';
    }
    if (missing.length > 0 || detail !== null) {
      wiring.integrations.off('shopify_webhooks', {
        missing,
        detail: detail ?? 'Sem o client secret e a loja, todo webhook da Shopify é recusado.',
      });
      return { enabled: false, clientSecret: '', shopDomain: configuredDomain ?? '' };
    }
    wiring.integrations.on('shopify_webhooks', { simulated: !wiring.real });
    return {
      enabled: true,
      clientSecret: configuredSecret as string,
      shopDomain: configuredDomain as string,
    };
  }

  let shopDomain = configuredDomain ?? FAKE_SHOP_DOMAIN_DEFAULT;
  if (!SHOP_DOMAIN_PATTERN.test(shopDomain)) {
    problems.push('SHOPIFY_SHOP_DOMAIN deve ser <loja>.myshopify.com');
    shopDomain = FAKE_SHOP_DOMAIN_DEFAULT;
  }
  let clientSecret = configuredSecret ?? (base.isLocal ? LOCAL_SHOPIFY_CLIENT_SECRET : undefined);
  if (clientSecret === undefined) {
    problems.push(`SHOPIFY_CLIENT_SECRET é obrigatória em ALFRED_ENV=${base.env}`);
    clientSecret = '';
  } else if (clientSecret.length < 16) {
    problems.push('SHOPIFY_CLIENT_SECRET deve ter ao menos 16 caracteres');
  } else if (!base.isLocal && clientSecret === LOCAL_SHOPIFY_CLIENT_SECRET) {
    problems.push(`SHOPIFY_CLIENT_SECRET de desenvolvimento não vale em ALFRED_ENV=${base.env}`);
  }
  wiring.integrations.on('shopify_webhooks', { simulated: true });
  return { enabled: true, clientSecret, shopDomain };
}

/**
 * O webhook dos comentários da Meta na API (M15; ADR-073 ponto 2). Os dois valores vêm de Conexões (`meta_social.*`). Sem eles a integração
 * fica DESLIGADA: a verificação do endpoint e todo POST são recusados (INV-011), e a API sobe do mesmo jeito. Contém segredo: nunca registrar.
 */
export interface MetaSocialWebhookConfig {
  /** A chave secreta do app: confere `X-Hub-Signature-256`. `null`: não conectada. */
  appSecret: string | null;
  /** O token que a Meta devolve na verificação do endpoint (`hub.verify_token`). `null`: não conectado. */
  verifyToken: string | null;
}

const META_APP_SECRET_PATTERN = /^[a-f0-9]{32}$/;
const META_VERIFY_TOKEN_PATTERN = /^[A-Za-z0-9_-]{16,128}$/;

export function readMetaSocialWebhook(
  base: EnvironmentBase,
  wiring: Wiring,
): MetaSocialWebhookConfig {
  const rawSecret = base.get('META_APP_SECRET');
  const rawToken = base.get('META_WEBHOOK_VERIFY_TOKEN');
  const appSecret = isPlaceholder(rawSecret) ? undefined : rawSecret;
  const verifyToken = isPlaceholder(rawToken) ? undefined : rawToken;
  const missing = [
    ...(appSecret === undefined ? ['meta_social.app_secret'] : []),
    ...(verifyToken === undefined ? ['meta_social.verify_token'] : []),
  ];
  let detail: string | null = null;
  if (appSecret !== undefined && !META_APP_SECRET_PATTERN.test(appSecret)) {
    detail = 'A chave secreta do app não tem o formato da Meta (32 caracteres hexadecimais).';
  } else if (verifyToken !== undefined && !META_VERIFY_TOKEN_PATTERN.test(verifyToken)) {
    detail = 'O token de verificação precisa de 16 a 128 letras, números, _ ou -.';
  }
  if (missing.length > 0 || detail !== null) {
    wiring.integrations.off('meta_social_webhook', {
      missing,
      detail:
        detail ?? 'Sem a chave do app e o token de verificação, nenhum comentário é recebido.',
    });
    return { appSecret: null, verifyToken: null };
  }
  wiring.integrations.on('meta_social_webhook', { simulated: !wiring.real });
  return { appSecret: appSecret as string, verifyToken: verifyToken as string };
}

const META_SOCIAL_ID = /^[0-9]{5,32}$/;
const MIN_META_PAGE_TOKEN_LENGTH = 32;

/**
 * A leitura dos posts publicados no AGENDADOR (ADR-074): o token SÓ de leitura da Página e os ids da Página e do Instagram, de Conexões. Com conectores
 * falsos, a Meta falsa em memória; com reais, sem algum dos três a lista não é lida (e o Jarvis diz o que falta). Nunca derruba o boot (ADR-053).
 */
export function readMetaPostsRead(
  base: EnvironmentBase,
  mode: ConnectorsMode,
  wiring: Wiring,
): MetaPostsReadConfig {
  const missing = missingSlots(base.get, [
    'META_PAGE_TOKEN_READ',
    'META_PAGE_ID',
    'META_IG_USER_ID',
  ]);
  if (mode !== 'real' || base.isLocal || base.nodeEnv === 'test') {
    if (wiring.gated && missing.length > 0) {
      wiring.integrations.off('meta_social_posts', { missing });
      return { mode: 'off' };
    }
    wiring.integrations.on('meta_social_posts', { simulated: true });
    return { mode: 'fake' };
  }
  const pageToken = base.get('META_PAGE_TOKEN_READ');
  const pageId = base.get('META_PAGE_ID');
  const igUserId = base.get('META_IG_USER_ID');
  if (pageToken === undefined || pageId === undefined || igUserId === undefined) {
    wiring.integrations.off('meta_social_posts', { missing });
    return { mode: 'off' };
  }
  if (pageToken.length < MIN_META_PAGE_TOKEN_LENGTH) {
    wiring.integrations.off('meta_social_posts', {
      detail: 'O token de leitura da Página parece incompleto.',
    });
    return { mode: 'off' };
  }
  if (!META_SOCIAL_ID.test(pageId) || !META_SOCIAL_ID.test(igUserId)) {
    wiring.integrations.off('meta_social_posts', {
      detail: 'Os IDs da Página e da conta do Instagram são só números.',
    });
    return { mode: 'off' };
  }
  wiring.integrations.on('meta_social_posts', {
    simulated: false,
    detail: 'Lê os posts publicados para você escolher o produto de cada um.',
  });
  return { mode: 'real', pageToken, pageId, igUserId };
}

/**
 * `R2_ENDPOINT` aceita o endereço S3 do R2 ou só o ID da conta (32 caracteres hexadecimais), como a tela Conexões pede (ADR-053).
 */
export function normalizeR2Endpoint(raw: string): string {
  return /^[a-f0-9]{32}$/.test(raw) ? `https://${raw}.r2.cloudflarestorage.com` : raw;
}

/**
 * O armazenamento dos vídeos na API (M5; ADR-041 ponto 6; G-106): `R2_ENDPOINT` e `R2_BUCKET`, e as chaves de LEITURA
 * (`R2_ACCESS_KEY_READ`, `R2_SECRET_KEY_READ`). As de escrita não existem aqui (INV-001): `readEnvironment` derruba o boot se
 * aparecerem. Com conectores reais tudo vem de Conexões (ADR-053): o que falta deixa o proxy do vídeo desligado (503) e o resto da API
 * funciona (INV-011). Com conectores falsos o endereço é do `fake-r2` (`R2_FAKE_URL`, ou `R2_ENDPOINT` fora do modo `CONNECTIONS_REQUIRED`) e
 * as chaves são as constantes da falsa (nunca as do ambiente).
 */
function readMediaRead(
  base: EnvironmentBase,
  wiring: Wiring,
  problems: string[],
): MediaReadConfig | null {
  const endpointRaw = base.get('R2_ENDPOINT');
  const bucket = base.get('R2_BUCKET');
  const off = (detail?: string): null => {
    wiring.integrations.off('media_read', {
      missing: missingSlots(base.get, [
        'R2_ENDPOINT',
        'R2_BUCKET',
        'R2_ACCESS_KEY_READ',
        'R2_SECRET_KEY_READ',
      ]),
      ...(detail === undefined ? {} : { detail }),
    });
    return null;
  };

  if (!wiring.real) {
    const fakeRaw = base.get('R2_FAKE_URL') ?? (wiring.gated ? undefined : endpointRaw);
    if (wiring.gated) {
      const missing = missingSlots(base.get, [
        'R2_ENDPOINT',
        'R2_BUCKET',
        'R2_ACCESS_KEY_READ',
        'R2_SECRET_KEY_READ',
      ]);
      if (missing.length > 0) return off();
    }
    if (bucket !== undefined && !wiring.gated) {
      try {
        assertBucketName(bucket);
      } catch {
        problems.push(
          'R2_BUCKET não é um nome de bucket válido (minúsculas, dígitos, ponto e hífen)',
        );
      }
    }
    if (fakeRaw === undefined) return wiring.gated ? off('Falta o R2 falso (R2_FAKE_URL).') : off();
    try {
      wiring.integrations.on('media_read', { simulated: true });
      return {
        mode: 'fake',
        endpoint: parseMediaEndpoint(fakeRaw, 'fake').origin,
        ...(bucket === undefined || wiring.gated ? {} : { bucket }),
      };
    } catch {
      problems.push(
        'R2_ENDPOINT deve ser http://host:porta (o fake-r2), sem credencial, caminho ou parâmetros',
      );
      return null;
    }
  }

  const accessKey = base.get('R2_ACCESS_KEY_READ');
  const secretKey = base.get('R2_SECRET_KEY_READ');
  if (
    endpointRaw === undefined ||
    bucket === undefined ||
    accessKey === undefined ||
    secretKey === undefined
  ) {
    return off();
  }
  let endpoint: string;
  try {
    endpoint = parseMediaEndpoint(normalizeR2Endpoint(endpointRaw), 'real').origin;
  } catch {
    return off('A conta do R2 não está no formato (o ID de 32 caracteres ou o endereço S3).');
  }
  try {
    assertBucketName(bucket);
  } catch {
    return off('O nome do bucket do R2 não é válido.');
  }
  if (accessKey.length < 8 || secretKey.length < 8) {
    return off('As chaves de leitura do R2 parecem incompletas.');
  }
  wiring.integrations.on('media_read', { simulated: false });
  return { mode: 'real', endpoint, bucket, accessKeyRead: accessKey, secretKeyRead: secretKey };
}

const HOSTNAME = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/;
const IPV4 = /^\d{1,3}(\.\d{1,3}){3}$/;

export function loadApiConfig(env: Env = process.env): ApiConfig {
  const problems: string[] = [];
  const base = readEnvironment(env, 'alfred-api', problems, { allowUltravoxKey: true });
  const { get, nodeEnv, isLocal, logLevel } = base;
  const env_ = base.env;
  const isProduction = env_ === 'production';

  const required = (name: string, localDefault: string | undefined): string | undefined => {
    const value = get(name) ?? (isLocal ? localDefault : undefined);
    if (value === undefined) problems.push(`${name} é obrigatória em ALFRED_ENV=${env_}`);
    return value;
  };

  // --- Rede --------------------------------------------------------------------------------------
  const port = ((): number => {
    const raw = get('PORT');
    if (raw === undefined) return 3001;
    const n = Number(raw);
    if (!Number.isInteger(n) || n < 1 || n > 65535) {
      problems.push('PORT deve ser um inteiro entre 1 e 65535');
      return 3001;
    }
    return n;
  })();
  const host = get('HOST') ?? (isLocal ? '127.0.0.1' : '0.0.0.0');

  const parseOrigin = (
    name: string,
    value: string | undefined,
    allowPath: boolean,
  ): string | undefined => {
    if (value === undefined) return undefined;
    let url: URL;
    try {
      url = new URL(value);
    } catch {
      problems.push(`${name} não é uma URL válida`);
      return undefined;
    }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') {
      problems.push(`${name} deve começar com http:// ou https://`);
      return undefined;
    }
    if (!isLocal && url.protocol !== 'https:') {
      problems.push(`${name} deve usar https:// em ALFRED_ENV=${env_}`);
      return undefined;
    }
    if (url.username || url.password) {
      problems.push(`${name} não pode conter usuário nem senha`);
      return undefined;
    }
    if (!allowPath && (url.pathname !== '/' || url.search || url.hash)) {
      problems.push(`${name} deve ser só a origem (esquema, host e porta), sem caminho`);
      return undefined;
    }
    return allowPath ? value.replace(/\/+$/, '') : url.origin;
  };

  const jarvisOrigin = parseOrigin(
    'JARVIS_ORIGIN',
    required('JARVIS_ORIGIN', 'http://localhost:3000'),
    false,
  );
  const publicUrl = parseOrigin(
    'ALFRED_PUBLIC_URL',
    required('ALFRED_PUBLIC_URL', 'http://localhost:3001'),
    true,
  );

  // --- Banco -------------------------------------------------------------------------------------
  const databaseUrl = databaseUrlOf(env, problems);

  // --- WebAuthn e sessão -------------------------------------------------------------------------
  const rpId = ((): string | undefined => {
    const value = required('WEBAUTHN_RP_ID', 'localhost');
    if (value === undefined) return undefined;
    if (!HOSTNAME.test(value) || IPV4.test(value)) {
      problems.push(
        'WEBAUTHN_RP_ID deve ser um domínio em minúsculas, sem esquema, porta nem caminho',
      );
      return undefined;
    }
    if (jarvisOrigin !== undefined) {
      const originHost = new URL(jarvisOrigin).hostname;
      if (originHost !== value && !originHost.endsWith(`.${value}`)) {
        problems.push(
          'WEBAUTHN_RP_ID precisa ser o domínio de JARVIS_ORIGIN (ou um domínio-pai dele)',
        );
        return undefined;
      }
    }
    return value;
  })();

  // O domínio do Jarvis (M13; ADR-056): a segunda origem da lista fechada. O RP ID dela é o próprio host (a passkey não vale em nenhum outro).
  const publicOrigin = parseOrigin('JARVIS_PUBLIC_ORIGIN', get('JARVIS_PUBLIC_ORIGIN'), false);
  if (publicOrigin !== undefined) {
    const publicHost = new URL(publicOrigin).hostname;
    if (!HOSTNAME.test(publicHost) || IPV4.test(publicHost)) {
      problems.push('JARVIS_PUBLIC_ORIGIN deve ter um nome de domínio, não um endereço IP');
    } else if (jarvisOrigin !== undefined && new URL(jarvisOrigin).hostname === publicHost) {
      problems.push(
        'JARVIS_PUBLIC_ORIGIN precisa de um host diferente do de JARVIS_ORIGIN (o RP ID da passkey é o host)',
      );
    }
  }
  const webauthnOrigins: WebauthnOrigin[] = [
    ...(jarvisOrigin === undefined || rpId === undefined
      ? []
      : [{ origin: jarvisOrigin, rpId, kind: 'primary' as const }]),
    ...(publicOrigin === undefined
      ? []
      : [{ origin: publicOrigin, rpId: new URL(publicOrigin).hostname, kind: 'public' as const }]),
  ];

  const sessionSecret = ((): string | undefined => {
    const value = required('SESSION_SECRET', LOCAL_SESSION_SECRET);
    if (value === undefined) return undefined;
    if (value.length < 32) {
      problems.push('SESSION_SECRET deve ter ao menos 32 caracteres');
      return undefined;
    }
    if (!isLocal && value === LOCAL_SESSION_SECRET) {
      problems.push(`SESSION_SECRET de desenvolvimento não vale em ALFRED_ENV=${env_}`);
      return undefined;
    }
    return value;
  })();

  // --- Fusos -------------------------------------------------------------------------------------
  const zone = (name: string, fallback: string): string => {
    const value = get(name) ?? fallback;
    try {
      return assertTimeZone(value);
    } catch {
      problems.push(`${name} deve ser um fuso IANA válido (ex.: ${fallback})`);
      return fallback;
    }
  };
  const timeZones = {
    store: zone('TZ_STORE', DEFAULT_STORE_TZ),
    operator: zone('TZ_OPERATOR', DEFAULT_OPERATOR_TZ),
  };

  // --- Conectores e injeção de teste (INV-013, INV-017) -------------------------------------------
  const connectorsMode = readConnectorsMode(base, problems);
  const wiring = readWiring(base, connectorsMode, problems);
  const shopify = readShopifyWebhooks(base, wiring, problems);
  const metaSocial = readMetaSocialWebhook(base, wiring);

  const allowTestInjection = ((): boolean => {
    const raw = get('ALLOW_TEST_INJECTION');
    if (raw === undefined || raw === '0') return false;
    if (raw !== '1') {
      problems.push('ALLOW_TEST_INJECTION deve ser 1 ou 0');
      return false;
    }
    if (isProduction) {
      problems.push('ALLOW_TEST_INJECTION=1 é proibido em ALFRED_ENV=production (INV-017)');
      return false;
    }
    return true;
  })();

  const policy = readPolicySettings(base, problems);
  const whatsapp = readWhatsappInbound(base, wiring, problems);
  const channels = readChannels(base, problems);
  const voice = readVoice(base, connectorsMode, wiring, problems);
  const attachments = readAttachments(base, problems);
  const media = readMediaRead(base, wiring, problems);
  const system = readSystemOps(base, problems);
  const accessGate = readAccessGate(base, wiring, publicOrigin, problems);

  if (problems.length > 0) throw new ConfigError(problems);

  return Object.freeze({
    env: env_,
    nodeEnv,
    host,
    port,
    databaseUrl: databaseUrl as string,
    publicUrl: publicUrl as string,
    jarvisOrigin: jarvisOrigin as string,
    webauthn: Object.freeze({
      rpId: rpId as string,
      rpName: get('WEBAUTHN_RP_NAME') ?? 'Homefy HQ',
      origins: Object.freeze(webauthnOrigins.map((o) => Object.freeze(o))),
    }),
    accessGate: Object.freeze(accessGate),
    sessionSecret: sessionSecret as string,
    timeZones: Object.freeze(timeZones),
    connectorsMode,
    shopify: Object.freeze(shopify),
    metaSocial: Object.freeze(metaSocial),
    allowTestInjection,
    policy: Object.freeze(policy),
    whatsapp: Object.freeze(whatsapp),
    channels: Object.freeze(channels),
    voice: Object.freeze(voice),
    attachments: Object.freeze(attachments),
    media: media === null ? null : Object.freeze(media),
    system: Object.freeze(system),
    integrations: Object.freeze(wiring.integrations.list()),
    logLevel,
  });
}

export interface SchedulerConfig {
  env: AlfredEnv;
  nodeEnv: NodeEnv;
  /** Conexão do papel `scheduler_rw`. Contém senha: nunca registrar. */
  databaseUrl: string;
  timeZones: { store: string; operator: string };
  /** Sinal de vida externo (healthchecks.io) (§17.4). Opcional fora de produção. */
  healthchecksPingUrl: string | null;
  /** De quanto em quanto tempo o sinal de vida sai. Padrão: 300 s (§17.4). */
  heartbeatIntervalSeconds: number;
  /** INV-013: `fake` por padrão; `real` só em staging e produção. */
  connectorsMode: ConnectorsMode;
  shopify: ShopifyReadConfig;
  /** A leitura da Meta (M6; ADR-047): contas, entidades e insights, com o token SÓ de leitura. `off` sem conta conectada (INV-011). */
  meta: MetaReadConfig;
  /** A lista dos posts publicados (ADR-074), com o token SÓ de leitura da Página. `off` sem ele (INV-011). */
  metaSocialPosts: MetaPostsReadConfig;
  catalog: CatalogConfig;
  /** O orquestrador do Product Engine (M2). */
  orchestrator: OrchestratorConfig;
  /** O que ligou e o que ficou desligado por falta de credencial (ADR-053). */
  integrations: readonly IntegrationReport[];
  logLevel: LogLevel;
}

/**
 * O que o scheduler precisa para LER a Shopify (ADR-032, IMPLEMENTATION.md §4.2). Só o token de LEITURA: uma variável
 * terminada em `_WRITE` derruba o boot (INV-001), e o leitor ainda confere os escopos do token a cada sincronização.
 */
export type ShopifyReadConfig =
  | {
      mode: 'fake';
      /**
       * A Shopify falsa DE REDE (ADR-037): `http://host:porta` do serviço `fake-shopify`. Sem ela, a falsa roda dentro do
       * próprio processo. Só existe em modo `fake` (INV-013).
       */
      fakeUrl?: string;
      /**
       * Só com `CONNECTIONS_REQUIRED=1` e a falsa de rede (ADR-058): o dono conectou o app por Client ID + Client secret, então o leitor faz a
       * MESMA troca por token contra a Shopify falsa (que só aceita os valores de fixture). Sem isto, vale o token de fixture.
       */
      grant?: Extract<ShopifyAuth, { kind: 'client_credentials' }>;
    }
  | {
      mode: 'real';
      shopDomain: string;
      apiVersion: typeof SHOPIFY_API_VERSION;
      /**
       * Como o app de LEITURA está conectado (ADR-058): o token fixo de um app antigo, ou Client ID + Client secret (o conector troca por um
       * token e o renova sozinho; o token fica só em memória). Contém segredo: nunca registrar.
       */
      auth: ShopifyAuth;
    }
  /** Loja ainda não conectada (ADR-053): falta o domínio ou a credencial do app de leitura em Conexões. Nada é lido (INV-011). */
  | { mode: 'off'; missing: string[] };

export interface CatalogConfig {
  /** Produtos por página na leitura do catálogo (a Shopify limita o custo por consulta; ver `queries.ts`). */
  pageSize: number;
  /** Hora local da LOJA (`HH:MM`) em que a reconciliação noturna roda. */
  reconcileAt: string;
  /**
   * Acima desta fração de produtos sumindo de uma vez, a sincronização RECUSA marcar remoções: uma lista truncada da
   * Shopify não pode "remover" a loja inteira do espelho (INV-011).
   */
  maxRemovedRatio: number;
}

export const DEFAULT_CATALOG_CONFIG: CatalogConfig = Object.freeze({
  pageSize: 25,
  reconcileAt: '03:00',
  maxRemovedRatio: 0.5,
});

export interface OrchestratorConfig {
  /** De quanto em quanto tempo a varredura reencontra as execuções paradas (§7.3), em segundos. */
  sweepIntervalSeconds: number;
  /** Quanto uma proposta criada pelo orquestrador espera por política, aprovação e execução, em horas (INV-011). */
  proposalTtlHours: number;
}

export const DEFAULT_ORCHESTRATOR_CONFIG: OrchestratorConfig = Object.freeze({
  sweepIntervalSeconds: 60,
  proposalTtlHours: 24,
});

function readOrchestrator(base: EnvironmentBase, problems: string[]): OrchestratorConfig {
  const integer = (name: string, fallback: number, min: number, max: number): number => {
    const raw = base.get(name);
    if (raw === undefined) return fallback;
    const n = Number(raw);
    if (!Number.isInteger(n) || n < min || n > max) {
      problems.push(`${name} deve ser um inteiro entre ${min} e ${max}`);
      return fallback;
    }
    return n;
  };
  return {
    sweepIntervalSeconds: integer(
      'ORCHESTRATOR_SWEEP_SECONDS',
      DEFAULT_ORCHESTRATOR_CONFIG.sweepIntervalSeconds,
      5,
      3600,
    ),
    proposalTtlHours: integer(
      'PROPOSAL_TTL_HOURS',
      DEFAULT_ORCHESTRATOR_CONFIG.proposalTtlHours,
      1,
      168,
    ),
  };
}

/**
 * `SHOPIFY_FAKE_URL`: onde está a Shopify falsa de rede (ADR-037). Só vale com `CONNECTORS_MODE=fake` (INV-013): num ambiente
 * com conectores reais a variável é um erro de montagem, e o processo não sobe em vez de falar com a loja falsa por engano.
 */
function readFakeShopifyUrl(
  base: EnvironmentBase,
  mode: ConnectorsMode,
  problems: string[],
): string | undefined {
  const raw = base.get('SHOPIFY_FAKE_URL');
  if (raw === undefined) return undefined;
  if (mode !== 'fake') {
    problems.push('SHOPIFY_FAKE_URL só vale com CONNECTORS_MODE=fake (INV-013)');
    return undefined;
  }
  try {
    return parseFakeShopifyUrl(raw).origin;
  } catch {
    problems.push(
      'SHOPIFY_FAKE_URL deve ser http://host:porta, sem credencial, caminho ou parâmetros',
    );
    return undefined;
  }
}

export function readShopifyRead(
  base: EnvironmentBase,
  mode: ConnectorsMode,
  problems: string[],
  wiring?: Wiring,
): ShopifyReadConfig {
  const gated = wiring?.gated ?? false;
  const real = mode === 'real' && !base.isLocal && base.nodeEnv !== 'test';
  // ADR-058: o app de leitura se conecta por Client ID + Client secret OU pelo token fixo. Com os dois, vale o par (renova sozinho).
  const app = readShopifyApp(base.get, {
    clientId: 'SHOPIFY_CLIENT_ID',
    clientSecret: 'SHOPIFY_CLIENT_SECRET',
    token: 'SHOPIFY_TOKEN_READ',
  });
  const missing = [...missingSlots(base.get, ['SHOPIFY_SHOP_DOMAIN']), ...app.missing];
  const offDetail =
    app.auth === null ? `${SHOPIFY_READ_APP_MISSING} ${app.detail ?? ''}`.trim() : undefined;
  if (!real) {
    const fakeUrl = readFakeShopifyUrl(base, mode, problems);
    if (gated && missing.length > 0) {
      wiring?.integrations.off('shopify', {
        missing,
        ...(offDetail === undefined ? {} : { detail: offDetail }),
      });
      return { mode: 'off', missing };
    }
    wiring?.integrations.on('shopify', { simulated: true });
    if (fakeUrl === undefined) return { mode: 'fake' };
    return gated && app.auth?.kind === 'client_credentials'
      ? { mode: 'fake', fakeUrl, grant: app.auth }
      : { mode: 'fake', fakeUrl };
  }
  readFakeShopifyUrl(base, mode, problems); // recusa a variável em modo real
  const version = base.get('SHOPIFY_API_VERSION');
  if (version !== undefined && version !== SHOPIFY_API_VERSION) {
    problems.push(`SHOPIFY_API_VERSION deve ser ${SHOPIFY_API_VERSION} (versão fixada, ADR-010)`);
  }
  // Com conectores reais a loja vem de Conexões (ADR-053): sem o domínio ou a credencial do app, a integração fica desligada e o processo sobe.
  if (missing.length > 0 || app.auth === null) {
    wiring?.integrations.off('shopify', {
      missing,
      ...(offDetail === undefined ? {} : { detail: offDetail }),
    });
    return { mode: 'off', missing };
  }
  const shopDomain = base.get('SHOPIFY_SHOP_DOMAIN') as string;
  if (!SHOP_DOMAIN_PATTERN.test(shopDomain)) {
    wiring?.integrations.off('shopify', {
      detail: 'O endereço da loja não termina em .myshopify.com.',
    });
    return { mode: 'off', missing: [] };
  }
  wiring?.integrations.on('shopify', {
    simulated: false,
    ...(app.detail === null ? {} : { detail: app.detail }),
  });
  return { mode: 'real', shopDomain, apiVersion: SHOPIFY_API_VERSION, auth: app.auth };
}

const SHOPIFY_READ_APP_MISSING =
  'Falta o app de leitura: cole o Client ID + Client secret (app novo) ou o token fixo (app antigo).';

/** A frase da integração quando o cofre tem os dois modos de um app (ADR-058). */
export const SHOPIFY_BOTH_MODES_DETAIL =
  'Há Client ID + secret e token fixo: vale o Client ID + secret (renova sozinho).';

/**
 * Como UM app da Shopify está conectado (ADR-058), a partir de três variáveis: Client ID + Client secret (app do Dev Dashboard) ou token fixo
 * (app antigo). Com os dois modos presentes vence o par, que se renova sozinho, e `detail` diz isso. Sem nenhum modo completo, `auth` é `null`
 * e `missing` lista os campos de Conexões que faltam: a metade que falta do par, ou o par inteiro (o caminho dos apps novos).
 */
export function readShopifyApp(
  get: (name: string) => string | undefined,
  names: { clientId: string; clientSecret: string; token: string },
): { auth: ShopifyAuth | null; missing: string[]; detail: string | null } {
  const clientId = get(names.clientId);
  const rawSecret = get(names.clientSecret);
  const clientSecret = isPlaceholder(rawSecret) ? undefined : rawSecret;
  const token = get(names.token);
  if (clientId !== undefined && clientSecret !== undefined) {
    return {
      auth: { kind: 'client_credentials', clientId, clientSecret },
      missing: [],
      detail: token === undefined ? null : SHOPIFY_BOTH_MODES_DETAIL,
    };
  }
  if (token !== undefined) return { auth: { kind: 'static', token }, missing: [], detail: null };
  const slot = (name: string): string[] => {
    const id = slotOfEnv(name);
    return id === null ? [] : [id];
  };
  if (clientId !== undefined) {
    return {
      auth: null,
      missing: slot(names.clientSecret),
      detail:
        'Se o Client secret já estava salvo, salve de novo: só assim ele chega a este processo.',
    };
  }
  return {
    auth: null,
    missing: [
      ...slot(names.clientId),
      ...(clientSecret === undefined ? slot(names.clientSecret) : []),
    ],
    detail: null,
  };
}

/**
 * O que o processo dos agentes precisa para LER o WinningHunter (M5a, ADR-044 §4). SÓ a chave de pesquisa de LEITURA (D-05: só
 * `search` e `check_credits`). A chave vive só aqui, no `alfred-agents` (INV-001): o api e o executor não a leem.
 */
export type WinningHunterReadConfig =
  | {
      mode: 'fake';
      /** O WinningHunter falso DE REDE (ADR-037): `http://host:porta` do serviço `fake-winninghunter`. Só em modo `fake` (INV-013). */
      fakeUrl?: string;
    }
  | {
      mode: 'real';
      /** Contém segredo: nunca registrar. */
      apiKey: string;
    }
  /**
   * Conta ainda não conectada: em modo real sem `WINNINGHUNTER_API_KEY`. A descoberta não roda (INV-011: sem a credencial e o teto
   * de pesquisa, nada roda) até o dono ligar a conta (P-05, portão do dono). Não derruba o boot: o resto do sistema funciona.
   */
  | { mode: 'off' };

const MIN_WH_KEY_LENGTH = 20;

/**
 * `WINNINGHUNTER_FAKE_URL`: onde está o WinningHunter falso de rede (ADR-037). Só vale com `CONNECTORS_MODE=fake` (INV-013): num
 * ambiente com conectores reais a variável é um erro de montagem, e o processo não sobe em vez de falar com o falso por engano.
 */
function readFakeWinningHunterUrl(
  base: EnvironmentBase,
  mode: ConnectorsMode,
  problems: string[],
): string | undefined {
  const raw = base.get('WINNINGHUNTER_FAKE_URL');
  if (raw === undefined) return undefined;
  if (mode !== 'fake') {
    problems.push('WINNINGHUNTER_FAKE_URL só vale com CONNECTORS_MODE=fake (INV-013)');
    return undefined;
  }
  try {
    return parseFakeWinningHunterUrl(raw).origin;
  } catch {
    problems.push(
      'WINNINGHUNTER_FAKE_URL deve ser http://host:porta, sem credencial, caminho ou parâmetros',
    );
    return undefined;
  }
}

export function readWinningHunter(
  base: EnvironmentBase,
  mode: ConnectorsMode,
  problems: string[],
  wiring?: Wiring,
): WinningHunterReadConfig {
  if (mode !== 'real' || base.isLocal || base.nodeEnv === 'test') {
    const fakeUrl = readFakeWinningHunterUrl(base, mode, problems);
    if (wiring?.gated && base.get('WINNINGHUNTER_API_KEY') === undefined) {
      wiring.integrations.off('winninghunter', { missing: ['winninghunter.api_key'] });
      return { mode: 'off' };
    }
    wiring?.integrations.on('winninghunter', { simulated: true });
    return fakeUrl === undefined ? { mode: 'fake' } : { mode: 'fake', fakeUrl };
  }
  readFakeWinningHunterUrl(base, mode, problems); // recusa a variável em modo real
  const apiKey = base.get('WINNINGHUNTER_API_KEY');
  // A conta do WinningHunter ainda não está conectada (P-05): sem a chave, a descoberta fica DESLIGADA, não derruba o boot.
  if (apiKey === undefined) {
    wiring?.integrations.off('winninghunter', { missing: ['winninghunter.api_key'] });
    return { mode: 'off' };
  }
  if (apiKey.length < MIN_WH_KEY_LENGTH) {
    wiring?.integrations.off('winninghunter', {
      detail: 'A chave do WinningHunter parece incompleta.',
    });
    return { mode: 'off' };
  }
  wiring?.integrations.on('winninghunter', { simulated: false });
  return { mode: 'real', apiKey };
}

const META_ACCOUNT_ID = /^act_[0-9]{5,20}$/;
const MIN_META_TOKEN_LENGTH = 20;

/**
 * `META_AD_ACCOUNT_ID`: as contas de anúncios que o Alfred pode tocar (lista separada por vírgula). Sem a lista, nenhuma conta é lida nem escrita.
 * Desde a ADR-053 a conta vem de Conexões, que confere o formato ao gravar; um formato errado no ambiente continua sendo erro de montagem.
 */
export function readMetaAccountIds(base: EnvironmentBase, problems: string[]): string[] {
  const raw = base.get('META_AD_ACCOUNT_ID');
  if (raw === undefined) return [];
  const ids = raw
    .split(',')
    .map((id) => id.trim())
    .filter((id) => id !== '');
  for (const id of ids) {
    if (!META_ACCOUNT_ID.test(id)) {
      problems.push(
        'META_AD_ACCOUNT_ID deve listar contas no formato act_<número>, separadas por vírgula',
      );
      break;
    }
  }
  return [...new Set(ids)];
}

/**
 * `META_MCP_FAKE_URL`: onde está a Meta falsa de rede (ADR-037). Só vale com `CONNECTORS_MODE=fake` (INV-013): num ambiente com conectores
 * reais a variável é um erro de montagem, e o processo não sobe em vez de falar com a falsa por engano.
 */
export function readFakeMetaUrl(
  base: EnvironmentBase,
  mode: ConnectorsMode,
  problems: string[],
): string | undefined {
  const raw = base.get('META_MCP_FAKE_URL');
  if (raw === undefined) return undefined;
  if (mode !== 'fake') {
    problems.push('META_MCP_FAKE_URL só vale com CONNECTORS_MODE=fake (INV-013)');
    return undefined;
  }
  try {
    return parseFakeMetaUrl(raw).origin;
  } catch {
    problems.push(
      'META_MCP_FAKE_URL deve ser http://host:porta, sem credencial, caminho ou parâmetros',
    );
    return undefined;
  }
}

/** A leitura da Meta (M6): token SÓ de leitura; em modo real sem token a conta não está conectada e a ingestão fica desligada (P1). */
export function readMetaRead(
  base: EnvironmentBase,
  mode: ConnectorsMode,
  problems: string[],
  wiring?: Wiring,
): MetaReadConfig {
  const accountIds = readMetaAccountIds(base, problems);
  const missing = missingSlots(base.get, ['META_MCP_TOKEN_READ', 'META_AD_ACCOUNT_ID']);
  if (mode !== 'real' || base.isLocal || base.nodeEnv === 'test') {
    const fakeUrl = readFakeMetaUrl(base, mode, problems);
    if (wiring?.gated && missing.length > 0) {
      wiring.integrations.off('meta', { missing });
      return { mode: 'off' };
    }
    wiring?.integrations.on('meta', { simulated: true });
    return fakeUrl === undefined
      ? { mode: 'fake', accountIds }
      : { mode: 'fake', accountIds, fakeUrl };
  }
  readFakeMetaUrl(base, mode, problems); // recusa a variável em modo real
  const tokenRead = base.get('META_MCP_TOKEN_READ');
  if (tokenRead === undefined || accountIds.length === 0) {
    wiring?.integrations.off('meta', { missing });
    return { mode: 'off' };
  }
  if (tokenRead.length < MIN_META_TOKEN_LENGTH) {
    wiring?.integrations.off('meta', { detail: 'O token de leitura da Meta parece incompleto.' });
    return { mode: 'off' };
  }
  wiring?.integrations.on('meta', { simulated: false });
  return { mode: 'real', accountIds, tokenRead };
}

function readCatalog(base: EnvironmentBase, problems: string[]): CatalogConfig {
  const pageSize = ((): number => {
    const raw = base.get('CATALOG_PAGE_SIZE');
    if (raw === undefined) return DEFAULT_CATALOG_CONFIG.pageSize;
    const n = Number(raw);
    if (!Number.isInteger(n) || n < 1 || n > 250) {
      problems.push('CATALOG_PAGE_SIZE deve ser um inteiro entre 1 e 250');
      return DEFAULT_CATALOG_CONFIG.pageSize;
    }
    return n;
  })();
  const reconcileAt = ((): string => {
    const raw = base.get('CATALOG_RECONCILE_AT');
    if (raw === undefined) return DEFAULT_CATALOG_CONFIG.reconcileAt;
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(raw)) {
      problems.push('CATALOG_RECONCILE_AT deve ser HH:MM (24 h, fuso da loja)');
      return DEFAULT_CATALOG_CONFIG.reconcileAt;
    }
    return raw;
  })();
  const maxRemovedRatio = ((): number => {
    const raw = base.get('CATALOG_MAX_REMOVED_RATIO');
    if (raw === undefined) return DEFAULT_CATALOG_CONFIG.maxRemovedRatio;
    const n = Number(raw);
    if (!Number.isFinite(n) || n <= 0 || n > 1) {
      problems.push('CATALOG_MAX_REMOVED_RATIO deve ser um número maior que 0 e até 1');
      return DEFAULT_CATALOG_CONFIG.maxRemovedRatio;
    }
    return n;
  })();
  return { pageSize, reconcileAt, maxRemovedRatio };
}

/** Configuração do `alfred-scheduler`: despachante do Ledger, supervisão da fila e (depois) agendamentos. */
export function loadSchedulerConfig(env: Env = process.env): SchedulerConfig {
  const problems: string[] = [];
  const base = readEnvironment(env, 'alfred-scheduler', problems);
  const databaseUrl = databaseUrlOf(env, problems);

  const zone = (name: string, fallback: string): string => {
    const value = base.get(name) ?? fallback;
    try {
      return assertTimeZone(value);
    } catch {
      problems.push(`${name} deve ser um fuso IANA válido (ex.: ${fallback})`);
      return fallback;
    }
  };
  const timeZones = {
    store: zone('TZ_STORE', DEFAULT_STORE_TZ),
    operator: zone('TZ_OPERATOR', DEFAULT_OPERATOR_TZ),
  };

  // O sinal de vida externo vem de Conexões (ADR-053). Sem ele o agendador sobe e a tela Saúde diz que o alerta está desligado (§17.4).
  let ping = base.get('HEALTHCHECKS_PING_URL');
  let pingProblem: string | null = null;
  if (ping !== undefined) {
    try {
      if (new URL(ping).protocol !== 'https:') throw new Error();
    } catch {
      pingProblem = 'O endereço do healthchecks.io não é uma URL https válida.';
      ping = undefined;
    }
  }

  const heartbeatIntervalSeconds = ((): number => {
    const raw = base.get('HEARTBEAT_INTERVAL_SECONDS');
    if (raw === undefined) return DEFAULT_HEARTBEAT_SECONDS;
    const n = Number(raw);
    if (!Number.isInteger(n) || n < 10 || n > 3600) {
      problems.push('HEARTBEAT_INTERVAL_SECONDS deve ser um inteiro entre 10 e 3600');
      return DEFAULT_HEARTBEAT_SECONDS;
    }
    return n;
  })();

  // --- Conectores e catálogo (INV-013, ADR-032) -----------------------------------------------------
  const connectorsMode = readConnectorsMode(base, problems);
  if (connectorsMode === 'record') {
    problems.push(
      'CONNECTORS_MODE=record ainda não é suportado pelo alfred-scheduler: o gravador de fixtures só existe a partir do M6',
    );
  }
  const wiring = readWiring(base, connectorsMode, problems);
  const shopify = readShopifyRead(base, connectorsMode, problems, wiring);
  const meta = readMetaRead(base, connectorsMode, problems, wiring);
  const metaSocialPosts = readMetaPostsRead(base, connectorsMode, wiring);
  const catalog = readCatalog(base, problems);
  const orchestrator = readOrchestrator(base, problems);
  if (ping !== undefined) wiring.integrations.on('healthchecks', { simulated: false });
  else {
    wiring.integrations.off('healthchecks', {
      ...(pingProblem === null ? { missing: ['healthchecks.ping_url'] } : { detail: pingProblem }),
    });
  }

  if (problems.length > 0) throw new ConfigError(problems);
  return Object.freeze({
    env: base.env,
    nodeEnv: base.nodeEnv,
    databaseUrl: databaseUrl as string,
    timeZones: Object.freeze(timeZones),
    healthchecksPingUrl: ping ?? null,
    heartbeatIntervalSeconds,
    connectorsMode,
    shopify: Object.freeze(shopify),
    meta: Object.freeze(meta),
    metaSocialPosts: Object.freeze(metaSocialPosts),
    catalog: Object.freeze(catalog),
    orchestrator: Object.freeze(orchestrator),
    integrations: Object.freeze(wiring.integrations.list()),
    logLevel: base.logLevel,
  });
}

export interface AgentsConfig {
  env: AlfredEnv;
  nodeEnv: NodeEnv;
  /** Conexão do papel `agents_rw`. Contém senha: nunca registrar. */
  databaseUrl: string;
  timeZones: { store: string; operator: string };
  /** INV-013: `fake` por padrão (roteiros determinísticos, sem modelo); `real` só em staging e produção. */
  connectorsMode: ConnectorsMode;
  /**
   * A chave da Anthropic: só existe com `CONNECTORS_MODE=real`. Contém segredo: nunca registrar. Sem ela (ADR-053) o processo sobe, mas nenhum
   * agente roda: as tarefas esperam na fila até o dono conectar a chave em Conexões (INV-011).
   */
  anthropicApiKey: string | null;
  /** `false`: os agentes estão desligados (sem a chave em Conexões). */
  agentsEnabled: boolean;
  /**
   * A leitura do WinningHunter (M5a, ADR-044 §4): o A1 (descoberta) e o A2 (concorrentes) buscam produtos e anúncios por ele, só
   * `search` e `check_credits` (D-05). A chave vive só aqui, no processo dos agentes (INV-001). Contém segredo: nunca registrar.
   */
  winningHunter: WinningHunterReadConfig;
  /** Modelo, turnos, teto em dólares, prazo e páginas por tarefa de cada agente (§8.2). */
  agents: Readonly<Record<OutputAgentId, AgentSettings>>;
  /** Os mesmos parâmetros para todo agente criado pela tela Agentes (`AGENT_*_CUSTOM`; T-1109): nada no texto dele os muda. */
  customAgents: AgentSettings;
  /**
   * `AGENT_OVERLAY` (M11; ADR-049 §4): `on` (padrão) aplica sobre cada prompt as revisões que o dono aprovou; `off` volta aos arquivos do
   * repositório (a reversão da ADR). A camada só muda texto; nada aqui mexe em modelo, turnos, teto ou ferramentas.
   */
  agentOverlay: AgentOverlayMode;
  /** O que ligou e o que ficou desligado por falta de credencial (ADR-053). Sem a chave da Anthropic, nenhum agente roda. */
  integrations: readonly IntegrationReport[];
  logLevel: LogLevel;
}

const MIN_API_KEY_LENGTH = 20;
const MAX_AGENT_BUDGET_MICROS = 10_000_000;

/** Parâmetros de cada agente: o valor inicial da §8.2, trocável por `AGENT_*_<id>` (modelo, turnos, dólares, segundos, páginas). */
function readAgentSettings(
  base: EnvironmentBase,
  problems: string[],
): Record<OutputAgentId | 'CUSTOM', AgentSettings> {
  const integer = (name: string, fallback: number, min: number, max: number): number => {
    const raw = base.get(name);
    if (raw === undefined) return fallback;
    const n = Number(raw);
    if (!Number.isInteger(n) || n < min || n > max) {
      problems.push(`${name} deve ser um inteiro entre ${min} e ${max}`);
      return fallback;
    }
    return n;
  };
  const out = {} as Record<OutputAgentId | 'CUSTOM', AgentSettings>;
  for (const id of [...OUTPUT_AGENT_IDS, 'CUSTOM' as const]) {
    const initial = id === 'CUSTOM' ? DEFAULT_CUSTOM_AGENT_SETTINGS : DEFAULT_AGENT_SETTINGS[id];
    const budgetRaw = base.get(`AGENT_BUDGET_USD_${id}`);
    let maxBudgetMicros = initial.maxBudgetMicros;
    if (budgetRaw !== undefined) {
      const micros = dollarsToMicros(budgetRaw);
      if (micros === null || micros < 1 || micros > MAX_AGENT_BUDGET_MICROS) {
        problems.push(
          `AGENT_BUDGET_USD_${id} deve ser um valor em dólares entre 0.000001 e 10 (ex.: 0.40)`,
        );
      } else maxBudgetMicros = micros;
    }
    out[id] = {
      model: base.oneOf(`AGENT_MODEL_${id}`, MODEL_ALIASES) ?? initial.model,
      maxTurns: integer(`AGENT_MAX_TURNS_${id}`, initial.maxTurns, 1, 60),
      maxBudgetMicros,
      timeoutMs: integer(`AGENT_TIMEOUT_SECONDS_${id}`, initial.timeoutMs / 1000, 10, 900) * 1000,
      maxFetches: integer(`AGENT_MAX_FETCHES_${id}`, initial.maxFetches, 0, 30),
      maxAttachmentViews: integer(
        `AGENT_MAX_ATTACHMENT_VIEWS_${id}`,
        initial.maxAttachmentViews,
        0,
        10,
      ),
    };
  }
  return out;
}

/**
 * Configuração do `alfred-agents` (ADR-034): o processo que roda os agentes com LLM. Conecta como `agents_rw` (lê o catálogo e
 * insere o que os agentes produzem; não toca política, aprovação, limite nem execução). Não recebe credencial de escrita
 * (INV-001) e só ganha a chave da Anthropic em modo real.
 */
export function loadAgentsConfig(env: Env = process.env): AgentsConfig {
  const problems: string[] = [];
  const base = readEnvironment(env, 'alfred-agents', problems);
  const databaseUrl = databaseUrlOf(env, problems);

  const zone = (name: string, fallback: string): string => {
    const value = base.get(name) ?? fallback;
    try {
      return assertTimeZone(value);
    } catch {
      problems.push(`${name} deve ser um fuso IANA válido (ex.: ${fallback})`);
      return fallback;
    }
  };
  const timeZones = {
    store: zone('TZ_STORE', DEFAULT_STORE_TZ),
    operator: zone('TZ_OPERATOR', DEFAULT_OPERATOR_TZ),
  };

  const connectorsMode = readConnectorsMode(base, problems);
  if (connectorsMode === 'record') {
    problems.push('CONNECTORS_MODE=record ainda não é suportado pelo alfred-agents');
  }
  const wiring = readWiring(base, connectorsMode, problems);
  let anthropicApiKey: string | null = null;
  let agentsEnabled = true;
  const key = base.get('ANTHROPIC_API_KEY');
  if (connectorsMode === 'real') {
    // Sem a chave (ADR-053) o processo sobe e os agentes ficam desligados: as tarefas esperam na fila, nada roda sem modelo (INV-011).
    if (key === undefined) {
      agentsEnabled = false;
      wiring.integrations.off('anthropic', { missing: ['anthropic.api_key'] });
    } else if (key.length < MIN_API_KEY_LENGTH) {
      agentsEnabled = false;
      wiring.integrations.off('anthropic', { detail: 'A chave da Anthropic parece incompleta.' });
    } else {
      anthropicApiKey = key;
      wiring.integrations.on('anthropic', { simulated: false });
    }
  } else if (wiring.gated && key === undefined) {
    agentsEnabled = false;
    wiring.integrations.off('anthropic', { missing: ['anthropic.api_key'] });
  } else {
    wiring.integrations.on('anthropic', { simulated: true });
  }
  const winningHunter = readWinningHunter(base, connectorsMode, problems, wiring);
  if (base.get('APIFY_TOKEN_READ') === undefined) {
    wiring.integrations.off('apify', { missing: ['apify.token_read'] });
  } else wiring.integrations.on('apify', { simulated: !wiring.real });
  const { CUSTOM: customAgents, ...agents } = readAgentSettings(base, problems);
  const agentOverlay = base.oneOf('AGENT_OVERLAY', AGENT_OVERLAY_MODES) ?? 'on';

  if (problems.length > 0) throw new ConfigError(problems);
  return Object.freeze({
    env: base.env,
    nodeEnv: base.nodeEnv,
    databaseUrl: databaseUrl as string,
    timeZones: Object.freeze(timeZones),
    connectorsMode,
    anthropicApiKey,
    agentsEnabled,
    winningHunter: Object.freeze(winningHunter),
    agents: Object.freeze(agents),
    customAgents: Object.freeze(customAgents),
    agentOverlay,
    integrations: Object.freeze(wiring.integrations.list()),
    logLevel: base.logLevel,
  });
}

/**
 * O `alfred-updater` (M11; ADR-051): o único processo com o socket do Docker. Não recebe credencial NENHUMA de plataforma nem chave do cofre (o
 * boot recusa), conecta como `updater_rw` e só anda com o pedido de atualização e a saúde da VPS. `fake` (testes e e2e) não toca no Docker.
 */
export interface UpdaterConfig {
  env: AlfredEnv;
  nodeEnv: NodeEnv;
  /** Conexão do papel `updater_rw`. Contém senha: nunca registrar. */
  databaseUrl: string;
  mode: 'docker' | 'fake';
  /** A pasta da instalação na VPS (o install.sh a cria; montada no mesmo caminho). */
  homefyDir: string;
  /** `ghcr.io/<dono>`: de onde vêm as imagens (só ali; nada de outro registro). */
  imageRepo: string;
  /** A tag móvel do canal de versões (`stable`). */
  channel: string;
  composeProject: string;
  pollSeconds: number;
  sampleSeconds: number;
  channelCheckMinutes: number;
  requestTtlMinutes: number;
  healthTimeoutSeconds: number;
  backupEveryHours: number;
  /** Só no modo `fake`: o arquivo de controle, a versão de partida e o tempo de cada etapa. */
  fake: { controlFile: string | null; current: string; stepMs: number };
  logLevel: LogLevel;
}

/** Variáveis de credencial de plataforma: nenhuma entra no updater (INV-001; ADR-051 "sem credencial de loja ou de anúncio"). */
const PLATFORM_CREDENTIAL =
  /^(SHOPIFY|META|TIKTOK|KLAVIYO|EVOLUTION|KLING|VEO|R2|ANTHROPIC|APIFY|WINNINGHUNTER|ULTRAVOX|DREAMINA)_|^VAULT_PRIVATE_KEY_/;

export function loadUpdaterConfig(env: Env = process.env): UpdaterConfig {
  const problems: string[] = [];
  const base = readEnvironment(env, 'alfred-updater', problems);
  const databaseUrl = databaseUrlOf(env, problems);
  const leaked = Object.keys(env)
    .filter((k) => PLATFORM_CREDENTIAL.test(k) && env[k]?.trim())
    .sort();
  if (leaked.length > 0) {
    problems.push(
      `credencial de plataforma no ambiente do alfred-updater: ${leaked.join(', ')}. Ele só tem o banco e o Docker (ADR-051)`,
    );
  }
  const integer = (name: string, fallback: number, min: number, max: number): number => {
    const raw = base.get(name);
    if (raw === undefined) return fallback;
    const n = Number(raw);
    if (!Number.isInteger(n) || n < min || n > max) {
      problems.push(`${name} deve ser um inteiro entre ${min} e ${max}`);
      return fallback;
    }
    return n;
  };
  const mode = base.oneOf('UPDATER_MODE', ['docker', 'fake'] as const) ?? 'docker';
  if (mode === 'fake' && !base.isLocal && base.nodeEnv !== 'test') {
    problems.push('UPDATER_MODE=fake só vale com ALFRED_ENV=local ou em testes (INV-013)');
  }
  const homefyDir = base.get('HOMEFY_DIR') ?? '/opt/homefy';
  if (!/^\/[A-Za-z0-9._/-]{1,200}$/.test(homefyDir) || homefyDir.includes('..')) {
    problems.push('HOMEFY_DIR deve ser um caminho absoluto simples (ex.: /opt/homefy)');
  }
  const imageRepo = base.get('UPDATER_IMAGE_REPO') ?? '';
  if (mode === 'docker' && !/^ghcr\.io\/[a-z0-9][a-z0-9-]{0,38}$/.test(imageRepo)) {
    problems.push('UPDATER_IMAGE_REPO deve ser ghcr.io/<dono> em minúsculas (só o GHCR, ADR-051)');
  }
  const channel = base.get('UPDATER_CHANNEL') ?? 'stable';
  if (!/^[a-z][a-z0-9-]{1,20}$/.test(channel)) {
    problems.push('UPDATER_CHANNEL deve ser uma tag simples em minúsculas (ex.: stable)');
  }
  const composeProject = base.get('COMPOSE_PROJECT_NAME') ?? 'homefy';
  if (!/^[a-z][a-z0-9_-]{1,30}$/.test(composeProject)) {
    problems.push('COMPOSE_PROJECT_NAME deve ser um nome simples em minúsculas');
  }
  const fakeCurrent = base.get('FAKE_UPDATER_CURRENT') ?? 'local';
  if (!/^[A-Za-z0-9._-]{1,64}$/.test(fakeCurrent)) {
    problems.push('FAKE_UPDATER_CURRENT deve ser uma versão simples');
  }
  const settings = {
    pollSeconds: integer('UPDATER_POLL_SECONDS', 5, 1, 60),
    sampleSeconds: integer('UPDATER_SAMPLE_SECONDS', 60, 2, 600),
    channelCheckMinutes: integer('UPDATER_CHANNEL_CHECK_MINUTES', 30, 1, 1440),
    requestTtlMinutes: integer('UPDATER_REQUEST_TTL_MINUTES', 15, 1, 120),
    healthTimeoutSeconds: integer('UPDATER_HEALTH_TIMEOUT_SECONDS', 180, 5, 1800),
    backupEveryHours: integer('UPDATER_BACKUP_EVERY_HOURS', 24, 0, 168),
  };
  const fake = {
    controlFile: base.get('FAKE_UPDATER_CONFIG') ?? null,
    current: fakeCurrent,
    stepMs: integer('FAKE_UPDATER_STEP_MS', 300, 0, 10_000),
  };
  if (problems.length > 0) throw new ConfigError(problems);
  return Object.freeze({
    env: base.env,
    nodeEnv: base.nodeEnv,
    databaseUrl: databaseUrl as string,
    mode,
    homefyDir,
    imageRepo,
    channel,
    composeProject,
    ...settings,
    fake: Object.freeze(fake),
    logLevel: base.logLevel,
  });
}

export interface MigrateConfig {
  nodeEnv: NodeEnv;
  env: AlfredEnv;
  /** Conexão do ADMINISTRADOR do banco (dono do esquema). Contém senha: nunca registrar. */
  databaseUrl: string;
  /** Senha que cada papel de aplicação passa a ter. Vem do cofre de segredos: nunca registrar. */
  rolePasswords: Readonly<Record<RoleName, string>>;
}

/** Nome da variável com a senha de um papel: `api_rw` → `DB_PASSWORD_API_RW`. */
export const rolePasswordVariable = (role: RoleName): string => `DB_PASSWORD_${role.toUpperCase()}`;

const MIN_ROLE_PASSWORD = 12;
const DEFAULT_HEARTBEAT_SECONDS = 300;

/**
 * Configuração do `alfred migrate`, o contêiner avulso que roda ANTES de subir os processos (§17.2): sobe as
 * migrações como administrador e define a senha de cada papel de aplicação. É o único lugar com a credencial de
 * administrador; os processos de aplicação só recebem a do próprio papel.
 */
export function loadMigrateConfig(env: Env = process.env): MigrateConfig {
  const problems: string[] = [];
  const base = readEnvironment(env, 'alfred-migrate', problems);

  const raw = base.get('MIGRATE_DATABASE_URL');
  let databaseUrl: string | undefined;
  if (raw === undefined) {
    problems.push('MIGRATE_DATABASE_URL é obrigatória (conexão do administrador do banco)');
  } else {
    try {
      const protocol = new URL(raw).protocol;
      if (protocol !== 'postgres:' && protocol !== 'postgresql:') throw new Error();
      databaseUrl = raw;
    } catch {
      problems.push('MIGRATE_DATABASE_URL deve ser uma URL postgres://… válida');
    }
  }

  const rolePasswords = {} as Record<RoleName, string>;
  for (const role of ROLE_NAMES) {
    const name = rolePasswordVariable(role);
    const value = base.get(name);
    if (value === undefined) problems.push(`${name} é obrigatória (senha do papel ${role})`);
    else if (value.length < MIN_ROLE_PASSWORD) {
      problems.push(`${name} deve ter ao menos ${MIN_ROLE_PASSWORD} caracteres`);
    } else rolePasswords[role] = value;
  }

  if (problems.length > 0) throw new ConfigError(problems);
  return Object.freeze({
    nodeEnv: base.nodeEnv,
    env: base.env,
    databaseUrl: databaseUrl as string,
    rolePasswords: Object.freeze(rolePasswords),
  });
}

/**
 * O serviço `fake-shopify` (ADR-037): a Shopify falsa de rede. Só em desenvolvimento e teste (INV-013): com conectores reais
 * ou fora de `ALFRED_ENV=local` ele NÃO sobe, e nenhum banco nem segredo de loja real passa por aqui.
 */
export interface FakeShopifyConfig {
  env: AlfredEnv;
  nodeEnv: NodeEnv;
  host: string;
  port: number;
  /** Para onde a loja entrega o webhook `products/update` depois de uma escrita; `null` = não entrega. */
  webhook: { url: string; secret: string } | null;
  logLevel: LogLevel;
}

export function loadFakeShopifyConfig(env: Env = process.env): FakeShopifyConfig {
  const problems: string[] = [];
  const base = readEnvironment(env, 'fake-shopify', problems);

  const mode = base.oneOf('CONNECTORS_MODE', CONNECTORS_MODES) ?? 'fake';
  if (mode !== 'fake') {
    problems.push('a Shopify falsa só roda com CONNECTORS_MODE=fake (INV-013)');
  }
  if (!base.isLocal) {
    problems.push(
      'a Shopify falsa só roda com ALFRED_ENV=local (INV-013): staging e produção usam a loja de verdade',
    );
  }

  const port = ((): number => {
    const raw = base.get('PORT');
    if (raw === undefined) return 4010;
    const n = Number(raw);
    if (!Number.isInteger(n) || n < 1 || n > 65_535) {
      problems.push('PORT deve ser um inteiro entre 1 e 65535');
      return 4010;
    }
    return n;
  })();

  const url = base.get('FAKE_SHOPIFY_WEBHOOK_URL');
  const secret = base.get('FAKE_SHOPIFY_WEBHOOK_SECRET');
  let webhook: FakeShopifyConfig['webhook'] = null;
  if ((url === undefined) !== (secret === undefined)) {
    problems.push(
      'FAKE_SHOPIFY_WEBHOOK_URL e FAKE_SHOPIFY_WEBHOOK_SECRET vêm juntas (a loja assina o que entrega)',
    );
  } else if (url !== undefined && secret !== undefined) {
    try {
      const parsed = new URL(url);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') throw new Error();
      if (parsed.pathname !== '/' || parsed.search !== '' || parsed.username !== '') {
        throw new Error();
      }
      webhook = { url: parsed.origin, secret };
    } catch {
      problems.push('FAKE_SHOPIFY_WEBHOOK_URL deve ser a origem do alfred-api (http://host:porta)');
    }
    if (secret.length < 16) {
      problems.push('FAKE_SHOPIFY_WEBHOOK_SECRET deve ter ao menos 16 caracteres');
    }
  }

  if (problems.length > 0) throw new ConfigError(problems);
  return Object.freeze({
    env: base.env,
    nodeEnv: base.nodeEnv,
    host: base.get('HOST') ?? '127.0.0.1',
    port,
    webhook,
    logLevel: base.logLevel,
  });
}

/**
 * O serviço `fake-evolution` (ADR-039 ponto 10): a Evolution falsa de rede. Só em desenvolvimento e teste (INV-013): com
 * conectores reais ou fora de `ALFRED_ENV=local` ele NÃO sobe, e nenhum segredo de WhatsApp de verdade passa por aqui.
 */
export interface FakeEvolutionConfig {
  env: AlfredEnv;
  nodeEnv: NodeEnv;
  host: string;
  port: number;
  /** O número do dono que o "celular" usa. */
  operatorDigits: string;
  /** Onde o "celular" entrega o webhook (a origem do `alfred-api`) e com que segredo; `null` = não entrega. */
  webhook: { url: string; secret: string } | null;
  logLevel: LogLevel;
}

export function loadFakeEvolutionConfig(env: Env = process.env): FakeEvolutionConfig {
  const problems: string[] = [];
  const base = readEnvironment(env, 'fake-evolution', problems);

  const mode = base.oneOf('CONNECTORS_MODE', CONNECTORS_MODES) ?? 'fake';
  if (mode !== 'fake')
    problems.push('a Evolution falsa só roda com CONNECTORS_MODE=fake (INV-013)');
  if (!base.isLocal) {
    problems.push(
      'a Evolution falsa só roda com ALFRED_ENV=local (INV-013): staging e produção usam a Evolution de verdade',
    );
  }

  const port = ((): number => {
    const raw = base.get('PORT');
    if (raw === undefined) return 4020;
    const n = Number(raw);
    if (!Number.isInteger(n) || n < 1 || n > 65_535) {
      problems.push('PORT deve ser um inteiro entre 1 e 65535');
      return 4020;
    }
    return n;
  })();

  const operatorDigits = readOperatorWhatsapp(base, problems).digits ?? FAKE_OPERATOR_DIGITS;

  const url = base.get('FAKE_EVOLUTION_WEBHOOK_URL');
  const secret = base.get('FAKE_EVOLUTION_WEBHOOK_SECRET');
  let webhook: FakeEvolutionConfig['webhook'] = null;
  if ((url === undefined) !== (secret === undefined)) {
    problems.push(
      'FAKE_EVOLUTION_WEBHOOK_URL e FAKE_EVOLUTION_WEBHOOK_SECRET vêm juntas (o celular entrega com o segredo)',
    );
  } else if (url !== undefined && secret !== undefined) {
    try {
      const parsed = new URL(url);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') throw new Error();
      if (parsed.pathname !== '/' || parsed.search !== '' || parsed.username !== '') {
        throw new Error();
      }
      webhook = { url: `${parsed.origin}/webhooks/evolution`, secret };
    } catch {
      problems.push(
        'FAKE_EVOLUTION_WEBHOOK_URL deve ser a origem do alfred-api (http://host:porta)',
      );
    }
    if (secret.length < 16) {
      problems.push('FAKE_EVOLUTION_WEBHOOK_SECRET deve ter ao menos 16 caracteres');
    }
  }

  if (problems.length > 0) throw new ConfigError(problems);
  return Object.freeze({
    env: base.env,
    nodeEnv: base.nodeEnv,
    host: base.get('HOST') ?? '127.0.0.1',
    port,
    operatorDigits,
    webhook,
    logLevel: base.logLevel,
  });
}

/**
 * O serviço `fake-ultravox` (ADR-040 ponto 8): a Ultravox falsa de rede. Só em desenvolvimento e teste (INV-013): com conectores
 * reais, ou fora de `ALFRED_ENV=local`, ele NÃO sobe. Como todo processo que não é o `alfred-api`, ele recusa a chave da Ultravox
 * (INV-026): a chave que a falsa confere é uma constante do código dela, claramente falsa.
 */
export interface FakeUltravoxConfig {
  env: AlfredEnv;
  nodeEnv: NodeEnv;
  host: string;
  port: number;
  /** A origem do `alfred-api` na rede interna, onde as ferramentas são chamadas; `null`: valem os endereços das definições. */
  toolsOrigin: string | null;
  logLevel: LogLevel;
}

export function loadFakeUltravoxConfig(env: Env = process.env): FakeUltravoxConfig {
  const problems: string[] = [];
  const base = readEnvironment(env, 'fake-ultravox', problems);

  const mode = base.oneOf('CONNECTORS_MODE', CONNECTORS_MODES) ?? 'fake';
  if (mode !== 'fake') problems.push('a Ultravox falsa só roda com CONNECTORS_MODE=fake (INV-013)');
  if (!base.isLocal) {
    problems.push(
      'a Ultravox falsa só roda com ALFRED_ENV=local (INV-013): staging e produção usam a Ultravox de verdade',
    );
  }

  const port = ((): number => {
    const raw = base.get('PORT');
    if (raw === undefined) return 4030;
    const n = Number(raw);
    if (!Number.isInteger(n) || n < 1 || n > 65_535) {
      problems.push('PORT deve ser um inteiro entre 1 e 65535');
      return 4030;
    }
    return n;
  })();

  let toolsOrigin: string | null = null;
  const toolsRaw = base.get('FAKE_ULTRAVOX_TOOLS_URL');
  if (toolsRaw !== undefined) {
    try {
      const parsed = new URL(toolsRaw);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') throw new Error();
      if (parsed.pathname !== '/' || parsed.search !== '' || parsed.username !== '')
        throw new Error();
      toolsOrigin = parsed.origin;
    } catch {
      problems.push('FAKE_ULTRAVOX_TOOLS_URL deve ser a origem do alfred-api (http://host:porta)');
    }
  }

  if (problems.length > 0) throw new ConfigError(problems);
  return Object.freeze({
    env: base.env,
    nodeEnv: base.nodeEnv,
    host: base.get('HOST') ?? '127.0.0.1',
    port,
    toolsOrigin,
    logLevel: base.logLevel,
  });
}

/**
 * O serviço `fake-video` (ADR-041, ponto 11): o provedor de vídeo falso de rede (protocolos da Kling e do Veo). Só em desenvolvimento
 * e teste (INV-013): com conectores reais, ou fora de `ALFRED_ENV=local`, ele NÃO sobe. Como todo processo que não é o
 * `alfred-executor`, recusa qualquer variável `*_WRITE` (INV-001): as chaves que confere são constantes do código dele.
 */
export interface FakeVideoConfig {
  env: AlfredEnv;
  nodeEnv: NodeEnv;
  host: string;
  port: number;
  /** A origem que os endereços de download usam quando o cliente não manda `Host`; `null`: a que o serviço escuta. */
  publicUrl: string | null;
  /** O comportamento inicial (o teste muda depois por `POST /__fake/config`). */
  settings: {
    pollsToSucceed?: number;
    defectEvery?: number | null;
    defectKinds?: DefectKind[];
    delayMs?: number;
  };
  logLevel: LogLevel;
}

export function loadFakeVideoConfig(env: Env = process.env): FakeVideoConfig {
  const problems: string[] = [];
  const base = readEnvironment(env, 'fake-video', problems);

  const mode = base.oneOf('CONNECTORS_MODE', CONNECTORS_MODES) ?? 'fake';
  if (mode !== 'fake')
    problems.push('o provedor de vídeo falso só roda com CONNECTORS_MODE=fake (INV-013)');
  if (!base.isLocal) {
    problems.push(
      'o provedor de vídeo falso só roda com ALFRED_ENV=local (INV-013): staging e produção usam a Kling ou o Veo de verdade',
    );
  }

  const integer = (name: string, min: number, max: number): number | undefined => {
    const raw = base.get(name);
    if (raw === undefined) return undefined;
    const n = Number(raw);
    if (!Number.isInteger(n) || n < min || n > max) {
      problems.push(`${name} deve ser um inteiro entre ${min} e ${max}`);
      return undefined;
    }
    return n;
  };

  const port = integer('PORT', 1, 65_535) ?? 4040;

  let publicUrl: string | null = null;
  const publicRaw = base.get('FAKE_VIDEO_PUBLIC_URL');
  if (publicRaw !== undefined) {
    try {
      const parsed = new URL(publicRaw);
      if (
        parsed.protocol !== 'http:' ||
        parsed.pathname !== '/' ||
        parsed.search !== '' ||
        parsed.username !== ''
      ) {
        throw new Error();
      }
      publicUrl = parsed.origin;
    } catch {
      problems.push(
        'FAKE_VIDEO_PUBLIC_URL deve ser http://host:porta, sem caminho, parâmetros ou credencial',
      );
    }
  }

  const settings: FakeVideoConfig['settings'] = {};
  const polls = integer('FAKE_VIDEO_POLLS', 0, 50);
  if (polls !== undefined) settings.pollsToSucceed = polls;
  const every = integer('FAKE_VIDEO_DEFECT_EVERY', 1, 1_000);
  if (every !== undefined) settings.defectEvery = every;
  const delay = integer('FAKE_VIDEO_DELAY_MS', 0, 30_000);
  if (delay !== undefined) settings.delayMs = delay;
  const kindsRaw = base.get('FAKE_VIDEO_DEFECT_KINDS');
  if (kindsRaw !== undefined) {
    const kinds = kindsRaw
      .split(',')
      .map((kind) => kind.trim())
      .filter((kind) => kind !== '');
    const bad = kinds.filter((kind) => !(DEFECT_KINDS as readonly string[]).includes(kind));
    if (kinds.length === 0 || bad.length > 0) {
      problems.push(
        `FAKE_VIDEO_DEFECT_KINDS deve listar, separados por vírgula, defeitos entre: ${DEFECT_KINDS.join(', ')}`,
      );
    } else {
      settings.defectKinds = kinds as DefectKind[];
    }
  }

  if (problems.length > 0) throw new ConfigError(problems);
  return Object.freeze({
    env: base.env,
    nodeEnv: base.nodeEnv,
    host: base.get('HOST') ?? '127.0.0.1',
    port,
    publicUrl,
    settings,
    logLevel: base.logLevel,
  });
}

/**
 * O serviço `fake-r2` (ADR-041, ponto 11): o armazenamento S3 falso de rede. Só em desenvolvimento e teste (INV-013): com conectores
 * reais, ou fora de `ALFRED_ENV=local`, ele NÃO sobe. Recusa qualquer variável `*_WRITE` (INV-001) e as chaves de LEITURA também: as
 * que confere são constantes do código dele (`connectors/storage/fake/keys.ts`), então uma chave de verdade aqui é um erro de montagem.
 */
export interface FakeR2Config {
  env: AlfredEnv;
  nodeEnv: NodeEnv;
  host: string;
  port: number;
  bucket: string;
  logLevel: LogLevel;
}

export function loadFakeR2Config(env: Env = process.env): FakeR2Config {
  const problems: string[] = [];
  const base = readEnvironment(env, 'fake-r2', problems);

  const mode = base.oneOf('CONNECTORS_MODE', CONNECTORS_MODES) ?? 'fake';
  if (mode !== 'fake') problems.push('o R2 falso só roda com CONNECTORS_MODE=fake (INV-013)');
  if (!base.isLocal) {
    problems.push(
      'o R2 falso só roda com ALFRED_ENV=local (INV-013): staging e produção usam o R2 de verdade',
    );
  }
  for (const name of ['R2_ACCESS_KEY_READ', 'R2_SECRET_KEY_READ']) {
    if (base.get(name) !== undefined) {
      problems.push(
        `${name} no ambiente do fake-r2: as chaves da falsa são constantes do código dela; uma chave de verdade aqui é erro de montagem`,
      );
    }
  }

  const port = ((): number => {
    const raw = base.get('PORT');
    if (raw === undefined) return 4050;
    const n = Number(raw);
    if (!Number.isInteger(n) || n < 1 || n > 65_535) {
      problems.push('PORT deve ser um inteiro entre 1 e 65535');
      return 4050;
    }
    return n;
  })();

  const bucket = base.get('R2_BUCKET') ?? FAKE_R2_BUCKET;
  try {
    assertBucketName(bucket);
  } catch {
    problems.push('R2_BUCKET não é um nome de bucket válido (minúsculas, dígitos, ponto e hífen)');
  }

  if (problems.length > 0) throw new ConfigError(problems);
  return Object.freeze({
    env: base.env,
    nodeEnv: base.nodeEnv,
    host: base.get('HOST') ?? '127.0.0.1',
    port,
    bucket,
    logLevel: base.logLevel,
  });
}

/**
 * O WinningHunter FALSO de rede (ADR-044 §4; mesmo desenho do `fake-video` e do `fake-r2`, ADR-037): só em desenvolvimento e teste
 * (INV-013). Não fala com o banco e recusa uma chave de verdade no ambiente: a chave que ele confere é constante e claramente falsa.
 */
export interface FakeWinningHunterConfig {
  env: AlfredEnv;
  nodeEnv: NodeEnv;
  host: string;
  port: number;
  logLevel: LogLevel;
}

export function loadFakeWinningHunterConfig(env: Env = process.env): FakeWinningHunterConfig {
  const problems: string[] = [];
  const base = readEnvironment(env, 'fake-winninghunter', problems);

  const mode = base.oneOf('CONNECTORS_MODE', CONNECTORS_MODES) ?? 'fake';
  if (mode !== 'fake') {
    problems.push('o WinningHunter falso só roda com CONNECTORS_MODE=fake (INV-013)');
  }
  if (!base.isLocal) {
    problems.push(
      'o WinningHunter falso só roda com ALFRED_ENV=local (INV-013): staging e produção usam o WinningHunter de verdade',
    );
  }
  if (base.get('WINNINGHUNTER_API_KEY') !== undefined) {
    problems.push(
      'WINNINGHUNTER_API_KEY no ambiente do fake-winninghunter: a chave que ele confere é constante no código; uma chave de verdade aqui é erro de montagem',
    );
  }

  const port = ((): number => {
    const raw = base.get('PORT');
    if (raw === undefined) return 4060;
    const n = Number(raw);
    if (!Number.isInteger(n) || n < 1 || n > 65_535) {
      problems.push('PORT deve ser um inteiro entre 1 e 65535');
      return 4060;
    }
    return n;
  })();

  if (problems.length > 0) throw new ConfigError(problems);
  return Object.freeze({
    env: base.env,
    nodeEnv: base.nodeEnv,
    host: base.get('HOST') ?? '127.0.0.1',
    port,
    logLevel: base.logLevel,
  });
}

/**
 * A Meta FALSA de rede (ADR-047 ponto 3; mesmo desenho do `fake-winninghunter`, ADR-037): só em desenvolvimento e teste (INV-013). Não fala
 * com o banco e recusa um token de verdade no ambiente: os tokens que confere são constantes e claramente falsos.
 */
export interface FakeGoogleConfig {
  env: AlfredEnv;
  nodeEnv: NodeEnv;
  host: string;
  port: number;
  /** A origem do provedor (o `iss`) vista pela API. */
  origin: string;
  /** A origem vista pelo navegador, quando difere (a pilha de imagens). */
  browserOrigin: string;
  app: { clientId: string; clientSecret: string; redirectUris: readonly string[] };
  logLevel: LogLevel;
}

/**
 * O Google falso do login do domínio (M13; ADR-056): só com `CONNECTORS_MODE=fake` e `ALFRED_ENV=local` (INV-013). Os valores do "app" cadastrado nele
 * (client id, client secret e redirecionamentos) são de teste, claramente falsos, e o teste digita os mesmos em Conexões: nada de credencial de verdade.
 */
export function loadFakeGoogleConfig(env: Env = process.env): FakeGoogleConfig {
  const problems: string[] = [];
  const base = readEnvironment(env, 'fake-google', problems);
  const mode = base.oneOf('CONNECTORS_MODE', CONNECTORS_MODES) ?? 'fake';
  if (mode !== 'fake') problems.push('o Google falso só roda com CONNECTORS_MODE=fake (INV-013)');
  if (!base.isLocal) {
    problems.push(
      'o Google falso só roda com ALFRED_ENV=local (INV-013): produção usa o Google de verdade',
    );
  }
  if (base.get('GOOGLE_LOGIN_CLIENT_SECRET') !== undefined) {
    problems.push(
      'GOOGLE_LOGIN_CLIENT_SECRET no ambiente do fake-google: o app falso tem o client secret de teste (FAKE_GOOGLE_CLIENT_SECRET); um segredo de verdade aqui é erro de montagem',
    );
  }
  const port = ((): number => {
    const raw = base.get('PORT');
    if (raw === undefined) return 4080;
    const n = Number(raw);
    if (!Number.isInteger(n) || n < 1 || n > 65_535) {
      problems.push('PORT deve ser um inteiro entre 1 e 65535');
      return 4080;
    }
    return n;
  })();
  const httpOrigin = (name: string, fallback: string): string => {
    const raw = base.get(name) ?? fallback;
    try {
      const url = new URL(raw);
      if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('esquema');
      return url.origin;
    } catch {
      problems.push(`${name} deve ser http://host:porta`);
      return fallback;
    }
  };
  const origin = httpOrigin('FAKE_GOOGLE_ORIGIN', `http://127.0.0.1:${port}`);
  const browserOrigin = httpOrigin('FAKE_GOOGLE_BROWSER_ORIGIN', origin);
  const clientId =
    base.get('FAKE_GOOGLE_CLIENT_ID') ?? '1234567890-fakeclient.apps.googleusercontent.com';
  const clientSecret =
    base.get('FAKE_GOOGLE_CLIENT_SECRET') ?? 'fake-google-client-secret-not-real';
  const redirectUris = (base.get('FAKE_GOOGLE_REDIRECT_URIS') ?? '')
    .split(',')
    .map((v) => v.trim())
    .filter((v) => v !== '');
  for (const uri of redirectUris) {
    try {
      new URL(uri);
    } catch {
      problems.push('FAKE_GOOGLE_REDIRECT_URIS deve ser uma lista de URLs separadas por vírgula');
      break;
    }
  }
  if (problems.length > 0) throw new ConfigError(problems);
  return Object.freeze({
    env: base.env,
    nodeEnv: base.nodeEnv,
    host: base.get('HOST') ?? '127.0.0.1',
    port,
    origin,
    browserOrigin,
    app: Object.freeze({ clientId, clientSecret, redirectUris: Object.freeze(redirectUris) }),
    logLevel: base.logLevel,
  });
}

export interface FakeMetaConfig {
  env: AlfredEnv;
  nodeEnv: NodeEnv;
  host: string;
  port: number;
  logLevel: LogLevel;
}

export function loadFakeMetaConfig(env: Env = process.env): FakeMetaConfig {
  const problems: string[] = [];
  const base = readEnvironment(env, 'fake-meta', problems);

  const mode = base.oneOf('CONNECTORS_MODE', CONNECTORS_MODES) ?? 'fake';
  if (mode !== 'fake') problems.push('a Meta falsa só roda com CONNECTORS_MODE=fake (INV-013)');
  if (!base.isLocal) {
    problems.push(
      'a Meta falsa só roda com ALFRED_ENV=local (INV-013): staging e produção usam a Meta de verdade',
    );
  }
  // Uma variável `*_WRITE` já derruba o boot (INV-001); o token de leitura também é erro de montagem: os que a falsa confere são constantes.
  if (base.get('META_MCP_TOKEN_READ') !== undefined) {
    problems.push(
      'META_MCP_TOKEN_READ no ambiente do fake-meta: os tokens que ele confere são constantes no código; um token de verdade aqui é erro de montagem',
    );
  }

  const port = ((): number => {
    const raw = base.get('PORT');
    if (raw === undefined) return 4070;
    const n = Number(raw);
    if (!Number.isInteger(n) || n < 1 || n > 65_535) {
      problems.push('PORT deve ser um inteiro entre 1 e 65535');
      return 4070;
    }
    return n;
  })();

  if (problems.length > 0) throw new ConfigError(problems);
  return Object.freeze({
    env: base.env,
    nodeEnv: base.nodeEnv,
    host: base.get('HOST') ?? '127.0.0.1',
    port,
    logLevel: base.logLevel,
  });
}

/** Resumo para o log de partida: sem segredos, sem a URL do banco. */
export function describeConfig(config: ApiConfig): Record<string, unknown> {
  return {
    env: config.env,
    nodeEnv: config.nodeEnv,
    listen: `${config.host}:${config.port}`,
    publicUrl: config.publicUrl,
    jarvisOrigin: config.jarvisOrigin,
    rpId: config.webauthn.rpId,
    // Nunca o client id nem o client secret: só se o domínio existe e em que estado (ADR-056, INV-008).
    dominioDoJarvis:
      config.accessGate.publicOrigin === null
        ? 'não configurado (só a Tailscale)'
        : {
            origem: config.accessGate.publicOrigin,
            loginGoogle:
              config.accessGate.credentials === null ? 'falta conectar (Conexões)' : 'conectado',
          },
    timeZones: config.timeZones,
    connectorsMode: config.connectorsMode,
    shopifyShop: config.shopify.enabled ? config.shopify.shopDomain : 'não conectada (Conexões)',
    integracoes: Object.fromEntries(
      config.integrations.map((i) => [i.integration, i.state === 'on' ? 'ligada' : 'desligada']),
    ),
    allowTestInjection: config.allowTestInjection,
    politica: config.policy,
    whatsapp: {
      dono:
        config.whatsapp.operatorDigits === null
          ? 'não conectado (Conexões)'
          : maskNumber(config.whatsapp.operatorDigits),
      idadeMaximaDoComando: `${config.whatsapp.maxCommandAgeSeconds} s`,
    },
    canais: {
      antecedenciaDoPrazoCurto: `${config.channels.expiryLeadMinutes} min`,
      varreduraDeSaude: `${config.channels.sweepIntervalSeconds} s`,
      silencioDesligado: config.channels.quietHoursOff,
      atrasoMaximoDoBriefing: `${config.channels.briefingMaxLateMinutes} min`,
    },
    // Nunca a chave da Ultravox: só o modo e os parâmetros (INV-008).
    voz: {
      modo: config.voice.mode,
      modelo: config.voice.model ?? 'padrão da Ultravox',
      voz: config.voice.voice ?? 'padrão da Ultravox',
      duracaoMaxima: `${config.voice.maxCallSeconds} s`,
      janelaDaConfirmacao: `${config.voice.confirmSeconds} s`,
      custoEstimadoPorMinuto: `${config.voice.costPerMinuteMicros} micro-dólares`,
      ultravoxFalsaDeRede: config.voice.fakeUrl !== null,
    },
    // Nunca as chaves do R2: só o modo e o destino (INV-008).
    armazenamentoDosVideos:
      config.media === null
        ? 'desligado (sem R2_ENDPOINT)'
        : { modo: config.media.mode, destino: config.media.endpoint },
    sistema: {
      validadeDoConvite: `${config.system.inviteTtlMinutes} min`,
      avisoDeCpu: `${config.system.cpuWarnPct}%`,
      avisoDeDisco: `${config.system.diskWarnPct}%`,
      porMaisDe: `${config.system.warnMinutes} min`,
      updaterForaDepoisDe: `${config.system.updaterStaleSeconds} s`,
    },
    logLevel: config.logLevel,
  };
}
