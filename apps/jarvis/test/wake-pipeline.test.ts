/**
 * O detector local da palavra (M12; ADR-054 ponto 3): a cadeia mel → embedding → pontuação, como o openWakeWord a faz.
 *   - a parte PURA (`WakePipeline`) com um `ModelRunner` de mentira: janelas de 76 quadros, passo de 8, 16 vetores por pontuação;
 *   - os três modelos ONNX de verdade, vendidos em `public/wake-word/models/`, no `onnxruntime-web` em Node (WASM): carregam, têm as formas
 *     esperadas e o silêncio NÃO acorda o Jarvis. A precisão com voz real (sotaque, falsos positivos) só se mede no navegador do dono.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createOnnxRunner, MODEL_FILES, type OrtLike } from '@/lib/voice/wake/onnx-runner';
import {
  DEFAULT_TRIGGER,
  EMBEDDING_SIZE,
  EMBEDDING_WINDOW_FRAMES,
  FRAME_SAMPLES,
  MEL_BANDS,
  MEL_FRAMES_PER_CHUNK,
  SCORE_WINDOW,
  shouldWake,
  toInt16Scale,
  WakePipeline,
  type ModelRunner,
} from '@/lib/voice/wake/pipeline';

const MODELS_DIR = join(import.meta.dirname, '..', 'public', 'wake-word', 'models');

/** Um runner que anota as formas que recebe e devolve valores conhecidos. */
function stubRunner(scoreOf: (features: Float32Array) => number) {
  const calls = { mel: 0, embed: 0, score: 0 };
  const windows: number[] = [];
  const runner: ModelRunner = {
    async mel(frame) {
      calls.mel += 1;
      expect(frame.length).toBe(FRAME_SAMPLES);
      // 5 quadros, cada banda com o valor do quadro (para seguir a ordem das linhas).
      const out = new Float32Array(MEL_FRAMES_PER_CHUNK * MEL_BANDS);
      for (let f = 0; f < MEL_FRAMES_PER_CHUNK; f += 1) {
        for (let b = 0; b < MEL_BANDS; b += 1)
          out[f * MEL_BANDS + b] = (calls.mel * 10 + f - 2) * 10;
      }
      return out;
    },
    async embed(window) {
      calls.embed += 1;
      expect(window.length).toBe(EMBEDDING_WINDOW_FRAMES * MEL_BANDS);
      windows.push(window[0] as number);
      return new Float32Array(EMBEDDING_SIZE).fill(calls.embed);
    },
    async score(features) {
      calls.score += 1;
      expect(features.length).toBe(SCORE_WINDOW * EMBEDDING_SIZE);
      return scoreOf(features);
    },
    async close() {},
  };
  return { runner, calls, windows };
}

const frame = (): Float32Array => new Float32Array(FRAME_SAMPLES);

