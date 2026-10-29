/**
 * O `ModelRunner` de verdade: os três modelos do openWakeWord no `onnxruntime-web` (WASM), carregados dos arquivos que a própria app
 * serve (`/wake-word/models/*.onnx`; o runtime em `/wake-word/ort/`, copiado do pacote no build: nenhum CDN de terceiros, CSP `'self'`).
 * Este módulo só é importado sob demanda, quando o dono liga a escuta: nenhum byte dele entra na primeira carga.
 *
 * `ort` chega injetado (o navegador importa `onnxruntime-web/wasm`; o teste em Node passa o mesmo módulo) para a montagem das sessões
 * ser testável contra os modelos de verdade sem navegador.
 */
import {
  EMBEDDING_SIZE,
  EMBEDDING_WINDOW_FRAMES,
  FRAME_SAMPLES,
  MEL_BANDS,
  SCORE_WINDOW,
  type ModelRunner,
} from './pipeline';

/** O pedaço do `onnxruntime-web` que se usa (para não acoplar o tipo ao pacote inteiro). */
export interface OrtLike {
  env: { wasm: { wasmPaths?: string | object; numThreads?: number; proxy?: boolean } };
  Tensor: new (type: 'float32', data: Float32Array, dims: readonly number[]) => OrtTensor;
  InferenceSession: {
    create(
      model: string | Uint8Array | ArrayBufferLike,
      options?: { executionProviders?: string[] },
    ): Promise<OrtSession>;
  };
}
export interface OrtTensor {
  readonly data: ArrayLike<number>;
}
export interface OrtSession {
  readonly inputNames: readonly string[];
  readonly outputNames: readonly string[];
  run(feeds: Record<string, OrtTensor>): Promise<Record<string, OrtTensor>>;
  release(): Promise<void>;
}

export const WAKE_MODEL_NAME = 'hey_jarvis_v0.1';
export const MODEL_FILES = {
  mel: 'melspectrogram.onnx',
  embedding: 'embedding_model.onnx',
  wake: `${WAKE_MODEL_NAME}.onnx`,
} as const;

export interface OnnxRunnerOptions {
  ort: OrtLike;
  /** Onde estão os `.onnx` (`/wake-word/models/`); o teste em Node passa os bytes lidos do disco em `models`. */
  modelsUrl?: string;
  models?: Record<keyof typeof MODEL_FILES, Uint8Array>;
  /** Onde está o runtime WASM (`/wake-word/ort/`). Ausente: o padrão do pacote (só em Node). */
  wasmPaths?: string;
  /**
   * `true`: o `onnxruntime-web` roda o WASM num Worker dele (a inferência sai da linha principal; CSP `worker-src 'self' blob:`).
   * Em Node não existe Worker, então o teste passa `false`.
   */
  worker?: boolean;
  fetchModel?: (url: string) => Promise<Uint8Array>;
}

async function fetchBytes(url: string): Promise<Uint8Array> {
  const res = await fetch(url, { credentials: 'same-origin' });
  if (!res.ok) throw new Error(`não consegui carregar ${url} (${res.status})`);
  return new Uint8Array(await res.arrayBuffer());
}

export async function createOnnxRunner(options: OnnxRunnerOptions): Promise<ModelRunner> {
  const { ort } = options;
  ort.env.wasm.numThreads = 1; // sem COEP não há SharedArrayBuffer; um fio basta para três modelos pequenos
  if (options.wasmPaths !== undefined) ort.env.wasm.wasmPaths = options.wasmPaths;
  if (options.worker !== undefined) ort.env.wasm.proxy = options.worker;

  const bytes = async (key: keyof typeof MODEL_FILES): Promise<Uint8Array> => {
    if (options.models) return options.models[key];
    const base = (options.modelsUrl ?? '/wake-word/models/').replace(/\/?$/, '/');
    return (options.fetchModel ?? fetchBytes)(`${base}${MODEL_FILES[key]}`);
  };
  const create = async (key: keyof typeof MODEL_FILES): Promise<OrtSession> =>
    ort.InferenceSession.create(await bytes(key), { executionProviders: ['wasm'] });

  const [mel, embedding, wake] = await Promise.all([
    create('mel'),
    create('embedding'),
    create('wake'),
  ]);
  const first = (session: OrtSession, out: Record<string, OrtTensor>): Float32Array =>
    Float32Array.from(out[session.outputNames[0] as string]?.data ?? []);

  return {
    async mel(frame) {
      const input = new ort.Tensor('float32', frame, [1, FRAME_SAMPLES]);
      return first(mel, await mel.run({ [mel.inputNames[0] as string]: input }));
    },
    async embed(window) {
      const input = new ort.Tensor('float32', window, [1, EMBEDDING_WINDOW_FRAMES, MEL_BANDS, 1]);
      const out = first(
        embedding,
        await embedding.run({ [embedding.inputNames[0] as string]: input }),
      );
      return out.length === EMBEDDING_SIZE ? out : out.slice(0, EMBEDDING_SIZE);
    },
    async score(features) {
      const input = new ort.Tensor('float32', features, [1, SCORE_WINDOW, EMBEDDING_SIZE]);
      const out = first(wake, await wake.run({ [wake.inputNames[0] as string]: input }));
      return Math.max(0, Math.min(1, out[0] ?? 0));
    },
    async close() {
      await Promise.all([mel.release(), embedding.release(), wake.release()]);
    },
  };
}
