/**
 * A varredura do orquestrador (§7.3, terceiro gatilho): a cada minuto, reencontra as execuções paradas (um evento perdido, um
 * processo que caiu entre gravar e avisar) e confere o SLA. É um temporizador, não um worker: o que ele chama (`sweep`)
 * é `advance`, que respeita o kill switch e trava a linha da execução, então varrer duas vezes, ou em duas instâncias do
 * scheduler, é inofensivo.
 */
import { noopLogger, type Logger } from '../lib/logger';
import type { Orchestrator, SweepResult } from './engine';

export interface SweeperOptions {
  orchestrator: Orchestrator;
  /** Padrão: 60 s (§7.3). */
  intervalMs?: number;
  logger?: Logger;
}

export class Sweeper {
  readonly #orchestrator: Orchestrator;
  readonly #intervalMs: number;
  readonly #log: Logger;
  #timer: NodeJS.Timeout | null = null;
  #inFlight: Promise<SweepResult> | null = null;

  constructor(options: SweeperOptions) {
    this.#orchestrator = options.orchestrator;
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
  runOnce(): Promise<SweepResult> {
    this.#inFlight ??= this.#orchestrator
      .sweep()
      .catch((error: unknown) => {
        this.#log.error(
          { err: error },
          'a varredura de execuções falhou; nova tentativa no próximo intervalo',
        );
        return { advanced: 0, failed: 1 };
      })
      .finally(() => {
        this.#inFlight = null;
      });
    return this.#inFlight;
  }
}
