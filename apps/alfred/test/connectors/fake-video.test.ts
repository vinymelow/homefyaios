/**
 * O provedor de vídeo FALSO de rede (M5; ADR-041, ponto 11; INV-013, INV-007): o serviço `fake-video` atrás de HTTP falando com os MESMOS
 * adaptadores da Kling e do Veo que rodam em produção. Aqui sem o Alfred: o que se prova é que (1) os adaptadores e os protocolos da
 * falsa, escritos à parte (INV-007: a forma das chamadas está fixada dos dois lados), concordam, (2) a falsa recusa o que a API de verdade recusaria (a duração, o campo desconhecido, o token vencido), e (3) a conta
 * do que seria COBRADO é exata, inclusive no pedido de resposta perdida (G-113: nunca pagar duas vezes pelo mesmo vídeo).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ConfigError, loadFakeVideoConfig } from '../../src/config';
import { loadVideoProviders } from '../../src/creatives/video-providers';
import { VideoProviderError } from '../../src/connectors/video/errors';
import {
  FAKE_KLING_ACCESS_KEY,
  FAKE_KLING_SECRET_KEY,
  FAKE_VEO_API_KEY,
  readManifest,
  startFakeVideoService,
  type FakeVideoService,
} from '../../src/connectors/video/fake';
import { signKlingJwt } from '../../src/connectors/video/kling/jwt';
import { KlingProvider } from '../../src/connectors/video/kling/writer';
import type { PollResult, VideoJob, VideoProvider } from '../../src/connectors/video/types';
import { VeoProvider } from '../../src/connectors/video/veo/writer';
import { Mp4Error, probeMp4 } from '../../src/creatives/mp4';

const catalog = loadVideoProviders(
  new URL('../../../../knowledge/ops/video-providers.yaml', import.meta.url).pathname,
);

let service: FakeVideoService;

beforeEach(async () => {
  service = await startFakeVideoService({ port: 0 });
});
afterEach(async () => {
  await service.close();
});

const job = (n: number, overrides: Partial<VideoJob> = {}): VideoJob => ({
  clientRef: `cr-test-${n.toString().padStart(4, '0')}`,
  prompt: `Vertical 9:16 social ad ${n}, natural handheld phone look.`,
  negativePrompt: 'logo, watermark',
  seconds: 10,
  aspect: '9:16',
  images: [],
  ...overrides,
});

const kling = (
  overrides: {
    secretKey?: string;
    accessKey?: string;
    now?: () => Date;
    timeoutMs?: number;
    hosts?: string[];
    allowPrivate?: boolean;
  } = {},
): KlingProvider =>
  new KlingProvider({
    config: catalog.withBaseUrl('kling', service.url).get('kling'),
    accessKey: overrides.accessKey ?? FAKE_KLING_ACCESS_KEY,
    secretKey: overrides.secretKey ?? FAKE_KLING_SECRET_KEY,
    extraDownloadHosts: overrides.hosts ?? ['127.0.0.1'],
    allowPrivate: overrides.allowPrivate ?? true,
    ...(overrides.now === undefined ? {} : { now: overrides.now }),
    ...(overrides.timeoutMs === undefined ? {} : { timeoutMs: overrides.timeoutMs }),
  });

const veo = (overrides: { apiKey?: string } = {}): VeoProvider =>
  new VeoProvider({
    config: catalog.withBaseUrl('veo', service.url).get('veo'),
    apiKey: overrides.apiKey ?? FAKE_VEO_API_KEY,
    extraDownloadHosts: ['127.0.0.1'],
    allowPrivate: true,
  });

const control = async (
  path: string,
  body?: unknown,
): Promise<{ status: number; json: unknown }> => {
  const response = await fetch(`${service.url}${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    ...(body === undefined
      ? {}
      : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
  });
  return { status: response.status, json: await response.json() };
};

const rejection = async (promise: Promise<unknown>): Promise<VideoProviderError> => {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(VideoProviderError);
    return error as VideoProviderError;
  }
  throw new Error('era para recusar');
};

/** Consulta até o job terminar (a falsa responde "ainda não" `pollsToSucceed` vezes). */
async function untilDone(provider: VideoProvider, id: string): Promise<PollResult> {
  for (let i = 0; i < 20; i += 1) {
    const result = await provider.poll(id);
    if (result.state === 'succeeded' || result.state === 'failed') return result;
  }
  throw new Error('o job não terminou');
}

