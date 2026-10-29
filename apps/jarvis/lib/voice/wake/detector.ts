/**
 * A PORTA do detector da palavra de ativação (M12; ADR-054 ponto 3; INV-013), como o `VoiceTransport`: a tela não sabe se ouve o
 * microfone de verdade (openWakeWord em WASM) ou o detector falso dos testes. O falso só é escolhido quando o servidor está em modo
 * falso (`channels.voice.mode === 'fake'`), o mesmo critério do transporte da voz. O real é carregado sob demanda, fora da primeira carga.
 */

export interface WakeHit {
  /** O modelo que detectou (vai ao Ledger em `voice.wake`; nunca áudio). */
  model: string;
  /** A pontuação de 0 a 1. */
  score: number;
}

export interface WakeDetector {
  readonly kind: 'onnx' | 'fake';
  /** Abre o microfone e começa a ouvir; `onWake` é chamado a cada detecção (o controlador decide o que fazer). */
  start(handlers: { onWake(hit: WakeHit): void; onError(error: Error): void }): Promise<void>;
  /** Para de ouvir e solta o microfone. Idempotente. */
  stop(): Promise<void>;
}

export type WakeDetectorFactory = (mode: 'real' | 'fake') => Promise<WakeDetector>;

export const createWakeDetector: WakeDetectorFactory = async (mode) => {
  if (mode === 'fake') return (await import('./fake-detector')).createFakeWakeDetector();
  return (await import('./onnx-detector')).createOnnxWakeDetector();
};
