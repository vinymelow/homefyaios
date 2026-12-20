/** `SHOPIFY_DRAFT_VENDOR` (ADR-059): texto curto de uma linha; vazio ou ausente = `null`. */
function draftVendor(raw: string | undefined, problems: string[]): string | null {
  const value = (raw ?? '').trim();
  if (value === '') return null;
  if (value.length > 255 || /[\r\n]/.test(value)) {
    problems.push('SHOPIFY_DRAFT_VENDOR deve ser um texto de uma linha com até 255 caracteres');
    return null;
  }
  return value;
}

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
  normalizeR2Endpoint,
  readConnectorsMode,
  readEnvironment,
  readFakeMetaUrl,
  readMetaAccountIds,
  readOperatorWhatsapp,
  readShopifyApp,
  readShopifyRead,
  readWiring,
  type AlfredEnv,
  type ConnectorsMode,
  type EnvironmentBase,
  type ShopifyReadConfig,
  type Wiring,
} from '../config';
import { missingSlots, type IntegrationReport } from '../system/integrations';
import { parseFakeEvolutionUrl } from '../connectors/evolution/fake/remote';
import type { MetaWriteConfig } from '../connectors/meta/writer-access';
import type { MetaSocialWriteConfig } from '../connectors/meta-social/writer-access';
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
  /**
   * O fornecedor (`vendor`) gravado no rascunho de um produto criado pelo X1 (ADR-059). `null` = não enviar: a Shopify usa o nome
   * da loja.
   */
  draftVendor: string | null;
}

