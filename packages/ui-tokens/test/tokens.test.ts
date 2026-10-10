/**
 * Tokens de design (IMPLEMENTATION.md §12.3 e §12.5): contraste WCAG 2.2 AA nos dois temas, e `tokens.css`
 * sempre igual ao que o TypeScript declara.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  COLOR_NAMES,
  contrastRatio,
  dark,
  FONT_SIZES,
  HUD_STATE_COLOR,
  HUD_STATES,
  light,
  MOTION,
  RADIUS,
  tokensCss,
  type ColorTheme,
} from '../src/tokens';

const SURFACES = ['bg', 'surface', 'surface-2'] as const;
const TEXT = ['text', 'text-dim'] as const;
const STATE = ['idle', 'working', 'ok', 'attention'] as const;

describe.each([
  ['escuro', dark],
  ['claro', light],
] as [string, ColorTheme][])('tema %s', (_name, theme) => {
  it('é uma cor #RRGGBB em todos os tokens', () => {
    for (const name of COLOR_NAMES) expect(theme[name]).toMatch(/^#[0-9A-F]{6}$/);
  });

  it.each(TEXT.flatMap((fg) => SURFACES.map((bg) => [fg, bg] as const)))(
    'texto %s sobre %s: contraste de 4.5:1 ou mais (AA)',
    (fg, bg) => {
      expect(contrastRatio(theme[fg], theme[bg])).toBeGreaterThanOrEqual(4.5);
    },
  );

  it.each(STATE.flatMap((fg) => SURFACES.map((bg) => [fg, bg] as const)))(
    'cor de estado %s sobre %s (anel, ponto, borda): 3:1 ou mais (AA para elementos gráficos)',
    (fg, bg) => {
      expect(contrastRatio(theme[fg], theme[bg])).toBeGreaterThanOrEqual(3);
    },
  );

  it('o anel falando (speaking) é o mais contrastante de todos os estados', () => {
    for (const bg of SURFACES) {
      for (const state of STATE) {
        expect(contrastRatio(theme.speaking, theme[bg])).toBeGreaterThanOrEqual(
          contrastRatio(theme[state], theme[bg]),
        );
      }
    }
  });

  it('o texto secundário é mais discreto que o principal, sem deixar de ser legível', () => {
    expect(contrastRatio(theme['text-dim'], theme.bg)).toBeLessThan(
      contrastRatio(theme.text, theme.bg),
    );
  });

  it('as divisórias existem sem competir com o texto', () => {
    expect(contrastRatio(theme.border, theme.bg)).toBeLessThan(
      contrastRatio(theme['text-dim'], theme.bg),
    );
    expect(theme.border).not.toBe(theme.bg);
  });
});

describe('escala e movimento', () => {
  it('a escala tipográfica e o espaçamento seguem a Especificação', () => {
    expect(FONT_SIZES).toEqual([12, 14, 16, 20, 28, 40]);
    expect(RADIUS).toEqual({ control: 8, card: 12 });
    expect(MOTION).toEqual({ ui: 150, ring: 600 });
  });

  it('todo estado do HUD tem uma cor existente', () => {
    for (const state of HUD_STATES) expect(COLOR_NAMES).toContain(HUD_STATE_COLOR[state]);
    expect(HUD_STATE_COLOR.alert).toBe('attention');
  });
});

describe('tokens.css', () => {
  it('é exatamente o que o TypeScript gera (rode `pnpm --filter @homefy/ui-tokens generate`)', () => {
    const onDisk = readFileSync(join(import.meta.dirname, '..', 'tokens.css'), 'utf8');
    expect(onDisk).toBe(tokensCss());
  });

  it('declara os dois temas, o padrão escuro e a redução de movimento', () => {
    const css = tokensCss();
    expect(css).toContain(':root[data-theme="light"]');
    expect(css).toContain('prefers-color-scheme: light');
    expect(css).toContain('prefers-reduced-motion: reduce');
    for (const name of COLOR_NAMES) {
      expect(css).toContain(`--${name}: ${dark[name]};`);
      expect(css).toContain(`--${name}: ${light[name]};`);
    }
  });
});

describe('contrastRatio', () => {
  it('preto sobre branco é 21:1 e a razão é simétrica', () => {
    expect(contrastRatio('#000000', '#FFFFFF')).toBeCloseTo(21, 5);
    expect(contrastRatio('#FFFFFF', '#000000')).toBeCloseTo(21, 5);
    expect(contrastRatio('#777777', '#777777')).toBe(1);
  });
});
