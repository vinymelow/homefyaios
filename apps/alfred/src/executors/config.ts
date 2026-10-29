/**
 * Configuração do `alfred-executor` (ADR-036): o ÚNICO processo que recebe credencial de escrita (variáveis `*_WRITE`, INV-001).
 * Vive aqui, dentro de `executors/`, porque nenhum código fora dele pode nem citar o nome de uma variável de escrita (o teste de
 * arquitetura `security/write-credentials.test.ts` confere). Os auxiliares genéricos (ambiente, banco, modo dos conectores, leitura
 * da Shopify) são os mesmos dos outros processos e vêm de `../config`.
 */
import { IMAGE_PROVIDER_IDS } from '@homefy/contracts';
import { assertTimeZone, DEFAULT_OPERATOR_TZ, DEFAULT_STORE_TZ } from '@homefy/core';
import {
  ConfigError,
  databaseUrlOf,
  readConnectorsMode,
  readEnvironment,
  readFakeMetaUrl,
  readMetaAccountIds,
  readOperatorWhatsapp,
  readShopifyRead,
  type AlfredEnv,
  type ConnectorsMode,
  type EnvironmentBase,
  type ShopifyReadConfig,
} from '../config';
import { parseFakeEvolutionUrl } from '../connectors/evolution/fake/remote';
import type { MetaWriteConfig } from '../connectors/meta/writer-access';
import { parseEvolutionUrl } from '../connectors/evolution/transport';
import { EVOLUTION_INSTANCE_PATTERN } from '../connectors/evolution/version';
import type { EvolutionWriteConfig } from '../connectors/evolution/writer-access';
import type { ShopifyWriteConfig } from '../connectors/shopify/writer-access';
import { assertBucketName, parseMediaEndpoint } from '../connectors/storage/endpoint';
import type { MediaWriteConfig } from '../connectors/storage/writer-access';
import { parseFakeVideoUrl } from '../connectors/video/fake/remote';
import type { VideoWriteConfig } from '../connectors/video/writer-access';
import type { LogLevel } from '../lib/log';

type Env = Readonly<Record<string, string | undefined>>;
type NodeEnv = 'development' | 'test' | 'production';

export type {
  EvolutionWriteConfig,
  MediaWriteConfig,
  MetaWriteConfig,
  ShopifyWriteConfig,
  VideoWriteConfig,
};

/** Parâmetros do laço do executor (ADR-036): vivem em configuração, nunca fixos no código. */
export interface ExecutorSettings {
  /** De quanto em quanto tempo a varredura reenfileira propostas liberadas e retoma ações paradas, em segundos. */
  sweepIntervalSeconds: number;
  /** Quanto tempo uma ação `started` pode ficar parada antes de ser retomada, em segundos. */
  staleSeconds: number;
  /** Quantas retomadas uma ação aguenta antes de terminar `failed`. */
  maxResumes: number;
}

export const DEFAULT_EXECUTOR_SETTINGS: ExecutorSettings = Object.freeze({
  sweepIntervalSeconds: 30,
  staleSeconds: 300,
  maxResumes: 3,
});

/** Parâmetros do enviador X3 (ADR-039): vivem em configuração, nunca fixos no código. */
export interface X3Settings {
  /** Ritmo mínimo entre dois envios, em ms: o Baileys pune ritmo inumano. */
  minGapMs: number;
  /** Quantas tentativas uma mensagem tem antes de terminar `failed`. */
  maxAttempts: number;
  /** De quanto em quanto tempo a varredura reenfileira o que ficou `queued` e devolve o que ficou `sending` parado, em segundos. */
  sweepIntervalSeconds: number;
  /** Quanto tempo uma linha `sending` pode ficar parada antes de voltar a `queued`, em segundos. */
  staleSeconds: number;
  /** A espera antes da 2ª tentativa de um envio que falhou, em segundos; dobra a cada tentativa até `retryMaxSeconds`. */
  retryBaseSeconds: number;
  /** O teto da espera entre tentativas, em segundos. */
  retryMaxSeconds: number;
}

