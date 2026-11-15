/**
 * O que fazer com um achado do léxico (`lexicon.ts`): a regra casou, mas o texto ainda pode estar certo (uma oferta ATIVA permite a
 * frase de urgência dela; o estoque real permite "only 3 left"; o documento nos fatos sustenta "waterproof"; a faixa do fornecedor
 * sustenta o prazo). É a decisão que a PÁGINA (`auditor.ts`) e o ROTEIRO de vídeo (`brief.ts`) tomam do mesmo jeito, por isso mora num
 * lugar só: um achado nunca vale diferente na página e no vídeo (C3, C4, C1).
 */
import { BLOCKING_CHECKS } from '@homefy/contracts/agents';
import {
  christmasCutoff,
  slowestDeliveryDays,
  type PolicyFacts,
  type SupplierRange,
} from './knowledge-facts';
import type { Check, Hit, Severity } from './lexicon';

/** Os números de um texto, sem separador de milhar (`1,240` e `1240` são o mesmo número). */
export function numbersOf(text: string): string[] {
  return [...text.matchAll(/\d+(?:[.,]\d+)*/g)].map((m) =>
    m[0].replace(/,(?=\d{3}\b)/g, '').replace(',', '.'),
  );
}

/** Texto comparável: só letras e números, minúsculo. */
export const norm = (text: string): string => text.toLowerCase().replace(/[^a-z0-9]+/g, '');

/** Procura a mesma frase entre as permitidas pelas ofertas ATIVAS (a única fonte de oferta e urgência). */
export function allowedByOffer(quote: string, policies: PolicyFacts): boolean {
  const q = quote.toLowerCase();
  return policies.activeOffers.some(
    (o) =>
      o.urgencyAllowed.some((u) => u.toLowerCase().includes(q) || q.includes(u.toLowerCase())) ||
      o.label.toLowerCase().includes(q),
  );
}

function deliveryDays(quote: string): number | null {
  const nums = numbersOf(quote).map(Number).filter(Number.isFinite);
  return nums.length === 0 ? null : Math.max(...nums);
}

export interface HitContext {
  policies: PolicyFacts;
  /** A faixa de entrega do fornecedor do produto, ou `undefined` se ele não está medido na tabela. */
  supplier: SupplierRange | undefined;
  /** O nome do fornecedor, para a mensagem quando não há faixa. */
  supplierName: string | null;
  /** Estoque real somado das variantes (`null`: o produto ainda não está na loja). */
  inventoryTotal: number | null;
  /** Os fatos do produto em texto normalizado (`norm`): onde um documento sustenta uma afirmação de certificação. */
  factsNorm: string;
  now: Date;
}

export interface HitJudgement {
  rule: { id: string; check: Check; severity: Severity };
  evidence: string;
  fix: string;
}

