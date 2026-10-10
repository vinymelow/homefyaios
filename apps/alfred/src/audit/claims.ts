/**
 * `check_claims` (T-210, IMPLEMENTATION.md §8.2): compara cada frase da página com os fatos ATIVOS do produto e devolve as
 * que não têm um fato FACT ou INFERENCE por trás. "Frase sem fato não existe" (INV-020): o contrato do A3 exige fatos, o
 * banco confere que existem (`copy_claims`), e esta função é a checagem de leitura do Auditor e do orquestrador, que também
 * pega o que mudou depois (o dono corrigiu um fato, e a frase escrita sobre o antigo precisa ser refeita).
 */
import { SUPPORTING_FACT_CLASSES, type FactClass } from '@homefy/contracts/agents';

export interface ClaimInput {
  claimId: string;
  /** Onde a frase está na página (`benefits[0]`, `faq[2].a`). */
  location: string;
  text: string;
  factIds: readonly string[];
}

export interface FactRef {
  id: string;
  productId: string;
  key: string;
  class: FactClass;
  /** Preenchido quando o fato foi substituído por outro mais novo. */
  supersededBy: string | null;
}

export type ClaimProblemCode = 'NO_FACTS' | 'UNKNOWN_FACT' | 'SUPERSEDED_FACT' | 'UNSUPPORTED';

export interface ClaimProblem {
  claimId: string;
  location: string;
  text: string;
  code: ClaimProblemCode;
  /** Os fatos envolvidos no problema (os desconhecidos, os substituídos, os fracos). */
  factIds: string[];
  message: string;
}

export interface ClaimsReport {
  ok: boolean;
  checked: number;
  problems: ClaimProblem[];
}

/** Só estas classes sustentam texto de venda; a lista mora nos contratos para o banco, o A3 e esta função concordarem. */
const supports = (fact: FactRef): boolean => SUPPORTING_FACT_CLASSES.includes(fact.class);

export function checkClaims(
  claims: readonly ClaimInput[],
  facts: readonly FactRef[],
  productId: string,
): ClaimsReport {
  const byId = new Map(facts.filter((f) => f.productId === productId).map((f) => [f.id, f]));
  const problems: ClaimProblem[] = [];

  for (const claim of claims) {
    const base = { claimId: claim.claimId, location: claim.location, text: claim.text };
    const fail = (code: ClaimProblemCode, factIds: string[], message: string): void => {
      problems.push({ ...base, code, factIds, message });
    };

    if (claim.factIds.length === 0) {
      fail('NO_FACTS', [], 'a frase não cita nenhum fato');
      continue;
    }
    const unknown = claim.factIds.filter((id) => !byId.has(id));
    if (unknown.length > 0) {
      fail('UNKNOWN_FACT', unknown, 'a frase cita fato que não existe neste produto');
      continue;
    }
    const cited = claim.factIds.map((id) => byId.get(id) as FactRef);
    const active = cited.filter((f) => f.supersededBy === null);
    if (active.some(supports)) continue;

    // Nenhum fato ativo sustenta a frase. Se algum dos que a sustentavam foi substituído, o dono corrigiu o assunto depois.
    const replaced = cited.filter((f) => f.supersededBy !== null && supports(f));
    if (replaced.length > 0) {
      fail(
        'SUPERSEDED_FACT',
        replaced.map((f) => f.id),
        'o fato que sustentava a frase foi substituído; refaça a frase',
      );
    } else {
      fail(
        'UNSUPPORTED',
        cited.map((f) => f.id),
        'a frase só cita fatos CLAIM ou UNVERIFIED (marketing do fornecedor não vira texto de venda)',
      );
    }
  }

  return { ok: problems.length === 0, checked: claims.length, problems };
}
