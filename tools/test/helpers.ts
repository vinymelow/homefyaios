import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { afterEach } from 'vitest';

export const REPO_ROOT = resolve(import.meta.dirname, '../..');

const created: string[] = [];

afterEach(() => {
  for (const dir of created.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** Cria um repositório temporário com os arquivos dados (caminho relativo → conteúdo). */
export function tempRepo(files: Record<string, string>, executable: string[] = []): string {
  const root = mkdtempSync(join(tmpdir(), 'homefy-tools-'));
  created.push(root);
  for (const [rel, content] of Object.entries(files)) {
    const abs = join(root, rel);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, content);
  }
  for (const rel of executable) chmodSync(join(root, rel), 0o755);
  return root;
}

/** IDs de teste montados por concatenação, para o verificador não confundi-los com citações reais. */
export const invId = (n: number): string => 'INV-' + String(n).padStart(3, '0');
