/**
 * A formação do A4 pela aula "página de produto que converte" (ADR-060): o que a ficha e a skill ensinam é o que o código confere.
 *  - o texto da promessa (o subtítulo do `CopyDoc`) em até 2 frases e 35 palavras: recusado na CÓPIA, porque o A4 não pode cortar;
 *  - a checklist do tema (`knowledge/ops/theme-checklist.yaml`) vale, e `get_theme_spec` só entrega lacuna que o dono marcou;
 *  - a skill cita os dois códigos novos do validador e a marcação de dois <p> dentro de um componente passa.
 */
import { validateHtml } from '@homefy/html';
import type { CopyDoc } from '@homefy/contracts/agents';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { loadAgentFile, loadSkill } from '../../src/agents/definitions';
import { loadThemeChecklist, storefrontOf } from '../../src/agents/tools/theme-checklist';
import { copyStyleProblems } from '../../src/agents/validators';

const copy = (subheadline: string, status: CopyDoc['status'] = 'OK'): CopyDoc =>
  ({ status, page: { subheadline } }) as unknown as CopyDoc;

describe('copyStyleProblems (o subtítulo que o A4 não pode cortar)', () => {
  it('uma ou duas frases curtas passam', () => {
    expect(copyStyleProblems(copy('A pull-out rack for one crowded shelf.'))).toEqual([]);
    expect(
      copyStyleProblems(copy('A pull-out rack. It turns one crowded shelf into two.')),
    ).toEqual([]);
  });

  it('três frases, ou mais de 35 palavras, voltam ao redator com o motivo', () => {
    const three = copyStyleProblems(copy('It slides. It fits. It cleans fast.'));
    expect(three).toHaveLength(1);
    expect(three[0]).toContain('page.subheadline tem 3 frase(s)');
    const long = Array.from({ length: 36 }, (_, i) => `word${i}`).join(' ');
    expect(copyStyleProblems(copy(`${long}.`))[0]).toContain('36 palavra(s)');
  });

  it('THIN_FACTS não tem página: nada a conferir', () => {
    expect(copyStyleProblems(copy('', 'THIN_FACTS'))).toEqual([]);
  });
});

describe('a checklist do tema (knowledge/ops/theme-checklist.yaml)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'theme-checklist-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('o arquivo do repositório vale: 9 pontos, cada um com o erro da aula, ids sem repetição', () => {
    const checklist = loadThemeChecklist();
    expect(checklist).not.toBeNull();
    expect(checklist?.theme).toBe('WAREHOUSE');
    expect(checklist?.items).toHaveLength(9);
    expect(new Set(checklist?.items.map((i) => i.id)).size).toBe(9);
    // Os quatro erros que são do tema (1, 2, 7 e 9) e os dois que ele divide com o A4 (4 e 8) têm ao menos um ponto.
    expect(new Set(checklist?.items.map((i) => i.class_mistake))).toEqual(
      new Set([1, 2, 4, 7, 8, 9]),
    );
  });

  it('arquivo ausente ou inválido não derruba nada: vira "tema não conferido", sem nenhuma lacuna', () => {
    expect(loadThemeChecklist(join(dir, 'nao-existe.yaml'))).toBeNull();
    const bad = join(dir, 'bad.yaml');
    writeFileSync(
      bad,
      'version: 1\ntheme: X\nchecked_at: null\nitems:\n  - id: a\n    status: maybe\n',
    );
    expect(loadThemeChecklist(bad)).toBeNull();
    expect(storefrontOf(null)).toMatchObject({ checked: false, items: [] });
  });

  it('get_theme_spec entrega o estado de cada ponto; só "missing" é lacuna', () => {
    const file = join(dir, 'ok.yaml');
    writeFileSync(
      file,
      [
        'version: 1',
        'theme: WAREHOUSE',
        'checked_at: 2026-11-16',
        'items:',
        '  - { id: sticky_add_to_cart_mobile, class_mistake: 7, what: "Sticky add-to-cart on mobile", status: missing }',
        '  - { id: browsers, class_mistake: 9, what: "Chrome and Safari", status: unknown }',
      ].join('\n'),
    );
    const storefront = storefrontOf(loadThemeChecklist(file));
    expect(storefront.checked).toBe(true);
    expect(storefront.items).toEqual([
      {
        id: 'sticky_add_to_cart_mobile',
        classMistake: 7,
        what: 'Sticky add-to-cart on mobile',
        status: 'missing',
      },
      { id: 'browsers', classMistake: 9, what: 'Chrome and Safari', status: 'unknown' },
    ]);
    expect(storefront.rule).toContain('missing');
  });
});

describe('a ficha e a skill ensinam o que o código confere (ADR-060)', () => {
  const skill = loadSkill('pdp-assembly');

  it('a skill cita os dois códigos novos e os limites que o validador usa', () => {
    for (const code of ['PROMISE_TOO_LONG', 'PARAGRAPH_TOO_LONG']) expect(skill).toContain(code);
    expect(skill).toContain('2 sentences and 35 words');
    expect(skill).toContain('more than 3 sentences');
    expect(skill).toContain('theme_gaps');
  });

  it('a saída da ficha tem o campo theme_gaps, e a ficha proíbe escrever no tema ao vivo (ADR-064)', () => {
    const agent = loadAgentFile('a4-page-builder.md').body;
    expect(agent).toContain('"theme_gaps"');
    expect(agent).toContain('Never write to the LIVE theme (INV-001)');
    expect(agent).toContain('knowledge/frameworks/pdp-structure.md');
  });

  it('o conserto que a skill manda para PARAGRAPH_TOO_LONG (dois <p> no mesmo componente) passa no validador', () => {
    const page = (guarantee: string) =>
      [
        '<div class="hf-promise"><h2>Folds flat</h2><p>A colander that collapses to 2 inches.</p></div>',
        '<div class="hf-benefits"><h3>Why you\'ll like it</h3><ul><li>a</li><li>b</li><li>c</li></ul></div>',
        '<div class="hf-specs"><h3>Specifications</h3><table style="width:100%;border-collapse:collapse;"><tbody><tr><th style="text-align:left;padding:6px 8px;">Size</th><td style="padding:6px 8px;">2 in</td></tr></tbody></table></div>',
        '<div class="hf-ship"><h3>Shipping and returns</h3><p>Shipping and delivery details are shown at checkout.</p><p>See our returns policy for details.</p></div>',
        '<div class="hf-faq"><h3>Questions</h3><details><summary>Q1?</summary><p>One. Two.</p><p>Three. Four.</p></details><details><summary>Q2?</summary><p>A.</p></details><details><summary>Q3?</summary><p>A.</p></details></div>',
        guarantee,
      ].join('');
    const dense = validateHtml(
      page('<div class="hf-guarantee"><h3>Our promise</h3><p>One. Two. Three. Four.</p></div>'),
    );
    expect(dense.errors.map((e) => e.code)).toEqual(['PARAGRAPH_TOO_LONG']);
    const split = validateHtml(
      page(
        '<div class="hf-guarantee"><h3>Our promise</h3><p>One. Two.</p><p>Three. Four.</p></div>',
      ),
    );
    expect(split.errors).toEqual([]);
  });
});
