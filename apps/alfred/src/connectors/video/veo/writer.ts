/**
 * O adaptador do Veo (M5; ADR-041, ponto 5; INV-001): o ÚNICO código que fala com a Gemini API do Veo com a chave. Ela COBRA ao aceitar,
 * então é uma credencial de escrita e este arquivo só é importado pelo `alfred-executor` (barreira de lint dos `writer*`).
 *
 * O que o Veo faz, como o Alfred o lê (a primeira conferência real é um portão do dono, P3):
 *  - `POST /v1beta/models/<modelo>:predictLongRunning` (cabeçalho `x-goog-api-key`) com `instances[0].prompt` e `parameters` devolve
 *    `{ name: "models/<modelo>/operations/<id>" }`;
 *  - `GET /v1beta/<name>` devolve `done` e, no fim, `response.generateVideoResponse.generatedSamples[0].video.uri` (ou `error`; ou
 *    nenhuma amostra, quando o filtro do Google barrou o conteúdo: `raiMediaFilteredCount`);
 *  - o arquivo baixa-se do `uri` com a MESMA chave, seguindo o redirecionamento (a chave não vai para outra origem).
 * O Veo não procura um job pela referência do cliente: `lookup` não existe, e um envio de desfecho desconhecido vira
 * `submission_unknown`, sem reenviar (G-113). Esta versão do adaptador gera só a partir de texto (a foto do produto no Veo é do portão
 * do dono): `options.image_to_video` fica falso.
 */
import { VideoProviderError, reasonForStatus } from '../errors';
import type { ProviderConfig } from '../../../creatives/video-providers';
import { downloadVideo } from '../download';
import { createJsonClient, type FetchApi, type JsonResult } from '../http';
import { estimateVideoCost } from '../pricing';
import type { Estimate, PollResult, VideoAsset, VideoJob, VideoProvider } from '../types';
import { OperationResponse, PredictRequest, PredictResponse } from './schemas';

const PROVIDER = 'veo';
const API_KEY_HEADER = 'x-goog-api-key';

export interface VeoProviderOptions {
  config: ProviderConfig;
  /** Contém segredo: nunca registrar. */
  apiKey: string;
  fetch?: FetchApi;
  timeoutMs?: number;
  extraDownloadHosts?: readonly string[];
  /** Só os serviços falsos (INV-013). */
  allowPrivate?: boolean;
}

function httpError(result: JsonResult): VideoProviderError {
  return new VideoProviderError(
    PROVIDER,
    reasonForStatus(result.status),
    `o Veo respondeu ${result.status}`,
    { status: result.status },
  );
}

export class VeoProvider implements VideoProvider {
  readonly id = 'veo' as const;
  readonly canLookup = false;
  readonly config: ProviderConfig;
  readonly #call: ReturnType<typeof createJsonClient>;
  readonly #apiKey: string;
  readonly #hosts: readonly string[];
  readonly #allowPrivate: boolean;

  constructor(options: VeoProviderOptions) {
    if (options.config.base_url === null) throw new Error('o provedor veo precisa de base_url');
    this.config = options.config;
    this.#apiKey = options.apiKey;
    this.#hosts = [...options.config.download_hosts, ...(options.extraDownloadHosts ?? [])];
    this.#allowPrivate = options.allowPrivate ?? false;
    this.#call = createJsonClient({
      provider: PROVIDER,
      baseUrl: options.config.base_url,
      timeoutMs: options.timeoutMs ?? 20_000,
      ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
    });
  }

  estimate(seconds: number): Estimate {
    return estimateVideoCost(this.config, seconds);
  }

  #model(): string {
    const model = this.config.options.model;
    return typeof model === 'string' && /^[a-z0-9][a-z0-9.-]*$/.test(model)
      ? model
      : 'veo-3.1-generate-preview';
  }

  /** O corpo do pedido, montado por função pura e conferido pelo schema antes de sair. */
  requestFor(job: VideoJob): { path: string; body: PredictRequest } {
    const resolution = this.config.options.resolution === '1080p' ? '1080p' : '720p';
    return {
      path: `/v1beta/models/${this.#model()}:predictLongRunning`,
      body: PredictRequest.parse({
        instances: [{ prompt: job.prompt }],
        parameters: {
          aspectRatio: job.aspect,
          durationSeconds: job.seconds,
          resolution,
          ...(job.negativePrompt === null ? {} : { negativePrompt: job.negativePrompt }),
        },
      }),
    };
  }

  async submit(job: VideoJob): Promise<{ providerJobId: string }> {
    const { path, body } = this.requestFor(job);
    const result = await this.#call({
      method: 'POST',
      path,
      headers: { [API_KEY_HEADER]: this.#apiKey },
      body,
    });
    if (result.status >= 400) throw httpError(result);
    const parsed = PredictResponse.safeParse(result.body);
    if (!parsed.success) {
      throw new VideoProviderError(
        PROVIDER,
        'bad_response',
        'a resposta de criação do Veo não tem a forma esperada',
        { status: result.status },
      );
    }
    return { providerJobId: parsed.data.name };
  }

  lookup(): Promise<{ providerJobId: string } | null> {
    return Promise.reject(
      new VideoProviderError(
        PROVIDER,
        'unsupported',
        'o Veo não procura um job pela referência do cliente',
      ),
    );
  }

  async poll(providerJobId: string): Promise<PollResult> {
    const result = await this.#call({
      method: 'GET',
      path: `/v1beta/${providerJobId}`,
      headers: { [API_KEY_HEADER]: this.#apiKey },
    });
    if (result.status >= 400) throw httpError(result);
    const parsed = OperationResponse.safeParse(result.body);
    if (!parsed.success) {
      throw new VideoProviderError(
        PROVIDER,
        'bad_response',
        'a resposta da consulta do Veo não tem a forma esperada',
        { status: result.status },
      );
    }
    const op = parsed.data;
    if (op.error !== undefined)
      return { state: 'failed', reason: 'o Veo informou que a geração falhou' };
    if (op.done !== true) return { state: 'running' };
    const sample = op.response?.generateVideoResponse?.generatedSamples?.[0];
    if (!sample) {
      // Terminou sem vídeo: o filtro de segurança do Google barrou o conteúdo (ou a resposta não trouxe nada).
      return {
        state: 'failed',
        reason: 'o Veo terminou sem entregar o vídeo (conteúdo barrado pelo filtro do provedor)',
      };
    }
    return {
      state: 'succeeded',
      downloadUrl: sample.video.uri,
      seconds: null,
      meta: { provider: PROVIDER, operation: op.name },
    };
  }

  async fetch(providerJobId: string, limits: { maxBytes: number }): Promise<VideoAsset> {
    const polled = await this.poll(providerJobId);
    if (polled.state !== 'succeeded') {
      throw new VideoProviderError(
        PROVIDER,
        'rejected',
        'o job do Veo ainda não terminou: não há vídeo para baixar',
      );
    }
    const file = await downloadVideo(polled.downloadUrl, {
      provider: PROVIDER,
      allowedHosts: this.#hosts,
      allowPrivate: this.#allowPrivate,
      maxBytes: limits.maxBytes,
      headers: { [API_KEY_HEADER]: this.#apiKey },
    });
    return { bytes: file.bytes, contentType: file.contentType };
  }
}
