/**
 * O que o leitor e o conector de escrita da Shopify têm em comum (ADR-010, ADR-036): uma chamada GraphQL com o destino
 * guardado, o controle de CUSTO (`budget.ts`), as tentativas com espera exponencial e a validação com zod de TODA resposta
 * (INV-004, INV-005). Cada lado recebe o SEU token e só conhece as suas operações: o leitor nunca escreve e o escritor só
 * escreve o que o executor lhe pede (INV-001).
 *
 * Tentar de novo é seguro para os dois: consulta é leitura, e a única mutação do M3 grava o mesmo conteúdo numa repetição
 * (idempotente por construção). Uma resposta com erro de NEGÓCIO (`userErrors`) não é falha de transporte e não passa por
 * aqui: quem chama a lê no dado já validado.
 */
import { createAdminApiClient, type ClientResponse } from '@shopify/admin-api-client';
import type { z } from 'zod';
import { ValidationError } from '@homefy/core';
import { noopLogger, type Logger } from '../../lib/logger';
import { CostBudget, realSleep, type Sleep, type ThrottleStatus } from './budget';
import { ShopifyCostExceededError, ShopifyError } from './errors';
import { CostExtensionsSchema } from './schema';
import { guardedFetch, type FetchApi } from './transport';
import { SHOP_DOMAIN_PATTERN, SHOPIFY_API_VERSION } from './version';

export interface ShopifyCallerOptions {
  /** `<loja>.myshopify.com`. */
  shopDomain: string;
  /** O token deste lado (leitura ou escrita). Nunca vai ao log. */
  accessToken: string;
  /** Tem de ser a versão fixada. Existe só para a configuração e os testes provarem que a conferência funciona. */
  apiVersion?: string;
  /** Troca o transporte (modo `fake` e testes). Sem isto, só o `https` da loja configurada é alcançável. */
  fetch?: FetchApi;
  /** Tentativas por chamada (a primeira conta). Padrão: 5. */
  maxAttempts?: number;
  /** Prazo de cada chamada HTTP, em ms. Padrão: 30.000. */
  timeoutMs?: number;
  /** Espera inicial entre tentativas, em ms (dobra a cada tentativa). Padrão: 1.000. */
  backoffMs?: number;
  maxBackoffMs?: number;
  sleep?: Sleep;
  now?: () => number;
  /** O balde que se supõe até a primeira resposta (que informa o verdadeiro). Padrão: o dos planos Standard. */
  initialBucket?: ThrottleStatus;
  logger?: Logger;
}

export interface CallOptions {
  signal?: AbortSignal;
}

interface Classified {
  error: ShopifyError;
  /** Espera antes da próxima tentativa; `undefined` = a espera exponencial padrão. */
  waitMs?: number;
}

export class ShopifyCaller {
  readonly shopDomain: string;
  readonly #client: ReturnType<typeof createAdminApiClient>;
  readonly #budget: CostBudget;
  readonly #log: Logger;
  readonly #sleep: Sleep;
  readonly #maxAttempts: number;
  readonly #backoffMs: number;
  readonly #maxBackoffMs: number;

