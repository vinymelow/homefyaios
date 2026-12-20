/**
 * O token que ENVIA a DM (M15; ADR-073 ponto 3; INV-001, INV-008): só o `alfred-executor` o lê. O cofre o funde ao ambiente (ADR-045/052/053); a
 * variável é a reserva. Faltando a Página ou o token, o envio fica DESLIGADO (`null`): toda DM é pulada com `credential_missing` (INV-011).
 */
import { NUMERIC_ID } from '../social/env';

type Get = (name: string) => string | undefined;

export interface MetaSocialSendConfig {
  pageId: string;
  /** Contém segredo: nunca registrar. */
  pageTokenWrite: string;
}

export function readMetaSocialSend(get: Get, problems: string[]): MetaSocialSendConfig | null {
  const pageId = get('META_SOCIAL_PAGE_ID');
  const pageTokenWrite = get('META_SOCIAL_PAGE_TOKEN_WRITE');
  if (pageId !== undefined && !NUMERIC_ID.test(pageId))
    problems.push('META_SOCIAL_PAGE_ID deve ser só dígitos');
  if (pageTokenWrite !== undefined && !/^[A-Za-z0-9_-]{20,1024}$/.test(pageTokenWrite)) {
    problems.push('META_SOCIAL_PAGE_TOKEN_WRITE fora do formato');
  }
  if (pageId === undefined || pageTokenWrite === undefined) return null;
  return { pageId, pageTokenWrite };
}
