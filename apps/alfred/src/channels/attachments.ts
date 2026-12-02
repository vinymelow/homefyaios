/**
 * Os anexos do dono (ADR-067; INV-001, INV-004, INV-006, INV-009). O arquivo é DADO não confiável: o tipo vem da assinatura dos bytes
 * (`sniffMedia`), nunca do nome nem do tipo declarado; os limites vêm da configuração; o arquivo fica no Postgres, só-acréscimo, porque a
 * API não tem a credencial de ESCRITA do R2; cada entrada vira um evento no Ledger na MESMA transação do INSERT. Nenhum nome de arquivo
 * é guardado, e nada aqui lê o conteúdo para decidir algo além do tipo e do tamanho.
 */
import {
  AttachmentSummary,
  type AttachmentLimits,
  type AttachmentUploadResponse,
} from '@homefy/contracts';
import { NotFoundError, uuidv7 } from '@homefy/core';
import type { Pool, PoolClient } from '@homefy/db';
import { createHash } from 'node:crypto';
import type { AttachmentsConfig } from '../config';
import { emit } from '../ledger/emit';
import { sniffMedia } from '../lib/sniff-media';

/** O que o dono lê quando o arquivo não entra. Os códigos viram `problem+json` na rota. */
export interface AttachmentRefusal {
  ok: false;
  status: 413 | 415 | 507;
  code: string;
  title: string;
  message: string;
}

export type StoreResult = ({ ok: true } & AttachmentUploadResponse) | AttachmentRefusal;

const MIB = 1024 * 1024;
const size = (bytes: number): string =>
  bytes >= MIB ? `${Math.floor(bytes / MIB)} MB` : `${Math.max(1, Math.floor(bytes / 1024))} KB`;

/** O tipo que o navegador declarou, sem parâmetros e em minúsculas; `image/jpg` é um apelido comum do `image/jpeg`. */
export function declaredMimeOf(contentType: string | undefined): string {
  const bare = (contentType ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
  return bare === 'image/jpg' ? 'image/jpeg' : bare;
}

interface Row {
  id: string;
  kind: 'image' | 'video';
  mime: string;
  bytes: number;
  sha256: string;
  call_id: string | null;
  created_at: Date;
}

const SUMMARY_COLUMNS = 'id, kind, mime, bytes, sha256, call_id, created_at';

const toSummary = (row: Row): AttachmentSummary =>
  AttachmentSummary.parse({
    id: row.id,
    kind: row.kind,
    mime: row.mime,
    bytes: row.bytes,
    sha256: row.sha256,
    createdAt: row.created_at.toISOString(),
    callId: row.call_id,
  });

export async function usedBytes(db: Pool | PoolClient): Promise<number> {
  const { rows } = await db.query<{ used: string }>(
    'SELECT COALESCE(sum(bytes), 0)::text AS used FROM owner_attachments',
  );
  return Number(rows[0]?.used ?? 0);
}

export async function attachmentLimits(
  db: Pool | PoolClient,
  limits: AttachmentsConfig,
): Promise<AttachmentLimits> {
  return {
    imageBytes: limits.maxImageBytes,
    videoBytes: limits.maxVideoBytes,
    totalBytes: limits.maxTotalBytes,
    usedBytes: await usedBytes(db),
  };
}

export interface StoreInput {
  data: Buffer;
  /** O `Content-Type` da requisição, como veio (o servidor só o confere com a assinatura). */
  contentType: string | undefined;
  callId: string | null;
  limits: AttachmentsConfig;
}

export async function storeAttachment(tx: PoolClient, input: StoreInput): Promise<StoreResult> {
  const { data, limits } = input;
  const sniffed = sniffMedia(data);
  if (sniffed === null) {
    return {
      ok: false,
      status: 415,
      code: 'attachment.unsupported_type',
      title: 'Formato não aceito',
      message:
        'Esse formato não é aceito. Envie imagem PNG, JPEG, WebP ou GIF, ou vídeo MP4, MOV ou WebM.',
    };
  }
  // O navegador pode não saber o tipo (vem vazio ou `application/octet-stream`): vale a assinatura. Um tipo declarado DIFERENTE dela é recusado.
  const declared = declaredMimeOf(input.contentType);
  if (declared !== '' && declared !== 'application/octet-stream' && declared !== sniffed.mime) {
    return {
      ok: false,
      status: 415,
      code: 'attachment.type_mismatch',
      title: 'Tipo diferente do arquivo',
      message: 'O arquivo não é do tipo que o envio diz. Nada foi guardado.',
    };
  }
  const max = sniffed.kind === 'image' ? limits.maxImageBytes : limits.maxVideoBytes;
  if (data.length > max) {
    return {
      ok: false,
      status: 413,
      code: 'attachment.too_large',
      title: 'Arquivo grande demais',
      message: `O arquivo tem ${size(data.length)} e o limite para ${sniffed.kind === 'image' ? 'imagem' : 'vídeo'} é ${size(max)}.`,
    };
  }

  const sha256 = createHash('sha256').update(data).digest('hex');
  const { rows: existing } = await tx.query<Row>(
    `SELECT ${SUMMARY_COLUMNS} FROM owner_attachments WHERE sha256 = $1`,
    [sha256],
  );
  if (existing[0] !== undefined) {
    return { ok: true, attachment: toSummary(existing[0]), duplicate: true };
  }

  if (input.callId !== null) {
    const { rows } = await tx.query('SELECT 1 FROM voice_calls WHERE id = $1', [input.callId]);
    if (rows.length === 0) {
      throw new NotFoundError('voice.call_not_found', 'Essa conversa por voz não existe.');
    }
  }

  if ((await usedBytes(tx)) + data.length > limits.maxTotalBytes) {
    return {
      ok: false,
      status: 507,
      code: 'attachment.storage_full',
      title: 'Espaço dos anexos cheio',
      message: 'O espaço reservado para anexos acabou. Nada foi guardado.',
    };
  }

  const id = uuidv7();
  const { rows } = await tx.query<Row>(
    `INSERT INTO owner_attachments (id, kind, mime, bytes, sha256, data, call_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     RETURNING ${SUMMARY_COLUMNS}`,
    [id, sniffed.kind, sniffed.mime, data.length, sha256, data, input.callId],
  );
  const attachment = toSummary(rows[0] as Row);
  await emit(tx, {
    type: 'owner.attachment.received',
    subject: { type: 'attachment', id },
    actor: 'operator',
    payload: {
      attachmentId: id,
      kind: attachment.kind,
      mime: attachment.mime,
      bytes: attachment.bytes,
      sha256,
      callId: input.callId,
    },
    idempotencyKey: `attachment:received:${sha256}`,
  });
  return { ok: true, attachment, duplicate: false };
}

export async function listAttachments(
  db: Pool | PoolClient,
  limit = 50,
): Promise<AttachmentSummary[]> {
  const { rows } = await db.query<Row>(
    `SELECT ${SUMMARY_COLUMNS} FROM owner_attachments ORDER BY created_at DESC, id DESC LIMIT $1`,
    [limit],
  );
  return rows.map(toSummary);
}

export interface AttachmentContent {
  mime: string;
  bytes: number;
  sha256: string;
  data: Buffer;
}

export async function readAttachment(
  db: Pool | PoolClient,
  id: string,
): Promise<AttachmentContent | null> {
  const { rows } = await db.query<AttachmentContent>(
    'SELECT mime, bytes, sha256, data FROM owner_attachments WHERE id = $1',
    [id],
  );
  return rows[0] ?? null;
}
