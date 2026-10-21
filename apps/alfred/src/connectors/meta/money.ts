/**
 * Dinheiro da Meta em centavos INTEIROS (INV-010). A plataforma devolve o gasto como texto decimal na moeda da conta ("27.65"); aqui ele
 * vira inteiro por aritmética de texto, sem passar por `float`. O terceiro decimal em diante arredonda para cima (todo custo arredonda
 * para cima, como no E2); receita arredonda para baixo, porque receita a mais seria dinheiro inventado.
 */
const DECIMAL = /^(\d{1,12})(?:\.(\d{1,8}))?$/;

export function decimalToCents(text: string, rounding: 'up' | 'down' = 'up'): number | null {
  const match = DECIMAL.exec(text.trim());
  if (!match) return null;
  const whole = Number(match[1]);
  const fraction = (match[2] ?? '').padEnd(2, '0');
  const cents = whole * 100 + Number(fraction.slice(0, 2));
  const rest = fraction.slice(2);
  const hasRest = /[1-9]/.test(rest);
  const total = rounding === 'up' && hasRest ? cents + 1 : cents;
  return Number.isSafeInteger(total) ? total : null;
}

/** Centavos como o texto decimal que a plataforma espera nos pedidos de escrita ("18.43"). */
export function centsToDecimal(cents: number): string {
  if (!Number.isSafeInteger(cents) || cents < 0) throw new RangeError('centavos inválidos');
  const whole = Math.trunc(cents / 100);
  const part = String(cents % 100).padStart(2, '0');
  return `${whole}.${part}`;
}

/** A frequência ("1.42") como milésimos inteiros (1420). Arredonda para baixo. */
export function decimalToMilli(text: string): number | null {
  const match = DECIMAL.exec(text.trim());
  if (!match) return null;
  const fraction = (match[2] ?? '').padEnd(3, '0').slice(0, 3);
  const total = Number(match[1]) * 1000 + Number(fraction);
  return Number.isSafeInteger(total) ? total : null;
}
