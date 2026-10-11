/**
 * A varredura de prazos do motor de políticas (ADR-033, item 4): a cada minuto vence as propostas que esperam o dono ou a
 * execução além do prazo. É um temporizador, não um worker: o que ele chama (`expireDue`) trava as linhas com `SKIP LOCKED` e
 * não faz nada além de marcar `expired` e avisar (INV-011: passou do prazo, nada acontece), então varrer duas vezes, ou em
 * duas instâncias da API, é inofensivo.
 */
import { noopLogger, type Logger } from '../lib/logger';
import type { PolicyEngine } from './engine';

export interface PolicySweeperOptions {
  engine: PolicyEngine;
  /** Padrão: 60 s. */
  intervalMs?: number;
  logger?: Logger;
}

export class PolicySweeper {
  readonly #engine: PolicyEngine;
  readonly #intervalMs: number;
  readonly #log: Logger;
  #timer: NodeJS.Timeout | null = null;
  #inFlight: Promise<number> | null = null;

  constructor(options: PolicySweeperOptions) {
    this.#engine = options.engine;
    this.#intervalMs = options.intervalMs ?? 60_000;
    this.#log = options.logger ?? noopLogger;
  }

  start(): void {
    if (this.#timer) return;
    this.#timer = setInterval(() => void this.runOnce().catch(() => undefined), this.#intervalMs);
    this.#timer.unref();
  }

  async stop(): Promise<void> {
    if (this.#timer) clearInterval(this.#timer);
    this.#timer = null;
    await this.#inFlight?.catch(() => undefined);
  }

  /** Uma varredura. Chamadas simultâneas se fundem numa só; uma falha vai para o log e não derruba o processo. */
  runOnce(): Promise<number> {
    this.#inFlight ??= this.#engine
      .expireDue()
      .catch((error: unknown) => {
        this.#log.error(
          { err: error },
          'a varredura de prazos das propostas falhou; nova tentativa no próximo intervalo',
        );
        return 0;
      })
      .finally(() => {
        this.#inFlight = null;
      });
    return this.#inFlight;
  }
}
