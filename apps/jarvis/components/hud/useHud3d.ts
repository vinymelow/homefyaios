'use client';

import { useEffect, useRef, useState } from 'react';
import { can3d, detectHud3dEnv, type Hud3dEnv } from '@/lib/hud-3d';

export interface Hud3dOptions {
  /** Só os testes trocam estas peças; em produção valem as do navegador. */
  detect?: () => Promise<Hud3dEnv>;
  /** Agenda o início para DEPOIS da primeira pintura; devolve o cancelamento. */
  schedule?: (start: () => void) => () => void;
}

/** Depois da primeira pintura: quando o navegador está ocioso (no máximo 2 s de espera) ou, sem essa API, daqui a um instante. */
function afterFirstPaint(start: () => void): () => void {
  if (typeof window.requestIdleCallback === 'function') {
    const handle = window.requestIdleCallback(start, { timeout: 2000 });
    return () => window.cancelIdleCallback(handle);
  }
  const handle = window.setTimeout(start, 200);
  return () => window.clearTimeout(handle);
}

const browserEnv = (): Promise<Hud3dEnv> =>
  detectHud3dEnv({
    document,
    matchMedia: (query) => window.matchMedia(query),
    navigator: navigator as unknown as Parameters<typeof detectHud3dEnv>[0]['navigator'],
  });

/**
 * O anel 3D pode entrar? `false` até a primeira pintura passar, e para sempre se o ambiente não deixa (sem WebGL, movimento reduzido,
 * economia de dados, bateria baixa). Só depois de `true` o pacote 3D é pedido (quem usa o renderiza, e ele é baixado nesse instante).
 */
export function useHud3d(options: Hud3dOptions = {}): boolean {
  const [enabled, setEnabled] = useState(false);
  // As opções só valem na montagem (os testes as fixam): trocá-las depois não deve reiniciar a detecção.
  const initial = useRef(options);

  useEffect(() => {
    const { detect = browserEnv, schedule = afterFirstPaint } = initial.current;
    let alive = true;
    const cancel = schedule(() => {
      detect()
        .then((env) => {
          if (alive && can3d(env)) setEnabled(true);
        })
        .catch(() => undefined); // qualquer falha: o SVG fica
    });

    // Com o movimento reduzido ligado no meio do uso, o anel volta a só mudar de cor.
    const motion = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    const onMotion = (event: MediaQueryListEvent) => {
      if (event.matches) setEnabled(false);
    };
    motion?.addEventListener?.('change', onMotion);

    return () => {
      alive = false;
      cancel();
      motion?.removeEventListener?.('change', onMotion);
    };
  }, []);

  return enabled;
}
