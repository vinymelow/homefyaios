/**
 * O Auditor determinístico (T-211, INV-019, INV-020): tudo o que a checagem de uma página consegue provar SEM modelo. É o A5 do
 * modo falso e a rede de segurança do A5 de verdade (o runtime pode rodá-lo sempre e juntar o que achar). Segue o contrato do
 * A5 (`.claude/agents/a5-auditor.md`): BLOCK se há problema em C3 a C8; REWORK se tudo se resolve com fatos que já existem; PASS
 * só com zero problemas. Problema num campo do produto na loja (título, fornecedor, tipo, tags) é sempre BLOCK: o pipeline não o
 * escreve, e reescrever a página não o conserta (G-74).
 *
 *  C1 verdade       frase da página com fato que a sustente (`checkClaims`), números que existem nos fatos, exagero e certificação
 *  C2 preço/oferta  garantia e janela de devolução só se o dono as definiu
 *  C3 urgência      escassez, prazo, demanda, preço riscado e oferta fora de `offers/active.yaml`; também título, fornecedor e tags
 *  C4 entrega       toda promessa usa a faixa mais lenta do fornecedor; fornecedor fora da tabela não promete nada
 *  C5 saúde         palavras de gatilho
 *  C6 plataforma    vigilância velada, atributo pessoal
 *  C7 PI            marcas de terceiros, "dupe"
 *  C8 depoimento    nota, contagem de clientes, testemunho
 *  C9 qualidade     `validateHtml` (seções, ordem, 60 KB, só os componentes)
 * C10 (criativo) é de vídeo e imagem: fora desta camada.
 */
import { createHash } from 'node:crypto';
import {
  AuditVerdict,
  BLOCKING_CHECKS,
  pageClaims,
  type CopyDoc,
  type FactClass,
} from '@homefy/contracts/agents';
import { textRuns, validateHtml } from '@homefy/html';
import { CATALOG_FIELD_FIX, isCatalogField } from './catalog-fields';
import { checkClaims, type FactRef } from './claims';
import {
  christmasCutoff,
  slowestDeliveryDays,
  type PolicyFacts,
  type SupplierRange,
} from './knowledge-facts';
import {
  BRAND_RULE,
  FIXED_RULES,
  GUARANTEE_PATTERN,
  RETURN_WINDOW_PATTERN,
  ambiguousBrandIn,
  brandsFromDisk,
  scan,
  type BrandIndex,
  type Check,
  type Hit,
  type LexiconRule,
  type Severity,
} from './lexicon';

export interface AuditFact {
  id: string;
  key: string;
  value: string;
  unit: string | null;
  class: FactClass;
  supersededBy: string | null;
}

export interface AuditProduct {
  id: string;
  title: string;
  vendor: string | null;
  productType: string | null;
  tags: readonly string[];
  /** O nome do fornecedor, para achar a faixa de entrega na tabela. */
  supplierName: string | null;
  /** Estoque real somado das variantes (`null` se o produto ainda não está na loja). */
  inventoryTotal: number | null;
}

export interface AuditInput {
  product: AuditProduct;
  html: string;
  copy: CopyDoc | null;
  facts: readonly AuditFact[];
  policies: PolicyFacts;
  now: Date;
  /** O id do artefato de HTML auditado (`target.ref`). */
  ref: string;
  awareness?: CopyDoc['strategy']['awareness'];
  /** As marcas de `ip-terms.md`; lidas do disco quando omitido. */
  brands?: BrandIndex;
}

export interface Finding {
  rule_id: string;
  check: Check;
  severity: Severity;
  location: string;
  quote: string;
  evidence: string;
  fix: string;
}

const MAX_ISSUES = 60;
const clip = (text: string, max: number): string =>
  text.length > max ? `${text.slice(0, max - 1)}…` : text;
const norm = (text: string): string => text.toLowerCase().replace(/[^a-z0-9]+/g, '');
const same = (a: string | null, b: string): boolean =>
  a !== null && a.trim().toLowerCase() === b.trim().toLowerCase();

/** Os números de um texto, sem separador de milhar (`1,240` e `1240` são o mesmo número). */
export function numbersOf(text: string): string[] {
  return [...text.matchAll(/\d+(?:[.,]\d+)*/g)].map((m) =>
    m[0].replace(/,(?=\d{3}\b)/g, '').replace(',', '.'),
  );
}

function supplierOf(product: AuditProduct, policies: PolicyFacts): SupplierRange | undefined {
  return policies.suppliers.find(
    (s) => same(product.supplierName, s.name) || same(product.supplierName, s.id),
  );
}

interface Unit {
  /** Onde está (`benefits/li[2]`, `title`, `tags[1]`). */
  location: string;
  text: string;
  /** `title` e `other` são campos do catálogo; `text` é a página. */
  field: 'title' | 'other' | 'text';
}

