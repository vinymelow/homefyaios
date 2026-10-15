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
  readShopifyRead,
  type AlfredEnv,
  type ConnectorsMode,
  type EnvironmentBase,
  type ShopifyReadConfig,
} from '../config';
import type { ShopifyWriteConfig } from '../connectors/shopify/writer-access';
import type { LogLevel } from '../lib/log';

type Env = Readonly<Record<string, string | undefined>>;
type NodeEnv = 'development' | 'test' | 'production';

export type { ShopifyWriteConfig };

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
  logLevel: LogLevel;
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
    logLevel: base.logLevel,
  });
}
