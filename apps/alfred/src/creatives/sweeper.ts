/**
 * A varredura do motor de criativos (M5-g): a cada minuto, pede de novo o passo dos vídeos parados (um aviso perdido, um processo que
 * caiu entre gravar e avisar). É um temporizador, não um worker: o que ele faz é enfileirar `creatives.advance` com a chave do vídeo
 * (a fila é `short`, então nunca empilha), e quem anda é o `CreativeJudge`, que trava a linha e relê o estado. Varrer duas vezes, ou
 * em duas instâncias do scheduler, é inofensivo.
 */
import { noopLogger, type Logger } from '../lib/logger';
import type { CreativeJudge } from './judge';

export interface CreativeSweeperOptions {
  judge: CreativeJudge;
  /** Padrão: 60 s. */
  intervalMs?: number;
  logger?: Logger;
}

export class CreativeSweeper {
  readonly #judge: CreativeJudge;
  readonly #intervalMs: number;
  readonly #log: Logger;
  #timer: NodeJS.Timeout | null = null;
  #inFlight: Promise<number> | null = null;

  constructor(options: CreativeSweeperOptions) {
    this.#judge = options.judge;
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

  /** Uma varredura; devolve quantos vídeos foram enfileirados. Chamadas simultâneas se fundem; uma falha vai para o log. */
  runOnce(): Promise<number> {
    this.#inFlight ??= this.#judge
      .sweep()
      .catch((error: unknown) => {
        this.#log.error(
          { err: error },
          'a varredura de criativos falhou; nova tentativa no próximo intervalo',
        );
        return 0;
      })
      .finally(() => {
        this.#inFlight = null;
      });
    return this.#inFlight;
  }
}
