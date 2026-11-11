/**
 * O que o X1 guarda em `actions.rollback` (INV-003, IMPLEMENTATION.md §10.1): como desfazer a ação. Gravado ANTES da escrita,
 * com o `afterHash` ainda vazio, e completado quando a releitura da loja confirma o que ficou lá. Quem lê esta forma (a
 * reversão, a retomada de uma ação parada) a valida: um `rollback` que não bate é "não sei desfazer", nunca um palpite.
 */
import { ACTION_FAILURE_CODES, type ActionFailureCode } from '@homefy/contracts';
import { draftProductTag } from '@homefy/contracts/proposals';
import { z } from 'zod';

export const RESTORE_KIND = 'shopify.restore_product';

export const RestoreRecord = z.strictObject({
  kind: z.literal(RESTORE_KIND),
  /** O snapshot `pre_write` com o estado de antes. */
  snapshotId: z.string().min(1),
  productGid: z.string().min(1),
  /** O que a reversão repõe (G-66: o X1 não toca nas tags). */
  fields: z.tuple([z.literal('descriptionHtml'), z.literal('seo')]),
  /**
   * A impressão (`fieldsHash`) da página como a loja a devolveu logo depois da escrita. A reversão compara a loja com ela:
   * se mudou, alguém editou depois (deriva, INV-006). `null` enquanto a escrita não foi confirmada.
   */
  afterHash: z.string().nullable(),
});
export type RestoreRecord = z.infer<typeof RestoreRecord>;

export const restoreRecord = (
  snapshotId: string,
  productGid: string,
  afterHash: string | null,
): RestoreRecord => ({
  kind: RESTORE_KIND,
  snapshotId,
  productGid,
  fields: ['descriptionHtml', 'seo'],
  afterHash,
});

/** `null` se o JSON não é um registro de restauração válido (ação sem como desfazer, ou escrita por outra versão). */
export function parseRestoreRecord(value: unknown): RestoreRecord | null {
  const parsed = RestoreRecord.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/**
 * O que o X1 guarda em `actions.rollback` ao criar um RASCUNHO de produto (ADR-059, G-202). Gravado ANTES da criação, com o
 * `productGid` ainda vazio (a etiqueta já diz como achar o produto), e completado quando a releitura confirma o rascunho.
 * `removal: 'manual'`: o Alfred nunca apaga um produto sozinho (INV-006); quem remove o rascunho é o dono, no admin da Shopify.
 */
export const DRAFT_KIND = 'shopify.draft_product';

export const DraftRecord = z.strictObject({
  kind: z.literal(DRAFT_KIND),
  /** A etiqueta que o rascunho carrega na loja: `alfred-proposal-<id da proposta>`. */
  tag: z.string().min(1),
  /** `null` enquanto a criação não foi confirmada. */
  productGid: z.string().min(1).nullable(),
  removal: z.literal('manual'),
});
export type DraftRecord = z.infer<typeof DraftRecord>;

export const draftRecord = (tag: string, productGid: string | null): DraftRecord => ({
  kind: DRAFT_KIND,
  tag,
  productGid,
  removal: 'manual',
});

export function parseDraftRecord(value: unknown): DraftRecord | null {
  const parsed = DraftRecord.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/** A etiqueta de uma proposta de rascunho (a do contrato: o sincronizador lê a mesma). */
export const draftTag = draftProductTag;

/** Por que uma ação termina `failed`: o código vai em `actions.response.failure.code`, o texto para o dono em `actions.error`. A lista é do contrato (o Jarvis traduz cada código). */
export const FAILURE_CODES = ACTION_FAILURE_CODES;
export type FailureCode = ActionFailureCode;
