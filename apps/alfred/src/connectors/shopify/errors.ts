/**
 * Erros do conector da Shopify. O `code` é estável (vai para o log e para o evento `health.degraded`); `retryable`
 * diz à fila e ao laço de tentativas se vale a pena tentar de novo. As mensagens nunca repetem o conteúdo recebido
 * da Shopify (dado não confiável, INV-004) nem o token (INV-008).
 */
import { ExternalServiceError, type ErrorOptions } from '@homefy/core';

export class ShopifyError extends ExternalServiceError {
  constructor(
    code: string,
    message: string,
    options: ErrorOptions & { retryable?: boolean; status?: number } = {},
  ) {
    super('shopify', message, {
      code: `shopify.${code}`,
      retryable: options.retryable ?? false,
      ...(options.cause === undefined ? {} : { cause: options.cause }),
      details: {
        ...options.details,
        ...(options.status === undefined ? {} : { status: options.status }),
      },
    });
  }
}

/** A consulta pediu mais pontos do que a Shopify aceita por consulta (1.000): é preciso pedir menos. */
export class ShopifyCostExceededError extends ShopifyError {
  readonly requestedCost: number | null;
  readonly maxCost: number | null;

  constructor(requestedCost: number | null, maxCost: number | null) {
    super(
      'cost_exceeded',
      `a consulta custa ${requestedCost ?? '?'} pontos e o teto por consulta é ${maxCost ?? '?'}`,
      { details: { requestedCost, maxCost } },
    );
    this.requestedCost = requestedCost;
    this.maxCost = maxCost;
  }
}

export const isShopifyError = (e: unknown): e is ShopifyError => e instanceof ShopifyError;