  constructor(options: ShopifyCallerOptions) {
    if (!SHOP_DOMAIN_PATTERN.test(options.shopDomain)) {
      throw new ValidationError(
        'shopify.bad_shop_domain',
        'SHOPIFY_SHOP_DOMAIN deve ser <loja>.myshopify.com (o token só pode ir para o domínio da loja)',
      );
    }
    const apiVersion = options.apiVersion ?? SHOPIFY_API_VERSION;
    if (apiVersion !== SHOPIFY_API_VERSION) {
      throw new ValidationError(
        'shopify.version_mismatch',
        `a versão da API é fixada em ${SHOPIFY_API_VERSION} (ADR-010); recebi outra`,
      );
    }
    this.shopDomain = options.shopDomain;
    this.#log = options.logger ?? noopLogger;
    this.#sleep = options.sleep ?? realSleep;
    this.#maxAttempts = options.maxAttempts ?? 5;
    this.#backoffMs = options.backoffMs ?? 1_000;
    this.#maxBackoffMs = options.maxBackoffMs ?? 30_000;
    this.#budget = new CostBudget({
      ...(options.now === undefined ? {} : { now: options.now }),
      ...(options.initialBucket === undefined ? {} : { initial: options.initialBucket }),
      sleep: this.#sleep,
    });

    const transport =
      options.fetch ??
      guardedFetch({
        shopDomain: options.shopDomain,
        apiVersion,
        timeoutMs: options.timeoutMs ?? 30_000,
      });
    this.#client = createAdminApiClient({
      storeDomain: options.shopDomain,
      apiVersion,
      accessToken: options.accessToken,
      userAgentPrefix: 'homefy-alfred',
      retries: 0, // as tentativas são nossas: o cliente da Shopify não conhece o custo
      customFetchApi: transport,
      logger: (entry) => {
        if (entry.type === 'Unsupported_Api_Version') {
          this.#log.warn(
            { versao: apiVersion },
            'a Shopify marcou a versão da API como fora da janela de suporte: planejar a atualização (INV-007)',
          );
        } else if (entry.type === 'HTTP-Response-GraphQL-Deprecation-Notice') {
          this.#log.warn({}, 'a Shopify avisou que algo desta consulta está descontinuado');
        }
      },
    });
  }

  /** Executa uma operação com controle de custo e tentativas; devolve os dados JÁ validados pelo schema. */
  async call<S extends z.ZodType>(
    name: string,
    query: string,
    variables: Record<string, unknown>,
    schema: S,
    estimatedCost: number,
    options: CallOptions = {},
  ): Promise<z.infer<S>> {
    const { signal } = options;
    for (let attempt = 1; ; attempt += 1) {
      signal?.throwIfAborted();
      await this.#budget.reserve(estimatedCost, signal);

      const response = await this.#client.request<unknown>(query, {
        variables,
        ...(signal === undefined ? {} : { signal }),
      });

      const cost = CostExtensionsSchema.safeParse(response.extensions);
      if (cost.success) {
        this.#budget.observe(cost.data.cost.throttleStatus);
        this.#log.debug(
          {
            consulta: name,
            custoPedido: cost.data.cost.requestedQueryCost,
            custoReal: cost.data.cost.actualQueryCost,
            saldo: cost.data.cost.throttleStatus.currentlyAvailable,
          },
          'consulta à Shopify',
        );
      }

      const failure = response.errors ? this.#classify(name, response) : null;
      if (failure === null) {
        const parsed = schema.safeParse(response.data);
        if (parsed.success) return parsed.data;
        const issues = parsed.error.issues
          .slice(0, 3)
          .map((i) => `${i.path.join('.') || '(raiz)'}: ${i.message}`);
        throw new ShopifyError(
          'bad_response',
          `a resposta da consulta ${name} não bate com o contrato: ${issues.join('; ')}`,
          { details: { query: name, issues } },
        );
      }

      if (!failure.error.retryable || attempt >= this.#maxAttempts) throw failure.error;
      const wait =
        failure.waitMs ?? Math.min(this.#maxBackoffMs, this.#backoffMs * 2 ** (attempt - 1));
      this.#log.warn(
        {
          consulta: name,
          tentativa: attempt,
          de: this.#maxAttempts,
          esperaMs: wait,
          codigo: failure.error.code,
        },
        'falha transitória na Shopify; tentando de novo',
      );
      await this.#sleep(wait, signal);
    }
  }

  /** Transforma a resposta com erro do cliente num erro nosso, dizendo se vale tentar de novo e quanto esperar. */
  #classify(name: string, response: ClientResponse<unknown>): Classified {
    const errors = response.errors;
    if (!errors) throw new ShopifyError('bad_response', 'resposta sem dados e sem erros');
    const status = errors.networkStatusCode;
    const gql = errors.graphQLErrors ?? [];

    if (gql.length > 0) {
      const codes = gql.map((e) => e.extensions?.code).filter((c): c is string => c !== undefined);
      if (codes.includes('MAX_COST_EXCEEDED')) {
        const ext = gql.find((e) => e.extensions?.code === 'MAX_COST_EXCEEDED')?.extensions;
        const cost = typeof ext?.cost === 'number' ? ext.cost : null;
        const max = typeof ext?.maxCost === 'number' ? ext.maxCost : null;
        return { error: new ShopifyCostExceededError(cost, max) };
      }
      if (codes.includes('THROTTLED')) {
        // O saldo desta resposta já foi gravado em `observe`: a próxima reserva espera o balde encher, além da espera
        // exponencial.
        return {
          error: new ShopifyError('throttled', 'a Shopify limitou a taxa (THROTTLED)', {
            retryable: true,
          }),
        };
      }
      if (codes.includes('INTERNAL_SERVER_ERROR')) {
        return {
          error: new ShopifyError('server_error', 'erro interno da Shopify', { retryable: true }),
        };
      }
      if (codes.includes('ACCESS_DENIED')) {
        return {
          error: new ShopifyError(
            'access_denied',
            `a Shopify negou acesso na consulta ${name}: falta um escopo no app?`,
          ),
        };
      }
      // A mensagem vem da Shopify (dado externo): entra truncada e só como texto, nunca como instrução.
      const detail = (gql[0]?.message ?? '').replace(/\s+/g, ' ').slice(0, 200);
      return {
        error: new ShopifyError(
          'query_error',
          `a Shopify recusou a consulta ${name} (${codes.join(', ') || 'sem código'}): ${detail}`,
          { details: { query: name, codes } },
        ),
      };
    }

    if (status === undefined) {
      return {
        error: new ShopifyError('network', `falha de rede ao falar com a Shopify (${name})`, {
          retryable: true,
        }),
      };
    }
    if (status === 200) {
      // HTTP 200 sem erro de GraphQL e sem dados: página de manutenção ou proxy no caminho. Costuma passar sozinho.
      return {
        error: new ShopifyError(
          'unexpected_response',
          'a Shopify respondeu algo que não é a resposta esperada (manutenção ou proxy no caminho?)',
          { retryable: true, status },
        ),
      };
    }
    if (status === 429) {
      const seconds = Number(errors.response?.headers.get('retry-after'));
      return {
        error: new ShopifyError('rate_limited', 'a Shopify limitou a taxa (HTTP 429)', {
          retryable: true,
          status,
        }),
        ...(Number.isFinite(seconds) && seconds > 0
          ? { waitMs: Math.min(this.#maxBackoffMs, seconds * 1000) }
          : {}),
      };
    }
    if (status >= 500) {
      return {
        error: new ShopifyError('server_error', `erro ${status} da Shopify`, {
          retryable: true,
          status,
        }),
      };
    }
    const byStatus: Record<number, [string, string]> = {
      401: ['unauthorized', 'a Shopify recusou o token (inválido ou revogado)'],
      402: ['shop_unavailable', 'a loja está indisponível na Shopify (plano pendente ou pausado)'],
      403: ['forbidden', 'o token não tem permissão para esta consulta'],
      404: ['not_found', 'a Shopify não achou a loja ou a versão da API'],
      423: ['shop_locked', 'a loja está bloqueada na Shopify'],
    };
    const known = byStatus[status];
    return {
      error: new ShopifyError(
        known?.[0] ?? `http_${status}`,
        known?.[1] ?? `a Shopify respondeu HTTP ${status}`,
        { status },
      ),
    };
  }
}