export const DEFAULT_X3_SETTINGS: X3Settings = Object.freeze({
  minGapMs: 1500,
  maxAttempts: 5,
  sweepIntervalSeconds: 30,
  staleSeconds: 120,
  retryBaseSeconds: 10,
  retryMaxSeconds: 300,
});

/** Parâmetros do vídeo, X5 (M5; ADR-041 ponto 4): vivem em configuração, nunca fixos no código. */
export interface X5Settings {
  /** De quanto em quanto tempo consultar o provedor sobre um vídeo em geração, em segundos (a Especificação §10.6 diz 30). */
  pollSeconds: number;
  /** Quanto esperar por um vídeo, depois que o provedor aceitou o pedido, antes de desistir, em minutos. */
  maxWaitMinutes: number;
  /** O maior arquivo de vídeo aceito, em bytes. */
  maxVideoBytes: number;
  /** O maior arquivo de imagem aceito, em bytes (M5b, ADR-046 ponto 3). */
  maxImageBytes: number;
  /** De quanto em quanto tempo a varredura procura propostas de vídeo e imagem liberadas e itens parados, em segundos. */
  sweepIntervalSeconds: number;
  /** Quanto tempo um vídeo em geração pode ficar sem andar antes de a varredura o retomar, em segundos. */
  staleSeconds: number;
  /** Quantas retomadas uma geração aguenta antes de terminar `failed`. */
  maxResumes: number;
}

export const DEFAULT_X5_SETTINGS: X5Settings = Object.freeze({
  pollSeconds: 30,
  maxWaitMinutes: 30,
  maxVideoBytes: 104_857_600,
  maxImageBytes: 10_485_760,
  sweepIntervalSeconds: 30,
  staleSeconds: 300,
  maxResumes: 3,
});

export interface ExecutorConfig {
  env: AlfredEnv;
  nodeEnv: NodeEnv;
  /** Conexão do papel `executor_rw`. Contém senha: nunca registrar. */
  databaseUrl: string;
  timeZones: { store: string; operator: string };
  connectorsMode: ConnectorsMode;
  /** O token de LEITURA: a releitura que confere cada escrita é independente do token que escreveu. */
  shopifyRead: ShopifyReadConfig;
  shopifyWrite: ShopifyWriteConfig;
  executor: ExecutorSettings;
  /** O WhatsApp do X3 (M4; ADR-039): a Evolution de escrita e o ÚNICO destinatário (`OPERATOR_WHATSAPP`, só dígitos). */
  evolution: EvolutionWriteConfig;
  operatorDigits: string;
  x3: X3Settings;
  /**
   * O vídeo (M5; ADR-041): o provedor que gera (`VIDEO_PROVIDER`) e o armazenamento do vídeo. `null`: sem `VIDEO_PROVIDER` o X5 não
   * gera nada (INV-011) e o armazenamento nem é configurado.
   */
  video: VideoWriteConfig | null;
  /**
   * A Dreamina (M11; ADR-050): ligada por `dreamina` em `VIDEO_PROVIDER`. A CLI fixada e a sessão do dono vivem só neste processo, num volume
   * privado (INV-001). `null`: a Dreamina não gera e o login pela tela Conexões não tem quem o atenda.
   */
  dreamina: DreaminaExecutorConfig | null;
  /**
   * A imagem da página (M5b; ADR-046 ponto 4): o provedor que gera (`IMAGE_PROVIDER`). `null`: sem `IMAGE_PROVIDER` o X5 não gera nenhuma
   * imagem (INV-011). Só o provedor falso existe até o dono confirmar a licença de um de verdade (P-09).
   */
  image: ImageWriteConfig | null;
  /** O armazenamento do vídeo e da imagem (o mesmo bucket e as mesmas chaves de escrita); `null` sem vídeo nem imagem. */
  media: MediaWriteConfig | null;
  x5: X5Settings;
  /**
   * Os anúncios (M6; ADR-047): o servidor MCP da Meta com o token de ESCRITA e as contas que o X2 pode tocar. `off` sem conta conectada
   * (P1, portão do dono): o X2 não escreve nada (INV-011).
   */
  meta: MetaWriteConfig;
  logLevel: LogLevel;
}

