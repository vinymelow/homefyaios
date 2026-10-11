/**
 * O que os arquivos de política do dono dizem, em dados (nunca em prosa solta): a garantia existe? qual a janela de devolução?
 * quais fornecedores têm faixa de entrega medida? quais ofertas estão ATIVAS agora? É a base das checagens C2, C3 e C4 do
 * Auditor e das ferramentas `get_shipping_policy`, `get_active_offers` e `get_christmas_cutoff`.
 *
 * Os arquivos nascem com `TODO(owner)` e linhas de EXEMPLO, e isso é tratado como "não definido": sem fornecedor medido, ninguém
 * promete prazo; sem garantia ativa, ninguém usa a palavra "garantia"; oferta EXAMPLE ou TODO não está ativa (INV-019, INV-011).
 */
import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import { resourceRoot } from '../lib/resources';

export interface SupplierRange {
  id: string;
  name: string;
  shipsFrom: string;
  processingMin: number;
  processingMax: number;
  transitMin: number;
  transitMax: number;
}

export interface OfferInfo {
  id: string;
  label: string;
  startsAt: Date | null;
  endsAt: Date | null;
  urgencyAllowed: string[];
}

export interface PolicyFacts {
  guaranteeActive: boolean;
  returnsDefined: boolean;
  returnsWindowDays: number | null;
  /** Só as linhas reais da tabela (as de EXEMPLO e as TODO ficam de fora). */
  suppliers: SupplierRange[];
  /** Ofertas com status ACTIVE e dentro da janela de `starts`/`ends`. */
  activeOffers: OfferInfo[];
}

const read = (root: string, path: string): string =>
  readFileSync(`${root}/${path}`, 'utf8').replace(/\r\n/g, '\n');

const range = (cell: string | undefined): [number, number] | null => {
  const m = /^\s*(\d+)\s*[-–]\s*(\d+)\s*$/.exec(cell ?? '');
  return m ? [Number(m[1]), Number(m[2])] : null;
};

/** As linhas da tabela de fornecedores de `shipping_policy.md`. */
export function parseSuppliers(markdown: string): SupplierRange[] {
  const out: SupplierRange[] = [];
  for (const line of markdown.split('\n')) {
    if (!line.startsWith('|')) continue;
    const cells = line
      .split('|')
      .slice(1, -1)
      .map((c) => c.trim());
    const [id, name, shipsFrom] = cells;
    const processing = range(cells[3]);
    const transit = range(cells[4]);
    // Cabeçalho, separador e linhas de EXEMPLO/TODO não têm as duas faixas numéricas ou se declaram exemplo.
    if (!id || !name || !shipsFrom || !processing || !transit) continue;
    if (/\b(?:EXAMPLE|TODO)\b/i.test(name) || /^supplier id$/i.test(id)) continue;
    out.push({
      id,
      name,
      shipsFrom,
      processingMin: processing[0],
      processingMax: processing[1],
      transitMin: transit[0],
      transitMax: transit[1],
    });
  }
  return out;
}

interface RawOffer {
  id?: unknown;
  status?: unknown;
  label?: unknown;
  starts?: unknown;
  ends?: unknown;
  urgency_allowed?: unknown;
}

const asDate = (value: unknown): Date | null => {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  if (typeof value !== 'string') return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
};

/** As ofertas de `offers/active.yaml` que estão ATIVAS em `now` (status ACTIVE; EXAMPLE e TODO não valem). */
export function parseActiveOffers(yaml: string, now: Date): OfferInfo[] {
  const doc = parse(yaml) as { offers?: RawOffer[] } | null;
  const out: OfferInfo[] = [];
  for (const o of doc?.offers ?? []) {
    if (o.status !== 'ACTIVE' || typeof o.id !== 'string') continue;
    const startsAt = asDate(o.starts);
    const endsAt = asDate(o.ends);
    if (startsAt && startsAt > now) continue;
    if (endsAt && endsAt < now) continue;
    out.push({
      id: o.id,
      label: typeof o.label === 'string' ? o.label : o.id,
      startsAt,
      endsAt,
      urgencyAllowed: Array.isArray(o.urgency_allowed)
        ? o.urgency_allowed.filter((u): u is string => typeof u === 'string')
        : [],
    });
  }
  return out;
}

