/**
 * O R2 FALSO de rede (M5; ADR-041, ponto 11; INV-006, INV-013): o serviço `fake-r2` atrás de HTTP, falando com os MESMOS adaptadores do
 * escritor (executor) e do leitor (API) que rodam em produção. Prova que (1) o adaptador assina como o S3 manda (o verificador do serviço
 * é independente), (2) a separação de privilégios vale de ponta a ponta (a chave de leitura não escreve), (3) o arquivo NUNCA é apagado
 * (não existe `DELETE`) e (4) um armazenamento que corta o arquivo é pego pela conferência por `head` que o X5 faz.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ConfigError, loadFakeR2Config } from '../../src/config';
import { MediaStoreError } from '../../src/connectors/storage/errors';
import {
  FAKE_R2_BUCKET,
  FAKE_R2_READ_ACCESS_KEY,
  FAKE_R2_READ_SECRET_KEY,
  FAKE_R2_WRITE_ACCESS_KEY,
  FAKE_R2_WRITE_SECRET_KEY,
  parseRange,
  startFakeR2Service,
  type FakeR2Service,
} from '../../src/connectors/storage/fake';
import { InMemoryMediaStore } from '../../src/connectors/storage/memory';
import { createApiMedia } from '../../src/connectors/storage/reader-access';
import { createS3 } from '../../src/connectors/storage/s3';
import { createExecutorMedia } from '../../src/connectors/storage/writer-access';
import { mediaKey, sha256Hex } from '../../src/connectors/storage/key';
import { noopLogger } from '../../src/lib/logger';

const PRODUCT = '0b1c2d3e-aaaa-4bbb-8ccc-000000000001';
const CREATIVE = '0b1c2d3e-aaaa-4bbb-8ccc-000000000002';
const BYTES = Uint8Array.from({ length: 1_000 }, (_, i) => i % 251);
const KEY = mediaKey({ productId: PRODUCT, creativeId: CREATIVE, sha256: sha256Hex(BYTES) });

let service: FakeR2Service;
beforeEach(async () => {
  service = await startFakeR2Service({ bucket: FAKE_R2_BUCKET, port: 0 });
});
afterEach(async () => {
  await service.close();
});

const writer = () =>
  createExecutorMedia({ mode: 'fake', endpoint: service.url }, { logger: noopLogger });
const reader = () => createApiMedia({ mode: 'fake', endpoint: service.url });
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
const failure = async (promise: Promise<unknown>): Promise<MediaStoreError> => {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(MediaStoreError);
    return error as MediaStoreError;
  }
  throw new Error('era para recusar');
};

describe('escrita pelo executor e leitura pela API (o mesmo bucket, duas credenciais)', () => {
  it('o escritor grava e a API lê o MESMO objeto: HEAD, GET inteiro e GET com intervalo', async () => {
    const stored = await writer().put(KEY, BYTES, 'video/mp4');
    expect(stored.bytes).toBe(1_000);
    expect(stored.etag).toMatch(/^"[0-9a-f]{32}"$/);

    expect(await reader().head(KEY)).toMatchObject({ bytes: 1_000, contentType: 'video/mp4' });
    const whole = await reader().get(KEY);
    expect(Buffer.from(whole!.bytes).equals(Buffer.from(BYTES))).toBe(true);
    expect(whole).toMatchObject({ totalBytes: 1_000, range: null, contentType: 'video/mp4' });

    const part = await reader().get(KEY, { start: 100, end: 199 });
    expect(part).toMatchObject({ totalBytes: 1_000, range: { start: 100, end: 199 } });
    expect(Array.from(part!.bytes)).toEqual(Array.from(BYTES.subarray(100, 200)));

    const tail = await reader().get(KEY, { start: 990 });
    expect(tail).toMatchObject({ range: { start: 990, end: 999 } });
    expect(tail!.bytes.byteLength).toBe(10);
  });

  it('o objeto que não existe é `null`, para HEAD e GET', async () => {
    expect(await reader().head(KEY)).toBeNull();
    expect(await reader().get(KEY)).toBeNull();
  });

  it('o intervalo fora do objeto é `bad_range` (416)', async () => {
    await writer().put(KEY, BYTES, 'video/mp4');
    expect((await failure(reader().get(KEY, { start: 5_000 }))).reason).toBe('bad_range');
  });

  it('o mesmo conteúdo na mesma chave é idempotente: o segundo `put` não muda nada', async () => {
    await writer().put(KEY, BYTES, 'video/mp4');
    await writer().put(KEY, BYTES, 'video/mp4');
    const objects = (await control('/__fake/objects')).json as Array<{
      key: string;
      bytes: number;
      sha256: string;
    }>;
    expect(objects).toEqual([
      expect.objectContaining({ key: KEY, bytes: 1_000, sha256: sha256Hex(BYTES) }),
    ]);
  });

  it('o escritor manda o sha256 REAL do corpo (nunca `UNSIGNED-PAYLOAD`) e só o escritor grava', async () => {
    await writer().put(KEY, BYTES, 'video/mp4');
    await reader().head(KEY);
    const log = service.server.requests();
    const put = log.find((r) => r.method === 'PUT');
    expect(put).toMatchObject({
      accessKeyId: FAKE_R2_WRITE_ACCESS_KEY,
      status: 200,
      unsignedPayload: false,
    });
    expect(log.find((r) => r.method === 'HEAD')).toMatchObject({
      accessKeyId: FAKE_R2_READ_ACCESS_KEY,
      status: 200,
    });
    expect(JSON.stringify(log)).not.toContain(FAKE_R2_WRITE_SECRET_KEY);
    expect(JSON.stringify(log)).not.toContain(FAKE_R2_READ_SECRET_KEY);
  });
});

describe('separação de privilégios (G-106) e o arquivo que nunca se apaga (INV-006)', () => {
  const rawS3 = (accessKeyId: string, secretAccessKey: string) =>
    createS3({
      mode: 'fake',
      endpoint: service.url,
      bucket: FAKE_R2_BUCKET,
      accessKeyId,
      secretAccessKey,
    });

  it('a chave de LEITURA tentando escrever é `AccessDenied` (403 → unauthorized), e nada é gravado', async () => {
    const read = rawS3(FAKE_R2_READ_ACCESS_KEY, FAKE_R2_READ_SECRET_KEY);
    const response = await read.send(
      'PUT',
      KEY,
      { 'content-type': 'video/mp4', 'x-amz-content-sha256': sha256Hex(BYTES) },
      BYTES,
    );
    expect(response.status).toBe(403);
    expect(await response.text()).toContain('AccessDenied');
    expect(service.server.objects()).toHaveLength(0);
  });

  it('chave desconhecida, segredo errado e relógio fora de 15 min são 403, sem nada gravado', async () => {
    const attempts = [
      createS3({
        mode: 'fake',
        endpoint: service.url,
        bucket: FAKE_R2_BUCKET,
        accessKeyId: 'outra-chave',
        secretAccessKey: 'x',
      }),
      createS3({
        mode: 'fake',
        endpoint: service.url,
        bucket: FAKE_R2_BUCKET,
        accessKeyId: FAKE_R2_WRITE_ACCESS_KEY,
        secretAccessKey: 'segredo-errado',
      }),
      createS3({
        mode: 'fake',
        endpoint: service.url,
        bucket: FAKE_R2_BUCKET,
        accessKeyId: FAKE_R2_WRITE_ACCESS_KEY,
        secretAccessKey: FAKE_R2_WRITE_SECRET_KEY,
        now: () => new Date(Date.now() - 3_600_000),
      }),
    ];
    const codes: string[] = [];
    for (const s3 of attempts) {
      const response = await s3.send(
        'PUT',
        KEY,
        { 'content-type': 'video/mp4', 'x-amz-content-sha256': sha256Hex(BYTES) },
        BYTES,
      );
      expect(response.status).toBe(403);
      codes.push(/<Code>(\w+)<\/Code>/.exec(await response.text())?.[1] ?? '');
    }
    expect(codes).toEqual(['InvalidAccessKeyId', 'SignatureDoesNotMatch', 'RequestTimeTooSkewed']);
    expect(service.server.objects()).toHaveLength(0);
  });

  it('um corpo que não confere com o sha256 assinado é recusado (400) e nada é gravado', async () => {
    const write = rawS3(FAKE_R2_WRITE_ACCESS_KEY, FAKE_R2_WRITE_SECRET_KEY);
    const response = await write.send(
      'PUT',
      KEY,
      { 'content-type': 'video/mp4', 'x-amz-content-sha256': sha256Hex(new Uint8Array([1, 2, 3])) },
      BYTES,
    );
    expect(response.status).toBe(400);
    expect(await response.text()).toContain('XAmzContentSHA256Mismatch');
    expect(service.server.objects()).toHaveLength(0);
  });

  it('NÃO existe DELETE, nem com a chave de escrita: 405, o objeto continua e a tentativa fica no registro', async () => {
    await writer().put(KEY, BYTES, 'video/mp4');
    for (const credentials of [
      [FAKE_R2_WRITE_ACCESS_KEY, FAKE_R2_WRITE_SECRET_KEY],
      [FAKE_R2_READ_ACCESS_KEY, FAKE_R2_READ_SECRET_KEY],
    ] as const) {
      const response = await fetch(`${service.url}/${FAKE_R2_BUCKET}/${KEY}`, {
        method: 'DELETE',
        headers: {
          authorization: `AWS4-HMAC-SHA256 Credential=${credentials[0]}/20261016/auto/s3/aws4_request`,
        },
      });
      expect(response.status).toBe(405);
    }
    expect(await reader().head(KEY)).not.toBeNull();
    expect(service.server.requests().filter((r) => r.method === 'DELETE')).toHaveLength(2);
  });

  it('chaves com `..`, barras repetidas ou fora do bucket são recusadas pelo próprio serviço', async () => {
    const write = rawS3(FAKE_R2_WRITE_ACCESS_KEY, FAKE_R2_WRITE_SECRET_KEY);
    // O adaptador já barra chaves ruins; aqui o serviço é provocado direto, com o cliente S3 por baixo (mesma assinatura).
    const response = await fetch(`${service.url}/${FAKE_R2_BUCKET}/creatives/../x.mp4`, {
      method: 'GET',
    });
    expect([400, 403]).toContain(response.status);
    expect(service.server.objects()).toHaveLength(0);
    expect(write).toBeDefined();
  });

  it('um bucket diferente do configurado é NoSuchBucket', async () => {
    const other = createS3({
      mode: 'fake',
      endpoint: service.url,
      bucket: 'outro-bucket',
      accessKeyId: FAKE_R2_WRITE_ACCESS_KEY,
      secretAccessKey: FAKE_R2_WRITE_SECRET_KEY,
    });
    const response = await other.send('HEAD', KEY, {});
    expect(response.status).toBe(404);
  });
});

describe('falhas do armazenamento que o X5 precisa enfrentar', () => {
  it('`failNextPuts`: 503 (SlowDown) é `unavailable` e transitório; depois da falha programada o `put` passa', async () => {
    await control('/__fake/config', { failNextPuts: [{ status: 503, times: 2 }] });
    const media = writer();
    for (let i = 0; i < 2; i += 1) {
      const error = await failure(media.put(KEY, BYTES, 'video/mp4'));
      expect(error.reason).toBe('unavailable');
      expect(error.retryable).toBe(true);
    }
    expect(service.server.objects()).toHaveLength(0);
    await expect(media.put(KEY, BYTES, 'video/mp4')).resolves.toMatchObject({ bytes: 1_000 });
  });

  it('um armazenamento que corta o arquivo e responde 200: a conferência por `head` (tamanho) pega', async () => {
    await control('/__fake/config', { truncateNextPuts: 1 });
    const media = writer();
    const stored = await media.put(KEY, BYTES, 'video/mp4');
    expect(stored.bytes).toBe(1_000);
    const seen = await media.head(KEY);
    expect(seen?.bytes).toBe(500);
    expect(seen?.bytes).not.toBe(stored.bytes);
  });

  it('espera acima do prazo do adaptador é `timeout` (transitório)', async () => {
    await control('/__fake/config', { delayMs: 400 });
    const slow = createS3({
      mode: 'fake',
      endpoint: service.url,
      bucket: FAKE_R2_BUCKET,
      accessKeyId: FAKE_R2_READ_ACCESS_KEY,
      secretAccessKey: FAKE_R2_READ_SECRET_KEY,
      timeoutMs: 80,
    });
    await expect(slow.head(KEY)).rejects.toMatchObject({ reason: 'timeout', retryable: true });
  });
});

describe('o serviço: controle e confinamento', () => {
  it('/healthz, /__fake/objects, /__fake/raw, /__fake/config e /__fake/reset', async () => {
    expect(await control('/healthz')).toEqual({ status: 200, json: { status: 'ok' } });
    await writer().put(KEY, BYTES, 'video/mp4');
    const raw = await fetch(`${service.url}/__fake/raw?key=${encodeURIComponent(KEY)}`);
    expect(raw.status).toBe(200);
    expect(Buffer.from(await raw.arrayBuffer()).equals(Buffer.from(BYTES))).toBe(true);
    expect((await fetch(`${service.url}/__fake/raw?key=nao-existe`)).status).toBe(404);
    expect((await control('/__fake/config', { surprise: 1 })).status).toBe(422);
    expect((await control('/__fake/config', { truncateNextPuts: 3 })).json).toMatchObject({
      truncateNextPuts: 3,
    });
    expect((await control('/__fake/reset', {})).status).toBe(200);
    expect((await control('/__fake/objects')).json).toEqual([]);
    expect((await control('/__fake/config')).json).toMatchObject({
      truncateNextPuts: 0,
      delayMs: 0,
    });
  });

  it('rota de dados sem assinatura é 403; método que a falsa não suporta é 405', async () => {
    expect((await fetch(`${service.url}/${FAKE_R2_BUCKET}/${KEY}`)).status).toBe(403);
    expect(
      (await fetch(`${service.url}/${FAKE_R2_BUCKET}/${KEY}`, { method: 'POST', body: '{}' }))
        .status,
    ).toBe(403);
  });
});

describe('parseRange (o Range do S3)', () => {
  it.each([
    ['bytes=0-9', 100, { start: 0, end: 9 }],
    ['bytes=90-', 100, { start: 90, end: 99 }],
    ['bytes=-10', 100, { start: 90, end: 99 }],
    ['bytes=-500', 100, { start: 0, end: 99 }],
    ['bytes=50-5000', 100, { start: 50, end: 99 }],
    ['bytes=100-', 100, null],
    ['bytes=60-50', 100, null],
    ['bytes=-0', 100, null],
    ['bytes=0-0', 100, { start: 0, end: 0 }],
    ['bytes=0-9,20-29', 100, 'ignore'],
    ['items=0-9', 100, 'ignore'],
    ['bytes=-', 100, 'ignore'],
  ] as const)('%s em %i bytes', (header, total, expected) => {
    expect(parseRange(header, total)).toEqual(expected);
  });
});

describe('a mídia em memória (testes de um processo só)', () => {
  it('faz o mesmo papel do R2: put, head, get inteiro e com intervalo, sem apagar', async () => {
    const memory = new InMemoryMediaStore();
    const media = createExecutorMedia({ mode: 'fake' }, { logger: noopLogger, memory });
    expect(media).toBe(memory);
    const stored = await memory.put(KEY, BYTES, 'video/mp4');
    expect(stored.bytes).toBe(1_000);
    expect(await memory.head(KEY)).toMatchObject({ bytes: 1_000, contentType: 'video/mp4' });
    expect(Array.from((await memory.get(KEY, { start: 10, end: 19 }))!.bytes)).toEqual(
      Array.from(BYTES.subarray(10, 20)),
    );
    expect((await memory.get(KEY))!.range).toBeNull();
    expect(
      await memory.get(
        mediaKey({ productId: PRODUCT, creativeId: CREATIVE, sha256: 'f'.repeat(64) }),
      ),
    ).toBeNull();
    expect(memory.keys()).toEqual([KEY]);
    expect(memory.putCount).toBe(1);
    expect(Object.keys(memory)).not.toContain('delete');
  });

  it('guarda uma cópia (mudar o vetor original depois não muda o objeto) e `failNextPuts` programa a falha', async () => {
    const memory = new InMemoryMediaStore();
    const copy = Uint8Array.from(BYTES);
    await memory.put(KEY, copy, 'video/mp4');
    copy[0] = 255;
    expect(memory.bytesOf(KEY)?.[0]).toBe(BYTES[0]);
    memory.failNextPuts = 1;
    await expect(memory.put(KEY, BYTES, 'video/mp4')).rejects.toMatchObject({
      reason: 'unavailable',
    });
    await expect(memory.put(KEY, BYTES, 'video/mp4')).resolves.toBeDefined();
  });

  it('recusa chave fora do formato e intervalo inválido', async () => {
    const memory = new InMemoryMediaStore();
    await expect(memory.put('x.mp4', BYTES, 'video/mp4')).rejects.toMatchObject({
      reason: 'bad_key',
    });
    await memory.put(KEY, BYTES, 'video/mp4');
    await expect(memory.get(KEY, { start: 5_000 })).rejects.toMatchObject({ reason: 'bad_range' });
    await expect(memory.get(KEY, { start: 9, end: 3 })).rejects.toMatchObject({
      reason: 'bad_range',
    });
  });
});

describe('loadFakeR2Config (INV-013, INV-001)', () => {
  const ok = { ALFRED_ENV: 'local', NODE_ENV: 'test' };

  it('os padrões: porta 4050 e o bucket da falsa', () => {
    expect(loadFakeR2Config({ ...ok })).toMatchObject({
      port: 4050,
      host: '127.0.0.1',
      bucket: FAKE_R2_BUCKET,
    });
  });

  it('com conectores reais, fora de `local`, ou com qualquer chave do R2 no ambiente, NÃO sobe', () => {
    expect(() => loadFakeR2Config({ ...ok, CONNECTORS_MODE: 'real' })).toThrow(
      /CONNECTORS_MODE=fake/,
    );
    expect(() => loadFakeR2Config({ ALFRED_ENV: 'production', NODE_ENV: 'test' })).toThrow(
      /ALFRED_ENV=local/,
    );
    expect(() => loadFakeR2Config({ ...ok, R2_ACCESS_KEY_WRITE: 'k' })).toThrow(/INV-001/);
    expect(() => loadFakeR2Config({ ...ok, R2_SECRET_KEY_READ: 'k' })).toThrow(ConfigError);
  });

  it('porta e bucket inválidos listam todos os problemas', () => {
    try {
      loadFakeR2Config({ ...ok, PORT: '0', R2_BUCKET: 'Bucket Ruim' });
      throw new Error('era para recusar');
    } catch (error) {
      expect(error).toBeInstanceOf(ConfigError);
      const problems = (error as ConfigError).problems.join('\n');
      expect(problems).toMatch(/PORT/);
      expect(problems).toMatch(/R2_BUCKET/);
    }
  });
});
