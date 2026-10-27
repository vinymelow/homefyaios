/**
 * Tokens de design (IMPLEMENTATION.md §12.3 e §12.5, ADR-042): contraste WCAG 2.2 AA nos dois temas, `tokens.css` sempre
 * igual ao que o TypeScript declara, e a paleta igual à do Painel Homefy.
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
  SHADOW,
  BAR,
  GLASS,
  tokensCss,
  type ColorTheme,
} from '../src/tokens';

const SURFACES = ['bg', 'surface', 'surface-2'] as const;
const TEXT = ['text', 'text-dim'] as const;
/** Cores de estado e de ação: servem a elementos gráficos E a texto (4.5:1 sobre as três superfícies). */
const STATE = ['idle', 'working', 'ok', 'attention', 'accent', 'demo'] as const;
/** O texto colorido de um estado sobre o fundo suave do próprio estado (os selos). */
const SOFT = [
  ['accent', 'accent-bg'],
  ['ok', 'ok-bg'],
  ['attention', 'attention-bg'],
  ['working', 'working-bg'],
  ['demo', 'demo-bg'],
] as const;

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
    'cor de estado %s sobre %s: 4.5:1 ou mais (serve ao anel, ao ponto e ao texto)',
    (fg, bg) => {
      expect(contrastRatio(theme[fg], theme[bg])).toBeGreaterThanOrEqual(4.5);
    },
  );

  it.each(SOFT)('texto %s sobre o fundo suave %s (os selos): 4.5:1 ou mais', (fg, bg) => {
    expect(contrastRatio(theme[fg], theme[bg])).toBeGreaterThanOrEqual(4.5);
  });

  it.each(TEXT.flatMap((fg) => SOFT.map(([, bg]) => [fg, bg] as const)))(
    'texto comum %s sobre o fundo suave %s (o item em destaque): 4.5:1 ou mais',
    (fg, bg) => {
      expect(contrastRatio(theme[fg], theme[bg])).toBeGreaterThanOrEqual(4.5);
    },
  );

  it('o texto do botão principal (on-accent) e o texto comum sobre o fundo do item selecionado passam de 4.5:1', () => {
    expect(contrastRatio(theme['on-accent'], theme.accent)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(theme['on-accent'], theme['accent-hover'])).toBeGreaterThanOrEqual(4.5);
    for (const fg of TEXT) {
      expect(contrastRatio(theme[fg], theme['accent-bg'])).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('o anel falando (speaking) é o mais contrastante de todos os estados e da cor de ação', () => {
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
    expect(RADIUS).toEqual({ chip: 999, control: 14, card: 24 });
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

  it('declara o claro na base, o escuro pelo sistema e por data-theme, e a redução de movimento', () => {
    const css = tokensCss();
    expect(css).toContain('prefers-color-scheme: dark');
    expect(css).toContain(':root:not([data-theme="light"])');
    expect(css).toContain(':root[data-theme="dark"]');
    expect(css).toContain('prefers-reduced-motion: reduce');
    for (const name of COLOR_NAMES) {
      expect(css).toContain(`--${name}: ${dark[name]};`);
      expect(css).toContain(`--${name}: ${light[name]};`);
    }
  });

  it('todo token nasce na base (`:root`): nenhuma cor só existe dentro de um bloco de tema', () => {
    const base = /^:root \{([^}]*)\}/m.exec(tokensCss())?.[1] ?? '';
    expect(base).toContain('color-scheme: light;');
    for (const name of COLOR_NAMES) expect(base).toContain(`--${name}: ${light[name]};`);
    expect(base).toContain(`--shadow: ${SHADOW.light};`);
  });

  it('os dois blocos escuros redefinem exatamente as mesmas variáveis e declaram color-scheme: dark', () => {
    const css = tokensCss();
    const media =
      /@media \(prefers-color-scheme: dark\) \{\s*:root:not\(\[data-theme="light"\]\) \{([^}]*)\}/.exec(
        css,
      )?.[1] ?? '';
    const forced = /:root\[data-theme="dark"\] \{([^}]*)\}/.exec(css)?.[1] ?? '';
    const vars = (block: string): string[] =>
      [...block.matchAll(/--([a-z0-9-]+):/g)].map((m) => m[1] ?? '');
    expect(media).toContain('color-scheme: dark;');
    expect(forced).toContain('color-scheme: dark;');
    expect(vars(media)).toEqual(vars(forced));
    expect(vars(media)).toEqual([
      ...COLOR_NAMES,
      'shadow',
      'bar',
      'glass',
      'glass-2',
      'glass-line',
      'backdrop',
    ]);
  });
});

/**
 * ADR-042, decisão 7 (mantida pela ADR-048, que trocou a paleta pela da Apple): o Jarvis e o Painel Homefy usam a mesma paleta. O Painel é um arquivo único, publicado fora do monorepo,
 * então a paridade vem deste teste e não de código compartilhado. Quem muda uma cor num lado é obrigado a mudar o outro.
 * Este teste sai junto com o Painel.
 */
describe('paridade com o Painel Homefy (docs/painel/src/style.css)', () => {
  const css = readFileSync(
    join(import.meta.dirname, '..', '..', '..', 'docs', 'painel', 'src', 'style.css'),
    'utf8',
  );
  const variables = (block: string): Record<string, string> =>
    Object.fromEntries(
      [...block.matchAll(/--([a-z0-9-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2]?.trim()]),
    );
  const painelLight = variables(/^:root \{([^}]*)\}/m.exec(css)?.[1] ?? '');
  const painelDark = variables(/:root\[data-theme='dark'\] \{([^}]*)\}/.exec(css)?.[1] ?? '');

  /** O nome de cada token do Jarvis no Painel. */
  const PAINEL: Record<(typeof COLOR_NAMES)[number], string> = {
    bg: 'bg',
    surface: 'surface',
    'surface-2': 'surface-2',
    border: 'line',
    text: 'ink',
    'text-dim': 'muted',
    accent: 'blue',
    'accent-hover': 'blue-hover',
    'accent-bg': 'blue-2',
    'accent-border': 'blue-3',
    'on-accent': 'on-blue',
    idle: 'blue',
    working: 'amber',
    'working-bg': 'amber-bg',
    speaking: 'ink',
    ok: 'green',
    'ok-bg': 'green-bg',
    attention: 'red',
    'attention-bg': 'red-bg',
    demo: 'demo',
    'demo-bg': 'demo-bg',
  };

  it.each([
    ['claro', light, painelLight],
    ['escuro', dark, painelDark],
  ] as const)('as cores do tema %s são as do Painel', (_name, theme, painel) => {
    for (const name of COLOR_NAMES) {
      expect(painel[PAINEL[name]]?.toUpperCase(), `--${name} (no Painel: --${PAINEL[name]})`).toBe(
        theme[name],
      );
    }
  });

  it('a sombra e o raio dos cartões são os do Painel', () => {
    expect(painelLight['shadow']).toBe(SHADOW.light);
    expect(painelDark['shadow']).toBe(SHADOW.dark);
    expect(painelLight['radius']).toBe(`${RADIUS.card}px`);
    expect(painelLight['bar']).toBe(BAR.light);
    expect(painelDark['bar']).toBe(BAR.dark);
    expect(painelLight['glass']).toBe(GLASS.light.fill);
    expect(painelDark['glass']).toBe(GLASS.dark.fill);
  });
});

describe('contrastRatio', () => {
  it('preto sobre branco é 21:1 e a razão é simétrica', () => {
    expect(contrastRatio('#000000', '#FFFFFF')).toBeCloseTo(21, 5);
    expect(contrastRatio('#FFFFFF', '#000000')).toBeCloseTo(21, 5);
    expect(contrastRatio('#777777', '#777777')).toBe(1);
  });
});
