/**
 * O adaptador da Kling (M5; ADR-041, ponto 5; INV-001): o ÚNICO código que fala com a API da Kling com a credencial. Ela COBRA ao aceitar um
 * pedido, então é uma credencial de escrita e este arquivo só é importado pelo `alfred-executor` (barreira de lint dos `writer*`).
 *
 * O que a Kling faz, como o Alfred a lê (a primeira conferência real é um portão do dono, P3):
 *  - `POST /v1/videos/text2video` e `/v1/videos/image2video` criam a tarefa e devolvem `data.task_id`; o `external_task_id` é a nossa
 *    referência do cliente (G-113): é por ela que `lookup` acha o job depois de uma queda entre o aceite e o registro;
 *  - `GET /v1/videos/<tipo>/<id>` devolve o estado (`submitted`, `processing`, `succeed`, `failed`) e, no fim, `task_result.videos[].url`.
 *    O id guardado no banco leva o tipo (`t2v:<id>` ou `i2v:<id>`), porque a consulta tem um caminho para cada;
 *  - o código `0` é sucesso; os outros são erros da API mesmo com HTTP 200 (autenticação 1000 a 1004, conta e saldo 1100 a 1103, pedido
 *    inválido 1200 a 1203, política 1300 a 1301, ritmo 1302 a 1303, servidor 5000 a 5002).
 */
import { VideoProviderError, reasonForStatus } from '../errors';
import type { ProviderConfig } from '../../../creatives/video-providers';
import { downloadVideo } from '../download';
import { createJsonClient, type FetchApi } from '../http';
import { estimateVideoCost } from '../pricing';
import type { Estimate, PollResult, VideoAsset, VideoJob, VideoProvider } from '../types';
import { signKlingJwt } from './jwt';
import { CreateResponse, Image2VideoRequest, QueryResponse, Text2VideoRequest } from './schemas';

const PROVIDER = 'kling';

export interface KlingProviderOptions {
  config: ProviderConfig;
  /** A chave de acesso (vai no `iss` do JWT) ou, sem `secretKey`, a chave única da plataforma nova (vai como Bearer). Contém segredo: nunca registrar. */
  accessKey: string;
  /** A chave secreta (assina o JWT) da conta antiga. Sem ela, vale a chave única (G-216). Contém segredo: nunca registrar. */
  secretKey?: string;
  /** O `fetch` de verdade; os testes trocam. */
  fetch?: FetchApi;
  timeoutMs?: number;
  /** Hosts de download a mais (só a falsa de rede: o endereço do próprio `fake-video`). */
  extraDownloadHosts?: readonly string[];
  /** Só os serviços falsos (INV-013): desliga a trava de endereço privado e o https obrigatório do download. */
  allowPrivate?: boolean;
  now?: () => Date;
}

type Kind = 't2v' | 'i2v';
const PATH: Record<Kind, string> = {
  t2v: '/v1/videos/text2video',
  i2v: '/v1/videos/image2video',
};

/** Erro de uma resposta com `code` ≠ 0 (ou com status HTTP de erro). Nunca repete o texto do provedor. */
function codeError(status: number, code: number): VideoProviderError {
  const reason =
    code >= 1000 && code <= 1004
      ? 'unauthorized'
      : code === 1302 || code === 1303 || code >= 5000
        ? 'unavailable'
        : code >= 1100 && code < 5000
          ? 'rejected'
          : reasonForStatus(status);
  const what =
    code >= 1100 && code <= 1103
      ? 'a conta da Kling não tem saldo ou recurso para este pedido'
      : code === 1301 || code === 1300
        ? 'a Kling recusou o conteúdo pela política dela'
        : `a Kling respondeu com o código ${code}`;
  return new VideoProviderError(PROVIDER, reason, what, { status });
}

function splitId(providerJobId: string): { kind: Kind; id: string } {
  const m = /^(t2v|i2v):(.+)$/.exec(providerJobId);
  if (!m)
    throw new VideoProviderError(
      PROVIDER,
      'bad_response',
      'o id do job da Kling não tem o formato guardado pelo Alfred',
    );
  return { kind: m[1] as Kind, id: m[2] as string };
}

export class KlingProvider implements VideoProvider {
  readonly id = 'kling' as const;
  readonly canLookup = true;
  readonly config: ProviderConfig;
  readonly #call: ReturnType<typeof createJsonClient>;
  readonly #accessKey: string;
  readonly #secretKey: string | undefined;
  readonly #now: () => Date;
  readonly #hosts: readonly string[];
  readonly #allowPrivate: boolean;

  constructor(options: KlingProviderOptions) {
    if (options.config.base_url === null) throw new Error('o provedor kling precisa de base_url');
    this.config = options.config;
    this.#accessKey = options.accessKey;
    this.#secretKey = options.secretKey;
    this.#now = options.now ?? (() => new Date());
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

  #headers(): Record<string, string> {
    // Plataforma nova: a chave única é o próprio Bearer. Conta antiga: JWT assinado com a chave secreta (G-117).
    if (this.#secretKey === undefined) return { authorization: `Bearer ${this.#accessKey}` };
    return {
      authorization: `Bearer ${signKlingJwt({ accessKey: this.#accessKey, secretKey: this.#secretKey, now: this.#now() })}`,
    };
  }

  #model(): string {
    const name = this.config.options.model_name;
    return typeof name === 'string' && name !== '' ? name : 'kling-v2-6';
  }

