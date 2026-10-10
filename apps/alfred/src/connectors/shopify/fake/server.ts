/**
 * A Shopify FALSA, do lado do transporte: recebe o mesmo `POST .../graphql.json` que a loja receberia e o executa DE
 * VERDADE (graphql-js) contra o subconjunto do schema (`sdl.ts`) e a loja em memória (`store.ts`). Por isso uma consulta
 * inválida, um campo faltando ou uma resposta fora do contrato aparecem aqui como apareceriam na loja.
 *
 * O que ela imita da Shopify, porque o conector precisa lidar com isso:
 *  - o custo da consulta (objeto = 1; conexão = 2 + itens × custo do item; `pageInfo` = 0), o teto de 1.000 pontos por
 *    consulta (`MAX_COST_EXCEEDED`) e o balde que enche com o tempo (`THROTTLED`), tudo em `extensions.cost`;
 *  - o token no cabeçalho `X-Shopify-Access-Token` (401 se errado);
 *  - falhas injetáveis (HTTP 5xx/429, rede, HTML no lugar de JSON, resposta adulterada) para provar as tentativas.
 * Ela é SÓ de leitura: o schema não tem mutação, e uma consulta que tente uma é recusada na validação.
 */
import {
  buildSchema,
  getNamedType,
  graphql,
  isLeafType,
  isListType,
  isNonNullType,
  isObjectType,
  Kind,
  parse,
  type DocumentNode,
  type FieldNode,
  type GraphQLNamedType,
  type GraphQLSchema,
  type GraphQLType,
  type SelectionSetNode,
} from 'graphql';
import type { FetchApi, FetchInit } from '../transport';
import { SHOPIFY_SDL } from './sdl';
import {
  FAKE_ACCESS_TOKEN,
  FakeShopifyStore,
  inventoryItemGid,
  productGid,
  variantGid,
} from './store';
import type { FixtureProduct, FixtureVariant } from './fixture';

export type Fault =
  | { kind: 'http'; status: number; headers?: Record<string, string> }
  | { kind: 'network' }
  | { kind: 'throttled' }
  | { kind: 'graphql-error'; code: string; message?: string }
  | { kind: 'html' }
  /** Deixa a Shopify "responder certo" mas com os dados adulterados: prova que o zod barra resposta fora do contrato. */
  | { kind: 'tamper'; patch: (data: Record<string, unknown>) => void };

export interface RecordedRequest {
  /** `operation name` do documento, quando tem. */
  name: string | null;
  query: string;
  variables: Record<string, unknown>;
  /** O token estava certo? (o valor nunca é guardado). */
  authorized: boolean;
  requestedCost: number | null;
}

export interface FakeShopifyServerOptions {
  store?: FakeShopifyStore;
  token?: string;
  /** Relógio em ms. Os testes passam um relógio virtual. */
  now?: () => number;
  /** O balde. Padrão: o dos planos Standard (1.000 pontos, 100 por segundo). */
  bucket?: { maximumAvailable: number; restoreRate: number };
  /** Teto de custo por consulta. Padrão: 1.000. */
  maxSingleQueryCost?: number;
  /** Teto de itens por conexão (`first`). Padrão: 250. */
  maxFirst?: number;
}

interface Args {
  first?: number | null;
  after?: string | null;
  last?: number | null;
  [key: string]: unknown;
}

const encodeCursor = (index: number): string => Buffer.from(`c:${index}`).toString('base64');
const decodeCursor = (cursor: string): number => {
  const match = /^c:(\d+)$/.exec(Buffer.from(cursor, 'base64').toString('utf8'));
  if (!match) throw new Error('cursor inválido');
  return Number(match[1]);
};

export class FakeShopifyServer {
  readonly store: FakeShopifyStore;
  readonly requests: RecordedRequest[] = [];
  /** Quantas chamadas chegaram, inclusive as que falharam por falha injetada. */
  calls = 0;
  /** Quantas vezes a loja respondeu `THROTTLED` (o balde estava curto) e `MAX_COST_EXCEEDED` (consulta grande demais). */
  readonly stats = { throttled: 0, costExceeded: 0, unauthorized: 0 };
  /** Falhas a aplicar nas próximas chamadas, uma por chamada, em ordem. */
  readonly faults: Fault[] = [];

  /** O balde com que a loja começa (o leitor da loja falsa parte do mesmo). */
  readonly bucket: { maximumAvailable: number; currentlyAvailable: number; restoreRate: number };

