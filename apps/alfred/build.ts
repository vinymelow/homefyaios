/**
 * Empacota o Alfred para produção (T-009). Cada ponto de entrada (`src/main.*.ts` e `src/cli.ts`) vira um arquivo
 * ESM em `dist/`, com os pacotes do monorepo (@homefy/*) E as dependências de npm embutidos: a imagem final não tem
 * `node_modules`, só o que o lockfile resolveu, congelado na hora do build. As migrações SQL vão junto, em
 * `dist/migrations`, que é onde `alfred migrate` as procura, e o conhecimento, os agentes e as skills em `dist/resources`.
 *
 * Rodar: `pnpm --filter @homefy/alfred build`. Os testes chamam `buildAlfred(outdir)` para provar que o pacote sobe.
 */
import { build, type Metafile } from 'esbuild';
import { cpSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const APP = import.meta.dirname;
const MIGRATIONS = join(APP, '..', '..', 'packages', 'db', 'migrations');
const REPO = join(APP, '..', '..');
/** O que o Alfred lê em tempo de execução vai junto do código (`dist/resources`), com o mesmo desenho de pastas do repositório. */
export const RESOURCES: readonly string[] = [
  'knowledge',
  '.claude/agents',
  '.claude/skills',
  '.claude/prompts.lock.json',
];

/** Todo `main.<processo>.ts` é um processo; `cli.ts` são as ferramentas de operação. */
export function entryPoints(): string[] {
  const src = join(APP, 'src');
  return readdirSync(src)
    .filter((file) => /^main\..+\.ts$/.test(file) || file === 'cli.ts')
    .sort()
    .map((file) => join(src, file));
}

export async function buildAlfred(outdir: string = join(APP, 'dist')): Promise<Metafile> {
  rmSync(outdir, { recursive: true, force: true });
  const result = await build({
    entryPoints: entryPoints(),
    outdir,
    bundle: true,
    splitting: true,
    format: 'esm',
    platform: 'node',
    target: 'node24',
    sourcemap: true,
    metafile: true,
    legalComments: 'none',
    // `error.name` vem de `new.target.name` (core/errors.ts): sem isto o empacotador renomearia classes repetidas.
    keepNames: true,
    // Pacotes CommonJS embutidos pedem `require`; ele não existe em ESM.
    banner: {
      js: "import { createRequire as __alfredCreateRequire } from 'node:module';\nconst require = __alfredCreateRequire(import.meta.url);",
    },
    // Driver nativo opcional do `pg`: nunca instalado, carregado dentro de um try/catch.
    external: ['pg-native'],
    logLevel: 'warning',
  });
  cpSync(MIGRATIONS, join(outdir, 'migrations'), { recursive: true });
  for (const dir of RESOURCES) {
    cpSync(join(REPO, dir), join(outdir, 'resources', dir), { recursive: true });
  }
  return result.metafile;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const metafile = await buildAlfred();
  for (const [file, info] of Object.entries(metafile.outputs)) {
    if (file.endsWith('.map')) continue;
    process.stdout.write(`${(info.bytes / 1024).toFixed(0).padStart(6)} KB  ${file}\n`);
  }
}