describe('a cadeia pura', () => {
  it('a janela de 76 quadros fecha no 16º quadro de 80 ms e, dali em diante, cada quadro (5 mel, passo 8) rende cerca de uma pontuação', async () => {
    const { runner, calls } = stubRunner(() => 0.1);
    const pipeline = new WakePipeline(runner);
    const scores: number[][] = [];
    for (let i = 0; i < 20; i += 1) scores.push(await pipeline.push(frame()));
    // 15 quadros × 5 = 75 mel (< 76): nada; o 16º fecha a primeira janela.
    expect(scores.slice(0, 15).every((s) => s.length === 0)).toBe(true);
    expect(scores[15]).toEqual([0.1]);
    expect(calls.embed).toBeGreaterThanOrEqual(3);
    expect(calls.score).toBe(calls.embed);
    expect(pipeline.busy).toBe(false);
  });

  it('a transformação do mel é x/10 + 2, aplicada a cada valor antes da janela', async () => {
    const { runner, windows } = stubRunner(() => 0);
    const pipeline = new WakePipeline(runner);
    for (let i = 0; i < 16; i += 1) await pipeline.push(frame());
    // O primeiro quadro mel da primeira chamada vale (1*10 + 0 - 2) * 10 = 80 → 80/10 + 2 = 10.
    expect(windows[0]).toBe(10);
  });

  it('as 16 últimas embeddings entram na pontuação, da mais antiga à mais nova; reset esquece tudo', async () => {
    let last: Float32Array | null = null;
    const { runner } = stubRunner((features) => {
      last = features;
      return 0;
    });
    const pipeline = new WakePipeline(runner);
    for (let i = 0; i < 16; i += 1) await pipeline.push(frame());
    const seen = last as unknown as Float32Array;
    // Antes da primeira embedding, os vetores são zero; a última posição é a embedding mais nova (1).
    expect(seen[0]).toBe(0);
    expect(seen[(SCORE_WINDOW - 1) * EMBEDDING_SIZE]).toBe(1);
    pipeline.reset();
    expect(await pipeline.push(frame())).toEqual([]);
  });

  it('um quadro de tamanho errado é erro (o worklet manda sempre 1280)', async () => {
    const { runner } = stubRunner(() => 0);
    await expect(new WakePipeline(runner).push(new Float32Array(512))).rejects.toThrow(/1280/);
  });

  it('o áudio do navegador ([-1, 1]) vira a escala de int16 que o openWakeWord espera, com corte', () => {
    expect([...toInt16Scale(new Float32Array([0, 0.5, -1, 2]))]).toEqual([
      0, 16_383.5, -32_767, 32_767,
    ]);
  });

  it('acorda só acima do limiar e fora do esfriamento', () => {
    const trigger = { ...DEFAULT_TRIGGER, lastHitAt: null };
    expect(shouldWake(trigger, 0.49, 0)).toBe(false);
    expect(shouldWake(trigger, 0.5, 0)).toBe(true);
    expect(shouldWake({ ...trigger, lastHitAt: 0 }, 0.9, 1_000)).toBe(false);
    expect(shouldWake({ ...trigger, lastHitAt: 0 }, 0.9, 2_000)).toBe(true);
  });
});

describe('os modelos de verdade, no onnxruntime-web em Node', () => {
  it('carregam dos arquivos vendidos, têm as formas do openWakeWord e o silêncio não acorda o Jarvis', async () => {
    const ort = (await import('onnxruntime-web/wasm')) as unknown as OrtLike;
    const models = {
      mel: new Uint8Array(readFileSync(join(MODELS_DIR, MODEL_FILES.mel))),
      embedding: new Uint8Array(readFileSync(join(MODELS_DIR, MODEL_FILES.embedding))),
      wake: new Uint8Array(readFileSync(join(MODELS_DIR, MODEL_FILES.wake))),
    };
    const runner = await createOnnxRunner({ ort, models, worker: false });
    const mel = await runner.mel(toInt16Scale(frame()));
    expect(mel.length).toBe(MEL_FRAMES_PER_CHUNK * MEL_BANDS);
    const embedding = await runner.embed(new Float32Array(EMBEDDING_WINDOW_FRAMES * MEL_BANDS));
    expect(embedding.length).toBe(EMBEDDING_SIZE);

    const pipeline = new WakePipeline(runner);
    const scores: number[] = [];
    // 2 s de silêncio e 2 s de ruído branco baixo: nenhum deve passar do limiar.
    for (let i = 0; i < 25; i += 1) scores.push(...(await pipeline.push(toInt16Scale(frame()))));
    let seed = 7;
    const noise = (): Float32Array => {
      const out = new Float32Array(FRAME_SAMPLES);
      for (let i = 0; i < out.length; i += 1) {
        seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
        out[i] = (seed / 2_147_483_648 - 0.5) * 0.02;
      }
      return out;
    };
    for (let i = 0; i < 25; i += 1) scores.push(...(await pipeline.push(toInt16Scale(noise()))));
    expect(scores.length).toBeGreaterThan(20);
    for (const score of scores) {
      expect(score).toBeGreaterThanOrEqual(0);
      expect(score).toBeLessThan(DEFAULT_TRIGGER.threshold);
    }
    await pipeline.close();
  }, 60_000);
});