  readonly #schema: GraphQLSchema;
  readonly #token: string;
  readonly #now: () => number;
  readonly #max: number;
  readonly #rate: number;
  readonly #maxSingle: number;
  readonly #maxFirst: number;
  #available: number;
  #at: number;

  constructor(options: FakeShopifyServerOptions = {}) {
    this.store = options.store ?? new FakeShopifyStore();
    this.#token = options.token ?? FAKE_ACCESS_TOKEN;
    this.#now = options.now ?? Date.now;
    this.#max = options.bucket?.maximumAvailable ?? 1000;
    this.#rate = options.bucket?.restoreRate ?? 100;
    this.#maxSingle = options.maxSingleQueryCost ?? 1000;
    this.#maxFirst = options.maxFirst ?? 250;
    this.#available = this.#max;
    this.bucket = {
      maximumAvailable: this.#max,
      currentlyAvailable: this.#max,
      restoreRate: this.#rate,
    };
    this.#at = this.#now();
    this.#schema = buildSchema(SHOPIFY_SDL);
  }

  /** O transporte que o `@shopify/admin-api-client` usa no lugar do `fetch` de rede. */
  readonly fetch: FetchApi = async (url, init = {}) => this.#handle(url, init);

  // --- Protocolo ---------------------------------------------------------------------------------

  async #handle(url: string, init: FetchInit): Promise<Response> {
    this.calls += 1;
    const headers = new Headers(init.headers as ConstructorParameters<typeof Headers>[0]);
    const fault = this.faults.shift();
    if (fault?.kind === 'network') throw new TypeError('fetch failed');
    if (fault?.kind === 'http') {
      return new Response('{}', {
        status: fault.status,
        headers: { 'content-type': 'application/json', ...fault.headers },
      });
    }
    if (fault?.kind === 'html') {
      return new Response('<html><body>Service Unavailable</body></html>', {
        status: 200,
        headers: { 'content-type': 'text/html' },
      });
    }

    const authorized = headers.get('x-shopify-access-token') === this.#token;
    if (!authorized) {
      this.stats.unauthorized += 1;
      this.requests.push({ name: null, query: '', variables: {}, authorized, requestedCost: null });
      return json(
        { errors: '[API] Invalid API key or access token (unrecognized login or wrong password)' },
        401,
      );
    }
    if (!/\/admin\/api\/[0-9]{4}-[0-9]{2}\/graphql\.json$/.test(new URL(url).pathname)) {
      return json({ errors: 'Not Found' }, 404);
    }

    const { query, variables } = JSON.parse(init.body ?? '{}') as {
      query: string;
      variables?: Record<string, unknown>;
    };
    let document: DocumentNode;
    try {
      document = parse(query);
    } catch (error) {
      this.#record(null, query, variables ?? {}, authorized, null);
      return json({ errors: [{ message: (error as Error).message }] }, 200);
    }
    const name = operationName(document);
    this.#refill();

    const requested = this.#cost(document, variables ?? {}, undefined);
    this.#record(name, query, variables ?? {}, authorized, requested);

    if (requested > this.#maxSingle) {
      this.stats.costExceeded += 1;
      return json(
        {
          errors: [
            {
              message: `Query cost is ${requested}, which exceeds the single query max cost limit (${this.#maxSingle}).`,
              extensions: { code: 'MAX_COST_EXCEEDED', cost: requested, maxCost: this.#maxSingle },
            },
          ],
          extensions: this.#costExtensions(requested, null),
        },
        200,
      );
    }
    if (fault?.kind === 'throttled' || this.#available < requested) {
      this.stats.throttled += 1;
      return json(
        {
          errors: [{ message: 'Throttled', extensions: { code: 'THROTTLED' } }],
          extensions: this.#costExtensions(requested, null),
        },
        200,
      );
    }
    if (fault?.kind === 'graphql-error') {
      return json(
        {
          errors: [{ message: fault.message ?? 'fault', extensions: { code: fault.code } }],
          extensions: this.#costExtensions(requested, null),
        },
        200,
      );
    }

    this.#available -= requested;
    const result = await graphql({
      schema: this.#schema,
      source: query,
      rootValue: this.#root(),
      variableValues: variables ?? {},
    });
    if (result.errors && !result.data) {
      // Erro de validação: a Shopify devolve 200 com `errors` e sem custo cobrado.
      this.#available += requested;
      return json({ errors: result.errors.map((e) => e.toJSON()) }, 200);
    }

    const actual = result.data ? this.#cost(document, variables ?? {}, result.data) : 0;
    this.#available = Math.min(this.#max, this.#available + (requested - actual));
    if (fault?.kind === 'tamper' && result.data)
      fault.patch(result.data as Record<string, unknown>);
    return json(
      {
        data: result.data,
        ...(result.errors ? { errors: result.errors.map((e) => e.toJSON()) } : {}),
        extensions: this.#costExtensions(requested, actual),
      },
      200,
    );
  }

