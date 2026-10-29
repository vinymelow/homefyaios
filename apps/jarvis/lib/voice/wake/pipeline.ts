/**
 * O detector da palavra de ativação, como o openWakeWord o faz (M12; ADR-054 ponto 3), em três modelos ONNX encadeados, todos LOCAIS
 * (servidos pela própria app em `/wake-word/models/`, sem rede nem custo):
 *
 *   1. `melspectrogram.onnx`: 1280 amostras (80 ms a 16 kHz, na escala de int16) → 5 quadros de 32 bandas mel, transformados em `x/10 + 2`
 *      (a mesma correção que o openWakeWord aplica para o modelo ONNX se aproximar do `speech_embedding` do Google);
 *   2. `embedding_model.onnx`: uma janela de 76 quadros mel → um vetor de 96 traços; a cada 8 quadros novos (80 ms) sai um vetor;
 *   3. `hey_jarvis_v0.1.onnx`: os últimos 16 vetores (1,28 s) → a pontuação, de 0 a 1, de "hey Jarvis" ter sido dito.
 *
 * Esta classe é a PARTE PURA: recebe quadros de áudio e devolve pontuações; quem roda os modelos é o `ModelRunner` injetado (o de
 * verdade carrega o `onnxruntime-web`; o teste usa um de mentira ou o de verdade em Node). Nenhum áudio é guardado: os quadros são
 * consumidos e descartados.
 */

export const FRAME_SAMPLES = 1280;
export const SAMPLE_RATE = 16_000;
export const MEL_BANDS = 32;
export const MEL_FRAMES_PER_CHUNK = 5;
export const EMBEDDING_WINDOW_FRAMES = 76;
export const EMBEDDING_STEP_FRAMES = 8;
export const EMBEDDING_SIZE = 96;
export const SCORE_WINDOW = 16;

export interface ModelRunner {
  /** 1280 amostras na escala de int16 → `MEL_FRAMES_PER_CHUNK × MEL_BANDS` valores, linha a linha. */
  mel(frame: Float32Array): Promise<Float32Array>;
  /** `EMBEDDING_WINDOW_FRAMES × MEL_BANDS` valores → `EMBEDDING_SIZE` traços. */
  embed(window: Float32Array): Promise<Float32Array>;
  /** `SCORE_WINDOW × EMBEDDING_SIZE` traços → a pontuação de 0 a 1. */
  score(features: Float32Array): Promise<number>;
  close(): Promise<void>;
}

/** O áudio do navegador vem em [-1, 1]; o openWakeWord espera a escala de int16. */
export function toInt16Scale(frame: Float32Array): Float32Array {
  const out = new Float32Array(frame.length);
  for (let i = 0; i < frame.length; i += 1) {
    const v = frame[i] as number;
    out[i] = Math.max(-1, Math.min(1, v)) * 32_767;
  }
  return out;
}

export class WakePipeline {
  readonly #runner: ModelRunner;
  /** Os quadros mel ainda não consumidos por uma janela de embedding (`MEL_BANDS` valores cada). */
  #mel: Float32Array[] = [];
  /** Os últimos `SCORE_WINDOW` vetores de traços, do mais antigo ao mais novo. */
  readonly #features: Float32Array[] = [];
  #busy = false;

  constructor(runner: ModelRunner) {
    this.#runner = runner;
    for (let i = 0; i < SCORE_WINDOW; i += 1) this.#features.push(new Float32Array(EMBEDDING_SIZE));
  }

  /** Esta chamada ainda está rodando os modelos (o próximo quadro deve ser descartado, não acumulado: o detector não atrasa). */
  get busy(): boolean {
    return this.#busy;
  }

  /**
   * Um quadro de 1280 amostras na escala de int16. Devolve as pontuações produzidas (zero ou uma por quadro, raramente mais), ou `[]`
   * enquanto a janela de 76 quadros mel ainda não fechou.
   */
  async push(frame: Float32Array): Promise<number[]> {
    if (frame.length !== FRAME_SAMPLES) {
      throw new Error(`o quadro precisa ter ${FRAME_SAMPLES} amostras, veio ${frame.length}`);
    }
    this.#busy = true;
    try {
      const mel = await this.#runner.mel(frame);
      const frames = Math.floor(mel.length / MEL_BANDS);
      for (let f = 0; f < frames; f += 1) {
        const row = new Float32Array(MEL_BANDS);
        for (let b = 0; b < MEL_BANDS; b += 1) row[b] = (mel[f * MEL_BANDS + b] as number) / 10 + 2;
        this.#mel.push(row);
      }
      const scores: number[] = [];
      while (this.#mel.length >= EMBEDDING_WINDOW_FRAMES) {
        const window = new Float32Array(EMBEDDING_WINDOW_FRAMES * MEL_BANDS);
        for (let f = 0; f < EMBEDDING_WINDOW_FRAMES; f += 1) {
          window.set(this.#mel[f] as Float32Array, f * MEL_BANDS);
        }
        const embedding = await this.#runner.embed(window);
        this.#features.shift();
        this.#features.push(embedding);
        const features = new Float32Array(SCORE_WINDOW * EMBEDDING_SIZE);
        for (let i = 0; i < SCORE_WINDOW; i += 1) {
          features.set(this.#features[i] as Float32Array, i * EMBEDDING_SIZE);
        }
        scores.push(await this.#runner.score(features));
        this.#mel.splice(0, EMBEDDING_STEP_FRAMES);
      }
      return scores;
    } finally {
      this.#busy = false;
    }
  }

  /** Esquece o passado (ao retomar a escuta depois de uma chamada): a próxima pontuação não mistura o que foi dito antes. */
  reset(): void {
    this.#mel = [];
    for (let i = 0; i < SCORE_WINDOW; i += 1) this.#features[i] = new Float32Array(EMBEDDING_SIZE);
  }

  async close(): Promise<void> {
    await this.#runner.close();
  }
}

/**
 * A decisão "ouviu a palavra": a pontuação passa do limiar e a última detecção já esfriou. Pura, para o teste e para o detector.
 * `threshold` é o do openWakeWord (0,5); o `cooldownMs` evita duas chamadas pela mesma palavra.
 */
export interface Trigger {
  threshold: number;
  cooldownMs: number;
  lastHitAt: number | null;
}

export const DEFAULT_TRIGGER: Omit<Trigger, 'lastHitAt'> = { threshold: 0.5, cooldownMs: 2_000 };

export function shouldWake(trigger: Trigger, score: number, now: number): boolean {
  if (score < trigger.threshold) return false;
  if (trigger.lastHitAt !== null && now - trigger.lastHitAt < trigger.cooldownMs) return false;
  return true;
}
