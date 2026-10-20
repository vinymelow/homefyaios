/**
 * Apoio dos testes da API de criativos (M5, T-510): uma rodada de verdade (A6 e A5 falsos, motores de verdade, Postgres real) que deixa
 * 15 vídeos `requested`, e o X5 simulado para um deles: o arquivo vai ao armazenamento sob a chave que o X5 usaria
 * (`creatives/<produto>/<criativo>/<sha256>.mp4`) e as colunas de mídia são gravadas pelas MESMAS arestas que a tabela impõe.
 */
import { createHash } from 'node:crypto';
import { mediaKey, mediaUriOf } from '../../src/connectors/storage/key';
import type { MediaWriter } from '../../src/connectors/storage/types';
import { runOf, type Rig } from '../orchestrator/rig';
import type { pipelineFor } from '../agents/support';
import {
  approveRound,
  GENEROUS,
  creativesOf,
  driveAgents,
  generate,
  publishedProduct,
  requestCreatives,
  setCaps,
  type CreativeRow,
} from './run-support';

export interface SeededRound {
  productId: string;
  runId: string;
  correlationId: string;
  rows: CreativeRow[];
}

/** Um produto no ar e a rodada do provedor falso até os 15 vídeos ficarem `requested` (as propostas passam sem cartão: tetos folgados). */
export async function seedRound(rig: Rig, p: ReturnType<typeof pipelineFor>): Promise<SeededRound> {
  await setCaps(rig, GENEROUS);
  const { productId } = await publishedProduct(rig, p);
  const { result } = await requestCreatives(rig, productId, { providers: ['fake'] });
  if (!result.started) throw new Error(`a rodada não iniciou: ${result.reason}`);
  await driveAgents(rig, p, result.runId);
  await rig.orchestrator.advance(result.runId);
  await approveRound(rig, result.runId);
  const correlationId = (await runOf(rig, result.runId)).correlation_id;
  return {
    productId,
    runId: result.runId,
    correlationId,
    rows: await creativesOf(rig, result.runId),
  };
}

/** Bytes que não se repetem (um deslocamento errado no `Range` mudaria o conteúdo e o teste veria). */
export function patternBytes(length: number, seed = 7): Uint8Array {
  const bytes = new Uint8Array(length);
  let state = seed;
  for (let i = 0; i < length; i += 1) {
    state = (state * 1_103_515_245 + 12_345) & 0x7fffffff;
    bytes[i] = state & 0xff;
  }
  return bytes;
}

export const sha256Of = (bytes: Uint8Array): string =>
  createHash('sha256').update(bytes).digest('hex');

/**
 * O que o X5 faz ao baixar o vídeo: guarda o arquivo no armazenamento e grava a linha (`requested → generating → generated`).
 * Devolve a chave do objeto.
 */
export async function storeVideo(
  rig: Rig,
  store: MediaWriter,
  round: { productId: string },
  creativeId: string,
  bytes: Uint8Array,
  patch: Parameters<typeof generate>[2] = {},
): Promise<{ key: string; sha256: string }> {
  const sha256 = sha256Of(bytes);
  const key = mediaKey({ productId: round.productId, creativeId, sha256 });
  await store.put(key, bytes, 'video/mp4');
  await generate(rig, creativeId, {
    ...patch,
    bytes: bytes.byteLength,
    mediaUri: mediaUriOf(key),
    sha256,
  });
  return { key, sha256 };
}

export { GENEROUS };
