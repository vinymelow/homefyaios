/**
 * A checklist do tema da loja (`knowledge/ops/theme-checklist.yaml`; ADR-060). O tema e as apps são do dono: nenhum agente os altera. O dono
 * confere os pontos no editor de temas e marca o arquivo; o Construtor de Página (A4) o lê por `get_theme_spec` e relata em `theme_gaps` só
 * o que estiver `missing`. Só leitura de arquivo, sem credencial nem rede. Arquivo ausente ou inválido NÃO derruba nada: a ferramenta diz
 * que o tema não foi conferido e o agente não relata lacuna que ninguém mediu (INV-011).
 */
import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import { z } from 'zod';
import { knowledgePath } from '../../lib/resources';

export const THEME_ITEM_STATUSES = ['unknown', 'ok', 'missing'] as const;

export const ThemeChecklist = z.strictObject({
  version: z.literal(1),
  theme: z.string().min(1).max(60),
  checked_at: z.iso.date().nullable(),
  items: z
    .array(
      z.strictObject({
        id: z.string().regex(/^[a-z][a-z0-9_]{1,59}$/),
        class_mistake: z.number().int().min(1).max(9),
        what: z.string().min(1).max(200),
        status: z.enum(THEME_ITEM_STATUSES),
      }),
    )
    .min(1)
    .max(30),
});
export type ThemeChecklist = z.infer<typeof ThemeChecklist>;

/** Lê e valida a checklist. `null` quando o arquivo não existe ou não vale: quem chama trata como "tema não conferido". */
export function loadThemeChecklist(
  path = knowledgePath('ops', 'theme-checklist.yaml'),
): ThemeChecklist | null {
  try {
    const parsed = ThemeChecklist.safeParse(parse(readFileSync(path, 'utf8')));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/** O que `get_theme_spec` entrega ao A4 sobre a vitrine: os pontos, o estado de cada um e a regra de uso. */
export function storefrontOf(checklist: ThemeChecklist | null) {
  if (checklist === null) {
    return {
      checked: false,
      checkedAt: null,
      items: [],
      rule: 'a checklist do tema não está disponível: não relate nenhuma lacuna do tema; diga em self_check que o tema não foi conferido',
    };
  }
  return {
    checked: checklist.checked_at !== null,
    checkedAt: checklist.checked_at,
    items: checklist.items.map((item) => ({
      id: item.id,
      classMistake: item.class_mistake,
      what: item.what,
      status: item.status,
    })),
    rule: 'theme_gaps recebe SÓ os itens com status "missing" (um por item). "unknown" não é lacuna: diga em self_check quantos pontos o dono ainda não conferiu. Nunca compense uma lacuna do tema dentro da descrição',
  };
}
