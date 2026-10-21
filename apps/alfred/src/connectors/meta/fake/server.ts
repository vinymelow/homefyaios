/**
 * A Meta FALSA (M6; ADR-047 ponto 3; mesmo desenho do `fake-shopify`, ADR-037): o estado e o protocolo, sem rede. Fala o MESMO protocolo
 * que o cliente real espera: MCP sobre HTTP (`POST /ads`, JSON-RPC 2.0: `initialize`, `tools/list`, `tools/call`), com o token em
 * `Authorization: Bearer`. Assim o conector que roda contra o falso é o mesmo que roda contra a conta.
 *
 * O falso distingue os DOIS tokens: o de leitura só chama ferramentas de leitura; o de escrita chama tudo. Provar isso é provar o INV-001
 * de ponta a ponta: o scheduler, com o token de leitura, não consegue criar nada nem que queira.
 *
 * Imita o que a plataforma faz: idempotência por `client_ref`, entidades que nascem como o pedido manda, hierarquia (conjunto precisa de
 * campanha, anúncio de conjunto) e insights como texto decimal na moeda da conta. Aceita defeitos programáveis (HTTP, rede, corpo fora
 * do contrato, erro de ferramenta, esquema de ferramenta mudado, criação que devolve ATIVO) para os testes de contrato e de resiliência.
 *
 * Só em desenvolvimento e teste (INV-013): nenhum token de verdade passa por aqui.
 */
import { META_TOOL_LIST, type JsonSchema, type ToolSpec } from '../tools';
import {
  FAKE_META_READER_TOKEN,
  FAKE_META_WRITER_TOKEN,
  META_MCP_PATH,
  META_MCP_PROTOCOL_VERSION,
} from '../version';

export interface FakeAccount {
  id: string;
  name: string;
  currency: string;
  timezone: string;
  status: 'ACTIVE' | 'DISABLED';
  spend_cap: string | null;
}

export interface FakeEntity {
  id: string;
  accountId: string;
  level: 'campaign' | 'adset' | 'ad';
  parentId: string | null;
  name: string;
  status: 'ACTIVE' | 'PAUSED' | 'ARCHIVED';
  /** Texto decimal na moeda da conta, como a plataforma devolve. */
  dailyBudget: string | null;
  clientRef: string | null;
  creativeRef?: string;
  aiLabel?: boolean;
}

export interface FakeMetric {
  spend: string;
  impressions: number;
  clicks: number;
  addToCart: number;
  checkout: number;
  purchases: number;
  purchaseValue: string;
  frequency: string;
}

export type FakeFault =
  | { kind: 'http'; status: number; times: number; tool?: string }
  | { kind: 'network'; times: number; tool?: string }
  | { kind: 'bad_body'; times: number; tool?: string }
  | { kind: 'tool_error'; times: number; tool?: string };

export interface FakeCall {
  tool: string;
  args: Record<string, unknown>;
  token: 'read' | 'write';
}

export interface HttpRequest {
  method: string;
  path: string;
  headers: Record<string, string | undefined>;
  body: string;
}
export interface HttpReply {
  status: number;
  headers: Record<string, string>;
  body: string;
  /** Derruba a conexão em vez de responder (defeito de rede). */
  drop?: boolean;
}

const DEFAULT_ACCOUNT: FakeAccount = {
  id: 'act_1000000000001',
  name: 'Homefy (conta de teste)',
  currency: 'USD',
  timezone: 'America/Denver',
  status: 'ACTIVE',
  spend_cap: null,
};

const json = (status: number, body: unknown): HttpReply => ({
  status,
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
});

export class FakeMeta {
  readonly mode = 'fake' as const;
  #accounts = new Map<string, FakeAccount>();
  #entities = new Map<string, FakeEntity>();
  #metrics = new Map<string, FakeMetric>();
  #byClientRef = new Map<string, string>();
  #faults: FakeFault[] = [];
  #calls: FakeCall[] = [];
  #schemas = new Map<string, JsonSchema | null>();
  #createActive = false;
  #nextId = 120_210_000_000_001;

