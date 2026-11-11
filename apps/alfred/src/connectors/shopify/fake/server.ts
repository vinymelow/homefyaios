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
 *  - dois tokens, como os dois apps da Shopify (Q-06): o de LEITURA enxerga `read_*` e a mutação é recusada com
 *    `ACCESS_DENIED`; o de ESCRITA tem `write_products`;
 *  - a ÚNICA mutação do M3, `productUpdate` (ADR-036): executada de verdade sobre a loja em memória, com `userErrors` para
 *    entrada inválida, o HTML reformatado como a Shopify faz (G-67) e o aviso de que o produto mudou (`onProductUpdated`).
 *  - `productCreate` (ADR-059): cria o produto em memória (o escritor só pede `DRAFT`), com `handle`, variante padrão e aviso;
 *    sem `write_products` no token de escrita, toda mutação volta `ACCESS_DENIED`. `products(query: "tag:...")` filtra por etiqueta.
 * Qualquer outra mutação é recusada na validação: o schema não a conhece.
 *
 * E a troca de token dos apps do Dev Dashboard (ADR-058): `POST /admin/oauth/access_token` com `grant_type=client_credentials`
 * devolve `access_token`, `scope` e `expires_in` (sem refresh token) para o Client ID e o secret do app de leitura ou do de
 * escrita; o token emitido vale pelo prazo configurado (`tokenTtlSeconds`) e depois a loja responde 401, como a de verdade.
 * Os formatos de erro (`invalid_client`, `shop_not_permitted`) seguem a documentação, não uma captura.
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
  validate,
  type DocumentNode,
  type FieldNode,
  type GraphQLNamedType,
  type GraphQLSchema,
  type GraphQLType,
  type SelectionSetNode,
} from 'graphql';
import type { FetchApi, FetchInit } from '../transport';
import { SHOPIFY_SDL } from './sdl';
import { htmlToText, reformatHtml } from './html';
import {
  FAKE_ACCESS_TOKEN,
  FAKE_READ_CLIENT_ID,
  FAKE_READ_CLIENT_SECRET,
  FAKE_TOKEN_TTL_SECONDS,
  FAKE_WRITE_CLIENT_ID,
  FAKE_WRITE_CLIENT_SECRET,
  FAKE_WRITE_TOKEN,
  FakeShopifyStore,
  inventoryItemGid,
  productGid,
  variantGid,
} from './store';
import type { FixtureProduct, FixtureVariant } from './fixture';

/** O balde da loja falsa em execução: folgado (plano Plus), para o arranque e os testes ponta a ponta não esperarem. */
export const FAKE_RUNTIME_BUCKET = { maximumAvailable: 20_000, restoreRate: 1_000 } as const;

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
  /** `query` ou `mutation`; `null` se o documento nem foi lido (token errado, sintaxe inválida). */
  kind: 'query' | 'mutation' | null;
  /** Qual app falou: o de leitura, o de escrita ou nenhum (token errado). O valor do token nunca é guardado. */
  tokenKind: 'read' | 'write' | null;
  /** Os campos de nível raiz do documento (`products`, `productUpdate`...): o que de fato foi pedido à loja. */
  fields: string[];
}

export interface FakeShopifyServerOptions {
  store?: FakeShopifyStore;
  /** O token do app de LEITURA. */
  token?: string;
  /** O token do app de ESCRITA. */
  writeToken?: string;
  /** O Client ID e o secret de cada app (ADR-058). Padrão: os de fixture. */
  clientCredentials?: {
    read?: { clientId: string; clientSecret: string };
    write?: { clientId: string; clientSecret: string };
  };
  /** Quanto vale um token emitido pela troca, em segundos. Padrão: 86.399 (o documentado). Os testes encurtam para provar a renovação. */
  tokenTtlSeconds?: number;
  /** Tamanho máximo do HTML de uma descrição, em caracteres, para a loja recusar com `userErrors`. Padrão: 524.288. */
  maxDescriptionChars?: number;
  /** Chamada depois de cada escrita bem-sucedida (o serviço de rede entrega o webhook com isto). */
  onProductUpdated?: (product: FixtureProduct) => void;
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
  readonly stats = {
    throttled: 0,
    costExceeded: 0,
    unauthorized: 0,
    tokenGrants: 0,
    tokenRefusals: 0,
  };
  /** `true`: a troca responde `shop_not_permitted` (o app e a loja em organizações diferentes). */
  shopNotPermitted = false;
  /** Falhas a aplicar nas próximas TROCAS de token, uma por troca, em ordem. */
  readonly tokenFaults: (
    { kind: 'http'; status: number } | { kind: 'network' } | { kind: 'body'; body: unknown }
  )[] = [];
  /** Falhas a aplicar nas próximas chamadas, uma por chamada, em ordem. */
  readonly faults: Fault[] = [];

