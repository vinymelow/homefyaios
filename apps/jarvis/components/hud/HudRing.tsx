'use client';

import { Component, lazy, Suspense, useState, type ReactNode } from 'react';
import { HudCore, type HudCoreProps } from './HudCore';
import { useHud3d, type Hud3dOptions } from './useHud3d';

// O pacote 3D (three e o React Three Fiber) é um pedaço à parte: só é baixado quando o anel 3D é renderizado pela primeira vez.
const HudCore3D = lazy(() => import('./HudCore3D'));

/** Um erro ao baixar o pacote ou dentro da cena (shader, contexto) não derruba o Núcleo: avisa e o SVG fica. */
class RingBoundary extends Component<
  { onFailure: () => void; children: ReactNode },
  { failed: boolean }
> {
  override state = { failed: false };
  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }
  override componentDidCatch(): void {
    this.props.onFailure();
  }
  override render(): ReactNode {
    return this.state.failed ? null : this.props.children;
  }
}

/**
 * O anel do Núcleo: o SVG de sempre e, depois da primeira pintura e só se o ambiente deixar (`useHud3d`), o anel 3D por cima. O SVG só
 * some quando o 3D já está desenhando (`onReady`), então o dono nunca fica sem anel enquanto o pacote baixa. Se o 3D falha ou perde o
 * contexto, o SVG volta e o 3D não é tentado de novo nesta tela (§12.4, §12.5).
 */
export function HudRing(props: HudCoreProps & { options?: Hud3dOptions }) {
  const { options, ...core } = props;
  const enabled = useHud3d(options);
  const [failed, setFailed] = useState(false);
  const [ready, setReady] = useState(false);

  const fail = () => {
    setFailed(true);
    setReady(false);
  };
  return (
    <HudCore
      {...core}
      ringReady={enabled && ready && !failed}
      ring={
        enabled && !failed ? (
          <RingBoundary onFailure={fail}>
            <Suspense fallback={null}>
              <HudCore3D state={core.state} onReady={() => setReady(true)} onFailure={fail} />
            </Suspense>
          </RingBoundary>
        ) : undefined
      }
    />
  );
}
