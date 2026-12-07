/**
 * Validação de DOMÍNIO do rascunho do A9 (M7; T-722; G-179), depois do esquema (INV-005). Função pura: o rascunho tem a forma que o dono pediu
 * (quantos e-mails, em que intervalo), não promete o que a política não sustenta (oferta, urgência, entrega, devolução, garantia, frete) e só usa as
 * variáveis e etiquetas do Klaviyo liberadas em `knowledge/ops/retention.yaml`. Cada problema é um texto em português que vira a nota da nova tentativa.
 *
 * Reaproveita o léxico do Auditor (`audit/lexicon.ts`, `audit/hits.ts`): o que é CERTO e repetível não depende do humor de um modelo, e a mesma
 * régua vale para página, anúncio e e-mail. Sem fornecedor medido (a tabela de `shipping_policy.md` ainda é exemplo), QUALQUER promessa de prazo é
 * bloqueada: e-mail de loja não tem um produto para escolher a faixa.
 */
import type { RetentionDraft } from '@homefy/contracts/agents';
import { judgeHit } from '../audit/hits';
import {
  FIXED_RULES,
  GUARANTEE_PATTERN,
  RETURN_WINDOW_PATTERN,
  scan,
  type BrandIndex,
} from '../audit/lexicon';
import type { PolicyFacts } from '../audit/knowledge-facts';
import type { RetentionRound } from './round';

/** O que o validador sabe do dono além das ofertas: se a linha de frete está preenchida. */
export interface RetentionPolicy {
  facts: PolicyFacts;
  /** `shipping_policy.md` tem a linha "Shipping rates" preenchida (sem TODO). Sem ela, "free shipping" é afirmação sem base. */
  shippingRatesDefined: boolean;
  brands: BrandIndex;
  now: Date;
}

const FREE_SHIPPING =
  /\bfree\s+(?:standard\s+|worldwide\s+|international\s+)?(?:shipping|delivery|returns?)\b|\bships?\s+free\b/gi;
/** Frete grátis sem a condição da loja (pedido de $9 ou mais): proibido sempre, mesmo com a linha "Shipping rates" preenchida. */
const FREE_SHIPPING_UNCONDITIONAL =
  /\bfree\s+(?:worldwide|international)\s+(?:shipping|delivery)\b|\bfree\s+(?:shipping|delivery)\s+(?:on|for|to)\s+(?:every(?:thing|\s+order)?|all(?:\s+orders)?|any\s+order|your\s+first(?:\s+order)?|first[-\s]time|the\s+world|worldwide)\b/gi;
