import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const IGNORED_DIRS = new Set([
  '.git',
  'node_modules',
  'dist',
  '.next',
  '.turbo',
  'coverage',
  'playwright-report',
  'test-results',
  'blob-report',
]);

/** Percorre `root` e devolve caminhos relativos (com `/`), ignorando diretórios gerados. */
export function walk(root: string, dir: string = root, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!IGNORED_DIRS.has(entry.name)) walk(root, join(dir, entry.name), out);
    } else if (entry.isFile()) {
      out.push(relative(root, join(dir, entry.name)).split('\\').join('/'));
    }
  }
  return out;
}

/**
 * Arquivos que um `git add -A` incluiria (rastreados + novos não ignorados).
 * Sem git (diretórios temporários de teste), cai para o percurso do disco.
 */
export function repoFiles(root: string): string[] {
  try {
    const out = execFileSync('git', ['-C', root, 'ls-files', '-co', '--exclude-standard', '-z'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const files = out.split('\0').filter(Boolean);
    if (files.length > 0) return files;
  } catch {
    // não é um repositório git: usa o disco
  }
  return walk(root);
}

export function read(root: string, rel: string): string {
  return readFileSync(join(root, rel), 'utf8');
}

export function sizeOf(root: string, rel: string): number {
  return statSync(join(root, rel)).size;
}