/**
 * `EVOLUTION_FAKE_URL`: onde está a Evolution falsa de rede (ADR-039). Só vale com `CONNECTORS_MODE=fake` (INV-013): num ambiente
 * com conectores reais a variável é um erro de montagem, e o processo não sobe em vez de falar com a falsa por engano.
 */
function readEvolutionWrite(
  base: EnvironmentBase,
  mode: ConnectorsMode,
  problems: string[],
): EvolutionWriteConfig {
  const fakeRaw = base.get('EVOLUTION_FAKE_URL');
  if (mode !== 'real' || base.isLocal || base.nodeEnv === 'test') {
    if (fakeRaw === undefined) return { mode: 'fake' };
    if (mode !== 'fake') {
      problems.push('EVOLUTION_FAKE_URL só vale com CONNECTORS_MODE=fake (INV-013)');
      return { mode: 'fake' };
    }
    try {
      return { mode: 'fake', fakeUrl: parseFakeEvolutionUrl(fakeRaw).origin };
    } catch {
      problems.push(
        'EVOLUTION_FAKE_URL deve ser http://host:porta, sem credencial, caminho ou parâmetros',
      );
      return { mode: 'fake' };
    }
  }
  if (fakeRaw !== undefined)
    problems.push('EVOLUTION_FAKE_URL só vale com CONNECTORS_MODE=fake (INV-013)');
  const rawUrl = base.get('EVOLUTION_URL');
  let url = '';
  if (rawUrl === undefined) {
    problems.push('EVOLUTION_URL é obrigatória com CONNECTORS_MODE=real');
  } else {
    const origin = parseEvolutionUrl(rawUrl);
    if (origin === null) {
      problems.push(
        'EVOLUTION_URL deve ser https://host (ou http://serviço:porta na rede interna do Compose), sem credencial, caminho ou parâmetros',
      );
    } else url = origin;
  }
  const instance = base.get('EVOLUTION_INSTANCE');
  if (instance === undefined) {
    problems.push('EVOLUTION_INSTANCE é obrigatória com CONNECTORS_MODE=real');
  } else if (!EVOLUTION_INSTANCE_PATTERN.test(instance)) {
    problems.push(
      'EVOLUTION_INSTANCE deve ter só letras, números, ponto, hífen e sublinhado (até 64)',
    );
  }
  const apiKeyWrite = base.get('EVOLUTION_API_KEY_WRITE');
  if (apiKeyWrite === undefined) {
    problems.push(
      'EVOLUTION_API_KEY_WRITE é obrigatória com CONNECTORS_MODE=real (o executor envia mensagens)',
    );
  } else if (apiKeyWrite.length < 16) {
    problems.push('EVOLUTION_API_KEY_WRITE parece incompleta (menos de 16 caracteres)');
  }
  return { mode: 'real', url, instance: instance ?? '', apiKeyWrite: apiKeyWrite ?? '' };
}

/** O provedor de imagem do executor. Hoje só o falso, de processo, sem rede e sem chave (INV-013); o real chega com a licença (P-09). */
export interface ImageWriteConfig {
  mode: 'fake';
  provider: 'fake';
}

/**
 * `IMAGE_PROVIDER` (ADR-046 ponto 4). Sem ele o X5 não gera nenhuma imagem (INV-011). `fake` só vale com conectores falsos (INV-013). Os
 * provedores de verdade (`openai`, `google`) ainda não têm conector: pedi-los é um erro de montagem, e o processo não sobe em vez de fingir.
 */
