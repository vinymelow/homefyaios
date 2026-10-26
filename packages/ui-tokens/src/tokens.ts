/**
 * Tokens de design do Jarvis (IMPLEMENTATION.md §12.3, ADR-042). Esta é a ÚNICA fonte: `tokens.css` é gerado daqui
 * (`pnpm --filter @homefy/ui-tokens generate`) e um teste falha se os dois divergirem. Os valores são a paleta do sistema da Apple em versão AA (ADR-048), os mesmos do Painel Homefy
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
  bg: '#F2F2F7',
  surface: '#FFFFFF',
  'surface-2': '#F7F7FA',
  border: '#D8D8DD',
  text: '#1D1D1F',
  'text-dim': '#68686D',
  accent: '#0066CC',
  'accent-hover': '#0055B0',
  'accent-bg': '#E8F1FC',
  'accent-border': '#B9D6F5',
  'on-accent': '#FFFFFF',
  idle: '#0066CC',
  working: '#B34700',
  'working-bg': '#FFF3E6',
  speaking: '#1D1D1F',
  ok: '#1A7F37',
  'ok-bg': '#E9F7EE',
  attention: '#D70015',
  'attention-bg': '#FFEDEF',
  demo: '#8944AB',
  'demo-bg': '#F6EEFB',
};

export const dark: ColorTheme = {
  bg: '#000000',
  surface: '#1C1C1E',
  'surface-2': '#2C2C2E',
  border: '#3A3A3C',
  text: '#F5F5F7',
  'text-dim': '#A1A1A6',
  accent: '#4DA3FF',
  'accent-hover': '#73B6FF',
  'accent-bg': '#0B2440',
  'accent-border': '#1F4E85',
  'on-accent': '#001933',
  idle: '#4DA3FF',
  working: '#FF9F0A',
  'working-bg': '#3A2A0C',
  speaking: '#F5F5F7',
  ok: '#30D158',
  'ok-bg': '#0D2E18',
  attention: '#FF6961',
  'attention-bg': '#3B1517',
  demo: '#DA8FFF',
  'demo-bg': '#2F1B3D',
};

/** A sombra suave dos cartões: no escuro ela é mais densa, porque a superfície já é escura. */
export const SHADOW = {
  light: '0 1px 2px rgba(0, 0, 0, 0.04), 0 6px 20px rgba(0, 0, 0, 0.04)',
  dark: '0 0 0 1px rgba(255, 255, 255, 0.04)',
} as const;

/**
 * O "vidro" das barras (ADR-048): a barra de cima, a lateral e a de abas ficam translúcidas sobre o conteúdo, com desfoque, como no iOS e
 * no macOS. É fundo de barra, nunca de texto: o texto continua sobre a cor sólida que aparece através dele (o contraste é o da superfície).
 */
export const BAR = {
  light: 'rgba(249, 249, 251, 0.82)',
  dark: 'rgba(28, 28, 30, 0.78)',
} as const;

/** Escala tipográfica em px (12 · 14 · 16 · 20 · 28 · 40). */
export const FONT_SIZES = [12, 14, 16, 20, 28, 40] as const;
/** Raios em px (ADR-048): selos em cápsula, controles 10, cartões 14 (os do iOS e do macOS). */
export const RADIUS = { chip: 999, control: 10, card: 14 } as const;
/** Movimento em ms: interface 150, anel 600. Com `prefers-reduced-motion` o anel só muda de cor. */
export const MOTION = { ui: 150, ring: 600 } as const;
/** Espaçamento: múltiplos de 4 px. */
export const SPACE_UNIT = 4;

/**
 * A fonte do sistema da Apple (SF Pro) primeiro, como pede a ADR-048: no iPhone, no iPad e no Mac ela é a do aparelho (nenhum download e
 * nenhuma licença a embarcar). Nos outros aparelhos vale a Inter (variável, empacotada com o app). Códigos (`#214`, `D-12`) em SF Mono,
 * com a Geist Mono como reserva. Números com algarismos tabulares (`.num`).
 */
export const FONT_STACK = {
  sans: "-apple-system, BlinkMacSystemFont, 'SF Pro Text', 'SF Pro Display', 'Inter Variable', system-ui, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif",
  mono: "ui-monospace, 'SF Mono', SFMono-Regular, var(--font-geist-mono), Menlo, Consolas, monospace",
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

const declarations = (theme: ColorTheme, shadow: string, bar: string, indent: string): string =>
  [
    ...COLOR_NAMES.map((name) => `${indent}--${name}: ${theme[name]};`),
    `${indent}--shadow: ${shadow};`,
    `${indent}--bar: ${bar};`,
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
        declarations(light, SHADOW.light, BAR.light, '  '),
        '}',
      ].join('\n'),
      [
        '@media (prefers-color-scheme: dark) {',
        '  :root:not([data-theme="light"]) {',
        '    color-scheme: dark;',
        declarations(dark, SHADOW.dark, BAR.dark, '    '),
        '  }',
        '}',
      ].join('\n'),
      [
        ':root[data-theme="dark"] {',
        '  color-scheme: dark;',
        declarations(dark, SHADOW.dark, BAR.dark, '  '),
        '}',
      ].join('\n'),
      '@media (prefers-reduced-motion: reduce) {\n  :root {\n    --motion-ui: 0ms;\n    --motion-ring: 0ms;\n  }\n}',
    ].join('\n\n') + '\n'
  );
}
