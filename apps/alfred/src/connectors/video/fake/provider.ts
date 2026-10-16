/**
 * O provedor de vídeo FALSO DE PROCESSO (`fake`): o mesmo estado da falsa de rede (`server.ts`), sem HTTP e sem chave. É o que os testes
 * de um processo só usam (o X5 contra o Postgres de verdade, sem rede), e também o único provedor que o orquestrador e a API conhecem no
 * modo `fake` quando não há `VIDEO_FAKE_URL` (INV-013). Cobra no contador da falsa, como o provedor de verdade cobraria, e deixa
 * programar respostas perdidas e falhas de envio (`server.configure`), para exercitar o caminho de desfecho desconhecido (G-113).
 */
import { VideoProviderError, reasonForStatus } from '../errors';
import type { ProviderConfig } from '../../../creatives/video-providers';
import { estimateVideoCost, secondsFit } from '../pricing';
import type { Estimate, PollResult, VideoAsset, VideoJob, VideoProvider } from '../types';
import { FakeVideoServer } from './server';

const PROVIDER = 'fake';

export interface FakeVideoProviderOptions {
  config: ProviderConfig;
  /** O estado compartilhado; sem ele, um novo. */
  server?: FakeVideoServer;
}

export class FakeVideoProvider implements VideoProvider {
  readonly id = 'fake' as const;
  readonly canLookup = true;
  readonly config: ProviderConfig;
  readonly server: FakeVideoServer;

  constructor(options: FakeVideoProviderOptions) {
    this.config = options.config;
    this.server = options.server ?? new FakeVideoServer();
  }

  estimate(seconds: number): Estimate {
    return estimateVideoCost(this.config, seconds);
  }

  submit(job: VideoJob): Promise<{ providerJobId: string }> {
    const refused = this.server.takeSubmitFailure();
    if (refused) {
      return Promise.reject(
        new VideoProviderError(
          PROVIDER,
          reasonForStatus(refused.status),
          'a falsa recusou o envio (falha programada)',
          { status: refused.status },
        ),
      );
    }
    if (!secondsFit(this.config, job.seconds)) {
      return Promise.reject(
        new VideoProviderError(PROVIDER, 'rejected', `a falsa não gera ${job.seconds} s`, {
          status: 400,
        }),
      );
    }
    if (this.server.hasClientRef(job.clientRef)) {
      return Promise.reject(
        new VideoProviderError(PROVIDER, 'rejected', 'a referência do cliente já foi usada', {
          status: 400,
        }),
      );
    }
    const created = this.server.create({
      protocol: 'inproc',
      kind: 'inproc',
      clientRef: job.clientRef,
      prompt: job.prompt,
      negativePrompt: job.negativePrompt,
      seconds: job.seconds,
      aspect: job.aspect,
      images: job.images,
    });
    if (this.server.takeLostResponse()) {
      // O pedido foi aceito e cobrado, mas quem chamou não soube: como uma conexão que caiu depois do aceite.
      return Promise.reject(
        new VideoProviderError(
          PROVIDER,
          'network',
          'a resposta do envio se perdeu (falha programada da falsa)',
        ),
      );
    }
    return Promise.resolve({ providerJobId: created.id });
  }

  lookup(job: Pick<VideoJob, 'clientRef' | 'images'>): Promise<{ providerJobId: string } | null> {
    const found = this.server.jobByClientRef(job.clientRef);
    return Promise.resolve(found ? { providerJobId: found.id } : null);
  }

  poll(providerJobId: string): Promise<PollResult> {
    const job = this.server.job(providerJobId);
    if (!job || job.protocol !== 'inproc') {
      return Promise.reject(
        new VideoProviderError(PROVIDER, 'rejected', 'job desconhecido na falsa', { status: 404 }),
      );
    }
    const state = this.server.advance(job);
    switch (state) {
      case 'submitted':
        return Promise.resolve({ state: 'queued' });
      case 'processing':
        return Promise.resolve({ state: 'running' });
      case 'failed':
        return Promise.resolve({
          state: 'failed',
          reason: 'a falsa informou que a geração falhou',
        });
      default:
        return Promise.resolve({
          state: 'succeeded',
          downloadUrl: `fake://files/${job.fileId}`,
          seconds: job.seconds,
          meta: { provider: PROVIDER, jobId: job.id },
        });
    }
  }

  fetch(providerJobId: string, limits: { maxBytes: number }): Promise<VideoAsset> {
    const job = this.server.job(providerJobId);
    if (!job || job.protocol !== 'inproc' || !this.server.isReady(job)) {
      return Promise.reject(
        new VideoProviderError(
          PROVIDER,
          'rejected',
          'o job da falsa ainda não terminou: não há vídeo para baixar',
        ),
      );
    }
    const bytes = this.server.media(job);
    if (bytes.byteLength > limits.maxBytes) {
      return Promise.reject(
        new VideoProviderError(PROVIDER, 'too_large', `o vídeo passou de ${limits.maxBytes} bytes`),
      );
    }
    const isMp4 = bytes.byteLength > 8 && String.fromCharCode(...bytes.slice(4, 8)) === 'ftyp';
    return Promise.resolve({
      bytes,
      contentType: isMp4 ? 'video/mp4' : 'application/octet-stream',
    });
  }
}
