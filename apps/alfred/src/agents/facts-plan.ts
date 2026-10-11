/**
 * Do que o A1 escreveu para o que vai à tabela de fatos (INV-020): o plano é uma função PURA, e o runtime só o executa.
 *
 * "Um fato nunca ganha confiança sozinho": o banco exige que um `FACT` tenha evidência registrada ou confirmação do dono, e a
 * classe que o modelo declarou é só um pedido. Aqui ela é conferida contra o que a tarefa de fato leu:
 *  - FACT cuja fonte é uma página que a tarefa leu → ligado à evidência dessa página;
 *  - FACT cuja fonte é o dono (as anotações do envio) → vira INFERENCE: sustenta a frase, mas só o botão "confirmar" do Jarvis
 *    o promove a FACT;
 *  - FACT sem fonte verificável → vira UNVERIFIED (não sustenta texto de venda);
 *  - um fato que o dono já confirmou nunca é trocado por um valor do agente.
 */
import type { FactClass, IntelBrief } from '@homefy/contracts/agents';
import { normalizeUrl } from './validators';

export interface EvidenceRef {
  id: string;
  kind: string;
  url: string | null;
}

export interface LiveFact {
  id: string;
  key: string;
  value: string;
  unit: string | null;
  class: FactClass;
  verifiedBy: string | null;
}

export interface PlannedFact {
  key: string;
  value: string;
  unit: string | null;
  class: FactClass;
  evidenceId: string | null;
}

export interface FactsPlan {
  inserts: PlannedFact[];
  /** Fatos ativos que um novo valor da mesma chave substitui: `key` aponta para o primeiro fato novo dessa chave. */
  supersede: { id: string; key: string }[];
  /** Já existiam idênticos: não se grava de novo. */
  reused: string[];
  downgraded: { key: string; from: FactClass; to: FactClass; why: string }[];
  skipped: { key: string; why: string }[];
}

const URL_IN_TEXT = /https?:\/\/[^\s)"'<>]+/g;

/** A evidência de onde o fato diz que veio: pela URL citada em `source`, ou pela página do fornecedor mais recente. */
export function resolveEvidence(
  source: string,
  evidence: readonly EvidenceRef[],
): EvidenceRef | null {
  const cited = [...source.matchAll(URL_IN_TEXT)].map((m) => normalizeUrl(m[0]));
  for (const url of cited) {
    const found = evidence.find((e) => e.url !== null && normalizeUrl(e.url) === url);
    if (found) return found;
  }
  if (/^supplier_page\b/i.test(source.trim())) {
    return evidence.find((e) => e.kind === 'supplier_page') ?? null;
  }
  return null;
}

export function planFacts(
  facts: IntelBrief['facts'],
  evidence: readonly EvidenceRef[],
  live: readonly LiveFact[],
): FactsPlan {
  const plan: FactsPlan = { inserts: [], supersede: [], reused: [], downgraded: [], skipped: [] };
  const confirmed = new Set(live.filter((f) => f.verifiedBy === 'operator').map((f) => f.key));
  const seen = new Set<string>();
  const firstNew = new Map<string, number>();

  for (const fact of facts) {
    if (confirmed.has(fact.key)) {
      plan.skipped.push({
        key: fact.key,
        why: 'o dono já confirmou este fato; o valor do agente não o substitui',
      });
      continue;
    }
    const linked = resolveEvidence(fact.source, evidence);
    let cls: FactClass = fact.class;
    if (cls === 'FACT' && !linked) {
      cls = /^owner\b/i.test(fact.source.trim()) ? 'INFERENCE' : 'UNVERIFIED';
      plan.downgraded.push({
        key: fact.key,
        from: 'FACT',
        to: cls,
        why:
          cls === 'INFERENCE'
            ? 'vem das anotações do dono: sustenta a frase, e só a confirmação dele o torna FACT'
            : 'sem página lida que o sustente',
      });
    }

    const signature = JSON.stringify([fact.key, fact.value, fact.unit ?? '', cls]);
    if (seen.has(signature)) continue;
    seen.add(signature);

    const existing = live.filter((f) => f.key === fact.key);
    const same = existing.find(
      (f) => f.value === fact.value && (f.unit ?? '') === (fact.unit ?? '') && f.class === cls,
    );
    if (same) {
      plan.reused.push(same.id);
      continue;
    }
    if (!firstNew.has(fact.key)) {
      firstNew.set(fact.key, plan.inserts.length);
      for (const old of existing) plan.supersede.push({ id: old.id, key: fact.key });
    }
    plan.inserts.push({
      key: fact.key,
      value: fact.value,
      unit: fact.unit,
      class: cls,
      evidenceId: linked?.id ?? null,
    });
  }
  return plan;
}
