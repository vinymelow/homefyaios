/**
 * O detector REAL da palavra de ativação (M12; ADR-054 ponto 3): o microfone a 16 kHz, um AudioWorklet (`/wake-word/pcm-worklet.js`, servido
 * pela app) que junta o áudio em quadros de 1280 amostras, e o `WakePipeline` sobre os três modelos ONNX no `onnxruntime-web`. Tudo local:
 * nenhuma rede antes de a palavra ser dita, nenhum áudio guardado (cada quadro é consumido e descartado). Este módulo e o `onnxruntime-web`
 * só são carregados quando o dono liga a escuta.
 *
 * Quando um quadro chega com os modelos ainda ocupados com o anterior, ele é descartado: o detector nunca atrasa nem acumula memória.
 * Depois de uma detecção, o pipeline é zerado e a palavra tem de ser dita de novo.
 */
import type { WakeDetector } from './detector';
import { createOnnxRunner, WAKE_MODEL_NAME, type OrtLike } from './onnx-runner';
import {
  DEFAULT_TRIGGER,
  FRAME_SAMPLES,
  SAMPLE_RATE,
  shouldWake,
  toInt16Scale,
  WakePipeline,
  type Trigger,
} from './pipeline';

export const WORKLET_URL = '/wake-word/pcm-worklet.js';
export const MODELS_URL = '/wake-word/models/';
export const ORT_URL = '/wake-word/ort/';

export interface OnnxDetectorOptions {
  /** O teste troca o carregador do runtime (o real precisa de WASM e de microfone). */
  loadOrt?: () => Promise<OrtLike>;
  getUserMedia?: (constraints: MediaStreamConstraints) => Promise<MediaStream>;
  trigger?: Omit<Trigger, 'lastHitAt'>;
  now?: () => number;
}

const loadOrtDefault = async (): Promise<OrtLike> =>
  (await import('onnxruntime-web/wasm')) as unknown as OrtLike;

export function createOnnxWakeDetector(options: OnnxDetectorOptions = {}): WakeDetector {
  let context: AudioContext | null = null;
  let stream: MediaStream | null = null;
  let node: AudioWorkletNode | null = null;
  let pipeline: WakePipeline | null = null;
  let stopped = false;
  const trigger: Trigger = { ...(options.trigger ?? DEFAULT_TRIGGER), lastHitAt: null };
  const now = options.now ?? (() => performance.now());

  async function release(): Promise<void> {
    node?.port.close();
    node?.disconnect();
    node = null;
    for (const track of stream?.getTracks() ?? []) track.stop();
    stream = null;
    const ctx = context;
    context = null;
    if (ctx !== null) await ctx.close().catch(() => undefined);
    const p = pipeline;
    pipeline = null;
    if (p !== null) await p.close().catch(() => undefined);
  }

  return {
    kind: 'onnx',
    async start(handlers) {
      stopped = false;
      try {
        const ort = await (options.loadOrt ?? loadOrtDefault)();
        const runner = await createOnnxRunner({
          ort,
          modelsUrl: MODELS_URL,
          wasmPaths: ORT_URL,
          worker: true,
        });
        pipeline = new WakePipeline(runner);
        // Pede o microfone só depois de os modelos estarem prontos: um modelo que não carrega não deixa o microfone aberto à toa.
        const getUserMedia =
          options.getUserMedia ??
          ((c: MediaStreamConstraints) => navigator.mediaDevices.getUserMedia(c));
        stream = await getUserMedia({
          audio: {
            channelCount: 1,
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
          video: false,
        });
        context = new AudioContext({ sampleRate: SAMPLE_RATE });
        await context.audioWorklet.addModule(WORKLET_URL);
        node = new AudioWorkletNode(context, 'homefy-pcm-frames', {
          numberOfInputs: 1,
          numberOfOutputs: 0,
          processorOptions: { frameSamples: FRAME_SAMPLES },
        });
        node.port.onmessage = (event: MessageEvent<Float32Array>) => {
          const p = pipeline;
          if (stopped || p === null || p.busy) return; // descarta em vez de acumular
          void p
            .push(toInt16Scale(event.data))
            .then((scores) => {
              for (const score of scores) {
                const at = now();
                if (!shouldWake(trigger, score, at)) continue;
                trigger.lastHitAt = at;
                p.reset();
                handlers.onWake({ model: WAKE_MODEL_NAME, score });
              }
            })
            .catch((error: unknown) => {
              handlers.onError(error instanceof Error ? error : new Error('o detector falhou'));
            });
        };
        context.createMediaStreamSource(stream).connect(node);
        if (context.state === 'suspended') await context.resume();
      } catch (error) {
        await release();
        throw error instanceof Error ? error : new Error('não consegui ligar a escuta');
      }
    },
    async stop() {
      stopped = true;
      await release();
    },
  };
}
