/**
 * Transforma o que o WinningHunter devolve (dado NÃO CONFIÁVEL, INV-004) em dados inertes e previsíveis: texto clipado e sem
 * caracteres de controle, URL só `http(s)` e sem credencial, data só se for ISO de verdade, número só se for finito. O que não
 * passa vira `null` — nunca um erro que pare a busca, e nunca o valor cru. Nada aqui interpreta o conteúdo; isso é trabalho do
 * agente, sempre dentro de um envelope `untrusted`.
 */
import { WH_MAX_TEXT, WH_MAX_URL, type WinningHunterSearchKind } from './version';

// C0/C1 e os separadores de linha/parágrafo (U+2028/U+2029). Construído de string para não pôr os próprios caracteres no fonte.
// eslint-disable-next-line no-control-regex -- é DE PROPÓSITO: tirar os caracteres de controle do texto da fonte (INV-004).
const CONTROL_CHARS = new RegExp('[\\u0000-\\u001f\\u007f-\\u009f\\u2028\\u2029]', 'g');

/** Texto inerte: string, sem controles (que poderiam forjar linhas/instruções), clipado. `null`/não-string viram `''`. */
export function safeText(raw: unknown, max: number = WH_MAX_TEXT): string {
  if (typeof raw !== 'string') return '';
  // Um texto de fonte não traz quebras que valham como estrutura: viram espaço.
  return raw.replace(CONTROL_CHARS, ' ').trim().slice(0, max);
}

/** Um id simples: letras, dígitos e `-_.:`; o resto é descartado. Nunca vazio (`'desconhecido'` se sobrar nada). */
export function safeId(raw: unknown): string {
  const text = typeof raw === 'string' ? raw : typeof raw === 'number' ? String(raw) : '';
  const cleaned = text.replace(/[^A-Za-z0-9._:-]/g, '').slice(0, 128);
  return cleaned === '' ? 'desconhecido' : cleaned;
}

/** URL só se for `http(s)`, sem credencial embutida e dentro do limite; qualquer outra coisa (`javascript:`, `data:`, lixo) vira `null`. */
export function safeUrl(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length > WH_MAX_URL) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if ((url.protocol !== 'http:' && url.protocol !== 'https:') || url.username !== '') return null;
  return url.toString();
}

/** Uma data só se ela for ISO 8601 de verdade; o retorno é sempre em UTC. Senão, `null`. */
export function safeIso(raw: unknown): string | null {
  if (typeof raw !== 'string' && typeof raw !== 'number') return null;
  const ms = typeof raw === 'number' ? raw : Date.parse(raw);
  if (!Number.isFinite(ms)) return null;
  const date = new Date(ms);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

/** Um inteiro ≥ 0 finito, ou `null`. Usado para dias no ar e crédito. */
export function safeCount(raw: unknown): number | null {
  const n = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw) : Number.NaN;
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.floor(n);
}

/** A plataforma vira texto simples e minúsculo (`facebook`, `tiktok`, `shopify`, …); vazio vira `'desconhecida'`. */
export function safePlatform(raw: unknown): string {
  const text = safeText(raw, 40)
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '');
  return text === '' ? 'desconhecida' : text;
}

/** O `kind` só vale se vier um dos conhecidos; senão herda o da consulta (o conector sabe o que pediu). */
export function safeKind(raw: unknown, fallback: WinningHunterSearchKind): WinningHunterSearchKind {
  const kinds: readonly WinningHunterSearchKind[] = [
    'product',
    'facebook_ad',
    'tiktok_ad',
    'shopify_store',
  ];
  return kinds.find((k) => k === raw) ?? fallback;
}
