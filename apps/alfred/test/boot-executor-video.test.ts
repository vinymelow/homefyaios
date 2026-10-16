/**
 * O X5 no ponto de entrada REAL do `alfred-executor` (`main.executor.ts`), como processo, falando pela REDE com o `fake-video` (o adaptador
 * de produção da Kling, JWT e protocolo) e o `fake-r2` (o escritor S3 de produção, SigV4): a proposta de vídeo liberada é achada pela
 * varredura, enviada UMA vez, consultada, baixada, conferida e guardada, e o custo entra no livro (T-506; ADR-041 pontos 4, 6 e 11;
 * INV-001, INV-010, INV-011, INV-013). Sem `VIDEO_PROVIDER` o executor sobe e se recusa a gerar, em vez de esperar para sempre.
 */
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { sha256Hex } from '../src/connectors/storage/key';
import { createApiMedia } from '../src/connectors/storage/reader-access';
import { FAKE_R2_BUCKET } from '../src/connectors/storage/fake/keys';
import { createVideoRig, GENEROUS, type VideoRig } from './creatives/seed';
import { startProcess, waitFor, type Started } from './helpers';

const EXECUTOR = fileURLToPath(new URL('../src/main.executor.ts', import.meta.url));
const FAKE_VIDEO = fileURLToPath(new URL('../src/main.fake-video.ts', import.meta.url));
const FAKE_R2 = fileURLToPath(new URL('../src/main.fake-r2.ts', import.meta.url));
const REPO = fileURLToPath(new URL('../../..', import.meta.url));

const freePort = (): Promise<number> =>
  new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      server.close(() => resolve(port));
    });
  });

let rig: VideoRig | undefined;
let resources: string | undefined;
const started: Started[] = [];
afterEach(async () => {
  for (const proc of started.splice(0)) proc.child.kill('SIGKILL');
  await rig?.close();
  rig = undefined;
  if (resources) rmSync(resources, { recursive: true, force: true });
  resources = undefined;
});

/** Os recursos do repositório com a licença de uso comercial da Kling confirmada: o que o dono faz (P3) ao ler os termos. */
function licensedResources(): string {
  const dir = mkdtempSync(join(tmpdir(), 'homefy-resources-'));
  cpSync(join(REPO, 'knowledge'), join(dir, 'knowledge'), { recursive: true });
  mkdirSync(join(dir, '.claude', 'agents'), { recursive: true });
  const file = join(dir, 'knowledge', 'ops', 'video-providers.yaml');
  const text = readFileSync(file, 'utf8');
  const licensed = text.replace(/commercial_use_ok: false/, 'commercial_use_ok: true');
  expect(licensed).not.toBe(text);
  writeFileSync(file, licensed);
  return dir;
}

/** Espera o processo dizer que subiu; se ele encerrar antes, falha na hora, com o que ele escreveu. */
async function booted(process: Started, line: string): Promise<void> {
  let exited = false;
  void process.exit.then(() => {
    exited = true;
  });
  await waitFor(
    `o processo subir (${line})`,
    async () => {
      if (exited)
        throw new Error(
          `o processo encerrou antes de subir:\n${process.stderr()}\n${process.stdout()}`,
        );
      return process.stdout().includes(line);
    },
    { timeoutMs: 30_000, everyMs: 100 },
  );
}

