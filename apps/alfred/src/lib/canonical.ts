/**
 * JSON canônico (chaves em ordem, sem espaço) e o SHA-256 dele: a identidade de um conteúdo. Dois objetos com os mesmos dados
 * têm o mesmo hash, qualquer que seja a ordem das chaves. É o `content_hash` dos artefatos e das evidências.
 */
import { createHash } from 'node:crypto';

export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`;
}

export const sha256Hex = (text: string): string => createHash('sha256').update(text).digest('hex');

/** O hash de um conteúdo estruturado. */
export const contentHashOf = (value: unknown): string => sha256Hex(canonicalJson(value));
