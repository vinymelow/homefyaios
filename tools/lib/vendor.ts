import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { read, repoFiles } from './fs';
import { error, type CheckResult } from './problems';

/**
 * INV-004 / ADR-038: a cópia fixada do claude-ads é dado não confiável. Esta verificação garante que ela continua sendo só
 * isso: os mesmos bytes do commit fixado (SHA-256), só Markdown, nada executável, nada que um agente leia ou uma imagem
 * leve, e que cada skill que partiu dela diga de quais arquivos partiu, com o commit certo.
 */
export const VENDOR_DIR = 'vendor/claude-ads';
const OWN_FILES = new Set(['README.md', 'UPSTREAM.md', 'MANIFEST.sha256', 'LICENSE']);
const MAX_BYTES = 200_000;
/** Onde uma skill ou um arquivo de conhecimento adaptado declara a origem: "Source: claude-ads@<commit> - `caminho.md`, …". */
const SOURCE_START = /^Source:\s*claude-ads@([0-9a-f]{7,40})\b/;

interface Entry {
  rel: string;
  kind: 'file' | 'symlink' | 'other';
  mode: number;
  size: number;
}

/** Lista tudo o que há sob `abs` (inclusive links simbólicos, que `walk()` ignora sem avisar). */
function listAll(abs: string, rel = ''): Entry[] {
  const out: Entry[] = [];
  for (const d of readdirSync(abs, { withFileTypes: true })) {
    const childRel = rel ? `${rel}/${d.name}` : d.name;
    const childAbs = join(abs, d.name);
    const st = lstatSync(childAbs);
    if (st.isSymbolicLink()) out.push({ rel: childRel, kind: 'symlink', mode: st.mode, size: 0 });
    else if (st.isDirectory()) out.push(...listAll(childAbs, childRel));
    else if (st.isFile()) out.push({ rel: childRel, kind: 'file', mode: st.mode, size: st.size });
    else out.push({ rel: childRel, kind: 'other', mode: st.mode, size: 0 });
  }
  return out;
}

const sha256 = (abs: string): string =>
  createHash('sha256').update(readFileSync(abs)).digest('hex');

/** Os caminhos entre crases terminados em `.md` do parágrafo `Source:` de um arquivo (ou null se ele não tem um). */
export function sourceOf(text: string): { commit: string; paths: string[] } | null {
  const lines = text.split('\n');
  const start = lines.findIndex((l) => SOURCE_START.test(l));
  if (start < 0) return null;
  const paragraph: string[] = [];
  for (let i = start; i < lines.length && (lines[i] ?? '').trim() !== ''; i += 1)
    paragraph.push(lines[i] ?? '');
  const commit = SOURCE_START.exec(lines[start] ?? '')?.[1] ?? '';
  // Só os caminhos do projeto de origem (ads/, skills/, agents/); `knowledge/…` e `.claude/…` são nossos.
  const paths = [
    ...paragraph.join('\n').matchAll(/`((?:ads|skills|agents)\/[A-Za-z0-9_./-]+\.md)`/g),
  ].map((m) => m[1] ?? '');
  return { commit, paths: [...new Set(paths)] };
}

