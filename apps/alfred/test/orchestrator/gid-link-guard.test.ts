/**
 * `products.shopify_gid` só é gravado de NULO para um GID (ADR-059, RECONCILIATION G-202).
 *
 * Antes da ADR-059 o banco garantia que o `scheduler_rw` nunca alterava essa coluna (privilégio por coluna). Para ligar o
 * rascunho que o X1 cria ao produto que o pediu, a matriz passou a dar `UPDATE(shopify_gid)` ao `scheduler_rw`. Quem impõe "só
 * de nulo para um GID" no banco é o gatilho `products_gid_guard` (migração 0043; `packages/db/test/catalog.test.ts`). Este
 * teste é a segunda camada, no código: lê o código-fonte e falha se alguma gravação de `shopify_gid` em `products` não levar a
 * condição `shopify_gid IS NULL` (sem ela, a gravação repetida viraria erro do banco em vez de "nada a fazer"), ou se aparecer
 * um terceiro lugar que grava a coluna.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const SRC = fileURLToPath(new URL('../../src/', import.meta.url));

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sources(path);
    return name.endsWith('.ts') ? [path] : [];
  });
}

/** Cada comando SQL `UPDATE products SET ...` do código que mexe em `shopify_gid`, com o arquivo onde está. */
function gidWrites(): { file: string; sql: string }[] {
  const found: { file: string; sql: string }[] = [];
  for (const file of sources(SRC)) {
    const text = readFileSync(file, 'utf8');
    for (const match of text.matchAll(/`([^`]*UPDATE\s+products\s+SET[^`]*)`/g)) {
      const sql = match[1] as string;
      const assignments = /SET([\s\S]*?)(WHERE|RETURNING|$)/.exec(sql)?.[1] ?? '';
      if (/\bshopify_gid\s*=/.test(assignments)) found.push({ file: file.slice(SRC.length), sql });
    }
  }
  return found;
}

describe('ligar o GID ao produto: só de nulo para um GID (ADR-059)', () => {
  const writes = gidWrites();

  it('só dois lugares gravam `products.shopify_gid`: o orquestrador e o sincronizador', () => {
    expect(writes.map((w) => w.file).sort()).toEqual([
      'jobs/catalog/sync.ts',
      'orchestrator/engine.ts',
    ]);
  });

  it('toda gravação leva `shopify_gid IS NULL` na condição (nunca troca um endereço que já existe)', () => {
    for (const write of writes) {
      const where = /WHERE([\s\S]*)$/.exec(write.sql)?.[1] ?? '';
      expect(where, write.file).toMatch(/\bshopify_gid\s+IS\s+NULL\b/);
    }
  });

  it('nenhum executor grava em `products` (INV-001: o X1 só lê o espelho)', () => {
    const executors = sources(join(SRC, 'executors')).filter((file) =>
      /(UPDATE\s+products\b|INSERT\s+INTO\s+products\b)/.test(readFileSync(file, 'utf8')),
    );
    expect(executors).toEqual([]);
  });
});