export const DEFAULT_EXECUTOR_SETTINGS: ExecutorSettings = Object.freeze({
  sweepIntervalSeconds: 30,
  staleSeconds: 300,
  maxResumes: 3,
  draftVendor: null,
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
  /** O token de LEITURA: a releitura que confere cada escrita é independente do token que escreveu. `off`: loja não conectada (ADR-053). */
  shopifyRead: ShopifyReadConfig;
  /** `null`: a loja não está conectada (falta o domínio, a leitura ou a escrita em Conexões): o X1 fica desligado (ADR-053, INV-011). */
  shopifyWrite: ShopifyWriteConfig | null;
  executor: ExecutorSettings;
  /**
   * O WhatsApp do X3 (M4; ADR-039): a Evolution de escrita e o ÚNICO destinatário (`OPERATOR_WHATSAPP`, só dígitos). `null`: não conectado
   * (ADR-053): o X3 fica desligado e as mensagens esperam na caixa de saída (INV-011).
   */
  evolution: EvolutionWriteConfig | null;
  operatorDigits: string | null;
  /**
   * Para registrar o webhook da Evolution na instância (ADR-053 ponto 5): o endereço público da Alfred e o segredo do cabeçalho (de instalação).
   * `null` sem os dois: o dono registra pela Evolution.
   */
  evolutionWebhook: { url: string; secret: string } | null;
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
  /** A chave do Klaviyo: "testar conexão" e o escritor de RASCUNHOS (T-730; ADR-071). Contém segredo: nunca registrar. */
  klaviyoKey: string | null;
  /** O comentário → direct (M15; ADR-073 ponto 7): o token da Página e os ids. `off` sem eles: nenhum direct sai (INV-011). */
  metaSocial: MetaSocialWriteConfig;
  /** O que ligou e o que ficou desligado por falta de credencial (ADR-053): a tela Saúde mostra. */
  integrations: readonly IntegrationReport[];
  logLevel: LogLevel;
}

/**
 * `EVOLUTION_FAKE_URL`: onde está a Evolution falsa de rede (ADR-039). Só vale com `CONNECTORS_MODE=fake` (INV-013): num ambiente
 * com conectores reais a variável é um erro de montagem, e o processo não sobe em vez de falar com a falsa por engano. Com conectores reais o
 * endereço, a instância, a chave e o número do dono vêm de Conexões (ADR-053): sem eles o X3 fica desligado (`null`) e o processo sobe.
 */
function readEvolutionWrite(
  base: EnvironmentBase,
  mode: ConnectorsMode,
  wiring: Wiring,
  operator: { digits: string | null; problem: string | null },
  problems: string[],
): EvolutionWriteConfig | null {
  const fakeRaw = base.get('EVOLUTION_FAKE_URL');
  const required = [
    'EVOLUTION_URL',
    'EVOLUTION_INSTANCE',
    'EVOLUTION_API_KEY_WRITE',
    'OPERATOR_WHATSAPP',
  ];
  const off = (detail?: string): null => {
    wiring.integrations.off('whatsapp', {
      missing: missingSlots(base.get, required),
      ...(detail === undefined ? {} : { detail }),
    });
    return null;
  };
  if (!wiring.real) {
    let fake: EvolutionWriteConfig = { mode: 'fake' };
    if (fakeRaw !== undefined) {
      if (mode !== 'fake') {
        problems.push('EVOLUTION_FAKE_URL só vale com CONNECTORS_MODE=fake (INV-013)');
      } else {
        try {
          fake = { mode: 'fake', fakeUrl: parseFakeEvolutionUrl(fakeRaw).origin };
        } catch {
          problems.push(
            'EVOLUTION_FAKE_URL deve ser http://host:porta, sem credencial, caminho ou parâmetros',
          );
        }
      }
    }
    if (wiring.gated && missingSlots(base.get, required).length > 0) return off();
    if (operator.digits === null) return off(operator.problem ?? undefined);
    wiring.integrations.on('whatsapp', { simulated: true });
    return fake;
  }
  if (fakeRaw !== undefined)
    problems.push('EVOLUTION_FAKE_URL só vale com CONNECTORS_MODE=fake (INV-013)');
  if (missingSlots(base.get, required).length > 0) return off();
  if (operator.digits === null) return off(operator.problem ?? undefined);
  const url = parseEvolutionUrl(base.get('EVOLUTION_URL') as string);
  if (url === null) {
    return off('O endereço da Evolution deve ser https://host, sem caminho nem parâmetros.');
  }
  const instance = base.get('EVOLUTION_INSTANCE') as string;
  if (!EVOLUTION_INSTANCE_PATTERN.test(instance)) {
    return off('O nome da instância tem caracteres que a Evolution não aceita.');
  }
  const apiKeyWrite = base.get('EVOLUTION_API_KEY_WRITE') as string;
  if (apiKeyWrite.length < 16) return off('A chave da Evolution parece incompleta.');
  wiring.integrations.on('whatsapp', { simulated: false });
  return { mode: 'real', url, instance, apiKeyWrite };
}

/** O endereço público e o segredo do webhook da Evolution, para o executor registrar o webhook na instância (ADR-053 ponto 5). */
function readEvolutionWebhook(
  base: EnvironmentBase,
  problems: string[],
): { url: string; secret: string } | null {
  const publicUrl = base.get('ALFRED_PUBLIC_URL');
  const secret = base.get('EVOLUTION_WEBHOOK_SECRET');
  if (publicUrl === undefined || secret === undefined) return null;
  let origin: string;
  try {
    const url = new URL(publicUrl);
    if (url.username || url.password) throw new Error();
    origin = url.origin;
  } catch {
    problems.push('ALFRED_PUBLIC_URL deve ser a origem pública da Alfred (https://…)');
    return null;
  }
  if (secret.length < 16) {
    problems.push('EVOLUTION_WEBHOOK_SECRET deve ter ao menos 16 caracteres');
    return null;
  }
  return { url: `${origin}/webhooks/evolution`, secret };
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
  if (provider === 'fake' && mode === 'fake') {
    return { mode: 'fake', provider: 'fake' };
  }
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
  wiring?: Wiring,
): { primary: PrimaryVideoProvider | undefined; dreamina: boolean } {
  const raw = base.get('VIDEO_PROVIDER');
  if (raw === undefined) {
    // ADR-053: com as credenciais vindo de Conexões, o provedor é o que o dono conectou (a Kling primeiro, o padrão de `creatives.yaml`). A
    // Dreamina entra quando a CLI está no executor (a imagem de produção a traz; o login é pela tela).
    if (wiring?.gated !== true) return { primary: undefined, dreamina: false };
    const primary =
      base.get('KLING_API_KEY_WRITE') !== undefined
        ? 'kling'
        : base.get('VEO_API_KEY_WRITE') !== undefined
          ? 'veo'
          : undefined;
    return { primary, dreamina: wiring.real || base.get('DREAMINA_CLI') !== undefined };
  }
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
  wiring: Wiring,
  problems: string[],
): VideoWriteConfig | null {
  const provider = readVideoProviderList(base, [], wiring).primary;
  if (provider === undefined) {
    wiring.integrations.off('video', {
      ...(wiring.gated
        ? {
            missing: ['kling.api_key'],
            detail: 'Conecte a Kling (ou o Veo) em Conexões para gerar vídeo por API.',
          }
        : { detail: 'Sem provedor configurado (VIDEO_PROVIDER).' }),
    });
  }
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
      wiring.integrations.on('video', { simulated: true, detail: 'fake' });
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
    wiring.integrations.on('video', { simulated: true, detail: provider });
    return { mode: 'fake', provider, fakeUrl: url.origin };
  }

  if (provider === 'fake') {
    problems.push('VIDEO_PROVIDER=fake só vale com CONNECTORS_MODE=fake (INV-013)');
    return null;
  }
  if (fakeRaw !== undefined)
    problems.push('VIDEO_FAKE_URL só vale com CONNECTORS_MODE=fake (INV-013)');
  // As chaves vêm de Conexões (ADR-053): faltou alguma, o vídeo por API fica desligado e o processo sobe (o provedor cobra ao aceitar o pedido).
  // A Kling nova (plataforma de 2026) dá UMA chave (`kling.api_key`); a conta antiga dá o par e assina um JWT. A chave secreta é opcional: com
  // ela o adaptador assina o JWT, sem ela manda a chave como Bearer (G-216).
  const names = provider === 'kling' ? ['KLING_API_KEY_WRITE'] : ['VEO_API_KEY_WRITE'];
  const missing = missingSlots(base.get, names);
  const klingSecret = provider === 'kling' ? base.get('KLING_API_SECRET_WRITE') : undefined;
  if (klingSecret !== undefined) names.push('KLING_API_SECRET_WRITE');
  if (missing.length > 0) {
    wiring.integrations.off('video', { missing });
    return null;
  }
  if (names.some((name) => (base.get(name) as string).length < 8)) {
    wiring.integrations.off('video', {
      detail: `A chave da ${provider === 'kling' ? 'Kling' : 'Veo'} parece incompleta.`,
    });
    return null;
  }
  wiring.integrations.on('video', { simulated: false, detail: provider });
  if (provider === 'kling') {
    return {
      mode: 'real',
      provider: 'kling',
      accessKeyWrite: base.get('KLING_API_KEY_WRITE') as string,
      ...(klingSecret === undefined ? {} : { secretKeyWrite: klingSecret }),
    };
  }
  return { mode: 'real', provider: 'veo', apiKeyWrite: base.get('VEO_API_KEY_WRITE') as string };
}