function readImageWrite(
  base: EnvironmentBase,
  mode: ConnectorsMode,
  problems: string[],
): ImageWriteConfig | null {
  const provider = base.oneOf('IMAGE_PROVIDER', IMAGE_PROVIDER_IDS);
  if (provider === undefined) return null;
  const real = mode === 'real' && !base.isLocal && base.nodeEnv !== 'test';
  if (provider !== 'fake') {
    problems.push(
      `IMAGE_PROVIDER=${provider} ainda não tem conector (depende da licença de uso comercial, pendência P-09); use fake em desenvolvimento`,
    );
    return null;
  }
  if (real) {
    problems.push('IMAGE_PROVIDER=fake só vale com CONNECTORS_MODE=fake (INV-013)');
    return null;
  }
  return { mode: 'fake', provider: 'fake' };
}

type PrimaryVideoProvider = 'kling' | 'veo' | 'fake';
const VIDEO_PROVIDER_CHOICES = ['kling', 'veo', 'dreamina', 'fake'] as const;

/**
 * `VIDEO_PROVIDER` aceita uma lista (`kling,dreamina`; ADR-050): no máximo UM provedor de HTTP (Kling, Veo ou o falso de processo) e, além
 * dele, a Dreamina (CLI). Cada vídeo vai ao provedor que a proposta pediu.
 */
function readVideoProviderList(
  base: EnvironmentBase,
  problems: string[],
): { primary: PrimaryVideoProvider | undefined; dreamina: boolean } {
  const raw = base.get('VIDEO_PROVIDER');
  if (raw === undefined) return { primary: undefined, dreamina: false };
  const items = raw
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item !== '');
  const unknown = items.filter(
    (item) => !(VIDEO_PROVIDER_CHOICES as readonly string[]).includes(item),
  );
  if (unknown.length > 0 || items.length === 0) {
    problems.push(`VIDEO_PROVIDER deve ser uma lista de: ${VIDEO_PROVIDER_CHOICES.join(', ')}`);
    return { primary: undefined, dreamina: false };
  }
  if (new Set(items).size !== items.length) problems.push('VIDEO_PROVIDER repete um provedor');
  const primaries = items.filter((item) => item !== 'dreamina') as PrimaryVideoProvider[];
  if (primaries.length > 1) {
    problems.push('VIDEO_PROVIDER aceita só um entre kling, veo e fake (a Dreamina pode ir junto)');
  }
  return { primary: primaries[0], dreamina: items.includes('dreamina') };
}

/** A Dreamina no executor (ADR-050): a CLI fixada, o `HOME` privado onde a sessão mora e os prazos. */
export interface DreaminaExecutorConfig {
  mode: 'real' | 'fake';
  /** O binário fixado (real) ou o script da CLI falsa (`main.fake-dreamina`, só com conectores falsos). */
  cli: string;
  /** O volume privado do executor: o `HOME` da CLI (a sessão) e os downloads. */
  home: string;
  /** `DREAMINA_CANVAS_STATE_DIR`: os registros de recuperação da CLI. */
  stateDir: string;
  timeoutMs: number;
  /** Quanto o executor espera o dono autorizar o login no site (o código vale ~10 min). */
  loginWaitSeconds: number;
  /** Só a CLI falsa: os botões dela (`DREAMINA_FAKE_*`). */
  fakeEnv: Readonly<Record<string, string>>;
}

export const DREAMINA_REAL_CLI = '/usr/local/bin/dreamina-canvas';
export const DREAMINA_REAL_HOME = '/var/lib/dreamina';

