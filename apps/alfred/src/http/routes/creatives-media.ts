/**
 * O proxy do vídeo (`GET /api/creatives/:id/media`; M5, T-510; ADR-041 ponto 6; IMPLEMENTATION.md §10.6 e §11.2).
 *
 * O Jarvis toca o vídeo por AQUI e só por aqui: o navegador nunca vê o endereço do R2 nem uma URL assinada, e a CSP continua
 * `media-src 'self'`. A rota fica atrás da sessão (cookie) e só lê, com a credencial de LEITURA do R2 (G-106): a API não tem como
 * escrever no armazenamento. Cada byte que vem de lá é conteúdo NÃO confiável (INV-004), então só sai como vídeo:
 *
 *  - `Content-Type: video/mp4` é FIXO, nunca o que o armazenamento diz; `X-Content-Type-Options: nosniff`; `Content-Disposition: inline`
 *    sem nome (o nome do arquivo nunca vem de dado de fora); `Content-Security-Policy: sandbox` e `Cross-Origin-Resource-Policy`,
 *    para o arquivo, aberto direto numa aba, não executar nada;
 *  - o objeto é achado pela chave que o X5 gravou em `creatives.media_uri`, que só vale se for EXATAMENTE uma chave de vídeo
 *    (`creatives/<produto>/<criativo>/<sha256>.mp4`); o tamanho que vale é o do banco, e um objeto de outro tamanho não é servido;
 *  - `Range` de um trecho (como o `<video>` pede para tocar e pular): 206 com `Content-Range`, 416 se o trecho não existe, e o que o
 *    servidor pode ignorar ele ignora e manda tudo (`lib/byte-range.ts`);
 *  - o corpo sai em janelas de `windowBytes` pedidas ao armazenamento uma de cada vez (a memória não depende do tamanho do vídeo), e
 *    a conexão que o navegador fecha para a leitura (o Fastify destrói o fluxo, e o gerador para);
 *  - como a chave leva o hash do conteúdo, o arquivo nunca muda: `ETag` forte, `If-None-Match` (304) e `If-Range`. O cache é
 *    `private` (só o navegador do dono).
 */
import { ExternalServiceError, NotFoundError } from '@homefy/core';
import type { Pool } from '@homefy/db';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { Readable } from 'node:stream';
import { z } from 'zod';
import { isMediaStoreError } from '../../connectors/storage/errors';
import { keyOfMediaUri } from '../../connectors/storage/key';
import type { MediaReader } from '../../connectors/storage/types';
import { parseByteRange } from '../../lib/byte-range';
import { attachment, slugify } from '../../lib/filename';
import { problemFor, sendProblem } from '../problem';

/** Quantos bytes o proxy pede ao armazenamento de cada vez. */
export const DEFAULT_MEDIA_WINDOW_BYTES = 4 * 1024 * 1024;

export interface CreativeMediaDeps {
  pool: Pool;
  /** O leitor do armazenamento (só leitura). `null` = `R2_ENDPOINT` não está configurado: a rota responde 503. */
  media: MediaReader | null;
  /** O tamanho da janela de leitura; os testes o encurtam para exercitar vários pedidos num vídeo pequeno. */
  windowBytes?: number;
}

interface MediaRow {
  media_uri: string | null;
  media_sha256: string | null;
  media_bytes: string | null;
}

/** `ETag` forte: o conteúdo é endereçado pelo hash, então o mesmo ETag é sempre o mesmo arquivo. */
const etagOf = (sha256: string): string => `"${sha256}"`;

/** O valor de um cabeçalho como texto (se vier repetido, junta). */
const headerText = (value: string | string[] | undefined): string | undefined =>
  Array.isArray(value) ? value.join(', ') : value;

