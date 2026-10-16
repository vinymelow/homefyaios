/**
 * O anel 3D é uma melhoria, nunca um requisito (§12.4, §12.5; INV-023): só se carrega com WebGL, sem movimento reduzido, sem economia de
 * dados e sem a bateria baixa. Cada fonte que o navegador não oferece conta como "sem restrição"; só o WebGL é exigido.
 */
import { describe, expect, it, vi } from 'vitest';
import {
  can3d,
  detectHud3dEnv,
  hasWebGL,
  LOW_BATTERY_LEVEL,
  type Hud3dEnv,
  type Hud3dEnvSources,
} from '../lib/hud-3d';

const OK: Hud3dEnv = { webgl: true, reducedMotion: false, saveData: false, batteryLow: false };

describe('can3d', () => {
  it('só com WebGL e sem nenhuma das três restrições', () => {
    expect(can3d(OK)).toBe(true);
    expect(can3d({ ...OK, webgl: false })).toBe(false);
    expect(can3d({ ...OK, reducedMotion: true })).toBe(false);
    expect(can3d({ ...OK, saveData: true })).toBe(false);
    expect(can3d({ ...OK, batteryLow: true })).toBe(false);
  });
});

describe('hasWebGL', () => {
  const doc = (getContext: (kind: string) => unknown) =>
    ({ createElement: () => ({ getContext }) }) as unknown as Pick<Document, 'createElement'>;

  it('com contexto: sim, e o contexto é solto logo em seguida (os navegadores limitam os vivos)', () => {
    const loseContext = vi.fn();
    const context = { getExtension: () => ({ loseContext }) };
    expect(hasWebGL(doc((kind) => (kind === 'webgl2' ? context : null)))).toBe(true);
    expect(loseContext).toHaveBeenCalledTimes(1);
  });

  it('só o webgl antigo também vale', () => {
    const context = { getExtension: () => null };
    expect(hasWebGL(doc((kind) => (kind === 'webgl' ? context : null)))).toBe(true);
  });

  it('sem contexto ou com erro ao criá-lo: não', () => {
    expect(hasWebGL(doc(() => null))).toBe(false);
    expect(
      hasWebGL(
        doc(() => {
          throw new Error('bloqueado');
        }),
      ),
    ).toBe(false);
  });
});

describe('detectHud3dEnv', () => {
  const webglDoc = {
    createElement: () => ({ getContext: () => ({ getExtension: () => null }) }),
  } as unknown as Pick<Document, 'createElement'>;
  const noWebglDoc = {
    createElement: () => ({ getContext: () => null }),
  } as unknown as Pick<Document, 'createElement'>;
  const sources = (over: Partial<Hud3dEnvSources> = {}): Hud3dEnvSources => ({
    document: webglDoc,
    matchMedia: () => ({ matches: false }),
    navigator: {},
    ...over,
  });

  it('um navegador simples, com WebGL e sem nenhuma API opcional: nenhuma restrição', async () => {
    expect(await detectHud3dEnv(sources())).toEqual(OK);
  });

  it('movimento reduzido', async () => {
    const matchMedia = vi.fn(() => ({ matches: true }));
    const env = await detectHud3dEnv(sources({ matchMedia }));
    expect(env.reducedMotion).toBe(true);
    expect(matchMedia).toHaveBeenCalledWith('(prefers-reduced-motion: reduce)');
  });

  it('economia de dados', async () => {
    expect(
      (await detectHud3dEnv(sources({ navigator: { connection: { saveData: true } } }))).saveData,
    ).toBe(true);
    expect((await detectHud3dEnv(sources({ navigator: { connection: {} } }))).saveData).toBe(false);
  });

  it.each([
    [0.1, false, true],
    [LOW_BATTERY_LEVEL, false, false], // no limite ainda vale
    [0.05, true, false], // carregando: sem restrição
    [0.9, false, false],
  ])('bateria a %f (carregando: %s) → baixa: %s', async (level, charging, low) => {
    const env = await detectHud3dEnv(
      sources({ navigator: { getBattery: async () => ({ level, charging }) } }),
    );
    expect(env.batteryLow).toBe(low);
  });

  it('a API da bateria recusando não é restrição', async () => {
    const env = await detectHud3dEnv(
      sources({
        navigator: {
          getBattery: async () => {
            throw new Error('negado');
          },
        },
      }),
    );
    expect(env.batteryLow).toBe(false);
  });

  it('sem WebGL', async () => {
    expect((await detectHud3dEnv(sources({ document: noWebglDoc }))).webgl).toBe(false);
  });
});
