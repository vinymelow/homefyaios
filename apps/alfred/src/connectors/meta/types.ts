/**
 * A porta `AdsPlatform` (M6; ADR-047 ponto 3): a leitura e a escrita são interfaces SEPARADAS, porque vivem em processos separados. A
 * leitura (`AdsReader`) roda no scheduler com token SÓ de leitura; a escrita (`AdsWriter`) só existe no `alfred-executor` (INV-001).
 * Nenhuma das duas recebe texto de modelo: os argumentos são montados por código a partir de uma proposta já validada.
 *
 * Tudo o que sai daqui é inteiro: dinheiro em centavos da MOEDA DA CONTA (a conversão é decisão do dono, ADR-047 ponto 5), frequência
 * em milésimos, o dia como `AAAA-MM-DD` no fuso da conta.
 */
import type { AdAccount, AdEntity, AdLevel } from '@homefy/contracts/ads';

export interface CallOptions {
  signal?: AbortSignal;
}

/** Uma linha de insights da plataforma, já saneada: um dia de uma entidade. */
export interface InsightRow {
  level: AdLevel;
  externalId: string;
  /** O dia no fuso da conta, `AAAA-MM-DD`. */
  date: string;
  spendCents: number;
  impressions: number;
  clicks: number;
  addToCarts: number;
  checkouts: number;
  purchases: number;
  revenueCents: number;
  frequencyMilli: number;
}

export interface InsightsQuery {
  accountExternalId: string;
  level: AdLevel;
  /** `AAAA-MM-DD`, incluído. */
  since: string;
  until: string;
}

export interface AdsReader {
  readonly platform: 'meta';
  readonly mode: 'real' | 'fake';
  listAccounts(options?: CallOptions): Promise<AdAccount[]>;
  listEntities(accountExternalId: string, options?: CallOptions): Promise<AdEntity[]>;
  getInsights(query: InsightsQuery, options?: CallOptions): Promise<InsightRow[]>;
}

/** O resultado de uma escrita: o id na plataforma e se foi ESTA chamada que criou (`false` = a mesma `clientRef` já tinha criado). */
export interface WriteResult {
  externalId: string;
  created: boolean;
}

export interface CreateCampaignInput {
  accountExternalId: string;
  /** A chave de idempotência (INV-003): a mesma `clientRef` nunca cria duas vezes. */
  clientRef: string;
  name: string;
  objective: 'OUTCOME_SALES';
  budgetMode: 'ABO' | 'CBO' | 'ADVANTAGE_PLUS';
}

export interface CreateAdSetInput {
  accountExternalId: string;
  clientRef: string;
  campaignExternalId: string;
  name: string;
  dailyBudgetCents: number;
  /** Instantes UTC (ISO); o conector não ativa nada, só marca o intervalo planejado. */
  start: string;
  end: string;
}

export interface CreateAdInput {
  accountExternalId: string;
  clientRef: string;
  adSetExternalId: string;
  name: string;
  /** O criativo aprovado (`creatives.id`); o vídeo vem do armazenamento, não de URL de modelo. */
  creativeRef: string;
  aiLabel: boolean;
}

/** Nenhum método de criação aceita estado: o que se cria nasce PAUSADO (INV-006). Ativar é `setStatus`, outra ação, com política própria. */
export interface AdsWriter {
  readonly platform: 'meta';
  readonly mode: 'real' | 'fake';
  createCampaign(input: CreateCampaignInput, options?: CallOptions): Promise<WriteResult>;
  createAdSet(input: CreateAdSetInput, options?: CallOptions): Promise<WriteResult>;
  createAd(input: CreateAdInput, options?: CallOptions): Promise<WriteResult>;
  setStatus(
    input: {
      accountExternalId: string;
      clientRef: string;
      externalId: string;
      status: 'ACTIVE' | 'PAUSED';
    },
    options?: CallOptions,
  ): Promise<WriteResult>;
  setDailyBudget(
    input: {
      accountExternalId: string;
      clientRef: string;
      externalId: string;
      dailyBudgetCents: number;
    },
    options?: CallOptions,
  ): Promise<WriteResult>;
}
