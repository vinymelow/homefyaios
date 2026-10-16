/**
 * Configuração do `alfred-executor` (ADR-036): o ÚNICO processo que recebe credencial de escrita (variáveis `*_WRITE`, INV-001).
 * Vive aqui, dentro de `executors/`, porque nenhum código fora dele pode nem citar o nome de uma variável de escrita (o teste de
 * arquitetura `security/write-credentials.test.ts` confere). Os auxiliares genéricos (ambiente, banco, modo dos conectores, leitura
 * da Shopify) são os mesmos dos outros processos e vêm de `../config`.
 */
import { assertTimeZone, DEFAULT_OPERATOR_TZ, DEFAULT_STORE_TZ } from '@homefy/core';
import {
  ConfigError,
  databaseUrlOf,
  readConnectorsMode,
  readEnvironment,
  readOperatorWhatsapp,
  readShopifyRead,
  type AlfredEnv,
  type ConnectorsMode,
  type EnvironmentBase,
  type ShopifyReadConfig,
} from '../config';
import { parseFakeEvolutionUrl } from '../connectors/evolution/fake/remote';
import { parseEvolutionUrl } from '../connectors/evolution/transport';
import { EVOLUTION_INSTANCE_PATTERN } from '../connectors/evolution/version';
import type { EvolutionWriteConfig } from '../connectors/evolution/writer-access';
import type { ShopifyWriteConfig } from '../connectors/shopify/writer-access';
import type { LogLevel } from '../lib/log';

type Env = Readonly<Record<string, string | undefined>>;
type NodeEnv = 'development' | 'test' | 'production';

export type { EvolutionWriteConfig, ShopifyWriteConfig };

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
    logLevel: base.logLevel,
  });
}
