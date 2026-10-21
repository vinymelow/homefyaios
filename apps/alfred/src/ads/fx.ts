/**
 * A taxa de câmbio do dono (ADR-047 ponto 5): o Alfred guarda centavos de DÓLAR (INV-010), e o gasto que o teto confere é em dólar. Uma conta
 * que não é em dólar só é ingerida depois de o dono registrar a taxa (`ads.fx.<moeda>_usd_milli`, em `limits`, uma vez, com passkey):
 * converter em silêncio mudaria o gasto real sem ele saber. A taxa é "dólares por unidade da moeda, em milésimos" (1,085 = 1085).
 */
import type { LimitKey } from '@homefy/contracts';
import { AD_BASE_CURRENCY } from '@homefy/contracts/ads';

/** Moedas para as quais o dono pode registrar a taxa, e a chave de `limits` de cada uma (lista fechada em `LIMIT_DEFINITIONS`; outra moeda pede uma decisão nova). */
export const FX_LIMIT_KEYS = { EUR: 'ads.fx.eur_usd_milli' } as const satisfies Record<
  string,
  LimitKey
>;

/** A chave da taxa de uma moeda, ou `null` se o dono não pode registrar taxa para ela (a conta não é ingerida). */
export const fxLimitKey = (currency: string): LimitKey | null =>
  Object.hasOwn(FX_LIMIT_KEYS, currency)
    ? FX_LIMIT_KEYS[currency as keyof typeof FX_LIMIT_KEYS]
    : null;

/**
 * Converte centavos da moeda da conta em centavos de dólar, em inteiros. Custo arredonda para cima, receita para baixo (`round`).
 * Dólar passa sem conta. `rateMilli` é o que o dono registrou; sem ele (`null`) a conversão não acontece (devolve `null`).
 */
export function toUsdCents(
  cents: number,
  currency: string,
  rateMilli: number | null,
  round: 'up' | 'down',
): number | null {
  if (currency === AD_BASE_CURRENCY) return cents;
  if (rateMilli === null) return null;
  const product = BigInt(cents) * BigInt(rateMilli);
  const quotient = product / 1000n;
  const rest = product % 1000n;
  return Number(round === 'up' && rest > 0n ? quotient + 1n : quotient);
}
