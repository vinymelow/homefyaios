/**
 * O modo da casca do Jarvis (M12; ADR-054 ponto 1): `voice` (padrão) é a app de duas abas, Jarvis e System Control, com as telas de operação
 * no menu Ajustes; `classic` é a barra antiga (Núcleo, Decisões, Pipeline…), a reserva durante o M12. Vem do servidor (`JARVIS_LAYOUT`) ou do
 * cookie `jarvis.layout` deste navegador (preferência de tela, nunca dado do negócio): o e2e e o dono a trocam sem reiniciar o Jarvis.
 */
export const LAYOUT_MODES = ['voice', 'classic'] as const;
export type LayoutMode = (typeof LAYOUT_MODES)[number];
export const DEFAULT_LAYOUT: LayoutMode = 'voice';
export const LAYOUT_COOKIE = 'jarvis.layout';

export const isLayoutMode = (value: string | undefined | null): value is LayoutMode =>
  value === 'voice' || value === 'classic';

/** O cookie vence o ambiente (é a escolha deste navegador); o que não é um modo conhecido cai no padrão. */
export function resolveLayout(cookie: string | undefined, env: string | undefined): LayoutMode {
  if (isLayoutMode(cookie)) return cookie;
  if (isLayoutMode(env)) return env;
  return DEFAULT_LAYOUT;
}