export function parseReturnsWindow(markdown: string): number | null {
  const m = /^-\s*Return window:\s*(\d{1,3})\s*days?/im.exec(markdown);
  return m ? Number(m[1]) : null;
}

/**
 * O `STATUS:` de um arquivo do dono (`ACTIVE`, `TODO`...): a PRIMEIRA linha `STATUS:` fora de blocos de código. Os arquivos trazem
 * um modelo para preencher com `STATUS: ACTIVE` dentro de uma cerca ```: ele não é o estado do arquivo.
 */
export function statusOf(markdown: string): string | null {
  const text = markdown.replace(/```[\s\S]*?```/g, '');
  return /^STATUS:\s*([A-Za-z]+)/m.exec(text)?.[1]?.toUpperCase() ?? null;
}

export function readPolicyFacts(now: Date, root: string = resourceRoot()): PolicyFacts {
  const guarantee = read(root, 'knowledge/brand/guarantee.md');
  const returns = read(root, 'knowledge/ops/returns_policy.md');
  const window = parseReturnsWindow(returns);
  return {
    guaranteeActive: statusOf(guarantee) === 'ACTIVE',
    returnsDefined: statusOf(returns) !== 'TODO' && window !== null,
    returnsWindowDays: window,
    suppliers: parseSuppliers(read(root, 'knowledge/ops/shipping_policy.md')),
    activeOffers: parseActiveOffers(read(root, 'knowledge/offers/active.yaml'), now),
  };
}

// --- Dias úteis e o limite de Natal --------------------------------------------------------------------------

const isWeekend = (d: Date): boolean => d.getUTCDay() === 0 || d.getUTCDay() === 6;
const addDays = (d: Date, n: number): Date => new Date(d.getTime() + n * 86_400_000);

/** Volta `n` dias úteis (segunda a sexta; feriados não entram: o cálculo é conservador só pelo calendário). */
export function subtractBusinessDays(from: Date, n: number): Date {
  let d = from;
  let left = n;
  while (left > 0) {
    d = addDays(d, -1);
    if (!isWeekend(d)) left -= 1;
  }
  return d;
}

/** Se cair no fim de semana, volta para a sexta. */
const previousBusinessDay = (d: Date): Date => {
  let out = d;
  while (isWeekend(out)) out = addDays(out, -1);
  return out;
};

export interface ChristmasCutoff {
  /** `YYYY-MM-DD`: o último dia para pedir e ainda prometer Natal. */
  lastOrderDate: string;
  rule: string;
}

/**
 * Último dia de pedido com promessa de Natal por produto (skill delivery-promise-check; shipping_policy.md):
 *  - vem dos EUA: 17/12 − processamento máximo (dias úteis);
 *  - vem de fora: 24/12 − (processamento máximo + trânsito máximo) dias úteis − 2 dias de folga.
 */
export function christmasCutoff(supplier: SupplierRange, year: number): ChristmasCutoff {
  const domestic = /^(?:US|USA|United States)$/i.test(supplier.shipsFrom.trim());
  const fmt = (d: Date): string => d.toISOString().slice(0, 10);
  if (domestic) {
    const date = subtractBusinessDays(new Date(Date.UTC(year, 11, 17)), supplier.processingMax);
    return {
      lastOrderDate: fmt(date),
      rule: `17/12 menos ${supplier.processingMax} dias úteis de processamento (fornecedor dos EUA)`,
    };
  }
  const total = supplier.processingMax + supplier.transitMax;
  const raw = addDays(subtractBusinessDays(new Date(Date.UTC(year, 11, 24)), total), -2);
  return {
    lastOrderDate: fmt(previousBusinessDay(raw)),
    rule: `24/12 menos ${total} dias úteis (processamento ${supplier.processingMax} + trânsito ${supplier.transitMax}) menos 2 dias de folga`,
  };
}

/** A linha de prazo que a política manda usar: a faixa MAIS LENTA do fornecedor, em dias úteis. */
export function deliveryLine(supplier: SupplierRange): string {
  return `Ships in ${supplier.processingMin}-${supplier.processingMax} business days; delivery in ${supplier.processingMin + supplier.transitMin}-${supplier.processingMax + supplier.transitMax} business days.`;
}

/** O maior prazo total prometido que a política sustenta para este fornecedor, em dias úteis. */
export const slowestDeliveryDays = (supplier: SupplierRange): number =>
  supplier.processingMax + supplier.transitMax;