function readDreamina(
  base: EnvironmentBase,
  mode: ConnectorsMode,
  enabled: boolean,
  problems: string[],
): DreaminaExecutorConfig | null {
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
  const cliRaw = base.get('DREAMINA_CLI');
  if (!enabled) {
    if (cliRaw !== undefined) problems.push('DREAMINA_CLI só vale com dreamina em VIDEO_PROVIDER');
    return null;
  }
  const real = mode === 'real' && !base.isLocal && base.nodeEnv !== 'test';
  const fakeCli = cliRaw !== undefined && /fake-dreamina/.test(cliRaw);
  let cli: string;
  if (real) {
    cli = cliRaw ?? DREAMINA_REAL_CLI;
    if (fakeCli)
      problems.push('DREAMINA_CLI aponta para a CLI falsa com conectores reais (INV-013)');
  } else if (mode === 'fake') {
    if (cliRaw === undefined || !fakeCli) {
      problems.push(
        'com conectores falsos, DREAMINA_CLI deve apontar para a CLI falsa (dist/main.fake-dreamina.js): a de verdade gastaria créditos (INV-013)',
      );
    }
    cli = cliRaw ?? '';
  } else {
    cli = cliRaw ?? DREAMINA_REAL_CLI;
    if (fakeCli)
      problems.push('a CLI falsa da Dreamina só vale com CONNECTORS_MODE=fake (INV-013)');
  }
  if (cli !== '' && !cli.startsWith('/'))
    problems.push('DREAMINA_CLI deve ser um caminho absoluto');
  const home = base.get('DREAMINA_HOME') ?? (real ? DREAMINA_REAL_HOME : undefined);
  if (home === undefined) {
    problems.push(
      'DREAMINA_HOME é obrigatória (a pasta privada do executor onde a sessão da Dreamina mora)',
    );
  } else if (!home.startsWith('/')) {
    problems.push('DREAMINA_HOME deve ser um caminho absoluto');
  }
  const stateDir = base.get('DREAMINA_CANVAS_STATE_DIR') ?? `${home ?? ''}/state`;
  if (!stateDir.startsWith('/'))
    problems.push('DREAMINA_CANVAS_STATE_DIR deve ser um caminho absoluto');
  const fakeEnv: Record<string, string> = {};
  if (mode === 'fake') {
    fakeEnv.DREAMINA_FAKE = '1';
    for (const name of [
      'DREAMINA_FAKE_APPROVE_MS',
      'DREAMINA_FAKE_CREDITS',
      'DREAMINA_FAKE_RUN_POLLS',
      'DREAMINA_FAKE_QUOTE_PCT',
      'DREAMINA_FAKE_FAIL',
    ]) {
      const value = base.get(name);
      if (value !== undefined) fakeEnv[name] = value;
    }
  }
  return {
    mode: mode === 'fake' ? 'fake' : 'real',
    cli,
    home: home ?? '',
    stateDir,
    timeoutMs: integer('DREAMINA_CLI_TIMEOUT_SECONDS', 120, 10, 900) * 1000,
    loginWaitSeconds: integer('DREAMINA_LOGIN_WAIT_SECONDS', 600, 10, 900),
    fakeEnv: Object.freeze(fakeEnv),
  };
}

/**
 * `VIDEO_PROVIDER` e as credenciais do provedor escolhido (ADR-041, ponto 12; G-117). Sem `VIDEO_PROVIDER` o X5 não gera nada
 * (INV-011). Só a credencial do provedor escolhido é exigida. `fake` e `VIDEO_FAKE_URL` só valem com conectores falsos (INV-013).
 */
