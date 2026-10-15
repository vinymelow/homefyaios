import { describe, expect, it } from 'vitest';
import { splitFrontmatter } from '../lib/agent-package';
import { read } from '../lib/fs';
import { REPO_ROOT } from './helpers';

/**
 * As skills de anúncios (ADR-038) trazem números que o agente vai repetir ao dono. Os que são aritmética não ficam "de
 * memória": este teste os recalcula do zero.
 */

/** P(X >= k) para X ~ Binomial(n, 1/2), exato (BigInt). */
function upperTail(n: number, k: number): number {
  let choose = 1n; // C(n, 0)
  let sum = 0n;
  for (let i = 0; i <= n; i += 1) {
    if (i >= k) sum += choose;
    choose = (choose * BigInt(n - i)) / BigInt(i + 1);
  }
  return Number(sum) / 2 ** n;
}

/** A menor vantagem (k de n compras) com chance < 1 em 20 de ser acaso. */
function smallestClearLead(n: number): [number, number] | null {
  for (let k = Math.floor(n / 2) + 1; k <= n; k += 1) {
    if (upperTail(n, k) < 0.05) return [k, n - k];
  }
  return null;
}

const skill = (name: string): string => read(REPO_ROOT, `.claude/skills/${name}/SKILL.md`);

describe('ads-experiment-design — a tabela das contagens pequenas e a fórmula são recalculadas', () => {
  const text = skill('ads-experiment-design');
  const rows = [...text.matchAll(/^\| (\d+) \| (\d+)-(\d+) \|$/gm)].map(
    (m) => [Number(m[1]), Number(m[2]), Number(m[3])] as const,
  );

  it('a tabela existe e cobre de 5 a 20 compras', () => {
    expect(rows.length).toBeGreaterThanOrEqual(10);
    expect(rows[0]?.[0]).toBe(5);
    expect(rows.at(-1)?.[0]).toBe(20);
  });

  it.each(rows)('%i compras: a menor vantagem clara é %i-%i', (n, lead, rest) => {
    expect(smallestClearLead(n)).toEqual([lead, rest]);
    expect(lead + rest).toBe(n);
  });

  it('com 4 compras ou menos nenhuma divisão é clara (e a skill diz isso)', () => {
    for (const n of [1, 2, 3, 4]) expect(smallestClearLead(n)).toBeNull();
    expect(text).toContain('with 4 or fewer, no split is clear');
  });

  it('a constante da amostra por braço é 2 x (z de 5% bilateral + z de 80% de poder) ao quadrado', () => {
    const constant = 2 * (1.959964 + 0.841621) ** 2;
    expect(constant).toBeCloseTo(15.7, 1);
    expect(text).toContain('n = 15.7 x p x (1 - p) / d^2');
  });
});

describe('INV-018 — os agentes de anúncios carregam as skills do claude-ads e as citam no corpo da ficha', () => {
  const agent = (file: string) => {
    const parts = splitFrontmatter(read(REPO_ROOT, `.claude/agents/${file}`));
    const data = parts?.data as { skills?: string[] } | undefined;
    return { skills: data?.skills ?? [], body: parts?.body ?? '' };
  };

  it.each([
    ['a6-creative-director.md', ['claude-ads', 'ads-creative-specs']],
    ['a7-ads-strategist.md', ['claude-ads', 'ads-meta-preflight', 'ads-experiment-design']],
    [
      'a8-insights-analyst.md',
      ['claude-ads', 'ads-meta-audit', 'ads-measurement-integrity', 'ads-experiment-design'],
    ],
  ])('%s', (file, expected) => {
    const { skills, body } = agent(file);
    for (const name of expected) {
      expect(skills, `${file} deve listar ${name} no frontmatter`).toContain(name);
      const block = /<skills>([\s\S]*?)<\/skills>/.exec(body)?.[1] ?? '';
      expect(block, `${file} deve explicar quando usar ${name}`).toContain(`${name}:`);
    }
  });

  it('a auditoria da A8 carrega o catálogo de controles e o agente não ganhou Bash', () => {
    const a8 = read(REPO_ROOT, '.claude/agents/a8-insights-analyst.md');
    expect(a8).toContain('knowledge/frameworks/meta-audit-controls.md');
    for (const file of [
      'a6-creative-director.md',
      'a7-ads-strategist.md',
      'a8-insights-analyst.md',
    ]) {
      expect(read(REPO_ROOT, `.claude/agents/${file}`)).toMatch(/disallowedTools: .*\bBash\b/);
    }
  });
});

describe('o catálogo de controles da Meta mantém os identificadores do projeto de origem', () => {
  const catalog = read(REPO_ROOT, 'knowledge/frameworks/meta-audit-controls.md');
  const upstream = read(REPO_ROOT, 'vendor/claude-ads/upstream/ads/references/meta-audit.md');
  const ids = (text: string): string[] =>
    [...text.matchAll(/^\| (M[0-9A-Z-]*\d) \|/gm)].map((m) => m[1] ?? '');

  it('todo controle pontuável do projeto de origem (M01 a M40, M-CR, M-ST, M-AT1) está no catálogo da Homefy', () => {
    const scored = ids(upstream).filter(
      (id) => /^M(0[1-9]|[1-3]\d|40)$/.test(id) || /^M-(CR|ST|AT)\d$/.test(id),
    );
    expect(scored.length).toBeGreaterThan(40);
    const have = new Set(ids(catalog));
    expect(scored.filter((id) => !have.has(id))).toEqual([]);
  });

  it('o catálogo não inventa identificador M que o projeto de origem não tem', () => {
    const known = new Set(ids(upstream));
    expect(ids(catalog).filter((id) => !known.has(id))).toEqual([]);
  });

  it('os controles próprios da Homefy são H-01 a H-10, em sequência', () => {
    const own = [...catalog.matchAll(/^\| (H-\d{2}) \|/gm)].map((m) => m[1]);
    expect(own).toEqual(
      Array.from({ length: 10 }, (_, i) => `H-${String(i + 1).padStart(2, '0')}`),
    );
  });
});