  #mode(): 'std' | 'pro' {
    return this.config.options.mode === 'pro' ? 'pro' : 'std';
  }

  /** O corpo do pedido, montado por função pura e conferido pelo schema antes de sair. */
  requestFor(job: VideoJob): { kind: Kind; body: Text2VideoRequest | Image2VideoRequest } {
    const common = {
      model_name: this.#model(),
      prompt: job.prompt,
      ...(job.negativePrompt === null ? {} : { negative_prompt: job.negativePrompt }),
      mode: this.#mode(),
      duration: String(job.seconds),
      external_task_id: job.clientRef,
    };
    const image = job.images[0];
    if (image !== undefined) {
      return { kind: 'i2v', body: Image2VideoRequest.parse({ ...common, image }) };
    }
    return { kind: 't2v', body: Text2VideoRequest.parse({ ...common, aspect_ratio: job.aspect }) };
  }

  async submit(job: VideoJob): Promise<{ providerJobId: string }> {
    const { kind, body } = this.requestFor(job);
    const result = await this.#call({
      method: 'POST',
      path: PATH[kind],
      headers: this.#headers(),
      body,
    });
    const parsed = CreateResponse.safeParse(result.body);
    if (!parsed.success) {
      if (result.status >= 400)
        throw new VideoProviderError(
          PROVIDER,
          reasonForStatus(result.status),
          `a Kling respondeu ${result.status}`,
          { status: result.status },
        );
      throw new VideoProviderError(
        PROVIDER,
        'bad_response',
        'a resposta de criação da Kling não tem a forma esperada',
        { status: result.status },
      );
    }
    if (parsed.data.code !== 0 || result.status >= 400)
      throw codeError(result.status, parsed.data.code);
    const taskId = parsed.data.data?.task_id;
    if (taskId === undefined)
      throw new VideoProviderError(
        PROVIDER,
        'bad_response',
        'a Kling aceitou, mas não devolveu o id da tarefa',
        { status: result.status },
      );
    return { providerJobId: `${kind}:${taskId}` };
  }

  async lookup(
    job: Pick<VideoJob, 'clientRef' | 'images'>,
  ): Promise<{ providerJobId: string } | null> {
    const kind: Kind = job.images.length > 0 ? 'i2v' : 't2v';
    const result = await this.#call({
      method: 'GET',
      path: `${PATH[kind]}/${encodeURIComponent(job.clientRef)}`,
      headers: this.#headers(),
    });
    if (result.status === 404) return null;
    const parsed = QueryResponse.safeParse(result.body);
    if (!parsed.success) {
      if (result.status >= 400)
        throw new VideoProviderError(
          PROVIDER,
          reasonForStatus(result.status),
          `a Kling respondeu ${result.status}`,
          { status: result.status },
        );
      throw new VideoProviderError(
        PROVIDER,
        'bad_response',
        'a resposta da consulta da Kling não tem a forma esperada',
        { status: result.status },
      );
    }
    // 1203: o recurso não existe, isto é, a Kling nunca aceitou este pedido.
    if (parsed.data.code === 1203) return null;
    if (parsed.data.code !== 0) throw codeError(result.status, parsed.data.code);
    const taskId = parsed.data.data?.task_id;
    return taskId === undefined ? null : { providerJobId: `${kind}:${taskId}` };
  }

  async poll(providerJobId: string): Promise<PollResult> {
    const { kind, id } = splitId(providerJobId);
    const result = await this.#call({
      method: 'GET',
      path: `${PATH[kind]}/${encodeURIComponent(id)}`,
      headers: this.#headers(),
    });
    const parsed = QueryResponse.safeParse(result.body);
    if (!parsed.success) {
      if (result.status >= 400)
        throw new VideoProviderError(
          PROVIDER,
          reasonForStatus(result.status),
          `a Kling respondeu ${result.status}`,
          { status: result.status },
        );
      throw new VideoProviderError(
        PROVIDER,
        'bad_response',
        'a resposta da consulta da Kling não tem a forma esperada',
        { status: result.status },
      );
    }
    if (parsed.data.code !== 0 || result.status >= 400)
      throw codeError(result.status, parsed.data.code);
    const data = parsed.data.data;
    if (!data)
      throw new VideoProviderError(PROVIDER, 'bad_response', 'a consulta da Kling veio sem dados', {
        status: result.status,
      });
    switch (data.task_status) {
      case 'submitted':
        return { state: 'queued' };
      case 'processing':
        return { state: 'running' };
      case 'failed':
        // O motivo da Kling é texto de fora: guarda só a marca de que falhou (o dono lê a frase do Alfred).
        return { state: 'failed', reason: 'a Kling informou que a geração falhou' };
      default: {
        const video = data.task_result?.videos[0];
        if (!video)
          throw new VideoProviderError(
            PROVIDER,
            'bad_response',
            'a Kling disse que terminou, mas não devolveu o vídeo',
            { status: result.status },
          );
        const seconds = video.duration === undefined ? null : Number(video.duration);
        return {
          state: 'succeeded',
          downloadUrl: video.url,
          seconds: seconds !== null && Number.isFinite(seconds) ? seconds : null,
          meta: {
            provider: PROVIDER,
            taskId: data.task_id,
            ...(video.id === undefined ? {} : { videoId: video.id }),
          },
        };
      }
    }
  }

  async fetch(providerJobId: string, limits: { maxBytes: number }): Promise<VideoAsset> {
    const polled = await this.poll(providerJobId);
    if (polled.state !== 'succeeded') {
      throw new VideoProviderError(
        PROVIDER,
        'rejected',
        'o job da Kling ainda não terminou: não há vídeo para baixar',
      );
    }
    const file = await downloadVideo(polled.downloadUrl, {
      provider: PROVIDER,
      allowedHosts: this.#hosts,
      allowPrivate: this.#allowPrivate,
      maxBytes: limits.maxBytes,
    });
    return { bytes: file.bytes, contentType: file.contentType };
  }
}
