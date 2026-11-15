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
import { AuditVerdict, pageClaims, type CopyDoc, type FactClass } from '@homefy/contracts/agents';
import { textRuns, validateHtml } from '@homefy/html';
import { CATALOG_FIELD_FIX, isCatalogField } from './catalog-fields';
import { checkClaims, type FactRef } from './claims';
import {
  clip,
  judgeHit,
  norm,
  numbersOf,
  summarizeFindings,
  type Finding,
  type HitContext,
} from './hits';
import type { PolicyFacts, SupplierRange } from './knowledge-facts';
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
  type LexiconRule,
  type Severity,
} from './lexicon';

export { numbersOf };

/** Um valor em dólares escrito no texto da página (`$29`, `$ 29.99`, `US$ 1,299`). */
const PRICE_IN_TEXT = /(?:US)?\$\s?\d[\d,]*(?:\.\d{1,2})?/g;
export type { Finding };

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

const same = (a: string | null, b: string): boolean =>
  a !== null && a.trim().toLowerCase() === b.trim().toLowerCase();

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
  const hitContext: HitContext = {
    policies,
    supplier,
    supplierName: product.supplierName,
    inventoryTotal: product.inventoryTotal,
    factsNorm,
    now,
  };

  // --- C3 a C8 e o resto do léxico, em cada texto ---------------------------------------------------------------
  for (const unit of unitsOf(input)) {
    const rules: readonly (LexiconRule | null)[] = [...FIXED_RULES, brands.distinctive];
    // G-74: um problema num campo do produto na loja (título, tags...) não se conserta reescrevendo a página.
    const store = isCatalogField(unit.location);
    const fixed = (fix: string): string =>
      store ? `${fix.trimEnd().replace(/[.;:,]+$/, '')}. ${CATALOG_FIELD_FIX}` : fix;
    for (const hit of scan(unit.text, rules)) {
      const handled = judgeHit(hit, hitContext);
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
      // ADR-060: a descrição não leva preço (o tema o mostra; repetido aqui, fica errado na próxima mudança de preço).
      for (const m of unit.text.matchAll(PRICE_IN_TEXT)) {
        add(
          { id: 'C2-price', check: 'C2', severity: 'high' },
          unit.location,
          m[0],
          'a descrição não leva preço: quem mostra o preço é o tema, e o número ficaria errado na próxima mudança',
          'remover o preço do texto da página',
        );
      }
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
    // ADR-060: os dois limites de texto dizem de quem é o conserto (o subtítulo é da cópia; o parágrafo se divide na página).
    const [location, fix] =
      error.code === 'PROMISE_TOO_LONG'
        ? [
            'promise/p[0]',
            'encurtar page.subheadline na cópia (A3): até 2 frases e 35 palavras, dizendo o que é e por que importa',
          ]
        : error.code === 'PARAGRAPH_TOO_LONG'
          ? ['html', 'dividir o parágrafo em mais de um <p> (A4), com as mesmas palavras']
          : [
              'html',
              'corrigir a marcação seguindo a biblioteca de componentes da skill pdp-assembly',
            ];
    add(
      { id: `C9-${error.code.toLowerCase()}`, check: 'C9', severity: 'medium' },
      location,
      '',
      error.message,
      fix,
    );
  }

  // --- Veredicto (a regra do A5, compartilhada com o roteiro de vídeo: `summarizeFindings`) --------------------------
  const { issues, verdict, legalReviewSuggested: legal } = summarizeFindings(findings);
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