  constructor(options: { accounts?: readonly FakeAccount[] } = {}) {
    for (const a of options.accounts ?? [DEFAULT_ACCOUNT]) this.#accounts.set(a.id, { ...a });
  }

  // --- Controle do teste -------------------------------------------------------------------------
  addAccount(account: FakeAccount): void {
    this.#accounts.set(account.id, { ...account });
  }

  /** Cria uma entidade como se já existisse na plataforma (o que o dono fez à mão). */
  seedEntity(entity: Omit<FakeEntity, 'clientRef'> & { clientRef?: string | null }): void {
    this.#entities.set(entity.id, { clientRef: null, ...entity });
  }

  setMetric(entityId: string, date: string, metric: FakeMetric): void {
    this.#metrics.set(`${entityId}|${date}`, { ...metric });
  }

  injectFault(fault: FakeFault): void {
    this.#faults.push({ ...fault });
  }

  /** O esquema que o servidor passa a listar para a ferramenta (`null` = a ferramenta some): simula a Meta mudando o contrato. */
  driftTool(name: string, schema: JsonSchema | null): void {
    this.#schemas.set(name, schema);
  }

  /** A plataforma passa a devolver como ATIVO o que acabou de criar (defeito que o escritor tem de recusar, INV-006). */
  createActive(on = true): void {
    this.#createActive = on;
  }

  reset(): void {
    this.#entities.clear();
    this.#metrics.clear();
    this.#byClientRef.clear();
    this.#faults = [];
    this.#calls = [];
    this.#schemas.clear();
    this.#createActive = false;
    this.#nextId = 120_210_000_000_001;
    this.#accounts = new Map([[DEFAULT_ACCOUNT.id, { ...DEFAULT_ACCOUNT }]]);
  }

  get calls(): readonly FakeCall[] {
    return this.#calls;
  }

