/**
 * G-205: o que a skill `pdp-assembly` manda o Construtor de Página (A4) escrever passa no MESMO validador que o runtime e o Auditor
 * usam. A skill ensina onde vão os campos do `CopyDoc` que não têm componente próprio (casos de uso e objeções); se o validador
 * deixar de aceitar essa marcação, este teste avisa antes de o agente gastar uma rodada.
 */
import { validateHtml } from '@homefy/html';
import { describe, expect, it } from 'vitest';
import { loadSkill } from '../../src/agents/definitions';

/** Os blocos ```html da skill, com os marcadores `{…}` trocados por texto e sem os comentários. */
function skillPage(): string {
  const skill = loadSkill('pdp-assembly');
  const block = /```html\n([\s\S]*?)```/.exec(skill)?.[1] ?? '';
  return block
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/https:\/\/cdn\.shopify\.com\/\.\.\./g, 'https://cdn.shopify.com/s/files/1/a.jpg')
    .replace(/\{[^}]*\}/g, 'text')
    .replace(/>\s+</g, '><')
    .trim();
}

const repeat = (html: string, pattern: RegExp, times: number): string =>
  html.replace(pattern, (m) => m.repeat(times));

describe('skill pdp-assembly (G-205)', () => {
  it('a marcação da skill, com 3 benefícios e 3 perguntas, passa no validate_html', () => {
    let html = skillPage();
    html = repeat(html, /<li><strong>text<\/strong> — text<\/li>/, 3);
    html = repeat(html, /<details>[\s\S]*?<\/details>/, 3);
    const report = validateHtml(html, { awareness: 'problem_aware' });
    expect(report.errors).toEqual([]);
    expect(report.passed).toBe(true);
    // Os casos de uso entram como um parágrafo dentro de `benefits`: não contam como benefício nem saem da seção.
    expect(html).toContain('<p>Works well for:');
    expect(report.sections).toEqual([
      'promise',
      'visual_proof',
      'benefits',
      'how_it_works',
      'specs',
      'shipping_returns',
      'faq',
      'guarantee',
    ]);
  });

  it('a skill cita os códigos de erro que o validador de fato devolve', () => {
    const skill = loadSkill('pdp-assembly');
    const broken = validateHtml('<h1>x</h1><div class="hf-promise"><p>y</p></div>');
    for (const error of broken.errors) expect(skill).toContain(error.code);
  });
});