describe('Kling contra o serviço falso', () => {
  it('envia, consulta até terminar e baixa um MP4 vertical de 10 s com áudio que a sonda lê', async () => {
    const provider = kling();
    const { providerJobId } = await provider.submit(job(1));
    expect(providerJobId).toMatch(/^t2v:kt-[0-9a-f]{32}$/);

    expect(await provider.poll(providerJobId)).toEqual({ state: 'queued' });
    const done = await provider.poll(providerJobId);
    expect(done).toMatchObject({ state: 'succeeded', seconds: 10 });
    if (done.state !== 'succeeded') throw new Error('x');
    expect(done.downloadUrl).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/files\/f[0-9a-f]{32}\.mp4$/);

    const asset = await provider.fetch(providerJobId, { maxBytes: 5_000_000 });
    expect(asset.contentType).toBe('video/mp4');
    expect(probeMp4(asset.bytes)).toMatchObject({
      width: 540,
      height: 960,
      durationMs: 10_000,
      hasAudio: true,
      videoCodec: 'avc1',
    });
    expect(readManifest(asset.bytes)).toEqual({
      product: 'match',
      text: 'legible',
      brands: 'none',
    });
  });

  it('o que o Alfred pediu chega inteiro à falsa: texto, pedido negativo, duração, proporção e a referência do cliente', async () => {
    await kling().submit(job(2));
    const [created] = service.server.jobs();
    expect(created).toMatchObject({
      protocol: 'kling',
      kind: 't2v',
      clientRef: 'cr-test-0002',
      prompt: 'Vertical 9:16 social ad 2, natural handheld phone look.',
      negativePrompt: 'logo, watermark',
      seconds: 10,
      aspect: '9:16',
    });
  });

  it('imagem para vídeo: o corpo leva a foto e o job nasce `i2v`', async () => {
    const provider = kling();
    const out = await provider.submit(
      job(3, { seconds: 5, images: ['https://cdn.example.com/products/p1.jpg'] }),
    );
    expect(out.providerJobId).toMatch(/^i2v:/);
    expect(service.server.jobs()[0]).toMatchObject({
      kind: 'i2v',
      images: ['https://cdn.example.com/products/p1.jpg'],
      seconds: 5,
    });
  });

  it('`pollsToSucceed` programa quantas consultas respondem "ainda não" (queued, running, running, pronto)', async () => {
    await control('/__fake/config', { pollsToSucceed: 3 });
    const provider = kling();
    const { providerJobId } = await provider.submit(job(4));
    const states: string[] = [];
    for (let i = 0; i < 4; i += 1) states.push((await provider.poll(providerJobId)).state);
    expect(states).toEqual(['queued', 'running', 'running', 'succeeded']);
  });

  it('baixar antes de terminar é recusado, sem arquivo', async () => {
    await control('/__fake/config', { pollsToSucceed: 5 });
    const provider = kling();
    const { providerJobId } = await provider.submit(job(5));
    const error = await rejection(provider.fetch(providerJobId, { maxBytes: 5_000_000 }));
    expect(error.reason).toBe('rejected');
  });

  it('`lookup` acha o job pela referência do cliente SEM avançá-lo; sem job, devolve null', async () => {
    const provider = kling();
    const { providerJobId } = await provider.submit(job(6));
    expect(await provider.lookup(job(6))).toEqual({ providerJobId });
    expect(await provider.lookup(job(6))).toEqual({ providerJobId });
    expect(service.server.jobs()[0]?.polls).toBe(0);
    expect(await provider.lookup(job(99))).toBeNull();
  });

  it('resposta de envio PERDIDA: o pedido foi aceito e COBRADO; o `lookup` o acha; reenviar com a mesma referência é recusado (nunca paga duas vezes)', async () => {
    await control('/__fake/config', { lostSubmitResponses: 1 });
    const provider = kling();
    const error = await rejection(provider.submit(job(7)));
    expect(error.reason).toBe('network');
    expect(service.server.counts()).toMatchObject({ chargedJobs: 1, chargedSeconds: 10 });

    const found = await provider.lookup(job(7));
    expect(found?.providerJobId).toMatch(/^t2v:kt-/);

    const again = await rejection(provider.submit(job(7)));
    expect(again.reason).toBe('rejected');
    expect(service.server.counts()).toMatchObject({ chargedJobs: 1, chargedSeconds: 10 });
  });

  it('prazo estourado: o pedido pode ter sido aceito do mesmo jeito (desfecho desconhecido) e o `lookup` resolve', async () => {
    await control('/__fake/config', { delayMs: 400 });
    const slow = kling({ timeoutMs: 80 });
    const error = await rejection(slow.submit(job(8)));
    expect(error.reason).toBe('timeout');
    await vi.waitFor(() => expect(service.server.jobs()).toHaveLength(1), { timeout: 3_000 });
    await control('/__fake/config', { delayMs: 0 });
    expect(await kling().lookup(job(8))).not.toBeNull();
  });

  it('falhas programadas: saldo (429 com código 1102) é `rejected`, indisponível (503 com 5000) é `unavailable`, e nada é cobrado', async () => {
    await control('/__fake/config', {
      failNextSubmits: [
        { status: 429, code: 1102, times: 1 },
        { status: 503, code: 5000, times: 1 },
      ],
    });
    const provider = kling();
    expect((await rejection(provider.submit(job(9)))).reason).toBe('rejected');
    expect((await rejection(provider.submit(job(9)))).reason).toBe('unavailable');
    expect(service.server.counts().chargedJobs).toBe(0);
    await expect(provider.submit(job(9))).resolves.toMatchObject({
      providerJobId: expect.stringMatching(/^t2v:/),
    });
  });

  it('a chave secreta errada, a chave de acesso errada e o token vencido são `unauthorized`, e nada é criado', async () => {
    const stale = kling({ now: () => new Date(Date.now() - 2 * 3_600_000) });
    for (const provider of [
      kling({ secretKey: 'outra-chave-secreta' }),
      kling({ accessKey: 'outra-conta' }),
      stale,
    ]) {
      expect((await rejection(provider.submit(job(10)))).reason).toBe('unauthorized');
    }
    expect(service.server.jobs()).toHaveLength(0);
    const log = service.server.requests();
    expect(log).toHaveLength(3);
    expect(log.every((entry) => !entry.authorized && entry.status === 401)).toBe(true);
  });

  it('o registro de pedidos guarda o corpo do POST, mas nunca a credencial', async () => {
    await kling().submit(job(11));
    const text = JSON.stringify(service.server.requests());
    expect(text).toContain('cr-test-0011');
    expect(text).not.toMatch(/Bearer|authorization|secret|eyJ/i);
    expect(text).not.toContain(FAKE_KLING_SECRET_KEY);
  });

  it('a falsa recusa o que a Kling de verdade recusa: duração fora de 5 e 10, corpo que não é JSON, referência repetida', async () => {
    const provider = kling();
    expect((await rejection(provider.submit(job(12, { seconds: 7 })))).reason).toBe('rejected');
    const token = signKlingJwt({
      accessKey: FAKE_KLING_ACCESS_KEY,
      secretKey: FAKE_KLING_SECRET_KEY,
    });
    const raw = await fetch(`${service.url}/v1/videos/text2video`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: '{nope',
    });
    expect(raw.status).toBe(400);
    expect(await raw.json()).toMatchObject({ code: 1201 });
    await provider.submit(job(12));
    expect((await rejection(provider.submit(job(12)))).reason).toBe('rejected');
    expect(service.server.counts().chargedJobs).toBe(1);
  });

  it('texto para vídeo SEM proporção sai 16:9, como na Kling (o Alfred sempre manda 9:16)', async () => {
    const token = signKlingJwt({
      accessKey: FAKE_KLING_ACCESS_KEY,
      secretKey: FAKE_KLING_SECRET_KEY,
    });
    const raw = await fetch(`${service.url}/v1/videos/text2video`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ model_name: 'kling-v2-6', prompt: 'x', duration: '5' }),
    });
    expect(raw.status).toBe(200);
    expect(service.server.jobs()[0]?.aspect).toBe('16:9');
  });

  it('o endereço do vídeo é dado NÃO confiável: fora da lista de hosts (ou http sem a trava desligada) o download é barrado', async () => {
    const provider = kling({ hosts: [] });
    const { providerJobId } = await provider.submit(job(13));
    await provider.poll(providerJobId);
    const blocked = await rejection(provider.fetch(providerJobId, { maxBytes: 5_000_000 }));
    expect(blocked.reason).toBe('bad_destination');
    expect(blocked.message).toMatch(/lista permitida/);

    const strict = kling({ allowPrivate: false });
    const { providerJobId: second } = await strict.submit(job(14));
    await strict.poll(second);
    const refused = await rejection(strict.fetch(second, { maxBytes: 5_000_000 }));
    expect(refused.reason).toBe('bad_destination');
  });

  it('o limite de tamanho do download vale: acima de `maxBytes` é `too_large`', async () => {
    const provider = kling();
    const { providerJobId } = await provider.submit(job(15));
    await untilDone(provider, providerJobId);
    expect((await rejection(provider.fetch(providerJobId, { maxBytes: 1_000 }))).reason).toBe(
      'too_large',
    );
  });
});

