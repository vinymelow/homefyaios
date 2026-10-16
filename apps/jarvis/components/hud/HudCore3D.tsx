'use client';

import { Canvas, useFrame } from '@react-three/fiber';
import { dark, HUD_STATE_COLOR, type HudState } from '@homefy/ui-tokens';
import { useMemo, useRef } from 'react';
import type { Group } from 'three';

/**
 * O anel 3D do HUD (React Three Fiber). Carregado SOB DEMANDA, depois da primeira pintura e só com WebGL, sem movimento reduzido,
 * sem economia de dados e sem bateria baixa (`useHud3d`). É só o desenho do anel: o texto, o nome acessível e o estado continuam no
 * `HudCore`, então nada que importa depende deste pacote. Se o contexto WebGL se perde ou a cena falha, avisa e a tela volta ao SVG.
 */

/** A cor do estado no tema de agora (as variáveis CSS dos tokens); sem elas, a do tema escuro. */
function colorOf(state: HudState): string {
  const name = HUD_STATE_COLOR[state];
  const value =
    typeof document === 'undefined'
      ? ''
      : getComputedStyle(document.documentElement).getPropertyValue(`--${name}`).trim();
  return value || dark[name];
}

function borderColor(): string {
  const value =
    typeof document === 'undefined'
      ? ''
      : getComputedStyle(document.documentElement).getPropertyValue('--border').trim();
  return value || dark.border;
}

/** Quanto o anel gira (rad/s) e pulsa (Hz), por estado. */
const MOTION: Record<HudState, { spin: number; pulse: number }> = {
  idle: { spin: 0.15, pulse: 0 },
  listening: { spin: 0.15, pulse: 1.2 },
  speaking: { spin: 0.3, pulse: 3 },
  working: { spin: 0.9, pulse: 0 },
  alert: { spin: 0, pulse: 2 },
};

// O traço do SVG (`420 133` de 553) em radianos.
const ARC = (Math.PI * 2 * 420) / 553;

function Rings({ state }: { state: HudState }) {
  const main = useRef<Group>(null);
  const color = useMemo(() => colorOf(state), [state]);
  const border = useMemo(() => borderColor(), []);
  const { spin, pulse } = MOTION[state];

  useFrame(({ clock, camera, size }, delta) => {
    // O desenho acompanha o tamanho da caixa (a mesma proporção do SVG: o anel ocupa 88% do raio).
    const zoom = Math.min(size.width, size.height) / 2;
    if (camera.zoom !== zoom) {
      camera.zoom = zoom;
      camera.updateProjectionMatrix();
    }
    const group = main.current;
    if (!group) return;
    group.rotation.z -= spin * delta;
    const scale = pulse === 0 ? 1 : 1 + Math.sin(clock.elapsedTime * Math.PI * 2 * pulse) * 0.03;
    group.scale.setScalar(scale);
  });

  return (
    <>
      <mesh>
        <torusGeometry args={[0.88, 0.012, 8, 128]} />
        <meshBasicMaterial color={border} />
      </mesh>
      <group ref={main}>
        <mesh>
          <torusGeometry args={[0.88, 0.04, 12, 160, ARC]} />
          <meshBasicMaterial color={color} />
        </mesh>
      </group>
      <mesh>
        <torusGeometry args={[0.7, 0.006, 8, 128]} />
        <meshBasicMaterial color={border} />
      </mesh>
    </>
  );
}

export interface HudCore3DProps {
  state: HudState;
  /** A cena já está desenhando: o SVG pode sair. */
  onReady: () => void;
  /** O contexto WebGL se perdeu: a tela volta ao SVG. (Erros ao baixar ou montar a cena sobem para a fronteira de erro de quem usa.) */
  onFailure: () => void;
}

export default function HudCore3D({ state, onReady, onFailure }: HudCore3DProps) {
  return (
    <div aria-hidden className="absolute inset-0" data-testid="hud-3d">
      <Canvas
        orthographic
        camera={{ position: [0, 0, 10] }}
        dpr={[1, 2]}
        gl={{ alpha: true, antialias: true, powerPreference: 'low-power' }}
        onCreated={({ gl }) => {
          gl.domElement.addEventListener('webglcontextlost', (event) => {
            event.preventDefault();
            onFailure();
          });
          onReady();
        }}
      >
        <Rings state={state} />
      </Canvas>
    </div>
  );
}