const MIN_META_WRITE_TOKEN_LENGTH = 20;

/** O token de ESCRITA da Meta (`META_MCP_TOKEN_WRITE`, ADR-047 ponto 3): só o executor o lê. Sem ele e sem conta, o X2 fica desligado. */
function readMetaWrite(
  base: EnvironmentBase,
  mode: ConnectorsMode,
  wiring: Wiring,
  problems: string[],
): MetaWriteConfig {
  const accountIds = readMetaAccountIds(base, problems);
  const missing = missingSlots(base.get, ['META_MCP_TOKEN_WRITE', 'META_AD_ACCOUNT_ID']);
  if (mode !== 'real' || base.isLocal || base.nodeEnv === 'test') {
    const fakeUrl = readFakeMetaUrl(base, mode, problems);
    if (wiring.gated && missing.length > 0) {
      wiring.integrations.off('meta', { missing });
      return { mode: 'off' };
    }
    wiring.integrations.on('meta', { simulated: true });
    return fakeUrl === undefined
      ? { mode: 'fake', accountIds }
      : { mode: 'fake', accountIds, fakeUrl };
  }
  readFakeMetaUrl(base, mode, problems); // recusa a variável em modo real
  const tokenWrite = base.get('META_MCP_TOKEN_WRITE');
  if (tokenWrite === undefined || accountIds.length === 0) {
    wiring.integrations.off('meta', { missing });
    return { mode: 'off' };
  }
  if (tokenWrite.length < MIN_META_WRITE_TOKEN_LENGTH) {
    wiring.integrations.off('meta', { detail: 'O token de escrita da Meta parece incompleto.' });
    return { mode: 'off' };
  }
  wiring.integrations.on('meta', { simulated: false });
  return { mode: 'real', accountIds, tokenWrite };
}

const META_SOCIAL_ID = /^[0-9]{5,32}$/;
const MIN_META_PAGE_TOKEN_LENGTH = 32;

/**
 * O token da PÁGINA (`META_PAGE_TOKEN_WRITE`) e os ids da Página e da conta do Instagram (M15; ADR-073 ponto 7): só o executor os lê. Com
 * conectores falsos vale a Meta falsa em memória (com `CONNECTIONS_REQUIRED=1`, só se os três estiverem em Conexões); com reais, faltou algo
 * ou o formato não bate, fica `off` e nenhum direct sai, mas o processo sobe (ADR-053).
 */