describe('defeitos que o provedor falso injeta (alimentam as checagens do M5)', () => {
  async function download(provider: VideoProvider, n: number): Promise<Uint8Array> {
    const { providerJobId } = await provider.submit(job(n));
    await untilDone(provider, providerJobId);
    return (await provider.fetch(providerJobId, { maxBytes: 5_000_000 })).bytes;
  }

  it('cada defeito estraga exatamente o que promete, na ordem programada', async () => {
    await control('/__fake/config', {
      nextDefects: [
        'landscape',
        'too_short',
        'no_audio',
        'not_mp4',
        'wrong_product',
        'garbled_text',
        'brand_visible',
        null,
      ],
    });
    const provider = kling();
    const landscape = probeMp4(await download(provider, 20));
    expect(landscape).toMatchObject({ width: 960, height: 540, durationMs: 10_000 });
    expect(probeMp4(await download(provider, 21)).durationMs).toBe(1_000);
    expect(probeMp4(await download(provider, 22)).hasAudio).toBe(false);
    const notMp4 = await download(provider, 23);
    expect(() => probeMp4(notMp4)).toThrow(Mp4Error);
    expect(readManifest(await download(provider, 24))).toMatchObject({ product: 'mismatch' });
    expect(readManifest(await download(provider, 25))).toMatchObject({ text: 'garbled' });
    expect(readManifest(await download(provider, 26))).toMatchObject({ brands: 'visible' });
    const clean = await download(provider, 27);
    expect(probeMp4(clean)).toMatchObject({ width: 540, height: 960, hasAudio: true });
    expect(readManifest(clean)).toEqual({ product: 'match', text: 'legible', brands: 'none' });
  });

  it('`provider_failed`: o provedor diz que falhou, e a falha NÃO é cobrada', async () => {
    await control('/__fake/config', { nextDefects: ['provider_failed'] });
    const provider = kling();
    const { providerJobId } = await provider.submit(job(30));
    expect((await untilDone(provider, providerJobId)).state).toBe('failed');
    expect(service.server.counts()).toMatchObject({
      accepted: 1,
      failedJobs: 1,
      chargedJobs: 0,
      chargedSeconds: 0,
    });
  });

  it('`defectEvery` estraga cada N-ésimo pedido aceito, em rodízio pelos defeitos escolhidos', async () => {
    await control('/__fake/config', { defectEvery: 3, defectKinds: ['landscape', 'no_audio'] });
    const provider = kling();
    for (let n = 40; n < 52; n += 1) await provider.submit(job(n));
    expect(service.server.jobs().map((j) => j.defect)).toEqual([
      null,
      null,
      'landscape',
      null,
      null,
      'no_audio',
      null,
      null,
      'landscape',
      null,
      null,
      'no_audio',
    ]);
  });

  it('o defeito vale também pela proporção pedida: um pedido que não é 9:16 sai deitado', async () => {
    const token = signKlingJwt({
      accessKey: FAKE_KLING_ACCESS_KEY,
      secretKey: FAKE_KLING_SECRET_KEY,
    });
    const raw = await fetch(`${service.url}/v1/videos/text2video`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        prompt: 'x',
        duration: '5',
        aspect_ratio: '16:9',
        external_task_id: 'cr-wide',
      }),
    });
    expect(raw.status).toBe(200);
    const provider = kling();
    const found = await provider.lookup({ clientRef: 'cr-wide', images: [] });
    expect(found).not.toBeNull();
    await untilDone(provider, found!.providerJobId);
    const asset = await provider.fetch(found!.providerJobId, { maxBytes: 5_000_000 });
    expect(probeMp4(asset.bytes)).toMatchObject({ width: 960, height: 540 });
  });
});