  /** O balde com que a loja começa (o leitor da loja falsa parte do mesmo). */
  readonly bucket: { maximumAvailable: number; currentlyAvailable: number; restoreRate: number };

  /** Avisa que um produto foi escrito (o serviço de rede entrega o webhook `products/update`). */
  onProductUpdated: ((product: FixtureProduct) => void) | undefined;

  readonly #schema: GraphQLSchema;
  readonly #token: string;
  readonly #writeToken: string;
  readonly #apps: Record<'read' | 'write', { clientId: string; clientSecret: string }>;
  readonly #ttlSeconds: number;
  /** Os tokens emitidos pela troca: de qual app são e quando vencem (ms). */
  readonly #minted = new Map<string, { kind: 'read' | 'write'; expiresAt: number }>();
  #mintedCount = 0;
  readonly #maxDescription: number;
  /** Uma vez só: a próxima escrita grava este HTML em vez do recebido (prova que a verificação do executor pega a diferença). */
  #mangleNext: ((html: string) => string) | null = null;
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
    this.#writeToken = options.writeToken ?? FAKE_WRITE_TOKEN;
    this.#apps = {
      read: options.clientCredentials?.read ?? {
        clientId: FAKE_READ_CLIENT_ID,
        clientSecret: FAKE_READ_CLIENT_SECRET,
      },
      write: options.clientCredentials?.write ?? {
        clientId: FAKE_WRITE_CLIENT_ID,
        clientSecret: FAKE_WRITE_CLIENT_SECRET,
      },
    };
    this.#ttlSeconds = options.tokenTtlSeconds ?? FAKE_TOKEN_TTL_SECONDS;
    this.#maxDescription = options.maxDescriptionChars ?? 524_288;
    this.onProductUpdated = options.onProductUpdated;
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

  /** A PRÓXIMA escrita grava o que `mangle` devolver, e a resposta diz que deu certo: a loja "gravou outra coisa". */
  mangleNextWrite(mangle: (html: string) => string): void {
    this.#mangleNext = mangle;
  }

  // --- Protocolo ---------------------------------------------------------------------------------

  async #handle(url: string, init: FetchInit): Promise<Response> {
    if (new URL(url).pathname === '/admin/oauth/access_token') return this.#tokenGrant(init);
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

    const given = headers.get('x-shopify-access-token');
    const minted = given === null ? undefined : this.#minted.get(given);
    const tokenKind: 'read' | 'write' | null =
      given === this.#token
        ? 'read'
        : given === this.#writeToken
          ? 'write'
          : minted !== undefined && minted.expiresAt > this.#now()
            ? minted.kind
            : null;
    const authorized = tokenKind !== null;
    if (!authorized) {
      this.stats.unauthorized += 1;
      this.#record({ name: null, query: '', variables: {}, authorized, requestedCost: null });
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
      this.#record({
        name: null,
        query,
        variables: variables ?? {},
        authorized,
        tokenKind,
        requestedCost: null,
      });
      return json({ errors: [{ message: (error as Error).message }] }, 200);
    }
    const name = operationName(document);
    const kind = operationKind(document);
    const fields = rootFields(document);
    this.#refill();

    const requested = this.#cost(document, variables ?? {}, undefined);
    this.#record({
      name,
      query,
      variables: variables ?? {},
      authorized,
      tokenKind,
      requestedCost: requested,
      kind,
      fields,
    });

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

    // Documento inválido (campo que não existe, mutação que o schema não conhece): a Shopify devolve 200 com `errors`,
    // sem custo cobrado e sem executar nada. A permissão vem DEPOIS: a Shopify só nega o acesso na execução do campo.
    const invalid = validate(this.#schema, document);
    if (invalid.length > 0) return json({ errors: invalid.map((e) => e.toJSON()) }, 200);
    // Só o app de ESCRITA, e só com `write_products`, escreve produtos (INV-001; ADR-059 ponto 4: nenhum escopo novo).
    if (
      kind === 'mutation' &&
      (tokenKind !== 'write' || !this.store.writeScopes.includes('write_products'))
    ) {
      return json(
        {
          errors: [
            {
              message: `Access denied for ${fields.join(', ')} field. Required access: \`write_products\` access scope.`,
              extensions: {
                code: 'ACCESS_DENIED',
                documentation: 'https://shopify.dev/api/usage/access-scopes',
                requiredAccess: '`write_products` access scope.',
              },
            },
          ],
          data: Object.fromEntries(fields.map((f) => [f, null])),
          extensions: this.#costExtensions(requested, 0),
        },
        200,
      );
    }

    this.#available -= requested;
    const result = await graphql({
      schema: this.#schema,
      source: query,
      rootValue: this.#root(tokenKind),
      variableValues: variables ?? {},
    });
    if (result.errors && !result.data) {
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

  /**
   * A concessão `client_credentials` (ADR-058), como a documentação a descreve: corpo `application/x-www-form-urlencoded` (ou JSON)
   * com `grant_type`, `client_id` e `client_secret`; resposta com `access_token`, `scope` e `expires_in`, sem refresh token.
   */
  #tokenGrant(init: FetchInit): Response {
    const fault = this.tokenFaults.shift();
    if (fault?.kind === 'network') throw new TypeError('fetch failed');
    if (fault?.kind === 'http') return json({}, fault.status);
    if (fault?.kind === 'body') return json(fault.body, 200);
    if ((init.method ?? 'GET').toUpperCase() !== 'POST') return json({ errors: 'Not Found' }, 404);

    const raw = init.body ?? '';
    let fields: Record<string, unknown>;
    try {
      fields = raw.trimStart().startsWith('{')
        ? (JSON.parse(raw) as Record<string, unknown>)
        : Object.fromEntries(new URLSearchParams(raw));
    } catch {
      fields = {};
    }
    const refuse = (error: string, description: string, status: number): Response => {
      this.stats.tokenRefusals += 1;
      return json({ error, error_description: description }, status);
    };
    if (fields.grant_type !== 'client_credentials') {
      return refuse('unsupported_grant_type', 'The grant type is not supported', 400);
    }
    const kind = (['read', 'write'] as const).find(
      (k) =>
        this.#apps[k].clientId === fields.client_id &&
        this.#apps[k].clientSecret === fields.client_secret,
    );
    if (kind === undefined) {
      return refuse('invalid_client', 'Client authentication failed', 401);
    }
    if (this.shopNotPermitted) {
      return refuse(
        'shop_not_permitted',
        'Client credentials cannot be performed on this shop',
        400,
      );
    }
    this.#mintedCount += 1;
    this.stats.tokenGrants += 1;
    const token = `shpat_fixture_minted_${kind}_${this.#mintedCount}_not_a_secret`;
    this.#minted.set(token, { kind, expiresAt: this.#now() + this.#ttlSeconds * 1000 });
    return json(
      {
        access_token: token,
        scope: (kind === 'write' ? this.store.writeScopes : this.store.scopes).join(','),
        expires_in: this.#ttlSeconds,
      },
      200,
    );
  }

  #record(entry: {
    name: string | null;
    query: string;
    variables: Record<string, unknown>;
    authorized: boolean;
    requestedCost: number | null;
    tokenKind?: 'read' | 'write' | null;
    kind?: 'query' | 'mutation' | null;
    fields?: string[];
  }): void {
    this.requests.push({
      name: entry.name,
      query: entry.query,
      variables: entry.variables,
      authorized: entry.authorized,
      requestedCost: entry.requestedCost,
      kind: entry.kind ?? null,
      tokenKind: entry.tokenKind ?? null,
      fields: entry.fields ?? [],
    });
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

  #root(tokenKind: 'read' | 'write'): Record<string, unknown> {
    const store = this.store;
    return {
      shop: () => ({ ...store.shop, id: 'gid://shopify/Shop/1' }),
      currentAppInstallation: () => ({
        id: 'gid://shopify/AppInstallation/1',
        accessScopes: (tokenKind === 'write' ? store.writeScopes : store.scopes).map((handle) => ({
          handle,
          description: handle,
        })),
      }),
      productUpdate: ({ product }: { product: ProductUpdateArgs }) => this.#productUpdate(product),
      productCreate: ({ product }: { product?: ProductCreateArgs | null }) =>
        this.#productCreate(product ?? {}),
      products: (args: Args) =>
        this.#connection(
          store
            .list()
            .filter(tagFilter(args.query))
            .map((p) => this.#product(p)),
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

  /**
   * `productUpdate`: o que a Shopify faz com a entrada. Produto que não existe e campo fora do limite voltam como
   * `userErrors` (HTTP 200, `product: null`), nunca como exceção; entrada válida grava, reformata o HTML (G-67), avança o
   * `updatedAt` e avisa quem escuta (`onProductUpdated`).
   */
  #productUpdate(input: ProductUpdateArgs): Record<string, unknown> {
    const found = input.id ? this.store.getByGid(input.id) : undefined;
    if (!found) {
      return {
        product: null,
        userErrors: [{ field: ['id'], message: 'Product does not exist' }],
      };
    }
    const errors: { field: string[]; message: string }[] = [];
    if (
      input.descriptionHtml !== undefined &&
      input.descriptionHtml !== null &&
      input.descriptionHtml.length > this.#maxDescription
    ) {
      errors.push({
        field: ['descriptionHtml'],
        message: `Description is too long (maximum is ${this.#maxDescription} characters)`,
      });
    }
    for (const field of ['title', 'description'] as const) {
      const value = input.seo?.[field];
      if (typeof value === 'string' && value.length > 255) {
        errors.push({
          field: ['seo', field],
          message: `Seo ${field} is too long (maximum is 255 characters)`,
        });
      }
    }
    if (typeof input.title === 'string' && input.title.trim() === '') {
      errors.push({ field: ['title'], message: "Title can't be blank" });
    }
    if (errors.length > 0) return { product: null, userErrors: errors };

    const patch: Partial<FixtureProduct> = {};
    if (typeof input.descriptionHtml === 'string') {
      const mangle = this.#mangleNext;
      this.#mangleNext = null;
      const html = reformatHtml(mangle ? mangle(input.descriptionHtml) : input.descriptionHtml);
      patch.descriptionHtml = html;
      patch.description = htmlToText(html);
    }
    if (input.seo) {
      if ('title' in input.seo) patch.seoTitle = input.seo.title ?? null;
      if ('description' in input.seo) patch.seoDescription = input.seo.description ?? null;
    }
    if (typeof input.title === 'string') patch.title = input.title;
    if (Array.isArray(input.tags)) patch.tags = [...input.tags];
    if (input.status) patch.status = input.status;

    const updated = this.store.update(found.numericId, patch, new Date(this.#now()));
    this.onProductUpdated?.(updated);
    return { product: this.#product(updated), userErrors: [] };
  }

  /**
   * `productCreate` (ADR-059): cria o produto com o estado pedido (o escritor só pede `DRAFT`), um identificador novo, o
   * `handle` derivado do título (único na loja) e a variante padrão sem preço, como a Shopify faz. Entrada inválida volta como
   * `userErrors`; a criação avisa quem escuta, como uma edição.
   */
  #productCreate(input: ProductCreateArgs): Record<string, unknown> {
    const errors: { field: string[]; message: string }[] = [];
    const title = typeof input.title === 'string' ? input.title.trim() : '';
    if (title === '') errors.push({ field: ['title'], message: "Title can't be blank" });
    if (title.length > 255) {
      errors.push({ field: ['title'], message: 'Title is too long (maximum is 255 characters)' });
    }
    const html = typeof input.descriptionHtml === 'string' ? input.descriptionHtml : '';
    if (html.length > this.#maxDescription) {
      errors.push({
        field: ['descriptionHtml'],
        message: `Description is too long (maximum is ${this.#maxDescription} characters)`,
      });
    }
    for (const field of ['title', 'description'] as const) {
      const value = input.seo?.[field];
      if (typeof value === 'string' && value.length > 255) {
        errors.push({
          field: ['seo', field],
          message: `Seo ${field} is too long (maximum is 255 characters)`,
        });
      }
    }
    if ((input.tags ?? []).some((tag) => tag.length > 255)) {
      errors.push({ field: ['tags'], message: 'Tag is too long (maximum is 255 characters)' });
    }
    if (errors.length > 0) return { product: null, userErrors: errors };

    const all = this.store.list();
    const numericId = all.reduce((max, p) => Math.max(max, p.numericId), 0) + 1;
    const nextChild = (pick: (v: FixtureVariant) => number): number =>
      all.reduce((max, p) => p.variants.reduce((m, v) => Math.max(m, pick(v)), max), 0) + 1;
    const taken = new Set(all.map((p) => p.handle));
    const base =
      (input.handle ?? title)
        .toLowerCase()
        .normalize('NFKD')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '') || 'product';
    let handle = base;
    for (let n = 1; taken.has(handle); n += 1) handle = `${base}-${n}`;

    const mangle = this.#mangleNext;
    this.#mangleNext = null;
    const descriptionHtml = reformatHtml(mangle ? mangle(html) : html);
    const at = new Date(this.#now()).toISOString();
    const created: FixtureProduct = {
      numericId,
      handle,
      title,
      status: input.status ?? 'ACTIVE',
      productType: input.productType ?? '',
      vendor: input.vendor ?? this.store.shop.name,
      tags: [...(input.tags ?? [])],
      description: htmlToText(descriptionHtml),
      descriptionHtml,
      createdAt: at,
      updatedAt: at,
      seoTitle: input.seo?.title ?? null,
      seoDescription: input.seo?.description ?? null,
      mediaCount: 0,
      variants: [
        {
          numericId: nextChild((v) => v.numericId),
          inventoryItemNumericId: nextChild((v) => v.inventoryItemNumericId),
          sku: null,
          title: 'Default Title',
          price: '0.00',
          inventoryQuantity: 0,
        },
      ],
    };
    this.store.add(created);
    this.onProductUpdated?.(created);
    return { product: this.#product(created), userErrors: [] };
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
    if (!operation || operation.kind !== Kind.OPERATION_DEFINITION) return 0;
    const mutation = operation.operation === 'mutation';
    const root = mutation ? this.#schema.getMutationType() : this.#schema.getQueryType();
    if (!root) return 0;
    // A Shopify cobra 10 pontos por mutação, além do custo dos campos devolvidos.
    return (
      (mutation ? 10 : 0) +
      selectionCost(this.#schema, operation.selectionSet, root, variables, data)
    );
  }
}

/** A entrada de `productCreate` como o schema a define (só o que a loja falsa entende). */
interface ProductCreateArgs {
  title?: string | null;
  descriptionHtml?: string | null;
  handle?: string | null;
  productType?: string | null;
  vendor?: string | null;
  tags?: string[] | null;
  status?: 'ACTIVE' | 'ARCHIVED' | 'DRAFT' | null;
  seo?: { title?: string | null; description?: string | null } | null;
}

/**
 * O filtro `query` de `products`: a loja falsa só entende `tag:<etiqueta>` (o que o conector usa, ADR-059); qualquer outra
 * expressão não filtra nada, como antes.
 */
function tagFilter(query: unknown): (p: FixtureProduct) => boolean {
  const match = typeof query === 'string' ? /^tag:(['"]?)([^'"]+)\1$/.exec(query.trim()) : null;
  if (!match) return () => true;
  const tag = match[2] as string;
  return (p) => p.tags.includes(tag);
}

/** A entrada de `productUpdate` como o schema a define (só o que a loja falsa entende). */
interface ProductUpdateArgs {
  id?: string | null;
  title?: string | null;
  descriptionHtml?: string | null;
  tags?: string[] | null;
  status?: 'ACTIVE' | 'ARCHIVED' | 'DRAFT' | null;
  seo?: { title?: string | null; description?: string | null } | null;
}

function operationKind(document: DocumentNode): 'query' | 'mutation' | null {
  const op = document.definitions.find((d) => d.kind === Kind.OPERATION_DEFINITION);
  if (!op || op.kind !== Kind.OPERATION_DEFINITION) return null;
  return op.operation === 'mutation' ? 'mutation' : op.operation === 'query' ? 'query' : null;
}

/** Os campos de nível raiz do documento (`products`, `productUpdate`...), sem apelidos. */
function rootFields(document: DocumentNode): string[] {
  const op = document.definitions.find((d) => d.kind === Kind.OPERATION_DEFINITION);
  if (!op || op.kind !== Kind.OPERATION_DEFINITION) return [];
  return op.selectionSet.selections.flatMap((sel) =>
    sel.kind === Kind.FIELD ? [sel.name.value] : [],
  );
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