const matchesEtag = (header: string | string[] | undefined, etag: string): boolean => {
  const text = headerText(header);
  if (text === undefined) return false;
  return text
    .split(',')
    .map((candidate) => candidate.trim().replace(/^W\//, ''))
    .some((candidate) => candidate === etag || candidate === '*');
};

export function registerCreativeMediaRoutes(api: FastifyInstance, deps: CreativeMediaDeps): void {
  const { pool, media } = deps;
  const windowBytes = Math.max(1, deps.windowBytes ?? DEFAULT_MEDIA_WINDOW_BYTES);

  api.get('/creatives/:id/media', async (request: FastifyRequest, reply) => {
    const { id } = z.object({ id: z.uuid() }).parse(request.params);
    // `?download=1` (biblioteca, M5b): o MESMO arquivo, como anexo. O nome vem do nome do criativo (padrão do Alfred) por um slug ASCII.
    const download =
      z.object({ download: z.literal('1').optional() }).parse(request.query).download === '1';
    const { rows } = await pool.query<MediaRow & { name: string }>(
      'SELECT media_uri, media_sha256, media_bytes::text AS media_bytes, name FROM creatives WHERE id = $1',
      [id],
    );
    const row = rows[0];
    if (!row) throw new NotFoundError('creative.not_found', 'vídeo não encontrado');
    const key = row.media_uri === null ? null : keyOfMediaUri(row.media_uri);
    const total = row.media_bytes === null ? Number.NaN : Number(row.media_bytes);
    if (key === null || row.media_sha256 === null || !Number.isSafeInteger(total) || total < 1) {
      throw new NotFoundError(
        'creative.no_media',
        'Este vídeo ainda não tem arquivo: ele não foi gerado, ou a geração falhou.',
      );
    }
    if (media === null) {
      return sendProblem(
        request,
        reply,
        problemFor(503, 'creatives.media_unavailable', 'Armazenamento indisponível', {
          detail: 'O armazenamento dos vídeos não está configurado neste ambiente.',
        }),
      );
    }

    const etag = etagOf(row.media_sha256);
    void reply
      .header('Content-Type', 'video/mp4')
      .header('Accept-Ranges', 'bytes')
      .header('ETag', etag)
      // O arquivo não muda (o hash está na chave): o navegador do dono pode guardar. Só o dele (`private`).
      .header('Cache-Control', 'private, max-age=3600')
      .header(
        'Content-Disposition',
        download ? attachment(`${slugify(row.name, 'video', 80)}.mp4`) : 'inline',
      )
      .header('Content-Security-Policy', "default-src 'none'; sandbox")
      .header('Cross-Origin-Resource-Policy', 'same-origin');

    if (matchesEtag(request.headers['if-none-match'], etag)) {
      return reply.code(304).send();
    }

    // `If-Range` com outro ETag: o navegador tem uma cópia velha, e o certo é o arquivo inteiro.
    const ifRange = headerText(request.headers['if-range']);
    const rangeHeader =
      ifRange !== undefined && ifRange.trim() !== etag
        ? undefined
        : headerText(request.headers.range);
    const range = parseByteRange(rangeHeader, total);
    if (range.kind === 'unsatisfiable') {
      void reply.header('Content-Range', `bytes */${total}`);
      return sendProblem(
        request,
        reply,
        problemFor(416, 'creatives.range_not_satisfiable', 'Trecho fora do vídeo', {
          detail: 'O trecho pedido não existe neste vídeo.',
        }),
      );
    }
    const start = range.kind === 'partial' ? range.start : 0;
    const end = range.kind === 'partial' ? range.end : total - 1;
    if (range.kind === 'partial') {
      void reply.code(206).header('Content-Range', `bytes ${start}-${end}/${total}`);
    }
    void reply.header('Content-Length', String(end - start + 1));

    // HEAD: só os cabeçalhos. O Fastify descarta o corpo de um HEAD (e só preserva o `Content-Length` se vier um fluxo): um fluxo vazio.
    if (request.method === 'HEAD') return reply.send(Readable.from([]));

    // O primeiro pedaço é lido ANTES de responder: se o armazenamento não tem o objeto, ou ele não é do tamanho que o banco guardou,
    // a resposta é um erro de verdade (e não um 200 cortado).
    const first = await readWindow(
      media,
      key,
      start,
      Math.min(end, start + windowBytes - 1),
      total,
    );
    if (first === null) {
      throw new NotFoundError(
        'creative.no_media',
        'O arquivo deste vídeo não foi encontrado no armazenamento.',
      );
    }
    const body = Readable.from(windows(media, key, first, start, end, total, windowBytes), {
      objectMode: false,
    });
    return reply.send(body);
  });
}

/** Um pedaço do vídeo; `null` se o objeto não existe. Um objeto de outro tamanho que o do banco é erro (não se serve o que não é o vídeo gravado). */
async function readWindow(
  media: MediaReader,
  key: string,
  start: number,
  end: number,
  expectedTotal: number,
): Promise<Uint8Array | null> {
  let object;
  try {
    object = await media.get(key, { start, end });
  } catch (error) {
    // O armazenamento fora do ar é falha de serviço externo (502 genérico); a mensagem dele nunca sobe.
    if (isMediaStoreError(error)) {
      throw unreadable();
    }
    throw error;
  }
  if (object === null) return null;
  if (object.totalBytes !== expectedTotal || object.bytes.byteLength !== end - start + 1) {
    throw unreadable();
  }
  return object.bytes;
}

/** O armazenamento não entregou o vídeo como o banco o guardou: 502, e a causa só vai para o log (INV-004). */
const unreadable = (): ExternalServiceError =>
  new ExternalServiceError('r2', 'o armazenamento não devolveu o vídeo como o banco o guardou', {
    code: 'creatives.media_unreadable',
    retryable: true,
  });

async function* windows(
  media: MediaReader,
  key: string,
  first: Uint8Array,
  start: number,
  end: number,
  total: number,
  windowBytes: number,
): AsyncGenerator<Uint8Array> {
  yield first;
  let next = start + first.byteLength;
  while (next <= end) {
    const to = Math.min(end, next + windowBytes - 1);
    const chunk = await readWindow(media, key, next, to, total);
    if (chunk === null) throw unreadable();
    yield chunk;
    next += chunk.byteLength;
  }
}