  #record(
    name: string | null,
    query: string,
    variables: Record<string, unknown>,
    authorized: boolean,
    requestedCost: number | null,
  ): void {
    this.requests.push({ name, query, variables, authorized, requestedCost });
  }

  #refill(): void {
    const now = this.#now();
    this.#available = Math.min(
      this.#max,
      this.#available + (this.#rate * Math.max(0, now - this.#at)) / 1000,
    );
    this.#at = now;
  }

  #costExtensions(requested: number, actual: number | null) {
    return {
      cost: {
        requestedQueryCost: requested,
        actualQueryCost: actual,
        throttleStatus: {
          maximumAvailable: this.#max,
          currentlyAvailable: Math.floor(this.#available),
          restoreRate: this.#rate,
        },
      },
    };
  }

  // --- Dados -------------------------------------------------------------------------------------

  #root(): Record<string, unknown> {
    const store = this.store;
    return {
      shop: () => ({ ...store.shop, id: 'gid://shopify/Shop/1' }),
      currentAppInstallation: () => ({
        id: 'gid://shopify/AppInstallation/1',
        accessScopes: store.scopes.map((handle) => ({ handle, description: handle })),
      }),
      products: (args: Args) =>
        this.#connection(
          store.list().map((p) => this.#product(p)),
          args,
        ),
      product: ({ id }: { id: string }) => {
        const found = store.getByGid(id);
        return found ? this.#product(found) : null;
      },
      inventoryItem: ({ id }: { id: string }) => {
        const found = store.findByInventoryItem(id);
        return found ? this.#inventoryItem(found.product, found.variant) : null;
      },
      webhookSubscriptions: (args: Args) =>
        this.#connection(
          store.webhooks.map((w) => ({
            id: w.id,
            topic: w.topic,
            endpoint: { __typename: 'WebhookHttpEndpoint', callbackUrl: w.callbackUrl },
          })),
          args,
        ),
    };
  }

  #product(p: FixtureProduct): Record<string, unknown> {
    return {
      id: productGid(p.numericId),
      handle: p.handle,
      title: p.title,
      status: p.status,
      productType: p.productType,
      vendor: p.vendor,
      tags: p.tags,
      description: () => p.description,
      descriptionHtml: p.descriptionHtml,
      createdAt: p.createdAt,
      updatedAt: p.updatedAt,
      seo: { title: p.seoTitle, description: p.seoDescription },
      mediaCount: () => ({ count: p.mediaCount, precision: 'EXACT' }),
      variants: (args: Args) =>
        this.#connection(
          p.variants.map((v) => this.#variant(p, v)),
          args,
        ),
    };
  }

  #variant(p: FixtureProduct, v: FixtureVariant): Record<string, unknown> {
    return {
      id: variantGid(v.numericId),
      sku: v.sku,
      title: v.title,
      price: v.price,
      inventoryQuantity: v.inventoryQuantity,
      inventoryItem: { id: inventoryItemGid(v.inventoryItemNumericId) },
      product: () => this.#product(p),
    };
  }

  #inventoryItem(p: FixtureProduct, v: FixtureVariant): Record<string, unknown> {
    return {
      id: inventoryItemGid(v.inventoryItemNumericId),
      variant: () => this.#variant(p, v),
    };
  }

  #connection<T>(items: readonly T[], args: Args) {
    const count = args.first ?? args.last;
    if (count === undefined || count === null) {
      throw new Error('you must provide one of first or last');
    }
    if (count > this.#maxFirst) {
      throw new Error(`the maximum number of items you can request is ${this.#maxFirst}`);
    }
    const start = args.after ? decodeCursor(args.after) + 1 : 0;
    const slice = items.slice(start, start + count);
    const end = start + slice.length;
    return {
      nodes: slice,
      pageInfo: {
        hasNextPage: end < items.length,
        hasPreviousPage: start > 0,
        startCursor: slice.length > 0 ? encodeCursor(start) : null,
        endCursor: slice.length > 0 ? encodeCursor(end - 1) : null,
      },
    };
  }

  // --- Custo -------------------------------------------------------------------------------------

  /** Custo da operação: com `data`, o custo REAL (conta os itens que de fato voltaram); sem, o PEDIDO. */
  #cost(document: DocumentNode, variables: Record<string, unknown>, data: unknown): number {
    const operation = document.definitions.find((d) => d.kind === Kind.OPERATION_DEFINITION);
    const root = this.#schema.getQueryType();
    if (!operation || operation.kind !== Kind.OPERATION_DEFINITION || !root) return 0;
    return selectionCost(this.#schema, operation.selectionSet, root, variables, data);
  }
}

