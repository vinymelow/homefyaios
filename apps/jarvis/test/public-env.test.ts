/**
 * INV-008 no navegador: o Jarvis só recebe variáveis públicas de uma LISTA FECHADA, e nenhum segredo, endereço
 * interno ou credencial aparece no código que vai para o navegador. O Next só embute `NEXT_PUBLIC_*` no bundle; o
 * resto (como `ALFRED_INTERNAL_URL`) fica no servidor.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PUBLIC_ENV_ALLOWLIST } from '../lib/public-env';

const ROOT = join(import.meta.dirname, '..');
const SOURCE_DIRS = ['app', 'components', 'lib'];
const SOURCE_FILES = ['proxy.ts', 'next.config.ts'];

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry);
    return statSync(path).isDirectory() ? walk(path) : /\.(tsx?|css)$/.test(path) ? [path] : [];
  });
}
const sources = [
  ...SOURCE_DIRS.flatMap((d) => walk(join(ROOT, d))),
  ...SOURCE_FILES.map((f) => join(ROOT, f)),
].map((path) => ({
  file: relative(ROOT, path),
  text: readFileSync(path, 'utf8'),
}));

describe('variáveis públicas', () => {
  it('toda NEXT_PUBLIC_* citada no código está na lista fechada', () => {
    const used = new Set(sources.flatMap((s) => s.text.match(/NEXT_PUBLIC_[A-Z0-9_]+/g) ?? []));
    for (const name of used)
      expect(PUBLIC_ENV_ALLOWLIST, `${name} não está em lib/public-env.ts`).toContain(name);
  });

  it('a lista fechada só tem nomes NEXT_PUBLIC_ (nada de segredo disfarçado)', () => {
    for (const name of PUBLIC_ENV_ALLOWLIST) expect(name).toMatch(/^NEXT_PUBLIC_[A-Z0-9_]+$/);
    for (const name of PUBLIC_ENV_ALLOWLIST)
      expect(name).not.toMatch(/SECRET|TOKEN|KEY|PASSWORD|_WRITE/);
  });

  it('next.config.ts não usa `env:` para embutir variáveis no bundle', () => {
    const config = sources.find((s) => s.file === 'next.config.ts')?.text ?? '';
    expect(config).not.toMatch(/^\s*env\s*:/m);
  });
});

describe('o código do Jarvis não conhece segredos nem o banco', () => {
  const FORBIDDEN = [
    'SESSION_SECRET',
    'DATABASE_URL',
    'ANTHROPIC',
    'SHOPIFY_TOKEN',
    'SHOPIFY_CLIENT_SECRET',
    'META_MCP',
    '_WRITE',
    'ALLOW_TEST_INJECTION',
    '@homefy/db',
  ];

  it.each(FORBIDDEN)('nenhum arquivo cita %s', (needle) => {
    const offenders = sources.filter((s) => s.text.includes(needle)).map((s) => s.file);
    expect(offenders).toEqual([]);
  });

  it('componentes de cliente só leem process.env.NODE_ENV (e nenhum outro)', () => {
    for (const s of sources.filter((x) => x.text.includes("'use client'"))) {
      const vars = [...s.text.matchAll(/process\.env\.([A-Z0-9_]+)/g)].map((m) => m[1]);
      expect(
        vars.filter((v) => v !== 'NODE_ENV'),
        s.file,
      ).toEqual([]);
    }
  });

  it('o endereço interno da Alfred só é lido no servidor do Next (config e verificação de sessão)', () => {
    const readers = sources
      .filter((s) => s.text.includes('ALFRED_INTERNAL_URL'))
      .map((s) => s.file);
    for (const file of readers) {
      const text = sources.find((s) => s.file === file)?.text ?? '';
      expect(text, `${file} é de cliente`).not.toContain("'use client'");
    }
  });
});