/** As linhas "| `caminho.md` | …" da seção 5 de UPSTREAM.md (o mapa de uso). */
function mappedPaths(upstream: string): string[] {
  const lines = upstream.split('\n');
  const start = lines.findIndex((l) => /^## 5\./.test(l));
  if (start < 0) return [];
  const end = lines.findIndex((l, i) => i > start && /^## /.test(l));
  const section = lines.slice(start + 1, end < 0 ? undefined : end).join('\n');
  return [...section.matchAll(/^\|\s*`([^`]+\.md)`\s*\|/gm)].map((m) => m[1] ?? '');
}

export function checkVendorClaudeAds(root: string): CheckResult {
  const result: CheckResult = {
    name: 'Cópia fixada do claude-ads (INV-004, ADR-038)',
    problems: [],
    notes: [],
  };
  const add = result.problems;
  const files = repoFiles(root);

  // Quem cita a origem: skills e conhecimento adaptados.
  const adapted = files.filter(
    (f) =>
      /\.md$/.test(f) &&
      (/^\.claude\/skills\/[^/]+\/SKILL\.md$/.test(f) || f.startsWith('knowledge/')) &&
      read(root, f).includes('claude-ads@'),
  );

  const vendorAbs = join(root, VENDOR_DIR);
  if (!existsSync(vendorAbs)) {
    for (const f of adapted)
      add.push(error(`${f}: cita o claude-ads, mas ${VENDOR_DIR}/ não existe`));
    result.notes.push(adapted.length ? 'cópia ausente' : 'sem cópia vendorizada');
    return result;
  }

  // ---- 1. o que está na pasta ------------------------------------------------------------------------------------
  const entries = listAll(vendorAbs);
  const disk = new Map<string, Entry>();
  for (const e of entries) {
    if (e.kind === 'symlink') {
      add.push(error(`${VENDOR_DIR}/${e.rel}: link simbólico não é permitido`));
      continue;
    }
    if (e.kind === 'other') {
      add.push(error(`${VENDOR_DIR}/${e.rel}: só arquivos comuns são permitidos`));
      continue;
    }
    disk.set(e.rel, e);
    const inUpstream = e.rel.startsWith('upstream/');
    if (!inUpstream && !OWN_FILES.has(e.rel))
      add.push(
        error(
          `${VENDOR_DIR}/${e.rel}: arquivo inesperado (só ${[...OWN_FILES].join(', ')} e upstream/)`,
        ),
      );
    if (inUpstream && !e.rel.endsWith('.md'))
      add.push(error(`${VENDOR_DIR}/${e.rel}: a cópia de terceiros só pode ter Markdown`));
    if ((e.mode & 0o111) !== 0)
      add.push(error(`${VENDOR_DIR}/${e.rel}: arquivo executável não é permitido`));
    if (e.size > MAX_BYTES)
      add.push(
        error(`${VENDOR_DIR}/${e.rel}: grande demais (${e.size} bytes; limite ${MAX_BYTES})`),
      );
  }
  for (const own of OWN_FILES) {
    if (!disk.has(own)) add.push(error(`${VENDOR_DIR}/${own} não existe`));
  }

  // ---- 2. manifesto de hashes ------------------------------------------------------------------------------------
  const manifest = new Map<string, string>();
  if (disk.has('MANIFEST.sha256')) {
    read(root, `${VENDOR_DIR}/MANIFEST.sha256`)
      .split('\n')
      .filter((l) => l.trim() !== '')
      .forEach((line, i) => {
        const m = /^([0-9a-f]{64}) {2}(\S+)$/.exec(line);
        if (!m) {
          add.push(
            error(
              `${VENDOR_DIR}/MANIFEST.sha256:${i + 1}: linha fora do formato "<sha256>  <caminho>"`,
            ),
          );
          return;
        }
        const [, hash = '', path = ''] = m;
        if (path !== 'LICENSE' && !path.startsWith('upstream/')) {
          add.push(
            error(`${VENDOR_DIR}/MANIFEST.sha256: ${path} está fora de LICENSE e upstream/`),
          );
          return;
        }
        if (path.split('/').includes('..'))
          add.push(error(`${VENDOR_DIR}/MANIFEST.sha256: caminho com ".." (${path})`));
        else if (manifest.has(path))
          add.push(error(`${VENDOR_DIR}/MANIFEST.sha256: ${path} aparece duas vezes`));
        else manifest.set(path, hash);
      });
    for (const [path, hash] of manifest) {
      if (!disk.has(path)) {
        add.push(error(`${VENDOR_DIR}/${path}: está no manifesto, mas não existe`));
      } else if (sha256(join(vendorAbs, path)) !== hash) {
        add.push(
          error(
            `${VENDOR_DIR}/${path}: o conteúdo mudou (SHA-256 diferente do manifesto); a cópia de terceiros não se edita`,
          ),
        );
      }
    }
    for (const rel of disk.keys()) {
      if ((rel === 'LICENSE' || rel.startsWith('upstream/')) && !manifest.has(rel))
        add.push(error(`${VENDOR_DIR}/${rel}: não está no manifesto`));
    }
  }

  // ---- 3. licença e commit fixado --------------------------------------------------------------------------------
  if (disk.has('LICENSE')) {
    const license = read(root, `${VENDOR_DIR}/LICENSE`);
    if (
      !/^MIT License/m.test(license) ||
      !/Permission is hereby granted, free of charge/.test(license)
    )
      add.push(error(`${VENDOR_DIR}/LICENSE: não é o texto da licença MIT`));
    if (!/^Copyright \(c\) .+/m.test(license))
      add.push(error(`${VENDOR_DIR}/LICENSE: falta a linha de copyright (a MIT exige mantê-la)`));
  }
  let pinned = '';
  if (disk.has('UPSTREAM.md')) {
    const upstream = read(root, `${VENDOR_DIR}/UPSTREAM.md`);
    pinned = /\|\s*Commit fixado\s*\|\s*`([0-9a-f]{40})`/.exec(upstream)?.[1] ?? '';
    if (!pinned)
      add.push(
        error(
          `${VENDOR_DIR}/UPSTREAM.md: falta a linha "Commit fixado" com os 40 caracteres do commit`,
        ),
      );
    if (disk.has('README.md') && pinned && !read(root, `${VENDOR_DIR}/README.md`).includes(pinned))
      add.push(
        error(
          `${VENDOR_DIR}/README.md: cita outro commit que não o de UPSTREAM.md (${pinned.slice(0, 7)})`,
        ),
      );

    // O mapa do §5 e o manifesto contam a mesma história.
    const mapped = new Set(mappedPaths(upstream));
    const vendored = new Set(
      [...manifest.keys()].filter((p) => p.startsWith('upstream/')).map((p) => p.slice(9)),
    );
    for (const p of vendored)
      if (!mapped.has(p))
        add.push(error(`${VENDOR_DIR}/UPSTREAM.md: ${p} está na cópia, mas não no mapa do §5`));
    for (const p of mapped)
      if (!vendored.has(p))
        add.push(error(`${VENDOR_DIR}/UPSTREAM.md: o mapa do §5 cita ${p}, que não está na cópia`));

    // ---- 4. as skills dizem de onde vieram ----------------------------------------------------------------------
    const cited = new Set<string>();
    for (const file of adapted) {
      const source = sourceOf(read(root, file));
      if (!source) {
        add.push(
          error(
            `${file}: cita o claude-ads, mas não tem a linha "Source: claude-ads@<commit> - \`arquivo.md\`, …"`,
          ),
        );
        continue;
      }
      if (pinned && !pinned.startsWith(source.commit))
        add.push(
          error(
            `${file}: cita o commit ${source.commit}, mas a cópia fixada é ${pinned.slice(0, 7)}`,
          ),
        );
      if (source.paths.length === 0)
        add.push(error(`${file}: a linha Source não cita nenhum arquivo`));
      for (const p of source.paths) {
        cited.add(p);
        if (!vendored.has(p)) add.push(error(`${file}: cita ${p}, que não está na cópia fixada`));
      }
    }
    for (const p of vendored)
      if (!cited.has(p))
        add.push(
          error(
            `${VENDOR_DIR}/upstream/${p}: nenhuma skill nem arquivo de conhecimento parte dele; tire da cópia ou use`,
          ),
        );
  }

  // ---- 5. isolamento: nenhum agente lê a pasta, nenhuma imagem a leva -------------------------------------------------
  for (const f of files) {
    if (!/\.(md|yaml|json)$/.test(f) || !(f.startsWith('.claude/') || f.startsWith('knowledge/')))
      continue;
    if (read(root, f).includes(VENDOR_DIR))
      add.push(
        error(
          `${f}: aponta para ${VENDOR_DIR}; agentes não leem a cópia de terceiros (cite o arquivo de origem pelo caminho do projeto de origem)`,
        ),
      );
  }
  for (const f of files.filter((p) => /(^|\/)Dockerfile[^/]*$/.test(p))) {
    if (/^\s*(COPY|ADD)\b[^\n]*\bvendor\b/m.test(read(root, f)))
      add.push(
        error(`${f}: copia vendor/ para a imagem; a cópia de terceiros não entra em imagem`),
      );
  }
  if (
    existsSync(join(root, '.dockerignore')) &&
    !/^vendor\/?\s*$/m.test(read(root, '.dockerignore'))
  )
    add.push(
      error(
        '.dockerignore: falta a linha "vendor" (o contexto de build não leva a cópia de terceiros)',
      ),
    );

  result.notes.push(
    `${manifest.size} arquivos no manifesto · commit ${pinned ? pinned.slice(0, 7) : '?'} · ${adapted.length} arquivos adaptados citam a origem`,
  );
  return result;
}
