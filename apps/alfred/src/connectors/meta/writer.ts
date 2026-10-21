/**
 * O escritor da Meta (M6; ADR-047 pontos 2 e 3; INV-001, INV-003, INV-006). Só existe no processo `alfred-executor`: a regra de lint barra
 * qualquer outro import. Cada método chama UMA ferramenta de escrita por nome, com argumentos montados por código.
 *
 *  - Nenhum método de criação aceita estado: o argumento `status` é sempre `PAUSED`. Se a plataforma devolve o que acabou de criar
 *    como outra coisa, o escritor lança `not_paused` (e o X2 pausa na hora): nada nasce ativo (INV-006).
 *  - Toda escrita leva `client_ref` (idempotência, INV-003): repetir a mesma `clientRef` não cria duas vezes.
 *  - Antes da primeira escrita o `LockGate` confere o `tools.lock.json`; ferramenta mudada desliga as escritas (INV-007).
 */
import { MetaError } from './errors';
import type { LockGate } from './lock';
import type { McpClient } from './mcp';
import { centsToDecimal } from './money';
import { WriteOut } from './normalize';
import { META_TOOLS, type ToolSpec } from './tools';
import type {
  AdsWriter,
  CallOptions,
  CreateAdInput,
  CreateAdSetInput,
  CreateCampaignInput,
  WriteResult,
} from './types';

export class MetaMcpWriter implements AdsWriter {
  readonly platform = 'meta' as const;
  readonly mode: 'real' | 'fake';
  readonly #client: McpClient;
  readonly #gate: LockGate;

  constructor(options: { client: McpClient; gate: LockGate; mode: 'real' | 'fake' }) {
    this.#client = options.client;
    this.#gate = options.gate;
    this.mode = options.mode;
  }

  createCampaign(input: CreateCampaignInput, options: CallOptions = {}): Promise<WriteResult> {
    return this.#create(
      META_TOOLS.createCampaign,
      {
        account_id: input.accountExternalId,
        client_ref: input.clientRef,
        name: input.name,
        objective: input.objective,
        budget_mode: input.budgetMode,
        status: 'PAUSED',
      },
      options,
    );
  }

  createAdSet(input: CreateAdSetInput, options: CallOptions = {}): Promise<WriteResult> {
    return this.#create(
      META_TOOLS.createAdSet,
      {
        account_id: input.accountExternalId,
        client_ref: input.clientRef,
        campaign_id: input.campaignExternalId,
        name: input.name,
        daily_budget: centsToDecimal(input.dailyBudgetCents),
        start_time: input.start,
        end_time: input.end,
        status: 'PAUSED',
      },
      options,
    );
  }

  createAd(input: CreateAdInput, options: CallOptions = {}): Promise<WriteResult> {
    return this.#create(
      META_TOOLS.createAd,
      {
        account_id: input.accountExternalId,
        client_ref: input.clientRef,
        ad_set_id: input.adSetExternalId,
        name: input.name,
        creative_ref: input.creativeRef,
        ai_label: input.aiLabel,
        status: 'PAUSED',
      },
      options,
    );
  }

  async setStatus(
    input: {
      accountExternalId: string;
      clientRef: string;
      externalId: string;
      status: 'ACTIVE' | 'PAUSED';
    },
    options: CallOptions = {},
  ): Promise<WriteResult> {
    const out = await this.#call(
      META_TOOLS.setStatus,
      {
        account_id: input.accountExternalId,
        client_ref: input.clientRef,
        entity_id: input.externalId,
        status: input.status,
      },
      options,
    );
    if (out.status !== undefined && out.status !== input.status) {
      throw new MetaError('rejected', 'a Meta não deixou o estado como pedido');
    }
    return { externalId: out.id, created: out.created };
  }

  async setDailyBudget(
    input: {
      accountExternalId: string;
      clientRef: string;
      externalId: string;
      dailyBudgetCents: number;
    },
    options: CallOptions = {},
  ): Promise<WriteResult> {
    const out = await this.#call(
      META_TOOLS.setDailyBudget,
      {
        account_id: input.accountExternalId,
        client_ref: input.clientRef,
        entity_id: input.externalId,
        daily_budget: centsToDecimal(input.dailyBudgetCents),
      },
      options,
    );
    return { externalId: out.id, created: out.created };
  }

  async #create(
    tool: ToolSpec,
    args: Record<string, unknown>,
    options: CallOptions,
  ): Promise<WriteResult> {
    const out = await this.#call(tool, args, options);
    // INV-006: a plataforma tem de devolver o que acabou de criar como pausado; qualquer outra coisa é erro, e quem chama pausa.
    if (out.status !== 'PAUSED') {
      throw new MetaError(
        'not_paused',
        'a Meta devolveu o que acabou de criar fora do estado pausado',
        {
          details: { externalId: out.id },
        },
      );
    }
    return { externalId: out.id, created: out.created };
  }

  async #call(tool: ToolSpec, args: Record<string, unknown>, options: CallOptions) {
    await this.#gate.ensure(options.signal);
    const { data } = await this.#client.callTool(tool.name, args, options.signal);
    const parsed = WriteOut.safeParse(data);
    if (!parsed.success)
      throw new MetaError('bad_response', 'a resposta da escrita foge do contrato');
    return parsed.data;
  }
}
