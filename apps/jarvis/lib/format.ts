/**
 * Formatação (IMPLEMENTATION.md §12.5): dólar em pt-BR (`US$ 1.234,56`) a partir de centavos inteiros, datas no fuso
 * de Lisboa (o do operador), algarismos tabulares via a classe `.num`. Dinheiro nunca passa por ponto flutuante.
 */
import { cents, formatUsd } from '@homefy/core';

export const formatCents = (value: number): string => formatUsd(cents(value));

/** Micro-dólares (custo de IA) com 4 casas, só com aritmética de inteiros: 84_500 → `US$ 0,0845`. */
export function formatMicroUsd(micro: number): string {
  const whole = Math.trunc(micro / 1_000_000);
  const fraction = String(micro % 1_000_000)
    .padStart(6, '0')
    .slice(0, 4);
  const grouped = String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `US$ ${grouped},${fraction}`;
}

const TIME = new Intl.DateTimeFormat('pt-PT', {
  timeZone: 'Europe/Lisbon',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
});
const DATE_TIME = new Intl.DateTimeFormat('pt-PT', {
  timeZone: 'Europe/Lisbon',
  day: '2-digit',
  month: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

export const formatTime = (iso: string): string => TIME.format(new Date(iso));
export const formatDateTime = (iso: string): string => DATE_TIME.format(new Date(iso));
