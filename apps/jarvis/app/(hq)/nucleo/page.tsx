import { Nucleo } from '@/components/hud/Nucleo';

export const metadata = { title: 'Núcleo' };

/** O Núcleo como VISTA (M12; ADR-054 ponto 1): continua existindo, aberto pelo menu Ajustes. */
export default function NucleoPage() {
  return <Nucleo />;
}
