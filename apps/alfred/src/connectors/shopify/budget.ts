/**
 * Controle de custo da GraphQL Admin API (IMPLEMENTATION.md §10.2). A Shopify limita por "balde": cada consulta
 * gasta pontos, o balde enche a `restoreRate` pontos por segundo até `maximumAvailable`, e cada resposta traz o saldo em
 * `extensions.cost.throttleStatus`. Pedir com o balde vazio devolve `THROTTLED`; por isso o conector ESPERA o saldo
 * cobrir o custo estimado da próxima consulta antes de pedir.
 *
 * Puro: o relógio e o `sleep` entram por parâmetro, e os testes andam no tempo sem esperar.
 */
import { ShopifyCostExceededError } from './errors';

export interface ThrottleStatus {
  maximumAvailable: number;
  currentlyAvailable: number;
  /** Pontos devolvidos ao balde por segundo. */
  restoreRate: number;
}

/** O balde dos planos "Standard" (Basic, Grow, Advanced a partir de 1.000): vale até a primeira resposta chegar. */
export const STANDARD_BUCKET: ThrottleStatus = {
  maximumAvailable: 1000,
  currentlyAvailable: 1000,
  restoreRate: 100,
};

export type Sleep = (ms: number, signal?: AbortSignal) => Promise<void>;

export const realSleep: Sleep = (ms, signal) =>
  new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = (): void => {
      clearTimeout(timer);
      reject(signal?.reason);
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });

export interface CostBudgetOptions {
  now?: () => number;
  sleep?: Sleep;
  initial?: ThrottleStatus;
}

export class CostBudget {
  readonly #now: () => number;
  readonly #sleep: Sleep;
  #status: ThrottleStatus;
  #observedAt: number;

  constructor(options: CostBudgetOptions = {}) {
    this.#now = options.now ?? Date.now;
    this.#sleep = options.sleep ?? realSleep;
    this.#status = { ...(options.initial ?? STANDARD_BUCKET) };
    this.#observedAt = this.#now();
  }

  /** Grava o saldo que a Shopify acabou de informar (vale mais do que qualquer conta nossa). */
  observe(status: ThrottleStatus): void {
    this.#status = { ...status };
    this.#observedAt = this.#now();
  }

  /** Pontos disponíveis agora, contando o que o balde já devolveu desde a última leitura. */
  available(): number {
    const elapsedSeconds = Math.max(0, this.#now() - this.#observedAt) / 1000;
    return Math.min(
      this.#status.maximumAvailable,
      this.#status.currentlyAvailable + this.#status.restoreRate * elapsedSeconds,
    );
  }

  get capacity(): number {
    return this.#status.maximumAvailable;
  }

  /**
   * Espera o saldo cobrir `cost` e o reserva (desconta já, para duas chamadas seguidas não contarem o mesmo saldo).
   * Devolve quanto esperou, em ms. Um custo maior que o balde inteiro nunca caberia: lança `ShopifyCostExceededError`, e quem chama pede menos.
   */
  async reserve(cost: number, signal?: AbortSignal): Promise<number> {
    if (cost > this.#status.maximumAvailable) {
      throw new ShopifyCostExceededError(cost, this.#status.maximumAvailable);
    }
    const missing = cost - this.available();
    let waited = 0;
    if (missing > 0) {
      const rate = this.#status.restoreRate;
      waited = rate > 0 ? Math.ceil((missing / rate) * 1000) : 1000;
      await this.#sleep(waited, signal);
    }
    // Daqui em diante o saldo conhecido é o de agora menos o que vamos gastar.
    this.#status = {
      ...this.#status,
      currentlyAvailable: Math.max(0, this.available() - cost),
    };
    this.#observedAt = this.#now();
    return waited;
  }
}
