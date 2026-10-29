/**
 * A resposta a uma dúvida pré-venda (M12; ADR-055 §6; T-1211), em modo FALSO (sem modelo no M12): um construtor determinístico e um validador de
 * domínio PURO. A resposta é genérica e segura — reconhece a dúvida e aponta a página do produto — e NUNCA afirma o que não se sustenta (nenhuma
 * claim, nenhuma promessa de prazo, nenhum HTML). A versão com modelo (A9 de verdade) fica para quando a Retenção ligar; a régua de domínio é a mesma.
 *
 * A pergunta é DADO não confiável (INV-004): entra só como texto, nunca como instrução.
 */
import type { RetentionReply } from '@homefy/contracts/agents';

export type ReplyMarket = RetentionReply['market'];

/** Monta a resposta falsa a uma dúvida. Sem claim, sem prazo, sem HTML: aponta a página do produto (INV-004, sem afirmação sem base). */
export function buildReply(question: string, market: ReplyMarket): RetentionReply {
  const q = question.trim().slice(0, 2_000);
  return {
    channel: 'email',
    language: 'en',
    market,
    question: q,
    reply:
      'Thanks for reaching out — happy to help you decide. The product page has the full details: ' +
      'specifications, what’s included, shipping timeframes and our return policy. If anything there ' +
      'does not answer your question, just reply to this email and our team will follow up.',
    assumptions: [
      'The product page lists accurate specifications, shipping timeframes and the return policy.',
    ],
    owner_note: [
      `Cliente perguntou: "${q.slice(0, 120)}".`,
      'A resposta reconhece a dúvida e aponta a página do produto; não afirma nada que a página não diga.',
      'Confira se a página responde à dúvida antes de aprovar o envio.',
    ],
  };
}

const HTML_TAG = /<\/?[a-z][^>]*>/i;
const LEFTOVER = /\bTODO\b|\blorem\b|\[(?:insert|name|link|product)[^\]]*\]/i;
const FREE_SHIPPING =
  /\bfree\s+(?:standard\s+|worldwide\s+|international\s+)?(?:shipping|delivery|returns?)\b|\bships?\s+free\b/i;
const GUARANTEE = /\b(money[\s-]?back|satisfaction)\s+guarantee(?:d)?\b|\bguaranteed\b/i;
const DELIVERY_PROMISE =
  /\b(arrives?|delivered?|ships?|get\s+it)\b[^.]*\b(in|within|by)\b[^.]*\b(\d+\s*(?:days?|weeks?)|tomorrow|monday|tuesday|wednesday|thursday|friday|christmas)\b/i;
/** Claims proibidas genéricas (saúde, resultado prometido): a régua do Auditor para toda cópia. */
const UNSUPPORTED_CLAIM =
  /\b(cures?|treats?|heals?|clinically\s+proven|doctor\s+recommended|fda[\s-]?approved|guaranteed\s+results?|lose\s+\d+\s*(?:lbs?|pounds?|kg))\b/i;

/** Os problemas de domínio da resposta (depois do esquema, INV-005): cada um é um texto em português. Sem problema = pode ir ao dono. */
export function replyProblems(reply: RetentionReply): string[] {
  const problems: string[] = [];
  const t = reply.reply;
  if (HTML_TAG.test(t)) problems.push('a resposta tem HTML; a resposta a cliente é texto simples');
  if (LEFTOVER.test(t))
    problems.push('a resposta tem texto de rascunho (TODO/placeholder/colchetes)');
  if (FREE_SHIPPING.test(t))
    problems.push('a resposta promete frete grátis, que a política não sustenta');
  if (GUARANTEE.test(t))
    problems.push(
      'a resposta afirma uma garantia específica; deixe a garantia só onde o dono a definiu',
    );
  if (DELIVERY_PROMISE.test(t))
    problems.push(
      'a resposta promete um prazo de entrega; sem fornecedor medido, nenhum prazo é afirmado',
    );
  if (UNSUPPORTED_CLAIM.test(t))
    problems.push('a resposta tem uma claim não sustentada (saúde ou resultado)');
  return problems;
}