describe('Veo contra o serviço falso', () => {
  const veoJob = (n: number, overrides: Partial<VideoJob> = {}): VideoJob =>
    job(n, { seconds: 8, ...overrides });

  it('envia, consulta até terminar e baixa com a MESMA chave; o MP4 tem 8 s', async () => {
    const provider = veo();
    const { providerJobId } = await provider.submit(veoJob(1));
    expect(providerJobId).toMatch(
      /^models\/veo-3\.1-generate-preview\/operations\/vo-[0-9a-f]{32}$/,
    );
    expect(await provider.poll(providerJobId)).toEqual({ state: 'running' });
    const done = await provider.poll(providerJobId);
    expect(done.state).toBe('succeeded');
    if (done.state !== 'succeeded') throw new Error('x');
    expect(done.downloadUrl).toMatch(/\/v1beta\/files\/f[0-9a-f]{32}:download\?alt=media$/);
    const asset = await provider.fetch(providerJobId, { maxBytes: 5_000_000 });
    expect(probeMp4(asset.bytes)).toMatchObject({ width: 540, height: 960, durationMs: 8_000 });
  });

  it('o download sem a chave é 403 (o arquivo do Veo é autenticado)', async () => {
    const provider = veo();
    const { providerJobId } = await provider.submit(veoJob(2));
    const done = await untilDone(provider, providerJobId);
    if (done.state !== 'succeeded') throw new Error('x');
    const anonymous = await fetch(done.downloadUrl);
    expect(anonymous.status).toBe(403);
    const keyed = await fetch(done.downloadUrl, {
      headers: { 'x-goog-api-key': FAKE_VEO_API_KEY },
    });
    expect(keyed.status).toBe(200);
    expect(keyed.headers.get('content-type')).toBe('video/mp4');
  });

  it('a falsa recusa o que o Google recusa: duração fora de 4, 6 e 8, campo desconhecido, duração em texto', async () => {
    const provider = veo();
    expect((await rejection(provider.submit(veoJob(3, { seconds: 7 })))).reason).toBe('rejected');
    const url = `${service.url}/v1beta/models/veo-3.1-generate-preview:predictLongRunning`;
    const call = (parameters: Record<string, unknown>) =>
      fetch(url, {
        method: 'POST',
        headers: { 'x-goog-api-key': FAKE_VEO_API_KEY, 'content-type': 'application/json' },
        body: JSON.stringify({
          instances: [{ prompt: 'x' }],
          parameters: {
            aspectRatio: '9:16',
            resolution: '720p',
            durationSeconds: 8,
            ...parameters,
          },
        }),
      });
    expect((await call({})).status).toBe(200);
    expect((await call({ durationSeconds: '8' })).status).toBe(400);
    expect((await call({ surprise: true })).status).toBe(400);
    expect((await call({ aspectRatio: '1:1' })).status).toBe(400);
    expect(service.server.counts().chargedJobs).toBe(1);
  });

  it('chave errada é `unauthorized` e nada é criado; o registro marca a chamada como não autorizada', async () => {
    expect((await rejection(veo({ apiKey: 'outra-chave' }).submit(veoJob(4)))).reason).toBe(
      'unauthorized',
    );
    expect(service.server.jobs()).toHaveLength(0);
    expect(service.server.requests()[0]).toMatchObject({
      protocol: 'veo',
      authorized: false,
      status: 403,
    });
  });

  it('resposta perdida: cobrado, e o Veo NÃO tem `lookup`: o Alfred jamais reenvia (o desfecho fica desconhecido)', async () => {
    await control('/__fake/config', { lostSubmitResponses: 1 });
    const provider = veo();
    expect((await rejection(provider.submit(veoJob(5)))).reason).toBe('network');
    expect(service.server.counts()).toMatchObject({ chargedJobs: 1, chargedSeconds: 8 });
    expect(provider.canLookup).toBe(false);
  });

  it('`provider_failed` termina com erro da operação, sem cobrança', async () => {
    await control('/__fake/config', { nextDefects: ['provider_failed'] });
    const provider = veo();
    const { providerJobId } = await provider.submit(veoJob(6));
    expect((await untilDone(provider, providerJobId)).state).toBe('failed');
    expect(service.server.counts()).toMatchObject({ failedJobs: 1, chargedSeconds: 0 });
  });

  it('operação de outro protocolo ou inexistente é 404 do Google', async () => {
    const kProvider = kling();
    await kProvider.submit(job(7));
    const missing = await rejection(
      veo().poll('models/veo-3.1-generate-preview/operations/vo-00000000000000000000000000000000'),
    );
    expect(missing.reason).toBe('rejected');
    expect(missing.status).toBe(404);
  });
});