function readVideoWrite(
  base: EnvironmentBase,
  mode: ConnectorsMode,
  problems: string[],
): VideoWriteConfig | null {
  const provider = readVideoProviderList(base, []).primary;
  const fakeRaw = base.get('VIDEO_FAKE_URL');
  const real = mode === 'real' && !base.isLocal && base.nodeEnv !== 'test';
  if (provider === undefined) return null;

  if (!real) {
    if (provider === 'fake') {
      if (fakeRaw !== undefined) {
        problems.push(
          'VIDEO_FAKE_URL não vale com VIDEO_PROVIDER=fake (o provedor falso de processo não usa rede)',
        );
      }
      return { mode: 'fake', provider: 'fake' };
    }
    if (mode !== 'fake' && fakeRaw !== undefined) {
      problems.push('VIDEO_FAKE_URL só vale com CONNECTORS_MODE=fake (INV-013)');
    }
    if (fakeRaw === undefined) {
      problems.push(
        `VIDEO_PROVIDER=${provider} com conectores falsos precisa de VIDEO_FAKE_URL (o serviço fake-video); ou use VIDEO_PROVIDER=fake`,
      );
      return null;
    }
    const url = parseFakeVideoUrl(fakeRaw);
    if (url === null) {
      problems.push(
        'VIDEO_FAKE_URL deve ser http://host:porta, sem credencial, caminho ou parâmetros',
      );
      return null;
    }
    return { mode: 'fake', provider, fakeUrl: url.origin };
  }

  if (provider === 'fake') {
    problems.push('VIDEO_PROVIDER=fake só vale com CONNECTORS_MODE=fake (INV-013)');
    return null;
  }
  if (fakeRaw !== undefined)
    problems.push('VIDEO_FAKE_URL só vale com CONNECTORS_MODE=fake (INV-013)');
  const need = (name: string): string => {
    const value = base.get(name);
    if (value === undefined) {
      problems.push(
        `${name} é obrigatória com VIDEO_PROVIDER=${provider} (o provedor cobra ao aceitar o pedido)`,
      );
      return '';
    }
    if (value.length < 8) problems.push(`${name} parece incompleta (menos de 8 caracteres)`);
    return value;
  };
  if (provider === 'kling') {
    return {
      mode: 'real',
      provider: 'kling',
      accessKeyWrite: need('KLING_API_KEY_WRITE'),
      secretKeyWrite: need('KLING_API_SECRET_WRITE'),
    };
  }
  return { mode: 'real', provider: 'veo', apiKeyWrite: need('VEO_API_KEY_WRITE') };
}

const MIN_META_WRITE_TOKEN_LENGTH = 20;

/** O token de ESCRITA da Meta (`META_MCP_TOKEN_WRITE`, ADR-047 ponto 3): só o executor o lê. Sem ele e sem conta, o X2 fica desligado. */
function readMetaWrite(
  base: EnvironmentBase,
  mode: ConnectorsMode,
  problems: string[],
): MetaWriteConfig {
  const accountIds = readMetaAccountIds(base, problems);
  if (mode !== 'real' || base.isLocal || base.nodeEnv === 'test') {
    const fakeUrl = readFakeMetaUrl(base, mode, problems);
    return fakeUrl === undefined
      ? { mode: 'fake', accountIds }
      : { mode: 'fake', accountIds, fakeUrl };
  }
  readFakeMetaUrl(base, mode, problems); // recusa a variável em modo real
  const tokenWrite = base.get('META_MCP_TOKEN_WRITE');
  if (tokenWrite === undefined || accountIds.length === 0) return { mode: 'off' };
  if (tokenWrite.length < MIN_META_WRITE_TOKEN_LENGTH) {
    problems.push(
      `META_MCP_TOKEN_WRITE parece incompleto (menos de ${MIN_META_WRITE_TOKEN_LENGTH} caracteres)`,
    );
  }
  return { mode: 'real', accountIds, tokenWrite };
}

/** O armazenamento do vídeo (`R2_*`): só é lido quando há provedor. Com conectores falsos o endereço é do `fake-r2`, ou nenhum (memória). */
function readMediaWrite(
  base: EnvironmentBase,
  mode: ConnectorsMode,
  enabled: boolean,
  problems: string[],
): MediaWriteConfig | null {
  if (!enabled) return null;
  const endpointRaw = base.get('R2_ENDPOINT');
  const bucket = base.get('R2_BUCKET');
  const real = mode === 'real' && !base.isLocal && base.nodeEnv !== 'test';
  if (bucket !== undefined) {
    try {
      assertBucketName(bucket);
    } catch {
      problems.push(
        'R2_BUCKET não é um nome de bucket válido (minúsculas, dígitos, ponto e hífen)',
      );
    }
  }
  if (!real) {
    if (endpointRaw === undefined)
      return { mode: 'fake', ...(bucket === undefined ? {} : { bucket }) };
    try {
      return {
        mode: 'fake',
        endpoint: parseMediaEndpoint(endpointRaw, 'fake').origin,
        ...(bucket === undefined ? {} : { bucket }),
      };
    } catch {
      problems.push(
        'R2_ENDPOINT deve ser http://host:porta (o fake-r2), sem credencial, caminho ou parâmetros',
      );
      return { mode: 'fake' };
    }
  }
  let endpoint = '';
  if (endpointRaw === undefined) {
    problems.push('R2_ENDPOINT é obrigatória com CONNECTORS_MODE=real (o executor guarda o vídeo)');
  } else {
    try {
      endpoint = parseMediaEndpoint(endpointRaw, 'real').origin;
    } catch {
      problems.push(
        'R2_ENDPOINT deve ser https://<conta>.r2.cloudflarestorage.com, sem credencial, caminho ou parâmetros',
      );
    }
  }
  if (bucket === undefined) problems.push('R2_BUCKET é obrigatória com CONNECTORS_MODE=real');
  const need = (name: string): string => {
    const value = base.get(name);
    if (value === undefined) {
      problems.push(
        `${name} é obrigatória com CONNECTORS_MODE=real (o executor escreve no armazenamento)`,
      );
      return '';
    }
    if (value.length < 8) problems.push(`${name} parece incompleta (menos de 8 caracteres)`);
    return value;
  };
  return {
    mode: 'real',
    endpoint,
    bucket: bucket ?? '',
    accessKeyWrite: need('R2_ACCESS_KEY_WRITE'),
    secretKeyWrite: need('R2_SECRET_KEY_WRITE'),
  };
}