describe('o X5 no processo do alfred-executor', () => {
  it('a Kling de verdade (o adaptador) contra o fake-video e o R2 de verdade (o escritor S3) contra o fake-r2: envia UMA vez, guarda e cobra uma vez', async () => {
    rig = await createVideoRig({ queues: true });
    await rig.setLimits(GENEROUS);
    resources = licensedResources();
    const [videoPort, r2Port] = [await freePort(), await freePort()];
    const video = startProcess(FAKE_VIDEO, {
      NODE_ENV: 'development',
      PORT: String(videoPort),
      LOG_LEVEL: 'info',
      FAKE_VIDEO_POLLS: '1',
    });
    const r2 = startProcess(FAKE_R2, {
      NODE_ENV: 'development',
      PORT: String(r2Port),
      LOG_LEVEL: 'info',
    });
    started.push(video, r2);
    await waitFor('o fake-video subir', async () => video.stdout().includes('fake-video no ar'), {
      timeoutMs: 30_000,
      everyMs: 100,
    });
    await waitFor('o fake-r2 subir', async () => r2.stdout().includes('fake-r2 no ar'), {
      timeoutMs: 30_000,
      everyMs: 100,
    });

    // Como o dono vê o cartão da Kling (a licença ainda não estava confirmada quando a proposta chegou) e o aprova.
    const s = await rig.approved({ provider: 'kling', lengthS: 10, estimate: 840_000 });

    const executor = startProcess(EXECUTOR, {
      DATABASE_URL: rig.db.url('executor_rw'),
      NODE_ENV: 'test',
      LOG_LEVEL: 'info',
      RESOURCES_DIR: resources,
      VIDEO_PROVIDER: 'kling',
      VIDEO_FAKE_URL: `http://127.0.0.1:${videoPort}`,
      R2_ENDPOINT: `http://127.0.0.1:${r2Port}`,
      R2_BUCKET: FAKE_R2_BUCKET,
      X5_POLL_SECONDS: '1',
      X5_SWEEP_SECONDS: '5',
    });
    started.push(executor);
    await booted(executor, 'alfred-executor no ar');
    expect(executor.stdout()).toContain('"provedor":"kling"');
    expect(executor.stdout()).toContain('"licencaComercialConfirmada":true');

    const creatives = rig.db.admin;
    await waitFor(
      'o vídeo ser gerado e guardado',
      async () =>
        (
          await creatives.query<{ status: string }>(`SELECT status FROM creatives WHERE id = $1`, [
            s.creativeId,
          ])
        ).rows[0]?.status === 'generated',
      { timeoutMs: 60_000, everyMs: 250 },
    );

    // O provedor recebeu UM pedido, pelo protocolo da Kling, com a credencial conferida, e cobrou 10 s.
    const counts = (await (await fetch(`http://127.0.0.1:${videoPort}/__fake/counts`)).json()) as {
      accepted: number;
      chargedSeconds: number;
      byProtocol: Record<string, number>;
    };
    expect(counts).toMatchObject({ accepted: 1, chargedSeconds: 10 });
    expect(counts.byProtocol).toMatchObject({ kling: 1, veo: 0, inproc: 0 });
    const requests = (await (
      await fetch(`http://127.0.0.1:${videoPort}/__fake/requests`)
    ).json()) as Array<{ protocol: string; method: string; authorized: boolean; status: number }>;
    expect(requests.filter((r) => r.method === 'POST' && r.protocol === 'kling')).toHaveLength(1);
    expect(requests.every((r) => r.authorized)).toBe(true);

    // O custo entrou uma vez só, e o arquivo está no R2 (lido por outro adaptador, com a chave de LEITURA), com o hash que o banco guarda.
    const { rows } = await creatives.query<{
      media_uri: string;
      media_sha256: string;
      media_bytes: string;
      cost_usd_micros: string;
    }>(
      `SELECT media_uri, media_sha256, media_bytes::text, cost_usd_micros::text FROM creatives WHERE id = $1`,
      [s.creativeId],
    );
    const creative = rows[0];
    expect(creative?.cost_usd_micros).toBe('840000');
    expect(creative?.media_uri).toMatch(/^r2:creatives\//);
    const key = (creative?.media_uri ?? '').slice('r2:'.length);
    const stored = await createApiMedia({
      mode: 'fake',
      endpoint: `http://127.0.0.1:${r2Port}`,
    }).get(key);
    expect(stored?.bytes.byteLength).toBe(Number(creative?.media_bytes));
    expect(sha256Hex(stored?.bytes ?? new Uint8Array())).toBe(creative?.media_sha256);
    expect(
      await rig.db.admin.query(`SELECT 1 FROM cost_ledger WHERE ref_id = $1`, [s.creativeId]),
    ).toMatchObject({
      rowCount: 1,
    });
    expect(
      (
        await creatives.query(
          `SELECT status FROM proposals WHERE id = $1 AND status = 'executed'`,
          [s.proposalId],
        )
      ).rowCount,
    ).toBe(1);

    // Encerra limpo, sem repetir o que é segredo.
    executor.child.kill('SIGTERM');
    expect(await executor.exit).toBe(0);
    expect(executor.stdout()).not.toContain('erro interno da fila');
    expect(executor.stdout()).not.toContain(new URL(rig.db.url('executor_rw')).password);
  }, 120_000);

  it('sem VIDEO_PROVIDER o executor sobe e NÃO gera: a proposta liberada termina `failed`, sem enviar nem cobrar (INV-011)', async () => {
    rig = await createVideoRig({ queues: true });
    await rig.setLimits(GENEROUS);
    const s = await rig.allowed({ lengthS: 10, estimate: 840_000 });
    const executor = startProcess(EXECUTOR, {
      DATABASE_URL: rig.db.url('executor_rw'),
      NODE_ENV: 'test',
      LOG_LEVEL: 'info',
      X5_SWEEP_SECONDS: '5',
    });
    started.push(executor);
    await booted(executor, 'alfred-executor no ar');
    expect(executor.stdout()).toContain('sem provedor configurado (VIDEO_PROVIDER)');

    const admin = rig.db.admin;
    await waitFor(
      'o vídeo ser recusado',
      async () =>
        (
          await admin.query<{ status: string }>(`SELECT status FROM creatives WHERE id = $1`, [
            s.creativeId,
          ])
        ).rows[0]?.status === 'failed',
      { timeoutMs: 60_000, everyMs: 250 },
    );
    const { rows } = await admin.query<{ failure_code: string; failure_message: string }>(
      `SELECT failure_code, failure_message FROM creatives WHERE id = $1`,
      [s.creativeId],
    );
    expect(rows[0]?.failure_code).toBe('provider_unavailable');
    expect(rows[0]?.failure_message).toMatch(/VIDEO_PROVIDER/);
    expect(
      (await admin.query(`SELECT 1 FROM cost_ledger WHERE ref_id = $1`, [s.creativeId])).rowCount,
    ).toBe(0);
    executor.child.kill('SIGTERM');
    expect(await executor.exit).toBe(0);
  }, 120_000);

  it('VIDEO_PROVIDER=fake sobe com o provedor de processo e a mídia em memória, e gera o vídeo', async () => {
    rig = await createVideoRig({ queues: true });
    await rig.setLimits(GENEROUS);
    const s = await rig.allowed({ lengthS: 10, estimate: 840_000 });
    const executor = startProcess(EXECUTOR, {
      DATABASE_URL: rig.db.url('executor_rw'),
      NODE_ENV: 'test',
      LOG_LEVEL: 'info',
      VIDEO_PROVIDER: 'fake',
      X5_POLL_SECONDS: '1',
      X5_SWEEP_SECONDS: '5',
    });
    started.push(executor);
    await booted(executor, 'alfred-executor no ar');
    expect(executor.stdout()).toContain('"provedor":"fake"');
    const admin = rig.db.admin;
    await waitFor(
      'o vídeo ser gerado',
      async () =>
        (
          await admin.query<{ status: string }>(`SELECT status FROM creatives WHERE id = $1`, [
            s.creativeId,
          ])
        ).rows[0]?.status === 'generated',
      { timeoutMs: 60_000, everyMs: 250 },
    );
    executor.child.kill('SIGTERM');
    expect(await executor.exit).toBe(0);
  }, 120_000);
});