describe('o serviço: controle, contagem e confinamento', () => {
  it('/healthz responde e o que não é rota é 404', async () => {
    expect(await control('/healthz')).toEqual({ status: 200, json: { status: 'ok' } });
    expect((await control('/nada')).status).toBe(404);
  });

  it('/__fake/config valida o corpo (campo desconhecido, defeito inexistente) e devolve o comportamento resultante', async () => {
    expect((await control('/__fake/config', { pollsToSucceed: 2, surprise: 1 })).status).toBe(422);
    expect((await control('/__fake/config', { defectKinds: ['nao-existe'] })).status).toBe(422);
    const ok = await control('/__fake/config', { pollsToSucceed: 2, defectEvery: 4 });
    expect(ok.status).toBe(200);
    expect(ok.json).toMatchObject({ pollsToSucceed: 2, defectEvery: 4 });
    expect((await control('/__fake/config')).json).toMatchObject({
      pollsToSucceed: 2,
      defectEvery: 4,
    });
  });

  it('/__fake/counts soma o que seria cobrado: segundos por protocolo, pedidos que falham e respostas perdidas incluídos', async () => {
    await control('/__fake/config', {
      nextDefects: [null, 'provider_failed', null],
      lostSubmitResponses: 0,
    });
    await kling().submit(job(1, { seconds: 10 }));
    await kling().submit(job(2, { seconds: 5 }));
    await veo().submit(job(3, { seconds: 6 }));
    const counts = (await control('/__fake/counts')).json;
    expect(counts).toMatchObject({
      accepted: 3,
      chargedJobs: 2,
      chargedSeconds: 16,
      failedJobs: 1,
      byProtocol: { kling: 2, veo: 1, inproc: 0 },
    });
  });

  it('/__fake/jobs lista o pedido inteiro e o estado; /__fake/reset esquece tudo e volta ao padrão', async () => {
    await control('/__fake/config', { pollsToSucceed: 4 });
    await kling().submit(job(1));
    const jobs = (await control('/__fake/jobs')).json as Array<Record<string, unknown>>;
    expect(jobs).toHaveLength(1);
    expect(jobs[0]).toMatchObject({
      protocol: 'kling',
      state: 'submitted',
      clientRef: 'cr-test-0001',
      seconds: 10,
    });
    expect((await control('/__fake/reset', {})).status).toBe(200);
    expect((await control('/__fake/jobs')).json).toEqual([]);
    expect((await control('/__fake/config')).json).toMatchObject({
      pollsToSucceed: 1,
      defectEvery: null,
    });
  });

  it('o endereço de download sai do `Host` que o cliente usou (serve a quem perguntou)', async () => {
    const provider = kling();
    const { providerJobId } = await provider.submit(job(1));
    await provider.poll(providerJobId);
    const done = await provider.poll(providerJobId);
    if (done.state !== 'succeeded') throw new Error('x');
    expect(new URL(done.downloadUrl).origin).toBe(service.url);
  });

  it('o serviço só atende rede interna: um cliente de fora recebe 403 (testado na função de confinamento)', async () => {
    const { isInternalAddress } = await import('../../src/connectors/shopify/fake/service');
    expect(isInternalAddress('127.0.0.1')).toBe(true);
    expect(isInternalAddress('::ffff:10.1.2.3')).toBe(true);
    expect(isInternalAddress('203.0.113.9')).toBe(false);
    expect(isInternalAddress(undefined)).toBe(false);
  });
});

