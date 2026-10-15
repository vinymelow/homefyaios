/**
 * INV-001, conferido por uma segunda via além da regra de lint: o conector de ESCRITA da Shopify (`connectors/shopify/writer*`)
 * só é importado pelo executor (`executors/**`, `main.executor.ts`) e pelos próprios conectores. Nenhum outro módulo do
 * `alfred-api`, dos agentes, do scheduler, da política ou do orquestrador o enxerga, então nenhum deles consegue montar uma
 * escrita na loja nem por engano. O teste lê o texto dos arquivos, sem depender do ESLint.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const SRC = fileURLToPath(new URL('../../src', import.meta.url));

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sources(path);
    return entry.name.endsWith('.ts') ? [path] : [];
  });
}

const IMPORT = /\b(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/g;
const importsOf = (file: string): string[] =>
  [...readFileSync(file, 'utf8').matchAll(IMPORT)].map((m) => m[1] as string);

const allowed = (file: string): boolean => {
  const path = relative(SRC, file).replaceAll('\\', '/');
  return (
    path.startsWith('executors/') || path === 'main.executor.ts' || path.startsWith('connectors/')
  );
};

describe('quem importa o conector de escrita da Shopify', () => {
  const files = sources(SRC);

  it('encontra os arquivos do código (a varredura não está vazia)', () => {
    expect(files.length).toBeGreaterThan(100);
  });

  it('só o executor e os conectores o importam', () => {
    const offenders = files
      .filter((file) => !allowed(file))
      .filter((file) => importsOf(file).some((spec) => /connectors\/shopify\/writer/.test(spec)))
      .map((file) => relative(SRC, file));
    expect(offenders).toEqual([]);
  });

  it('o executor o importa de fato (a regra tem o que proteger)', () => {
    const importers = files
      .filter((file) => importsOf(file).some((spec) => /connectors\/shopify\/writer/.test(spec)))
      .map((file) => relative(SRC, file).replaceAll('\\', '/'));
    expect(importers).toContain('main.executor.ts');
    expect(importers.some((p) => p.startsWith('executors/'))).toBe(true);
  });

  it('nenhum módulo de quem lê conteúdo não confiável importa o executor nem o ponto de entrada dele', () => {
    const readers = ['agents/', 'engines/', 'policy/', 'orchestrator/', 'jobs/', 'channels/'];
    const offenders = files
      .filter((file) =>
        readers.some((dir) => relative(SRC, file).replaceAll('\\', '/').startsWith(dir)),
      )
      .filter((file) =>
        importsOf(file).some((spec) => /(^|\/)executors(\/|$)|main\.executor/.test(spec)),
      )
      .map((file) => relative(SRC, file));
    expect(offenders).toEqual([]);
  });
});
