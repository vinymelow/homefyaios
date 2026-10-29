import { JarvisHome } from '@/components/jarvis/JarvisHome';
import { Nucleo } from '@/components/hud/Nucleo';
import { readLayoutMode } from '@/lib/layout.server';

export const metadata = { title: 'Jarvis' };

/** A home (M12; ADR-054 ponto 1): o Jarvis. Com `JARVIS_LAYOUT=classic` (ou o cookie), a raiz volta a ser o Núcleo. */
export default async function HomePage() {
  const layout = await readLayoutMode();
  return layout === 'classic' ? <Nucleo /> : <JarvisHome />;
}
