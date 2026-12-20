/**
 * Os avisos que o Alfred manda ao dono sem ele ter pedido (ADR-039 pontos 6 e 7): kill switch, limite estourado, saúde, vencimento,
 * resultado de ação e a decisão tomada em outro canal. Funções PURAS: o mesmo dado dá o mesmo texto. O que um agente, um
 * componente ou o Shopify escreveu (o motivo, o detalhe, o erro) é DADO e entra cortado e em linha única (INV-004).
 */
import { formatUsd, oneLine } from './format';
import { killswitchLabel } from './summaries';

/**
 * Os componentes cuja queda é crítica (G-78): sem o banco, a loja ou o WhatsApp o Alfred não consegue nem avisar o dono do resto.
 * Qualquer outro `health.degraded` fica só no Jarvis.
 */
export const ESSENTIAL_COMPONENTS: readonly string[] = ['database', 'shopify', 'evolution'];
export const isEssentialComponent = (component: string): boolean =>
  ESSENTIAL_COMPONENTS.includes(component);

/** Rótulo curto de quem decidiu (`approval.decided.via`). */
const VIA_LABEL = { jarvis: 'no Jarvis', whatsapp: 'pelo WhatsApp', voice: 'por voz' } as const;
const DECISION_LABEL = { approve: 'aprovado', reject: 'rejeitado', defer: 'adiado' } as const;

/** O cartão em uma expressão: `#214 · Escorredor de silicone`, ou só `#214` sem produto. */
export function cardTag(code: number, productTitle: string | null | undefined): string {
  return productTitle ? `#${code} · ${oneLine(productTitle, 80)}` : `#${code}`;
}

export function killswitchAlert(from: number, to: number, reason: string): string {
  return [
    `KILL SWITCH subiu: nível ${from} → ${to} (${killswitchLabel(to)}).`,
    `Motivo: ${oneLine(reason, 200)}`,
    to === 3
      ? 'Nada será executado. Para baixar, use o Jarvis (passkey).'
      : 'Para baixar, use o Jarvis (passkey).',
  ].join('\n');
}

/** Valor de um teto: centavos viram dólares; os demais números ficam como são. */
const limitValue = (limitKey: string, n: number): string =>
  limitKey.endsWith('_cents') && Number.isInteger(n) ? formatUsd(n) : String(n);

export function limitAlert(limitKey: string, ceiling: number, observed: number): string {
  return `Limite estourado: ${limitKey}. Observado ${limitValue(limitKey, observed)} contra o teto ${limitValue(limitKey, ceiling)}. A ação foi negada.`;
}

export function healthDegradedAlert(component: string, detail: string): string {
  return `Atenção: ${oneLine(component, 40)} com problema. ${oneLine(detail, 200)}`;
}

export function healthRecoveredAlert(component: string, detail: string): string {
  return `Normalizado: ${oneLine(component, 40)}. ${oneLine(detail, 200)}`;
}

export function expiredNotice(code: number, productTitle: string | null | undefined): string {
  return `Venceu o cartão ${cardTag(code, productTitle)}: sem resposta, nada foi feito.`;
}

export function decidedElsewhereNotice(
  code: number,
  productTitle: string | null | undefined,
  decision: keyof typeof DECISION_LABEL,
  via: keyof typeof VIA_LABEL,
): string {
  return `Decidido ${VIA_LABEL[via]}: ${DECISION_LABEL[decision]} ${cardTag(code, productTitle)}.`;
}

/** O que a ação fez, no particípio, para "Pronto #214: página publicada." */
function actionDone(actionType: string): string {
  switch (actionType) {
    case 'shopify.publish_page':
      return 'página publicada';
    case 'shopify.update_description':
      return 'descrição atualizada';
    case 'shopify.revert_page':
      return 'página revertida';
    case 'shopify.create_draft_product':
      return 'rascunho criado na loja (clientes ainda não veem)';
    case 'video.generate':
      return 'vídeo gerado';
    default:
      return `executado (${actionType})`;
  }
}

export function actionSucceededNotice(
  actionType: string,
  code: number | null,
  productTitle: string | null | undefined,
): string {
  return `Pronto${code === null ? '' : ` ${cardTag(code, productTitle)}`}: ${actionDone(actionType)}.`;
}

export function actionFailedNotice(
  actionType: string,
  code: number | null,
  productTitle: string | null | undefined,
  error: string,
): string {
  return `Falhou${code === null ? '' : ` ${cardTag(code, productTitle)}`}: ${actionType}. Motivo: ${oneLine(error, 200)}. Nada mais acontece sem você.`;
}

/** O direct automático do comentário falhou (M15; ADR-073): um aviso por dia, sem o que a Meta respondeu (INV-004). */
export function socialReplyFailedNotice(error: string): string {
  return `Direct automático falhou hoje: ${oneLine(error, 200)}. Os próximos seguem tentando; veja em Social no Jarvis.`;
}

export function actionRolledBackNotice(
  code: number | null,
  productTitle: string | null | undefined,
): string {
  return `Revertido${code === null ? '' : ` ${cardTag(code, productTitle)}`}: voltou ao que era antes.`;
}

/** O que a ação automática fez, para "Automático: anúncio pausado". */
function autoDone(actionType: string): string {
  switch (actionType) {
    case 'ads.pause':
      return 'anúncio pausado';
    case 'ads.create_paused':
      return 'rascunho do teste de anúncios criado, tudo PAUSADO';
    case 'shopify.update_description':
      return 'descrição do produto em rascunho atualizada na loja';
    default:
      return `liberado (${actionType})`;
  }
}

/** Como desfazer, por ação (M12; ADR-054 ponto 6: "avisa e desfaz"). Reativar um anúncio nunca é automático: é só seu. */
function undoHint(actionType: string): string {
  switch (actionType) {
    case 'ads.pause':
      return 'Reativar é só com você, na tela Anúncios.';
    case 'ads.create_paused':
      return 'Nada está no ar; para desfazer, use a tela Anúncios.';
    case 'shopify.update_description':
      return 'Para desfazer, use Reverter na aba Publicações.';
    default:
      return 'Para desfazer, use o Jarvis.';
  }
}

/**
 * A ação que a política liberou SOZINHA e que a regra pede para avisar (`auto_notice`; M12, ADR-054 ponto 6; POL-PAUSE-001, e POL-ADS-001 e
 * POL-PAGE-002 depois do portão de 14 dias). O dono fica sabendo na hora e lê como desfazer; nada aqui pede resposta.
 */
export function autoAllowedNotice(
  actionType: string,
  productTitle: string | null | undefined,
  ruleId: string,
): string {
  const product = productTitle ? ` · ${oneLine(productTitle, 80)}` : '';
  return `Automático${product}: ${autoDone(actionType)} (regra ${ruleId}). ${undoHint(actionType)}`;
}