/** Decide o que fazer com um achado do léxico; `null` = permitido. */
export function judgeHit(hit: Hit, ctx: HitContext): HitJudgement | null {
  const { policies, supplier, now } = ctx;
  const r = hit.rule;
  const base = {
    rule: { id: r.id, check: r.check, severity: r.severity },
    evidence: r.why,
    fix: r.fix,
  };
  switch (r.id) {
    case 'C3-time':
    case 'C3-price':
    case 'C3-offer':
      return allowedByOffer(hit.quote, policies) ? null : base;
    case 'C3-stock': {
      const n = numbersOf(hit.quote).map(Number)[0];
      if (n !== undefined && ctx.inventoryTotal !== null && ctx.inventoryTotal <= n) return null;
      return {
        ...base,
        evidence:
          ctx.inventoryTotal === null
            ? `${r.why}; o produto ainda não tem estoque real conhecido`
            : `${r.why}; estoque real: ${ctx.inventoryTotal}`,
      };
    }
    case 'C1-cert': {
      // Documento nos fatos sustenta a afirmação ("waterproof" com IPX7 nos fatos, por exemplo).
      const key = norm(hit.quote).replace(/certified|listed|approved/g, '');
      return key.length >= 3 && ctx.factsNorm.includes(key) ? null : base;
    }
    case 'C8-seal':
      // O documento do fornecedor nos fatos sustenta o selo ("safety tested (report 22-117)"); sem ele, bloqueia (ADR-060).
      return ctx.factsNorm.includes(norm(hit.quote)) ? null : base;
    case 'C4-range': {
      if (!supplier) {
        return {
          rule: { id: 'C4-missing', check: 'C4', severity: 'block' },
          evidence: `o fornecedor "${ctx.supplierName ?? 'desconhecido'}" não tem faixa medida em shipping_policy.md: sem faixa, ninguém promete prazo`,
          fix: 'remover o prazo; usar "Shipping and delivery details are shown at checkout."',
        };
      }
      const promised = deliveryDays(hit.quote);
      const needed =
        /ship/i.test(hit.quote) && !/deliver|arriv/i.test(hit.quote)
          ? supplier.processingMax
          : slowestDeliveryDays(supplier);
      if (promised !== null && promised >= needed && !/next|same|by\b/i.test(hit.quote))
        return null;
      return {
        ...base,
        evidence: `${r.why}; para ${supplier.name} a faixa mais lenta é de ${needed} dias úteis${promised === null ? '' : ` e o texto promete ${promised}`}`,
      };
    }
    case 'C4-xmas': {
      if (!supplier) {
        return {
          rule: { id: 'C4-missing', check: 'C4', severity: 'block' },
          evidence: `sem faixa do fornecedor "${ctx.supplierName ?? 'desconhecido'}" não há como calcular o limite de pedido de Natal`,
          fix: 'remover qualquer promessa de Natal',
        };
      }
      const cutoff = christmasCutoff(supplier, now.getUTCFullYear());
      if (now.toISOString().slice(0, 10) <= cutoff.lastOrderDate) return null;
      return {
        ...base,
        evidence: `${r.why}; o limite de ${supplier.name} foi ${cutoff.lastOrderDate} (${cutoff.rule})`,
      };
    }
    default:
      return base;
  }
}

// --- O veredicto (a regra do A5) -----------------------------------------------------------------------------------

/** Um achado, no formato de `AuditVerdict.issues`. */
export interface Finding {
  rule_id: string;
  check: Check;
  severity: Severity;
  location: string;
  quote: string;
  evidence: string;
  fix: string;
}

export const MAX_ISSUES = 60;
export const clip = (text: string, max: number): string =>
  text.length > max ? `${text.slice(0, max - 1)}…` : text;

const SEVERITY_RANK: Record<Severity, number> = { block: 0, high: 1, medium: 2, low: 3 };

/**
 * A regra do A5 (`.claude/agents/a5-auditor.md`, `<verdict_rules>`): BLOCK se há problema em C3 a C8 ou de gravidade `block`; REWORK
 * se todo problema se resolve com fatos que já existem; PASS só com zero problemas. Repetidos saem uma vez; o mais grave vem primeiro.
 */
export function summarizeFindings(findings: readonly Finding[]): {
  issues: Finding[];
  verdict: 'PASS' | 'REWORK' | 'BLOCK';
  legalReviewSuggested: boolean;
} {
  const unique = [
    ...new Map(
      findings.map((f) => [`${f.rule_id}|${f.location}|${f.quote}|${f.evidence}`, f]),
    ).values(),
  ].sort((a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity]);
  const blocking = unique.some(
    (i) => i.severity === 'block' || BLOCKING_CHECKS.includes(i.check as never),
  );
  const issues = unique.slice(0, MAX_ISSUES);
  return {
    issues,
    verdict: issues.length === 0 ? 'PASS' : blocking ? 'BLOCK' : 'REWORK',
    legalReviewSuggested: issues.some((i) => i.check === 'C5' || i.rule_id === 'C1-cert'),
  };
}
