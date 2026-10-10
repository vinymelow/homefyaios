/**
 * Onde moram os arquivos de conhecimento e os agentes que o Alfred LÊ em tempo de execução: `knowledge/` (marca, regras,
 * ofertas, políticas, playbooks) e `.claude/agents` + `.claude/skills` (prompts e skills, ADR-024). Em desenvolvimento é a
 * raiz do repositório; na imagem, `dist/resources` (o empacotador os copia junto do código, como as migrações). A
 * variável `RESOURCES_DIR` aponta outro lugar, para quem quiser.
 */
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';

let cached: string | undefined;

const hasResources = (dir: string): boolean =>
  existsSync(join(dir, 'knowledge')) && existsSync(join(dir, '.claude', 'agents'));

export function resourceRoot(): string {
  if (cached) return cached;
  const fromEnv = process.env.RESOURCES_DIR?.trim();
  if (fromEnv) {
    if (!hasResources(fromEnv))
      throw new Error(`RESOURCES_DIR (${fromEnv}) não tem knowledge/ e .claude/agents`);
    return (cached = fromEnv);
  }
  let dir = import.meta.dirname;
  for (let level = 0; level < 8; level += 1) {
    for (const candidate of [join(dir, 'resources'), dir]) {
      if (hasResources(candidate)) return (cached = candidate);
    }
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  throw new Error('não achei knowledge/ e .claude/agents (defina RESOURCES_DIR)');
}

/** Só para os testes provarem a resolução em outro diretório. */
export function resetResourceRoot(): void {
  cached = undefined;
}

export const knowledgePath = (...parts: string[]): string =>
  join(resourceRoot(), 'knowledge', ...parts);
export const claudePath = (...parts: string[]): string => join(resourceRoot(), '.claude', ...parts);