  state(): { accounts: FakeAccount[]; entities: FakeEntity[]; calls: FakeCall[] } {
    return {
      accounts: [...this.#accounts.values()],
      entities: [...this.#entities.values()],
      calls: [...this.#calls],
    };
  }

  entity(id: string): FakeEntity | undefined {
    return this.#entities.get(id);
  }

  // --- O protocolo -------------------------------------------------------------------------------
  /** Atende uma requisição HTTP do cliente MCP. É o ÚNICO ponto de entrada do protocolo (o serviço de rede e o `fetch` em processo o usam). */
  handleHttp(request: HttpRequest): HttpReply {
    if (request.method !== 'POST' || request.path !== META_MCP_PATH) {
      return json(404, { error: 'Not Found' });
    }
    const auth = request.headers.authorization ?? '';
    const token: 'read' | 'write' | null =
      auth === `Bearer ${FAKE_META_READER_TOKEN}`
        ? 'read'
        : auth === `Bearer ${FAKE_META_WRITER_TOKEN}`
          ? 'write'
          : null;
    if (token === null) return json(401, { error: 'token inválido' });

    let message: { id?: number; method?: string; params?: Record<string, unknown> };
    try {
      message = JSON.parse(request.body) as typeof message;
    } catch {
      return json(400, { error: 'JSON inválido' });
    }
    if (message.id === undefined) return { status: 202, headers: {}, body: '' }; // notificação

    const method = message.method ?? '';
    const rpc = (result: unknown): HttpReply =>
      json(200, { jsonrpc: '2.0', id: message.id, result });
    const rpcError = (code: number, text: string): HttpReply =>
      json(200, { jsonrpc: '2.0', id: message.id, error: { code, message: text } });

    if (method === 'initialize') {
      return {
        ...rpc({
          protocolVersion: META_MCP_PROTOCOL_VERSION,
          capabilities: { tools: {} },
          serverInfo: { name: 'fake-meta', version: '1.0.0' },
        }),
        headers: { 'content-type': 'application/json', 'mcp-session-id': 'fake-meta-session' },
      };
    }
    if (method === 'tools/list') return rpc({ tools: this.#listedTools() });
    if (method !== 'tools/call') return rpcError(-32601, 'método desconhecido');

    const name = String(message.params?.name ?? '');
    const args = (message.params?.arguments ?? {}) as Record<string, unknown>;
    const spec = META_TOOL_LIST.find((t) => t.name === name);
    if (spec === undefined) return rpcError(-32602, 'ferramenta desconhecida');
    if (spec.access === 'write' && token !== 'write') {
      return json(403, { error: 'o token de leitura não escreve' });
    }
    this.#calls.push({ tool: name, args, token });

    const fault = this.#takeFault(name);
    if (fault !== null) {
      if (fault.kind === 'network') return { status: 0, headers: {}, body: '', drop: true };
      if (fault.kind === 'http') return json(fault.status, { error: 'falha injetada' });
      if (fault.kind === 'bad_body') {
        return {
          status: 200,
          headers: { 'content-type': 'application/json' },
          body: '"isto não é JSON-RPC"',
        };
      }
      return rpc({ isError: true, content: [{ type: 'text', text: 'erro injetado' }] });
    }

    const out = this.#run(spec, args);
    if ('error' in out) return rpc({ isError: true, content: [{ type: 'text', text: out.error }] });
    return rpc({
      isError: false,
      structuredContent: out.data,
      content: [{ type: 'text', text: JSON.stringify(out.data) }],
    });
  }

  #listedTools(): { name: string; description: string; inputSchema: unknown }[] {
    const tools: { name: string; description: string; inputSchema: unknown }[] = [];
    for (const spec of META_TOOL_LIST) {
      const drift = this.#schemas.get(spec.name);
      if (drift === null) continue;
      tools.push({
        name: spec.name,
        description: `fake-meta ${spec.name}`,
        inputSchema: drift ?? spec.inputSchema,
      });
    }
    return tools;
  }

  #takeFault(tool: string): FakeFault | null {
    const index = this.#faults.findIndex((f) => f.tool === undefined || f.tool === tool);
    if (index === -1) return null;
    const fault = this.#faults[index]!;
    fault.times -= 1;
    if (fault.times <= 0) this.#faults.splice(index, 1);
    return fault;
  }

  #run(spec: ToolSpec, args: Record<string, unknown>): { data: unknown } | { error: string } {
    const account =
      typeof args.account_id === 'string' ? this.#accounts.get(args.account_id) : undefined;
    switch (spec.name) {
      case 'list_ad_accounts':
        return { data: { accounts: [...this.#accounts.values()] } };
      case 'list_ad_entities': {
        if (account === undefined) return { error: 'conta desconhecida' };
        const entities = [...this.#entities.values()]
          .filter((e) => e.accountId === account.id)
          .map((e) => ({
            id: e.id,
            level: e.level,
            parent_id: e.parentId,
            name: e.name,
            status: e.status,
            daily_budget: e.dailyBudget,
          }));
        return { data: { entities } };
      }
      case 'get_insights': {
        if (account === undefined) return { error: 'conta desconhecida' };
        const since = String(args.since);
        const until = String(args.until);
        const rows = [...this.#metrics.entries()].flatMap(([key, m]) => {
          const [entityId, date] = key.split('|') as [string, string];
          const entity = this.#entities.get(entityId);
          if (!entity || entity.accountId !== account.id || entity.level !== args.level) return [];
          if (date < since || date > until) return [];
          return [
            {
              entity_id: entityId,
              level: entity.level,
              date,
              spend: m.spend,
              impressions: m.impressions,
              clicks: m.clicks,
              add_to_cart: m.addToCart,
              checkout: m.checkout,
              purchases: m.purchases,
              purchase_value: m.purchaseValue,
              frequency: m.frequency,
            },
          ];
        });
        return { data: { rows } };
      }
      case 'create_campaign':
      case 'create_ad_set':
      case 'create_ad':
        return this.#create(spec.name, args, account?.id);
      case 'update_status':
      case 'update_daily_budget':
        return this.#update(spec.name, args, account?.id);
      default:
        return { error: 'ferramenta sem implementação' };
    }
  }

  #replay(clientRef: unknown): { data: unknown } | null {
    const existing = typeof clientRef === 'string' ? this.#byClientRef.get(clientRef) : undefined;
    if (existing === undefined) return null;
    const e = this.#entities.get(existing);
    return { data: { id: existing, status: e?.status, created: false } };
  }

  #create(
    tool: string,
    args: Record<string, unknown>,
    accountId: string | undefined,
  ): { data: unknown } | { error: string } {
    if (accountId === undefined) return { error: 'conta desconhecida' };
    const replay = this.#replay(args.client_ref);
    if (replay !== null) return replay;
    if (args.status !== 'PAUSED') return { error: 'este servidor só cria pausado' };
    const level =
      tool === 'create_campaign' ? 'campaign' : tool === 'create_ad_set' ? 'adset' : 'ad';
    const parentId =
      level === 'adset' ? String(args.campaign_id) : level === 'ad' ? String(args.ad_set_id) : null;
    if (parentId !== null) {
      const parent = this.#entities.get(parentId);
      const want = level === 'adset' ? 'campaign' : 'adset';
      if (parent === undefined || parent.level !== want || parent.accountId !== accountId) {
        return { error: 'entidade pai inexistente' };
      }
    }
    const id = String(this.#nextId++);
    const entity: FakeEntity = {
      id,
      accountId,
      level,
      parentId,
      name: String(args.name),
      status: this.#createActive ? 'ACTIVE' : 'PAUSED',
      dailyBudget: level === 'adset' ? String(args.daily_budget) : null,
      clientRef: String(args.client_ref),
      ...(level === 'ad'
        ? { creativeRef: String(args.creative_ref), aiLabel: args.ai_label === true }
        : {}),
    };
    this.#entities.set(id, entity);
    this.#byClientRef.set(String(args.client_ref), id);
    return { data: { id, status: entity.status, created: true } };
  }

  #update(
    tool: string,
    args: Record<string, unknown>,
    accountId: string | undefined,
  ): { data: unknown } | { error: string } {
    if (accountId === undefined) return { error: 'conta desconhecida' };
    const replay = this.#replay(args.client_ref);
    if (replay !== null) return replay;
    const entity = this.#entities.get(String(args.entity_id));
    if (entity === undefined || entity.accountId !== accountId)
      return { error: 'entidade inexistente' };
    if (tool === 'update_status') entity.status = args.status === 'ACTIVE' ? 'ACTIVE' : 'PAUSED';
    else if (entity.level === 'ad') return { error: 'anúncio não tem orçamento próprio' };
    else entity.dailyBudget = String(args.daily_budget);
    this.#byClientRef.set(String(args.client_ref), entity.id);
    return { data: { id: entity.id, status: entity.status, created: true } };
  }
}

/** Um `fetch` que fala com o falso DENTRO do processo, sem rede: o mesmo cliente MCP, o mesmo protocolo. */
export function inProcessMetaFetch(fake: FakeMeta) {
  return async (
    url: string,
    init: { method?: string; headers?: Record<string, string>; body?: string } = {},
  ) => {
    const target = new URL(url);
    const headers = Object.fromEntries(
      Object.entries(init.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]),
    );
    const reply = fake.handleHttp({
      method: init.method ?? 'GET',
      path: target.pathname,
      headers,
      body: init.body ?? '',
    });
    if (reply.drop) throw new TypeError('fetch failed');
    return new Response(reply.status === 202 ? null : reply.body, {
      status: reply.status,
      headers: reply.headers,
    });
  };
}
