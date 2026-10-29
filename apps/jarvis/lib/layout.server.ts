/**
 * O modo da casca lido no SERVIDOR do Next (M12; ADR-054): o cookie `jarvis.layout` deste navegador e, sem ele, `JARVIS_LAYOUT` do processo
 * (`classic` devolve a barra antiga). Este arquivo não pode ser importado por componente de cliente.
 */
import { cookies } from 'next/headers';
import { LAYOUT_COOKIE, resolveLayout, type LayoutMode } from './layout';

export async function readLayoutMode(): Promise<LayoutMode> {
  const cookie = (await cookies()).get(LAYOUT_COOKIE)?.value;
  return resolveLayout(cookie, process.env.JARVIS_LAYOUT);
}
