#!/usr/bin/env node
/**
 * Monta, numa pasta, uma CÓPIA dos recursos que os processos da Alfred leem em tempo de execução (conhecimento, agentes e skills) com UMA
 * diferença do repositório: a licença de uso comercial da Kling e da Dreamina (M11) confirmada (`commercial_use_ok: true`) em
 * `knowledge/ops/video-providers.yaml`.
 *
 * Por quê (ADR-041, ponto 5; IMPLEMENTATION.md §10.6): os dois provedores de verdade nascem com a licença NÃO confirmada, porque só o dono a
 * confirma, depois de ler os termos (pendência P3), e o X5 recusa gerar sem ela. O provedor de vídeo falso de rede (`fake-video`) fala o
 * protocolo da Kling e é alcançado pela entrada dela, então um teste que gera vídeo (o e2e do M5) precisa de uma cópia com a licença
 * confirmada. O arquivo do repositório não é tocado, e o que o repositório diz continua valendo para o dono e para a produção.
 *
 * SÓ desenvolvimento e testes: nenhuma camada de produção a monta (`tools/test/infra.test.ts` confere). A imagem de produção carrega o
 * arquivo do repositório, e confirmar a licença de verdade é um commit do dono.
 *
 *   node infra/scripts/licensed-resources.mjs --dir e2e/.run/resources    # cria a pasta (recria, se já existir); aponte RESOURCES_DIR para ela
 */
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { parseArgs } from 'node:util';

const REPO = resolve(join(import.meta.dirname, '..', '..'));
/** Os mesmos caminhos que o empacotador copia para `dist/resources` (apps/alfred/build.ts), com o mesmo desenho de pastas. */
const RESOURCES = ['knowledge', '.claude/agents', '.claude/skills', '.claude/prompts.lock.json'];
const FILE = join('knowledge', 'ops', 'video-providers.yaml');

/**
 * Deixa `commercial_use_ok: true` na entrada do provedor (e só nela). Se o dono já a confirmou no repositório, a cópia sai igual. Falha se
 * a entrada não tem exatamente um `commercial_use_ok`, porque aí o arquivo mudou de forma e a cópia não diria o que se pensa que diz.
 */
export function confirmLicense(text, provider) {
  let inside = false;
  let found = 0;
  const out = text.split('\n').map((line) => {
    // Uma chave de provedor (dois espaços de recuo): `kling:`, `veo:`, `dreamina:`, `fake:`.
    if (/^ {2}[a-z_]+:\s*(#.*)?$/.test(line)) inside = line.startsWith(`  ${provider}:`);
    if (inside && /^ {4}commercial_use_ok:\s*(true|false)\b/.test(line)) {
      found += 1;
      return line.replace(/commercial_use_ok:\s*(true|false)\b/, 'commercial_use_ok: true');
    }
    return line;
  });
  if (found !== 1) {
    throw new Error(
      `esperava um "commercial_use_ok" na entrada ${provider} em ${FILE}, mas achei ${found}: o arquivo mudou de forma`,
    );
  }
  return out.join('\n');
}

/** A Kling: o `fake-video` fala o protocolo dela (ADR-041 ponto 14). */
export const confirmKlingLicense = (text) => confirmLicense(text, 'kling');

/** Os provedores que o e2e gera: a Kling (pelo `fake-video`) e a Dreamina (pela CLI falsa, M11; ADR-050). */
export const LICENSED_IN_COPY = ['kling', 'dreamina'];

/**
 * A pasta de destino é APAGADA antes de montar. Nunca pode ser o repositório, uma pasta que o contenha nem uma que esteja dentro de
 * `knowledge/` ou `.claude/` (um `--dir` errado não pode levar o trabalho junto). Devolve o caminho resolvido.
 */
export function assertSafeTarget(dir) {
  const target = resolve(dir);
  // `child` está em `parent` (ou é ele)? Pela distância relativa: `startsWith(parent + sep)` erra para a raiz (`//`).
  const inside = (parent, child) => {
    const path = relative(parent, child);
    return path === '' || (!path.startsWith('..') && !isAbsolute(path));
  };
  if (inside(target, REPO)) {
    throw new Error(`recuso montar em ${target}: é o repositório ou uma pasta que o contém`);
  }
  for (const path of RESOURCES) {
    if (inside(join(REPO, path), target)) {
      throw new Error(`recuso montar em ${target}: é um dos recursos do repositório (${path})`);
    }
  }
  return target;
}

/** Copia os recursos para `dir` e confirma a licença da Kling na cópia. Devolve a pasta. */
export function prepareLicensedResources(dir) {
  const target = assertSafeTarget(dir);
  rmSync(target, { recursive: true, force: true });
  mkdirSync(target, { recursive: true });
  for (const path of RESOURCES) {
    cpSync(join(REPO, path), join(target, path), { recursive: true });
  }
  const file = join(target, FILE);
  writeFileSync(
    file,
    LICENSED_IN_COPY.reduce(
      (text, provider) => confirmLicense(text, provider),
      readFileSync(file, 'utf8'),
    ),
  );
  return target;
}

if (import.meta.url === new URL(process.argv[1] ?? '', 'file://').href) {
  const { values } = parseArgs({ options: { dir: { type: 'string' } } });
  if (!values.dir) {
    process.stderr.write('uso: node infra/scripts/licensed-resources.mjs --dir <pasta>\n');
    process.exit(2);
  }
  const target = prepareLicensedResources(values.dir);
  process.stdout.write(
    `Recursos em ${target}, com a licença da Kling e da Dreamina confirmada (só nesta cópia). Aponte RESOURCES_DIR para ela.\n`,
  );
}
