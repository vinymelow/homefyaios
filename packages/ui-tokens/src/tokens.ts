/**
 * Tokens de design do Jarvis (IMPLEMENTATION.md §12.3, ADR-042). Esta é a ÚNICA fonte: `tokens.css` é gerado daqui
 * (`pnpm --filter @homefy/ui-tokens generate`) e um teste falha se os dois divergirem. Os valores são os do Painel Homefy
 * (docs/painel/src/style.css); outro teste confere que os dois lados não se afastam sem ninguém ver.
 *
 * Regra de uso: cada cor tem um significado único e nenhuma é decorativa.
 *  - `accent` é a cor de AÇÃO (botão principal, item selecionado, link, foco); `on-accent` é o texto sobre ela e `accent-hover` é a
 *    mesma cor com o ponteiro em cima (mudar a COR, e não a opacidade, mantém o contraste do texto do botão).
 *  - As cores de ESTADO (`idle`, `working`, `speaking`, `ok`, `attention`) servem a elementos gráficos (anel, ponto, borda) e
 *    também a TEXTO: todas têm 4.5:1 sobre as três superfícies nos dois temas, e sobre o fundo suave do próprio estado
 *    (`working-bg`, `ok-bg`, `attention-bg`, `accent-bg`, `demo-bg`).
 *  - `demo` é o roxo do "Simulado": a marca de tudo que não é dado real.
 * Estado nunca é só cor: vem com ícone e texto.
 */
export const COLOR_NAMES = [
  'bg',
  'surface',
  'surface-2',
  'border',
  'text',
  'text-dim',
  'accent',
  'accent-hover',
  'accent-bg',
  'accent-border',
  'on-accent',
  'idle',
  'working',
  'working-bg',
  'speaking',
  'ok',
  'ok-bg',
  'attention',
  'attention-bg',
  'demo',
  'demo-bg',
] as const;
export type ColorName = (typeof COLOR_NAMES)[number];
export type ColorTheme = Record<ColorName, string>;

export const light: ColorTheme = {
  bg: '#F5F6F8',
  surface: '#FFFFFF',
  'surface-2': '#F8FAFC',
  border: '#E5E7EC',
  text: '#111318',
  'text-dim': '#5D6676',
  accent: '#2563EB',
  'accent-hover': '#1D4ED8',
  'accent-bg': '#EDF3FF',
  'accent-border': '#BCD0FF',
  'on-accent': '#FFFFFF',
  idle: '#2563EB',
  working: '#96590F',
  'working-bg': '#FFF6E6',
  speaking: '#111318',
  ok: '#0D7550',
  'ok-bg': '#E9F8F1',
  attention: '#C43B45',
  'attention-bg': '#FFF0F1',
  demo: '#6D44C9',
  'demo-bg': '#F3EEFC',
};

export const dark: ColorTheme = {
  bg: '#0D1016',
  surface: '#151922',
  'surface-2': '#1A1F2A',
  border: '#262D3A',
  text: '#E9EDF4',
  'text-dim': '#A3ADBD',
  accent: '#6B9CFF',
  'accent-hover': '#8AB0FF',
  'accent-bg': '#17233D',
  'accent-border': '#2C4A86',
  'on-accent': '#0B1020',
  idle: '#6B9CFF',
  working: '#F2B95F',
  'working-bg': '#33260F',
  speaking: '#E9EDF4',
  ok: '#46D6A0',
  'ok-bg': '#0F2B22',
  attention: '#FF8089',
  'attention-bg': '#341B20',
  demo: '#B79BFF',
  'demo-bg': '#251C3F',
};

/** A sombra suave dos cartões: no escuro ela é mais densa, porque a superfície já é escura. */
export const SHADOW = {
  light: '0 10px 30px rgba(20, 28, 45, 0.045)',
  dark: '0 10px 30px rgba(0, 0, 0, 0.35)',
} as const;

/** Escala tipográfica em px (12 · 14 · 16 · 20 · 28 · 40). */
export const FONT_SIZES = [12, 14, 16, 20, 28, 40] as const;
/** Raios em px: selos 7, controles 10, cartões 16 (os do Painel). */
export const RADIUS = { chip: 7, control: 10, card: 16 } as const;
/** Movimento em ms: interface 150, anel 600. Com `prefers-reduced-motion` o anel só muda de cor. */
export const MOTION = { ui: 150, ring: 600 } as const;
/** Espaçamento: múltiplos de 4 px. */
export const SPACE_UNIT = 4;

/**
 * Inter (variável, empacotada com o app: nenhuma requisição a terceiros) na interface; Geist Mono só para códigos (`#214`,
 * `D-12`, chaves técnicas). Os números ficam em Inter com algarismos tabulares (`.num`), como no Painel.
 */
export const FONT_STACK = {
  sans: "'Inter Variable', ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif",
  mono: 'var(--font-geist-mono), ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
} as const;

/** Os estados do HUD (IMPLEMENTATION.md §12.2) e a cor de cada um. */
export const HUD_STATES = ['idle', 'working', 'listening', 'speaking', 'alert'] as const;
export type HudState = (typeof HUD_STATES)[number];
export const HUD_STATE_COLOR: Record<HudState, ColorName> = {
  idle: 'idle',
  working: 'working',
  listening: 'idle',
  speaking: 'speaking',
  alert: 'attention',
};

/** Contraste WCAG 2.x entre duas cores `#RRGGBB`. */
export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

function luminance(hex: string): number {
  const channel = (offset: number): number => {
    const c = parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}

const declarations = (theme: ColorTheme, shadow: string, indent: string): string =>
  [
    ...COLOR_NAMES.map((name) => `${indent}--${name}: ${theme[name]};`),
    `${indent}--shadow: ${shadow};`,
  ].join('\n');

/**
 * O conteúdo de `tokens.css`: o tema claro na base; o escuro por `prefers-color-scheme: dark` (a menos que `data-theme="light"`
 * force o claro) ou por `data-theme="dark"`. Sem preferência declarada vale o claro, como no Painel.
 */
export function tokensCss(): string {
  return (
    [
      '/* GERADO por `pnpm --filter @homefy/ui-tokens generate` a partir de src/tokens.ts. Não edite à mão. */',
      [
        ':root {',
        '  color-scheme: light;',
        `  --font-sans: ${FONT_STACK.sans};`,
        `  --font-mono: ${FONT_STACK.mono};`,
        `  --radius-chip: ${RADIUS.chip}px;`,
        `  --radius-control: ${RADIUS.control}px;`,
        `  --radius-card: ${RADIUS.card}px;`,
        `  --motion-ui: ${MOTION.ui}ms;`,
        `  --motion-ring: ${MOTION.ring}ms;`,
        declarations(light, SHADOW.light, '  '),
        '}',
      ].join('\n'),
      [
        '@media (prefers-color-scheme: dark) {',
        '  :root:not([data-theme="light"]) {',
        '    color-scheme: dark;',
        declarations(dark, SHADOW.dark, '    '),
        '  }',
        '}',
      ].join('\n'),
      [
        ':root[data-theme="dark"] {',
        '  color-scheme: dark;',
        declarations(dark, SHADOW.dark, '  '),
        '}',
      ].join('\n'),
      '@media (prefers-reduced-motion: reduce) {\n  :root {\n    --motion-ui: 0ms;\n    --motion-ring: 0ms;\n  }\n}',
    ].join('\n\n') + '\n'
  );
}
