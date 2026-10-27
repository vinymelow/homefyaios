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
  bg: '#E8E3DA',
  surface: '#F6F3EE',
  'surface-2': '#EFEBE4',
  border: '#D3CCBF',
  text: '#1C1C1E',
  'text-dim': '#5A564F',
  accent: '#1C1C1E',
  'accent-hover': '#000000',
  'accent-bg': '#F6D45A',
  'accent-border': '#E2BC2E',
  'on-accent': '#FFFFFF',
  idle: '#1C1C1E',
  working: '#994700',
  'working-bg': '#F8E6D2',
  speaking: '#1C1C1E',
  ok: '#1D6A33',
  'ok-bg': '#DDEFE2',
  attention: '#B0101D',
  'attention-bg': '#F8DEDF',
  demo: '#783C9E',
  'demo-bg': '#EBDDF3',
};

export const dark: ColorTheme = {
  bg: '#15130F',
  surface: '#25221D',
  'surface-2': '#2E2A24',
  border: '#433D34',
  text: '#F5F2EC',
  'text-dim': '#B3ADA3',
  accent: '#F5F2EC',
  'accent-hover': '#FFFFFF',
  'accent-bg': '#4A3D0C',
  'accent-border': '#8A7220',
  'on-accent': '#15130F',
  idle: '#F5F2EC',
  working: '#FFA94D',
  'working-bg': '#3A2710',
  speaking: '#F5F2EC',
  ok: '#5BD68A',
  'ok-bg': '#14301F',
  attention: '#FF7A7A',
  'attention-bg': '#3D1A1A',
  demo: '#D29BFF',
  'demo-bg': '#33203F',
};

/** A sombra suave dos cartões: no escuro ela é mais densa, porque a superfície já é escura. */
export const SHADOW = {
  light: '0 8px 32px rgba(60, 45, 20, 0.1)',
  dark: '0 8px 32px rgba(0, 0, 0, 0.45)',
} as const;

/**
 * O "vidro" das barras (ADR-048): a barra de cima, a lateral e a de abas ficam translúcidas sobre o conteúdo, com desfoque, como no iOS e
 * no macOS. É fundo de barra, nunca de texto: o texto continua sobre a cor sólida que aparece através dele (o contraste é o da superfície).
 */
export const BAR = {
  light: 'rgba(255, 255, 255, 0.46)',
  dark: 'rgba(30, 27, 22, 0.58)',
} as const;

/**
 * O vidro dos cartões (emenda de 27/10 à ADR-048, "glassy dashboard"): o cartão é translúcido sobre o fundo de luz quente (`BACKDROP`), com
 * desfoque e uma borda clara. As cores sólidas de cima (`surface`, `surface-2`, `border`) são a cor EFETIVA do vidro sobre esse fundo: é contra
 * elas que o contraste do texto é conferido (o vidro claro sobre o fundo claro dá praticamente a mesma cor).
 */
export const GLASS = {
  light: {
    fill: 'rgba(255, 255, 255, 0.56)',
    fill2: 'rgba(255, 255, 255, 0.4)',
    line: 'rgba(255, 255, 255, 0.75)',
  },
  dark: {
    fill: 'rgba(48, 43, 36, 0.55)',
    fill2: 'rgba(255, 255, 255, 0.06)',
    line: 'rgba(255, 255, 255, 0.12)',
  },
} as const;

/** O fundo da página: manchas de luz quente, desfocadas, como uma sala ao fundo. Gerado em CSS: nenhuma imagem baixada. */
export const BACKDROP = {
  light:
    'radial-gradient(1100px 760px at 10% 6%, #F6E7CC 0%, transparent 62%), radial-gradient(900px 700px at 92% 14%, #D8C7AC 0%, transparent 58%), radial-gradient(1000px 900px at 72% 100%, #C7B497 0%, transparent 62%), radial-gradient(760px 620px at 18% 92%, #EDE1CC 0%, transparent 60%), #E8E3DA',
  dark: 'radial-gradient(1100px 760px at 10% 6%, #3A2E1C 0%, transparent 62%), radial-gradient(900px 700px at 92% 14%, #2A2219 0%, transparent 58%), radial-gradient(1000px 900px at 72% 100%, #33281A 0%, transparent 62%), #15130F',
} as const;

/** Escala tipográfica em px (12 · 14 · 16 · 20 · 28 · 40). */
export const FONT_SIZES = [12, 14, 16, 20, 28, 40] as const;
/** Raios em px (ADR-048, emenda de 27/10): selos e botões em cápsula, campos 14, cartões de vidro 24. */
export const RADIUS = { chip: 999, control: 14, card: 24 } as const;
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

type Mode = 'light' | 'dark';
const declarations = (theme: ColorTheme, mode: Mode, indent: string): string =>
  [
    ...COLOR_NAMES.map((name) => `${indent}--${name}: ${theme[name]};`),
    `${indent}--shadow: ${SHADOW[mode]};`,
    `${indent}--bar: ${BAR[mode]};`,
    `${indent}--glass: ${GLASS[mode].fill};`,
    `${indent}--glass-2: ${GLASS[mode].fill2};`,
    `${indent}--glass-line: ${GLASS[mode].line};`,
    `${indent}--backdrop: ${BACKDROP[mode]};`,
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
        declarations(light, 'light', '  '),
        '}',
      ].join('\n'),
      [
        '@media (prefers-color-scheme: dark) {',
        '  :root:not([data-theme="light"]) {',
        '    color-scheme: dark;',
        declarations(dark, 'dark', '    '),
        '  }',
        '}',
      ].join('\n'),
      [
        ':root[data-theme="dark"] {',
        '  color-scheme: dark;',
        declarations(dark, 'dark', '  '),
        '}',
      ].join('\n'),
      '@media (prefers-reduced-motion: reduce) {\n  :root {\n    --motion-ui: 0ms;\n    --motion-ring: 0ms;\n  }\n}',
    ].join('\n\n') + '\n'
  );
}