describe('loadFakeVideoConfig (INV-013, INV-001)', () => {
  const ok = { ALFRED_ENV: 'local', NODE_ENV: 'test' };

  it('os padrões: porta 4040, sem endereço público, sem comportamento programado', () => {
    expect(loadFakeVideoConfig({ ...ok })).toMatchObject({
      port: 4040,
      host: '127.0.0.1',
      publicUrl: null,
      settings: {},
    });
  });

  it('lê o comportamento inicial do ambiente (a pilha de ponta a ponta usa isto)', () => {
    const config = loadFakeVideoConfig({
      ...ok,
      PORT: '4140',
      FAKE_VIDEO_PUBLIC_URL: 'http://fake-video:4040',
      FAKE_VIDEO_POLLS: '2',
      FAKE_VIDEO_DEFECT_EVERY: '4',
      FAKE_VIDEO_DEFECT_KINDS: 'landscape, no_audio',
      FAKE_VIDEO_DELAY_MS: '10',
    });
    expect(config).toMatchObject({
      port: 4140,
      publicUrl: 'http://fake-video:4040',
      settings: {
        pollsToSucceed: 2,
        defectEvery: 4,
        defectKinds: ['landscape', 'no_audio'],
        delayMs: 10,
      },
    });
  });

  it('com conectores reais, fora de `local` ou com credencial de escrita no ambiente, NÃO sobe', () => {
    expect(() => loadFakeVideoConfig({ ...ok, CONNECTORS_MODE: 'real' })).toThrow(
      /CONNECTORS_MODE=fake/,
    );
    expect(() => loadFakeVideoConfig({ ALFRED_ENV: 'staging', NODE_ENV: 'test' })).toThrow(
      /ALFRED_ENV=local/,
    );
    expect(() => loadFakeVideoConfig({ ...ok, KLING_API_KEY_WRITE: 'k' })).toThrow(/INV-001/);
    expect(() => loadFakeVideoConfig({ ...ok, VEO_API_KEY_WRITE: 'k' })).toThrow(ConfigError);
  });

  it('valores inválidos listam TODOS os problemas de uma vez', () => {
    try {
      loadFakeVideoConfig({
        ...ok,
        PORT: '99999',
        FAKE_VIDEO_PUBLIC_URL: 'https://x/caminho',
        FAKE_VIDEO_POLLS: '-1',
        FAKE_VIDEO_DEFECT_KINDS: 'landscape,inexistente',
      });
      throw new Error('era para recusar');
    } catch (error) {
      expect(error).toBeInstanceOf(ConfigError);
      const problems = (error as ConfigError).problems;
      expect(problems.join('\n')).toMatch(/PORT/);
      expect(problems.join('\n')).toMatch(/FAKE_VIDEO_PUBLIC_URL/);
      expect(problems.join('\n')).toMatch(/FAKE_VIDEO_POLLS/);
      expect(problems.join('\n')).toMatch(/FAKE_VIDEO_DEFECT_KINDS/);
    }
  });
});