function readMetaSocialWrite(
  base: EnvironmentBase,
  mode: ConnectorsMode,
  wiring: Wiring,
): MetaSocialWriteConfig {
  const missing = missingSlots(base.get, [
    'META_PAGE_TOKEN_WRITE',
    'META_PAGE_ID',
    'META_IG_USER_ID',
  ]);
  if (mode !== 'real' || base.isLocal || base.nodeEnv === 'test') {
    if (wiring.gated && missing.length > 0) {
      wiring.integrations.off('meta_social', { missing });
      return { mode: 'off' };
    }
    wiring.integrations.on('meta_social', { simulated: true });
    return { mode: 'fake' };
  }
  const pageToken = base.get('META_PAGE_TOKEN_WRITE');
  const pageId = base.get('META_PAGE_ID');
  const igUserId = base.get('META_IG_USER_ID');
  if (pageToken === undefined || pageId === undefined || igUserId === undefined) {
    wiring.integrations.off('meta_social', { missing });
    return { mode: 'off' };
  }
  if (pageToken.length < MIN_META_PAGE_TOKEN_LENGTH) {
    wiring.integrations.off('meta_social', { detail: 'O token da Página parece incompleto.' });
    return { mode: 'off' };
  }
  if (!META_SOCIAL_ID.test(pageId) || !META_SOCIAL_ID.test(igUserId)) {
    wiring.integrations.off('meta_social', {
      detail: 'Os IDs da Página e da conta do Instagram são só números.',
    });
    return { mode: 'off' };
  }
  wiring.integrations.on('meta_social', {
    simulated: false,
    detail: 'Responde no direct quem comenta a palavra, com o link do produto do post.',
  });
  return { mode: 'real', pageToken, pageId, igUserId };
}

/**
 * O armazenamento do vídeo e da imagem (`R2_*`): só é lido quando há provedor. Com conectores falsos o endereço é do `fake-r2` (`R2_FAKE_URL`,
 * ou `R2_ENDPOINT` fora do modo `CONNECTIONS_REQUIRED`), ou nenhum (memória). Com conectores reais tudo vem de Conexões (ADR-053): faltou algo,
 * o armazenamento fica desligado (`null`) e, sem ele, o X5 não gera nada (não paga um vídeo que não teria onde guardar).
 */