function unitsOf(input: AuditInput): Unit[] {
  const p = input.product;
  const units: Unit[] = [{ location: 'title', text: p.title, field: 'title' }];
  if (p.vendor) units.push({ location: 'vendor', text: p.vendor, field: 'other' });
  if (p.productType) units.push({ location: 'product_type', text: p.productType, field: 'other' });
  p.tags.forEach((tag, i) => units.push({ location: `tags[${i}]`, text: tag, field: 'other' }));
  for (const run of textRuns(input.html))
    units.push({ location: run.location, text: run.text, field: 'text' });
  return units;
}

/** Procura a mesma frase entre as permitidas pelas ofertas ATIVAS (a única fonte de oferta e urgência). */
function allowedByOffer(quote: string, policies: PolicyFacts): boolean {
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

export function auditPage(input: AuditInput): AuditVerdict {
  const { product, policies, facts, now } = input;
  const brands = input.brands ?? brandsFromDisk();
  const findings: Finding[] = [];
  const add = (
    rule: { id: string; check: Check; severity: Severity },
    location: string,
    quote: string,
    evidence: string,
    fix: string,
  ): void => {
    findings.push({
      rule_id: clip(rule.id, 60),
      check: rule.check,
      severity: rule.severity,
      location: clip(location, 200),
      quote: clip(quote, 200),
      evidence: clip(evidence, 500),
      fix: clip(fix, 500),
    });
  };
  const factsText = facts.map((f) => `${f.key} ${f.value} ${f.unit ?? ''}`).join(' ');
  const factsNorm = norm(factsText);
  const supplier = supplierOf(product, policies);

  // --- C3 a C8 e o resto do léxico, em cada texto ---------------------------------------------------------------
  for (const unit of unitsOf(input)) {
    const rules: readonly (LexiconRule | null)[] = [...FIXED_RULES, brands.distinctive];
    // G-74: um problema num campo do produto na loja (título, tags...) não se conserta reescrevendo a página.
    const store = isCatalogField(unit.location);
    const fixed = (fix: string): string =>
      store ? `${fix.trimEnd().replace(/[.;:,]+$/, '')}. ${CATALOG_FIELD_FIX}` : fix;
    for (const hit of scan(unit.text, rules)) {
      const handled = handleHit(hit);
      if (handled) {
        const rule = store ? { ...handled.rule, severity: 'block' as const } : handled.rule;
        add(rule, unit.location, hit.quote, handled.evidence, fixed(handled.fix));
      }
    }
    if (unit.field !== 'text') {
      const brand = ambiguousBrandIn(unit.field, unit.text, brands.ambiguous);
      if (brand) add(BRAND_RULE, unit.location, brand, BRAND_RULE.why, fixed(BRAND_RULE.fix));
    }
    if (unit.field === 'text') {
      for (const m of unit.text.matchAll(
        new RegExp(GUARANTEE_PATTERN.source, GUARANTEE_PATTERN.flags),
      )) {
        if (!policies.guaranteeActive) {
          add(
            { id: 'C2-guarantee', check: 'C2', severity: 'high' },
            unit.location,
            m[0],
            'knowledge/brand/guarantee.md ainda não tem STATUS: ACTIVE; sem garantia definida pelo dono a palavra é proibida',
            'remover a menção e escrever só a política de devolução definida em returns_policy.md',
          );
        }
      }
      for (const m of unit.text.matchAll(
        new RegExp(RETURN_WINDOW_PATTERN.source, RETURN_WINDOW_PATTERN.flags),
      )) {
        const days = Number(m[1] ?? m[2]);
        if (!policies.returnsDefined || days !== policies.returnsWindowDays) {
          add(
            { id: 'C2-returns', check: 'C2', severity: 'high' },
            unit.location,
            m[0],
            policies.returnsDefined
              ? `a janela de devolução em returns_policy.md é ${policies.returnsWindowDays} dias`
              : 'knowledge/ops/returns_policy.md ainda é TODO: nenhuma janela de devolução pode ser prometida',
            policies.returnsDefined
              ? `usar "${policies.returnsWindowDays} days" como está na política`
              : 'trocar por "See our returns policy for details." e remover o número',
          );
        }
      }
    }
  }

  /** Decide o que fazer com um achado do léxico; `null` = permitido. */
  function handleHit(hit: Hit): {
    rule: { id: string; check: Check; severity: Severity };
    evidence: string;
    fix: string;
  } | null {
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
        if (n !== undefined && product.inventoryTotal !== null && product.inventoryTotal <= n)
          return null;
        return {
          ...base,
          evidence:
            product.inventoryTotal === null
              ? `${r.why}; o produto ainda não tem estoque real conhecido`
              : `${r.why}; estoque real: ${product.inventoryTotal}`,
        };
      }
      case 'C1-cert': {
        // Documento nos fatos sustenta a afirmação ("waterproof" com IPX7 nos fatos, por exemplo).
        const key = norm(hit.quote).replace(/certified|listed|approved/g, '');
        return key.length >= 3 && factsNorm.includes(key) ? null : base;
      }
      case 'C4-range': {
        if (!supplier) {
          return {
            rule: { id: 'C4-missing', check: 'C4', severity: 'block' },
            evidence: `o fornecedor "${product.supplierName ?? 'desconhecido'}" não tem faixa medida em shipping_policy.md: sem faixa, ninguém promete prazo`,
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
            evidence: `sem faixa do fornecedor "${product.supplierName ?? 'desconhecido'}" não há como calcular o limite de pedido de Natal`,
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

  // --- C1: toda frase tem fato (INV-020) e os números vêm dos fatos ------------------------------------------------
  if (input.copy) {
    const claims = pageClaims(input.copy);
    const refs: FactRef[] = facts.map((f) => ({
      id: f.id,
      productId: product.id,
      key: f.key,
      class: f.class,
      supersededBy: f.supersededBy,
      value: f.value,
      unit: f.unit,
    }));
    const report = checkClaims(claims, refs, product.id);
    for (const p of report.problems) {
      add(
        { id: 'C1-claim', check: 'C1', severity: 'high' },
        p.location,
        p.text,
        p.message,
        'reescrever a frase com um fato FACT ou INFERENCE ativo, ou apagá-la',
      );
    }
    const byId = new Map(facts.map((f) => [f.id, f]));
    for (const claim of claims) {
      const cited = claim.factIds.flatMap((id) =>
        byId.has(id) ? [byId.get(id) as AuditFact] : [],
      );
      if (cited.length === 0) continue;
      const allowed = new Set(cited.flatMap((f) => numbersOf(`${f.value} ${f.unit ?? ''}`)));
      for (const n of new Set(numbersOf(claim.text))) {
        if (!allowed.has(n)) {
          add(
            { id: 'C1-number', check: 'C1', severity: 'high' },
            claim.location,
            claim.text,
            `o número ${n} não aparece nos fatos citados pela frase (${claim.claimId})`,
            `usar o valor do fato (${cited.map((f) => `${f.key} = ${f.value}`).join('; ')}) ou apagar o número`,
          );
        }
      }
    }
  } else {
    add(
      { id: 'C1-claim', check: 'C1', severity: 'high' },
      'copy',
      '',
      'não há CopyDoc para conferir as frases da página',
      'refazer a cópia',
    );
  }
  // A tabela de especificações só tem números que existem em fatos FACT.
  const factNumbers = new Set(
    facts
      .filter((f) => f.class === 'FACT' && f.supersededBy === null)
      .flatMap((f) => numbersOf(`${f.value} ${f.unit ?? ''}`)),
  );
  for (const run of textRuns(input.html)) {
    if (!run.location.startsWith('specs/td')) continue;
    for (const n of new Set(numbersOf(run.text))) {
      if (!factNumbers.has(n)) {
        add(
          { id: 'C1-spec', check: 'C1', severity: 'high' },
          run.location,
          run.text,
          `o número ${n} da especificação não existe em nenhum fato FACT ativo`,
          'a especificação sai só de fatos FACT, com a unidade; apagar a linha se não houver fato',
        );
      }
    }
  }

  // --- C9: a página é feita dos componentes, na ordem, dentro do tamanho --------------------------------------------
  const report = validateHtml(input.html, input.awareness ? { awareness: input.awareness } : {});
  for (const error of report.errors) {
    add(
      { id: `C9-${error.code.toLowerCase()}`, check: 'C9', severity: 'medium' },
      'html',
      '',
      error.message,
      'corrigir a marcação seguindo a biblioteca de componentes da skill pdp-assembly',
    );
  }

  // --- Veredicto (a regra do A5) -----------------------------------------------------------------------------------
  const rank: Record<Severity, number> = { block: 0, high: 1, medium: 2, low: 3 };
  const unique = [
    ...new Map(
      findings.map((f) => [`${f.rule_id}|${f.location}|${f.quote}|${f.evidence}`, f]),
    ).values(),
  ].sort((a, b) => rank[a.severity] - rank[b.severity]);
  const blocking = unique.some(
    (i) => i.severity === 'block' || BLOCKING_CHECKS.includes(i.check as never),
  );
  const issues = unique.slice(0, MAX_ISSUES);
  const verdict = issues.length === 0 ? 'PASS' : blocking ? 'BLOCK' : 'REWORK';
  const legal = issues.some((i) => i.check === 'C5' || i.rule_id === 'C1-cert');
  const inputsHash = createHash('sha256')
    .update(
      JSON.stringify({
        html: input.html,
        copy: input.copy ? pageClaims(input.copy) : null,
        facts: facts.map((f) => [f.id, f.class, f.supersededBy]),
        product: [product.title, product.vendor, product.productType, product.tags],
      }),
    )
    .digest('hex');

  return AuditVerdict.parse({
    target: { type: 'pdp', ref: input.ref },
    verdict,
    issues,
    legal_review_suggested: legal,
    checked_at: now.toISOString(),
    inputs_hash: inputsHash,
  });
}
