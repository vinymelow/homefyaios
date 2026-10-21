/**
 * As ferramentas do servidor MCP da Meta que o Alfred usa, e o que se espera de cada uma (M6; ADR-047 ponto 3; INV-007).
 *
 * O NOME e o esquema de entrada abaixo foram escritos a partir da documentação; só se provam contra a plataforma quando o dono conectar a
 * conta (P1). O `tools.lock.json` guarda, para cada ferramenta, o acesso (`read` ou `write`) e o hash do esquema de entrada. No boot o
 * conector lista as ferramentas do servidor e compara: se uma que ele usa mudou de nome ou de esquema, as escritas desligam (e o kill
 * switch sobe ao nível 1, no executor). Atualizar o lock é um pull request revisado.
 */
import { createHash } from 'node:crypto';

export type ToolAccess = 'read' | 'write';

export interface JsonSchema {
  type: 'object';
  properties: Record<string, unknown>;
  required?: string[];
  additionalProperties?: boolean;
}

export interface ToolSpec {
  /** O nome da ferramenta no servidor. */
  name: string;
  access: ToolAccess;
  inputSchema: JsonSchema;
}

const str = (extra: Record<string, unknown> = {}) => ({ type: 'string', ...extra });
const level = { type: 'string', enum: ['campaign', 'adset', 'ad'] };
const day = str({ pattern: '^\\d{4}-\\d{2}-\\d{2}$' });
const account = str({ minLength: 1 });

/** Os nomes lógicos que o resto do conector usa; o nome no servidor é `name`. */
export const META_TOOLS = {
  listAccounts: {
    name: 'list_ad_accounts',
    access: 'read',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  listEntities: {
    name: 'list_ad_entities',
    access: 'read',
    inputSchema: {
      type: 'object',
      properties: { account_id: account },
      required: ['account_id'],
      additionalProperties: false,
    },
  },
  getInsights: {
    name: 'get_insights',
    access: 'read',
    inputSchema: {
      type: 'object',
      properties: { account_id: account, level, since: day, until: day },
      required: ['account_id', 'level', 'since', 'until'],
      additionalProperties: false,
    },
  },
  createCampaign: {
    name: 'create_campaign',
    access: 'write',
    inputSchema: {
      type: 'object',
      properties: {
        account_id: account,
        client_ref: str({ minLength: 1 }),
        name: str({ minLength: 1 }),
        objective: { type: 'string', enum: ['OUTCOME_SALES'] },
        budget_mode: { type: 'string', enum: ['ABO', 'CBO', 'ADVANTAGE_PLUS'] },
        status: { type: 'string', enum: ['PAUSED'] },
      },
      required: ['account_id', 'client_ref', 'name', 'objective', 'budget_mode', 'status'],
      additionalProperties: false,
    },
  },
  createAdSet: {
    name: 'create_ad_set',
    access: 'write',
    inputSchema: {
      type: 'object',
      properties: {
        account_id: account,
        client_ref: str({ minLength: 1 }),
        campaign_id: str({ minLength: 1 }),
        name: str({ minLength: 1 }),
        daily_budget: str({ pattern: '^\\d+\\.\\d{2}$' }),
        start_time: str(),
        end_time: str(),
        status: { type: 'string', enum: ['PAUSED'] },
      },
      required: [
        'account_id',
        'client_ref',
        'campaign_id',
        'name',
        'daily_budget',
        'start_time',
        'end_time',
        'status',
      ],
      additionalProperties: false,
    },
  },
  createAd: {
    name: 'create_ad',
    access: 'write',
    inputSchema: {
      type: 'object',
      properties: {
        account_id: account,
        client_ref: str({ minLength: 1 }),
        ad_set_id: str({ minLength: 1 }),
        name: str({ minLength: 1 }),
        creative_ref: str({ minLength: 1 }),
        ai_label: { type: 'boolean' },
        status: { type: 'string', enum: ['PAUSED'] },
      },
      required: [
        'account_id',
        'client_ref',
        'ad_set_id',
        'name',
        'creative_ref',
        'ai_label',
        'status',
      ],
      additionalProperties: false,
    },
  },
  setStatus: {
    name: 'update_status',
    access: 'write',
    inputSchema: {
      type: 'object',
      properties: {
        account_id: account,
        client_ref: str({ minLength: 1 }),
        entity_id: str({ minLength: 1 }),
        status: { type: 'string', enum: ['ACTIVE', 'PAUSED'] },
      },
      required: ['account_id', 'client_ref', 'entity_id', 'status'],
      additionalProperties: false,
    },
  },
  setDailyBudget: {
    name: 'update_daily_budget',
    access: 'write',
    inputSchema: {
      type: 'object',
      properties: {
        account_id: account,
        client_ref: str({ minLength: 1 }),
        entity_id: str({ minLength: 1 }),
        daily_budget: str({ pattern: '^\\d+\\.\\d{2}$' }),
      },
      required: ['account_id', 'client_ref', 'entity_id', 'daily_budget'],
      additionalProperties: false,
    },
  },
} as const satisfies Record<string, ToolSpec>;

export type MetaToolKey = keyof typeof META_TOOLS;
export const META_TOOL_LIST: readonly ToolSpec[] = Object.values(META_TOOLS);

/** JSON canônico: chaves em ordem, sem espaços. O hash do esquema não pode depender da ordem em que o servidor listou as chaves. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

export const schemaHash = (schema: unknown): string =>
  createHash('sha256').update(canonicalJson(schema)).digest('hex');

export interface ToolLock {
  /** O lock foi conferido contra o servidor REAL? Enquanto `false`, o modo real não liga as escritas. */
  verified: boolean;
  /** De onde vieram os nomes e os esquemas (`docs` até o dono conectar a conta). */
  source: string;
  protocolVersion: string;
  tools: Record<string, { access: ToolAccess; schemaSha256: string }>;
}

/** O lock que o código espera, calculado do catálogo acima. Um teste confere que o arquivo versionado é igual a este. */
export function expectedLock(
  meta: { verified: boolean; source: string; protocolVersion: string },
  tools: readonly ToolSpec[] = META_TOOL_LIST,
): ToolLock {
  return {
    ...meta,
    tools: Object.fromEntries(
      [...tools]
        .sort((a, b) => (a.name < b.name ? -1 : 1))
        .map((tool) => [
          tool.name,
          { access: tool.access, schemaSha256: schemaHash(tool.inputSchema) },
        ]),
    ),
  };
}

export interface ListedTool {
  name: string;
  inputSchema?: unknown;
}

export interface LockCheck {
  ok: boolean;
  /** Frases curtas (sem o conteúdo recebido do servidor além do nome da ferramenta, que é nosso). */
  problems: string[];
}

/**
 * Confere as ferramentas do `access` pedido contra o lock: cada uma precisa estar listada e ter o mesmo hash de esquema. Ferramenta que o
 * servidor lista a mais não é problema (não a usamos).
 */
export function checkLock(
  lock: ToolLock,
  listed: readonly ListedTool[],
  access: ToolAccess,
): LockCheck {
  const byName = new Map(listed.map((tool) => [tool.name, tool]));
  const problems: string[] = [];
  for (const [name, expected] of Object.entries(lock.tools)) {
    if (expected.access !== access) continue;
    const tool = byName.get(name);
    if (tool === undefined) {
      problems.push(`a ferramenta ${name} sumiu do servidor`);
    } else if (schemaHash(tool.inputSchema) !== expected.schemaSha256) {
      problems.push(`o esquema da ferramenta ${name} mudou`);
    }
  }
  return { ok: problems.length === 0, problems };
}