const HTML_TAG = /<\/?[a-z][^>]*>/i;
const LEFTOVER = /\bTODO\b|\blorem\b|\[(?:insert|name|link|product)[^\]]*\]/i;
const VARIABLE = /\{\{\s*([^}|]+?)\s*(?:\|[^}]*)?\}\}/g;
const TAG = /\{%\s*([a-z_]+)/gi;

/** Em `shipping_policy.md`: "- Shipping rates: <texto>" sem TODO. */
export function shippingRatesDefinedIn(markdown: string): boolean {
  const line = /^-\s*Shipping rates:\s*(.*)$/im.exec(markdown)?.[1] ?? '';
  return line.trim().length > 0 && !/\bTODO\b/i.test(line);
}

const variableAllowed = (name: string, allowed: readonly string[]): boolean =>
  allowed.some((a) => a === name || a === name.replace(/\.\d+(?=\.|$)/g, '.0'));

export function retentionDraftProblems(
  draft: RetentionDraft,
  round: RetentionRound,
  policy: RetentionPolicy,
): string[] {
  const problems: string[] = [];
  const add = (where: string, what: string): number => problems.push(`${where}: ${what}`);
  const { spec, limits } = round;

  if (draft.flow !== round.flow)
    add('fluxo', `o pedido era "${round.flow}" e o rascunho veio como "${draft.flow}"`);
  for (const market of draft.markets) {
    if (!round.markets.includes(market))
      add('mercados', `${market} não está nos mercados do dono (${round.markets.join(', ')})`);
  }
  if (draft.emails.length !== spec.emails)
    add(
      'e-mails',
      `este fluxo tem ${spec.emails} e-mails; o rascunho trouxe ${draft.emails.length}`,
    );

  // A oferta: só uma que está ATIVA agora em offers/active.yaml (a única fonte de desconto, código e prazo).
  if (draft.offer_id !== null && !policy.facts.activeOffers.some((o) => o.id === draft.offer_id))
    add(
      'oferta',
      `"${draft.offer_id}" não está ativa agora em offers/active.yaml; use null e não cite desconto`,
    );

  draft.emails.forEach((email, i) => {
    const at = `e-mail ${email.position}`;
    if (email.position !== i + 1) add(at, `a posição deveria ser ${i + 1}`);
    const wanted = spec.wait_hours[i];
    if (wanted !== undefined && email.wait_hours !== wanted)
      add(at, `a espera é de ${wanted} h neste fluxo (veio ${email.wait_hours})`);
    if (email.subject.length > limits.subject_max_chars)
      add(
        at,
        `assunto com ${email.subject.length} caracteres; o máximo é ${limits.subject_max_chars}`,
      );
    if (email.preview.length > limits.preview_max_chars)
      add(
        at,
        `pré-visualização com ${email.preview.length} caracteres; o máximo é ${limits.preview_max_chars}`,
      );

    // O rodapé do Klaviyo (descadastro e endereço) é obrigatório, no HTML e no texto simples.
    const footers = email.body_blocks.filter((b) => b.type === 'footer');
    if (footers.length !== 1 || email.body_blocks[email.body_blocks.length - 1]?.type !== 'footer')
      add(at, 'precisa de exatamente um bloco "footer", e ele é o último');
    for (const needed of round.footerRequired) {
      if (!footers.some((f) => f.content.includes(needed))) add(at, `o rodapé não tem ${needed}`);
    }
    for (const needed of round.plainTextRequired) {
      if (!email.plain_text.includes(needed)) add(at, `o texto simples não tem ${needed}`);
    }
    if (!email.body_blocks.some((b) => b.type === 'button'))
      add(at, 'falta o bloco "button" com a chamada para ação');

    const texts: [string, string][] = [
      ['assunto', email.subject],
      ['pré-visualização', email.preview],
      ['botão', email.cta.label],
      ...email.body_blocks.map((b, n): [string, string] => [
        `bloco ${n + 1} (${b.type})`,
        b.content,
      ]),
      ['texto simples', email.plain_text],
    ];

    // Variáveis e etiquetas do Klaviyo: só as liberadas. Personalização inventada não existe.
    for (const [where, text] of texts) {
      for (const m of text.matchAll(VARIABLE)) {
        const name = (m[1] ?? '').trim();
        if (!variableAllowed(name, round.allowedVariables))
          add(`${at}, ${where}`, `a variável {{ ${name} }} não está liberada em retention.yaml`);
      }
      for (const m of text.matchAll(TAG)) {
        const name = (m[1] ?? '').trim();
        if (!round.allowedTags.includes(name))
          add(`${at}, ${where}`, `a etiqueta {% ${name} %} não está liberada em retention.yaml`);
      }
      if (HTML_TAG.test(text))
        add(
          `${at}, ${where}`,
          'HTML cru não entra: o bloco é texto, o dono monta o layout no Klaviyo',
        );
      if (LEFTOVER.test(text))
        add(`${at}, ${where}`, 'sobrou um espaço por preencher (TODO, [insert…], lorem)');
    }

    // A chamada para ação só aponta para um endereço do Klaviyo/Shopify (placeholder), nunca uma URL escrita à mão.
    const target = /^\{\{\s*([a-zA-Z_.0-9]+)\s*\}\}(\/[a-z0-9/_-]*)?$/.exec(
      email.cta.url_placeholder,
    );
    if (!target || !variableAllowed(target[1] ?? '', round.allowedVariables))
      add(
        at,
        `o destino do botão ("${email.cta.url_placeholder}") precisa ser uma variável liberada, como {{ shop_url }}`,
      );

    const exclamations = texts.reduce((n, [, t]) => n + (t.match(/!/g)?.length ?? 0), 0);
    if (exclamations > limits.exclamation_max_per_email)
      add(
        at,
        `${exclamations} pontos de exclamação; o máximo é ${limits.exclamation_max_per_email}`,
      );

    // O léxico do Auditor: hype, saúde, urgência, preço, marca de terceiros e promessa de entrega.
    const hitContext = {
      policies: policy.facts,
      supplier: undefined,
      supplierName: null,
      inventoryTotal: null,
      factsNorm: '',
      now: policy.now,
    };
    const rules = [...FIXED_RULES, policy.brands.distinctive];
    for (const [where, text] of texts) {
      const seen = new Set<string>();
      for (const hit of scan(text, rules)) {
        const judged = judgeHit(hit, hitContext);
        if (!judged) continue;
        const key = `${judged.rule.id}:${hit.quote}`;
        if (seen.has(key)) continue;
        seen.add(key);
        add(`${at}, ${where}`, `${judged.rule.id} "${hit.quote}": ${judged.fix}`);
      }

      if (!policy.facts.guaranteeActive) {
        for (const m of text.matchAll(
          new RegExp(GUARANTEE_PATTERN.source, GUARANTEE_PATTERN.flags),
        ))
          add(
            `${at}, ${where}`,
            `"${m[0]}": a garantia não está definida pelo dono; não use essa palavra`,
          );
      }
      for (const m of text.matchAll(
        new RegExp(RETURN_WINDOW_PATTERN.source, RETURN_WINDOW_PATTERN.flags),
      )) {
        const days = Number(m[1] ?? m[2]);
        if (!policy.facts.returnsDefined || policy.facts.returnsWindowDays !== days)
          add(
            `${at}, ${where}`,
            `"${m[0]}": a janela de devolução ${policy.facts.returnsDefined ? `registrada é de ${String(policy.facts.returnsWindowDays)} dias` : 'ainda não está definida em returns_policy.md'}`,
          );
      }
      for (const m of text.matchAll(FREE_SHIPPING_UNCONDITIONAL))
        add(
          `${at}, ${where}`,
          `"${m[0]}": a loja só dá frete grátis em pedidos de $9 ou mais (shipping_policy.md); use "Free shipping on orders of $9 or more."`,
        );
      if (!policy.shippingRatesDefined) {
        for (const m of text.matchAll(FREE_SHIPPING))
          add(
            `${at}, ${where}`,
            `"${m[0]}": a linha "Shipping rates" de shipping_policy.md ainda é TODO; sem ela não se afirma frete grátis`,
          );
      }
    }
  });

  for (const line of draft.owner_note) {
    if (line.length > 240)
      add('nota ao dono', 'cada linha tem no máximo 240 caracteres (curto e escaneável)');
  }
  return problems;
}
