/**
 * O detector FALSO da palavra de ativação (INV-013): sem microfone, sem modelo, sem rede. Só é criado quando o servidor está em modo
 * falso. O teste (de componente e de ponta a ponta) "diz Jarvis" por `globalThis.__homefyWakeFake.trigger()`, que só existe enquanto
 * o detector está ouvindo: é a prova de que a escuta começou e parou quando a tela diz.
 */
import type { WakeDetector, WakeHit } from './detector';

export interface FakeWakeControl {
  /** A palavra foi dita (ou um falso positivo): o controlador abre a chamada. */
  trigger(score?: number): void;
  /** O detector falhou (o microfone caiu, o modelo não carregou). */
  fail(message?: string): void;
  listening(): boolean;
}

declare global {
  var __homefyWakeFake: FakeWakeControl | undefined;
}

export function createFakeWakeDetector(): WakeDetector {
  let handlers: Parameters<WakeDetector['start']>[0] | null = null;
  const control: FakeWakeControl = {
    trigger(score = 0.9) {
      handlers?.onWake({ model: 'fake', score } satisfies WakeHit);
    },
    fail(message = 'o detector falso caiu') {
      handlers?.onError(new Error(message));
    },
    listening: () => handlers !== null,
  };
  return {
    kind: 'fake',
    async start(next) {
      handlers = next;
      globalThis.__homefyWakeFake = control;
    },
    async stop() {
      handlers = null;
      if (globalThis.__homefyWakeFake === control) globalThis.__homefyWakeFake = undefined;
    },
  };
}
