/**
 * Tokens de design do Jarvis (IMPLEMENTATION.md §12.3). Esta é a ÚNICA fonte: `tokens.css` é gerado daqui
 * (`pnpm --filter @homefy/ui-tokens generate`) e um teste falha se os dois divergirem.
 *
 * Regra de uso: cada cor tem um significado único e nenhuma é decorativa. As cores de ESTADO (`idle`, `working`,
 * `ok`, `attention`, `speaking`) são para elementos gráficos (anel, ponto, borda), que pedem contraste 3:1.
 * O TEXTO é sempre `--text` ou `--text-dim` (4.5:1 nos dois temas). Estado nunca é só cor: vem com ícone e texto.
 */
export const COLOR_NAMES = [
  'bg',
  'surface',
  'surface-2',
  'border',
  'text',
  'text-dim',
  'idle',
  'working',
  'speaking',
  'ok',
  'attention',
] as const;
export type ColorName = (typeof COLOR_NAMES)[number];
export type ColorTheme = Record<ColorName, string>;

export const dark: ColorTheme = {
  bg: '#05080D',
  surface: '#0B121B',
  'surface-2': '#111B27',
  border: '#1C2A3A',
  text: '#E6F1FA',
  'text-dim': '#8DA2B5',
  idle: '#3CCBF4',
  working: '#F5B544',
  speaking: '#FFFFFF',
  ok: '#3DDC97',
  attention: '#FF4D5E',
};

export const light: ColorTheme = {
  bg: '#F6F8FA',
  surface: '#FFFFFF',
  'surface-2': '#EEF2F6',
  border: '#D5DDE5',
  text: '#0B1620',
  'text-dim': '#4E6273',
  idle: '#0A86B0',
  working: '#B07400',
  speaking: '#0B1620',
  ok: '#13834F',
  attention: '#C8102E',
};

/** Escala tipográfica em px (12 · 14 · 16 · 20 · 28 · 40). */
export const FONT_SIZES = [12, 14, 16, 20, 28, 40] as const;
export const RADIUS = { control: 8, card: 12 } as const;
/** Movimento em ms: interface 150, anel 600. Com `prefers-reduced-motion` o anel só muda de cor. */
export const MOTION = { ui: 150, ring: 600 } as const;
/** Espaçamento: múltiplos de 4 px. */
export const SPACE_UNIT = 4;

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

const block = (selector: string, theme: ColorTheme): string =>
  `${selector} {\n${COLOR_NAMES.map((name) => `  --${name}: ${theme[name]};`).join('\n')}\n}`;

/** O conteúdo de `tokens.css`: tema escuro por padrão, claro por `prefers-color-scheme` ou `data-theme`. */
export function tokensCss(): string {
  return (
    [
      '/* GERADO por `pnpm --filter @homefy/ui-tokens generate` a partir de src/tokens.ts. Não edite à mão. */',
      ':root {\n  color-scheme: dark;\n  --font-sans: var(--font-geist-sans), ui-sans-serif, system-ui, sans-serif;\n  --font-mono: var(--font-geist-mono), ui-monospace, SFMono-Regular, monospace;\n' +
        `  --radius-control: ${RADIUS.control}px;\n  --radius-card: ${RADIUS.card}px;\n` +
        `  --motion-ui: ${MOTION.ui}ms;\n  --motion-ring: ${MOTION.ring}ms;\n}`,
      block(':root,\n:root[data-theme="dark"]', dark),
      `@media (prefers-color-scheme: light) {\n${block('  :root:not([data-theme="dark"])', light)
        .split('\n')
        .map((l, i) => (i === 0 ? l : `  ${l}`))
        .join('\n')}\n}`,
      block(':root[data-theme="light"]', light) +
        '\n:root[data-theme="light"] {\n  color-scheme: light;\n}',
      '@media (prefers-reduced-motion: reduce) {\n  :root {\n    --motion-ui: 0ms;\n    --motion-ring: 0ms;\n  }\n}',
    ].join('\n\n') + '\n'
  );
}
