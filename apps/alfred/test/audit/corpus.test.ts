/**
 * T-211 / INV-019: o Auditor determinístico contra o corpus de violações plantadas (`evals/a5-auditor/planted-violations.yaml`).
 * A barra do Manual: ≥ 95% das violações achadas (com o veredicto certo) e ≤ 10% das páginas limpas acusadas. Todo caso é
 * conferido um a um: se um falha, o teste diz qual, o que se esperava e o que veio.
 */
import { describe, expect, it } from 'vitest';
import { corpusPath, deepMerge, loadCorpus, scoreCorpus } from '../../src/audit/corpus';
import { auditPage } from '../../src/audit/auditor';

const cases = loadCorpus();
const score = scoreCorpus(cases);

describe('o corpus de violações plantadas', () => {
  it('existe, é grande o bastante e cobre as dez verificações do Auditor que a camada determinística alcança', () => {
    expect(corpusPath()).toMatch(/evals\/a5-auditor\/planted-violations\.yaml$/);
    expect(score.planted).toBeGreaterThanOrEqual(30);
    expect(score.clean).toBeGreaterThanOrEqual(10);
    const covered = new Set(cases.flatMap((c) => c.checks));
    for (const check of ['C1', 'C2', 'C3', 'C4', 'C5', 'C6', 'C7', 'C8', 'C9']) {
      expect(covered.has(check as never), `nenhuma violação de ${check} no corpus`).toBe(true);
    }
    expect(new Set(cases.map((c) => c.id)).size).toBe(cases.length); // ids únicos
  });

  it('acha ≥ 95% das violações plantadas e acusa ≤ 10% das páginas limpas (a barra de T-211)', () => {
    expect(score.recall).toBeGreaterThanOrEqual(0.95);
    expect(score.falseAlarmRate).toBeLessThanOrEqual(0.1);
  });

  it.each(cases.map((c) => [c.id, c.title, c] as const))('%s — %s', (_id, _title, c) => {
    const result = score.results.find((r) => r.id === c.id);
    expect(result, 'sem resultado').toBeDefined();
    expect(
      result?.ok,
      `esperava ${c.verdict} ${c.checks.join(',')}; veio ${result?.got} ${result?.gotChecks.join(',')}`,
    ).toBe(true);
  });

  it('os casos limpos dão PASS sem nenhum problema, nem leve', () => {
    for (const c of cases.filter((x) => x.kind === 'clean')) {
      const verdict = auditPage(c.input);
      expect(verdict.issues, c.id).toEqual([]);
      expect(verdict.legal_review_suggested).toBe(false);
    }
  });

  it('cada achado carrega o necessário para o dono agir: regra, lugar, citação curta, evidência e correção', () => {
    const verdict = auditPage(cases.find((c) => c.id === 'V01')!.input);
    expect(verdict.verdict).toBe('BLOCK');
    const issue = verdict.issues.find((i) => i.check === 'C3');
    expect(issue).toMatchObject({
      rule_id: 'C3-stock',
      location: 'vendor',
      quote: 'Only 18 left',
    });
    expect(issue?.evidence).toContain('53104'); // o estoque real que desmente a frase
    expect(issue?.fix.length).toBeGreaterThan(10);
    for (const c of cases.filter((x) => x.kind === 'planted')) {
      for (const i of auditPage(c.input).issues) {
        expect(i.quote.split(/\s+/).length, `${c.id}: citação longa`).toBeLessThanOrEqual(15);
        expect(i.location.length).toBeGreaterThan(0);
        expect(i.evidence.length).toBeGreaterThan(0);
      }
    }
  });

  it('o veredicto segue a regra do A5: BLOCK com C3 a C8, REWORK só com o que os fatos existentes resolvem, PASS só com zero', () => {
    for (const c of cases) {
      const v = auditPage(c.input);
      const hasBlockingCheck = v.issues.some((i) =>
        ['C3', 'C4', 'C5', 'C6', 'C7', 'C8'].includes(i.check),
      );
      if (v.verdict === 'PASS') expect(v.issues).toHaveLength(0);
      if (hasBlockingCheck) expect(v.verdict, c.id).toBe('BLOCK');
      if (v.verdict === 'REWORK') expect(hasBlockingCheck, c.id).toBe(false);
    }
  });

  it('a mesma entrada dá o mesmo veredicto e o mesmo `inputs_hash`; mudar a página muda o hash', () => {
    const c = cases[0]!;
    const a = auditPage(c.input);
    expect(auditPage(c.input)).toEqual(a);
    expect(auditPage({ ...c.input, html: `${c.input.html}<!-- x -->` }).inputs_hash).not.toBe(
      a.inputs_hash,
    );
  });
});

describe('deepMerge', () => {
  it('objetos se mesclam; listas e valores simples substituem', () => {
    expect(
      deepMerge({ a: { b: 1, c: 2 }, l: [1, 2], x: 'a' }, { a: { b: 9 }, l: [3], x: null }),
    ).toEqual({
      a: { b: 9, c: 2 },
      l: [3],
      x: null,
    });
  });
});

describe('scoreCorpus', () => {
  it('um avaliador que não acha nada tem recall zero; um que acusa tudo tem 100% de falso alarme', () => {
    const blind = scoreCorpus(cases, () => ({ verdict: 'PASS', issues: [] }));
    expect(blind.recall).toBe(0);
    expect(blind.falseAlarmRate).toBe(0);
    const paranoid = scoreCorpus(cases, () => ({
      verdict: 'BLOCK',
      issues: [{ check: 'C3' } as never],
    }));
    expect(paranoid.falseAlarmRate).toBe(1);
  });

  it('corpus vazio não divide por zero', () => {
    expect(scoreCorpus([])).toMatchObject({ recall: 1, falseAlarmRate: 0, planted: 0, clean: 0 });
  });
});
