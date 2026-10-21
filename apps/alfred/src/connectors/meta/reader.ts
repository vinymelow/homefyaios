/**
 * O leitor da Meta (M6; ADR-047 ponto 3): as três ferramentas de LEITURA do servidor MCP, com o token SÓ de leitura. Mora no scheduler
 * (ingestão a cada 3 horas) e nos agentes (que leem por ferramentas do app, não por aqui). Nada neste arquivo escreve na plataforma.
 */
import type { AdAccount, AdEntity } from '@homefy/contracts/ads';
import type { LockGate } from './lock';
import type { McpClient } from './mcp';
import { parseAccounts, parseEntities, parseInsights } from './normalize';
import { META_TOOLS } from './tools';
import type { AdsReader, CallOptions, InsightRow, InsightsQuery } from './types';

export class MetaMcpReader implements AdsReader {
  readonly platform = 'meta' as const;
  readonly mode: 'real' | 'fake';
  readonly #client: McpClient;
  readonly #gate: LockGate;

  constructor(options: { client: McpClient; gate: LockGate; mode: 'real' | 'fake' }) {
    this.#client = options.client;
    this.#gate = options.gate;
    this.mode = options.mode;
  }

  async listAccounts(options: CallOptions = {}): Promise<AdAccount[]> {
    await this.#gate.ensure(options.signal);
    const { data } = await this.#client.callTool(META_TOOLS.listAccounts.name, {}, options.signal);
    return parseAccounts(data);
  }

  async listEntities(accountExternalId: string, options: CallOptions = {}): Promise<AdEntity[]> {
    await this.#gate.ensure(options.signal);
    const { data } = await this.#client.callTool(
      META_TOOLS.listEntities.name,
      { account_id: accountExternalId },
      options.signal,
    );
    return parseEntities(data, accountExternalId);
  }

  async getInsights(query: InsightsQuery, options: CallOptions = {}): Promise<InsightRow[]> {
    await this.#gate.ensure(options.signal);
    const { data } = await this.#client.callTool(
      META_TOOLS.getInsights.name,
      {
        account_id: query.accountExternalId,
        level: query.level,
        since: query.since,
        until: query.until,
      },
      options.signal,
    );
    return parseInsights(data, query.level);
  }
}
