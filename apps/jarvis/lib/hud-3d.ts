/**
 * O anel 3D do HUD é uma MELHORIA, nunca um requisito (§12.4, §12.5; INV-023): o anel em SVG está sempre lá e é o que funciona sem
 * WebGL, com movimento reduzido, com economia de dados ou com a bateria baixa. O pacote 3D (`three` e o React Three Fiber, centenas de
 * KB) só é baixado DEPOIS da primeira pintura e SÓ se nenhuma destas condições impedir. Este módulo decide, em funções puras sobre um
 * ambiente que o teste pode fornecer, e não importa nada do pacote 3D.
 */

export interface Hud3dEnv {
  /** O navegador consegue criar um contexto WebGL. */
  webgl: boolean;
  /** `prefers-reduced-motion: reduce` (com movimento reduzido o anel só muda de cor). */
  reducedMotion: boolean;
  /** `navigator.connection.saveData`: o dono pediu para poupar dados. */
  saveData: boolean;
  /** Bateria abaixo de {@link LOW_BATTERY_LEVEL} e sem carregar. */
  batteryLow: boolean;
}

export const LOW_BATTERY_LEVEL = 0.2;

export const can3d = (env: Hud3dEnv): boolean =>
  env.webgl && !env.reducedMotion && !env.saveData && !env.batteryLow;

/** Cria (e solta em seguida) um contexto WebGL só para saber se existe; `false` em qualquer falha. */
export function hasWebGL(doc: Pick<Document, 'createElement'>): boolean {
  try {
    const canvas = doc.createElement('canvas');
    const context = canvas.getContext('webgl2') ?? canvas.getContext('webgl');
    if (!context) return false;
    // Os navegadores limitam os contextos vivos: solta este já.
    (context as WebGLRenderingContext).getExtension('WEBGL_lose_context')?.loseContext();
    return true;
  } catch {
    return false;
  }
}

interface BatteryManagerLike {
  level: number;
  charging: boolean;
}

export interface Hud3dEnvSources {
  document: Pick<Document, 'createElement'>;
  matchMedia?: ((query: string) => { matches: boolean }) | undefined;
  navigator: {
    connection?: { saveData?: boolean } | undefined;
    getBattery?: (() => Promise<BatteryManagerLike>) | undefined;
  };
}

async function readBatteryLow(navigator: Hud3dEnvSources['navigator']): Promise<boolean> {
  try {
    const battery = await navigator.getBattery?.();
    return battery !== undefined && battery.level < LOW_BATTERY_LEVEL && !battery.charging;
  } catch {
    return false; // sem a API (ou recusada), não há o que medir
  }
}

/** O ambiente de agora. Cada fonte que o navegador não oferece conta como "sem restrição" (só o WebGL é exigido). */
export async function detectHud3dEnv(sources: Hud3dEnvSources): Promise<Hud3dEnv> {
  return {
    webgl: hasWebGL(sources.document),
    reducedMotion: sources.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false,
    saveData: sources.navigator.connection?.saveData === true,
    batteryLow: await readBatteryLow(sources.navigator),
  };
}