function readX5Settings(base: EnvironmentBase, problems: string[]): X5Settings {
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
    pollSeconds: integer('X5_POLL_SECONDS', DEFAULT_X5_SETTINGS.pollSeconds, 1, 300),
    maxWaitMinutes: integer('X5_MAX_WAIT_MINUTES', DEFAULT_X5_SETTINGS.maxWaitMinutes, 1, 240),
    maxVideoBytes: integer(
      'X5_MAX_VIDEO_BYTES',
      DEFAULT_X5_SETTINGS.maxVideoBytes,
      1_048_576,
      1_073_741_824,
    ),
    maxImageBytes: integer(
      'X5_MAX_IMAGE_BYTES',
      DEFAULT_X5_SETTINGS.maxImageBytes,
      65_536,
      104_857_600,
    ),
    sweepIntervalSeconds: integer(
      'X5_SWEEP_SECONDS',
      DEFAULT_X5_SETTINGS.sweepIntervalSeconds,
      5,
      3600,
    ),
    staleSeconds: integer('X5_STALE_SECONDS', DEFAULT_X5_SETTINGS.staleSeconds, 30, 3600),
    maxResumes: integer('X5_MAX_RESUMES', DEFAULT_X5_SETTINGS.maxResumes, 1, 10),
  };
}

function readShopifyWrite(
  base: EnvironmentBase,
  read: ShopifyReadConfig,
  problems: string[],
): ShopifyWriteConfig {
  if (read.mode === 'fake')
    return read.fakeUrl === undefined ? { mode: 'fake' } : { mode: 'fake', fakeUrl: read.fakeUrl };
  const tokenWrite = base.get('SHOPIFY_TOKEN_WRITE');
  if (tokenWrite === undefined) {
    problems.push(
      'SHOPIFY_TOKEN_WRITE é obrigatória com CONNECTORS_MODE=real (o executor escreve na loja)',
    );
  } else if (tokenWrite === read.tokenRead) {
    // Q-06: o token de um app carrega todos os escopos do app. Com um app só, o token de leitura do scheduler passaria a escrever.
    problems.push(
      'SHOPIFY_TOKEN_WRITE é igual a SHOPIFY_TOKEN_READ: a escrita pede um app da Shopify só dela (Q-06, INV-001)',
    );
  }
  return {
    mode: 'real',
    shopDomain: read.shopDomain,
    apiVersion: read.apiVersion,
    tokenWrite: tokenWrite ?? '',
  };
}

