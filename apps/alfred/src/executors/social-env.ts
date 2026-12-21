/**
 * O token que ENVIA a DM (M15; ADR-073 ponto 3; INV-001, INV-008): só o `alfred-executor` o lê. O cofre o funde ao ambiente (ADR-045/052/053); a
 * variável é a reserva. Faltando a Página ou o token, o envio fica DESLIGADO (`null`): toda DM é pulada com `credential_missing` (INV-011).
 */
import { parseFakeVideoUrl } from '../connectors/video/fake/remote';
import { NUMERIC_ID } from '../social/env';

type Get = (name: string) => string | undefined;

export interface MetaSocialSendConfig {
  pageId: string;
  /** Contém segredo: nunca registrar. */
  pageTokenWrite: string;
  /** A conta do Instagram: sem ela, um Reel colado só pelo link não tem o id achado (G-243) e o cartão falha pedindo o id. */
  igUserId: string | null;
}

export function readMetaSocialSend(get: Get, problems: string[]): MetaSocialSendConfig | null {
  const pageId = get('META_SOCIAL_PAGE_ID');
  const pageTokenWrite = get('META_SOCIAL_PAGE_TOKEN_WRITE');
  if (pageId !== undefined && !NUMERIC_ID.test(pageId))
    problems.push('META_SOCIAL_PAGE_ID deve ser só dígitos');
  if (pageTokenWrite !== undefined && !/^[A-Za-z0-9_-]{20,1024}$/.test(pageTokenWrite)) {
    problems.push('META_SOCIAL_PAGE_TOKEN_WRITE fora do formato');
  }
  const igUserId = get('META_SOCIAL_IG_USER_ID');
  if (igUserId !== undefined && !NUMERIC_ID.test(igUserId))
    problems.push('META_SOCIAL_IG_USER_ID deve ser só dígitos');
  if (pageId === undefined || pageTokenWrite === undefined) return null;
  return { pageId, pageTokenWrite, igUserId: igUserId ?? null };
}

/**
 * `META_SOCIAL_FAKE_URL`: a Meta falsa DE REDE (`fake-meta-social`, T-1611; INV-013). Só vale com `CONNECTORS_MODE=fake`. Com ela, o X6 usa o
 * adaptador HTTP de verdade contra a falsa e precisa do token como em produção (sem token: `credential_missing`); sem ela, a Meta falsa de
 * processo (sem rede). Devolve a origem (`http://host:porta`) ou `null`.
 */
export function readMetaSocialFakeUrl(
  get: Get,
  connectorsMode: string,
  problems: string[],
): string | null {
  const raw = get('META_SOCIAL_FAKE_URL');
  if (raw === undefined) return null;
  if (connectorsMode !== 'fake') {
    problems.push('META_SOCIAL_FAKE_URL só vale com CONNECTORS_MODE=fake (INV-013)');
    return null;
  }
  const url = parseFakeVideoUrl(raw);
  if (url === null) {
    problems.push(
      'META_SOCIAL_FAKE_URL deve ser http://host:porta, sem credencial, caminho ou parâmetros',
    );
    return null;
  }
  return url.origin;
}
