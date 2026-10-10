import type { Condition, FactValue, LimitRef, Operator } from './types';

const GLOB_CACHE = new Map<string, RegExp>();

/**
 * `ads.*` casa `ads.pause` e `ads.budget.change`; `*.delete` casa `data.delete`. O curinga vale por um ou mais caracteres
 * do tipo de ação; todo o resto é literal (nada de regex vinda de arquivo de regra).
 */
export function matches(pattern: string, action: string): boolean {
  let re = GLOB_CACHE.get(pattern);
  if (!re) {
    const body = pattern
      .split('*')
      .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
      .join('[a-z0-9_.]+');
    re = new RegExp(`^${body}$`);
    GLOB_CACHE.set(pattern, re);
  }
  return re.test(action);
}

export const isLimitRef = (value: Condition['value']): value is LimitRef =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Compara o observado com o esperado. Tipos diferentes nunca são iguais nem ordenáveis (uma regra sobre um número não
 * libera por causa de um texto), e `in` só vale para lista.
 */
export function compare(
  op: Operator,
  observed: FactValue,
  expected: FactValue | FactValue[],
): boolean {
  if (op === 'in') return Array.isArray(expected) && expected.includes(observed);
  if (Array.isArray(expected)) return false;
  if (op === 'eq') return observed === expected;
  if (op === 'neq') return typeof observed === typeof expected && observed !== expected;
  if (typeof observed !== 'number' || typeof expected !== 'number') return false;
  switch (op) {
    case 'lt':
      return observed < expected;
    case 'lte':
      return observed <= expected;
    case 'gt':
      return observed > expected;
    case 'gte':
      return observed >= expected;
  }
}
