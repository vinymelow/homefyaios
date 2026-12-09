/**
 * O que as ferramentas de voz DIZEM ao modelo (ADR-040 ponto 3; Manual dos Agentes §5.1, variante de voz): texto curto, em
 * português, com números arredondados e falados, sem tabelas. Tudo montado por código a partir do banco (nenhum número vem de
 * fora dele).
 *
 * O texto que veio de fora (título de produto, justificativa de quem propôs, nome do fornecedor) é DADO, nunca ordem (INV-004): ele
 * entra sempre entre « e », sem quebra de linha nem caractere de controle, e cortado. O prompt da voz diz ao modelo que o que está
 * entre « » só pode ser lido como citação.
 */
import type { ApprovalCard } from '@homefy/contracts';
import type { BriefingData, OpenCard } from '../briefing';
import {
  actionLabel,
  describeOutcome,
  formatSpan,
  formatWhen,
  oneLine,
  riskLabel,
} from '../format';
import { killswitchLabel, percentOf } from '../summaries';

/** O texto de fora entre « », limpo: uma linha, sem controle nem marcas invisíveis (bidirecionais, largura zero) e cortado em `max`. */
export function asData(text: string, max = 100): string {
  const clean = text
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ')
    .replace(/[«»]/g, '"')
    .replace(/\s+/g, ' ')
    .trim();
  return `«${oneLine(clean, max)}»`;
}

const grouped = (n: number): string => n.toLocaleString('pt-BR');

/** Dólares falados a partir de centavos inteiros: exato até US$ 100, depois "cerca de" arredondado. */
export function spokenDollars(cents: number): string {
  if (cents <= 0) return 'zero dólares';
  if (cents < 100) return `${cents} ${cents === 1 ? 'centavo' : 'centavos'}`;
  if (cents < 10_000) {
    const dollars = Math.floor(cents / 100);
    const rest = cents % 100;
    const head = `${dollars} ${dollars === 1 ? 'dólar' : 'dólares'}`;
    return rest === 0 ? head : `${head} e ${rest} ${rest === 1 ? 'centavo' : 'centavos'}`;
  }
  const dollars = cents / 100;
  const rounded = dollars < 1000 ? Math.round(dollars / 10) * 10 : Math.round(dollars / 100) * 100;
  return `cerca de ${grouped(rounded)} dólares`;
}

/** O custo de IA (micro-dólares) falado: arredonda ao centavo. */
export const spokenMicros = (micros: number): string => spokenDollars(Math.round(micros / 10_000));

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/** Os cartões abertos, do mais antigo ao mais novo, em frases curtas. No máximo `max`; o resto vira "e mais N". */
export function spokenCards(
  cards: readonly OpenCard[],
  context: { timeZone: string; now: Date },
  max = 5,
): string {
  if (cards.length === 0) return 'Nenhum cartão aberto.';
  const lines = cards.slice(0, max).map((card) => {
    const product = card.product === null ? '' : ` ${asData(card.product, 60)}`;
    return `Cartão ${card.code}: ${actionLabel(card.action)}${product}, vence ${formatWhen(card.expiresAt, context.timeZone, context.now)}.`;
  });
  const more = cards.length > max ? ` E mais ${cards.length - max}.` : '';
  return `${plural(cards.length, 'cartão aberto', 'cartões abertos')}. ${lines.join(' ')}${more}`;
}

/** `get_status`: o resumo da operação para falar em voz alta (sem inventar o que ainda não tem dado). */
export function spokenStatus(data: BriefingData): string {
  const parts: string[] = [];
  parts.push(
    data.killswitchLevel === 0
      ? 'Kill switch normal.'
      : `Kill switch no nível ${data.killswitchLevel}: ${killswitchLabel(data.killswitchLevel)}.`,
  );
  const oldest = data.cards[0];
  parts.push(
    oldest === undefined
      ? 'Nenhum cartão aberto.'
      : `${plural(data.cards.length, 'cartão aberto', 'cartões abertos')}; o mais antigo espera há ${formatSpan(oldest.requestedAt, data.now)}.`,
  );
  if (data.failures.count > 0) {
    parts.push(
      `${plural(data.failures.count, 'ação falhou', 'ações falharam')} nas últimas 12 horas.`,
    );
  }
  if (data.blockedProducts > 0) {
    parts.push(`${plural(data.blockedProducts, 'produto bloqueado', 'produtos bloqueados')}.`);
  }
  if (data.running.count > 0) {
    parts.push(`${plural(data.running.count, 'execução em andamento', 'execuções em andamento')}.`);
  }
  if (data.degraded.length > 0) {
    parts.push(`Com problema: ${data.degraded.slice(0, 4).join(', ')}.`);
  }
  parts.push(
    data.capCents === null
      ? `Custo de IA hoje: ${spokenMicros(data.costMicros.today)}, sem teto definido.`
      : `Custo de IA hoje: ${spokenMicros(data.costMicros.today)}${
          data.capCents === 0
            ? ''
            : `, ${percentOf(data.costMicros.today, data.capCents)} por cento do teto`
        }.`,
  );
  parts.push('Vendas, margem e anúncios: use store_numbers.');
  return parts.join(' ');
}

/** `explain`: por que um cartão existe, para falar. */
export function spokenCard(
  card: ApprovalCard,
  context: { timeZone: string; now: Date; strongAboveCents: number },
): string {
  const lines: string[] = [];
  const product = card.product === null ? '' : ` ${asData(card.product.title, 60)}`;
  lines.push(`Cartão ${card.shortCode}: ${actionLabel(card.actionType)}${product}.`);
  lines.push(`Estado: ${describeOutcome(card)}.`);
  lines.push(
    `Risco ${riskLabel(card.risk)}; valor em risco ${spokenDollars(card.moneyAtRiskCents)}.`,
  );
  if (card.status === 'awaiting_approval') {
    lines.push(
      `Prazo: ${formatWhen(new Date(card.expiresAt), context.timeZone, context.now)}; sem resposta, nada acontece.`,
    );
  }
  const verdict = card.policy.at(-1);
  if (verdict !== undefined) lines.push(`Política: ${oneLine(verdict.reason, 160)}`);
  if (card.summary.kind === 'publish_page') {
    lines.push(
      card.summary.verdict === 'NONE'
        ? 'A página ainda não foi auditada.'
        : `Auditoria ${card.summary.verdict}, ${plural(card.summary.issueCount, 'aviso', 'avisos')}.`,
    );
  }
  if (card.rationale.trim() !== '') {
    lines.push(`Quem propôs justificou, como citação: ${asData(card.rationale, 200)}.`);
  }
  if (card.strongRequired) {
    lines.push(
      `Para aprovar este é preciso o Jarvis com passkey: o valor passa de ${spokenDollars(context.strongAboveCents)}.`,
    );
  }
  return oneLine(lines.join(' '), 1400);
}
