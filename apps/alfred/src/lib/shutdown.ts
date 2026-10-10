/**
 * Encerramento limpo por SIGTERM/SIGINT, instalado ANTES de a inicialização começar. Um sinal que chega durante o
 * boot (o orquestrador reiniciando o contêiner, por exemplo) não pode matar o processo sem limpeza: o pedido fica
 * guardado e a parada roda assim que o processo termina de subir. Se a parada passar do prazo, sai à força.
 */
import type { Logger } from './logger';

export interface Shutdown {
  /** Informa como parar o processo. Se um sinal já chegou, a parada começa agora. */
  arm(stop: () => Promise<void>): void;
  /** O logger só existe depois de a configuração ser lida. */
  useLogger(logger: Logger): void;
}

export function installShutdown(options: { graceMs: number }): Shutdown {
  let logger: Logger | null = null;
  let stop: (() => Promise<void>) | null = null;
  let requested: string | null = null;
  let running = false;

  const run = (): void => {
    if (running || !stop || !requested) return;
    running = true;
    logger?.info({ signal: requested }, 'encerrando');
    stop()
      .then(() => process.exit(0))
      .catch((err: unknown) => {
        logger?.error({ err }, 'falha ao encerrar');
        process.exit(1);
      });
  };

  const onSignal = (signal: string): void => {
    if (requested) return;
    requested = signal;
    const force = setTimeout(() => {
      logger?.error({}, 'encerramento passou do prazo; saindo à força');
      process.exit(1);
    }, options.graceMs);
    force.unref();
    run();
  };
  process.once('SIGTERM', () => onSignal('SIGTERM'));
  process.once('SIGINT', () => onSignal('SIGINT'));

  return {
    arm(fn) {
      stop = fn;
      run();
    },
    useLogger(l) {
      logger = l;
    },
  };
}
