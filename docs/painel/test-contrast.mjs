// Contraste do Painel Homefy nos dois temas (WCAG 2.2 AA, 4,5:1 para texto) e os blocos escuros iguais entre si.
// Rodar: node --test docs/painel/test-contrast.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const css = readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'src/style.css'), 'utf8');

function tokens(block) {
  const out = {};
  for (const m of block.matchAll(/--([a-z0-9-]+):\s*([^;]+);/g)) out[m[1]] = m[2].trim();
  return out;
}
function between(startMarker, from = 0) {
  const i = css.indexOf(startMarker, from);
  assert.ok(i >= 0, startMarker);
  const open = css.indexOf('{', i);
  let depth = 0;
  for (let j = open; j < css.length; j++) {
    if (css[j] === '{') depth++;
    if (css[j] === '}' && --depth === 0) return css.slice(open + 1, j);
  }
  throw new Error('bloco aberto: ' + startMarker);
}
const light = tokens(between(':root {'));
const darkMedia = tokens(between(":root:not([data-theme='light']) {"));
const darkAttr = tokens(between(":root[data-theme='dark'] {"));

function lum(hex) {
  const n = hex.replace('#', '');
  const v = [0, 2, 4].map((i) => parseInt(n.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2];
}
const ratio = (a, b) => {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};

// [texto, fundo]: tudo o que o CSS pinta como texto sobre um fundo do próprio tema.
const PAIRS = [
  ['ink', 'bg'], ['ink', 'surface'], ['ink', 'surface-2'], ['ink', 'blue-2'], ['ink', 'green-bg'], ['ink', 'red-bg'], ['ink', 'amber-bg'], ['ink', 'demo-bg'],
  ['muted', 'bg'], ['muted', 'surface'], ['muted', 'surface-2'], ['muted', 'blue-2'], ['muted', 'green-bg'], ['muted', 'red-bg'], ['muted', 'amber-bg'],
  ['blue', 'surface'], ['blue', 'bg'], ['blue', 'blue-2'], ['blue', 'surface-2'],
  ['on-blue', 'blue'],
  ['green', 'green-bg'], ['green', 'surface'], ['green', 'bg'],
  ['red', 'red-bg'], ['red', 'surface'], ['red', 'bg'],
  ['amber', 'amber-bg'], ['amber', 'surface'], ['amber', 'bg'],
  ['demo', 'demo-bg'], ['demo', 'surface'],
  ['toast-ink', 'toast-bg'],
];

for (const [name, t] of [['claro', light], ['escuro', { ...light, ...darkAttr }]]) {
  test('contraste AA no tema ' + name, () => {
    const bad = [];
    for (const [fg, bg] of PAIRS) {
      assert.ok(t[fg] && t[bg], 'token ausente: ' + fg + ' ou ' + bg);
      const r = ratio(t[fg], t[bg]);
      if (r < 4.5) bad.push(fg + ' sobre ' + bg + ' = ' + r.toFixed(2));
    }
    assert.deepEqual(bad, []);
  });
}

test('o bloco escuro do prefers-color-scheme e o do data-theme têm os mesmos valores, e todo token claro tem par escuro', () => {
  assert.deepEqual(darkMedia, darkAttr);
  const semPar = Object.keys(light).filter((k) => !k.startsWith('font-') && !k.startsWith('radius') && !(k in darkAttr) && !['demo-bg-x'].includes(k));
  // Só o que não muda de tema pode ficar sem par: nada além do raio e das fontes.
  assert.deepEqual(semPar, []);
});