function readMediaWrite(
  base: EnvironmentBase,
  wiring: Wiring,
  enabled: boolean,
  problems: string[],
): MediaWriteConfig | null {
  const required = ['R2_ENDPOINT', 'R2_BUCKET', 'R2_ACCESS_KEY_WRITE', 'R2_SECRET_KEY_WRITE'];
  const off = (detail?: string): null => {
    wiring.integrations.off('storage', {
      missing: missingSlots(base.get, required),
      ...(detail === undefined ? {} : { detail }),
    });
    return null;
  };
  if (!enabled) {
    wiring.integrations.off('storage', {
      detail: 'Sem provedor de vídeo ou imagem: nada a guardar.',
    });
    return null;
  }
  const endpointRaw = base.get('R2_ENDPOINT');
  const bucket = base.get('R2_BUCKET');
  if (!wiring.real) {
    if (wiring.gated && missingSlots(base.get, required).length > 0) return off();
    if (bucket !== undefined && !wiring.gated) {
      try {
        assertBucketName(bucket);
      } catch {
        problems.push(
          'R2_BUCKET não é um nome de bucket válido (minúsculas, dígitos, ponto e hífen)',
        );
      }
    }
    const fakeRaw = base.get('R2_FAKE_URL') ?? (wiring.gated ? undefined : endpointRaw);
    const keepBucket = bucket === undefined || wiring.gated ? {} : { bucket };
    wiring.integrations.on('storage', { simulated: true });
    if (fakeRaw === undefined) return { mode: 'fake', ...keepBucket };
    try {
      return { mode: 'fake', endpoint: parseMediaEndpoint(fakeRaw, 'fake').origin, ...keepBucket };
    } catch {
      problems.push(
        'R2_ENDPOINT deve ser http://host:porta (o fake-r2), sem credencial, caminho ou parâmetros',
      );
      return { mode: 'fake' };
    }
  }
  if (missingSlots(base.get, required).length > 0) return off();
  let endpoint: string;
  try {
    endpoint = parseMediaEndpoint(normalizeR2Endpoint(endpointRaw as string), 'real').origin;
  } catch {
    return off('A conta do R2 não está no formato (o ID de 32 caracteres ou o endereço S3).');
  }
  try {
    assertBucketName(bucket as string);
  } catch {
    return off('O nome do bucket do R2 não é válido.');
  }
  const accessKeyWrite = base.get('R2_ACCESS_KEY_WRITE') as string;
  const secretKeyWrite = base.get('R2_SECRET_KEY_WRITE') as string;
  if (accessKeyWrite.length < 8 || secretKeyWrite.length < 8) {
    return off('As chaves de escrita do R2 parecem incompletas.');
  }
  wiring.integrations.on('storage', { simulated: false });
  return { mode: 'real', endpoint, bucket: bucket as string, accessKeyWrite, secretKeyWrite };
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

/**
 * O token de ESCRITA da loja. Sem a leitura (o X1 relê cada escrita com o outro token), sem o token de escrita ou com os dois iguais (Q-06: um app
 * só daria escrita ao agendador), a loja fica desligada no executor (ADR-053): o X1 não escreve e a proposta liberada espera (INV-011).
 */
function readShopifyWrite(
  base: EnvironmentBase,
  read: ShopifyReadConfig,
  wiring: Wiring,
): ShopifyWriteConfig | null {
  // ADR-058: o app de ESCRITA também se conecta por Client ID + Client secret OU pelo token fixo (com os dois, vale o par).
  const app = readShopifyApp(base.get, {
    clientId: 'SHOPIFY_WRITE_CLIENT_ID',
    clientSecret: 'SHOPIFY_CLIENT_SECRET_WRITE',
    token: 'SHOPIFY_TOKEN_WRITE',
  });
  const writeMissing =
    'Falta o app de escrita: cole o Client ID + Client secret (app novo) ou o token fixo (app antigo).';
  if (read.mode === 'off') {
    wiring.integrations.off('shopify', {
      missing: [...read.missing, ...app.missing],
      ...(read.missing.length > 0 ? {} : { detail: writeMissing }),
    });
    return null;
  }
  if (app.auth === null) {
    if (read.mode === 'fake' && !wiring.gated) {
      return read.fakeUrl === undefined
        ? { mode: 'fake' }
        : { mode: 'fake', fakeUrl: read.fakeUrl };
    }
    wiring.integrations.off('shopify', { missing: app.missing, detail: writeMissing });
    return null;
  }
  if (read.mode === 'fake') {
    if (read.fakeUrl === undefined) return { mode: 'fake' };
    if (wiring.gated && read.grant !== undefined && app.auth.kind === 'client_credentials') {
      const same = sameShopifyApp(read.grant, app.auth);
      if (same !== null) {
        wiring.integrations.off('shopify', { detail: same });
        return null;
      }
    }
    return wiring.gated && app.auth.kind === 'client_credentials'
      ? { mode: 'fake', fakeUrl: read.fakeUrl, grant: app.auth }
      : { mode: 'fake', fakeUrl: read.fakeUrl };
  }
  // Q-06 (INV-001): o token de um app carrega todos os escopos do app. Com um app só, a leitura do agendador passaria a escrever.
  const sameApp = sameShopifyApp(read.auth, app.auth);
  if (sameApp !== null) {
    wiring.integrations.off('shopify', { detail: sameApp });
    return null;
  }
  if (app.detail !== null)
    wiring.integrations.on('shopify', { simulated: false, detail: app.detail });
  return {
    mode: 'real',
    shopDomain: read.shopDomain,
    apiVersion: read.apiVersion,
    auth: app.auth,
  };
}

type ShopifyAppAuth = Extract<ShopifyWriteConfig, { mode: 'real' }>['auth'];

/** A frase para o dono quando a leitura e a escrita vêm do MESMO app (Q-06; ADR-058); `null` quando são apps diferentes. */
function sameShopifyApp(read: ShopifyAppAuth, write: ShopifyAppAuth): string | null {
  if (read.kind === 'static' && write.kind === 'static') {
    return read.token === write.token
      ? 'O token de escrita é igual ao de leitura: a escrita pede um app da Shopify só dela (Q-06, INV-001).'
      : null;
  }
  if (read.kind === 'client_credentials' && write.kind === 'client_credentials') {
    return read.clientId === write.clientId || read.clientSecret === write.clientSecret
      ? 'O app de escrita é o mesmo do de leitura (mesmo Client ID): a escrita pede um app da Shopify só dela (Q-06, INV-001).'
      : null;
  }
  return null; // modos diferentes: não dá para comparar aqui; os escopos de cada token são conferidos na loja (leitor e escritor)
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
    draftVendor: draftVendor(base.get('SHOPIFY_DRAFT_VENDOR'), problems),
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
  const wiring = readWiring(base, connectorsMode, problems);
  const shopifyRead = readShopifyRead(base, connectorsMode, problems, wiring);
  const shopifyWrite = readShopifyWrite(base, shopifyRead, wiring);
  const executor = readExecutorSettings(base, problems);
  const operator = readOperatorWhatsapp(base, problems, wiring.gated);
  const evolution = readEvolutionWrite(base, connectorsMode, wiring, operator, problems);
  const operatorDigits = evolution === null ? null : operator.digits;
  const evolutionWebhook = readEvolutionWebhook(base, problems);
  const x3 = readX3Settings(base, problems);
  const videoList = readVideoProviderList(base, problems, wiring);
  const video = readVideoWrite(base, connectorsMode, wiring, problems);
  const dreamina = readDreamina(base, connectorsMode, videoList.dreamina, problems);
  if (dreamina === null)
    wiring.integrations.off('dreamina', { detail: 'Desligada (fora de VIDEO_PROVIDER).' });
  else wiring.integrations.on('dreamina', { simulated: dreamina.mode === 'fake' });
  const image = readImageWrite(base, connectorsMode, problems);
  if (image === null)
    wiring.integrations.off('images', {
      detail: 'Sem provedor de imagem (o real depende da licença, P-09).',
    });
  else wiring.integrations.on('images', { simulated: true });
  // Com as credenciais vindo de Conexões (ADR-053) o armazenamento é sempre lido: a tela mostra se ele está conectado antes de haver provedor.
  const media = readMediaWrite(
    base,
    wiring,
    wiring.gated || video !== null || dreamina !== null || image !== null,
    problems,
  );
  const x5 = readX5Settings(base, problems);
  const meta = readMetaWrite(base, connectorsMode, wiring, problems);
  const metaSocial = readMetaSocialWrite(base, connectorsMode, wiring);
  // O Klaviyo (T-730; ADR-071): a chave testa a conexão e cria os rascunhos que o dono aprova (template e campanha em RASCUNHO; nunca envia).
  if (base.get('KLAVIYO_API_KEY_WRITE') === undefined)
    wiring.integrations.off('klaviyo', { missing: ['klaviyo.api_key'] });
  else
    wiring.integrations.on('klaviyo', {
      simulated: !wiring.real,
      detail:
        'Cria templates e campanhas só em rascunho, depois que você aprova. Enviar é com você.',
    });
  // Sem armazenamento, nenhum vídeo nem imagem é gerado: o provedor cobraria sem ter onde guardar (INV-011).
  if (media === null && (video !== null || dreamina !== null)) {
    for (const id of ['video', 'dreamina'] as const) {
      const current = wiring.integrations.get(id);
      if (current?.state === 'on') {
        wiring.integrations.off(id, {
          missing: missingSlots(base.get, [
            'R2_ENDPOINT',
            'R2_BUCKET',
            'R2_ACCESS_KEY_WRITE',
            'R2_SECRET_KEY_WRITE',
          ]),
          detail: 'Sem armazenamento (R2), nenhum vídeo é gerado.',
        });
      }
    }
  }

  if (problems.length > 0) throw new ConfigError(problems);
  return Object.freeze({
    env: base.env,
    nodeEnv: base.nodeEnv,
    databaseUrl: databaseUrl as string,
    timeZones: Object.freeze(timeZones),
    connectorsMode,
    shopifyRead: Object.freeze(shopifyRead),
    shopifyWrite: shopifyWrite === null ? null : Object.freeze(shopifyWrite),
    executor: Object.freeze(executor),
    evolution: evolution === null ? null : Object.freeze(evolution),
    operatorDigits,
    evolutionWebhook: evolutionWebhook === null ? null : Object.freeze(evolutionWebhook),
    x3: Object.freeze(x3),
    video: video === null ? null : Object.freeze(video),
    dreamina: dreamina === null ? null : Object.freeze(dreamina),
    image: image === null ? null : Object.freeze(image),
    media: media === null ? null : Object.freeze(media),
    x5: Object.freeze(x5),
    meta: Object.freeze(meta),
    klaviyoKey: base.get('KLAVIYO_API_KEY_WRITE') ?? null,
    metaSocial: Object.freeze(metaSocial),
    integrations: Object.freeze(wiring.integrations.list()),
    logLevel: base.logLevel,
  });
}
