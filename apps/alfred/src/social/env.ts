/**
 * De onde vêm as credenciais do comentário que vira DM (M15; ADR-073 ponto 3; INV-001, INV-008). O cofre funde os campos ao ambiente
 * (ADR-045/052/053); a variável é a reserva. Cada processo lê SÓ o seu:
 *  - `alfred-api`: o segredo do app (confere a assinatura do webhook), o token de verificação (o aperto de mão) e os ids da Página e da conta
 *    do Instagram (só comentários delas entram);
 *  - `alfred-executor`: o token da Página que ENVIA (`_WRITE`, só ele) e o id da Página.
 * Faltando qualquer peça, a parte fica DESLIGADA (`null`): o webhook recusa e nada sai (INV-011). Formato errado impede o boot.
 */
type Get = (name: string) => string | undefined;

export interface MetaSocialWebhookConfig {
  /** Contém segredo: nunca registrar. */
  appSecret: string;
  /** Contém segredo: nunca registrar. */
  verifyToken: string;
  pageId: string;
  igUserId: string | null;
}

export interface MetaSocialSendConfig {
  pageId: string;
  /** Contém segredo: nunca registrar. */
  pageTokenWrite: string;
}

const NUMERIC_ID = /^[0-9]{5,40}$/;

export function readMetaSocialWebhook(
  get: Get,
  problems: string[],
): MetaSocialWebhookConfig | null {
  const appSecret = get('META_SOCIAL_APP_SECRET');
  const verifyToken = get('META_SOCIAL_VERIFY_TOKEN');
  const pageId = get('META_SOCIAL_PAGE_ID');
  const igUserId = get('META_SOCIAL_IG_USER_ID') ?? null;
  if (appSecret !== undefined && !/^[A-Za-z0-9]{16,128}$/.test(appSecret)) {
    problems.push(
      'META_SOCIAL_APP_SECRET fora do formato (o segredo do app da Meta: letras e números)',
    );
  }
  if (verifyToken !== undefined && !/^[A-Za-z0-9_-]{16,128}$/.test(verifyToken)) {
    problems.push('META_SOCIAL_VERIFY_TOKEN deve ter de 16 a 128 letras, números, _ ou -');
  }
  if (pageId !== undefined && !NUMERIC_ID.test(pageId))
    problems.push('META_SOCIAL_PAGE_ID deve ser só dígitos');
  if (igUserId !== null && !NUMERIC_ID.test(igUserId))
    problems.push('META_SOCIAL_IG_USER_ID deve ser só dígitos');
  if (appSecret === undefined || verifyToken === undefined || pageId === undefined) return null;
  return { appSecret, verifyToken, pageId, igUserId };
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