function operationName(document: DocumentNode): string | null {
  const op = document.definitions.find((d) => d.kind === Kind.OPERATION_DEFINITION);
  return op && op.kind === Kind.OPERATION_DEFINITION ? (op.name?.value ?? null) : null;
}

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function argInt(field: FieldNode, name: string, variables: Record<string, unknown>): number | null {
  const arg = field.arguments?.find((a) => a.name.value === name);
  if (!arg) return null;
  if (arg.value.kind === Kind.INT) return Number(arg.value.value);
  if (arg.value.kind === Kind.VARIABLE) {
    const value = variables[arg.value.name.value];
    return typeof value === 'number' ? value : null;
  }
  return null;
}

const isConnection = (type: GraphQLNamedType): boolean =>
  isObjectType(type) && type.name.endsWith('Connection') && 'nodes' in type.getFields();

const isList = (type: GraphQLType): boolean => isListType(isNonNullType(type) ? type.ofType : type);

/** Regra de custo da Shopify (aproximada; ver o cabeçalho): objeto 1, conexão 2 + itens × custo do item, `pageInfo` 0. */
function selectionCost(
  schema: GraphQLSchema,
  set: SelectionSetNode,
  parent: GraphQLNamedType,
  variables: Record<string, unknown>,
  data: unknown,
): number {
  let total = 0;
  for (const selection of set.selections) {
    if (selection.kind === Kind.INLINE_FRAGMENT) {
      const type = selection.typeCondition
        ? schema.getType(selection.typeCondition.name.value)
        : parent;
      if (type) total += selectionCost(schema, selection.selectionSet, type, variables, data);
      continue;
    }
    if (selection.kind !== Kind.FIELD) {
      throw new Error('a Shopify falsa não calcula custo de fragmento nomeado');
    }
    const field = selection;
    if (field.name.value.startsWith('__') || !field.selectionSet || !isObjectType(parent)) continue;
    const def = parent.getFields()[field.name.value];
    if (!def) continue; // campo inexistente: a validação do graphql-js acusa
    const type = getNamedType(def.type);
    if (isLeafType(type)) continue;
    const key = field.alias?.value ?? field.name.value;
    const childData = (data as Record<string, unknown> | undefined)?.[key];

    if (isConnection(type) && isObjectType(type)) {
      const nodesSel = field.selectionSet.selections.find(
        (s): s is FieldNode => s.kind === Kind.FIELD && s.name.value === 'nodes',
      );
      let perItem = 0;
      const nodeType = nodesSel ? getNamedType(type.getFields()['nodes']!.type) : undefined;
      if (nodesSel?.selectionSet && nodeType) {
        const rows = (childData as { nodes?: unknown[] } | undefined)?.nodes;
        if (data !== undefined && Array.isArray(rows)) {
          // Custo REAL: soma item a item (um produto com mais variantes custa mais).
          for (const row of rows) {
            perItem += 1 + selectionCost(schema, nodesSel.selectionSet, nodeType, variables, row);
          }
        } else {
          const first = argInt(field, 'first', variables) ?? argInt(field, 'last', variables) ?? 0;
          perItem =
            first *
            (1 + selectionCost(schema, nodesSel.selectionSet, nodeType, variables, undefined));
        }
      }
      total += 2 + perItem;
      continue;
    }

    if (isList(def.type)) {
      const rows = Array.isArray(childData) ? childData : [undefined];
      for (const row of rows) {
        total += 1 + selectionCost(schema, field.selectionSet, type, variables, row);
      }
      continue;
    }
    total += 1 + selectionCost(schema, field.selectionSet, type, variables, childData);
  }
  return total;
}
