/**
 * Do que a Meta devolve ao que o Alfred guarda (INV-004, INV-010): a resposta da plataforma é dado não confiável, então cada campo entra
 * por um schema estrito, o texto é clipado e limpo de caracteres de controle, e os números viram inteiros sem passar por `float`.
 */
import type { AdAccount, AdEntity, AdEntityStatus, AdLevel } from '@homefy/contracts/ads';
import { z } from 'zod';
import { MetaError } from './errors';
import { decimalToCents, decimalToMilli } from './money';
import type { InsightRow } from './types';
import { META_MAX_ID, META_MAX_ROWS, META_MAX_TEXT } from './version';

/** Texto da plataforma: sem caracteres de controle, em uma linha, no teto. Nunca vira instrução (INV-004). */
export const safeText = (value: unknown, max: number = META_MAX_TEXT): string => {
  const text = typeof value === 'string' ? value : '';
  return text
    .replace(/\p{Cc}+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
};

const Id = z
  .string()
  .min(1)
  .max(META_MAX_ID)
  .regex(/^[A-Za-z0-9_:.-]+$/);
const Count = z.union([
  z.number().int().min(0).safe(),
  z
    .string()
    .regex(/^\d{1,15}$/)
    .transform(Number),
]);
const Decimal = z.union([z.string(), z.number().min(0).transform(String)]);

const AccountsOut = z.object({
  accounts: z
    .array(
      z.object({
        id: Id,
        name: z.unknown(),
        currency: z.string().regex(/^[A-Z]{3}$/),
        timezone: z.string().min(1).max(64),
        status: z.unknown(),
        spend_cap: Decimal.nullish(),
      }),
    )
    .max(200),
});

const ACCOUNT_STATES: Record<string, AdAccount['state']> = {
  ACTIVE: 'active',
  DISABLED: 'disabled',
};

export function parseAccounts(data: unknown): AdAccount[] {
  const parsed = AccountsOut.safeParse(data);
  if (!parsed.success) throw new MetaError('bad_response', 'a lista de contas foge do contrato');
  return parsed.data.accounts.map((a) => ({
    platform: 'meta',
    externalId: a.id,
    name: safeText(a.name, 200) || a.id,
    currency: a.currency,
    timeZone: a.timezone,
    state: ACCOUNT_STATES[typeof a.status === 'string' ? a.status : ''] ?? 'unknown',
    spendCapCents:
      a.spend_cap === undefined || a.spend_cap === null ? null : decimalToCents(a.spend_cap),
  }));
}

const LEVELS: readonly AdLevel[] = ['campaign', 'adset', 'ad'];
const STATUS: Record<string, AdEntityStatus> = {
  ACTIVE: 'active',
  PAUSED: 'paused',
  ARCHIVED: 'archived',
  DELETED: 'archived',
};

const EntitiesOut = z.object({
  entities: z
    .array(
      z.object({
        id: Id,
        level: z.enum(['campaign', 'adset', 'ad']),
        parent_id: Id.nullish(),
        name: z.unknown(),
        status: z.unknown(),
        daily_budget: Decimal.nullish(),
      }),
    )
    .max(META_MAX_ROWS),
});

export function parseEntities(data: unknown, accountExternalId: string): AdEntity[] {
  const parsed = EntitiesOut.safeParse(data);
  if (!parsed.success) throw new MetaError('bad_response', 'a lista de entidades foge do contrato');
  return parsed.data.entities.map((e) => ({
    platform: 'meta',
    accountExternalId,
    level: e.level,
    externalId: e.id,
    parentExternalId: e.parent_id ?? null,
    name: safeText(e.name) || e.id,
    // Estado desconhecido NUNCA vira `active` por palpite (contrato `AdEntityStatus`).
    status: STATUS[typeof e.status === 'string' ? e.status : ''] ?? 'unknown',
    dailyBudgetCents:
      e.level === 'ad' || e.daily_budget === undefined || e.daily_budget === null
        ? null
        : decimalToCents(e.daily_budget),
  }));
}

const InsightsOut = z.object({
  rows: z
    .array(
      z.object({
        entity_id: Id,
        level: z.enum(['campaign', 'adset', 'ad']).optional(),
        date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        spend: Decimal,
        impressions: Count,
        clicks: Count,
        add_to_cart: Count,
        checkout: Count,
        purchases: Count,
        purchase_value: Decimal,
        frequency: Decimal,
      }),
    )
    .max(META_MAX_ROWS),
});

export function parseInsights(data: unknown, level: AdLevel): InsightRow[] {
  const parsed = InsightsOut.safeParse(data);
  if (!parsed.success) throw new MetaError('bad_response', 'os insights fogem do contrato');
  return parsed.data.rows.map((r) => {
    const spendCents = decimalToCents(r.spend, 'up');
    const revenueCents = decimalToCents(r.purchase_value, 'down');
    const frequencyMilli = decimalToMilli(r.frequency);
    if (spendCents === null || revenueCents === null || frequencyMilli === null) {
      throw new MetaError('bad_response', 'um valor de insights não é um número válido');
    }
    return {
      level: r.level ?? level,
      externalId: r.entity_id,
      date: r.date,
      spendCents,
      impressions: r.impressions,
      clicks: r.clicks,
      addToCarts: r.add_to_cart,
      checkouts: r.checkout,
      purchases: r.purchases,
      revenueCents,
      frequencyMilli,
    };
  });
}

export const WriteOut = z.object({
  id: Id,
  status: z.string().optional(),
  created: z.boolean().default(true),
});

export { LEVELS };