function readX3Settings(base: EnvironmentBase, problems: string[]): X3Settings {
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
    minGapMs: integer('X3_MIN_GAP_MS', DEFAULT_X3_SETTINGS.minGapMs, 0, 60_000),
    maxAttempts: integer('X3_MAX_ATTEMPTS', DEFAULT_X3_SETTINGS.maxAttempts, 1, 20),
    sweepIntervalSeconds: integer(
      'X3_SWEEP_SECONDS',
      DEFAULT_X3_SETTINGS.sweepIntervalSeconds,
      5,
      3600,
    ),
    staleSeconds: integer('X3_STALE_SECONDS', DEFAULT_X3_SETTINGS.staleSeconds, 30, 3600),
    retryBaseSeconds: integer(
      'X3_RETRY_BASE_SECONDS',
      DEFAULT_X3_SETTINGS.retryBaseSeconds,
      1,
      600,
    ),
    retryMaxSeconds: integer('X3_RETRY_MAX_SECONDS', DEFAULT_X3_SETTINGS.retryMaxSeconds, 10, 3600),
  };
}

function readExecutorSettings(base: EnvironmentBase, problems: string[]): ExecutorSettings {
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
      'EXECUTOR_SWEEP_SECONDS',
      DEFAULT_EXECUTOR_SETTINGS.sweepIntervalSeconds,
      5,
      3600,
    ),
    staleSeconds: integer(
      'EXECUTOR_STALE_SECONDS',
      DEFAULT_EXECUTOR_SETTINGS.staleSeconds,
      60,
      3600,
    ),
    maxResumes: integer('EXECUTOR_MAX_RESUMES', DEFAULT_EXECUTOR_SETTINGS.maxResumes, 1, 10),
  };
}

/**
 * Configuração do `alfred-executor` (ADR-036): o ÚNICO processo que recebe credencial de escrita (variáveis `*_WRITE`, INV-001).
 * Conecta como `executor_rw`, e não roda modelo de linguagem: a chave da Anthropic no ambiente derruba o boot.
 */
export function loadExecutorConfig(env: Env = process.env): ExecutorConfig {
  const problems: string[] = [];
  const base = readEnvironment(env, 'alfred-executor', problems, { allowWriteCredentials: true });
  if (base.get('ANTHROPIC_API_KEY') !== undefined) {
    problems.push(
      'chave da Anthropic no ambiente do alfred-executor (INV-001): o executor não roda modelo de linguagem',
    );
  }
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
    problems.push('CONNECTORS_MODE=record ainda não é suportado pelo alfred-executor');
  }
  const shopifyRead = readShopifyRead(base, connectorsMode, problems);
  const shopifyWrite = readShopifyWrite(base, shopifyRead, problems);
  const executor = readExecutorSettings(base, problems);
  const evolution = readEvolutionWrite(base, connectorsMode, problems);
  const operatorDigits = readOperatorWhatsapp(base, problems);
  const x3 = readX3Settings(base, problems);
  const videoList = readVideoProviderList(base, problems);
  const video = readVideoWrite(base, connectorsMode, problems);
  const dreamina = readDreamina(base, connectorsMode, videoList.dreamina, problems);
  const image = readImageWrite(base, connectorsMode, problems);
  const media = readMediaWrite(
    base,
    connectorsMode,
    video !== null || dreamina !== null || image !== null,
    problems,
  );
  const x5 = readX5Settings(base, problems);
  const meta = readMetaWrite(base, connectorsMode, problems);

  if (problems.length > 0) throw new ConfigError(problems);
  return Object.freeze({
    env: base.env,
    nodeEnv: base.nodeEnv,
    databaseUrl: databaseUrl as string,
    timeZones: Object.freeze(timeZones),
    connectorsMode,
    shopifyRead: Object.freeze(shopifyRead),
    shopifyWrite: Object.freeze(shopifyWrite),
    executor: Object.freeze(executor),
    evolution: Object.freeze(evolution),
    operatorDigits,
    x3: Object.freeze(x3),
    video: video === null ? null : Object.freeze(video),
    dreamina: dreamina === null ? null : Object.freeze(dreamina),
    image: image === null ? null : Object.freeze(image),
    media: media === null ? null : Object.freeze(media),
    x5: Object.freeze(x5),
    meta: Object.freeze(meta),
    logLevel: base.logLevel,
  });
}
