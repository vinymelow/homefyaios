/**
 * O que o X1 guarda em `actions.rollback` (INV-003, IMPLEMENTATION.md §10.1): como desfazer a ação. Gravado ANTES da escrita,
 * com o `afterHash` ainda vazio, e completado quando a releitura da loja confirma o que ficou lá. Quem lê esta forma (a
 * reversão, a retomada de uma ação parada) a valida: um `rollback` que não bate é "não sei desfazer", nunca um palpite.
 */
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

/** Por que uma ação termina `failed`: o código vai em `actions.response.failure.code`, o texto para o dono em `actions.error`. */
export const FAILURE_CODES = [
  'bad_proposal',
  'no_gid',
  'target_changed',
  'product_missing',
  'state_mismatch',
  'artifact_missing',
  'html_changed',
  'policy_changed',
  'killswitch',
  'shopify_refused',
  'shopify_error',
  'verification_failed',
  'rollback_failed',
  'drift',
  'not_revertible',
  'snapshot_missing',
  'stuck',
] as const;
export type FailureCode = (typeof FAILURE_CODES)[number];
