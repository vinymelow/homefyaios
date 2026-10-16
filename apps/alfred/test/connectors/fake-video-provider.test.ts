/**
 * O provedor de vídeo falso DE PROCESSO (`fake`; INV-013): o mesmo estado da falsa de rede, sem HTTP e sem chave. É o que os testes de um
 * processo só usam (o X5 contra o Postgres de verdade). Cobra no contador da falsa e deixa programar respostas perdidas e falhas.
 */
import { describe, expect, it } from 'vitest';
import { loadVideoProviders } from '../../src/creatives/video-providers';
import { VideoProviderError } from '../../src/connectors/video/errors';
import { FakeVideoProvider, FakeVideoServer, readManifest } from '../../src/connectors/video/fake';
import type { VideoJob } from '../../src/connectors/video/types';
import { Mp4Error, probeMp4 } from '../../src/creatives/mp4';

const catalog = loadVideoProviders(
  new URL('../../../../knowledge/ops/video-providers.yaml', import.meta.url).pathname,
);

const job = (n: number, overrides: Partial<VideoJob> = {}): VideoJob => ({
  clientRef: `cr-proc-${n}`,
  prompt: 'x',
  negativePrompt: null,
  seconds: 10,
  aspect: '9:16',
  images: [],
  ...overrides,
});
const make = (): FakeVideoProvider => new FakeVideoProvider({ config: catalog.get('fake') });

const rejection = async (promise: Promise<unknown>): Promise<VideoProviderError> => {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(VideoProviderError);
    return error as VideoProviderError;
  }
  throw new Error('era para recusar');
};

describe('FakeVideoProvider', () => {
  it('envia, consulta (queued, succeeded) e baixa um MP4 vertical com a duração pedida', async () => {
    const provider = make();
    const { providerJobId } = await provider.submit(job(1, { seconds: 15 }));
    expect(await provider.poll(providerJobId)).toEqual({ state: 'queued' });
    const done = await provider.poll(providerJobId);
    expect(done).toMatchObject({ state: 'succeeded', seconds: 15 });
    const asset = await provider.fetch(providerJobId, { maxBytes: 5_000_000 });
    expect(asset.contentType).toBe('video/mp4');
    expect(probeMp4(asset.bytes)).toMatchObject({
      width: 540,
      height: 960,
      durationMs: 15_000,
      hasAudio: true,
    });
  });

  it('a estimativa é a função pura da configuração', () => {
    expect(make().estimate(10)).toEqual({ usdMicros: 840_000, seconds: 10 });
  });

  it('cobra no contador da falsa e só o que foi aceito', async () => {
    const provider = make();
    await provider.submit(job(1, { seconds: 10 }));
    await provider.submit(job(2, { seconds: 7 }));
    expect(provider.server.counts()).toMatchObject({
      chargedJobs: 2,
      chargedSeconds: 17,
      byProtocol: { inproc: 2 },
    });
  });

  it('segundos fora dos limites da falsa e referência repetida são `rejected`, sem cobrança', async () => {
    const provider = make();
    expect((await rejection(provider.submit(job(1, { seconds: 4 })))).reason).toBe('rejected');
    expect((await rejection(provider.submit(job(1, { seconds: 31 })))).reason).toBe('rejected');
    await provider.submit(job(2));
    expect((await rejection(provider.submit(job(2)))).reason).toBe('rejected');
    expect(provider.server.counts().chargedJobs).toBe(1);
  });

  it('resposta perdida: o pedido foi aceito e cobrado; o `lookup` o acha e o reenvio é recusado', async () => {
    const provider = make();
    provider.server.configure({ lostSubmitResponses: 1 });
    expect((await rejection(provider.submit(job(3)))).reason).toBe('network');
    expect(provider.server.counts().chargedJobs).toBe(1);
    const found = await provider.lookup(job(3));
    expect(found?.providerJobId).toMatch(/^ip-/);
    expect((await rejection(provider.submit(job(3)))).reason).toBe('rejected');
    expect(await provider.lookup(job(4))).toBeNull();
    expect(provider.server.counts().chargedJobs).toBe(1);
  });

  it('falha de envio programada (status HTTP) vira o motivo do provedor e não cobra', async () => {
    const provider = make();
    provider.server.configure({
      failNextSubmits: [
        { status: 503, times: 1 },
        { status: 401, times: 1 },
      ],
    });
    expect((await rejection(provider.submit(job(5)))).reason).toBe('unavailable');
    expect((await rejection(provider.submit(job(5)))).reason).toBe('unauthorized');
    expect(provider.server.counts().chargedJobs).toBe(0);
    await expect(provider.submit(job(5))).resolves.toBeDefined();
  });

  it('defeitos: `provider_failed` falha sem cobrança; `not_mp4` baixa como binário genérico; `wrong_product` tem manifesto', async () => {
    const provider = make();
    provider.server.configure({ nextDefects: ['provider_failed', 'not_mp4', 'wrong_product'] });
    const failed = await provider.submit(job(6));
    await provider.poll(failed.providerJobId);
    expect((await provider.poll(failed.providerJobId)).state).toBe('failed');

    const notMp4 = await provider.submit(job(7));
    await provider.poll(notMp4.providerJobId);
    await provider.poll(notMp4.providerJobId);
    const asset = await provider.fetch(notMp4.providerJobId, { maxBytes: 5_000_000 });
    expect(asset.contentType).toBe('application/octet-stream');
    expect(() => probeMp4(asset.bytes)).toThrow(Mp4Error);

    const wrong = await provider.submit(job(8));
    await provider.poll(wrong.providerJobId);
    await provider.poll(wrong.providerJobId);
    const wrongAsset = await provider.fetch(wrong.providerJobId, { maxBytes: 5_000_000 });
    expect(readManifest(wrongAsset.bytes)).toMatchObject({ product: 'mismatch' });
    expect(provider.server.counts()).toMatchObject({ failedJobs: 1, chargedJobs: 2 });
  });

  it('baixar antes de terminar, job desconhecido e arquivo acima do limite são recusados', async () => {
    const provider = make();
    const { providerJobId } = await provider.submit(job(9));
    expect((await rejection(provider.fetch(providerJobId, { maxBytes: 5_000_000 }))).reason).toBe(
      'rejected',
    );
    await provider.poll(providerJobId);
    await provider.poll(providerJobId);
    expect((await rejection(provider.fetch(providerJobId, { maxBytes: 100 }))).reason).toBe(
      'too_large',
    );
    expect((await rejection(provider.poll('ip-nao-existe'))).reason).toBe('rejected');
    expect((await rejection(provider.fetch('ip-nao-existe', { maxBytes: 5_000_000 }))).reason).toBe(
      'rejected',
    );
  });

  it('dois provedores sobre o MESMO estado compartilham os jobs (o teste e o X5 veem o mesmo provedor)', async () => {
    const server = new FakeVideoServer();
    const a = new FakeVideoProvider({ config: catalog.get('fake'), server });
    const b = new FakeVideoProvider({ config: catalog.get('fake'), server });
    const { providerJobId } = await a.submit(job(10));
    expect(await b.lookup(job(10))).toEqual({ providerJobId });
    expect(server.counts().chargedJobs).toBe(1);
  });
});
