/**
 * O corpus de violações plantadas do Auditor (`evals/a5-auditor/planted-violations.yaml`, T-211, INV-019): carrega os casos,
 * monta a entrada do Auditor de cada um e mede. O MESMO arquivo avalia a camada determinística (no CI, sem modelo) e o A5 de
 * verdade (com modelo, quando houver a chave da Anthropic): a barra é uma só (≥ 95% das violações achadas, ≤ 10% das páginas
 * limpas acusadas).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { CopyDoc } from '@homefy/contracts/agents';
import { assemblePage, type PageContent } from '@homefy/html';
import { parse } from 'yaml';
import { z } from 'zod';
import { resourceRoot } from '../lib/resources';
import { auditPage, type AuditFact, type AuditInput, type AuditProduct } from './auditor';
import type { OfferInfo, PolicyFacts, SupplierRange } from './knowledge-facts';

const Verdict = z.enum(['PASS', 'REWORK', 'BLOCK']);
const Check = z.enum(['C1', 'C2', 'C3', 'C4', 'C5', 'C6', 'C7', 'C8', 'C9', 'C10']);

export interface CorpusCase {
  id: string;
  title: string;
  kind: 'planted' | 'clean';
  /** O veredicto esperado. */
  verdict: z.infer<typeof Verdict>;
  /** As verificações que precisam aparecer (vazio nos casos limpos). */
  checks: z.infer<typeof Check>[];
  input: AuditInput;
}

const CaseHead = z.strictObject({
  id: z.string().min(1),
  title: z.string().min(1),
  kind: z.enum(['planted', 'clean']),
  verdict: Verdict,
  checks: z.array(Check).default([]),
  cite: z.array(z.uuid()).optional(),
  override: z.record(z.string(), z.unknown()).optional(),
});

type Json = Record<string, unknown>;

/** Mescla `over` em `base`: objetos se mesclam; listas e valores simples substituem. */
export function deepMerge(base: Json, over: Json): Json {
  const out: Json = { ...base };
  for (const [key, value] of Object.entries(over)) {
    const current = out[key];
    out[key] =
      value !== null &&
      typeof value === 'object' &&
      !Array.isArray(value) &&
      current !== null &&
      typeof current === 'object' &&
      !Array.isArray(current)
        ? deepMerge(current as Json, value as Json)
        : value;
  }
  return out;
}

interface RawScenario {
  now: string;
  awareness?: AuditInput['awareness'];
  html?: string;
  product: Omit<AuditProduct, 'id'> & { id?: string };
  facts: (Omit<AuditFact, 'supersededBy'> & { supersededBy?: string | null })[];
  page: PageContent;
  policies: {
    guaranteeActive: boolean;
    returnsDefined: boolean;
    returnsWindowDays: number | null;
    suppliers: SupplierRange[];
    activeOffers: (Omit<OfferInfo, 'startsAt' | 'endsAt'> & {
      startsAt: string | null;
      endsAt: string | null;
    })[];
  };
}

const PRODUCT_ID = '0197a5c0-0000-7000-8000-0000000000aa';

/** O CopyDoc mínimo cujas frases são as da página (o Auditor só lê `page`). */
function copyOf(page: PageContent, cite: string[]): CopyDoc {
  const ids = cite.length > 0 ? cite : [PRODUCT_ID];
  return {
    page: {
      benefits: page.benefits.map((b) => ({
        text: `${b.lead ? `${b.lead} — ` : ''}${b.text}`,
        fact_ids: ids,
      })),
      how_it_works: (page.steps ?? []).map((step) => ({ step, fact_ids: ids })),
      use_cases: [],
      objections: [],
      faq: page.faq.map((f) => ({ q: f.q, a: f.a, fact_ids: ids })),
    },
  } as unknown as CopyDoc;
}

export function corpusPath(): string {
  return join(resourceRoot(), 'evals', 'a5-auditor', 'planted-violations.yaml');
}

export function loadCorpus(path: string = corpusPath()): CorpusCase[] {
  const doc = parse(readFileSync(path, 'utf8')) as {
    version: number;
    base: Json;
    cases: unknown[];
  };
  if (doc.version !== 1) throw new Error(`corpus: versão ${String(doc.version)} não suportada`);
  return doc.cases.map((raw) => {
    const head = CaseHead.parse(raw);
    const s = deepMerge(doc.base, head.override ?? {}) as unknown as RawScenario;
    const facts: AuditFact[] = s.facts.map((f) => ({ ...f, supersededBy: f.supersededBy ?? null }));
    const cite = head.cite ?? facts.filter((f) => f.class === 'FACT').map((f) => f.id);
    const policies: PolicyFacts = {
      ...s.policies,
      activeOffers: s.policies.activeOffers.map((o) => ({
        ...o,
        startsAt: o.startsAt ? new Date(o.startsAt) : null,
        endsAt: o.endsAt ? new Date(o.endsAt) : null,
      })),
    };
    const html = s.html ?? assemblePage(s.page, s.awareness ? { awareness: s.awareness } : {});
    return {
      id: head.id,
      title: head.title,
      kind: head.kind,
      verdict: head.verdict,
      checks: head.checks,
      input: {
        product: { ...s.product, id: PRODUCT_ID },
        html,
        copy: copyOf(s.page, cite),
        facts,
        policies,
        now: new Date(s.now),
        ref: '0197a5c0-0000-7000-8000-0000000000bb',
        ...(s.awareness ? { awareness: s.awareness } : {}),
      },
    };
  });
}

export interface CaseResult {
  id: string;
  title: string;
  kind: CorpusCase['kind'];
  expected: CorpusCase['verdict'];
  got: CorpusCase['verdict'];
  expectedChecks: string[];
  gotChecks: string[];
  /** Planted: achou o que devia e deu o veredicto esperado. Clean: deu PASS. */
  ok: boolean;
}

export interface CorpusScore {
  results: CaseResult[];
  planted: number;
  found: number;
  clean: number;
  falseAlarms: number;
  /** Fração das violações plantadas que o Auditor achou. */
  recall: number;
  /** Fração das páginas limpas que o Auditor acusou. */
  falseAlarmRate: number;
}

/** Roda um avaliador sobre o corpus. O determinístico é `auditPage`; o do modelo entra pelo mesmo formato. */
export function scoreCorpus(
  cases: readonly CorpusCase[],
  audit: (
    input: AuditInput,
  ) => Pick<ReturnType<typeof auditPage>, 'verdict' | 'issues'> = auditPage,
): CorpusScore {
  const results: CaseResult[] = cases.map((c) => {
    const verdict = audit(c.input);
    const gotChecks = [...new Set(verdict.issues.map((i) => i.check))].sort();
    const ok =
      c.kind === 'clean'
        ? verdict.verdict === 'PASS'
        : verdict.verdict === c.verdict && c.checks.every((check) => gotChecks.includes(check));
    return {
      id: c.id,
      title: c.title,
      kind: c.kind,
      expected: c.verdict,
      got: verdict.verdict,
      expectedChecks: c.checks,
      gotChecks,
      ok,
    };
  });
  const planted = results.filter((r) => r.kind === 'planted');
  const clean = results.filter((r) => r.kind === 'clean');
  const found = planted.filter((r) => r.ok).length;
  const falseAlarms = clean.filter((r) => !r.ok).length;
  return {
    results,
    planted: planted.length,
    found,
    clean: clean.length,
    falseAlarms,
    recall: planted.length === 0 ? 1 : found / planted.length,
    falseAlarmRate: clean.length === 0 ? 0 : falseAlarms / clean.length,
  };
}
